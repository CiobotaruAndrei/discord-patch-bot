"use strict";

import { receivedSubcommand } from "../../command-routing/commandMatch.js";
import type { GameConfig } from "../../../config/configTypes.js";
import type { SubscriptionFamily, SubscriptionInteraction, SubscriptionInteractionDeps } from "./subscriptionCommandContracts.js";
import { commandFailure } from "../../command-routing/commandFailure.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { refusal } from "../../../shared/commandReply.js";

type StartStopFactoryDeps = Pick<
  SubscriptionInteractionDeps,
  "logger" | "safeDefer" | "safeEdit" | "canSendEmbeds" | "listMissingChannelPerms" | "missingChannelPermsMessage"
>;

export function createStartStopHandlers(deps: StartStopFactoryDeps, families: Record<string, SubscriptionFamily>) {
  const { logger, safeDefer, canSendEmbeds, listMissingChannelPerms, missingChannelPermsMessage } = deps;

  async function handleStartInteraction(interaction: SubscriptionInteraction, games: readonly GameConfig[]) {
    const sub = receivedSubcommand(interaction);
    const guildId = interaction.guild?.id;
    if (!guildId) return undefined;
    await safeDefer(interaction, true);

    const botId = interaction.client?.user?.id;
    if (!botId || !canSendEmbeds(interaction.channel, botId)) {
      throw refusal(missingChannelPermsMessage(botId ? listMissingChannelPerms(interaction.channel, botId) : null));
    }
    if (!interaction.channel) {
      throw refusal(missingChannelPermsMessage());
    }

    const family = families[sub];
    if (family) return family.start(interaction, guildId, interaction.channel, games);

    logger?.("WARN", "START_COMMAND", `Subcomanda /start necunoscuta: ${sub}`);
    throw refusal(tr`Subcomanda \`/start ${sub}\` nu este recunoscuta.`);
  }

  async function handleStopInteraction(interaction: SubscriptionInteraction, games: readonly GameConfig[] = []) {
    const sub = receivedSubcommand(interaction);
    const guildId = interaction.guild?.id;
    if (!guildId) return undefined;
    await safeDefer(interaction, true);

    const family = families[sub];
    if (family) {
      try {
        return await family.stop(interaction, guildId, games);
      } catch (err: unknown) {
        throw commandFailure(err, tr`Eroare la baza de date.`);
      }
    }

    logger?.("WARN", "STOP_COMMAND", `Subcomanda /stop necunoscuta: ${sub}`);
    throw refusal(tr`Subcomanda \`/stop ${sub}\` nu este recunoscuta.`);
  }

  return { handleStartInteraction, handleStopInteraction };
}
