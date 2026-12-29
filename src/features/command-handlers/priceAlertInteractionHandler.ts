"use strict";

import { matchesCommand } from "../command-registry/commandMatch.js";
import type {
  ChatInputInteraction,
  NumberOption,
  StringOption,
  SubcommandOption
} from "./discordInteractionPorts.js";
import type { DiscordReplyPayload } from "../../shared/discordReplyPayload.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import type { PriceAlertRule } from "../notifications/notificationTypes.js";
import {
  MAX_PRICE_ALERTS_PER_GUILD,
  PRICE_ALERT_MAX_THRESHOLD,
  PRICE_ALERT_MIN_THRESHOLD,
  buildPriceAlertRule,
  buildPriceAlertUpsertPipeline,
  isValidPriceAlertThreshold,
  removePriceAlertsForGame,
  upsertPriceAlert
} from "../notifications/priceAlertRepository.js";
import type { CommandHandler } from "../command-registry/commandHandler.js";
import { sendPaginatedEdit } from "../command-presentation/textPagination.js";

import { handledCommandError } from "../command-security/admin-access/commandOutcome.js";
import { errorDetail } from "../../shared/errors.js";
import { findGameByKey } from "../../config/gameCatalog.js";
import type { Proven, ExactKeys } from "../../shared/dependencyKeyContract.js";
import { tr } from "../../shared/language/botLanguage.js";

type InteractionPayload = DiscordReplyPayload;
type MongoWriteResult = WriteCounts;
type Logger = (level: string, context: string, message: string, meta?: unknown) => void;

type DiscordInteraction = ChatInputInteraction<SubcommandOption & StringOption & NumberOption>;

interface PriceAlertInteractionDeps {
  GuildModel: {
    updateOne(
      filter: Record<string, unknown>,
      update: Record<string, unknown> | Array<Record<string, unknown>>,
      options?: Record<string, unknown>
    ): Promise<MongoWriteResult>;
    findOneAndUpdate(
      filter: Record<string, unknown>,
      update: Record<string, unknown> | Array<Record<string, unknown>>,
      options?: Record<string, unknown>
    ): Promise<{ priceAlerts?: PriceAlertRule[] } | null>;
  };
  getGuildSettings(guildId: string): Promise<GuildSettings | null>;
  safeDefer(interaction: DiscordInteraction, ephemeral?: boolean): Promise<void>;
  safeEdit(interaction: DiscordInteraction, payload: InteractionPayload): Promise<unknown>;
  formatUserError(err: unknown, fallback: string): string;
  SUPPORTED_CURRENCIES: Record<string, unknown>;
  logger: Logger;
  MessageFlags: { Ephemeral: number };
}

type PriceAlertContext = PriceAlertInteractionDeps;

function formatAlertLine(alert: PriceAlertRule, index: number, deliverable: boolean): string {
  const state = alert.triggeredAt
    ? tr`declansata, asteapta rearmare`
    : deliverable ? tr`armata` : tr`inactiva (pana la \`/start reduceri\`)`;
  const observed = typeof alert.lastObservedPrice === "number"
    ? tr`, ultimul pret ${alert.lastObservedPrice} ${alert.currency}`
    : "";
  return tr`${index + 1}. **${alert.gameName}** (\`${alert.gameKey}\`) - prag **${alert.threshold} ${alert.currency}** - ${state}${observed}`;
}

