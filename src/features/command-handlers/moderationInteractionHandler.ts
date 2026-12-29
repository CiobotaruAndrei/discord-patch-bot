"use strict";

import { isOneOf } from "../../shared/unknownValues.js";
import { readGuildCommand } from "../command-registry/commandMatch.js";
import type {
  AlwaysReplies,
  AttachmentOption,
  ChatInputInteraction,
  IntegerOption,
  OptionalChannelOption,
  StringOption,
  SubcommandOption,
  UserOption
} from "./discordInteractionPorts.js";
import { randomUUID } from "node:crypto";
import type { CommandHandler } from "../command-registry/commandHandler.js";
import { handledCommandError } from "../admin-access/commandOutcome.js";
import { errorDetail, isChannelUnreachableError } from "../../shared/errors.js";
import type { ModerationGuildModel } from "../moderation/moderationModel.js";
import { findModerationRecordsForUser, getModerationState } from "../moderation/moderationStateReader.js";
import { removeModeration, saveMute, saveTimeout } from "../moderation/sanctionRepository.js";
import { saveSecurityChannel } from "../protection-settings/protectionSettingsRepository.js";
import { addWarning, removeWarning, removeWarningById, setWarnBanLimit } from "../moderation/warningRepository.js";
import { moderationStateModel } from "../moderation/moderationStore.js";

import type { OperationJournalModelLike } from "../../shared/operationJournalEngine.js";
import { createModerationCaseRepository, type ModerationCaseModelLike } from "../moderation/moderationCaseRepository.js";
import { createSanctionNotice } from "../moderation/sanctionNotice.js";
import { attachmentLabel, validateModerationText, type DirectAttachment } from "../moderation/moderationInputPolicy.js";
import { sendPaginatedEdit } from "../command-presentation/textPagination.js";
import {
  applyModerationCommand,
  MAX_BAN_DAYS,
  MAX_TIMEOUT_DAYS,
  type ModerationCommand,
  type ModerationDeps,
  type WarningChannel
} from "../moderation/moderationSanctionUseCase.js";
import { moderationOutcomeMessage } from "../moderation/moderationOutcomeMessages.js";
import { formatModerationRecord, summarizeWarnings, mention } from "../moderation/moderationListView.js";
import {
  banAbsentPort,
  botHasPermission,
  missingWarningChannelPermissions,
  parseDuration,
  resolveTargetPort,
  unbanPort,
  type ModerationChannel,
  type ModerationActorMember,
  type ModerationGuild,
  type ModerationUser
} from "../moderation/moderationInteractionAdapters.js";
import type { Proven, ExactKeys } from "../../shared/dependencyKeyContract.js";
import { tr } from "../../shared/language/botLanguage.js";

type Interaction = ChatInputInteraction<
  Partial<SubcommandOption> & UserOption<ModerationUser> & StringOption & IntegerOption & AttachmentOption<DirectAttachment> & OptionalChannelOption<ModerationChannel>,
  ModerationGuild
> & AlwaysReplies & {
  user?: ModerationUser | null;
  member?: ModerationActorMember | null;
};
type Deps = {
  GuildModel: ModerationGuildModel;
  GuildModerationModel?: ModerationGuildModel;
  ModerationCaseModel: ModerationCaseModelLike;
  OperationJournalModel?: OperationJournalModelLike;
  MessageFlags: { Ephemeral: number };
  getGuildSettings(guildId: string): Promise<{ warningChannelId?: string | null } | null>;
  safeDefer(interaction: Interaction, ephemeral?: boolean): Promise<void>;
  safeEdit(interaction: Interaction, payload: unknown): Promise<unknown>;
  logger?: (level: string, context: string, message: string, meta?: unknown) => void;
};

const LIST_ACTIONS = ["timeout-list", "mute-list", "warn-list"] as const;
type ModerationList = (typeof LIST_ACTIONS)[number];

const ACTION_BY_PATH: ReadonlyMap<string, ModerationCommand | ModerationList> = new Map<string, ModerationCommand | ModerationList>([
  ["timeout add", "timeout"],
  ["timeout remove", "remove-timeout"],
  ["timeout list", "timeout-list"],
  ["mute add", "mute"],
  ["mute remove", "unmute"],
  ["mute list", "mute-list"],
  ["warn add", "warn"],
  ["warn remove", "remove-warn"],
  ["warn list", "warn-list"],
  ["warn ban-limit", "warn-ban-limit"],
  ["kick", "kick"],
  ["ban", "ban"],
  ["unban", "unban"]
]);

