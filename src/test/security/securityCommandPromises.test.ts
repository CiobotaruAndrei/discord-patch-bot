import test from "node:test";
import assert from "node:assert/strict";

import moderationModule from "../../features/moderation/commands/moderationInteractionHandler.js";
import permissionRequestModule from "../../features/moderation-guard/commands/permissionRequestInteractionHandler.js";
import securityModule from "../../features/protection-settings/commands/securityInteractionHandler.js";
import { captureBaselineOnStart } from "../../features/protection-settings/antiRaidBaselineTrigger.js";
import { displayAdRequest } from "../../features/ad-protection/commands/adProtectionMessages.js";
import { statusLines } from "../../features/anti-raid/commands/antiRaidMessages.js";
import { SET_CHANNEL_FIELDS } from "../../features/protection-settings/securityCommandFields.js";
import { moduleContext } from "../moduleContextStub.js";
import { valueAt } from "../recordedValuePath.js";
import { moderationCaseStore } from "../moderationCaseStore.js";
import { createOperationJournalTestModel } from "../operationJournalTestModel.js";
import { permissionRequestStore } from "./permissionRequestStore.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";

const AT = new Date("2026-12-20T10:00:00Z");

interface SecurityInput {
  commandName: string;
  sub?: string;
  channel?: unknown;
  amount?: number;
  settings?: Record<string, unknown>;
  interactionChannel?: unknown;
  text?: string;
  recovery?: Record<string, unknown>;
}

async function runSecurity(input: SecurityInput) {
  const writes: unknown[] = [];
  const replies: string[] = [];
  const forgotten: unknown[] = [];
  const handler = securityModule.buildCommandHandler(moduleContext({
    logger: () => undefined,
    RaidIncidentModel: { findOne: () => ({ sort: () => ({ lean: async () => null }) }) },
    OperationJournalModel: createOperationJournalTestModel(),
    ChannelLockRecoveryModel: {
      find: () => ({ sort: () => ({ limit: () => ({ lean: async () => input.recovery ? [input.recovery] : [] }) }) }),
      deleteOne: async (filter: unknown) => { forgotten.push(filter); return { deletedCount: 1 }; }
    },
    GuildModel: { updateOne: async (_filter: unknown, update: unknown) => { writes.push(update); return { matchedCount: 1, modifiedCount: 1 }; } },
    getGuildSettings: async () => input.settings ?? {},
    safeDefer: async () => undefined,
    safeEdit: async (_interaction: unknown, payload: unknown) => { replies.push(requiredText(valueAt(payload, "content"))); return payload; },
    checkChannelPermissions: async () => ({ viewChannel: true, sendMessages: true, embedLinks: true }),
    formatUserError: (_error: unknown, fallback: string) => fallback
  }));
  await handler.handle(moduleContext({
    commandName: input.commandName,
    guild: { id: "g1", ownerId: "owner-1", roles: { everyone: { id: "everyone" } }, members: { me: { id: "bot" } } },
    channel: input.interactionChannel,
    user: { id: "owner-1" },
    options: {
      getSubcommand: () => input.sub ?? "",
      getInteger: () => input.amount ?? null,
      getString: () => input.text ?? null,
      getBoolean: () => null,
      getChannel: () => input.channel ?? null,
      getAttachment: () => null
    },
    isChatInputCommand: () => true
  }), []);
  return { writes, replies, forgotten };
}

test("fiecare comanda /set de canal de securitate salveaza campul ei", async () => {
  assert.equal(Object.keys(SET_CHANNEL_FIELDS).length, 6);
  for (const [sub, field] of Object.entries(SET_CHANNEL_FIELDS)) {
    const { writes } = await runSecurity({ commandName: "set", sub, channel: { id: `canal-${sub}` } });
    assert.deepEqual(writes, [{ $set: { [field]: `canal-${sub}` } }]);
  }
});

test("/stop new-account-alerts si /stop threat-protection opresc exact protectia lor", async () => {
  for (const [sub, field] of [["new-account-alerts", "newAccountAlertsEnabled"], ["threat-protection", "threatProtectionEnabled"]] as const) {
    const { writes } = await runSecurity({ commandName: "stop", sub, settings: { [field]: true } });
    assert.deepEqual(writes, [{ $set: { [field]: false } }]);
  }
});

