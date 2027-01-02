"use strict";

import type { GuildSliceModel } from "../../../shared/guildDomainSliceStore.js";
import type { DiscordReplyPayload } from "../../../shared/discordReplyPayload.js";
import { requiredId } from "../../../shared/knownIds.js";
import type { CommandReplies } from "../../command-presentation/presentationContracts.js";
import { dateNow, timeNow } from "../../../shared/clock.js";
import type { LoggerFunction } from "../../../shared/logging.js";
import { matchesGuildCommand } from "../../command-routing/commandMatch.js";
import type { CommandPath } from "../../command-catalog/commandPaths.js";
import { isOneOf } from "../../../shared/unknownValues.js";
import type {
  AlwaysReplies,
  AttachmentOption,
  ChatInputInteraction,
  IntegerOption,
  OptionalChannelOption,
  StringOption,
  SubcommandOption,
  UserOption
} from "../../command-routing/discordInteractionPorts.js";
import { randomUUID } from "node:crypto";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import { errorDetail, isChannelUnreachableError } from "../../../shared/errors.js";
import { findModerationRecordsForUser, getModerationState } from "../moderationStateReader.js";
import { removeModeration, saveMute, saveTimeout } from "../sanctionRepository.js";
import { saveSecurityChannel } from "../../protection-settings/protectionSettingsRepository.js";
import { addWarning, removeWarning, removeWarningById, setWarnBanLimit } from "../warningRepository.js";
import { createModerationStore } from "../moderationStore.js";

import { createModerationCaseRepository, type ModerationCaseModelLike } from "../moderationCaseRepository.js";
import { createSanctionNotice } from "../sanctionNotice.js";
import { attachmentLabel, validateModerationText, type DirectAttachment } from "../moderationInputPolicy.js";
import { sendPaginatedEdit } from "../../../shared/textPagination.js";
import {
  applyModerationCommand,
  MAX_BAN_DAYS,
  MAX_TIMEOUT_DAYS,
  type ModerationCommand,
  type ModerationDeps,
  type WarningChannel
} from "../moderationSanctionUseCase.js";
import { banReasonInForce } from "../guildSanctionNotice.js";
import { sanctionIntentOf } from "../sanctionIntent.js";
import { createCommandIntents } from "../../../shared/unfinishedCommands.js";
import type { OperationJournalModelLike } from "../../../shared/operationJournalContracts.js";
import { moderationOutcomeMessage } from "../moderationOutcomeMessages.js";
import { formatModerationRecord, summarizeWarnings, mention } from "../moderationListView.js";
import {
  banAbsentPort,
  botHasPermission,
  missingWarningChannelPermissions,
  resolveTargetPort,
  unbanPort,
  type ModerationChannel,
  type ModerationActorMember,
  type ModerationGuild,
  type ModerationUser
} from "../moderationInteractionAdapters.js";
import { DAY_MS, parseDurationWithin } from "../../../shared/durationText.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";
import { acceptedReply, refusal } from "../../../shared/commandReply.js";
import { handledCommandError } from "../../admin-access/commandOutcome.js";

type Interaction = ChatInputInteraction<
  Partial<SubcommandOption> & UserOption<ModerationUser> & StringOption & IntegerOption & AttachmentOption<DirectAttachment> & OptionalChannelOption<ModerationChannel>,
  ModerationGuild
> & AlwaysReplies & {
  user?: ModerationUser | null;
  member?: ModerationActorMember | null;
};
type Deps = CommandReplies<DiscordReplyPayload> & {
  GuildModel: GuildSliceModel;
  GuildModerationModel: GuildSliceModel;
  ModerationCaseModel: ModerationCaseModelLike;
  getGuildSettings: (guildId: string) => Promise<{ warningChannelId?: string | null } | null>;
  OperationJournalModel: OperationJournalModelLike;
  logger: LoggerFunction;
};

const LIST_ACTIONS = ["timeout-list", "mute-list", "warn-list"] as const;
type ModerationList = (typeof LIST_ACTIONS)[number];

