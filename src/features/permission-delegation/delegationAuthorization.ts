import { createFailureLog } from "../../shared/failureLog.js";
import { tr, msg, translated, type TextPerLanguage } from "../../shared/language/botLanguage.js";
import { collectStepFailures } from "../../shared/stepFailures.js";
import { recordServerAuditEntry } from "../admin-records/auditLogRepository.js";
import { describeSanctionOutcome } from "../moderation-guard/elevatedRoleSanction.js";
import { decideChange, escalateRefusedInRaid, isTrustedAuthor, readGuardState, sanctionRefusedChange, type RefusedChange } from "../moderation-guard/guardedChangeReview.js";
import {
  failedRevertNote, INCOMPLETE_REVERT_ACTION, INCOMPLETE_REVERT_TITLE, revertEach, trustedAuthorsOf,
  type AuditMatch, type GuildLike, type PermissionDelegationRuntimeDeps
} from "./permissionDelegationContext.js";
import { changeLimitedTo } from "../anti-raid/permittedChanges.js";
import { captureSnapshot } from "../resource-state/resourceState.js";
import type { SensitiveActionObserver } from "./sensitiveActionObserver.js";

const DELEGATION_SANCTION_REASON =
  msg("Protectie moderation-guard: acordare neautorizata de permisiuni ridicate; rolurile ridicate ale autorului au fost retrase");

interface RefusedDelegation extends RefusedChange {
  duringRaid: boolean;
}

interface DelegationCorrection<Item> {
  guild: GuildLike;
  match: AuditMatch;
  targetId: string;
  surface: string;
  eventTime: number;
  items: readonly Item[];
  label(item: Item): string;
  revert(item: Item): Promise<unknown>;
  audit: { action: string; details: string };
  alert: { title: TextPerLanguage; body(complete: boolean, actor: string, outcome: string): string };
}

export function delegationAlertSubject(actorId: string | null, targetId: string): string {
  return `${actorId ?? "nedetectat"}:${targetId}`;
}

export function actorLabel(actorId: string | null): string {
  return actorId ? `<@${actorId}>` : tr`nedetectat`;
}

export function approvedPermissionChange(
  { rememberPermitted, logger }: Pick<PermissionDelegationRuntimeDeps, "rememberPermitted" | "logger">,
  guildId: string,
  kind: "channel" | "role",
  resourceId: string,
  [previous, next]: readonly [unknown, unknown],
  eventTime: number
): () => Promise<unknown> {
  const failures = createFailureLog(logger, "PERMISSION_DELEGATION");
  const [before, after] = [captureSnapshot(previous), captureSnapshot(next)];
  return async () => rememberPermitted?.(guildId, {
    at: new Date(eventTime), kind, resourceId, before, after: changeLimitedTo(["permissions"], before, after)
  }).catch(failures.instead("rememberPermitted", undefined, guildId));
}

export async function refusedDelegation(
  deps: Pick<PermissionDelegationRuntimeDeps, "guard" | "logger">,
  guild: GuildLike,
  actorId: string | null,
  labels: readonly string[],
  targetId: string,
  onApproved?: () => Promise<unknown>
): Promise<RefusedDelegation | null> {
  const { guard } = deps;
  const failures = createFailureLog(deps.logger, "PERMISSION_DELEGATION");
  const trusted = trustedAuthorsOf(guild);
  if (isTrustedAuthor(trusted, actorId)) return null;
  const { mode } = guard ? await readGuardState(guard, guild.id, failures) : { mode: "on" };
  if (mode === "off") return null;
  if (mode === "unreadable") {
    throw new Error(`Starea moderation-guard nu a putut fi citita; permisiunile sensibile (${labels.join(", ")}) pentru ${targetId} au ramas neverificate.`);
  }
  const decision = await decideChange(trusted, actorId, guard
    ? author => guard.consumeApproval(guild.id, author, labels, targetId)
    : null, failures.instead("consumeApproval", null, guild.id));
  if (decision.kind === "approved") await onApproved?.();
  return decision.kind === "refused" ? { ...decision, duringRaid: mode === "raid" } : null;
}

export async function correctDelegation<Item>(
  deps: PermissionDelegationRuntimeDeps,
  { observeSensitiveAction, shouldSendIndividualAlert, markProcessed }: SensitiveActionObserver,
  refusal: RefusedDelegation,
  correction: DelegationCorrection<Item>
): Promise<void> {
  const { guild, match, targetId, surface, items, audit, alert } = correction;
  const { actorId } = refusal;
  const failures = createFailureLog(deps.logger, "PERMISSION_DELEGATION");
  if (refusal.duringRaid) await escalateRefusedInRaid(deps.reportRaidActor, guild.id, refusal, surface, failures);
  markProcessed(match);
  const steps = collectStepFailures();
  const failed = await revertEach(items, correction.label, correction.revert, failures.instead("revert", undefined, guild.id));
  if (failed.length < items.length) deps.metrics?.reverted(items.length - failed.length);
  const sanction = await sanctionRefusedChange(refusal, {
    guildId: guild.id,
    scope: "PERMISSION_DELEGATION",
    reason: translated(DELEGATION_SANCTION_REASON),
    logger: deps.logger,
    retryLater: deps.retrySanctionLater,
    server: await deps.sanctionContext(guild.id).catch(failures.instead("sanctionContext", null, guild.id))
  });
  const complete = failed.length === 0;
  const needsOwner = sanction.ownerInterventionRequired || !complete;
  await steps.attempt(() => recordServerAuditEntry(deps.GuildAuditLogModel, guild.id, {
    userId: actorId ?? "",
    action: complete ? audit.action : INCOMPLETE_REVERT_ACTION,
    details: audit.details
  }));
  const observation = await steps.attempt(() => observeSensitiveAction(guild.id, actorId, match, surface, correction.eventTime));
  if (shouldSendIndividualAlert(observation) || needsOwner) await deps.adminAlert(
    needsOwner ? "security:owner-intervention-required" : "security:permission-delegation",
    complete ? alert.title : INCOMPLETE_REVERT_TITLE,
    () => alert.body(complete, actorLabel(actorId), `${describeSanctionOutcome(sanction)}${failedRevertNote(failed)}`),
    guild.id,
    delegationAlertSubject(actorId, targetId)
  );
  steps.rethrowFirst();
}
