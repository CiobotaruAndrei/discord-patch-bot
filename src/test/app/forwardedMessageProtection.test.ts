import test from "node:test";
import assert from "node:assert/strict";

import { visibleMessage } from "../../shared/visibleMessage.js";
import { inspectedContent } from "../../features/command-security/securityEventContext.js";
import { adProtectionEvents } from "../../app/lifecycle/gatewayEvents/adProtectionEvents.js";
import { antiRaidEvents } from "../../app/lifecycle/gatewayEvents/antiRaidEvents.js";
import type { GatewayEventContext } from "../../app/lifecycle/gatewayEvents/gatewayEventModule.js";
import type { AdMessage } from "../../features/command-security/guards/adProtectionRuntime.js";
import { recordingLifecycleClient } from "../lifecycleClientTestKit.js";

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
  const observed: Array<{ content: string; attachmentCount: number }> = [];
  const context: GatewayEventContext = {
    client, logger: () => undefined, adminAlert: async () => undefined,
    security: { runtimeErrored: () => undefined, threatDeleted: () => undefined, threatDeleteFailed: () => undefined, botAddBlocked: () => undefined },
    errorMessage: String, errorDetail: String, track: async (_label, work) => work
  };
  adProtectionEvents({ handleMessage: async message => { ads.push(message); return { kind: "not-an-ad" }; } }).register(context);
  antiRaidEvents({
    observeMessage: async (_guildId, message) => { observed.push(message); return { kind: "quiet" }; },
    captureBaseline: async () => true,
    observeStructureChange: async () => ({ kind: "ignored" }),
    observeBotJoin: async () => ({ kind: "ignored" }),
    observeRaidWebhook: async () => false,
    escalateActor: async () => false,
    tick: async () => ({ kind: "ignored" }),
    sweep: async () => [],
    isRaidConfirmed: async () => false
  }, { handleStructureChange: async () => ({ kind: "protected-resource" }) }).register(context);

  await emit("messageCreate", forwardedMessage());

  assert.equal(ads[0].content, "Intra pe discord.gg/abcd");
  assert.deepEqual([ads[0].attachmentUrl, ads[0].attachmentName, ads[0].attachmentSize, ads[0].attachmentCount], ["https://cdn/promo.png", "promo.png", 12, 1]);
  assert.deepEqual([observed[0].content, observed[0].attachmentCount], ["Intra pe discord.gg/abcd", 1]);
  const inspected = inspectedContent(forwardedMessage());
  assert.equal(inspected.text, "Intra pe discord.gg/abcd");
  assert.equal(inspected.attachments[0].url, "https://cdn/promo.png");
});

test("intrebarea si variantele unui sondaj sunt verificate ca textul unui mesaj", () => {
  const poll = { question: { text: "Intrati la noi?" }, answers: new Map([[1, { id: 1, text: "discord.gg/abcd" }], [2, { id: 2, text: null }]]) };
  assert.equal(visibleMessage({ content: "", poll }).text, "Intrati la noi?\ndiscord.gg/abcd");
});

test("un mesaj obisnuit ramane exact textul si atasamentele lui", () => {
  const own = { id: "a1", url: "https://cdn/x.png" };
  assert.deepEqual(visibleMessage({ content: "salut", attachments: new Map([["a1", own]]), messageSnapshots: new Map<string, unknown>() }), { text: "salut", attachments: [own] });
  assert.deepEqual(visibleMessage({ content: null }), { text: "", attachments: [] });
  assert.deepEqual(visibleMessage(null), { text: "", attachments: [] });
});
