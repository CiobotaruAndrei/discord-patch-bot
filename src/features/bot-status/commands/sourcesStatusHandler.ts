"use strict";
import type { CommandLogEnd } from "../../command-presentation/presentationContracts.js";
import type { LoggerFunction } from "../../../shared/logging.js";
import { matchesGuildCommand } from "../../command-routing/commandMatch.js";

import type {
  AlwaysReplies,
  ChatInputInteraction,
  PartialInteractionGuildRef,
  SubcommandOption
} from "../../command-routing/discordInteractionPorts.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import type { GameConfig } from "../../../config/configTypes.js";
import type { SourceActivities } from "../../../sources/sourceActivity.js";
import { summarizeSourceHealth, type SourceHealthDoc } from "../../../sources/sourceHealth.js";
import {
  buildSourcesStatusEmbed,
  type LoadedDealsFetchSnapshot,
  type LoadedFetchSnapshot,
  type SourcesStatusEmbed
} from "./sourcesStatusView.js";

import { errorMessage } from "../../../shared/errors.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { commandFailure } from "../../command-routing/commandFailure.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";

type DiscordInteraction = ChatInputInteraction<SubcommandOption, PartialInteractionGuildRef, InteractionPayload> & AlwaysReplies<InteractionPayload>;
type InteractionPayload = string | { content?: string; embeds?: SourcesStatusEmbed[]; flags?: number };

interface SourcesStatusDeps {
  logger: LoggerFunction;
  enforceCooldown: (interaction: DiscordInteraction, command: string) => Promise<boolean>;
  startCommandLog: (interaction: DiscordInteraction, command: string, extra?: Record<string, unknown>) => CommandLogEnd;
  safeDefer: (interaction: DiscordInteraction, ephemeral?: boolean) => Promise<void>;
  safeEdit: (interaction: DiscordInteraction, payload: InteractionPayload) => Promise<unknown>;
  loadFetchSnapshot: (id: string) => Promise<LoadedFetchSnapshot | null>;
  loadDealsFetchSnapshots: () => Promise<LoadedDealsFetchSnapshot[]>;
  loadSourceHealth?: () => Promise<SourceHealthDoc[]>;
  loadSourceActivity: () => Promise<SourceActivities>;
  MessageFlags: { Ephemeral: number };
}

type SourcesStatusContext = SourcesStatusDeps;

function createSourcesStatusHandler(deps: SourcesStatusDeps) {
  const { enforceCooldown, startCommandLog, safeDefer, safeEdit, loadFetchSnapshot, loadDealsFetchSnapshots, loadSourceHealth, loadSourceActivity } = deps;

  async function handleSourcesStatus(interaction: DiscordInteraction, games: readonly GameConfig[]): Promise<unknown> {
    if (!(await enforceCooldown(interaction, "sources"))) return undefined;
    const endLog = startCommandLog(interaction, "sources:status");
    await safeDefer(interaction, true);
    const [updatesSnapshot, dealSnapshots, healthDocs, activities] = await Promise.all([
      loadFetchSnapshot("updates"),
      loadDealsFetchSnapshots(),
      loadSourceHealth ? loadSourceHealth() : Promise.resolve([]),
      loadSourceActivity()
    ]).catch((error: unknown) => {
      endLog("error", { errorMsg: errorMessage(error) });
      throw commandFailure(error, tr`Starea surselor nu a putut fi citita acum. Incearca din nou peste cateva minute.`);
    });
    const healthSummary = loadSourceHealth ? summarizeSourceHealth(healthDocs) : null;
    const embed = buildSourcesStatusEmbed(games, updatesSnapshot, dealSnapshots, healthSummary, activities);
    endLog("ok", { dealSnapshots: dealSnapshots.length, unhealthySources: healthSummary ? healthSummary.total - healthSummary.healthy : 0 });
    return safeEdit(interaction, { embeds: [embed] });
  }

  return { handleSourcesStatus };
}

function isSourcesStatusCommand(interaction: unknown): boolean {
  return matchesGuildCommand(interaction, "sources status");
}

function buildSourcesStatusCommandHandler(target: SourcesStatusContext) {
  const handlers = createSourcesStatusHandler({
    logger: target.logger,
    enforceCooldown: target.enforceCooldown,
    startCommandLog: target.startCommandLog,
    safeDefer: target.safeDefer,
    safeEdit: target.safeEdit,
    loadFetchSnapshot: target.loadFetchSnapshot,
    loadDealsFetchSnapshots: target.loadDealsFetchSnapshots,
    loadSourceHealth: target.loadSourceHealth,
    loadSourceActivity: target.loadSourceActivity,
    MessageFlags: target.MessageFlags
  });
  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isSourcesStatusCommand(interaction),
    handle: (interaction, games) => handlers.handleSourcesStatus(interaction, games)
  };
  return { handlers, ...command };
}

export default {
  buildCommandHandler: buildSourcesStatusCommandHandler,
  createSourcesStatusHandler
};

export const SOURCE_STATUS_HANDLER_KEYS = [
  "MessageFlags",
  "enforceCooldown",
  "loadDealsFetchSnapshots",
  "loadFetchSnapshot",
  "loadSourceActivity",
  "loadSourceHealth",
  "logger",
  "safeDefer",
  "safeEdit",
  "startCommandLog"
] as const;

export type SourceStatusKeysProof = Proven<ExactKeys<Parameters<typeof buildSourcesStatusCommandHandler>[0], typeof SOURCE_STATUS_HANDLER_KEYS>>;
