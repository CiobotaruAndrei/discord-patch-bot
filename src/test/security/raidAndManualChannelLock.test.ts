import { requiredText } from "../requiredValues.js";
import { inertRuntimeModels } from "../app/inertRuntimeModels.js";
import { createOperationJournalTestModel } from "../operationJournalTestModel.js";
import test from "node:test";
import assert from "node:assert/strict";

import securityInteractionHandler from "../../features/protection-settings/commands/securityInteractionHandler.js";
import { adaptRaidGuild } from "../../app/runtime/antiRaidGuildAdapter.js";
import { createRaidIncidentRepository } from "../../features/anti-raid/antiRaidIncidentRepository.js";
import { valueAt } from "../recordedValuePath.js";
import { textOf } from "../../shared/unknownValues.js";
import { moduleContext } from "../moduleContextStub.js";
import { raidIncidentStore } from "./raidIncidentStore.js";
import { showingRefusal } from "../shownReplyText.js";

type LockState = "allow" | "deny" | "inherit";

async function server() {
  const model = raidIncidentStore();
  const incidents = createRaidIncidentRepository(model);
  const incident = await incidents.open({ guildId: "g1", triggerReason: "spam", stage: "containment" });
  const id = requiredText(incident?._id);
  await incidents.lockChannel(id, "c1", null);

  let sendMessages: boolean | null = false;
  let locked: { id: string; previous: LockState } | null = null;
  const replies: string[] = [];
  const channel = {
    id: "c1",
    permissionOverwrites: {
      cache: { get: () => ({ allow: { has: () => sendMessages === true }, deny: { has: () => sendMessages === false } }) },
      edit: async (_roleId: string, permissions: { SendMessages?: boolean | null }) => {
        if (permissions.SendMessages !== undefined) sendMessages = permissions.SendMessages;
      }
    },
    send: async () => undefined,
    permissionsFor: () => ({ has: () => true })
  };
  const settings = async () => ({
    lockedChannelIds: locked ? [locked.id] : [],
    lockedChannelPermissions: locked ? [{ channelId: locked.id, sendMessages: locked.previous }] : []
  });
  const handler = securityInteractionHandler.buildCommandHandler({
    logger: () => undefined,
    NewAccountAlertDeliveryModel: inertRuntimeModels().NewAccountAlertDeliveryModel,
    OperationJournalModel: createOperationJournalTestModel(),
    ChannelLockRecoveryModel: inertRuntimeModels().ChannelLockRecoveryModel,
    PermissionRequestModel: inertRuntimeModels().PermissionRequestModel,
    AdRequestModel: inertRuntimeModels().AdRequestModel,
    AdAttemptModel: inertRuntimeModels().AdAttemptModel,
    captureRaidBaseline: async () => true,
    captureWebhookBaseline: async () => true,
    GuildModel: {
      updateOne: async (_filter, update) => {
        const previous = valueAt(update, 0, "$set", "lockedChannelPermissions", "$concatArrays", 1, "$cond", 2, 0, "sendMessages");
        locked = previous === undefined ? null : { id: "c1", previous: textOf(previous) === "inherit" ? "inherit" : "deny" };
        return { modifiedCount: 1 };
      }
    },
    RaidIncidentModel: model,
    getGuildSettings: settings,
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload) => { replies.push(textOf(valueAt(payload, "content"))); return payload; },
    checkChannelPermissions: async () => null
  });
  const run = (commandName: "lock-channel" | "unlock-channel") => handler.handle({
    commandName,
    guild: {
      id: "g1",
      roles: { everyone: { id: "g1" } },
      members: { me: { id: "bot" }, fetch: async () => ({ values: () => [][Symbol.iterator]() }) }
    },
    user: { id: "admin-1" },
    options: { getSubcommand: () => "", getInteger: () => null, getString: () => "mentenanta", getChannel: () => channel, getAttachment: () => null },
    isChatInputCommand: () => true
  }, []);
  const raidGuild = adaptRaidGuild(moduleContext<object>({
    id: "g1",
    roles: { everyone: { id: "g1" } },
    channels: { cache: { get: () => channel } }
  }), "g1", settings, () => undefined);

  return { incidents, id, run, raidGuild, replies, sendMessages: () => sendMessages };
}

test("/lock-channel in timpul lockdown-ului anti-raid ramane valabil dupa raid, iar /unlock-channel redeschide canalul", async () => {
  const setup = await server();
  await setup.run("lock-channel");

  assert.equal(await setup.raidGuild.unlockChannel("c1", null), true);
  assert.equal(setup.sendMessages(), false, "sfarsitul raidului nu are voie sa ridice blocarea ceruta de admin");

  await setup.incidents.markChannelRestored(setup.id, "c1");
  await setup.run("unlock-channel");
  assert.equal(setup.sendMessages(), null, "starea retinuta e cea de dinainte de raid, nu blocarea pusa de anti-raid");
});

test("/unlock-channel nu deschide un canal cat timp anti-raid il tine blocat si spune de ce", async () => {
  const setup = await server();
  await showingRefusal(setup.run("unlock-channel"), text => setup.replies.push(text));
  assert.match(setup.replies.at(-1) ?? "", /blocat acum de anti-raid.*force-stop/);

  await showingRefusal(setup.run("lock-channel"), text => setup.replies.push(text));
  await showingRefusal(setup.run("unlock-channel"), text => setup.replies.push(text));
  assert.match(setup.replies.at(-1) ?? "", /ramane blocat din `\/lock-channel`/);
  assert.equal(setup.sendMessages(), false);
});

test("fara blocare manuala, sfarsitul raidului readuce permisiunea initiala", async () => {
  const setup = await server();
  assert.equal(await setup.raidGuild.unlockChannel("c1", null), true);
  assert.equal(setup.sendMessages(), null);
});
