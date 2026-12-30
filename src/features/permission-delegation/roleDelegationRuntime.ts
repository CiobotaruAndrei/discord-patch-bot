"use strict";

import { timeNow } from "../../shared/clock.js";
import { waitFor } from "../../shared/wait.js";
import type { PermissionDelegationRuntimeDeps, RoleLike, MemberLike } from "./permissionDelegationContext.js";
import { auditEventsFor, mayHaveCaused, startedFrom } from "../resource-state/changeEvidence.js";
import { captureSnapshot } from "../resource-state/resourceState.js";
import { AUTHOR_RETRY_DELAYS_MS } from "../../shared/changeAuthor.js";
import { findAuditMatch, mayHaveAdded, recentlyAddedRoleIds, trustedAuthorsOf, explicitProtectedPermissions, explicitlyHas, grantedProtectedPermissions, protectedMask, requireBitfield, roles } from "./permissionDelegationContext.js";
import { collectStepFailures } from "../../shared/stepFailures.js";
import { recordServerAuditEntry } from "../admin-records/auditLogRepository.js";
import { AuditLogEvent } from "discord.js";
import type { SensitiveActionObserver } from "./sensitiveActionObserver.js";
import { isTrustedAuthor } from "../moderation-guard/guardedChangeReview.js";
import { actorLabel, approvedPermissionChange, correctDelegation, delegationAlertSubject, refusedDelegation } from "./delegationAuthorization.js";
import { tr } from "../../shared/language/botLanguage.js";

function assignedProtectedRoles(member: MemberLike): RoleLike[] {
  return roles(member).filter(role =>
    role.managed !== true && explicitProtectedPermissions(requireBitfield(role.permissions, tr`rolul ${role.id}`)).length > 0);
}

