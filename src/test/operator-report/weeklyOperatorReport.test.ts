import test from "node:test";
import assert from "node:assert/strict";
import type { SourceActivities } from "../../sources/sourceActivity.js";
import { createCommandActivityRecorder } from "../../features/operator-report/commandActivityRecorder.js";
import { lastDayOf, weekOf, type OperatorActivityEntry, type OperatorActivityStore, type OperatorEvent } from "../../features/operator-report/operatorActivity.js";
import { buildWeeklyOperatorReport, createWeeklyOperatorReport, type OperatorReportPayload } from "../../features/operator-report/weeklyOperatorReport.js";
import { createMetricRecorders } from "../../app/health/metricRecorders.js";
import { createMetrics } from "../../app/health/metrics.js";
import { inLanguage } from "../../shared/language/botLanguage.js";
import { itemAt } from "../itemAt.js";

const MONDAY_MORNING = new Date("2026-12-28T09:00:00Z");
const ENTRIES: OperatorActivityEntry[] = [
  { kind: "command", title: "/ping", count: 3, failures: 0 },
  { kind: "command", title: "/latest", count: 40, failures: 2 },
  { kind: "source", title: "Epic nu mai raspunde", count: 2, failures: 0 },
  { kind: "problem", title: "Cron a esuat", count: 1, failures: 0 }
];

function reportOver(options: { entries?: OperatorActivityEntry[]; servers?: Record<string, number>; ready?: boolean; sendFails?: boolean; now?: Date; activities?: SourceActivities } = {}) {
  const claimed = new Set<string>();
  const sent: OperatorReportPayload[] = [];
  const recordedServers: number[] = [];
  const state = { sendFails: options.sendFails ?? false, healthUnreadable: false };
  const activity: OperatorActivityStore = {
    record: async () => undefined,
    recordServers: async servers => { recordedServers.push(servers); },
    serversIn: async week => options.servers?.[week] ?? null,
    entriesOf: async week => week === "2026-12-21" ? options.entries ?? [] : [],
    claimReport: async week => { if (claimed.has(week)) return false; claimed.add(week); return true; },
    releaseReport: async week => { claimed.delete(week); }
  };
  const run = createWeeklyOperatorReport({
    activity,
    client: { isReady: () => options.ready ?? true, guilds: { cache: { values: () => ["a", "b", "c"] } } },
    loadSourceHealth: async () => state.healthUnreadable ? Promise.reject(new Error("baza de date nu raspunde")) : [{ key: "steam", fails: 2, cooldownUntil: null, schemaDriftFails: 0 }, { key: "gog", fails: 0, cooldownUntil: null, schemaDriftFails: 0 }],
    loadSourceActivity: async () => options.activities ?? {},
    send: async build => { if (state.sendFails) throw new Error("webhook 503"); sent.push(build()); },
    logger: () => undefined,
    now: () => options.now ?? MONDAY_MORNING
  });
  return { run, sent, recordedServers, state };
}

test("saptamana incepe luni, inclusiv duminica si la trecerea dintre ani", () => {
  assert.equal(weekOf(new Date("2026-12-27T23:59:00Z")), "2026-12-21");
  assert.equal(weekOf(MONDAY_MORNING), "2026-12-28");
  assert.equal(weekOf(new Date("2027-01-03T12:00:00Z")), "2026-12-28");
  assert.equal(weekOf(MONDAY_MORNING, 2), "2026-12-14");
  assert.equal(lastDayOf("2026-12-28"), "2027-01-03");
});

test("raportul arata serverele, comenzile cele mai folosite, sursele cu probleme si ce s-a stricat", async () => {
  const { run, sent } = reportOver({
    entries: ENTRIES, servers: { "2026-12-21": 12, "2026-12-14": 10 },
    activities: { youtube: { lastAnsweredAt: null, lastFailedAt: MONDAY_MORNING, lastFailure: "503" }, "steam-dlc": { lastAnsweredAt: MONDAY_MORNING, lastFailedAt: null, lastFailure: "" } }
  });
  await run();

  assert.equal(sent.length, 1);
  const embed = itemAt(itemAt(sent, 0).embeds, 0);
  assert.equal(embed.title, "Raport saptamanal 21.12 – 27.12");
  assert.deepEqual(embed.fields, [
    { name: "Servere", value: "12 (+2 fata de saptamana trecuta)" },
    { name: "Comenzi folosite: 43 (2 cu eroare)", value: "`/latest` — 40 (2 cu eroare)\n`/ping` — 3" },
    { name: "Surse cu probleme", value: "Acum: `steam` raspunde cu erori\nAcum: YouTube nu mai raspunde\nEpic nu mai raspunde — 2×" },
    { name: "Ce s-a stricat", value: "Cron a esuat — 1×" }
  ]);
  assert.deepEqual(itemAt(sent, 0).allowed_mentions, { parse: [] });
});

