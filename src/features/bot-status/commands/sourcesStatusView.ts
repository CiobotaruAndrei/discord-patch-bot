"use strict";

import { idIfKnown } from "../../../shared/knownIds.js";
import { dateNow } from "../../../shared/clock.js";
import { isRecord } from "../../../shared/unknownValues.js";
import type { GameConfig } from "../../../config/configTypes.js";
import { sourceActivityState, TRACKED_SOURCE_NAMES, TRACKED_SOURCES, type SourceActivities, type TrackedSource } from "../../../sources/sourceActivity.js";
import type { SourceHealthSummary } from "../../../sources/sourceHealth.js";
import { type DeferredText, msg, tr } from "../../../shared/language/botLanguage.js";
import { technicalText } from "../../../shared/language/operatorText.js";
import { discordTime } from "../../../shared/discordMoment.js";
import { textFrom } from "../../../shared/plainValues.js";

export interface LoadedFetchSnapshot {
  payload: unknown;
  fetchedAt: Date;
}

export interface LoadedDealsFetchSnapshot extends LoadedFetchSnapshot {
  currency: string;
}

export interface SourcesStatusEmbed {
  title: string;
  description: string;
  color: number;
  footer: { text: string };
}

interface SourceStatusLine {
  label: string;
  state: "OK" | "eroare" | "fara date" | "neverificata";
  detail: string;
}

function findUpdateEntry(payload: unknown, gameKey: string): Record<string, unknown> | null {
  if (!Array.isArray(payload)) return null;
  const lowerKey = gameKey.toLowerCase();
  for (const item of payload) {
    if (!isRecord(item) || !isRecord(item.game)) continue;
    if (idIfKnown(item.game.key)?.toLowerCase() === lowerKey) return item;
  }
  return null;
}

function lineForUpdateGame(game: GameConfig, snapshot: LoadedFetchSnapshot | null): SourceStatusLine {
  if (!snapshot) return { label: `Update feed ${game.name}`, state: "fara date", detail: tr`nu exista snapshot` };
  const entry = findUpdateEntry(snapshot.payload, game.key);
  if (!entry) return { label: `Update feed ${game.name}`, state: "neverificata", detail: tr`niciun server abonat nu urmareste jocul` };
  const error = typeof entry.error === "string" ? entry.error : "";
  if (error && error !== "abort") return { label: `Update feed ${game.name}`, state: "eroare", detail: technicalText(error).slice(0, 80) };
  if (entry.outcome === "no-update") return { label: `Update feed ${game.name}`, state: "OK", detail: tr`niciun patch note recent` };
  return entry.latest ? { label: `Update feed ${game.name}`, state: "OK", detail: "" }
    : { label: `Update feed ${game.name}`, state: "fara date", detail: tr`fara update valid` };
}

function dealsOfStore(payload: unknown, storeNeedle: string): Record<string, unknown>[] {
  if (!Array.isArray(payload)) return [];
  const needle = storeNeedle.toLowerCase();
  return payload.filter(isRecord).filter(item => textFrom(item.store || item.source).toLowerCase().includes(needle));
}

function lineForDealStore(label: string, storeNeedle: string, snapshots: LoadedDealsFetchSnapshot[]): SourceStatusLine {
  if (!snapshots.length) return { label, state: "fara date", detail: tr`nu exista snapshot deals` };
  const feeds = snapshots.map(snapshot => dealsOfStore(snapshot.payload, storeNeedle)).filter(deals => deals.length > 0);
  if (!feeds.length) return { label, state: "fara date", detail: tr`nu apare in snapshot` };
  const partial = feeds.every(deals => deals.every(deal => deal.partialStoreFeed === true));
  return { label, state: "OK", detail: partial ? tr`date partiale: magazinul a raspuns incomplet` : "" };
}

function lineForTrackedSource(source: TrackedSource, activities: SourceActivities): SourceStatusLine {
  const label = String(TRACKED_SOURCE_NAMES[source]);
  const activity = activities[source];
  const state = sourceActivityState(activity);
  if (!activity || state === "never-asked") return { label, state: "neverificata", detail: tr`nu a fost intrebata inca` };
  const answered = activity.lastAnsweredAt ? tr`ultimul raspuns ${discordTime(activity.lastAnsweredAt, "R")}` : tr`nu a raspuns niciodata`;
  if (state === "answering") return { label, state: "OK", detail: answered };
  const failure = tr`ultima cerere a esuat: ${technicalText(activity.lastFailure).slice(0, 80)}`;
  return { label, state: state === "failing" ? "eroare" : "OK", detail: `${answered}, ${failure}` };
}