const ACTION_BY_PATH: ReadonlyMap<CommandPath, ModerationCommand | ModerationList> = new Map<CommandPath, ModerationCommand | ModerationList>([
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
  for (const [path, action] of ACTION_BY_PATH) if (matchesGuildCommand(interaction, path)) return action;
  return null;
}

const SANCTION_PATHS = ["timeout add", "timeout remove", "mute add", "mute remove", "kick", "ban", "unban", "warn add", "warn remove", "warn ban-limit"] as const;

function createModerationInteractionHandler(deps: Deps) {
  const { safeDefer, safeEdit } = deps;
  const GuildModel = createModerationStore(deps.GuildModel, deps.GuildModerationModel);
  const cases = createModerationCaseRepository(deps.ModerationCaseModel);
  const recorded = createCommandIntents(deps);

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
        const selected = optionsOf(interaction, "warn add").channelIfGiven("canal");
        if (!selected) return { status: "not-selected" };
        const missing = missingWarningChannelPermissions(selected, guild.members.me);
        if (missing.length > 0) return { status: "missing-permissions", missing };
        if (!selected.id) return { status: "without-id" };
        await saveSecurityChannel(GuildModel, guild.id, "warningChannelId", selected.id);
        channel = selected;
      }
      const send = typeof channel.send === "function" ? channel.send.bind(channel) : null;
      if (!send) return { status: "unavailable" };
      const attachment = optionsOf(interaction, ...SANCTION_PATHS).attachmentIfGiven("atasament");
      const moderatorId = requiredId(interaction.user?.id, "interaction.user");
      return {
        status: "ready",
        send: (reason, count) => send({
          content: tr`Warn pentru ${mention(user?.id, user?.username)} (${count} total) | moderator <@${moderatorId}> | motiv: ${reason ?? tr`atasament direct`}`,
          files: attachment?.url ? [attachment.url] : [],
          allowedMentions: { parse: [] }
        })
      };
    };
  }

  function useCasePorts(interaction: Interaction, guild: ModerationGuild, user: ModerationUser | null): ModerationDeps {
    const attachment = optionsOf(interaction, ...SANCTION_PATHS).attachmentIfGiven("atasament");
    const userId = user?.id ?? "";
    const moderatorId = requiredId(interaction.user?.id, "interaction.user");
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
        warnedAt: dateNow()
      }),
      dropWarning: warningId => removeWarningById(GuildModel, guild.id, warningId).then(() => true),
      newWarningId: () => randomUUID(),
      reportOrphanedWarning: error =>
        deps.logger("ERROR", "MODERATION", "Livrarea warn-ului a esuat, iar compensarea nu a putut sterge inregistrarea salvata", errorDetail(error)),
      reportFailedAutoBan: error =>
        deps.logger("ERROR", "MODERATION", "Auto-ban-ul dupa warn a esuat; avertismentul ramane valid pentru reconciliere", errorDetail(error)),
      now: timeNow,
      recorded: async (step, work) => {
        const banReasonBefore = step.sanction === "ban" ? await banReasonInForce(guild, userId) : null;
        return recorded("sanction", sanctionIntentOf({ guildId: guild.id, userId, username: user?.username || userId, moderatorId }, { ...step, banReasonBefore }), work);
      }
    };
  }

  async function handle(interaction: Interaction): Promise<unknown> {
    const guild = interaction.guild;
    if (!guild) throw refusal(tr`comanda este disponibila doar pe server.`);
    const moderationCommand = moderationAction(interaction);
    if (isOneOf(LIST_ACTIONS, moderationCommand)) return handleLists(interaction, moderationCommand, guild.id);
    if (moderationCommand === null) throw refusal(tr`comanda de moderare necunoscuta.`);
    await safeDefer(interaction, true);

    const options = optionsOf(interaction, ...SANCTION_PATHS);
    const user = options.userIfGiven("utilizator");
    const rawDuration = options.textIfGiven("durata") ?? "";
    const outcome = await applyModerationCommand(
      {
        command: moderationCommand,
        rawReason: options.textIfGiven("motiv") ?? undefined,
        hasAttachment: Boolean(options.attachmentIfGiven("atasament")),
        duration: parseDurationWithin(rawDuration, { max: (moderationCommand === "ban" ? MAX_BAN_DAYS : MAX_TIMEOUT_DAYS) * DAY_MS }),
        durationGiven: rawDuration.trim() !== "",
        limit: options.integerIfGiven("numar"),
        userId: user?.id ?? null,
        username: user?.username,
        moderatorId: requiredId(interaction.user?.id, "interaction.user")
      },
      useCasePorts(interaction, guild, user)
    );
    const message = acceptedReply(moderationOutcomeMessage(outcome, mention(user?.id, user?.username)));
    const reply = await safeEdit(interaction, message);
    return outcome.kind === "warn-orphaned" || outcome.kind === "sanction-remove-partial" ? handledCommandError(message) : reply;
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
 return handlers.handle(interaction);
    }
  };
  return { handlers, ...command };
}

export default { createModerationInteractionHandler, buildCommandHandler: buildModerationCommandHandler };
