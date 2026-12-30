import { inertRuntimeModels } from "../app/inertRuntimeModels.js";
import { createOperationJournalTestModel } from "../operationJournalTestModel.js";
import { handledCommandErrorOf } from "../../features/admin-access/commandOutcome.js";
import test from "node:test";
import assert from "node:assert/strict";
import { PermissionFlagsBits } from "discord.js";
import { valueAt } from "../recordedValuePath.js";
import { textOf } from "../../shared/unknownValues.js";

import securityInteractionHandler from "../../features/protection-settings/commands/securityInteractionHandler.js";
import { permissionRequestStore } from "../security/permissionRequestStore.js";
import { showingRefusal } from "../shownReplyText.js";

test("activarea alertelor de conturi noi revine la false daca scanarea initiala esueaza", async () => {
  const writes: Array<Record<string, unknown> | readonly Record<string, unknown>[]> = [];
  const responses: unknown[] = [];
  const handler = securityInteractionHandler.buildCommandHandler({
    logger: () => undefined,
    NewAccountAlertDeliveryModel: inertRuntimeModels().NewAccountAlertDeliveryModel,
    ChannelLockRecoveryModel: inertRuntimeModels().ChannelLockRecoveryModel,
    PermissionRequestModel: inertRuntimeModels().PermissionRequestModel,
    RaidIncidentModel: inertRuntimeModels().RaidIncidentModel,
    AdRequestModel: inertRuntimeModels().AdRequestModel,
    AdAttemptModel: inertRuntimeModels().AdAttemptModel,
    OperationJournalModel: createOperationJournalTestModel(),
    captureRaidBaseline: async () => true,
    captureWebhookBaseline: async () => true,
    GuildModel: {
      updateOne: async (_filter, update) => {
        writes.push(update);
        return { modifiedCount: 1 };
      }
    },
    getGuildSettings: async () => ({
      newAccountAlertChannelId: "security",
      newAccountAlertsEnabled: false
    }),
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload) => {
      responses.push(payload);
      return payload;
    },
    checkChannelPermissions: async () => ({
      viewChannel: true,
      sendMessages: true,
      embedLinks: true
    }),
    formatUserError: (_err, fallback) => fallback
  });
  const interaction = {
    commandName: "start",
    guild: {
      id: "guild-1",
      members: {
        fetch: async () => {
          throw new Error("member scan failed");
        }
      },
      channels: {
        fetch: async () => ({ send: async () => undefined })
      }
    },
    options: {
      getSubcommand: () => "new-account-alerts",
      getInteger: () => null,
      getString: () => null,
      getChannel: () => null
    },
    isChatInputCommand: () => true
  };

  await assert.rejects(async () => {
    await handler.handle(interaction, []);
  });

  assert.equal(writes.length, 2);
  assert.deepEqual(writes[0], { $set: { newAccountAlertsEnabled: true } });
  assert.deepEqual(writes[1], { $set: { newAccountAlertsEnabled: false } });
  assert.equal(responses.length, 0);
});

test("/start new-account-alerts: un membru deja alertat (claim esueaza) NU e re-alertat la scanare (audit 154 #4)", async () => {
  const delivered = new Set(["user-a"]);
  const sentTo: string[] = [];
  const now = Date.now();
  const members = new Map([
    ["a", { user: { id: "user-a", tag: "a#1", bot: false, createdTimestamp: now } }],
    ["b", { user: { id: "user-b", tag: "b#1", bot: false, createdTimestamp: now } }]
  ]);
  const channel = {
    send: async (payload: unknown) => {
      const content = String(valueAt(payload, "content") ?? "");
      const match = /<@(user-[ab])>/.exec(content);
      if (match) sentTo.push(match[1]);
    }
  };
  const handler = securityInteractionHandler.buildCommandHandler({
    logger: () => undefined,
    ChannelLockRecoveryModel: inertRuntimeModels().ChannelLockRecoveryModel,
    PermissionRequestModel: inertRuntimeModels().PermissionRequestModel,
    RaidIncidentModel: inertRuntimeModels().RaidIncidentModel,
    AdRequestModel: inertRuntimeModels().AdRequestModel,
    AdAttemptModel: inertRuntimeModels().AdAttemptModel,
    OperationJournalModel: createOperationJournalTestModel(),
    captureRaidBaseline: async () => true,
    captureWebhookBaseline: async () => true,
    GuildModel: { updateOne: async () => ({ modifiedCount: 1 }) },
    getGuildSettings: async () => ({ newAccountAlertChannelId: "security", newAccountAlertsEnabled: false }),
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload) => payload,
    checkChannelPermissions: async () => ({ viewChannel: true, sendMessages: true, embedLinks: true }),
    formatUserError: (_err, fallback) => fallback,
    NewAccountAlertDeliveryModel: {
      findOneAndUpdate: async (_filter: Record<string, object | string | object[]>, update: Record<string, object>) => {
        const set = (update.$set ?? {}) as { userId?: string; claimToken?: string };
        return delivered.has(String(set.userId)) ? { claimToken: "already-delivered-token" } : { claimToken: set.claimToken ?? null };
      },
      updateOne: async (filter: Record<string, string>) => {
        const userId = String(filter._id ?? "").split(":")[1];
        if (userId) delivered.add(userId);
        return { modifiedCount: 1 };
      }
    }
  });
  const interaction = {
    commandName: "start",
    guild: {
      id: "guild-1",
      members: { fetch: async () => members },
      channels: { fetch: async () => channel }
    },
    options: { getSubcommand: () => "new-account-alerts", getInteger: () => null, getString: () => null, getChannel: () => null },
    isChatInputCommand: () => true
  };

  await handler.handle(interaction, []);

  assert.deepEqual(sentTo, ["user-b"], "doar membrul ne-alertat primeste mesaj; cel deja livrat e sarit prin claim, deci un re-scan nu-l inunda");
});

