import test from "node:test";
import assert from "node:assert/strict";

import {
  buildGuildConfigExport,
  exportFileName,
  mergeGuildSliceCopies,
  resolveGuildExportMode
} from "../../scripts/export-guild-configs.js";
import type { GuildExportDocument } from "../../scripts/export-guild-configs.js";
import { itemAt } from "../itemAt.js";

const guild: GuildExportDocument = {
  _id: "guild-1",
  subscribed: true,
  notificationChannelId: "updates-channel",
  enabledGames: ["cs2"],
  pendingUpdates: { cs2: [] },
  updatesInitializing: true,
  adminCommandAccess: { mode: "role", roleId: "admin-role" }
};

test("exportul implicit pastreaza doar configuratia restaurabila", () => {
  const result = buildGuildConfigExport([guild], new Date("2026-07-13T08:00:00.000Z"));

  assert.equal(result.mode, "config");
  assert.equal(result.guildCount, 1);
  assert.equal(itemAt(result.guilds, 0)._id, "guild-1");
  assert.equal(itemAt(result.guilds, 0).subscribed, true);
  assert.equal(itemAt(result.guilds, 0).notificationChannelId, "updates-channel");
  assert.deepEqual(itemAt(result.guilds, 0).enabledGames, ["cs2"]);
  assert.equal(Object.hasOwn(itemAt(result.guilds, 0), "pendingUpdates"), false);
  assert.equal(Object.hasOwn(itemAt(result.guilds, 0), "updatesInitializing"), false);
  assert.equal(Object.hasOwn(itemAt(result.guilds, 0), "adminCommandAccess"), false);
});

test("exportul citeste si colectiile dedicate, inclusiv serverele care exista doar acolo", () => {
  const merged = mergeGuildSliceCopies([guild], [
    { fields: ["youtubeNotificationsEnabled"], documents: [
      { _id: "guild-1", youtubeNotificationsEnabled: true, schemaVersion: 1 },
      { _id: "guild-2", youtubeNotificationsEnabled: false }
    ] },
    { fields: ["newAccountAlertChannelId"], documents: [{ _id: "guild-1", newAccountAlertChannelId: "canal-5" }] }
  ]);
  const config = buildGuildConfigExport(merged, new Date("2026-07-13T08:00:00.000Z"));

  assert.equal(config.guildCount, 2);
  assert.equal(itemAt(config.guilds, 0).youtubeNotificationsEnabled, true);
  assert.equal(itemAt(config.guilds, 0).subscribed, true);
  assert.equal(Object.hasOwn(itemAt(merged, 0), "schemaVersion"), false, "campurile interne ale colectiei nu ajung in export");
  assert.equal(itemAt(merged, 0).newAccountAlertChannelId, "canal-5");
  assert.deepEqual(merged[1], { _id: "guild-2", youtubeNotificationsEnabled: false });
});

test("exportul raw pastreaza documentele complete numai la cerere explicita", () => {
  const result = buildGuildConfigExport([guild], new Date("2026-07-13T08:00:00.000Z"), "raw");

  assert.equal(result.mode, "raw");
  assert.deepEqual(result.guilds, [guild]);
  const now = new Date("2026-07-13T08:00:00.000Z");
  assert.equal(exportFileName(now), "guild-configs-export-2026-07-13T08-00-00-000Z.json");
  assert.equal(exportFileName(now, "raw"), "guild-documents-export-2026-07-13T08-00-00-000Z.json");
});

test("modul de export accepta exclusiv optiunea raw cunoscuta", () => {
  assert.equal(resolveGuildExportMode([]), "config");
  assert.equal(resolveGuildExportMode(["--raw"]), "raw");
  assert.throws(() => resolveGuildExportMode(["--all"]), /Argumente export invalide/);
  assert.throws(() => resolveGuildExportMode(["--raw", "--all"]), /Argumente export invalide/);
});
