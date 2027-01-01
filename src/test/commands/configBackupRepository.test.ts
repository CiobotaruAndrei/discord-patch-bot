import test from "node:test";
import { createGuildSettingsEventBus } from "../../infra/mongo/guildSettingsEventBus.js";
import assert from "node:assert/strict";

import type { GuildSettings } from "../../features/guild-config/guildSettingsTypes.js";
import {
  CONFIG_BACKUP_KEYS,
  MAX_CONFIG_BACKUPS,
  buildConfigRestoreUpdate,
  buildConfigSnapshot,
  deleteConfigBackup,
  findConfigBackup,
  findNewestConfigBackup,
  listConfigBackups,
  normalizeBackupName,
  type GuildConfigBackupRecord
} from "../../features/config-backup/configBackupRepository.js";

import mongoose from "mongoose";
import { SUPPORTED_CURRENCIES } from "../../shared/domain.js";
import { testRuntimeEnv } from "../runtimeEnvTestKit.js";
import { valueAt } from "../recordedValuePath.js";
import { listOf, recordOf, textsIn } from "../../shared/unknownValues.js";
import { backupFieldsOf, loadConfigBackup, saveConfigBackup } from "../configBackupTestKit.js";
import { GUILD_SETTINGS_FIELD_ROLES } from "./guildSettingsFieldRoles.js";
import attachModels from "../../infra/mongo/models.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";

let cachedGuildFields: Set<string> | null = null;

function guildSchemaTopLevelFields(): Set<string> {
  if (cachedGuildFields) return cachedGuildFields;
  const built = attachModels.buildFrom({
    mongoose,
    SUPPORTED_CURRENCIES,
    DEFAULT_CURRENCY: "EUR",
    ONE_DAY_MS: 86_400_000,
    guildSettingsBus: createGuildSettingsEventBus(),
    env: testRuntimeEnv({
      GUILD_SEEN_DISCOUNT_TTL_DAYS: 60,
      GUILD_AUDIT_LOG_TTL_DAYS: 180,
      NOTIFICATION_OUTBOX_SENT_TTL_HOURS: 24,
    })
  });
  const fields = new Set<string>();
  for (const path of [
    ...Object.keys(built.GuildModel.schema.paths),
    ...Object.keys(built.GuildModerationModel.schema.paths),
    ...Object.keys(built.GuildSecurityModel.schema.paths),
    ...Object.keys(built.GuildYoutubeStateModel.schema.paths),
    ...Object.keys(built.GuildFutureReleaseModel.schema.paths)
  ]) {
    const field = itemAt(path.split("."), 0);
    if (!["_id", "__v", "schemaVersion", "createdAt", "updatedAt"].includes(field)) fields.add(field);
  }
  cachedGuildFields = fields;
  return fields;
}

type MongoCall = {
  filter: Record<string, unknown>;
  update: Record<string, unknown>;
  options?: Record<string, unknown> | undefined;
};

function makeGuildModel() {
  const calls: MongoCall[] = [];
  return {
    model: {
      updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>) => {
        calls.push({ filter, update, options });
        return { matchedCount: 1, modifiedCount: 1 };
      }
    },
    calls
  };
}

function makeBackupModel(initial: GuildConfigBackupRecord[] = []) {
  const docs: GuildConfigBackupRecord[] = [...initial];
  const model = {
    updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>) => {
      const existing = docs.find(doc => doc.guildId === filter.guildId && doc.name === filter.name);
      const set = backupFieldsOf(update.$set);
      if (existing) {
        docs[docs.indexOf(existing)] = { ...existing, ...set };
        return { matchedCount: 1, modifiedCount: 1 };
      }
      if (options?.upsert === true) {
        docs.push({ guildId: requiredText(filter.guildId), name: requiredText(filter.name), ...set });
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
      }
      return { matchedCount: 0, modifiedCount: 0 };
    },
    deleteOne: async (filter: Record<string, unknown>) => {
      const index = docs.findIndex(doc => doc.guildId === filter.guildId && doc.name === filter.name);
      if (index < 0) return { deletedCount: 0 };
      docs.splice(index, 1);
      return { deletedCount: 1 };
    },
    deleteMany: async (filter: Record<string, unknown>) => {
      const names = textsIn(valueAt(filter, "name", "$in"));
      const before = docs.length;
      for (const name of names) {
        const index = docs.findIndex(doc => doc.guildId === filter.guildId && doc.name === name);
        if (index >= 0) docs.splice(index, 1);
      }
      return { deletedCount: before - docs.length };
    },
    find: (filter: Record<string, unknown>) => {
      let sorted = docs.filter(doc => doc.guildId === filter.guildId);
      let skipped = 0;
      let limited = Number.POSITIVE_INFINITY;
      const chain = {
        sort: (spec: Record<string, 1 | -1>) => {
          const direction = spec.createdAt === 1 ? 1 : -1;
          sorted = [...sorted].sort((a, b) => direction * (new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime()));
          return chain;
        },
        skip: (count: number) => { skipped = count; return chain; },
        limit: (count: number) => { limited = count; return chain; },
        lean: async () => sorted.slice(skipped, skipped + limited)
      };
      return chain;
    },
    findOne: (filter: Record<string, unknown>) => ({
      lean: async () => docs.find(doc => doc.guildId === filter.guildId && doc.name === filter.name) ?? null
    })
  };
  return { model, docs };
}