test("purge explica limita Discord de 14 zile si cate mesaje au fost omise", async () => {
  const responses: string[] = [];
  const handler = securityInteractionHandler.buildCommandHandler({
    logger: () => undefined,
    NewAccountAlertDeliveryModel: inertRuntimeModels().NewAccountAlertDeliveryModel,
    ChannelLockRecoveryModel: inertRuntimeModels().ChannelLockRecoveryModel,
    PermissionRequestModel: inertRuntimeModels().PermissionRequestModel,
    RaidIncidentModel: inertRuntimeModels().RaidIncidentModel,
    AdRequestModel: inertRuntimeModels().AdRequestModel,
    AdAttemptModel: inertRuntimeModels().AdAttemptModel,
    OperationJournalModel: createOperationJournalTestModel(),
    captureRaidBaseline: async () => true,
    captureWebhookBaseline: async () => true,
    GuildModel: { updateOne: async () => ({ modifiedCount: 1 }) },
    getGuildSettings: async () => null,
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload: unknown) => {
      responses.push(textOf(valueAt(payload, "content")));
      return payload;
    },
    checkChannelPermissions: async () => null,
    formatUserError: (_err, fallback) => fallback
  });
  const interaction = {
    commandName: "purge-amount",
    guild: { id: "guild-1" },
    channel: {
      bulkDelete: async () => new Map([["one", true], ["two", true]])
    },
    options: {
      getSubcommand: () => "",
      getInteger: () => 5,
      getString: () => null,
      getChannel: () => null
    },
    isChatInputCommand: () => true
  };

  await handler.handle(interaction, []);

  assert.match(responses[0] ?? "", /14 zile/);
  assert.match(responses[0] ?? "", /3 mesaje/);
});

test("lock-channel restaureaza permisiunea Discord daca persistenta esueaza", async () => {
  const edits: Array<boolean | null> = [];
  const responses: unknown[] = [];
  const channel = {
    id: "channel-1",
    permissionOverwrites: {
      cache: {
        get: () => ({
          allow: { has: (permission: string) => permission === "SendMessages" },
          deny: { has: () => false }
        })
      },
      edit: async (_roleId: string, permissions: { SendMessages: boolean | null }) => {
        edits.push(permissions.SendMessages);
      }
    },
    send: async () => undefined,
    permissionsFor: () => ({ has: () => true })
  };
  const handler = securityInteractionHandler.buildCommandHandler({
    logger: () => undefined,
    NewAccountAlertDeliveryModel: inertRuntimeModels().NewAccountAlertDeliveryModel,
    ChannelLockRecoveryModel: inertRuntimeModels().ChannelLockRecoveryModel,
    PermissionRequestModel: inertRuntimeModels().PermissionRequestModel,
    RaidIncidentModel: inertRuntimeModels().RaidIncidentModel,
    AdRequestModel: inertRuntimeModels().AdRequestModel,
    AdAttemptModel: inertRuntimeModels().AdAttemptModel,
    OperationJournalModel: createOperationJournalTestModel(),
    captureRaidBaseline: async () => true,
    captureWebhookBaseline: async () => true,
    GuildModel: {
      updateOne: async () => {
        throw new Error("mongo unavailable");
      }
    },
    getGuildSettings: async () => ({ lockedChannelIds: [], lockedChannelPermissions: [] }),
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload) => {
      responses.push(payload);
      return payload;
    },
    checkChannelPermissions: async () => null,
    formatUserError: (_err, fallback) => fallback
  });
  const interaction = {
    commandName: "lock-channel",
    guild: {
      id: "guild-1",
      roles: { everyone: { id: "everyone" } },
      members: { me: { id: "bot" }, fetch: async () => ({ values: () => [][Symbol.iterator]() }) }
    },
    user: { id: "admin-1" },
    options: {
      getSubcommand: () => "",
      getInteger: () => null,
      getString: () => "mentenanta",
      getChannel: () => channel,
      getAttachment: () => null
    },
    isChatInputCommand: () => true
  };

  await showingRefusal(handler.handle(interaction, []), text => responses.push(text));

  assert.deepEqual(edits, [false, true]);
  assert.match(JSON.stringify(responses[0]), /Eroare la modificarea permisiunilor/);
});