function createPriceAlertInteractionHandler(deps: PriceAlertInteractionDeps) {
  const {
    GuildModel, getGuildSettings, safeDefer, safeEdit,
    formatUserError, SUPPORTED_CURRENCIES
  } = deps;

  async function handleAdd(interaction: DiscordInteraction, games: readonly GameConfig[], guildId: string): Promise<unknown> {
    const gameKey = interaction.options.getString("joc", true);
    const threshold = interaction.options.getNumber("price", true);
    const currency = interaction.options.getString("currency", true);
    const game = findGameByKey(games, gameKey);
    if (!game) {
      return safeEdit(interaction, tr`Eroare: jocul \`${gameKey}\` nu exista. Foloseste autocomplete sau \`/games\`.`);
    }
    if (threshold === null || !isValidPriceAlertThreshold(threshold)) {
      return safeEdit(interaction, tr`Eroare: \`price\` trebuie sa fie intre ${PRICE_ALERT_MIN_THRESHOLD} si ${PRICE_ALERT_MAX_THRESHOLD}.`);
    }
    if (!currency || !Object.hasOwn(SUPPORTED_CURRENCIES, currency)) {
      return safeEdit(interaction, tr`Eroare: valuta trebuie sa fie una dintre ${Object.keys(SUPPORTED_CURRENCIES).join(", ")}.`);
    }
    const settings = await getGuildSettings(guildId);
    const existing = Array.isArray(settings?.priceAlerts) ? settings.priceAlerts : [];
    const replacesExisting = existing.some(alert => alert.gameKey === game.key && alert.currency === currency);
    if (!replacesExisting && existing.length >= MAX_PRICE_ALERTS_PER_GUILD) {
      return safeEdit(interaction, tr`Eroare: serverul are deja limita de ${MAX_PRICE_ALERTS_PER_GUILD} alerte de pret.`);
    }
    const rule = buildPriceAlertRule(game, threshold, currency);
    const { saved } = await upsertPriceAlert(GuildModel, guildId, rule, MAX_PRICE_ALERTS_PER_GUILD);
    if (!saved) {
      return safeEdit(interaction, tr`Eroare: serverul are deja limita de ${MAX_PRICE_ALERTS_PER_GUILD} alerte de pret (o comanda concurenta a ocupat ultimul loc). Sterge o alerta cu \`/remove price-alert\` si reincearca.`);
    }
    const activation = settings?.discountsSubscribed && settings.discountChannelId
      ? tr`Alerta va fi trimisa in <#${settings.discountChannelId}>.`
      : tr`Alerta este salvata, dar devine activa dupa \`/start reduceri\`, care stabileste canalul de livrare.`;
    return safeEdit(interaction, tr`OK: alerta pentru **${game.name}** setata la **${threshold} ${currency}**. ${activation}`);
  }

  async function handleRemove(interaction: DiscordInteraction, games: readonly GameConfig[], guildId: string): Promise<unknown> {
    const gameKey = interaction.options.getString("joc", true) || "";
    const game = findGameByKey(games, gameKey);
    const removedCount = await removePriceAlertsForGame(GuildModel, guildId, game?.key ?? gameKey);
    if (removedCount === 0) {
      return safeEdit(interaction, tr`Info: nu exista nicio alerta de pret pentru \`${gameKey}\`.`);
    }
    return safeEdit(interaction, tr`OK: toate alertele de pret pentru **${game?.name || gameKey}** au fost sterse.`);
  }

  async function handleList(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    const settings = await getGuildSettings(guildId);
    const alerts = Array.isArray(settings?.priceAlerts) ? settings.priceAlerts : [];
    if (!alerts.length) {
      return safeEdit(interaction, tr`Nu exista alerte de pret configurate. Adauga una cu \`/add price-alert\`.`);
    }
    const deliverable = Boolean(settings?.discountsSubscribed && settings.discountChannelId);
    const stateLine = deliverable
      ? tr`Livrare activa in <#${settings?.discountChannelId}>.`
      : tr`Alertele sunt salvate dar INACTIVE pana pornesti livrarea cu \`/start reduceri\`.`;
    const lines = [tr`Alerte de pret (${alerts.length}/${MAX_PRICE_ALERTS_PER_GUILD}):`, stateLine, ...alerts.map((alert, index) => formatAlertLine(alert, index, deliverable))];
    return sendPaginatedEdit(interaction, payload => safeEdit(interaction, payload), lines, { ephemeral: true });
  }

  async function handlePriceAlertInteraction(interaction: DiscordInteraction, games: readonly GameConfig[]): Promise<unknown> {
    const guildId = interaction.guild?.id;
    if (!guildId) return undefined;
    await safeDefer(interaction, true);
    const cmd = interaction.commandName;
    const subcommand = cmd === "add" || cmd === "remove" ? cmd : interaction.options.getSubcommand();
    try {
      if (subcommand === "add") return await handleAdd(interaction, games, guildId);
      if (subcommand === "remove") return await handleRemove(interaction, games, guildId);
      if (subcommand === "list") return await handleList(interaction, guildId);
      return safeEdit(interaction, tr`Eroare: subcomanda \`/price-alert ${subcommand}\` nu este recunoscuta.`);
    } catch (err: unknown) {
      deps.logger("WARN", "PRICE_ALERT_COMMAND", "Nu am putut modifica alertele de pret", errorDetail(err));
      await safeEdit(interaction, formatUserError(err, tr`Eroare la modificarea alertelor de pret.`));
      return handledCommandError(errorDetail(err));
    }
  }

  return { handlePriceAlertInteraction };
}

function isPriceAlertCommand(interaction: unknown): boolean {
  return matchesCommand(interaction, { commandNames: ["price-alert"] })
    || matchesCommand(interaction, { commandNames: ["add", "remove"], subcommand: "price-alert" });
}

function buildPriceAlertCommandHandler(target: PriceAlertContext) {
  const handlers = createPriceAlertInteractionHandler(target);
  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isPriceAlertCommand(interaction),
    handle: async (interaction, games) => {
      try {
        return await handlers.handlePriceAlertInteraction(interaction, games);
      } catch (err: unknown) {
        target.logger("ERROR", "PRICE_ALERT_COMMAND", "Eroare neasteptata in /price-alert", errorDetail(err));
        const payload = { content: tr`Eroare: nu am putut procesa comanda /price-alert.`, flags: target.MessageFlags.Ephemeral };
        try {
          if ((interaction.deferred || interaction.replied) && typeof interaction.followUp === "function") {
            await interaction.followUp(payload);
          } else if (typeof interaction.reply === "function") {
            await interaction.reply(payload);
          }
        } catch {}
        return handledCommandError(errorDetail(err));
      }
    }
  };
  return { handlers, ...command };
}

export default {
  createPriceAlertInteractionHandler,
  buildPriceAlertRule,
  buildPriceAlertUpsertPipeline,
  buildCommandHandler: buildPriceAlertCommandHandler
};

export const PRICE_ALERT_HANDLER_KEYS = [
  "GuildModel",
  "MessageFlags",
  "SUPPORTED_CURRENCIES",
  "formatUserError",
  "getGuildSettings",
  "logger",
  "safeDefer",
  "safeEdit"
] as const;

export type PriceAlertKeysProof = Proven<ExactKeys<Parameters<typeof buildPriceAlertCommandHandler>[0], typeof PRICE_ALERT_HANDLER_KEYS>>;
