import test from "node:test";
import assert from "node:assert/strict";

import { planBackupResourceRestore } from "../../features/config-backup/backupResourceRestorePlan.js";
import {
  BackupRestoreError,
  materializeBackupResources,
  rollbackMaterializedResources,
  type BackupDiscordGuild,
  type BackupDiscordResource,
  type BackupDiscordResourceManager
} from "../../features/config-backup/backupResourceRestoreRuntime.js";
import { requiredText } from "../requiredValues.js";

test("rollbackMaterializedResources sterge fiecare resursa independent si raporteaza succese/esecuri (audit 154 #2)", async () => {
  const deleted: string[] = [];
  const resources: BackupDiscordResource[] = [
    { id: "r1", delete: async () => { deleted.push("r1"); } },
    { id: "r2", delete: async () => { throw new Error("nu pot sterge r2"); } },
    { id: "r3", delete: async () => { deleted.push("r3"); } }
  ];

  const result = await rollbackMaterializedResources(resources);

  assert.deepEqual(result, { deleted: 2, failed: 1 }, "raporteaza cate resurse au fost sterse si cate necesita curatare manuala");
  assert.deepEqual([...deleted].sort(), ["r1", "r3"], "compensarea continua pentru toate resursele chiar daca stergerea uneia esueaza");
});

function manager(kind: string, failAt = Number.POSITIVE_INFINITY): { manager: BackupDiscordResourceManager; deleted: string[] } {
  const cache = new Map<string, BackupDiscordResource>();
  const deleted: string[] = [];
  let created = 0;
  return {
    deleted,
    manager: {
      cache,
      create: async options => {
        created++;
        if (created === failAt) throw new Error("discord create failed");
        const id = `${kind}-${created}`;
        const resource = {
          id,
          name: options.name,
          delete: async () => { deleted.push(id); cache.delete(id); }
        };
        cache.set(id, resource);
        return resource;
      }
    }
  };
}

function guild(channelFailAt = Number.POSITIVE_INFINITY, roleFailAt = Number.POSITIVE_INFINITY) {
  const channels = manager("channel", channelFailAt);
  const roles = manager("role", roleFailAt);
  const value: BackupDiscordGuild = { id: "guild-1", channels: channels.manager, roles: roles.manager };
  return { value, channels, roles };
}

test("materializarea creeaza resursele lipsa si reluarea le refoloseste dupa numele determinist", async () => {
  const fixture = guild();
  const snapshot = {
    notificationChannelId: "old-channel",
    notificationRoleId: "old-role",
    youtubeChannelRoutes: [{ channelId: "source", discordChannelIds: ["old-channel"] }]
  };
  const plan = planBackupResourceRestore(snapshot, [], []);

  const first = await materializeBackupResources(fixture.value, plan);
  const second = await materializeBackupResources(fixture.value, plan);

  assert.equal(first.created.length, 2);
  assert.equal(second.created.length, 0);
  assert.equal(first.remap.channels.get("old-channel"), second.remap.channels.get("old-channel"));
  assert.equal(first.remap.roles.get("old-role"), second.remap.roles.get("old-role"));
});

test("esecul unei creari compenseaza resursele create anterior", async () => {
  const fixture = guild(Number.POSITIVE_INFINITY, 1);
  const plan = planBackupResourceRestore({
    notificationChannelId: "old-channel",
    notificationRoleId: "old-role"
  }, [], []);

  await assert.rejects(() => materializeBackupResources(fixture.value, plan), (error: unknown) => {
    assert.ok(error instanceof BackupRestoreError);
    assert.match(error.message, /Nu am putut crea .+ Setarile serverului au ramas neschimbate\. Cele 1 resurse nou-create au fost sterse\./);
    assert.match(requiredText(error.cause), /discord create failed/);
    return true;
  });

  assert.deepEqual(fixture.channels.deleted, ["channel-1"]);
  assert.equal([...fixture.value.channels.cache.values()].length, 0);
  assert.equal([...fixture.value.roles.cache.values()].length, 0);
});

test("canalul de alerte admin recreat din backup este privat, celelalte raman normale", async () => {
  const fixture = guild();
  const created: Array<{ name: string; permissionOverwrites?: unknown }> = [];
  const create = fixture.value.channels.create;
  fixture.value.channels.create = async options => { created.push(options); return create(options); };
  fixture.value.members = { me: { id: "bot-1" } };
  await materializeBackupResources(fixture.value, planBackupResourceRestore({ adminAlertChannelId: "secret", notificationChannelId: "public" }, [], []));
  const overwrites = created.map(options => options.permissionOverwrites);
  assert.equal(overwrites.filter(value => value === undefined).length, 1);
  assert.deepEqual(overwrites.find(value => value !== undefined), [
    { id: "guild-1", deny: ["ViewChannel"] },
    { id: "bot-1", allow: ["ViewChannel", "SendMessages", "EmbedLinks"] }
  ]);
});
