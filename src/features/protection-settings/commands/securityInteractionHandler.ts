"use strict";

import { describeValue } from "../../../shared/plainValues.js";
import { createFailureLog } from "../../../shared/failureLog.js";
import { isCommand, receivedSubcommand } from "../../command-routing/commandMatch.js";
import { PermissionFlagsBits } from "discord.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import { errorDetail } from "../../../shared/errors.js";
import { handledCommandError } from "../../admin-access/commandOutcome.js";
import { setLockedChannelPermissionState } from "../../channel-lock/lockedChannelsRepository.js";
import { saveAntiRaidThresholds, saveProtectionEnabled, saveSecurityChannel } from "../protectionSettingsRepository.js";
import { asyncMethodOf } from "../../../shared/objectMethods.js";
import { validateModerationText } from "../../moderation/moderationInputPolicy.js";
import { createNewAccountAlertDelivery } from "../../account-security/newAccountAlertDedup.js";
import { closeChannelLockRecovery, readChannelLockRecovery, recordChannelLockDivergence } from "../../channel-lock/channelLockRecoveryRepository.js";
import { randomUUID } from "node:crypto";
import { setSecurityChannel } from "../setSecurityChannelUseCase.js";
import { protectionToggleGate } from "../protectionReadiness.js";
import { createKeyedSerial } from "../../../shared/keyedSerial.js";
import { runAntiRaidThresholdsCommand } from "../../anti-raid/commands/antiRaidThresholdsCommand.js";
import {
  backfillAccountAlerts,
  botChannelPermissions,
  channelBulkDelete,
  isSecurityInteraction,
  missingChannelPermissions,
  permissionState,
  permissionValue,
  resultSize,
  revertOverwriteWithRetry,
  stateBeforeUnfinishedLock
} from "../securityInteractionAdapters.js";
import { securityRepositories } from "../securityCommandRepositories.js";
import { protectionSubcommandOf } from "../../command-catalog/securitySubcommands.js";
import { securityChannelFieldOf, START_STOP_TOGGLE_FIELDS } from "../securityCommandFields.js";
import { protectionStopActions } from "../protectionStopActions.js";
import { captureBaselineOnStart } from "../antiRaidBaselineTrigger.js";
import { webhookBaselineNoteOnStart } from "../webhookBaselineTrigger.js";
import { resolveProtectionChannel } from "../securityChannelResolution.js";
import type {
  OverwriteEditor,
  SecurityDeps,
  SecurityInteraction
} from "../securityInteractionContracts.js";
import { hasActiveThreads, rolesWithExplicitWriting } from "../../channel-lock/channelOpenAccess.js";
import { readRaidChannelLock } from "../../channel-lock/channelLockRaidState.js";
import { applyChannelLock, type ChannelLockOutcome } from "../../channel-lock/channelLockUseCase.js";
import type { ChannelLockIntent } from "../../channel-lock/unfinishedChannelLock.js";
import { createCommandIntents } from "../../../shared/unfinishedCommands.js";
import { purgeMessages } from "../../moderation/purgeMessagesUseCase.js";
import { toggleProtection } from "../toggleProtectionUseCase.js";
import {
  renderChannelLockOutcome,
  renderPurgeOutcome,
  renderToggleProtectionOutcome
} from "./securityCommandMessages.js";
import { renderSetChannelOutcome } from "./securityChannelMessages.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";
import { acceptedReply, type CommandReply } from "../../../shared/commandReply.js";

