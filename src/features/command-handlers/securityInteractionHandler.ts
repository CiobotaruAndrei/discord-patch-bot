"use strict";

import { isCommand, receivedSubcommand } from "../command-routing/commandMatch.js";
import { PermissionFlagsBits } from "discord.js";
import type { CommandHandler } from "../command-routing/commandHandler.js";
import { errorDetail } from "../../shared/errors.js";
import { handledCommandError, outcomeFailure } from "../admin-access/commandOutcome.js";
import { setLockedChannelPermissionState } from "../channel-lock/lockedChannelsRepository.js";
import { saveAntiRaidThresholds, saveProtectionEnabled, saveSecurityChannel } from "../protection-settings/protectionSettingsRepository.js";
import { asyncMethodOf } from "../../shared/objectMethods.js";
import { validateModerationText } from "../moderation/moderationInputPolicy.js";
import { createNewAccountAlertDelivery } from "../account-security/newAccountAlertDedup.js";
import { recordChannelLockDivergence } from "../channel-lock/channelLockRecoveryRepository.js";
import { randomUUID } from "node:crypto";
import { setSecurityChannel } from "../protection-settings/setSecurityChannelUseCase.js";
import { protectionToggleGate } from "../protection-settings/protectionReadiness.js";
import { runAntiRaidThresholdsCommand } from "./antiRaidThresholdsCommand.js";
import {
  backfillAccountAlerts,
  botChannelPermissions,
  channelBulkDelete,
  isSecurityInteraction,
  missingChannelPermissions,
  permissionState,
  permissionValue,
  resultSize,
  revertOverwriteWithRetry
} from "../protection-settings/securityInteractionAdapters.js";
import { securityRepositories } from "../protection-settings/securityCommandRepositories.js";
import { protectionSubcommandOf } from "../command-catalog/securitySubcommands.js";
import { securityChannelFieldOf, START_STOP_TOGGLE_FIELDS } from "../protection-settings/securityCommandFields.js";
import { protectionStopActions } from "../protection-settings/protectionStopActions.js";
import { captureBaselineOnStart } from "../protection-settings/antiRaidBaselineTrigger.js";
import { webhookBaselineNoteOnStart } from "../protection-settings/webhookBaselineTrigger.js";
import { resolveProtectionChannel } from "../protection-settings/securityChannelResolution.js";
import type {
  AccountAlertClaimFn,
  OverwriteEditor,
  SecurityDeps,
  SecurityInteraction
} from "../protection-settings/securityInteractionContracts.js";
import { hasActiveThreads, rolesWithExplicitWriting } from "../channel-lock/channelOpenAccess.js";
import { readRaidChannelLock } from "../channel-lock/channelLockRaidState.js";
import { applyChannelLock, type ChannelLockOutcome } from "../channel-lock/channelLockUseCase.js";
import { purgeMessages } from "../moderation/purgeMessagesUseCase.js";
import { toggleProtection } from "../protection-settings/toggleProtectionUseCase.js";
import {
  renderChannelLockOutcome,
  renderPurgeOutcome,
  renderSetChannelOutcome,
  renderToggleProtectionOutcome
} from "../command-presentation/securityCommandMessages.js";
import { tr } from "../../shared/language/botLanguage.js";

