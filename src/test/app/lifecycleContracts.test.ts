import test from "node:test";
import { moduleContext } from "../moduleContextStub.js";
import { recordingLifecycleClient } from "../lifecycleClientTestKit.js";
import assert from "node:assert/strict";

import type {
  LifecycleDiscordChannel,
  LifecycleDiscordGuild,
  LifecycleDiscordInteraction,
  LifecycleEventClient
} from "../../app/lifecycle/lifecycleContracts.js";
import type { RegisterDiscordEventsDeps } from "../../app/lifecycle/events.js";

type NotUnknown<T> = unknown extends T ? false : true;
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

type HandleInteractionParam = Parameters<RegisterDiscordEventsDeps["commands"]["handleInteraction"]>[0];
type CanSendEmbedsParam = Parameters<RegisterDiscordEventsDeps["commands"]["canSendEmbeds"]>[0];
type EventsClient = RegisterDiscordEventsDeps["client"];

type ContractChecks = [
  NotUnknown<HandleInteractionParam>,
  NotUnknown<CanSendEmbedsParam>,
  Same<HandleInteractionParam, LifecycleDiscordInteraction>,
  Same<CanSendEmbedsParam, LifecycleDiscordChannel>,
  Same<EventsClient, LifecycleEventClient>
];

const contractChecks: ContractChecks = [true, true, true, true, true];

test("contractele lifecycle nu mai expun unknown pentru interactiune, canal si client", () => {
  assert.equal(contractChecks.length, 5);
  assert.ok(contractChecks.every(check => check === true));
});

test("un client discord.js-like satisface structural LifecycleEventClient, iar listener-ele primesc tipurile dedicate", async () => {
  const { client, emit } = recordingLifecycleClient();

  const replies: unknown[] = [];
  const answer = async (interaction: LifecycleDiscordInteraction): Promise<void> => {
    if (interaction.isRepliable()) replies.push(await interaction.reply({ content: "pong" }));
  };
  client.on("interactionCreate", interaction => answer(interaction).catch(assert.fail));
  client.on("guildCreate", (guild: LifecycleDiscordGuild) => {
    replies.push(guild.id);
  });

  await emit("interactionCreate", moduleContext<LifecycleDiscordInteraction>({ isRepliable: () => true, reply: async (payload: unknown) => payload }));
  await emit("guildCreate", { id: "guild-1" });

  assert.deepEqual(replies, [{ content: "pong" }, "guild-1"]);
});