function buildSecurityCommandHandler(target: SecurityDeps): CommandHandler<SecurityInteraction> {
  const { adRequests, guardRequests, raidIncidents } = securityRepositories(target);
  const accountAlertClaim = createNewAccountAlertDelivery(target.NewAccountAlertDeliveryModel, () => randomUUID()).claim;
  const recorded = createCommandIntents(target);
  const channelLocksInOrder = createKeyedSerial();

  async function respond(interaction: SecurityInteraction, reply: CommandReply | null): Promise<unknown> {
    return reply === null ? undefined : target.safeEdit(interaction, { content: acceptedReply(reply) });
  }

  async function changeChannelLock(interaction: SecurityInteraction, guildId: string): Promise<unknown> {
    const guild = interaction.guild;
    const command = isCommand(interaction, "lock-channel") ? "lock-channel" : "unlock-channel";
    const channel = optionsOf(interaction, "lock-channel", "unlock-channel").channel("canal");
    const everyone = guild?.roles?.everyone;
    const overwrites = channel?.permissionOverwrites;
    const channelId = channel?.id;
    const renderLock = (outcome: ChannelLockOutcome): CommandReply => renderChannelLockOutcome(outcome, {
      channelId: describeValue(channelId),
      openRoleIds: rolesWithExplicitWriting(channel, everyone?.id).filter(access => access.sendMessages).map(access => access.roleId),
      openThreads: hasActiveThreads(channel)
    });
    if (!channel || !channelId || !overwrites?.edit || !everyone) {
      return respond(interaction, renderLock({ kind: "channel-not-editable" }));
    }

    const editOverwrite: OverwriteEditor = (roleTarget, permissions) => overwrites.edit(roleTarget, permissions);
    const attachment = command === "lock-channel" ? optionsOf(interaction, "lock-channel").attachmentIfGiven("atasament") : null;
    const currentSettings = await target.getGuildSettings(guildId);
    const raidLock = await readRaidChannelLock(raidIncidents, guildId, channelId);
    const unfinished = await readChannelLockRecovery(target.ChannelLockRecoveryModel, guildId, channelId);
    const discordState = stateBeforeUnfinishedLock(permissionState(channel, everyone.id), unfinished);
    const previous = command === "lock-channel"
      ? raidLock?.previousState ?? discordState
      : currentSettings?.lockedChannelPermissions?.find(item => item.channelId === channelId)?.sendMessages;
    const unlockedValue = previous ? permissionValue(previous) : null;

    const outcome = await applyChannelLock(
      {
        command,
        rawReason: command === "lock-channel"
          ? optionsOf(interaction, "lock-channel").textIfGiven("motiv")
          : null,
        hasAttachment: Boolean(attachment),
        isLocked: currentSettings?.lockedChannelIds?.includes(channelId) === true,
        raidIncidentId: raidLock?.incidentId
      },
      {
        canEditOverwrites: () => true,
        readBotPermissions: () => {
          const perms = botChannelPermissions(channel, guild);
          if (!perms) return null;
          const required = [
            { flag: PermissionFlagsBits.ViewChannel, label: "View Channel" },
            { flag: PermissionFlagsBits.ManageChannels, label: "Manage Channels" },
            { flag: PermissionFlagsBits.ManageRoles, label: "Manage Roles (Manage Permissions)" }
          ];
          if (command === "lock-channel") required.push({ flag: PermissionFlagsBits.SendMessages, label: "Send Messages" });
          return { missing: missingChannelPermissions(perms, required) };
        },
        canSendNotice: () => typeof channel.send === "function",
        validateReason: raw => validateModerationText(raw ?? undefined),
        readPreviousState: () => previous,
        applyOverwrite: async locked => {
          await editOverwrite(everyone.id, { SendMessages: locked ? false : unlockedValue });
        },
        persistState: (previousState, locked) =>
          setLockedChannelPermissionState(target.GuildModel, guildId, channelId, previousState, locked).then(() => undefined),
        revertOverwrite: locked => revertOverwriteWithRetry(editOverwrite, everyone.id, locked ? false : permissionValue(discordState), createFailureLog(target.logger, "LOCK_CHANNEL")),
        recordDivergence: async previousState => await recordChannelLockDivergence(target.ChannelLockRecoveryModel, createFailureLog(target.logger, "LOCK_CHANNEL"), {
            guildId,
            channelId,
            command,
            previousState,
            divergedState: command === "lock-channel" ? "deny" : previousState,
            desiredState: command === "lock-channel" ? discordState : "deny",
            desiredLocked: command !== "lock-channel"
          }),
        reportUnsavedRevert: createFailureLog(target.logger, "LOCK_CHANNEL").instead("setLockedChannelPermissionState", false, guildId),
        forgetDivergence: async () => unfinished && closeChannelLockRecovery(target.ChannelLockRecoveryModel, createFailureLog(target.logger, "LOCK_CHANNEL"), guildId, channelId),
        recorded: (previousState, work) => recorded("channel-lock", { guildId, channelId, command, previousState, stateBefore: discordState } satisfies ChannelLockIntent, work),
        sendNotice: async reason => {
          const send = channel.send;
          if (typeof send !== "function") throw new Error(tr`Canalul nu mai poate primi mesajul de blocare.`);
          const notice = await send.call(channel, {
            content: tr`:lock: Canal blocat de <@` + (interaction.user?.id ?? "administrator") + tr`>. Motiv: ` + (reason ?? tr`atasament direct`) + ".",
            files: attachment?.url ? [attachment.url] : [],
            allowedMentions: { parse: [] }
          });
          return async () => { await asyncMethodOf(notice, "delete")?.(); };
        }
      }
    );

    if (outcome.kind === "diverged") {
      target.logger("ERROR", "LOCK_CHANNEL", "Stare divergenta: persistarea a esuat si rollback-ul permisiunii Discord a esuat si el", { guildId, channelId, command, previous: outcome.previous });
      await respond(interaction, renderLock(outcome));
      return handledCommandError("Discord si baza de date au ramas cu stari diferite");
    }
    return respond(interaction, renderLock(outcome));
  }

  const thresholdsInOrder = createKeyedSerial();

  async function handle(interaction: SecurityInteraction): Promise<unknown> {
    const guildId = interaction.guild?.id;
    if (!guildId) return undefined;
    const guild = interaction.guild;
    await target.safeDefer(interaction, true);
    if (isCommand(interaction, "set anti-raid-thresholds")) {
      return respond(interaction, await thresholdsInOrder(guildId, async () => {
        const stored = await target.getGuildSettings(guildId).then(value => ({ ok: true as const, stored: value?.antiRaidThresholds })).catch((error: unknown) => ({ ok: false as const, error }));
        return runAntiRaidThresholdsCommand(interaction.options, {
          readStored: () => stored,
          persist: thresholds => saveAntiRaidThresholds(target.GuildModel, guildId, thresholds)
        });
      }));
    }
    if (isCommand(interaction, "set")) {
      const channel = optionsOf(interaction, "set new-account-alert-channel", "set threat-alert-channel", "set permission-request-channel", "set anti-raid-alert-channel", "set ad-alert-channel", "set warn-channel").channel("canal");
      const outcome = await setSecurityChannel(
        {
          guildId,
          field: securityChannelFieldOf(receivedSubcommand(interaction)),
          channelId: channel?.id
        },
        {
          readPermissions: channelId => target.checkChannelPermissions(interaction, channelId),
          persist: (id, field, channelId) => saveSecurityChannel(target.GuildModel, id, field, channelId)
        }
      );
      return respond(interaction, renderSetChannelOutcome(outcome));
    }
    if (isCommand(interaction, "start", "stop")) {
      const command = isCommand(interaction, "start") ? "start" : "stop";
      const sub = protectionSubcommandOf(receivedSubcommand(interaction));
      if (sub === null) return undefined;
      const toggle = START_STOP_TOGGLE_FIELDS[sub];
      const toggleGate = protectionToggleGate(interaction, sub);
      const settings = await target.getGuildSettings(guildId);
      const stopActions = protectionStopActions(sub, guildId, {
        guardRequests,
        adRequests,
        raidIncidents,
        disableProtection: () => saveProtectionEnabled(target.GuildModel, guildId, toggle.enabled, false)
      });
      const outcome = await toggleProtection(
        {
          command, subcommand: sub, hasToggleFields: true, ...toggleGate,
          needsAtomicStop: stopActions.needsAtomicStop, needsActiveIncident: stopActions.needsActiveIncident,
          needsBackfill: sub === "new-account-alerts" && settings?.newAccountAlertsEnabled !== true },
        {
          readConfiguredChannel: () => resolveProtectionChannel(sub, settings),
          readChannelPermissions: channelId => target.checkChannelPermissions(interaction, channelId),
          readiness: toggleGate,
          countActiveApprovals: stopActions.countActiveApprovals,
          stopAtomically: stopActions.stopAtomically,
          readStopRefusal: stopActions.readStopRefusal,
          persistEnabled: enabled => saveProtectionEnabled(target.GuildModel, guildId, toggle.enabled, enabled),
          runBackfill: () => backfillAccountAlerts(interaction, settings?.newAccountAlertChannelId, guildId, accountAlertClaim, target.logger)
        }
      );
      await captureBaselineOnStart(outcome, command, sub, guildId, { ...target, errorDetail });
      const webhookNote = await webhookBaselineNoteOnStart(outcome, command, sub, guildId, target);
      const reply = renderToggleProtectionOutcome(outcome);
      return respond(interaction, typeof reply === "string" && webhookNote ? `${reply}\n${webhookNote}` : reply);
    }
    if (isCommand(interaction, "lock-channel", "unlock-channel")) {
      const channelId = optionsOf(interaction, "lock-channel", "unlock-channel").channel("canal")?.id ?? "fara-canal";
      return channelLocksInOrder(`${guildId}:${channelId}`, () => changeChannelLock(interaction, guildId));
    }
    if (isCommand(interaction, "purge", "purge-amount")) {
      const requested = optionsOf(interaction, "purge-amount").integerIfGiven("numar");
      const purgeChannel = interaction.channel;
      const outcome = await purgeMessages(
        { amount: requested ?? (isCommand(interaction, "purge") ? 50 : 0) },
        {
          canBulkDelete: () => channelBulkDelete(purgeChannel),
          missingPermissions: () => {
            const perms = purgeChannel ? botChannelPermissions(purgeChannel, guild) : null;
            if (!perms) return [];
            return missingChannelPermissions(perms, [
              { flag: PermissionFlagsBits.ViewChannel, label: "View Channel" },
              { flag: PermissionFlagsBits.ManageMessages, label: "Manage Messages" },
              { flag: PermissionFlagsBits.ReadMessageHistory, label: "Read Message History" }
            ]);
          },
          bulkDelete: async amount => {
            if (!purgeChannel?.bulkDelete) return 0;
            return resultSize(await purgeChannel.bulkDelete(amount, true));
          }
        }
      );
      return respond(interaction, renderPurgeOutcome(outcome));
    }
    return undefined;
  }

  return {
    canHandle: (interaction: unknown): boolean => isSecurityInteraction(interaction),
    handle: interaction => handle(interaction)
  };
}

export default { buildCommandHandler: buildSecurityCommandHandler };
