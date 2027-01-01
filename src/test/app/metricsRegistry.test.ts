import { observeDuration } from "../../shared/durationHistogram.js";
import { createMetricRecorders } from "../../app/health/metricRecorders.js";
import test from "node:test";
import assert from "node:assert/strict";
import { renderPrometheusMetrics } from "../../app/health/metricsRegistry.js";
import type { BotMetrics } from "../../app/health/metricsTypes.js";
import { entryAt } from "../itemAt.js";
import { requiredNumber } from "../requiredValues.js";

function makeMetrics(overrides: Partial<BotMetrics> = {}): BotMetrics {
  return {
    startedAt: Date.now() - 5_000, fetchSuccess: 7, fetchFail: 2, httpRetries: 0,
    rateLimitHits: 0, cronRuns: 0, cronErrors: 0, cronSkippedDueToLock: 0,
    cronAborted: 0, cronSkippedDueToHealth: 0, httpRateLimitDrops: 0, httpHandlerErrors: 0,
    outboxSent: 0, outboxRetried: 0, outboxDeadLettered: 0, outboxExpired: 0, outboxDrains: 0, outboxQueueDepth: 0,
    outboxDeliveryMsTotal: 0, outboxOldestJobAgeSeconds: 0, outboxFutureScheduledJobs: 0, outboxLockAcquireFailures: 0,
    outboxRecoveryDuplicates: 0, outboxRecoveryFetches: 0, outboxRecoveryFailures: 0, outboxRecoveryMarkerMissing: 0, outboxMarkSentFailures: 0, outboxDeleteFailures: 0, outboxDeadLetterWriteFailures: 0, outboxLastDrainAt: 0,
    redisConnectSuccess: 0, redisConnectFailure: 0, redisCacheHit: 0, redisCacheMiss: 0, redisErrors: 0, guildSettingsListenerFailures: 0,
    uninspectableFormats: {}, analysisBlindSpots: {}, commandRuns: {}, commandErrors: {}, commandDurationMsTotal: {}, commandDurations: {}, jobDurations: {}, mongoDurations: {}, sourceRequestDurations: {},
    ...overrides
  };
}

const baseInput = {
  cacheSizes: { single: 3, dlc: 1, updatesValid: true, dealsCurrenciesValid: 2, userCooldowns: 4 },
  guildCacheSize: 5,
  enrichedDealsCacheSize: 6,
  rateLimitMapSize: 7,
  activeLocksSize: 8
};

