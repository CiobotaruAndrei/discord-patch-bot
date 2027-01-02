"use strict";

import { timeNow } from "../../shared/clock.js";
import { waitFor } from "../../shared/wait.js";
import type { PermissionDelegationRuntimeDeps, ChannelLike } from "./permissionDelegationContext.js";
import { findAuditMatch, explicitlyHas, requireBitfield, overwrites, CHANNEL_PROTECTED_PERMISSIONS } from "./permissionDelegationContext.js";
import { collectStepFailures } from "../../shared/stepFailures.js";
import { recordServerAuditEntry } from "../admin-records/auditLogRepository.js";
import { AuditLogEvent } from "discord.js";
import type { SensitiveActionObserver } from "./sensitiveActionObserver.js";
import { approvedPermissionChange, correctDelegation, delegationAlertSubject, refusedDelegation } from "./delegationAuthorization.js";
import { auditEventsFor, mayHaveCaused, startedFrom } from "../resource-state/changeEvidence.js";
import { captureSnapshot, diffSnapshot } from "../resource-state/resourceState.js";
import { tr } from "../../shared/language/botLanguage.js";
import { describeValue } from "../../shared/plainValues.js";

export function createChannelDelegationRuntime(deps: PermissionDelegationRuntimeDeps, observer: SensitiveActionObserver) {
  const now = deps.now ?? timeNow;
  const wait = deps.wait ?? waitFor;
  const { observeSensitiveAction, shouldSendIndividualAlert, markProcessed, processedAuditEntries } = observer;

  async function handleChannelUpdate(previous: ChannelLike, next: ChannelLike): Promise<void> {
    const guild = next.guild;
    if (!guild?.id) return;
    const previousByTarget = new Map(overwrites(previous).map(overwrite => [overwrite.id, overwrite]));
    const violations = overwrites(next)
      .map(overwrite => {
        const before = previousByTarget.get(overwrite.id);
        const allowBits = requireBitfield(overwrite.allow, tr`overwrite ${overwrite.id} (allow)`);
        const beforeAllowBits = before ? requireBitfield(before.allow, tr`overwrite ${overwrite.id} (allow anterior)`) : 0n;
        return {
          overwrite,
          granted: CHANNEL_PROTECTED_PERMISSIONS.filter(({ flag }) => explicitlyHas(allowBits, flag) && !explicitlyHas(beforeAllowBits, flag))
        };
      })
      .filter(entry => entry.granted.length > 0);
    if (!violations.length) return;
    const eventTime = now();
    const [before, after] = [captureSnapshot(previous), captureSnapshot(next)];
    const actions = diffSnapshot(before, after).filter(action => action === "permissions" || action === "move");
    const onApproved = approvedPermissionChange(deps, guild.id, "channel", next.id, [previous, next], eventTime);
    const match = await findAuditMatch({
      guild, types: auditEventsFor("channel", actions), eventTime, processed: processedAuditEntries, wait,
      concerns: entry => entry.targetId === next.id && mayHaveCaused(entry, actions, after, before),
      isExactChange: entry => startedFrom(entry, before)
    });
    const actorId = match.executorId;
    const grantedLabels = violations.flatMap(entry => entry.granted.map(({ label }) => label));
    const refusal = await refusedDelegation(deps, guild, actorId, grantedLabels, next.id, onApproved);
    if (!refusal) return;
    const overwriteManager = next.permissionOverwrites;
    if (!overwriteManager?.edit) throw new Error(`Overwrite-urile canalului ${next.id} nu pot fi restaurate.`);
    const editOverwrite = overwriteManager.edit.bind(overwriteManager);
    const restoreOverwrite = async ({ overwrite, granted }: typeof violations[number]): Promise<void> => {
      const before = previousByTarget.get(overwrite.id);
      const beforeDenyBits = before ? requireBitfield(before.deny, tr`overwrite ${overwrite.id} (deny anterior)`) : 0n;
      const restore: Record<string, boolean | null> = {};
      for (const { flag, option } of granted) {
        restore[option] = explicitlyHas(beforeDenyBits, flag) ? false : null;
      }
      await editOverwrite(overwrite.id, restore, { reason: tr`Protectie anti-delegare: numai ownerul poate acorda permisiuni sensibile prin overwrite de canal` });
    };
    await correctDelegation(deps, observer, refusal, {
      guild, match, targetId: next.id, surface: "channel-overwrite", eventTime,
      items: violations,
      label: entry => tr`overwrite ${entry.overwrite.id}`,
      revert: restoreOverwrite,
      audit: {
        action: "protected-channel-overwrite-reverted",
        details: `channelId=${next.id}; targets=${violations.map(entry => `${entry.overwrite.id}:${entry.granted.map(item => item.option).join("+")}`).join(",")}`
      },
      alert: {
        title: () => tr`Overwrite de canal cu permisiuni sensibile restaurat`,
        body: (_complete, actor, outcome) => tr`Canal ${next.name ?? next.id}; tinte ${violations.map(entry => entry.overwrite.id).join(", ")}; actor ${actor}. ${outcome}`
      }
    });
  }

  async function handleWebhookUpdate(channel: ChannelLike): Promise<void> {
    const guild = channel.guild;
    if (!guild?.id) return;
    const eventTime = now();
    const match = await findAuditMatch({
      guild, types: [AuditLogEvent.WebhookCreate, AuditLogEvent.WebhookUpdate, AuditLogEvent.WebhookDelete], eventTime, processed: processedAuditEntries, wait,
      concerns: entry => entry.id !== null && entry.webhookChannelId === channel.id
    });
    const actorId = match.executorId;
    if (!actorId || match.entryId === null) return;
    markProcessed(match);
    const observation = await observeSensitiveAction(guild.id, actorId, match, "webhook-change", eventTime);
    if (!observation?.observed) return;
    const steps = collectStepFailures();
    await steps.attempt(() => recordServerAuditEntry(deps.GuildAuditLogModel, guild.id, {
      userId: actorId,
      action: "observed-bot-webhook-change",
      details: `channelId=${channel.id}; auditEntryId=${describeValue(match.entryId)}`
    }));
    if (shouldSendIndividualAlert(observation)) {
      await deps.adminAlert(
        "security:bot-webhook-observation",
        "Bot monitorizat a modificat un webhook",
        () => tr`Bot <@${actorId}>; canal <#${channel.id}>; actiune atribuita precis prin Audit Log; verificare owner necesara`,
        guild.id,
        delegationAlertSubject(actorId, channel.id)
      );
    }
    steps.rethrowFirst();
  }

  return { handleChannelUpdate, handleWebhookUpdate };
}