function moderationAction(interaction: unknown): ModerationCommand | ModerationList | null {
  const route = readGuildCommand(interaction);
  if (route === null) return null;
  return ACTION_BY_PATH.get(`${route.commandName} ${route.subcommand ?? ""}`) ?? ACTION_BY_PATH.get(route.commandName) ?? null;
}

function optionUser(interaction: Interaction): ModerationUser | null { return interaction.options.getUser("utilizator", false) ?? interaction.options.getUser("user", false); }
function optionString(interaction: Interaction, primary: string, fallback: string): string | null { return interaction.options.getString(primary, false) ?? interaction.options.getString(fallback, false); }
function optionInteger(interaction: Interaction, primary: string, fallback: string): number | null { return interaction.options.getInteger(primary, false) ?? interaction.options.getInteger(fallback, false); }
function optionAttachment(interaction: Interaction): DirectAttachment | null { return interaction.options.getAttachment?.("atasament", false) ?? interaction.options.getAttachment?.("attachment", false) ?? null; }

function createModerationInteractionHandler(deps: Deps) {
  const { MessageFlags, safeDefer, safeEdit } = deps;
  const GuildModel = moderationStateModel(deps.GuildModel, deps.GuildModerationModel, deps.logger);
  const cases = createModerationCaseRepository(deps.ModerationCaseModel);

  async function handleLists(interaction: Interaction, command: ModerationList, guildId: string): Promise<unknown> {
    await safeDefer(interaction, true);
    const state = await getModerationState(GuildModel, guildId);
    const records = command === "timeout-list" ? state.moderationTimeouts : command === "mute-list" ? state.moderationMutes : undefined;
    const rows = records ? records.map(record => formatModerationRecord(record)) : summarizeWarnings(state.moderationWarnings);
    return sendPaginatedEdit(interaction, payload => safeEdit(interaction, payload), rows);
  }

  function warningChannelPort(interaction: Interaction, guild: ModerationGuild, user: ModerationUser | null): () => Promise<WarningChannel> {
    return async () => {
      const settings = await deps.getGuildSettings(guild.id);
      let channel = settings?.warningChannelId && guild.channels?.fetch
        ? await guild.channels.fetch(settings.warningChannelId).catch((error: unknown) => {
          if (isChannelUnreachableError(error)) return null;
          throw error;
        })
        : null;
      if (!channel?.send) {
        const selected = interaction.options.getChannel?.("canal", false) ?? null;
        if (!selected) return { status: "not-selected" };
        const missing = missingWarningChannelPermissions(selected, guild.members.me);
        if (missing.length > 0) return { status: "missing-permissions", missing };
        if (!selected.id) return { status: "without-id" };
        await saveSecurityChannel(GuildModel, guild.id, "warningChannelId", selected.id);
        channel = selected;
      }
      const send = typeof channel.send === "function" ? channel.send.bind(channel) : null;
      if (!send) return { status: "unavailable" };
      const attachment = optionAttachment(interaction);
      const moderatorId = interaction.user?.id || "";
      return {
        status: "ready",
        send: (reason, count) => send({
          content: tr`Warn pentru ${mention(user?.id ?? "", user?.username)} (${count} total) | moderator <@${moderatorId}> | motiv: ${reason ?? tr`atasament direct`}`,
          files: attachment?.url ? [attachment.url] : [],
          allowedMentions: { parse: [] }
        })
      };
    };
  }

  function useCasePorts(interaction: Interaction, guild: ModerationGuild, user: ModerationUser | null): ModerationDeps {
    const attachment = optionAttachment(interaction);
    const userId = user?.id ?? "";
    const moderatorId = interaction.user?.id || "";
    const actor = { actorId: interaction.user?.id, actorMember: interaction.member };
    const notice = createSanctionNotice({
      cases,
      guild,
      userId,
      sendPrivately: async payload => {
        if (!user?.send) throw new Error("Utilizatorul nu poate primi mesaje private.");
        return user.send(payload);
      },
      currentBanReason: async () => guild.bans?.fetch ? (await guild.bans.fetch({ user: userId, force: true })).reason ?? "" : null,
      logger: deps.logger
    });
    return {
      ...notice,
      forgetPlannedUnbans: () => cases.cancelPlannedUnbans(guild.id, userId),
      validateReason: raw => validateModerationText(raw),
      discordReason: reason => {
        const value = `${reason ?? ""}${attachmentLabel(attachment)}`.trim();
        return value || undefined;
      },
      botHasPermission: permission => botHasPermission(guild, permission),
      resolveTarget: user ? resolveTargetPort(guild, actor, user.id) : async () => null,
      unbanUser: unbanPort(guild, userId),
      banAbsentUser: banAbsentPort(guild, userId),
      setWarnBanLimit: limit => setWarnBanLimit(GuildModel, guild.id, limit),
      saveSanction: (command, sanction) => command === "timeout"
        ? saveTimeout(GuildModel, guild.id, sanction)
        : saveMute(GuildModel, guild.id, sanction),
      findSanctionsForUser: () => findModerationRecordsForUser(GuildModel, guild.id, userId),
      removeSanction: field => removeModeration(GuildModel, guild.id, field, userId),
      removeWarning: () => removeWarning(GuildModel, guild.id, userId),
      resolveWarningChannel: warningChannelPort(interaction, guild, user),
      addWarning: warningId => addWarning(GuildModel, guild.id, {
        warningId,
        userId,
        username: user?.username || userId,
        moderatorId,
        warnedAt: new Date()
      }),
      dropWarning: warningId => removeWarningById(GuildModel, guild.id, warningId).then(() => true),
      newWarningId: () => randomUUID(),
      reportOrphanedWarning: error =>
        deps.logger?.("ERROR", "MODERATION", "Livrarea warn-ului a esuat, iar compensarea nu a putut sterge inregistrarea salvata", errorDetail(error)),
      reportFailedAutoBan: error =>
        deps.logger?.("ERROR", "MODERATION", "Auto-ban-ul dupa warn a esuat; avertismentul ramane valid pentru reconciliere", errorDetail(error)),
      now: () => Date.now()
    };
  }

  async function handle(interaction: Interaction): Promise<unknown> {
    const guild = interaction.guild;
    if (!guild) return interaction.reply({ content: tr`Eroare: comanda este disponibila doar pe server.`, flags: MessageFlags.Ephemeral });
    const moderationCommand = moderationAction(interaction);
    if (isOneOf(LIST_ACTIONS, moderationCommand)) return handleLists(interaction, moderationCommand, guild.id);
    if (moderationCommand === null) return interaction.reply({ content: tr`Eroare: comanda de moderare necunoscuta.`, flags: MessageFlags.Ephemeral });
    await safeDefer(interaction, true);

    const user = optionUser(interaction);
    const rawDuration = optionString(interaction, "durata", "duration") || "";
    const outcome = await applyModerationCommand(
      {
        command: moderationCommand,
        rawReason: optionString(interaction, "motiv", "reason") ?? undefined,
        hasAttachment: Boolean(optionAttachment(interaction)),
        duration: parseDuration(rawDuration, moderationCommand === "ban" ? MAX_BAN_DAYS : MAX_TIMEOUT_DAYS),
        durationGiven: rawDuration.trim() !== "",
        limit: optionInteger(interaction, "numar", "number"),
        userId: user?.id ?? null,
        username: user?.username,
        moderatorId: interaction.user?.id || ""
      },
      useCasePorts(interaction, guild, user)
    );
    return safeEdit(interaction, moderationOutcomeMessage(outcome, mention(user?.id ?? "", user?.username)));
  }
  return { handle };
}

