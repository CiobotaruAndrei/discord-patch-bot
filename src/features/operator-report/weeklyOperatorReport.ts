import { dateNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { errorMessage } from "../../shared/errors.js";
import { msg, tr, translated } from "../../shared/language/botLanguage.js";
import { failingSources, TRACKED_SOURCE_NAMES, type SourceActivities, type TrackedSource } from "../../sources/sourceActivity.js";
import { summarizeSourceHealth, type SourceHealthDoc, type SourceHealthSummary } from "../../sources/sourceHealth.js";
import { lastDayOf, weekOf, type OperatorActivityEntry, type OperatorActivityStore } from "./operatorActivity.js";

const REPORT_HOUR_UTC = 8;
const LISTED_COMMANDS = 10;
const LISTED_PROBLEMS = 8;
const LONGEST_FIELD = 1024;
const REPORT_COLOR = 0x3498db;

const SOURCE_STATES = {
  healthy: msg("sanatoasa"),
  degraded: msg("raspunde cu erori"),
  "cooling-down": msg("oprita temporar"),
  "schema-drift": msg("nu mai intoarce rezultate valide")
} satisfies Record<SourceHealthSummary["unhealthy"][number]["state"], unknown>;

export interface OperatorReportPayload {
  embeds: Array<{ title: string; color: number; timestamp: string; fields: Array<{ name: string; value: string }>; footer: { text: string } }>;
  allowed_mentions: { parse: string[] };
}

interface WeeklyReportFacts {
  week: string;
  servers: number;
  serversBefore: number | null;
  entries: readonly OperatorActivityEntry[];
  unhealthySources: SourceHealthSummary["unhealthy"];
  silentSources: readonly TrackedSource[];
}

function dayAndMonth(isoDay: string): string {
  return `${isoDay.slice(8, 10)}.${isoDay.slice(5, 7)}`;
}

function listed(lines: readonly string[], limit: number, whenEmpty: string): string {
  if (!lines.length) return whenEmpty;
  const shown: string[] = [];
  for (const line of lines.slice(0, limit)) {
    if ([...shown, line].join("\n").length > LONGEST_FIELD - 40) break;
    shown.push(line);
  }
  const hidden = lines.length - shown.length;
  return [...shown, ...(hidden > 0 ? [tr`…si inca ${hidden}`] : [])].join("\n");
}

function mostFrequent(entries: readonly OperatorActivityEntry[], kind: OperatorActivityEntry["kind"]): OperatorActivityEntry[] {
  return entries.filter(entry => entry.kind === kind).sort((left, right) => right.count - left.count || left.title.localeCompare(right.title));
}

function serversText({ servers, serversBefore }: WeeklyReportFacts): string {
  if (serversBefore === null) return String(servers);
  const change = servers - serversBefore;
  return change === 0 ? tr`${servers} (la fel ca saptamana trecuta)` : tr`${servers} (${change > 0 ? `+${change}` : String(change)} fata de saptamana trecuta)`;
}

export function buildWeeklyOperatorReport(facts: WeeklyReportFacts, now: Date): OperatorReportPayload {
  const commands = mostFrequent(facts.entries, "command");
  const used = commands.reduce((total, entry) => total + entry.count, 0);
  const failed = commands.reduce((total, entry) => total + entry.failures, 0);
  const commandLines = commands.map(({ title, count, failures }) =>
    failures > 0 ? tr`\`${title}\` — ${count} (${failures} cu eroare)` : `\`${title}\` — ${count}`);
  const occurrences = (kind: "source" | "problem") => mostFrequent(facts.entries, kind).map(({ title, count }) => `${title} — ${count}×`);
  const sourceLines = [
    ...facts.unhealthySources.map(({ key, state }) => tr`Acum: \`${key}\` ${translated(SOURCE_STATES[state])}`),
    ...facts.silentSources.map(source => tr`Acum: ${TRACKED_SOURCE_NAMES[source]} nu mai raspunde`),
    ...occurrences("source")
  ];
  return {
    embeds: [{
      title: tr`Raport saptamanal ${dayAndMonth(facts.week)} – ${dayAndMonth(lastDayOf(facts.week))}`,
      color: REPORT_COLOR,
      timestamp: now.toISOString(),
      fields: [
        { name: tr`Servere`, value: serversText(facts) },
        { name: tr`Comenzi folosite: ${used} (${failed} cu eroare)`, value: listed(commandLines, LISTED_COMMANDS, tr`Nicio comanda folosita.`) },
        { name: tr`Surse cu probleme`, value: listed(sourceLines, LISTED_PROBLEMS, tr`Nicio sursa cu probleme.`) },
        { name: tr`Ce s-a stricat`, value: listed(occurrences("problem"), LISTED_PROBLEMS, tr`Nimic.`) }
      ],
      footer: { text: tr`Zilele sunt numarate dupa ora UTC` }
    }],
    allowed_mentions: { parse: [] }
  };
}

interface WeeklyOperatorReportDeps {
  activity: OperatorActivityStore;
  client: { isReady: () => boolean; guilds?: { cache: { values: () => Iterable<unknown> } } };
  loadSourceHealth: () => Promise<SourceHealthDoc[]>;
  loadSourceActivity: () => Promise<SourceActivities>;
  send: (buildPayload: () => OperatorReportPayload) => Promise<void>;
  logger: LoggerFunction;
  now?: () => Date;
}

export function createWeeklyOperatorReport({ activity, client, loadSourceHealth, loadSourceActivity, send, logger, now = dateNow }: WeeklyOperatorReportDeps) {
  return async function sendWeeklyReportIfDue(): Promise<void> {
    if (!client.isReady() || !client.guilds) return;
    const moment = now();
    const servers = Array.from(client.guilds.cache.values()).length;
    await activity.recordServers(servers);
    const thisWeek = weekOf(moment);
    if (moment.getTime() < Date.parse(thisWeek) + REPORT_HOUR_UTC * 60 * 60 * 1000) return;

    const week = weekOf(moment, 1);
    const [entries, serversAtEnd, serversBefore] = await Promise.all([
      activity.entriesOf(week), activity.serversIn(week), activity.serversIn(weekOf(moment, 2))
    ]);
    if (serversAtEnd === null && !entries.length) return;
    if (!await activity.claimReport(week)) return;
    try {
      const [health, activities] = await Promise.all([loadSourceHealth(), loadSourceActivity()]);
      const { unhealthy } = summarizeSourceHealth(health, moment);
      await send(() => buildWeeklyOperatorReport({ week, servers: serversAtEnd ?? servers, serversBefore, entries, unhealthySources: unhealthy, silentSources: failingSources(activities) }, moment));
    } catch (err: unknown) {
      logger("WARN", "OPERATOR_REPORT", "Raportul saptamanal nu a putut fi trimis; reincerc la urmatoarea verificare", errorMessage(err));
      await activity.releaseReport(week);
    }
  };
}