test("doua /lock-channel pornite deodata blocheaza canalul o singura data si tin minte permisiunea dinainte", async () => {
  let sendMessages: boolean | null = null;
  const lockedChannelIds: string[] = [];
  const lockedChannelPermissions: { channelId: string; sendMessages: "allow" | "deny" | "inherit" }[] = [];
  const notices: unknown[] = [];
  const responses: string[] = [];
  const pause = () => new Promise(resolve => setImmediate(resolve));
  const channel = {
    id: "channel-1",
    permissionOverwrites: {
      cache: { get: () => ({ allow: { has: () => sendMessages === true }, deny: { has: () => sendMessages === false } }) },
      edit: async (_roleId: string, permissions: { SendMessages: boolean | null }) => { sendMessages = permissions.SendMessages; await pause(); }
    },
    send: async (notice: unknown) => { notices.push(notice); await pause(); },
    permissionsFor: () => ({ has: () => true })
  };
  const handler = securityInteractionHandler.buildCommandHandler({
    logger: () => undefined,
    NewAccountAlertDeliveryModel: inertRuntimeModels().NewAccountAlertDeliveryModel,
    ChannelLockRecoveryModel: inertRuntimeModels().ChannelLockRecoveryModel,
    PermissionRequestModel: inertRuntimeModels().PermissionRequestModel,
    RaidIncidentModel: inertRuntimeModels().RaidIncidentModel,
    AdRequestModel: inertRuntimeModels().AdRequestModel,
    AdAttemptModel: inertRuntimeModels().AdAttemptModel,
    OperationJournalModel: createOperationJournalTestModel(),
    captureRaidBaseline: async () => true,
    captureWebhookBaseline: async () => true,
    GuildModel: {
      updateOne: async (_filter, update) => {
        await pause();
        if (lockedChannelIds.includes("channel-1")) return { modifiedCount: 0 };
        lockedChannelIds.push("channel-1");
        lockedChannelPermissions.push({ channelId: "channel-1", sendMessages: JSON.stringify(update).includes('"sendMessages":"inherit"') ? "inherit" : "deny" });
        return { modifiedCount: 1 };
      }
    },
    getGuildSettings: async () => ({ lockedChannelIds: [...lockedChannelIds], lockedChannelPermissions: [...lockedChannelPermissions] }),
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload) => { responses.push(JSON.stringify(payload)); return payload; },
    checkChannelPermissions: async () => null,
    formatUserError: (_err, fallback) => fallback
  });
  const lock = () => showingRefusal(handler.handle({
    commandName: "lock-channel",
    guild: { id: "guild-1", roles: { everyone: { id: "everyone" } }, members: { me: { id: "bot" }, fetch: async () => ({ values: () => [][Symbol.iterator]() }) } },
    user: { id: "admin-1" },
    options: { getSubcommand: () => "", getInteger: () => null, getString: () => "mentenanta", getChannel: () => channel, getAttachment: () => null },
    isChatInputCommand: () => true
  }, []), text => responses.push(text));

  await Promise.all([lock(), pause().then(lock)]);

  assert.deepEqual(lockedChannelPermissions, [{ channelId: "channel-1", sendMessages: "inherit" }]);
  assert.equal(notices.length, 1);
  assert.match(responses.join("\n"), /deja blocat/);
});

