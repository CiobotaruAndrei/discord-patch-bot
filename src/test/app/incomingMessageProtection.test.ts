import { handledChangesInMemory } from "../security/handledChangesInMemory.js";
import { createObservedStructureChanges } from "../../app/runtime/observedStructureChanges.js";
import test from "node:test";
import { ignoredPermittedChanges } from "../permittedChangesStub.js";
import assert from "node:assert/strict";

import { createOwnStructureChanges } from "../../app/runtime/ownStructureChanges.js";
import { readIncomingMessage, type IncomingMessage } from "../../shared/incomingMessage.js";
import { createIncomingMessageFeed } from "../../app/lifecycle/incomingMessageFeed.js";
import { createGuildEventFeed } from "../../app/lifecycle/guildEventFeed.js";
import { securityEvents } from "../../app/lifecycle/gatewayEvents/securityEvents.js";
import { adProtectionEvents } from "../../app/lifecycle/gatewayEvents/adProtectionEvents.js";
import { antiRaidEvents } from "../../app/lifecycle/gatewayEvents/antiRaidEvents.js";
import type { GatewayEventContext } from "../../app/lifecycle/gatewayEvents/gatewayEventModule.js";
import type { AdMessage } from "../../features/ad-protection/adProtectionRuntime.js";
import { calls, loadModulesUnder } from "../gates/sourceStructureQueries.js";
import { recordingLifecycleClient } from "../lifecycleClientTestKit.js";
import { itemAt } from "../itemAt.js";

function forwardedMessage() {
  const original = {
    content: "Intra pe discord.gg/abcd",
    attachments: new Map([["a1", { id: "a1", name: "promo.png", url: "https://cdn/promo.png", size: 12 }]])
  };
  return {
    id: "m1", guild: { id: "g1" }, author: { id: "u1", bot: false }, channel: { id: "c1" }, content: "",
    attachments: new Map<string, unknown>(), messageSnapshots: new Map([["m0", original]])
  };
}

test("un mesaj redirectionat este verificat ca unul scris direct, de reclame, amenintari si anti-raid", async () => {
  const { client, emit } = recordingLifecycleClient();
  const ads: AdMessage[] = [];
  const inspected: IncomingMessage[] = [];
  const inspectedMessages = async (message: IncomingMessage): Promise<void> => { inspected.push(message); };
  const observed: Array<{ content: string; attachmentCount: number }> = [];
  const context: GatewayEventContext = {
    guildEvents: createGuildEventFeed(client), messages: createIncomingMessageFeed(client), logger: () => undefined, adminAlert: async () => undefined,
    security: { runtimeErrored: () => undefined, threatDeleted: () => undefined, threatDeleteFailed: () => undefined, botAddBlocked: () => undefined },
    errorMessage: String, errorDetail: String, track: async (_label, work) => work
  };
  securityEvents({ handleGuildMemberAdd: async () => undefined, handleMessage: inspectedMessages, handleChannelDelete: async () => undefined }).register(context);
  adProtectionEvents({ handleMessage: async message => { ads.push(message); return { kind: "not-an-ad" }; } }).register(context);
  antiRaidEvents({
    observeMessage: async (_guildId, message) => { observed.push(message); return { kind: "quiet" }; },
    noteStructureChange: () => undefined, captureBaseline: async () => true,
    observeStructureChange: async () => ({ kind: "ignored" }),
    observeBotJoin: async () => ({ kind: "ignored" }),
    observeRaidWebhook: async () => false,
    escalateActor: async () => false,
    tick: async () => ({ kind: "ignored" }),
    sweep: async () => [],
    isRaidConfirmed: async () => false
  }, { handleStructureChange: async () => ({ kind: "protected-resource" }), reviewMissedChange: async () => ({ kind: "protected-resource" }) }, createOwnStructureChanges(), ignoredPermittedChanges, createObservedStructureChanges(), handledChangesInMemory()).register(context);

  await emit("messageCreate", forwardedMessage());

  assert.equal(itemAt(ads, 0).content, "Intra pe discord.gg/abcd");
  assert.deepEqual([itemAt(ads, 0).attachmentUrl, itemAt(ads, 0).attachmentName, itemAt(ads, 0).attachmentSize, itemAt(ads, 0).attachmentCount], ["https://cdn/promo.png", "promo.png", 12, 1]);
  assert.deepEqual([itemAt(observed, 0).content, itemAt(observed, 0).attachmentCount], ["Intra pe discord.gg/abcd", 1]);
  assert.equal(itemAt(inspected, 0).text, "Intra pe discord.gg/abcd");
  assert.equal(itemAt(itemAt(inspected, 0).attachments, 0).url, "https://cdn/promo.png");
});