function formatAge(nowMs: number, date: Date): string {
  const minutes = Math.max(0, Math.round((nowMs - date.getTime()) / 60000));
  if (minutes < 1) return tr`acum sub 1 minut`;
  if (minutes === 1) return tr`acum 1 minut`;
  return tr`acum ${minutes} minute`;
}

function newestFetchDate(updates: LoadedFetchSnapshot | null, deals: LoadedDealsFetchSnapshot[]): Date | null {
  const dates = [updates?.fetchedAt, ...deals.map(snapshot => snapshot.fetchedAt)]
    .flatMap(date => date instanceof Date && Number.isFinite(date.getTime()) ? [date] : []);
  if (!dates.length) return null;
  return new Date(Math.max(...dates.map(date => date.getTime())));
}

const STATE_LABELS: Record<SourceStatusLine["state"], DeferredText> = {
  OK: msg("OK"),
  eroare: msg("eroare"),
  "fara date": msg("fara date"),
  neverificata: msg("neverificata")
};

const HEALTH_LABELS: Record<SourceHealthSummary["unhealthy"][number]["state"], DeferredText> = {
  degraded: msg("degradata"),
  "cooling-down": msg("in cooldown"),
  "schema-drift": msg("schema-drift")
};

function renderLine(line: SourceStatusLine): string {
  const suffix = line.detail ? ` (${line.detail})` : "";
  return `${line.label}: ${STATE_LABELS[line.state]}${suffix}`;
}

function renderHealthLines(summary: SourceHealthSummary): string {
  if (summary.total === 0) return tr`Sanatate surse (circuit breaker): nu exista date inca.`;
  const head = tr`Sanatate surse (circuit breaker): ${summary.healthy}/${summary.total} sanatoase`
    + tr`, ${summary.degraded} degradate, ${summary.coolingDown} in cooldown, ${summary.schemaDrift} schema-drift`;
  if (!summary.unhealthy.length) return head;
  const detail = summary.unhealthy.slice(0, 10).map(item => `${item.key} (${HEALTH_LABELS[item.state]})`).join(", ");
  const more = summary.unhealthy.length > 10 ? `, +${summary.unhealthy.length - 10}` : "";
  return tr`${head}\nSurse cu probleme: ${detail}${more}`;
}

const MAX_SOURCE_LINES_CHARS = 3_000;

function linesWithinBudget(lines: readonly string[]): string[] {
  let used = 0;
  const fitting = lines.findIndex(line => {
    used += line.length + 1;
    return used > MAX_SOURCE_LINES_CHARS;
  });
  return fitting < 0 ? [...lines] : lines.slice(0, fitting);
}

export function buildSourcesStatusEmbed(
  games: readonly GameConfig[],
  updatesSnapshot: LoadedFetchSnapshot | null,
  dealSnapshots: LoadedDealsFetchSnapshot[],
  healthSummary: SourceHealthSummary | null = null,
  activities: SourceActivities = {},
  now = dateNow()
): SourcesStatusEmbed {
  const lines: SourceStatusLine[] = [
    lineForDealStore("Steam", "steam", dealSnapshots),
    lineForDealStore("Epic", "epic", dealSnapshots),
    lineForDealStore("GOG", "gog", dealSnapshots),
    ...TRACKED_SOURCES.map(source => lineForTrackedSource(source, activities)),
    ...games.map(game => lineForUpdateGame(game, updatesSnapshot))
  ];
  const visible = linesWithinBudget(lines.map(renderLine));
  if (lines.length > visible.length) visible.push(tr`... inca ${lines.length - visible.length} surse care nu incap in mesaj`);
  const newest = newestFetchDate(updatesSnapshot, dealSnapshots);
  const failures = lines.filter(line => line.state === "eroare").length;
  const missing = lines.filter(line => line.state === "fara date").length;
  const unhealthySources = healthSummary ? healthSummary.total - healthSummary.healthy : 0;
  const color = failures > 0 || (healthSummary && (healthSummary.coolingDown > 0 || healthSummary.schemaDrift > 0))
    ? 0xe67e22
    : missing > 0 || unhealthySources > 0 ? 0xf1c40f : 0x2ecc71;
  const lastFetch = newest ? formatAge(now.getTime(), newest) : tr`nu exista snapshot`;
  const healthBlock = healthSummary ? `\n\n${renderHealthLines(healthSummary)}` : "";

  return {
    title: tr`Status surse`,
    description: tr`${visible.join("\n")}${healthBlock}\n\nUltimul fetch: ${lastFetch}`,
    color,
    footer: { text: tr`Status calculat din snapshot-urile persistate, ultimul raspuns al fiecarei surse si starea circuit breaker-elor.` }
  };
}