export function createRoleDelegationRuntime(deps: PermissionDelegationRuntimeDeps, observer: SensitiveActionObserver) {
  const now = deps.now ?? timeNow;
  const wait = deps.wait ?? waitFor;
  const { observeSensitiveAction, shouldSendIndividualAlert, markProcessed, processedAuditEntries } = observer;

  async function handleRoleUpdate(previous: RoleLike, next: RoleLike): Promise<void> {
    const granted = grantedProtectedPermissions(
      requireBitfield(previous.permissions, tr`rolul ${next.id} (stare anterioara)`),
      requireBitfield(next.permissions, tr`rolul ${next.id}`)
    );
    if (!granted.length) return;
    const eventTime = now();
    const [before, after] = [captureSnapshot(previous), captureSnapshot(next)];
    const onApproved = approvedPermissionChange(deps, next.guild.id, "role", next.id, [previous, next], eventTime);
    const match = await findAuditMatch({
      guild: next.guild, types: auditEventsFor("role", ["permissions"]), eventTime, processed: processedAuditEntries, wait,
      concerns: entry => entry.targetId === next.id && mayHaveCaused(entry, ["permissions"], after),
      isExactChange: entry => startedFrom(entry, before)
    });
    const actorId = match.executorId;
    const currentBits = requireBitfield(next.permissions, tr`rolul ${next.id} (stare curenta)`);
    const stillGranted = granted.filter(({ flag }) => explicitlyHas(currentBits, flag));
    if (!stillGranted.length) return;
    const labels = stillGranted.map(({ label }) => label);
    const refusal = await refusedDelegation(deps, next.guild, actorId, labels, next.id, onApproved);
    if (!refusal) return;
    if (!next.setPermissions) throw new Error(`Permisiunile rolului ${next.id} nu pot fi restaurate.`);
    await correctDelegation(deps, observer, refusal, {
      guild: next.guild, match, targetId: next.id, surface: "role-permissions", eventTime,
      items: [next],
      label: () => labels.join(", "),
      revert: async role => role.setPermissions?.(currentBits & ~protectedMask(stillGranted), tr`Protectie anti-delegare: numai ownerul poate acorda permisiuni sensibile`),
      audit: { action: "protected-role-permissions-reverted", details: `roleId=${next.id}; roleName=${next.name ?? ""}; removed=${labels.join("+")}` },
      alert: {
        title: () => tr`Delegare neautorizata de permisiuni restaurata`,
        body: (complete, actor, outcome) => tr`Rol ${next.name ?? next.id}; ${complete ? tr`permisiuni eliminate` : tr`permisiuni ramase`}: ${labels.join(", ")}; restul modificarilor raman; actor ${actor}. ${outcome}`
      }
    });
  }

  async function handleGuildMemberUpdate(previous: MemberLike, next: MemberLike): Promise<void> {
    const previousRoleIds = new Set(roles(previous).map(role => role.id));
    const addedProtected = assignedProtectedRoles(next).filter(role => !previousRoleIds.has(role.id));
    if (!addedProtected.length) return;
    const eventTime = now();
    const match = await findAuditMatch({
      guild: next.guild, types: [AuditLogEvent.MemberRoleUpdate], eventTime, processed: processedAuditEntries, wait,
      concerns: entry => entry.targetId === next.id && mayHaveAdded(entry, addedProtected.map(role => role.id))
    });
    const actorId = match.executorId;
    const addedLabels = addedProtected.flatMap(role => explicitProtectedPermissions(requireBitfield(role.permissions, tr`rolul ${role.id}`)).map(({ label }) => label));
    const refusal = await refusedDelegation(deps, next.guild, actorId, addedLabels, next.id);
    if (!refusal) return;
    if (!next.roles?.remove) throw new Error(`Rolurile sensibile ale membrului ${next.id} nu pot fi restaurate.`);
    await correctDelegation(deps, observer, refusal, {
      guild: next.guild, match, targetId: next.id, surface: "member-sensitive-role", eventTime,
      items: addedProtected,
      label: role => role.name ?? role.id,
      revert: async role => next.roles?.remove?.(role.id, tr`Protectie anti-delegare: numai ownerul poate acorda roluri sensibile`),
      audit: { action: "protected-member-roles-reverted", details: `memberId=${next.id}; roleIds=${addedProtected.map(role => role.id).join(",")}` },
      alert: {
        title: () => tr`Roluri sensibile acordate neautorizat si eliminate`,
        body: (_complete, actor, outcome) => tr`Membru <@${next.id}>; roluri ${addedProtected.map(role => role.name ?? role.id).join(", ")}; actor ${actor}. ${outcome}`
      }
    });
  }

  async function handleGuildMemberAvailable(member: MemberLike): Promise<void> {
    const sensitive = assignedProtectedRoles(member);
    if (!sensitive.length) return;
    const eventTime = now();
    let added: ReadonlySet<string> = new Set<string>();
    for (const delayMs of AUTHOR_RETRY_DELAYS_MS) {
      if (delayMs > 0) await wait(delayMs);
      added = await recentlyAddedRoleIds(member.guild, member.id, eventTime, processedAuditEntries);
      if (added.size > 0) break;
    }
    if (!sensitive.some(role => added.has(role.id))) return;
    const before = new Map(roles(member).filter(role => !added.has(role.id)).map(role => [role.id, role] as const));
    await handleGuildMemberUpdate({ id: member.id, guild: member.guild, roles: { cache: before } }, member);
  }

  async function handleRoleCreate(role: RoleLike): Promise<void> {
    const grantedAtCreate = explicitProtectedPermissions(requireBitfield(role.permissions, tr`rolul nou ${role.id}`));
    if (!grantedAtCreate.length) return;
    const eventTime = now();
    const match = await findAuditMatch({
      guild: role.guild, types: [AuditLogEvent.RoleCreate], eventTime, processed: processedAuditEntries, wait,
      concerns: entry => entry.targetId === role.id
    });
    const actorId = match.executorId;
    if (role.managed === true) {
      if (isTrustedAuthor(trustedAuthorsOf(role.guild), actorId)) return;
      markProcessed(match);
      const steps = collectStepFailures();
      await steps.attempt(() => recordServerAuditEntry(deps.GuildAuditLogModel, role.guild.id, {
        userId: actorId ?? "",
        action: "protected-managed-role-created-alerted",
        details: `roleId=${role.id}; roleName=${role.name ?? ""}; managed=true`
      }));
      const observation = await steps.attempt(() => observeSensitiveAction(role.guild.id, actorId, match, "managed-role-create", eventTime));
      if (shouldSendIndividualAlert(observation)) await deps.adminAlert(
        "security:permission-delegation",
        "Rol gestionat de integrare creat cu permisiuni sensibile",
        () => tr`Rol ${role.name ?? role.id} (gestionat de integrare/bot, permisiunile lui nu se restaureaza automat); actor ${actorLabel(actorId)}; verificare owner necesara`,
        role.guild.id,
        delegationAlertSubject(actorId, role.id)
      );
      steps.rethrowFirst();
      return;
    }
    const currentBits = requireBitfield(role.permissions, tr`rolul nou ${role.id} (stare curenta)`);
    const stillGranted = grantedAtCreate.filter(({ flag }) => explicitlyHas(currentBits, flag));
    if (!stillGranted.length) return;
    const labels = stillGranted.map(({ label }) => label);
    const refusal = await refusedDelegation(deps, role.guild, actorId, labels, role.id);
    if (!refusal) return;
    if (!role.setPermissions) throw new Error(`Permisiunile sensibile ale rolului nou ${role.id} nu pot fi eliminate.`);
    await correctDelegation(deps, observer, refusal, {
      guild: role.guild, match, targetId: role.id, surface: "role-create", eventTime,
      items: [role],
      label: () => labels.join(", "),
      revert: async created => created.setPermissions?.(currentBits & ~protectedMask(stillGranted), tr`Protectie anti-delegare: numai ownerul poate crea roluri cu permisiuni sensibile`),
      audit: { action: "protected-role-create-reverted", details: `roleId=${role.id}; roleName=${role.name ?? ""}; removed=${labels.join("+")}` },
      alert: {
        title: () => tr`Rol nou creat cu permisiuni sensibile; permisiunile sensibile au fost eliminate`,
        body: (complete, actor, outcome) => tr`Rol ${role.name ?? role.id}; ${complete ? tr`permisiuni eliminate` : tr`permisiuni ramase`}: ${labels.join(", ")}; permisiunile neprotejate raman; actor ${actor}. ${outcome}`
      }
    });
  }

  return { handleRoleUpdate, handleGuildMemberUpdate, handleGuildMemberAvailable, handleRoleCreate };
}
