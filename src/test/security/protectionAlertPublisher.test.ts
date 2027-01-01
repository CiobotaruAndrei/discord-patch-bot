import test from "node:test";
import assert from "node:assert/strict";

import { adaptRaidGuild } from "../../app/runtime/antiRaidGuildAdapter.js";
import { createProtectionAlertPublisher, protectionAlertSubject } from "../../app/runtime/protectionAlertPublisher.js";
import { itemAt } from "../itemAt.js";

function setup(options: { channelId?: string | null; channel?: unknown; settingsFail?: boolean }) {
  const undelivered: string[] = [];
  const publish = createProtectionAlertPublisher({
    logger: () => undefined,
    readChannelId: async () => {
      if (options.settingsFail) throw new Error("Mongo picat");
      return options.channelId ?? null;
    },
    fetchChannel: async () => options.channel ?? null,
    reportUndelivered: async (_guildId, body) => { undelivered.push(body); }
  });
  return { publish, undelivered };
}

test("alerta unei protectii ajunge in canalul ei, fara alerta de rezerva", async () => {
  const sent: unknown[] = [];
  const { publish, undelivered } = setup({ channelId: "c1", channel: { send: async (payload: unknown) => { sent.push(payload); } } });

  await publish("g1", "raid confirmat");

  assert.equal(sent.length, 1);
  assert.deepEqual(undelivered, []);
});

test("o alerta care nu are unde ajunge este raportata ca esec si pleaca spre administratori", async () => {
  for (const [options, reason] of [
    [{ channelId: null }, /nu este configurat/],
    [{ channelId: "c1", channel: null }, /nu este accesibil/],
    [{ settingsFail: true }, /Mongo picat/],
    [{ channelId: "c1", channel: { send: async () => { throw new Error("Missing Access"); } } }, /Missing Access/]
  ] as const) {
    const { publish, undelivered } = setup(options);
    await assert.rejects(publish("g1", "raid confirmat"), reason);
    assert.equal(undelivered.length, 1);
    assert.match(itemAt(undelivered, 0), /raid confirmat/);
    assert.match(itemAt(undelivered, 0), reason);
  }
});

test("alertOwner din adaptorul anti-raid nu declara livrata o alerta fara canal in cache", async () => {
  const guild = { id: "g1", channels: { cache: new Map<string, unknown>() } };
  const port = adaptRaidGuild(guild, "g1", async () => ({ antiRaidAlertChannelId: "sters" }), () => undefined);

  await assert.rejects(port.alertOwner("interventie"), /nu este accesibil/);
  await assert.rejects(port.publish("raid confirmat"), /nu este accesibil/);
});

test("alertele diferite au subiecte diferite, iar aceeasi alerta repetata pentru alti membri are acelasi subiect", () => {
  const removed = (userId: string) => protectionAlertSubject(`Reclama stearsa de la <@${userId}>. Tentativa ${userId.length}.`);
  assert.equal(removed("111"), removed("2222"), "un val de membri nu inunda canalul administratorilor");
  assert.notEqual(removed("111"), protectionAlertSubject("Raid confirmat"));
});
