"use strict";

import { createFailureLog } from "../../../shared/failureLog.js";
import type { LoggerFunction } from "../../../shared/logging.js";
import type { GuildWriteModel } from "../guildDocumentWrites.js";
import { isCommand, matchesGuildCommand, receivedSubcommand, subcommandOf } from "../../command-routing/commandMatch.js";
import type {
  AlwaysReplies,
  ChatInputInteraction,
  IntegerOption,
  StringOption,
  SubcommandGroupOption,
  SubcommandOption
} from "../../command-routing/discordInteractionPorts.js";
import { savePreferences } from "../guildConfigRepository.js";
import { saveDiscountFilters } from "../../subscriptions/subscriptionStateRepository.js";
import { SET_PLAN_SUBCOMMANDS, buildSetUpdatePlan } from "./setUpdatePlan.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";

import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import { isSecuritySetSubcommand } from "../../command-catalog/securitySubcommands.js";
import { commandFailure } from "../../command-routing/commandFailure.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { refusal } from "../../../shared/commandReply.js";

type DiscordInteraction = ChatInputInteraction<SubcommandGroupOption & SubcommandOption & StringOption & IntegerOption> & AlwaysReplies;

type StoredPriceSettings = { currency?: string | null; maxAbsolutePrice?: number } | null;

type SetInteractionDeps = {
  GuildModel: GuildWriteModel;
  safeDefer: (interaction: DiscordInteraction, ephemeral?: boolean) => Promise<void>;
  safeEdit: (interaction: DiscordInteraction, content: string) => Promise<unknown>;
  logger: LoggerFunction;
  SUPPORTED_CURRENCIES: Record<string, unknown>;
  getGuildSettings?: (guildId: string) => Promise<StoredPriceSettings>;
};

type SetContext = SetInteractionDeps & {
};

function createSetInteractionHandler(deps: SetInteractionDeps) {
  const {
    GuildModel, safeDefer, safeEdit, logger,
    SUPPORTED_CURRENCIES, getGuildSettings
  } = deps;

  const failures = createFailureLog(logger, "SET_COMMAND");

  async function currencyChange(guildId: string, currency: string | undefined): Promise<{ warning: string } | null> {
    if (currency === undefined) return null;
    const settings = await getGuildSettings?.(guildId).catch(failures.instead("getGuildSettings", null, guildId));
    if (settings?.currency === currency) return null;
    const maxPrice = settings?.maxAbsolutePrice ?? 0;
    return {
      warning: maxPrice > 0
        ? tr`\n:warning: Pretul maxim ramane ${maxPrice}, dar acum inseamna ${maxPrice} ${currency}. Daca nu mai e potrivit, schimba-l cu \`/set maxprice\`.`
        : ""
    };
  }

  async function handleSetInteraction(interaction: DiscordInteraction): Promise<unknown> {
    if (!interaction.guild) return undefined;
    const guildId = interaction.guild.id;
    const sub = subcommandOf(interaction, "set", SET_PLAN_SUBCOMMANDS);
    await safeDefer(interaction, true);

    const plan = buildSetUpdatePlan(sub, interaction, SUPPORTED_CURRENCIES);

    if (plan.refused) throw refusal(plan.refused);
    if (!plan.confirmMsg || Object.keys({ ...plan.preferences, ...plan.discountFilters }).length === 0) {
      logger("WARN", "SET_COMMAND", `Subcomanda /set necunoscuta: ${receivedSubcommand(interaction)}`);
      throw refusal(tr`Subcomanda \`/set ${receivedSubcommand(interaction)}\` nu este recunoscuta. Foloseste \`/help\` pentru lista.`);
    }

    try {
      if (Object.keys(plan.discountFilters).length === 0) {
        await savePreferences(GuildModel, guildId, plan.preferences);
        return safeEdit(interaction, plan.confirmMsg);
      }
      const changedCurrency = await currencyChange(guildId, plan.discountFilters.currency);
      await saveDiscountFilters(GuildModel, guildId, plan.discountFilters, changedCurrency !== null);
      return safeEdit(interaction, plan.confirmMsg + tr` *(coada de pending a fost resetata)*` + (changedCurrency?.warning ?? ""));
    } catch (err: unknown) {
      throw commandFailure(err, tr`Eroare la salvarea preferintelor.`);
    }
  }

  return { handleSetInteraction };
}

function isDirectSetCommand(interaction: unknown): boolean {
  return matchesGuildCommand(interaction, "set")
    && !isCommand(interaction, "set games", "set role", "set add games", "set remove games", "set admin-command-access")
    && !isSecuritySetSubcommand(receivedSubcommand(interaction));
}

function buildSetCommandHandler(target: SetContext) {
  const handlers = createSetInteractionHandler({
    GuildModel: target.GuildModel,
    safeDefer: target.safeDefer,
    safeEdit: target.safeEdit,
    logger: target.logger,
    SUPPORTED_CURRENCIES: target.SUPPORTED_CURRENCIES,
    getGuildSettings: target.getGuildSettings
  });

  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isDirectSetCommand(interaction),
    handle: (interaction) => handlers.handleSetInteraction(interaction)
  };
  return { handlers, ...command };
}

export default { buildCommandHandler: buildSetCommandHandler };

export const SET_HANDLER_KEYS = [
  "GuildModel",
  "SUPPORTED_CURRENCIES",
  "getGuildSettings",
  "logger",
  "safeDefer",
  "safeEdit"
] as const;

export type SetKeysProof = Proven<ExactKeys<Parameters<typeof buildSetCommandHandler>[0], typeof SET_HANDLER_KEYS>>;