test("clasificarea campurilor din guildSchema e BIDIRECTIONALA cu schema reala (derivat din schema, nu lista manuala) (R[Arh] #10)", () => {
  const schemaFields = guildSchemaTopLevelFields();
  for (const field of schemaFields) {
    assert.ok(
      field in GUILD_SETTINGS_FIELD_ROLES,
      `campul de schema "${field}" nu e clasificat in GUILD_SETTINGS_FIELD_ROLES — decide daca intra in backup (config), e regula de securitate sau stare operationala`
    );
  }
  for (const field of Object.keys(GUILD_SETTINGS_FIELD_ROLES)) {
    assert.ok(schemaFields.has(field), `GUILD_SETTINGS_FIELD_ROLES clasifica un camp inexistent in schema (stale): ${field}`);
  }
});

test("CONFIG_BACKUP_KEYS e derivat din clasificare: doar campurile config, fara stare operationala sau reguli de securitate", () => {
  const expected = Object.entries(GUILD_SETTINGS_FIELD_ROLES)
    .filter(([, role]) => role === "config")
    .map(([field]) => field);
  assert.deepEqual([...CONFIG_BACKUP_KEYS], expected, "lista de backup e exact multimea campurilor clasificate config");
  const backupKeySet = new Set<string>(CONFIG_BACKUP_KEYS);
  assert.ok(CONFIG_BACKUP_KEYS.includes("dlcChannelId"), "configuratia stabila DLC e in backup");
  assert.ok(CONFIG_BACKUP_KEYS.includes("youtubeFilters"), "filtrele YouTube (config) sunt in backup");
  for (const excluded of ["dlcInitializing", "dlcActivationId", "botAuditLog", "configBackups", "pendingDiscounts"]) {
    assert.equal(backupKeySet.has(excluded), false, `${excluded} nu e configuratie stabila, nu intra in backup`);
  }
  for (const securityField of ["adminCommandAccess", "adminCommandAccessByCommand"]) {
    assert.equal(backupKeySet.has(securityField), false, `${securityField} e regula de securitate owner-only; /backup load (admin-level) nu are voie sa o rescrie`);
  }
});

test("backup-ul normalizeaza numele, copiaza doar configuratia si face upsert pe cheia naturala (guildId, name) in colectia dedicata", async () => {
  const { model, docs } = makeBackupModel();
  const settings = {
    _id: "guild-1",
    subscribed: true,
    notificationChannelId: "updates",
    suggestedCommands: [{ commandName: "x", description: "y", createdBy: "u1", createdAt: new Date() }]
  };

  const record = await saveConfigBackup(model, "guild-1", " Inainte De Test ", "user-1", settings);

  assert.ok(record);
  assert.equal(record.name, "inainte-de-test");
  assert.equal(record.snapshot.subscribed, true);
  assert.equal(record.snapshot.notificationChannelId, "updates");
  assert.equal(record.snapshot.suggestedCommands, undefined, "starea operationala nu intra in snapshot");
  assert.equal(docs.length, 1, "backup-ul e un document in colectia guildConfigBackups");
  assert.equal(itemAt(docs, 0).guildId, "guild-1");
  assert.equal(itemAt(docs, 0).name, "inainte-de-test");

  await saveConfigBackup(model, "guild-1", "inainte de test", "user-2", settings);
  assert.equal(docs.length, 1, "acelasi nume normalizat suprascrie backup-ul existent (upsert), nu creeaza duplicat");
  assert.equal(itemAt(docs, 0).createdBy, "user-2");
});