function buildSecurityCommandHandler(target: SecurityDeps): CommandHandler<SecurityInteraction> {
  const { adRequests, guardRequests, raidIncidents } = securityRepositories(target);
  const accountAlertClaim: AccountAlertClaimFn | undefined = target.NewAccountAlertDeliveryModel
    ? createNewAccountAlertDelivery(target.NewAccountAlertDeliveryModel, () => randomUUID()).claim
    : undefined;
  async function respond(interaction: SecurityInteraction, content: string, failure?: unknown): Promise<unknown> {
    const reply = await target.safeEdit(interaction, { content });
    return failure === undefined ? reply : handledCommandError(errorDetail(failure));
  }

  async function handle(interaction: SecurityInteraction): Promise<unknown> {
    const guildId = interaction.guild?.id;
    if (!guildId) return undefined;
    const guild = interaction.guild;
    await target.safeDefer(interaction, true);
    if (isCommand(interaction, "set anti-raid-thresholds")) {
      const stored = await target.getGuildSettings(guildId).then(value => ({ ok: true as const, stored: value?.antiRaidThresholds })).catch((error: unknown) => ({ ok: false as const, error }));
      let failure: unknown = stored.ok ? undefined : stored.error;
      const message = await runAntiRaidThresholdsCommand(interaction.options, {
        readStored: () => stored,
        persist: thresholds => saveAntiRaidThresholds(target.GuildModel, guildId, thresholds),
        onSaveFailure: error => {
          failure = error;
          target.logger?.("WARN", "SECURITY_COMMAND", "Salvarea pragurilor anti-raid a esuat", errorDetail(error));
        },
        formatError: error => target.formatUserError(error, tr`Eroare la salvare.`)
      });
      return respond(interaction, message, failure);
    }
    if (isCommand(interaction, "set")) {
      const channel = interaction.options.getChannel("canal", false) ?? interaction.options.getChannel("channel", true);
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
      if (outcome.kind === "save-failed") {
        target.logger?.("WARN", "SECURITY_COMMAND", "Salvarea setarii de securitate a esuat", errorDetail(outcome.error));
      }
      const message = renderSetChannelOutcome(outcome, error => target.formatUserError(error, tr`Eroare la salvarea setarii.`));
      return message === null ? undefined : respond(interaction, message, outcomeFailure(outcome));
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
      if (outcome.kind === "atomic-stop-failed") {
        target.logger?.("WARN", "SECURITY_COMMAND", "Anularea aprobarilor bot-add active a esuat", errorDetail(outcome.error));
      }
      await captureBaselineOnStart(outcome, command, sub, guildId, { ...target, errorDetail });
      const webhookNote = await webhookBaselineNoteOnStart(outcome, command, sub, guildId, target);
      const message = renderToggleProtectionOutcome(outcome);
      return message === null ? undefined : respond(interaction, webhookNote ? `${message}\n${webhookNote}` : message, outcomeFailure(outcome));
    }
    if (isCommand(interaction, "lock-channel", "unlock-channel")) {
      const command = isCommand(interaction, "lock-channel") ? "lock-channel" : "unlock-channel";
      const channel = interaction.options.getChannel("canal", false) ?? interaction.options.getChannel("channel", true);
      const everyone = guild?.roles?.everyone;
      const overwrites = channel?.permissionOverwrites;
      const channelId = channel?.id;
      const renderLock = (outcome: ChannelLockOutcome): string => renderChannelLockOutcome(outcome, {
        channelId: channelId ?? "",
        formatError: error => target.formatUserError(error, tr`Eroare la modificarea permisiunilor canalului.`),
        openRoleIds: rolesWithExplicitWriting(channel, everyone?.id ?? "").filter(access => access.sendMessages).map(access => access.roleId),
        openThreads: hasActiveThreads(channel)
      });
      if (!channel || !channelId || !overwrites?.edit || !everyone) {
        return respond(interaction, renderLock({ kind: "channel-not-editable" }));
      }

      const editOverwrite: OverwriteEditor = (roleTarget, permissions) => overwrites.edit(roleTarget, permissions);
      const attachment = command === "lock-channel" ? interaction.options.getAttachment?.("atasament", false) ?? null : null;
      const currentSettings = await target.getGuildSettings(guildId);
      const raidLock = await readRaidChannelLock(raidIncidents, guildId, channelId);
      const discordState = permissionState(channel, everyone.id);
      const previous = command === "lock-channel"
        ? raidLock?.previousState ?? discordState
        : currentSettings?.lockedChannelPermissions?.find(item => item.channelId === channelId)?.sendMessages;
      const unlockedValue = previous ? permissionValue(previous) : null;

      const outcome = await applyChannelLock(
        {
          command,
          rawReason: command === "lock-channel"
            ? (interaction.options.getString("motiv", false) ?? interaction.options.getString("reason", false))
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
          revertOverwrite: locked => revertOverwriteWithRetry(editOverwrite, everyone.id, locked ? false : permissionValue(discordState)),
          recordDivergence: async previousState => target.ChannelLockRecoveryModel
            ? await recordChannelLockDivergence(target.ChannelLockRecoveryModel, {
              guildId,
              channelId,
              command,
              previousState,
              divergedState: command === "lock-channel" ? "deny" : previousState,
              desiredState: command === "lock-channel" ? discordState : "deny",
              desiredLocked: command !== "lock-channel"
            })
            : false,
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
        target.logger?.("ERROR", "LOCK_CHANNEL", "Stare divergenta: persistarea a esuat si rollback-ul permisiunii Discord a esuat si el", { guildId, channelId, command, previous: outcome.previous });
      }
      return respond(interaction, renderLock(outcome), outcomeFailure(outcome));
    }
    if (isCommand(interaction, "purge", "purge-amount")) {
      const requested = interaction.options.getInteger("numar", false);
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
      return respond(
        interaction,
        renderPurgeOutcome(outcome, error => target.formatUserError(error, tr`Eroare la stergerea mesajelor.`)),
        outcomeFailure(outcome)
      );
    }
    return undefined;
  }

  return {
    canHandle: (interaction: unknown): boolean => isSecurityInteraction(interaction),
    handle: interaction => handle(interaction)
  };
}

export default { buildCommandHandler: buildSecurityCommandHandler };
