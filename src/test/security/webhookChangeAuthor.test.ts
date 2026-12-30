import { authorId } from "./authoredBy.js";
import test from "node:test";
import assert from "node:assert/strict";
import { AuditLogEvent } from "discord.js";

import { adaptWebhookGuardChannel } from "../../app/runtime/webhookGuardChannelAdapter.js";
import type { WebhookSnapshotEntry } from "../../features/webhook-guard/webhookGuardTypes.js";
import { moduleContext } from "../moduleContextStub.js";

const NOW = Date.parse("2026-12-30T12:00:00.000Z");

interface LoggedEdit {
  by: string;
  type?: AuditLogEvent;
  key: string;
  old?: string;
  new?: string;
}

function channelWith(edits: readonly LoggedEdit[], id = "chan-1") {
  const channel = adaptWebhookGuardChannel(moduleContext<object>({
    id,
    guild: {
      id: "g1",
      fetchAuditLogs: async ({ type }: { type: AuditLogEvent }) => ({
        entries: edits.filter(edit => (edit.type ?? AuditLogEvent.WebhookUpdate) === type).map((edit, index) => ({
          id: `e${index}`, executor: { id: edit.by }, target: { id: "w1" }, createdTimestamp: NOW,
          changes: [{ key: edit.key, old: edit.old, new: edit.new }]
        }))
      })
    }
  }), () => NOW, async () => undefined);
  assert.ok(channel);
  return channel;
}

const hook = (name: string, avatar: string | null = null): WebhookSnapshotEntry => ({ webhookId: "w1", channelId: "chan-1", name, avatar, creatorId: null });

test("din doua redenumiri simultane, raspunde cel al carui nume a ramas", async () => {
  const channel = channelWith([{ by: "primul", key: "name", new: "unu" }, { by: "al-doilea", key: "name", new: "doi" }]);
  const authorOf = (name: string) => authorId(channel.findAuditActor({ kind: "update", webhookId: "w1", previous: hook("vechi"), current: hook(name) }));

  assert.equal(await authorOf("unu"), "primul");
  assert.equal(await authorOf("doi"), "al-doilea");
});

test("poza schimbata nu este pusa pe seama celui care a redenumit", async () => {
  const channel = channelWith([{ by: "redenumeste", key: "name", new: "vechi" }, { by: "poza", key: "avatar_hash", new: "abc" }]);

  assert.equal(await authorId(channel.findAuditActor({ kind: "update", webhookId: "w1", previous: hook("vechi"), current: hook("vechi", "abc") })), "poza");
});

test("un webhook mutat are autor si in canalul vechi, si in cel nou", async () => {
  const move: LoggedEdit = { by: "muta", key: "channel_id", old: "chan-1", new: "chan-2" };

  assert.equal(await authorId(channelWith([move], "chan-1").findAuditActor({ kind: "delete", webhookId: "w1" })), "muta");
  assert.equal(await authorId(channelWith([move], "chan-2").findAuditActor({ kind: "create", webhookId: "w1" })), "muta");
  assert.equal(await authorId(channelWith([move], "chan-3").findAuditActor({ kind: "create", webhookId: "w1" })), null);
  assert.equal(await authorId(channelWith([{ by: "redenumeste", key: "name", new: "x" }]).findAuditActor({ kind: "delete", webhookId: "w1" })), null, "o redenumire nu scoate webhook-ul din canal");
});

test("stergerea facuta de bot in canalul nou nu ascunde mutarea neaprobata din canalul vechi", async () => {
  const move: LoggedEdit = { by: "muta", key: "channel_id", old: "chan-1", new: "chan-2" };
  const cleanup: LoggedEdit = { by: "bot", type: AuditLogEvent.WebhookDelete, key: "channel_id", old: "chan-2" };

  assert.equal(await authorId(channelWith([cleanup, move], "chan-1").findAuditActor({ kind: "delete", webhookId: "w1" })), "muta");
  assert.equal(await authorId(channelWith([cleanup], "chan-2").findAuditActor({ kind: "delete", webhookId: "w1" })), "bot");
});

test("un webhook creat de cineva si mutat de altcineva are ca autor in canalul nou pe cel care l-a mutat", async () => {
  const created: LoggedEdit = { by: "creeaza", type: AuditLogEvent.WebhookCreate, key: "channel_id", new: "chan-1" };
  const move: LoggedEdit = { by: "muta", key: "channel_id", old: "chan-1", new: "chan-2" };

  assert.equal(await authorId(channelWith([created, move], "chan-2").findAuditActor({ kind: "create", webhookId: "w1" })), "muta");
});