test("mesajul se citeste o singura data, oricate protectii il verifica, iar mesajele botului se ignora", async () => {
  const { client, emit } = recordingLifecycleClient();
  const feed = createIncomingMessageFeed(client);
  const received: IncomingMessage[] = [];
  feed.subscribe(message => { received.push(message); });
  feed.subscribe(message => { received.push(message); });
  let reads = 0;
  const counted = { ...forwardedMessage(), get messageSnapshots() { reads += 1; return new Map<string, unknown>(); } };
  await emit("messageCreate", counted);
  assert.equal(reads, 1);
  assert.equal(received.length, 2);
  assert.equal(received[0], received[1], "protectiile primesc aceeasi citire");
  await emit("messageCreate", { ...forwardedMessage(), author: { id: "bot-1", bot: true } });
  await emit("messageCreate", { ...forwardedMessage(), guild: null });
  assert.equal(received.length, 2);
});

test("un mesaj care nu poate fi sters nu trece drept sters", async () => {
  const message = readIncomingMessage(forwardedMessage());
  await assert.rejects(async () => message?.deleteMessage(), /lipseste permisiunea sau operatia de stergere/);
});

const inServer = (fields: Record<string, unknown>) => readIncomingMessage({ guild: { id: "g1", ownerId: "o1" }, author: { id: "u1", tag: "ana" }, channel: { id: "c1" }, ...fields });

test("intrebarea si variantele unui sondaj sunt verificate ca textul unui mesaj", () => {
  const poll = { question: { text: "Intrati la noi?" }, answers: new Map([[1, { id: 1, text: "discord.gg/abcd" }], [2, { id: 2, text: null }]]) };
  assert.equal(inServer({ content: "", poll })?.text, "Intrati la noi?\ndiscord.gg/abcd");
});

test("un mesaj obisnuit pastreaza textul, atasamentele, mentiunile si cine l-a scris", () => {
  const attachments = new Map([["a1", { id: "a1", url: "https://cdn/x.png", contentType: "image/png" }]]);
  const message = inServer({ id: "m1", content: "salut", attachments, createdTimestamp: 7, mentions: { users: { size: 2 }, roles: { size: 1 }, everyone: true } });
  assert.deepEqual({ ...message, deleteMessage: undefined }, {
    id: "m1", guildId: "g1", guildOwnerId: "o1", authorId: "u1", authorTag: "ana", bot: false, channelId: "c1", createdAt: 7, text: "salut",
    attachments: [{ id: "a1", name: null, url: "https://cdn/x.png", contentType: "image/png", size: undefined }], mentionCount: 4, deleteMessage: undefined
  });
  assert.equal(inServer({ content: null })?.text, "");
  assert.equal(readIncomingMessage(null), null);
  assert.equal(readIncomingMessage({ content: "fara server", author: { id: "u1" } }), null);
});

test("un singur fisier asculta mesajele din Discord, deci nicio protectie nu le citeste in felul ei", () => {
  const subscribers = loadModulesUnder(["app"]).concat(loadModulesUnder(["features"]))
    .filter(query => calls(query).some(call => call.callee.endsWith(".on") && /^["']message(Create|Update)["']$/.test(call.args[0] ?? "")))
    .map(query => query.relativePath);
  assert.deepEqual(subscribers, ["app/lifecycle/incomingMessageFeed.ts"]);
});