function lockRollbackScenario(options: {
  command: "lock-channel" | "unlock-channel";
  failEditFrom: number;
  failEditUntil: number;
  settings: { lockedChannelIds: string[]; lockedChannelPermissions: Array<{ channelId: string; sendMessages: "allow" | "deny" | "inherit" }> };
  settingsUnavailable?: boolean;
}) {
  const edits: Array<boolean | null> = [];
  const responses: unknown[] = [];
  let editCalls = 0;
  const channel = {
    id: "channel-1",
    permissionOverwrites: {
      cache: {
        get: () => ({
          allow: { has: (permission: string) => permission === "SendMessages" },
          deny: { has: () => false }
        })
      },
      edit: async (_roleId: string, permissions: { SendMessages: boolean | null }) => {
        editCalls++;
        edits.push(permissions.SendMessages);
        if (editCalls >= options.failEditFrom && editCalls <= options.failEditUntil) throw new Error("discord rollback failed");
      }
    },
    send: async () => undefined,
    permissionsFor: () => ({ has: () => true })
  };
  const handler = securityInteractionHandler.buildCommandHandler({
    logger: () => undefined,
    NewAccountAlertDeliveryModel: inertRuntimeModels().NewAccountAlertDeliveryModel,
    ChannelLockRecoveryModel: inertRuntimeModels().ChannelLockRecoveryModel,
    PermissionRequestModel: inertRuntimeModels().PermissionRequestModel,
    RaidIncidentModel: inertRuntimeModels().RaidIncidentModel,
    AdRequestModel: inertRuntimeModels().AdRequestModel,
    AdAttemptModel: inertRuntimeModels().AdAttemptModel,
    OperationJournalModel: createOperationJournalTestModel(),
    captureRaidBaseline: async () => true,
    captureWebhookBaseline: async () => true,
    GuildModel: { updateOne: async () => { throw new Error("mongo unavailable"); } },
    getGuildSettings: async () => {
      if (options.settingsUnavailable) throw new Error("mongo indisponibil");
      return options.settings;
    },
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload) => { responses.push(payload); return payload; },
    checkChannelPermissions: async () => null,
    formatUserError: (_err, fallback) => fallback
  });
  const interaction = {
    commandName: options.command,
    guild: {
      id: "guild-1",
      roles: { everyone: { id: "everyone" } },
      members: { me: { id: "bot" }, fetch: async () => ({ values: () => [][Symbol.iterator]() }) }
    },
    user: { id: "admin-1" },
    options: {
      getSubcommand: () => "",
      getInteger: () => null,
      getString: () => "mentenanta",
      getChannel: () => channel,
      getAttachment: () => null
    },
    isChatInputCommand: () => true
  };
  return { handler, interaction, responses, edits, calls: () => editCalls };
}

test("/lock-channel: persistenta esueaza SI rollback-ul Discord esueaza -> stare divergenta explicita, nu eroare generica (audit 154b #4)", async () => {
  const scenario = lockRollbackScenario({
    command: "lock-channel",
    failEditFrom: 2,
    failEditUntil: 99,
    settings: { lockedChannelIds: [], lockedChannelPermissions: [] }
  });

  await scenario.handler.handle(scenario.interaction, []);

  const body = JSON.stringify(scenario.responses[0]);
  assert.match(body, /Stare divergenta/, "divergenta Discord/Mongo e vizibila");
  assert.match(body, /persistenta = NESALVATA/);
  assert.match(body, /SendMessages la .allow./, "mesajul spune exact starea de restaurat (allow/deny/inherit)");
  assert.doesNotMatch(body, /Eroare la modificarea permisiunilor/, "nu mai raporteaza doar eroarea generica");
  assert.equal(scenario.calls(), 3, "revenirea a fost reincercata (1 aplicare + 2 incercari de rollback)");
});

test("/unlock-channel: persistenta esueaza SI rollback-ul Discord esueaza -> stare divergenta explicita (audit 154b #4)", async () => {
  const scenario = lockRollbackScenario({
    command: "unlock-channel",
    failEditFrom: 2,
    failEditUntil: 99,
    settings: { lockedChannelIds: ["channel-1"], lockedChannelPermissions: [{ channelId: "channel-1", sendMessages: "deny" }] }
  });

  const result = await scenario.handler.handle(scenario.interaction, []);
  assert.equal(handledCommandErrorOf(result) !== null, true, "auditul nu are voie sa scrie Access granted.");

  const body = JSON.stringify(scenario.responses[0]);
  assert.match(body, /deblocarea/, "cazul unlock e raportat separat");
  assert.match(body, /Stare divergenta/);
  assert.match(body, /SendMessages la .deny./, "restaurarea exacta pentru unlock");
});

test("/lock-channel: rollback-ul Discord reuseste dupa reincercare -> stare consistenta, eroare generica (audit 154b #4)", async () => {
  const scenario = lockRollbackScenario({
    command: "lock-channel",
    failEditFrom: 2,
    failEditUntil: 2,
    settings: { lockedChannelIds: [], lockedChannelPermissions: [] }
  });

  await showingRefusal(scenario.handler.handle(scenario.interaction, []), text => scenario.responses.push(text));

  const body = JSON.stringify(scenario.responses[0]);
  assert.match(body, /Eroare la modificarea permisiunilor/, "rollback reusit la retry -> stare consistenta -> eroare generica e corecta");
  assert.doesNotMatch(body, /Stare divergenta/);
  assert.equal(scenario.calls(), 3, "prima incercare de rollback a esuat, a doua a reusit");
});