test("/unlock-channel pune la loc exact permisiunea Send Messages salvata la blocare", async () => {
  for (const [sendMessages, expected] of [["allow", true], ["inherit", null], ["deny", false]] as const) {
    const edits: unknown[] = [];
    await runSecurity({
      commandName: "unlock-channel",
      settings: { lockedChannelIds: ["c1"], lockedChannelPermissions: [{ channelId: "c1", sendMessages }] },
      channel: {
        id: "c1",
        permissionOverwrites: { cache: { get: () => undefined }, edit: async (_role: string, permissions: unknown) => { edits.push(permissions); } },
        permissionsFor: () => ({ has: () => true }),
        send: async () => undefined
      }
    });
    assert.deepEqual(edits, [{ SendMessages: expected }]);
  }
});

test("/lock-channel reluat dupa o incercare esuata tine minte permisiunea initiala si opreste deblocarea automata", async () => {
  const { writes, forgotten } = await runSecurity({
    commandName: "lock-channel", text: "mentenanta", settings: {},
    recovery: { _id: "g1:c1", guildId: "g1", channelId: "c1", command: "lock-channel", previousState: "inherit", divergedState: "deny", desiredState: "inherit", desiredLocked: false },
    channel: {
      id: "c1",
      permissionOverwrites: { cache: { get: () => ({ allow: { has: () => false }, deny: { has: () => true } }) }, edit: async () => undefined },
      permissionsFor: () => ({ has: () => true }),
      send: async () => undefined
    }
  });
  assert.match(JSON.stringify(writes), /"sendMessages":"inherit"/, "altfel /unlock-channel ar lasa canalul blocat");
  assert.deepEqual(forgotten, [{ _id: "g1:c1" }], "altfel recuperarea ar debloca singura canalul");
});

test("/purge-amount cere exact numarul indicat si spune cate mesaje au fost omise", async () => {
  const requested: number[] = [];
  const { replies } = await runSecurity({
    commandName: "purge-amount", amount: 7,
    interactionChannel: {
      permissionsFor: () => ({ has: () => true }),
      bulkDelete: async (amount: number) => { requested.push(amount); return new Map([["m1", 1], ["m2", 1], ["m3", 1]]); }
    }
  });
  assert.deepEqual(requested, [7]);
  assert.match(itemAt(replies, 0), /4 mesaje/);
});

test("/start anti-raid cere baseline-ul structurii, iar alta protectie nu", async () => {
  const captured: string[] = [];
  const deps = { logger: () => undefined, captureRaidBaseline: async (guildId: string) => { captured.push(guildId); return true; }, errorDetail: String };
  const started = { kind: "toggled", subcommand: "anti-raid", command: "start", degraded: null } as const;
  assert.equal(await captureBaselineOnStart(started, "start", "anti-raid", "g1", deps), true);
  assert.equal(await captureBaselineOnStart(started, "start", "ad-protection", "g1", deps), false);
  assert.deepEqual(captured, ["g1"]);
});

function moderationHarness(state: Record<string, unknown> = {}, options: { failSave?: boolean } = {}) {
  const actions: string[] = [];
  const saved: unknown[] = [];
  const replies: string[] = [];
  const order: string[] = [];
  const sent: unknown[] = [];
  const auditReasons: string[] = [];
  const timeouts: (number | null)[] = [];
  const act = (name: string) => async (input: unknown) => { actions.push(name); auditReasons.push(JSON.stringify(input)); };
  const save = async (_filter: unknown, update: unknown) => {
    if (options.failSave && Array.isArray(update)) throw new Error("Mongo picat");
    saved.push(update);
    return { ...state };
  };
  const model = { findOne: async () => { order.push("citire"); return state; }, findOneAndUpdate: save, updateOne: async (filter: unknown, update: unknown) => { await save(filter, update); return { matchedCount: 1, modifiedCount: 1 }; } };
  const handler = moderationModule.createModerationInteractionHandler(moduleContext({
    logger: () => undefined,
    GuildModel: model,
    GuildModerationModel: model,
    OperationJournalModel: createOperationJournalTestModel(),
    ModerationCaseModel: moderationCaseStore(),
    MessageFlags: { Ephemeral: 64 },
    getGuildSettings: async () => ({ warningChannelId: "warns" }),
    safeDefer: async (_interaction: unknown, ephemeral: unknown) => { order.push(ephemeral === true ? "confirmare privata" : "confirmare publica"); },
    safeEdit: async (_interaction: unknown, payload: unknown) => { replies.push(requiredText(valueAt(payload, "content") ?? payload)); return payload; }
  }));
  const send = (path: string, values: Record<string, string> = {}) => handler.handle(moduleContext({
    commandName: path.split(" ")[0],
    isChatInputCommand: () => true,
    guild: {
      id: "g1", ownerId: "owner-1",
      channels: { fetch: async () => ({ id: "warns", send: async (payload: unknown) => { sent.push(payload); } }) },
      members: {
        me: { id: "bot", roles: { highest: { position: 100 } }, permissions: { has: () => true } },
        fetch: async (id: string) => ({
          id, user: { id, username: "Ana" }, roles: { highest: { position: 1 } },
          timeout: async (duration: number | null) => { timeouts.push(duration); actions.push(duration === null ? "ridica" : "aplica"); },
          kick: act("kick"), ban: act("ban")
        })
      }
    },
    user: { id: "admin-1" },
    member: { id: "admin-1", roles: { highest: { position: 90 } } },
    options: {
      getSubcommand: () => path.split(" ")[1] ?? null,
      getUser: () => ({ id: "u1", username: "Ana" }), getString: (name: string) => values[name] ?? null,
      getInteger: () => null, getAttachment: () => null, getChannel: () => null
    },
    reply: async (payload: unknown) => { replies.push(requiredText(valueAt(payload, "content"))); return payload; },
    followUp: async (payload: unknown) => payload
  }));
  return { actions, timeouts, order, auditReasons, saved, replies, sent, send };
}

