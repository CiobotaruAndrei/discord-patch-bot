"use strict";

import { receivedSubcommand } from "../../command-routing/commandMatch.js";
import { handledCommandError } from "../../admin-access/commandOutcome.js";
import { errorDetail } from "../../../shared/errors.js";
import type { GameConfig } from "../../../config/configTypes.js";
import type { SubscriptionFamily, SubscriptionInteraction, SubscriptionInteractionDeps } from "./subscriptionCommandContracts.js";
import { tr } from "../../../shared/language/botLanguage.js";

type StartStopFactoryDeps = Pick<
  SubscriptionInteractionDeps,
  "logger" | "safeDefer" | "safeEdit" | "canSendEmbeds" | "listMissingChannelPerms" | "missingChannelPermsMessage" | "formatUserError"
>;

export function createStartStopHandlers(deps: StartStopFactoryDeps, families: Record<string, SubscriptionFamily>) {
  const { logger, safeDefer, safeEdit, canSendEmbeds, listMissingChannelPerms, missingChannelPermsMessage, formatUserError } = deps;

  async function handleStartInteraction(interaction: SubscriptionInteraction, games: readonly GameConfig[]) {
    const sub = receivedSubcommand(interaction);
    const guildId = interaction.guild?.id;
    if (!guildId) return undefined;
    await safeDefer(interaction, true);

    const botId = interaction.client?.user?.id;
    if (!botId || !canSendEmbeds(interaction.channel, botId)) {
      return safeEdit(interaction, missingChannelPermsMessage(botId ? listMissingChannelPerms(interaction.channel, botId) : null));
    }
    if (!interaction.channel) {
      return safeEdit(interaction, missingChannelPermsMessage());
    }

    const family = families[sub];
    if (family) return family.start(interaction, guildId, interaction.channel, games);

    logger?.("WARN", "START_COMMAND", `Subcomanda /start necunoscuta: ${sub}`);
    return safeEdit(interaction, tr`Eroare: Subcomanda \`/start ${sub}\` nu este recunoscuta.`);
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
        await safeEdit(interaction, formatUserError(err, tr`Eroare la baza de date.`));
        return handledCommandError(errorDetail(err));
      }
    }

    logger?.("WARN", "STOP_COMMAND", `Subcomanda /stop necunoscuta: ${sub}`);
    return safeEdit(interaction, tr`Eroare: Subcomanda \`/stop ${sub}\` nu este recunoscuta.`);
  }

  return { handleStartInteraction, handleStopInteraction };
}