test("saveConfigBackup refuza un backup nou peste 20 per guild, fara sa stearga vreunul existent", async () => {
  const seeded = Array.from({ length: MAX_CONFIG_BACKUPS }, (_, index) => ({
    guildId: "guild-1",
    name: `backup-${index}`,
    createdBy: "u1",
    createdAt: new Date(Date.UTC(2025, 0, index + 1)),
    snapshot: {}
  }));
  const { model, docs } = makeBackupModel([
    ...seeded,
    { guildId: "guild-2", name: "backup-0", createdBy: "alt", createdAt: new Date(Date.UTC(2020, 0, 1)), snapshot: {} }
  ]);

  assert.equal(await saveConfigBackup(model, "guild-1", "cel-nou", "u2", { _id: "guild-1" }), null);
  assert.ok(await saveConfigBackup(model, "guild-1", "backup-3", "u2", { _id: "guild-1" }), "suprascrierea ramane posibila la limita");

  const guild1 = docs.filter(doc => doc.guildId === "guild-1");
  assert.equal(guild1.length, MAX_CONFIG_BACKUPS, "capul de 20 per guild e pastrat");
  assert.equal(guild1.some(doc => doc.name === "backup-0"), true, "cel mai vechi backup ramane");
  assert.equal(guild1.some(doc => doc.name === "cel-nou"), false);
  assert.equal(docs.some(doc => doc.guildId === "guild-2"), true, "limita e per guild, alt guild nu e atins");
});

test("backup-ul nu include starea operationala tranzitorie (dlc/future-release init + activationId)", () => {
  const settings: GuildSettings = {
    _id: "guild-1",
    subscribed: true,
    dlcSubscribed: true,
    dlcChannelId: "dlc-chan",
    dlcInitializing: true,
    dlcActivationId: "act-dlc-123",
    futureReleaseSubscribed: true,
    futureReleaseChannelId: "fr-chan",
    futureReleaseInitializing: true,
    futureReleaseActivationId: "act-fr-456"
  };

  const snapshot = buildConfigSnapshot(settings);
  assert.equal(snapshot.dlcSubscribed, true, "configuratia stabila DLC se pastreaza");
  assert.equal(snapshot.dlcChannelId, "dlc-chan", "canalul DLC e configuratie stabila");
  assert.equal(snapshot.futureReleaseChannelId, "fr-chan", "canalul future-release e configuratie stabila");
  for (const key of ["dlcInitializing", "dlcActivationId", "futureReleaseInitializing", "futureReleaseActivationId"]) {
    assert.equal(key in snapshot, false, `${key} e stare operationala tranzitorie, nu trebuie salvata in backup`);
  }

  const update = buildConfigRestoreUpdate({ name: "v", createdBy: "u", createdAt: new Date(), snapshot }, "restaurare-1");
  assert.equal(recordOf(update.$set).futureReleaseActivationId, "restaurare-1", "notificarile future-release nu pornesc fara un identificator de activare");
  for (const key of ["dlcInitializing", "dlcActivationId"]) {
    assert.equal(key in recordOf(update.$set), false, `restore nu seteaza ${key} (stare vie, nu se restaureaza)`);
    assert.equal(key in recordOf(update.$unset), false, `restore nu sterge ${key} (nu atinge starea operationala vie)`);
  }
});

test("find/list/newest citesc din colectia dedicata cu ordonare descendenta; load restaureaza pe documentul guild", async () => {
  const older = { guildId: "guild-1", name: "old", createdBy: "u1", createdAt: new Date("2024-01-01T00:00:00.000Z"), snapshot: { subscribed: false } };
  const newer = { guildId: "guild-1", name: "new", createdBy: "u2", createdAt: new Date("2025-01-01T00:00:00.000Z"), snapshot: { subscribed: true } };
  const { model } = makeBackupModel([older, newer]);

  assert.equal(normalizeBackupName("  Nume Mare  "), "nume-mare");
  assert.deepEqual(buildConfigSnapshot(null), {});
  assert.equal((await findConfigBackup(model, "guild-1", "NEW"))?.createdBy, "u2", "numele cautat e normalizat");
  assert.deepEqual((await listConfigBackups(model, "guild-1")).map(backup => backup.name), ["new", "old"]);
  assert.equal((await findNewestConfigBackup(model, "guild-1"))?.name, "new");
  assert.equal(await findConfigBackup(model, "guild-2", "new"), null, "alt guild nu vede backup-urile");
  assert.equal(await findNewestConfigBackup(model, "guild-2"), null);

  const restored = await findConfigBackup(model, "guild-1", "new");
  assert.ok(restored);
  const { model: guildModel, calls } = makeGuildModel();
  await loadConfigBackup(guildModel, "guild-1", restored);

  assert.deepEqual(itemAt(calls, 0).filter, { _id: "guild-1" });
  assert.deepEqual(itemAt(calls, 0).options, { upsert: true });
  const update = itemAt(calls, 0).update;
  assert.deepEqual(update.$set, { subscribed: true, updatesBaselinedGames: [], pendingUpdates: {} }, "cheia din snapshot se seteaza, iar linia de start se reface");
  assert.equal(valueAt(update, "$unset", "youtubeChannelRoutes"), "", "cheile absente din snapshot se curata (restore complet, nu doar $set)");
});

