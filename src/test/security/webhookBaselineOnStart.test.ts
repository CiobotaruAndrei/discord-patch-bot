import test from "node:test";
import assert from "node:assert/strict";

import { adaptWebhookGuardChannel, readGuildWebhookBaseline } from "../../app/runtime/webhookGuardChannelAdapter.js";
import { createWebhookGuardRuntime } from "../../features/command-security/guards/webhookGuardRuntime.js";
import { webhookBaselineNoteOnStart } from "../../features/command-security/guards/webhookBaselineTrigger.js";
import { moduleContext } from "../moduleContextStub.js";
import { recordOf } from "../../shared/unknownValues.js";
import type { WebhookGuardDeps } from "../../features/command-security/guards/webhookGuardRuntime.js";

function runtimeWith(raidConfirmed = false) {
  const documents = new Map<string, unknown>([["g1:sters", ["vechi"]]]);
  const runtime = createWebhookGuardRuntime(moduleContext<WebhookGuardDeps>({
    WebhookSnapshotModel: {
      findOne: () => ({ lean: async () => null }),
      updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
        documents.set(String(filter._id), recordOf(update.$set).entries);
        return { matchedCount: 0, upsertedCount: 1 };
      },
      deleteMany: async () => { documents.clear(); return { deletedCount: 1 }; }
    },
    gate: { readSituation: async () => ({ guardEnabled: true, raidConfirmed }) }
  }));
  return { runtime, documents };
}

const GUILD = {
  id: "g1",
  fetchWebhooks: async () => new Map([["w1", { id: "w1", channelId: "c1", name: "Anunturi", avatar: "abc" }]]),
  channels: {
    cache: new Map<string, unknown>([
      ["c1", { id: "c1", fetchWebhooks: async () => [] }],
      ["c2", { id: "c2", fetchWebhooks: async () => [] }],
      ["categorie", { id: "categorie" }]
    ])
  }
};

test("baseline-ul de la pornire acopera si canalele fara webhook-uri, deci prima creare este vazuta", async () => {
  const { runtime, documents } = runtimeWith();

  assert.equal(await runtime.captureGuildBaseline("g1", await readGuildWebhookBaseline(GUILD)), true);
  assert.deepEqual([...documents.keys()].sort(), ["g1:c1", "g1:c2"]);
  assert.deepEqual(documents.get("g1:c2"), []);
});

test("baseline-ul nu se schimba cand webhook-urile nu pot fi citite sau raidul e confirmat", async () => {
  const unreadable = runtimeWith();
  const failing = { ...GUILD, fetchWebhooks: async () => { throw new Error("Missing Permissions"); } };
  assert.equal(await unreadable.runtime.captureGuildBaseline("g1", await readGuildWebhookBaseline(failing)), false);
  assert.deepEqual([...unreadable.documents.keys()], ["g1:sters"]);

  const inRaid = runtimeWith(true);
  assert.equal(await inRaid.runtime.captureGuildBaseline("g1", await readGuildWebhookBaseline(GUILD)), false);
  assert.deepEqual([...inRaid.documents.keys()], ["g1:sters"]);
});

test("doar /start moderation-guard recaptureaza baseline-ul si spune daca nu a reusit", async () => {
  const calls: string[] = [];
  const deps = { captureWebhookBaseline: async (guildId: string) => { calls.push(guildId); return false; } };
  const started = { kind: "toggled", subcommand: "moderation-guard", command: "start", degraded: null } as const;

  assert.match(await webhookBaselineNoteOnStart(started, "start", "moderation-guard", "g1", deps) ?? "", /nu a putut fi capturat/);
  assert.equal(await webhookBaselineNoteOnStart(started, "start", "threat-protection", "g1", deps), null);
  assert.equal(await webhookBaselineNoteOnStart({ kind: "channel-not-set" }, "start", "moderation-guard", "g1", deps), null);
  assert.deepEqual(calls, ["g1"]);
});

test("restaurarea unui webhook trimite avatarul ca URL si revine la avatar implicit daca imaginea nu mai exista", async () => {
  const edits: Record<string, unknown>[] = [];
  const creations: Record<string, unknown>[] = [];
  const channel = adaptWebhookGuardChannel({
    id: "c1",
    guild: { id: "g1" },
    fetchWebhooks: async () => new Map([["w1", {
      id: "w1", name: "furat", avatar: "nou",
      edit: async (options: Record<string, unknown>) => {
        edits.push(options);
        if (options.avatar) throw new Error("imagine disparuta");
      }
    }]]),
    createWebhook: async (options: Record<string, unknown>) => { creations.push(options); return { id: "w2" }; }
  });
  await channel?.listWebhooks();

  await channel?.editWebhook("w1", { name: "Anunturi", avatar: "abc" }, "motiv");
  assert.deepEqual(edits, [
    { name: "Anunturi", avatar: "https://cdn.discordapp.com/avatars/w1/abc.png", reason: "motiv" },
    { name: "Anunturi", avatar: null, reason: "motiv" }
  ]);

  assert.equal(await channel?.recreateWebhook({ webhookId: "w1", channelId: "c1", name: "Anunturi", avatar: "abc", creatorId: null }, "motiv"), "w2");
  assert.equal(creations[0]?.avatar, "https://cdn.discordapp.com/avatars/w1/abc.png");
});