test("raportul pleaca o singura data pe saptamana", async () => {
  const { run, sent, recordedServers } = reportOver({ entries: ENTRIES });
  await run();
  await run();
  assert.equal(sent.length, 1);
  assert.deepEqual(recordedServers, [3, 3], "numarul de servere ramane la zi la fiecare verificare");
});

test("cand webhook-ul pica, raportul este reincercat la verificarea urmatoare", async () => {
  const { run, sent, state } = reportOver({ entries: ENTRIES, sendFails: true });
  await run();
  assert.equal(sent.length, 0);
  state.sendFails = false;
  await run();
  assert.equal(sent.length, 1);
});

test("cand starea surselor nu poate fi citita, raportul asteapta in loc sa scrie ca nu sunt probleme", async () => {
  const { run, sent, state } = reportOver({ entries: ENTRIES });
  state.healthUnreadable = true;
  await run();
  assert.equal(sent.length, 0);
  state.healthUnreadable = false;
  await run();
  assert.equal(sent.length, 1);
});

test("raportul nu pleaca luni noaptea, fara conexiune la Discord sau dupa o saptamana in care botul nu a rulat", async () => {
  for (const options of [
    { entries: ENTRIES, now: new Date("2026-12-28T07:59:00Z") },
    { entries: ENTRIES, ready: false },
    {}
  ]) {
    const { run, sent } = reportOver(options);
    await run();
    assert.equal(sent.length, 0);
  }
});

test("o saptamana linistita spune explicit ca nu a fost nimic, iar listele lungi raman in limita Discord", () => {
  const facts = { week: "2026-12-21", servers: 5, serversBefore: 5, entries: [], unhealthySources: [], silentSources: [] };
  const quiet = itemAt(buildWeeklyOperatorReport(facts, MONDAY_MORNING).embeds, 0).fields.map(field => field.value);
  assert.deepEqual(quiet, ["5 (la fel ca saptamana trecuta)", "Nicio comanda folosita.", "Nicio sursa cu probleme.", "Nimic."]);

  const many = Array.from({ length: 20 }, (_, index): OperatorActivityEntry => ({ kind: "problem", title: `${index} ${"x".repeat(195)}`, count: 1, failures: 0 }));
  const crowded = itemAt(itemAt(buildWeeklyOperatorReport({ ...facts, entries: many }, MONDAY_MORNING).embeds, 0).fields, 3).value;
  assert.ok(crowded.length <= 1024);
  assert.match(crowded, /…si inca 16$/);
});

test("raportul are varianta engleza", () => {
  const report = inLanguage("en", () => buildWeeklyOperatorReport({ week: "2026-12-21", servers: 5, serversBefore: 6, entries: ENTRIES, unhealthySources: [], silentSources: [] }, MONDAY_MORNING));
  assert.equal(itemAt(report.embeds, 0).title, "Weekly report 21.12 – 27.12");
  assert.equal(itemAt(itemAt(report.embeds, 0).fields, 0).value, "5 (-1 compared to last week)");
  assert.equal(itemAt(itemAt(report.embeds, 0).fields, 1).name, "Commands used: 43 (2 with an error)");
});

test("fiecare comanda ajunge si in metrici, si in raport", () => {
  const events: OperatorEvent[] = [];
  const metrics = createMetrics();
  const recorder = createCommandActivityRecorder(createMetricRecorders(metrics).command, { record: async event => { events.push(event); } }, () => undefined);
  recorder.errored("latest");
  recorder.ran("latest", 20);
  assert.deepEqual([metrics.commandRuns.latest, metrics.commandErrors.latest], [1, 1]);
  assert.deepEqual(events, [
    { kind: "command", name: "latest", title: "/latest", counts: "failures" },
    { kind: "command", name: "latest", title: "/latest", counts: "count" }
  ]);
});
