import test from "node:test";
import assert from "node:assert/strict";

import { FUTURE_RELEASE_FIELDS } from "../../shared/guildFutureReleaseFields.js";
import { MODERATION_FIELDS } from "../../shared/guildModerationFields.js";
import { SECURITY_FIELDS } from "../../shared/guildSecurityFields.js";
import { YOUTUBE_FIELDS } from "../../shared/guildYoutubeFields.js";
import {
  loadModule,
  calls,
  constructedVariables,
  constructorArgumentProperties,
  topLevelMembersOf
} from "./sourceStructureQueries.js";

const models = loadModule("infra", "mongo", "models.ts");
const settingsTypes = loadModule("features", "guild-config", "guildSettingsTypes.ts");
const SETTINGS_FIELDS = ["GuildConfigurationSettings", "GuildSecuritySettings", "GuildOperationalSettings"]
  .flatMap(name => topLevelMembersOf(settingsTypes, name).map(member => member.name));

const SLICE_FIELDS: readonly string[] = [...MODERATION_FIELDS, ...SECURITY_FIELDS, ...YOUTUBE_FIELDS, ...FUTURE_RELEASE_FIELDS];

const DOMAIN_SCHEMAS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["guildNotificationSchemas.ts", ["pendingUpdateSchema", "pendingDiscountSchema", "priceAlertSchema"]],
  ["guildYoutubeSchemas.ts", ["youtubeLastErrorSchema", "youtubeChannelSchema", "youtubeChannelRouteSchema"]],
  ["guildAdminRecordSchemas.ts", ["watchlistGameSuggestionSchema", "futureReleaseGameSchema", "adminCommandAccessSchema"]],
  ["auditLogSchemas.ts", ["guildAuditLogSchema"]],
  ["configBackupSchemas.ts", ["guildConfigBackupSchema"]],
  ["suggestedCommandSchemas.ts", ["guildSuggestedCommandSchema"]],
  ["youtubeErrorLogSchemas.ts", ["guildYoutubeErrorSchema"]],
  ["deadLetterLogSchemas.ts", ["guildDeadLetterSchema"]],
  ["operationalSchemas.ts", ["circuitBreakerSchema", "systemSchema", "jobLockSchema", "adminAlertCooldownSchema", "fetchSnapshotSchema", "playerCountSnapshotSchema", "feedbackReportSchema"]],
  ["seenSchemas.ts", ["guildSeenDiscountSchema", "guildSeenUpdateSchema", "guildSeenYoutubeSchema"]],
  ["outboxSchemas.ts", ["outboxHistoryEntrySchema", "notificationOutboxSchema", "notificationOutboxSentSchema", "notificationHistorySchema", "deadLetterReplaySchema"]]
];

const BUILDERS = [
  "buildGuildNotificationSchemas",
  "buildGuildYoutubeSchemas",
  "buildGuildAdminRecordSchemas",
  "buildOperationalSchemas",
  "buildSeenSchemas",
  "buildOutboxSchemas"
];

test("fiecare sub-schema guild traieste in modulul domeniului ei, nu inline in models.ts", () => {
  for (const [file, schemas] of DOMAIN_SCHEMAS) {
    const query = loadModule("infra", "mongo", file);
    const declared = constructedVariables(query, "mongoose.Schema");
    const missing = schemas.filter(schema => !declared.includes(schema));
    assert.deepEqual(missing, [], `${file} detine ${schemas.join(", ")}; lipsesc: ${missing.join(", ")}`);
  }
});

test("models.ts compune modulele de domeniu in loc sa redefineasca sub-schemele", () => {
  const invoked = new Set(calls(models).map(call => call.callee));
  const missing = BUILDERS.filter(builder => !invoked.has(builder));
  assert.deepEqual(
    missing,
    [],
    "un builder necompus inseamna ca schema domeniului a fost rescrisa inline: " + missing.join(", ")
  );
});

test("GuildSettings e aliniat cu campurile din guildSchema si din colectiile dedicate (anti-drift)", () => {
  const schemaFields = constructorArgumentProperties(models, "guildSchema");
  assert.ok(
    schemaFields.length > 40,
    `interogarea campurilor din guildSchema functioneaza (${schemaFields.length} campuri gasite)`
  );

  const missingInDoc = schemaFields.filter(field => field !== "_id" && !SETTINGS_FIELDS.includes(field));
  assert.deepEqual(missingInDoc, [], `campuri din guildSchema fara pereche in GuildSettings: ${missingInDoc.join(", ")}`);
  const missingInSchema = SETTINGS_FIELDS.filter(field => !schemaFields.includes(field) && !SLICE_FIELDS.includes(field));
  assert.deepEqual(missingInSchema, [], `campuri din GuildSettings fara nicio schema: ${missingInSchema.join(", ")}`);
});

test("guildSchema nu mai redeclara campurile migrate in colectiile slice dedicate", () => {
  const schemaFields = new Set(constructorArgumentProperties(models, "guildSchema"));
  const migrated = [...MODERATION_FIELDS, ...SECURITY_FIELDS, ...YOUTUBE_FIELDS, "playerCountWatchState"];
  const leaked = migrated.filter(field => schemaFields.has(field));
  assert.deepEqual(leaked, [], `campurile migrate apartin colectiilor dedicate, nu guildSchema: ${leaked.join(", ")}`);
});