test("/lock-channel trimite anuntul de blocare cu send legat de canal, nu detasat (audit #4)", async () => {
  const responses: unknown[] = [];
  const channel = {
    id: "channel-1",
    delivered: [] as unknown[],
    permissionOverwrites: {
      cache: {
        get: () => ({
          allow: { has: (permission: string) => permission === "SendMessages" },
          deny: { has: () => false }
        })
      },
      edit: async () => undefined
    },
    send(payload: unknown): Promise<unknown> {
      this.delivered.push(payload);
      return Promise.resolve(undefined);
    },
    permissionsFor: () => ({ has: () => true })
  };
  const handler = securityInteractionHandler.buildCommandHandler({
    logger: () => undefined,
    NewAccountAlertDeliveryModel: inertRuntimeModels().NewAccountAlertDeliveryModel,
    ChannelLockRecoveryModel: inertRuntimeModels().ChannelLockRecoveryModel,
    PermissionRequestModel: inertRuntimeModels().PermissionRequestModel,
    RaidIncidentModel: inertRuntimeModels().RaidIncidentModel,
    AdRequestModel: inertRuntimeModels().AdRequestModel,
    AdAttemptModel: inertRuntimeModels().AdAttemptModel,
    OperationJournalModel: createOperationJournalTestModel(),
    captureRaidBaseline: async () => true,
    captureWebhookBaseline: async () => true,
    GuildModel: { updateOne: async () => ({ modifiedCount: 1 }) },
    getGuildSettings: async () => ({ lockedChannelIds: [], lockedChannelPermissions: [] }),
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload) => {
      responses.push(payload);
      return payload;
    },
    checkChannelPermissions: async () => null,
    formatUserError: (_err, fallback) => fallback
  });
  const interaction = {
    commandName: "lock-channel",
    guild: {
      id: "guild-1",
      roles: { everyone: { id: "everyone" } },
      members: { me: { id: "bot" }, fetch: async () => ({ values: () => [][Symbol.iterator]() }) }
    },
    user: { id: "admin-1" },
    options: {
      getSubcommand: () => "",
      getInteger: () => null,
      getString: () => "mentenanta",
      getChannel: () => channel,
      getAttachment: () => null
    },
    isChatInputCommand: () => true
  };

  await handler.handle(interaction, []);

  assert.equal(channel.delivered.length, 1, "anuntul de blocare a fost livrat cu this legat de canal");
  assert.match(JSON.stringify(responses[responses.length - 1]), /blocat/);
});

test("setarea unui canal de alerta este refuzata daca lipseste o permisiune obligatorie", async () => {
  let writes = 0;
  const responses: unknown[] = [];
  const handler = securityInteractionHandler.buildCommandHandler({
    logger: () => undefined,
    NewAccountAlertDeliveryModel: inertRuntimeModels().NewAccountAlertDeliveryModel,
    ChannelLockRecoveryModel: inertRuntimeModels().ChannelLockRecoveryModel,
    PermissionRequestModel: inertRuntimeModels().PermissionRequestModel,
    RaidIncidentModel: inertRuntimeModels().RaidIncidentModel,
    AdRequestModel: inertRuntimeModels().AdRequestModel,
    AdAttemptModel: inertRuntimeModels().AdAttemptModel,
    OperationJournalModel: createOperationJournalTestModel(),
    captureRaidBaseline: async () => true,
    captureWebhookBaseline: async () => true,
    GuildModel: {
      updateOne: async () => {
        writes++;
        return { modifiedCount: 1 };
      }
    },
    getGuildSettings: async () => null,
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload) => {
      responses.push(payload);
      return payload;
    },
    checkChannelPermissions: async () => ({
      viewChannel: true,
      sendMessages: true,
      embedLinks: false
    }),
    formatUserError: (_err, fallback) => fallback
  });
  const interaction = {
    commandName: "set",
    guild: { id: "guild-1" },
    options: {
      getSubcommand: () => "threat-alert-channel",
      getInteger: () => null,
      getString: () => null,
      getChannel: () => ({ id: "channel-1" })
    },
    isChatInputCommand: () => true
  };

  await showingRefusal(handler.handle(interaction, []), text => responses.push(text));

  assert.equal(writes, 0);
  assert.match(JSON.stringify(responses[0]), /Embed Links/);
});