test("renderPrometheusMetrics: emite HELP/TYPE o singura data per metrica si valorile scalare corecte", () => {
  const body = renderPrometheusMetrics({ metrics: makeMetrics({ cronSkippedDueToHealth: 4 }), ...baseInput });
  assert.match(body, /# HELP bot_fetch_success Fetch reusite\n# TYPE bot_fetch_success counter\nbot_fetch_success 7/);
  assert.match(body, /bot_fetch_fail 2/);
  assert.match(body, /bot_cron_skipped_due_to_health 4/);
  assert.match(body, /bot_cache_guild_settings 5/);
  assert.match(body, /bot_cache_enriched_deals_size 6/);
  assert.match(body, /bot_http_rate_limit_map_size 7/);
  assert.match(body, /bot_active_locks 8/);
  assert.equal(body.match(/# TYPE bot_fetch_success /g)?.length, 1, "HELP/TYPE nu se dubleaza");
  assert.ok(body.endsWith("\n"), "corpul se termina cu newline");
});

test("renderPrometheusMetrics: expune bot_guild_settings_listener_failures (esecuri de listeneri GuildSettingsChanged, review nou #17)", () => {
  const body = renderPrometheusMetrics({ metrics: makeMetrics({ guildSettingsListenerFailures: 3 }), ...baseInput });
  assert.match(body, /# TYPE bot_guild_settings_listener_failures counter/);
  assert.match(body, /bot_guild_settings_listener_failures 3/);
});

test("renderPrometheusMetrics: seriile per comanda apar cu label, sortate, chiar si comenzi cu 0 runs dar erori", () => {
  const metrics = makeMetrics({
    commandRuns: { ping: 3, alpha: 1 },
    commandErrors: { backup: 2, ping: 0 },
    commandDurationMsTotal: { ping: 900 }
  });
  const body = renderPrometheusMetrics({ metrics, ...baseInput });
  assert.match(body, /bot_commands_total\{command="ping"\} 3/);
  assert.match(body, /bot_commands_total\{command="alpha"\} 1/);
  assert.match(body, /bot_commands_total\{command="backup"\} 0/, "comanda cu erori dar fara runs apare cu 0");
  assert.match(body, /bot_command_errors_total\{command="backup"\} 2/);
  assert.match(body, /bot_command_duration_ms_total\{command="ping"\} 900/);
  const alphaIdx = body.indexOf('bot_commands_total{command="alpha"}');
  const pingIdx = body.indexOf('bot_commands_total{command="ping"}');
  assert.ok(alphaIdx < pingIdx, "numele de comenzi sunt sortate alfabetic (alpha inainte de ping)");
  assert.equal(body.match(/# TYPE bot_commands_total /g)?.length, 1, "familia labeled emite HELP/TYPE o singura data");
});

test("renderPrometheusMetrics: uptime deriva din startedAt (secunde intregi >= 0)", () => {
  const body = renderPrometheusMetrics({ metrics: makeMetrics({ startedAt: Date.now() - 12_000 }), ...baseInput });
  const match = body.match(/\nbot_uptime_seconds (\d+)/);
  assert.ok(match, "bot_uptime_seconds prezent");
  assert.ok(requiredNumber(match[1]) >= 12, "uptime reflecta startedAt");
});

test("renderPrometheusMetrics: duratele apar ca histograma Prometheus cumulativa, pe colectie si operatie", () => {
  const metrics = makeMetrics();
  for (const durationMs of [3, 40, 400, 999_999]) observeDuration(metrics.mongoDurations, "notificationOutbox.find", durationMs);
  const body = renderPrometheusMetrics({ metrics, ...baseInput });
  const labels = 'collection="notificationOutbox",operation="find"';
  assert.match(body, /# TYPE bot_mongo_command_duration_ms histogram/);
  assert.ok(body.includes(`bot_mongo_command_duration_ms_bucket{${labels},le="5"} 1\n`));
  assert.ok(body.includes(`bot_mongo_command_duration_ms_bucket{${labels},le="100"} 2\n`), "transele sunt cumulative");
  assert.ok(body.includes(`bot_mongo_command_duration_ms_bucket{${labels},le="120000"} 3\n`), "ce depaseste ultima transa ramane doar in +Inf");
  assert.ok(body.includes(`bot_mongo_command_duration_ms_bucket{${labels},le="+Inf"} 4\n`));
  assert.ok(body.includes(`bot_mongo_command_duration_ms_count{${labels}} 4\n`));
  assert.ok(body.includes(`bot_mongo_command_duration_ms_sum{${labels}} 1000442\n`));
  assert.doesNotMatch(body, /bot_cron_job_duration_ms/, "o familie fara masuratori nu apare");
});

test("createMetricRecorders: comenzile si verificarile periodice isi inregistreaza durata si anunta ce e lent", () => {
  const metrics = makeMetrics();
  const slow: string[] = [];
  const recorders = createMetricRecorders(metrics, (kind, name) => slow.push(`${kind}:${name}`));
  recorders.command.ran("ping", 12);
  recorders.cron.jobFinished("checkForDlcs", 800);
  assert.equal(entryAt(metrics.commandDurations, "ping").count, 1);
  assert.equal(entryAt(metrics.jobDurations, "checkForDlcs").sumMs, 800);
  assert.deepEqual(slow, ["command:/ping", "job:checkForDlcs"]);
});
