"use strict";

import type { PermissionDelegationRuntimeDeps, AuditMatch, ChannelLike, GuildLike } from "./permissionDelegationContext.js";
import { revertEach, failedRevertNote, INCOMPLETE_REVERT_ACTION, INCOMPLETE_REVERT_TITLE, channelOverwriteMatch, closestAuditMatch, isTrustedActor, matchWithRetry, explicitlyHas, requireBitfield, overwrites, CHANNEL_PROTECTED_PERMISSIONS } from "./permissionDelegationContext.js";
import { collectStepFailures } from "../../../shared/stepFailures.js";
import { recordServerAuditEntry } from "../../admin-records/auditLogRepository.js";
import { AuditLogEvent } from "discord.js";
import type { SensitiveActionObserver } from "../bot-and-account-security/sensitiveActionObserver.js";
import { createDelegationAuthorizer, delegationAlertSubject, describeSanctionOutcome, reportRaidEscalation, reverts, sanctionDelegationAuthor } from "./delegationAuthorization.js";
import { tr } from "../../../shared/language/botLanguage.js";

export function createChannelDelegationRuntime(deps: PermissionDelegationRuntimeDeps, observer: SensitiveActionObserver) {
  const now = deps.now ?? Date.now;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const { observeSensitiveAction, shouldSendIndividualAlert, markProcessed, processedAuditEntries } = observer;
  const authorized = createDelegationAuthorizer(deps);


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
    const match = await matchWithRetry(() => channelOverwriteMatch(guild, next.id, eventTime, processedAuditEntries), wait);
    const actorId = match.executorId;
    if (isTrustedActor(guild, actorId)) return;
    const grantedLabels = violations.flatMap(entry => entry.granted.map(({ label }) => label));
    const verdict = await authorized(guild.id, actorId, grantedLabels, next.id);
    if (!reverts(verdict)) return;
    if (verdict === "revert-raid") await reportRaidEscalation(deps, guild.id, actorId, "channel-overwrite");
    const overwriteManager = next.permissionOverwrites;
    if (!overwriteManager?.edit) throw new Error(`Overwrite-urile canalului ${next.id} nu pot fi restaurate.`);
    markProcessed(match);
    const steps = collectStepFailures();
    const editOverwrite = overwriteManager.edit.bind(overwriteManager);
    const failed = await revertEach(violations, entry => tr`overwrite ${entry.overwrite.id}`, async ({ overwrite, granted }) => {
      const before = previousByTarget.get(overwrite.id);
      const beforeDenyBits = before ? requireBitfield(before.deny, tr`overwrite ${overwrite.id} (deny anterior)`) : 0n;
      const restore: Record<string, boolean | null> = {};
      for (const { flag, option } of granted) {
        restore[option] = explicitlyHas(beforeDenyBits, flag) ? false : null;
      }
      await editOverwrite(overwrite.id, restore, { reason: tr`Protectie anti-delegare: numai ownerul poate acorda permisiuni sensibile prin overwrite de canal` });
    });
    if (failed.length < violations.length) deps.metrics?.reverted(violations.length - failed.length);
    const sanction = await sanctionDelegationAuthor(deps, guild.id, actorId, verdict);
    const needsOwner = sanction.ownerInterventionRequired || failed.length > 0;
    await steps.attempt(() => recordServerAuditEntry(deps.GuildAuditLogModel, guild.id, {
      userId: actorId ?? "",
      action: failed.length > 0 ? INCOMPLETE_REVERT_ACTION : "protected-channel-overwrite-reverted",
      details: `channelId=${next.id}; targets=${violations.map(entry => `${entry.overwrite.id}:${entry.granted.map(item => item.option).join("+")}`).join(",")}`
    }));
    const observation = await steps.attempt(() => observeSensitiveAction(guild.id, actorId, match, "channel-overwrite", eventTime));
    if (shouldSendIndividualAlert(observation) || needsOwner) await deps.adminAlert(
      needsOwner ? "security:owner-intervention-required" : "security:permission-delegation",
      failed.length > 0 ? INCOMPLETE_REVERT_TITLE : "Overwrite de canal cu permisiuni sensibile restaurat",
      () => tr`Canal ${next.name ?? next.id}; tinte ${violations.map(entry => entry.overwrite.id).join(", ")}; actor ${actorId ?? tr`nedetectat`}. ${describeSanctionOutcome(sanction)}${failedRevertNote(failed)}`,
      guild.id,
      delegationAlertSubject(actorId, next.id)
    );
    steps.rethrowFirst();
  }

  async function webhookAuditMatch(guild: GuildLike, channelId: string, eventTime: number): Promise<AuditMatch> {
    return closestAuditMatch(
      guild,
      [AuditLogEvent.WebhookCreate, AuditLogEvent.WebhookUpdate, AuditLogEvent.WebhookDelete],
      eventTime,
      processedAuditEntries,
      entry => entry.id !== null && entry.webhookChannelId === channelId
    );
  }

  async function handleWebhookUpdate(channel: ChannelLike): Promise<void> {
    const guild = channel.guild;
    if (!guild?.id) return;
    const eventTime = now();
    const match = await matchWithRetry(() => webhookAuditMatch(guild, channel.id, eventTime), wait);
    const actorId = match.executorId;
    if (!actorId || match.entryId === null) return;
    markProcessed(match);
    const observation = await observeSensitiveAction(guild.id, actorId, match, "webhook-change", eventTime);
    if (!observation?.observed) return;
    const steps = collectStepFailures();
    await steps.attempt(() => recordServerAuditEntry(deps.GuildAuditLogModel, guild.id, {
      userId: actorId,
      action: "observed-bot-webhook-change",
      details: `channelId=${channel.id}; auditEntryId=${String(match.entryId)}`
    }));
    if (shouldSendIndividualAlert(observation)) {
      await deps.adminAlert(
        "security:bot-webhook-observation",
        "Bot monitorizat a modificat un webhook",
        () => tr`Bot ${actorId}; canal ${channel.id}; actiune atribuita precis prin Audit Log; verificare owner necesara`,
        guild.id,
        delegationAlertSubject(actorId, channel.id)
      );
    }
    steps.rethrowFirst();
  }


  return { handleChannelUpdate, handleWebhookUpdate };
}