test("/start moderation-guard refuza activarea cand botului ii lipsesc View Audit Log / Kick Members / pozitia ierarhica (audit, F-02)", async () => {
  const writes: Array<Record<string, unknown>> = [];
  const responses: string[] = [];
  const handler = securityInteractionHandler.buildCommandHandler({
    logger: () => undefined,
    NewAccountAlertDeliveryModel: inertRuntimeModels().NewAccountAlertDeliveryModel,
    ChannelLockRecoveryModel: inertRuntimeModels().ChannelLockRecoveryModel,
    PermissionRequestModel: inertRuntimeModels().PermissionRequestModel,
    RaidIncidentModel: inertRuntimeModels().RaidIncidentModel,
    AdRequestModel: inertRuntimeModels().AdRequestModel,
    AdAttemptModel: inertRuntimeModels().AdAttemptModel,
    OperationJournalModel: createOperationJournalTestModel(),
    captureRaidBaseline: async () => true,
    captureWebhookBaseline: async () => true,
    GuildModel: { updateOne: async (_filter, update: Record<string, unknown>) => { writes.push(update); return { modifiedCount: 1 }; } },
    getGuildSettings: async () => ({ moderationGuardEnabled: false, permissionRequestChannelId: "security" }),
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload: unknown) => { responses.push(textOf(valueAt(payload, "content"))); return payload; },
    checkChannelPermissions: async () => ({ viewChannel: true, sendMessages: true, embedLinks: true }),
    formatUserError: (_err, fallback) => fallback
  });
  const interaction = {
    commandName: "start",
    guild: {
      id: "guild-1",
      members: { me: { id: "bot", permissions: { has: () => false }, roles: { highest: { position: 0 } } }, fetch: async () => ({ values: () => [][Symbol.iterator]() }) },
      channels: { fetch: async () => ({ send: async () => undefined }) }
    },
    options: { getSubcommand: () => "moderation-guard", getInteger: () => null, getString: () => null, getChannel: () => null },
    isChatInputCommand: () => true
  };

  await showingRefusal(handler.handle(interaction, []), text => responses.push(text));

  assert.equal(writes.length, 0, "poarta NU e activata cand botul nu poate elimina un bot neaprobat");
  assert.match(responses[0], /View Audit Log/);
  assert.match(responses[0], /Kick Members/);
  assert.match(responses[0], /ierarhie|@everyone/);
});

test("/start moderation-guard porneste cand botul are toate permisiunile si pozitia (audit, F-02)", async () => {
  const writes: Array<Record<string, unknown>> = [];
  const handler = securityInteractionHandler.buildCommandHandler({
    logger: () => undefined,
    NewAccountAlertDeliveryModel: inertRuntimeModels().NewAccountAlertDeliveryModel,
    ChannelLockRecoveryModel: inertRuntimeModels().ChannelLockRecoveryModel,
    PermissionRequestModel: inertRuntimeModels().PermissionRequestModel,
    RaidIncidentModel: inertRuntimeModels().RaidIncidentModel,
    AdRequestModel: inertRuntimeModels().AdRequestModel,
    AdAttemptModel: inertRuntimeModels().AdAttemptModel,
    OperationJournalModel: createOperationJournalTestModel(),
    captureRaidBaseline: async () => true,
    captureWebhookBaseline: async () => true,
    GuildModel: { updateOne: async (_filter, update: Record<string, unknown>) => { writes.push(update); return { modifiedCount: 1 }; } },
    getGuildSettings: async () => ({ moderationGuardEnabled: false, permissionRequestChannelId: "security" }),
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload) => payload,
    checkChannelPermissions: async () => ({ viewChannel: true, sendMessages: true, embedLinks: true }),
    formatUserError: (_err, fallback) => fallback
  });
  const interaction = {
    commandName: "start",
    guild: {
      id: "guild-1",
      members: { me: { id: "bot", permissions: { has: () => true }, roles: { highest: { position: 5 } } }, fetch: async () => ({ values: () => [][Symbol.iterator]() }) },
      channels: { fetch: async () => ({ send: async () => undefined }) }
    },
    options: { getSubcommand: () => "moderation-guard", getInteger: () => null, getString: () => null, getChannel: () => null },
    isChatInputCommand: () => true
  };

  await handler.handle(interaction, []);

  assert.deepEqual(writes[0], { $set: { moderationGuardEnabled: true } });
});