const SANCTION = { userId: "u1", username: "Ana", moderatorId: "admin-1", appliedAt: new Date(), expiresAt: new Date(Date.now() + 3_600_000), reason: "spam" };

test("/kick si /ban aplica doar actiunea ceruta pe membrul ales", async () => {
  for (const command of ["kick", "ban"]) {
    const run = moderationHarness();
    await run.send(command, { motiv: "spam" });
    assert.deepEqual(run.actions, [command]);
  }
});

test("/kick si /ban scriu moderatorul in motivul din Audit Log", async () => {
  for (const command of ["kick", "ban"]) {
    const run = moderationHarness();
    await run.send(command, { motiv: "spam" });
    assert.match(itemAt(run.auditReasons, 0), /spam/);
    assert.match(itemAt(run.auditReasons, 0), /admin-1/);
  }
});

test("/timeout remove si /mute remove ridica sanctiunea si o scot din starea salvata", async () => {
  for (const [command, field] of [["timeout remove", "moderationTimeouts"], ["mute remove", "moderationMutes"]] as const) {
    const run = moderationHarness({ [field]: [SANCTION] });
    await run.send(command);
    assert.deepEqual(run.actions, ["ridica"]);
    assert.ok(JSON.stringify(run.saved).includes(field));
  }
});

test("/mute add retrage mute-ul daca salvarea esueaza", async () => {
  const run = moderationHarness({}, { failSave: true });
  await assert.rejects(async () => { await run.send("mute add", { motiv: "spam", durata: "10m" }); }, /Mongo picat/);
  assert.deepEqual(run.actions, ["aplica", "ridica"]);
});

test("/timeout add, /mute add si /ban primesc durata si cu spatiu sau in cuvinte, iar peste limita o refuza", async () => {
  for (const [written, expected] of [["1 h", 3_600_000], ["2 ore", 7_200_000], ["2w", 14 * 86_400_000]] as const) {
    for (const command of ["timeout add", "mute add"]) {
      const run = moderationHarness();
      await run.send(command, { motiv: "spam", durata: written });
      assert.deepEqual(run.timeouts, [expected], `${command} ${written}`);
    }
    const ban = moderationHarness();
    await ban.send("ban", { motiv: "spam", durata: written });
    assert.deepEqual(ban.actions, ["ban"], written);
  }
  for (const [command, tooLong] of [["timeout add", "29 zile"], ["ban", "366 zile"]] as const) {
    const run = moderationHarness();
    await assert.rejects(async () => { await run.send(command, { motiv: "spam", durata: tooLong }); }, /durata trebuie sa fie intre/);
    assert.deepEqual(run.actions, []);
  }
});

