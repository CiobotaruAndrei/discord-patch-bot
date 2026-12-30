import { createFailureLog } from "../../shared/failureLog.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { CommandCacheSizes } from "../command-cache/commandCacheTypes.js";
import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import type { DealInfo, FetchResult } from "../../sources/sourceTypes.js";
import type { PeriodicCheck } from "../notification-delivery/periodicCheck.js";
import type { OutboxDiscordClient } from "../notification-delivery/outboundChannel.js";
import type { DrainOutboxResult } from "../notification-delivery/outboxTypes.js";
import type { SlashCommandJson } from "../command-definitions/slashDefinitionTools.js";
import type { FindGameResult } from "../command-presentation/gameLookupCache.js";
import type { HelpEmbed } from "../command-help/commands/helpInteractionHandler.js";
import type { Interaction } from "discord.js";
import type { CommandGame, InteractionRoute } from "../command-routing/commandHandler.js";
import { chatInputRoute } from "../command-routing/commandHandler.js";
import { reportingFailures } from "../command-routing/commandFailure.js";

import type { MaybePromise } from "../../shared/concurrentWork.js";
type GuildGameFilter = Pick<GuildSettings, "enabledGames">;

interface CommandRegistryContext {
  cleanCache?: () => void;
  getCacheSizes?: () => CommandCacheSizes;
  setGlobalCacheTtl?: (ms: number) => void;
  setUpdatesCache?: (data: FetchResult[] | null) => void;
  setDealsCache?: (currency: unknown, data: DealInfo[]) => void;
  periodicChecks?: readonly PeriodicCheck[];
  drainOutbox?: (client: OutboxDiscordClient, shouldAbort?: () => boolean) => MaybePromise<DrainOutboxResult>;
  buildOptimizedGameList?: <G extends { key: string }>(allGames: readonly G[], subscribedGuilds: readonly GuildGameFilter[]) => readonly G[];
  registerSlashCommands?: (token: string, clientId: string) => Promise<void>;
  buildSlashCommandDefinitions?: () => SlashCommandJson[];
  handleInteraction?: (interaction: Interaction, games: readonly CommandGame[]) => Promise<unknown>;
  buildHelpEmbed?: () => HelpEmbed;
  findGameAndSuggestion?: (input: string, games: readonly GameConfig[]) => FindGameResult;
  getFindGameCacheSize?: () => number;
  clearFindGameCache?: () => void;
  formatUserError?: (err: unknown, fallback: string, code?: string) => string;
  canSendEmbeds?: (channel: unknown, botId: string) => boolean;
}

type RequiredCommandRegistryKey =
  | "cleanCache"
  | "getCacheSizes"
  | "setGlobalCacheTtl"
  | "setUpdatesCache"
  | "setDealsCache"
  | "periodicChecks"
  | "drainOutbox"
  | "buildOptimizedGameList"
  | "registerSlashCommands"
  | "buildSlashCommandDefinitions"
  | "handleInteraction"
  | "buildHelpEmbed"
  | "findGameAndSuggestion"
  | "getFindGameCacheSize"
  | "clearFindGameCache"
  | "formatUserError"
  | "canSendEmbeds";

type RequiredCommandRegistry = {
  [K in RequiredCommandRegistryKey]: NonNullable<CommandRegistryContext[K]>;
};

import { mergeGuildGameAliases } from "../guild-config/gameAliasService.js";
import attachHelpInteractionHandler from "../command-help/commands/helpInteractionHandler.js";
import attachCommandSnoozeGuard from "../command-snooze/commandSnoozeGuard.js";
import attachAdminCommandRouterGuard from "../admin-access/adminCommandRouterGuard.js";
import { createCommandHandlerDescriptors } from "./commandHandlerDescriptors.js";
import { assertExclusiveCommandOwnership } from "./commandOwnership.js";
import type { CommandOwnerCandidate } from "./commandOwnership.js";

import type { CommandRuntimeInput } from "../command-runtime/commandRuntimeDependencies.js";
import { createAppServices, type CommandAppServices } from "./appServices.js";