test("/stop moderation-guard pastreaza poarta activa daca anularea aprobarilor esueaza", async () => {
  const responses: string[] = [];
  const handler = securityInteractionHandler.buildCommandHandler({
    logger: () => undefined,
    NewAccountAlertDeliveryModel: inertRuntimeModels().NewAccountAlertDeliveryModel,
    ChannelLockRecoveryModel: inertRuntimeModels().ChannelLockRecoveryModel,
    RaidIncidentModel: inertRuntimeModels().RaidIncidentModel,
    AdRequestModel: inertRuntimeModels().AdRequestModel,
    AdAttemptModel: inertRuntimeModels().AdAttemptModel,
    OperationJournalModel: createOperationJournalTestModel(),
    captureRaidBaseline: async () => true,
    captureWebhookBaseline: async () => true,
    GuildModel: { updateOne: async () => { throw new Error("mongo unavailable"); } },
    PermissionRequestModel: permissionRequestStore(),
    getGuildSettings: async () => ({ moderationGuardEnabled: true, permissionRequestChannelId: "security" }),
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload: unknown) => { responses.push(textOf(valueAt(payload, "content"))); return payload; },
    checkChannelPermissions: async () => ({ viewChannel: true, sendMessages: true, embedLinks: true }),
    formatUserError: (_err, fallback) => fallback
  });
  const interaction = {
    commandName: "stop",
    guild: { id: "guild-1" },
    options: { getSubcommand: () => "moderation-guard", getInteger: () => null, getString: () => null, getChannel: () => null },
    isChatInputCommand: () => true
  };

  await showingRefusal(handler.handle(interaction, []), text => responses.push(text));

  assert.match(responses[0], /NU a fost oprita/);
  assert.match(responses[0], /Starea anterioara a ramas activa/);
});

test("/lock-channel refuza cand botului ii lipsesc permisiunile efective in canal (View Channel / Manage Roles) inainte de a modifica ceva (audit, #18)", async () => {
  const edits: Array<boolean | null> = [];
  const responses: string[] = [];
  const channel = {
    id: "channel-1",
    permissionOverwrites: {
      cache: { get: () => ({ allow: { has: () => false }, deny: { has: () => false } }) },
      edit: async (_roleId: string, permissions: { SendMessages: boolean | null }) => { edits.push(permissions.SendMessages); }
    },
    permissionsFor: () => ({ has: (flag: bigint) => flag === PermissionFlagsBits.ViewChannel })
  };
  const handler = securityInteractionHandler.buildCommandHandler({
    logger: () => undefined,
    NewAccountAlertDeliveryModel: inertRuntimeModels().NewAccountAlertDeliveryModel,
    ChannelLockRecoveryModel: inertRuntimeModels().ChannelLockRecoveryModel,
    PermissionRequestModel: inertRuntimeModels().PermissionRequestModel,
    RaidIncidentModel: inertRuntimeModels().RaidIncidentModel,
    AdRequestModel: inertRuntimeModels().AdRequestModel,
    AdAttemptModel: inertRuntimeModels().AdAttemptModel,
    OperationJournalModel: createOperationJournalTestModel(),
    captureRaidBaseline: async () => true,
    captureWebhookBaseline: async () => true,
    GuildModel: { updateOne: async () => ({ modifiedCount: 1 }) },
    getGuildSettings: async () => ({ lockedChannelIds: [], lockedChannelPermissions: [] }),
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload: unknown) => { responses.push(textOf(valueAt(payload, "content"))); return payload; },
    checkChannelPermissions: async () => null,
    formatUserError: (_err, fallback) => fallback
  });
  const interaction = {
    commandName: "lock-channel",
    guild: { id: "guild-1", roles: { everyone: { id: "everyone" } }, members: { me: { id: "bot" }, fetch: async () => ({ values: () => [][Symbol.iterator]() }) } },
    user: { id: "admin-1" },
    options: { getSubcommand: () => "", getInteger: () => null, getString: () => "mentenanta", getChannel: () => channel, getAttachment: () => null },
    isChatInputCommand: () => true
  };

  await showingRefusal(handler.handle(interaction, []), text => responses.push(text));

  assert.equal(edits.length, 0, "nu se modifica nicio permisiune cand botul nu are dreptul efectiv");
  assert.match(responses[0] ?? "", /Manage Roles/);
  assert.doesNotMatch(responses[0] ?? "", /View Channel/, "botul ARE View Channel, deci nu apare in lipsa");
});