test("/timeout list si /mute list arata sanctiunile salvate, fara sa intrebe Discord", async () => {
  for (const [command, field] of [["timeout list", "moderationTimeouts"], ["mute list", "moderationMutes"]] as const) {
    const run = moderationHarness({ [field]: [SANCTION] });
    await run.send(command);
    assert.match(itemAt(run.replies, 0), /Ana \(<@u1>\).*motiv: spam/);
    assert.deepEqual(run.actions, []);
    assert.deepEqual(run.order, ["confirmare privata", "citire"], "confirmarea nu asteapta baza de date");
  }
});

test("/warn add publica dovada pe canal si salveaza doar metadatele, fara motiv", async () => {
  const run = moderationHarness({ moderationWarnings: [] });
  await run.send("warn add", { motiv: "limbaj urat repetat" });
  assert.match(JSON.stringify(run.sent), /limbaj urat repetat/);
  assert.ok(run.saved.length > 0);
  assert.match(JSON.stringify(run.saved), /admin-1/);
  assert.doesNotMatch(JSON.stringify(run.saved), /limbaj urat/);
});

test("/permission-requests list filtreaza dupa status si tip si pune cererile active primele", async () => {
  const request = (id: string, type: string, status: string, hours: number) => ({
    _id: id, guildId: "g1", type, status, requesterId: "u1", target: "t", action: "create", reason: "motiv",
    requestedAt: new Date(Date.now() - hours * 3_600_000), expiresAt: new Date(Date.now() + 3_600_000)
  });
  const store = permissionRequestStore([
    request("vechi-folosit", "webhook", "used", 1), request("activ", "webhook", "pending", 5), request("alt-tip", "bot-add", "pending", 2)
  ]);
  const handler = permissionRequestModule.buildCommandHandler(moduleContext({ PermissionRequestModel: store, getGuildSettings: async () => ({}) }));
  const list = async (filters: Record<string, string>) => {
    const replies: unknown[] = [];
    await handler.handle(moduleContext({
      commandName: "permission-requests", guild: { id: "g1", ownerId: "owner-1" }, user: { id: "owner-1" },
      isChatInputCommand: () => true, isButton: () => false,
      options: { getString: (name: string) => filters[name] ?? null },
      reply: async (payload: unknown) => { replies.push(payload); }, followUp: async (payload: unknown) => { replies.push(payload); }
    }), []);
    return [...replies.map(reply => requiredText(valueAt(reply, "content"))).join("\n").matchAll(/#([a-z-]+) \|/g)].map(match => match[1]);
  };
  assert.deepEqual(await list({}), ["alt-tip", "activ", "vechi-folosit"]);
  assert.deepEqual(await list({ type: "webhook" }), ["activ", "vechi-folosit"]);
  assert.deepEqual(await list({ type: "webhook", status: "used" }), ["vechi-folosit"]);
});

function shownAt(secondsLater: number): string {
  return `<t:${Math.floor(AT.getTime() / 1000) + secondsLater}:f>`;
}

test("/ad permissions arata toate campurile promise pentru o cerere", () => {
  const line = displayAdRequest({
    _id: "ad-1", guildId: "g1", requesterId: "u1", adText: "Vino pe serverul meu", fingerprint: "f", link: null, invite: null,
    attachmentUrl: null, target: null, ownerId: "owner-1", status: "used",
    requestedAt: AT, respondedAt: new Date(AT.getTime() + 60_000), expiresAt: new Date(AT.getTime() + 120_000), usedAt: new Date(AT.getTime() + 90_000)
  });
  for (const expected of ["ad-1", "<@u1>", "Vino pe serverul meu", "**folosita**", `Ceruta: ${shownAt(0)}`, `decisa: ${shownAt(60)} de <@owner-1>`, `Expira: ${shownAt(120)}`, `folosita: ${shownAt(90)}`]) {
    assert.ok(line.includes(expected), expected);
  }
});

test("/anti-raid status arata si durata lockdown-ului, si timpul ramas din perioada de siguranta", () => {
  const lines = statusLines({
    _id: "raid-1", guildId: "g1", stage: "containment", startedAt: AT, confirmedAt: AT, resolvedAt: null, lastActivityAt: new Date(AT.getTime() + 5 * 60_000),
    triggerReason: "spam", manual: false, dryRun: false, participants: [], lockedChannels: [], pendingActions: [], errors: [], raidWebhookIds: [], restoreProgress: 0
  }, 10 * 60_000, AT.getTime() + 8 * 60_000 + 20_000);
  assert.ok(lines.includes("Durata lockdown-ului: 8m 20s"));
  assert.ok(lines.includes("Timp ramas din perioada de siguranta: 6m 40s"));
});