function buildCommandHandlerList(ctx: CommandAppServices): { commandHandlers: InteractionRoute[]; helpCommand: ReturnType<typeof attachHelpInteractionHandler.buildCommandHandler>; commandOwners: CommandOwnerCandidate[] } {
  const helpCommand = attachHelpInteractionHandler.buildCommandHandler(ctx);
  const descriptors = createCommandHandlerDescriptors();
  const built = descriptors.map(descriptor => ({
    descriptor,
    handler: descriptor.id === "help" ? chatInputRoute(helpCommand) : descriptor.buildFrom(ctx)
  }));
  const commandHandlers: InteractionRoute[] = built.map(entry => reportingFailures(entry.handler, ctx));
  const commandOwners: CommandOwnerCandidate[] = built.map(entry => ({
    id: entry.descriptor.id,
    domain: entry.descriptor.domain,
    canHandle: interaction => entry.handler.canHandle(interaction)
  }));
  return { commandHandlers, helpCommand, commandOwners };
}

function createCommandRegistry(
  input: CommandRuntimeInput
): RequiredCommandRegistry {
  const ctx = createAppServices(input);
  const { commandHandlers, helpCommand, commandOwners } = buildCommandHandlerList(ctx);
  assertExclusiveCommandOwnership(ctx.buildSlashCommandDefinitions(), commandOwners);

  const failures = createFailureLog(ctx.logger, "INTERACTION");

  async function dispatchCommand(interaction: Interaction, games: readonly CommandGame[]): Promise<unknown> {
    let resolvedGames = games;
    const guildId = interaction.guild?.id;
    if (typeof guildId === "string") {
      const settings = await ctx.getGuildSettings(guildId).catch(failures.instead("getGuildSettings", null, guildId));
      resolvedGames = mergeGuildGameAliases(games, settings);
    }
    for (const handler of commandHandlers) {
      if (handler.canHandle(interaction)) return handler.handle(interaction, resolvedGames);
    }
    return undefined;
  }

  const snoozeGuard = attachCommandSnoozeGuard.createCommandSnoozeGuard({
    getGuildSettings: ctx.getGuildSettings,
    MessageFlags: ctx.MessageFlags,
    logger: ctx.logger
  });
  const adminGuard = attachAdminCommandRouterGuard.createAdminCommandGuard({
    requireGuildAdmin: interaction => attachAdminCommandRouterGuard.requireGuildAdminWithConfiguredAccess(ctx, interaction)
  }, ctx);

  async function dispatchWithSnoozeGuard(interaction: Interaction, games: readonly CommandGame[]): Promise<unknown> {
    return interaction.isChatInputCommand()
      ? snoozeGuard.handleSnoozedCommand(interaction, games, dispatchCommand)
      : dispatchCommand(interaction, games);
  }

  async function handleInteraction(interaction: Interaction, games: readonly CommandGame[]): Promise<unknown> {
    const guildId = interaction.guild?.id;
    const answer = () => routeInteraction(interaction, games);
    return guildId ? ctx.guildLanguages.runLoaded(guildId, answer) : answer();
  }

  async function routeInteraction(interaction: Interaction, games: readonly CommandGame[]): Promise<unknown> {
    if (interaction.isChatInputCommand() && attachAdminCommandRouterGuard.isAdminProtectedCommand(interaction)) {
      return adminGuard.handleAdminProtectedCommand(interaction, games, dispatchWithSnoozeGuard);
    }
    return dispatchWithSnoozeGuard(interaction, games);
  }

  return Object.freeze({
    cleanCache: ctx.cleanCache,
    getCacheSizes: ctx.getCacheSizes,
    setGlobalCacheTtl: ctx.setGlobalCacheTtl,
    setUpdatesCache: ctx.setUpdatesCache,
    setDealsCache: ctx.setDealsCache,
    periodicChecks: ctx.periodicChecks,
    drainOutbox: ctx.drainOutbox,
    buildOptimizedGameList: ctx.buildOptimizedGameList,
    registerSlashCommands: ctx.registerSlashCommands,
    buildSlashCommandDefinitions: ctx.buildSlashCommandDefinitions,
    handleInteraction,
    buildHelpEmbed: helpCommand.buildHelpEmbed,
    findGameAndSuggestion: ctx.findGameAndSuggestion,
    getFindGameCacheSize: ctx.getFindGameCacheSize,
    clearFindGameCache: ctx.clearFindGameCache,
    formatUserError: ctx.formatUserError,
    canSendEmbeds: ctx.canSendEmbeds
  });
}

const commandRegistryFactories = Object.freeze({ createCommandRegistry, buildCommandHandlerList });

export default commandRegistryFactories;