test("/lock-channel nu atinge nici Mongo, nici permisiunile daca mesajul obligatoriu esueaza", async () => {
  const edits: Array<boolean | null> = [];
  const writes: Array<Record<string, unknown> | readonly Record<string, unknown>[]> = [];
  const responses: string[] = [];
  const channel = {
    id: "channel-1",
    permissionOverwrites: {
      cache: { get: () => ({ allow: { has: () => true }, deny: { has: () => false } }) },
      edit: async (_roleId: string, permissions: { SendMessages: boolean | null }) => { edits.push(permissions.SendMessages); }
    },
    permissionsFor: () => ({ has: () => true }),
    send: async () => { throw new Error("delivery failed"); }
  };
  const handler = securityInteractionHandler.buildCommandHandler({
    logger: () => undefined,
    NewAccountAlertDeliveryModel: inertRuntimeModels().NewAccountAlertDeliveryModel,
    ChannelLockRecoveryModel: inertRuntimeModels().ChannelLockRecoveryModel,
    PermissionRequestModel: inertRuntimeModels().PermissionRequestModel,
    RaidIncidentModel: inertRuntimeModels().RaidIncidentModel,
    AdRequestModel: inertRuntimeModels().AdRequestModel,
    AdAttemptModel: inertRuntimeModels().AdAttemptModel,
    OperationJournalModel: createOperationJournalTestModel(),
    captureRaidBaseline: async () => true,
    captureWebhookBaseline: async () => true,
    GuildModel: { updateOne: async (_filter, update) => { writes.push(update); return { modifiedCount: 1 }; } },
    getGuildSettings: async () => ({ lockedChannelIds: [], lockedChannelPermissions: [] }),
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload: unknown) => { responses.push(textOf(valueAt(payload, "content"))); return payload; },
    checkChannelPermissions: async () => null,
    formatUserError: (_error, fallback) => fallback
  });
  const command = {
    commandName: "lock-channel",
    guild: { id: "guild-1", roles: { everyone: { id: "everyone" } }, members: { me: { id: "bot" }, fetch: async () => ({ values: () => [][Symbol.iterator]() }) } },
    user: { id: "admin-1" },
    options: { getSubcommand: () => "", getInteger: () => null, getString: () => "mentenanta", getChannel: () => channel, getAttachment: () => null },
    isChatInputCommand: () => true
  };

  await showingRefusal(handler.handle(command, []), text => responses.push(text));

  assert.deepEqual(edits, []);
  assert.deepEqual(writes, []);
  assert.match(responses[0] ?? "", /Eroare: mesajul de blocare nu a putut fi trimis, deci canalul nu a fost blocat/);
});

test("/purge refuza cand botului ii lipsesc permisiunile efective in canal (Manage Messages / Read Message History) inainte de bulkDelete (audit, #18)", async () => {
  let bulkCalls = 0;
  const responses: string[] = [];
  const handler = securityInteractionHandler.buildCommandHandler({
    logger: () => undefined,
    NewAccountAlertDeliveryModel: inertRuntimeModels().NewAccountAlertDeliveryModel,
    ChannelLockRecoveryModel: inertRuntimeModels().ChannelLockRecoveryModel,
    PermissionRequestModel: inertRuntimeModels().PermissionRequestModel,
    RaidIncidentModel: inertRuntimeModels().RaidIncidentModel,
    AdRequestModel: inertRuntimeModels().AdRequestModel,
    AdAttemptModel: inertRuntimeModels().AdAttemptModel,
    OperationJournalModel: createOperationJournalTestModel(),
    captureRaidBaseline: async () => true,
    captureWebhookBaseline: async () => true,
    GuildModel: { updateOne: async () => ({ modifiedCount: 1 }) },
    getGuildSettings: async () => null,
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload: unknown) => { responses.push(textOf(valueAt(payload, "content"))); return payload; },
    checkChannelPermissions: async () => null,
    formatUserError: (_err, fallback) => fallback
  });
  const interaction = {
    commandName: "purge-amount",
    guild: { id: "guild-1", members: { me: { id: "bot" }, fetch: async () => ({ values: () => [][Symbol.iterator]() }) } },
    channel: {
      bulkDelete: async () => { bulkCalls++; return new Map<string, never>(); },
      permissionsFor: () => ({ has: (flag: bigint) => flag === PermissionFlagsBits.ViewChannel })
    },
    options: { getSubcommand: () => "", getInteger: () => 5, getString: () => null, getChannel: () => null },
    isChatInputCommand: () => true
  };

  await showingRefusal(handler.handle(interaction, []), text => responses.push(text));

  assert.equal(bulkCalls, 0, "bulkDelete nu e apelat cand lipsesc permisiunile efective");
  assert.match(responses[0] ?? "", /Manage Messages/);
  assert.match(responses[0] ?? "", /Read Message History/);
});

for (const command of ["lock-channel", "unlock-channel"] as const) {
  test(`/${command}: daca setarile nu pot fi citite, canalul ramane neatins si comanda raporteaza eroarea`, async () => {
    const scenario = lockRollbackScenario({
      command,
      failEditFrom: 99,
      failEditUntil: 99,
      settings: { lockedChannelIds: ["channel-1"], lockedChannelPermissions: [{ channelId: "channel-1", sendMessages: "allow" }] },
      settingsUnavailable: true
    });

    await assert.rejects(async () => { await scenario.handler.handle(scenario.interaction, []); }, /mongo indisponibil/);

    assert.deepEqual(scenario.edits, []);
    assert.deepEqual(scenario.responses, [], "un raspuns de tip canalul nu este blocat ar fi fals");
  });
}