test("deleteConfigBackup sterge pe cheia naturala normalizata si intoarce false pentru nume inexistent", async () => {
  const { model, docs } = makeBackupModel([
    { guildId: "guild-1", name: "prod", createdBy: "u1", createdAt: new Date(), snapshot: {} }
  ]);

  assert.equal(await deleteConfigBackup(model, "guild-1", "lipsa"), false);
  assert.equal(docs.length, 1, "un delete ratat nu sterge nimic");
  assert.equal(await deleteConfigBackup(model, "guild-1", " PROD "), true, "numele e normalizat inainte de stergere");
  assert.equal(docs.length, 0);
});

test("buildConfigRestoreUpdate face $unset pentru cheile lipsa din snapshot, nu doar $set (restore complet)", () => {
  const update = buildConfigRestoreUpdate({
    name: "vechi",
    createdBy: "user-1",
    createdAt: new Date(),
    snapshot: { subscribed: true, currency: "EUR" }
  }, "restaurare-1");

  assert.deepEqual(update.$set, { subscribed: true, currency: "EUR", updatesBaselinedGames: [], pendingUpdates: {} }, "cheile din snapshot se seteaza");
  assert.ok(update.$unset, "exista $unset pentru cheile care lipsesc din snapshot");
  for (const key of ["youtubeChannelRoutes", "priceAlerts", "commandSnoozes", "enabledGames"]) {
    assert.equal(valueAt(update, "$unset", key), "", `${key} (adaugat dupa backup) e curatat la restore, nu lasat activ`);
  }
  assert.equal("subscribed" in recordOf(update.$unset), false, "o cheie din snapshot nu apare si in $unset");
});

test("incarcarea unui backup cu reduceri pornite cere linie de start noua, fiindca valuta sau perioada poate diferi", () => {
  const restore = (discountsSubscribed: boolean) => buildConfigRestoreUpdate({
    name: "v", createdBy: "u", createdAt: new Date(), snapshot: { discountsSubscribed, currency: "RON" }
  }, "restaurare-1");
  assert.equal(valueAt(restore(true), "$set", "seenHashVersionDiscounts"), 0);
  assert.deepEqual(valueAt(restore(true), "$set", "pendingDiscounts"), []);
  assert.equal(valueAt(restore(false), "$set", "seenHashVersionDiscounts"), undefined);
});

test("restaurarea anunta doar videoclipurile YouTube aparute dupa ea, daca modulul a mai fost pornit", () => {
  const before = Date.now();
  const restored = (youtubeHasActivated: boolean) => recordOf(listOf(valueAt(buildConfigRestoreUpdate({
    name: "b", createdBy: "u", createdAt: new Date(), snapshot: { youtubeHasActivated, youtubeChannels: [{ channelId: "UC1" }] }
  }, "act"), "$set", "youtubeChannels"))[0]);
  const { announceAfter, channelId } = restored(true);
  assert.equal(channelId, "UC1");
  assert.ok(announceAfter instanceof Date && announceAfter.getTime() >= before);
  assert.deepEqual(restored(false), { channelId: "UC1" });
});

test("restaurarea reface linia de start pentru update-uri si DLC doar cand backup-ul le porneste", () => {
  const restore = (snapshot: GuildSettings) => recordOf(buildConfigRestoreUpdate({ name: "b", createdBy: "u", createdAt: new Date(), snapshot: buildConfigSnapshot(snapshot) }, "act").$set);

  const active = restore({ _id: "g1", subscribed: true, dlcSubscribed: true });
  assert.deepEqual(active.updatesBaselinedGames, [], "niciun joc nu mai conteaza ca avand linie de start");
  assert.deepEqual(active.pendingUpdates, {}, "update-urile ramase dinaintea restaurarii nu se mai trimit");
  assert.deepEqual(active.dlcBaselinedGames, []);

  const stopped = restore({ _id: "g1", subscribed: false, dlcSubscribed: false });
  for (const field of ["updatesBaselinedGames", "pendingUpdates", "dlcBaselinedGames"]) assert.equal(field in stopped, false, field);
});