function isModerationCommand(interaction: unknown): boolean {
  return moderationAction(interaction) !== null;
}

function buildModerationCommandHandler(target: Deps) {
  const handlers = createModerationInteractionHandler(target);
  const command: CommandHandler<Interaction> = {
    canHandle: (interaction: unknown): boolean => isModerationCommand(interaction),
    handle: async interaction => {
      try { return await handlers.handle(interaction); }
      catch (err: unknown) {
        target.logger?.("ERROR", "MODERATION", "Eroare la comanda de moderare", errorDetail(err));
        const payload = { content: tr`Eroare: nu am putut executa actiunea de moderare.`, flags: target.MessageFlags.Ephemeral };
        try {
          if ((interaction.deferred || interaction.replied) && interaction.followUp) await interaction.followUp(payload);
          else await interaction.reply(payload);
        } catch {}
        return handledCommandError(errorDetail(err));
      }
    }
  };
  return { handlers, ...command };
}

export default { createModerationInteractionHandler, buildCommandHandler: buildModerationCommandHandler };

export const MODERATION_HANDLER_KEYS = [
  "OperationJournalModel",
  "GuildModel",
  "GuildModerationModel",
  "ModerationCaseModel",
  "MessageFlags",
  "getGuildSettings",
  "logger",
  "safeDefer",
  "safeEdit"
] as const;

export type ModerationKeysProof = Proven<ExactKeys<Parameters<typeof buildModerationCommandHandler>[0], typeof MODERATION_HANDLER_KEYS>>;
