"use strict";

import { waitFor } from "../../shared/wait.js";
import type { PermissionDelegationRuntimeDeps, RoleLike, MemberLike } from "./permissionDelegationContext.js";
import { mayHaveChanged } from "../../shared/auditLogReading.js";
import { AUTHOR_RETRY_DELAYS_MS } from "../../shared/changeAuthor.js";
import { findAuditMatch, mayHaveAdded, recentlyAddedRoleIds, revertEach, failedRevertNote, INCOMPLETE_REVERT_ACTION, INCOMPLETE_REVERT_TITLE, isTrustedActor, explicitProtectedPermissions, explicitlyHas, grantedProtectedPermissions, protectedMask, requireBitfield, roles } from "./permissionDelegationContext.js";
import { collectStepFailures } from "../../shared/stepFailures.js";
import { recordServerAuditEntry } from "../admin-records/auditLogRepository.js";
import { AuditLogEvent } from "discord.js";
import type { SensitiveActionObserver } from "./sensitiveActionObserver.js";
import { createDelegationAuthorizer, delegationAlertSubject, describeSanctionOutcome, reportRaidEscalation, reverts, sanctionDelegationAuthor } from "./delegationAuthorization.js";
import { tr } from "../../shared/language/botLanguage.js";

function assignedProtectedRoles(member: MemberLike): RoleLike[] {
  return roles(member).filter(role =>
    role.managed !== true && explicitProtectedPermissions(requireBitfield(role.permissions, tr`rolul ${role.id}`)).length > 0);
}

export function createRoleDelegationRuntime(deps: PermissionDelegationRuntimeDeps, observer: SensitiveActionObserver) {
  const now = deps.now ?? Date.now;
  const wait = deps.wait ?? waitFor;
  const { observeSensitiveAction, shouldSendIndividualAlert, markProcessed, processedAuditEntries } = observer;

  const authorized = createDelegationAuthorizer(deps);

  async function handleRoleUpdate(previous: RoleLike, next: RoleLike): Promise<void> {
    const granted = grantedProtectedPermissions(
      requireBitfield(previous.permissions, tr`rolul ${next.id} (stare anterioara)`),
      requireBitfield(next.permissions, tr`rolul ${next.id}`)
    );
    if (!granted.length) return;
    const eventTime = now();
    const match = await findAuditMatch({
      guild: next.guild, types: [AuditLogEvent.RoleUpdate], eventTime, processed: processedAuditEntries, wait,
      concerns: entry => entry.targetId === next.id && mayHaveChanged(entry, ["permissions", "permissions_new"])
    });
    const actorId = match.executorId;
    if (isTrustedActor(next.guild, actorId)) return;
    if (!next.setPermissions) throw new Error(`Permisiunile rolului ${next.id} nu pot fi restaurate.`);
    const currentBits = requireBitfield(next.permissions, tr`rolul ${next.id} (stare curenta)`);
    const stillGranted = granted.filter(({ flag }) => explicitlyHas(currentBits, flag));
    if (!stillGranted.length) return;
    const verdict = await authorized(next.guild.id, actorId, stillGranted.map(({ label }) => label), next.id);
    if (!reverts(verdict)) return;
    if (verdict === "revert-raid") await reportRaidEscalation(deps, next.guild.id, actorId, "role-permissions");
    markProcessed(match);
    const steps = collectStepFailures();
    const failed = await revertEach([next], () => stillGranted.map(({ label }) => label).join(", "), async role =>
      role.setPermissions?.(currentBits & ~protectedMask(stillGranted), tr`Protectie anti-delegare: numai ownerul poate acorda permisiuni sensibile`));
    if (failed.length === 0) deps.metrics?.reverted();
    const sanction = await sanctionDelegationAuthor(deps, next.guild.id, actorId, verdict);
    const needsOwner = sanction.ownerInterventionRequired || failed.length > 0;
    await steps.attempt(() => recordServerAuditEntry(deps.GuildAuditLogModel, next.guild.id, {
      userId: actorId ?? "",
      action: failed.length > 0 ? INCOMPLETE_REVERT_ACTION : "protected-role-permissions-reverted",
      details: `roleId=${next.id}; roleName=${next.name ?? ""}; removed=${stillGranted.map(({ label }) => label).join("+")}`
    }));
    const observation = await steps.attempt(() => observeSensitiveAction(next.guild.id, actorId, match, "role-permissions", eventTime));
    if (shouldSendIndividualAlert(observation) || needsOwner) await deps.adminAlert(
      needsOwner ? "security:owner-intervention-required" : "security:permission-delegation",
      failed.length > 0 ? INCOMPLETE_REVERT_TITLE : "Delegare neautorizata de permisiuni restaurata",
      () => tr`Rol ${next.name ?? next.id}; ${failed.length > 0 ? tr`permisiuni ramase` : tr`permisiuni eliminate`}: ${stillGranted.map(({ label }) => label).join(", ")}; restul modificarilor raman; actor ${actorId ? `<@${actorId}>` : tr`nedetectat`}. ${describeSanctionOutcome(sanction)}${failedRevertNote(failed)}`,
      next.guild.id,
      delegationAlertSubject(actorId, next.id)
    );
    steps.rethrowFirst();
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
    if (isTrustedActor(next.guild, actorId)) return;
    if (!next.roles?.remove) throw new Error(`Rolurile sensibile ale membrului ${next.id} nu pot fi restaurate.`);
    const addedLabels = addedProtected.flatMap(role => explicitProtectedPermissions(requireBitfield(role.permissions, tr`rolul ${role.id}`)).map(({ label }) => label));
    const verdict = await authorized(next.guild.id, actorId, addedLabels, next.id);
    if (!reverts(verdict)) return;
    if (verdict === "revert-raid") await reportRaidEscalation(deps, next.guild.id, actorId, "member-sensitive-role");
    markProcessed(match);
    const steps = collectStepFailures();
    const failed = await revertEach(addedProtected, role => role.name ?? role.id, async role =>
      next.roles?.remove?.(role.id, tr`Protectie anti-delegare: numai ownerul poate acorda roluri sensibile`));
    if (failed.length < addedProtected.length) deps.metrics?.reverted(addedProtected.length - failed.length);
    const sanction = await sanctionDelegationAuthor(deps, next.guild.id, actorId, verdict);
    const needsOwner = sanction.ownerInterventionRequired || failed.length > 0;
    await steps.attempt(() => recordServerAuditEntry(deps.GuildAuditLogModel, next.guild.id, {
      userId: actorId ?? "",
      action: failed.length > 0 ? INCOMPLETE_REVERT_ACTION : "protected-member-roles-reverted",
      details: `memberId=${next.id}; roleIds=${addedProtected.map(role => role.id).join(",")}`
    }));
    const observation = await steps.attempt(() => observeSensitiveAction(next.guild.id, actorId, match, "member-sensitive-role", eventTime));
    if (shouldSendIndividualAlert(observation) || needsOwner) await deps.adminAlert(
      needsOwner ? "security:owner-intervention-required" : "security:permission-delegation",
      failed.length > 0 ? INCOMPLETE_REVERT_TITLE : "Roluri sensibile acordate neautorizat si eliminate",
      () => tr`Membru <@${next.id}>; roluri ${addedProtected.map(role => role.name ?? role.id).join(", ")}; actor ${actorId ? `<@${actorId}>` : tr`nedetectat`}. ${describeSanctionOutcome(sanction)}${failedRevertNote(failed)}`,
      next.guild.id,
      delegationAlertSubject(actorId, next.id)
    );
    steps.rethrowFirst();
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
    if (isTrustedActor(role.guild, actorId)) return;
    if (role.managed === true) {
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
        () => tr`Rol ${role.name ?? role.id} (gestionat de integrare/bot, permisiunile lui nu se restaureaza automat); actor ${actorId ? `<@${actorId}>` : tr`nedetectat`}; verificare owner necesara`,
        role.guild.id,
        delegationAlertSubject(actorId, role.id)
      );
      steps.rethrowFirst();
      return;
    }
    if (!role.setPermissions) throw new Error(`Permisiunile sensibile ale rolului nou ${role.id} nu pot fi eliminate.`);
    const currentBits = requireBitfield(role.permissions, tr`rolul nou ${role.id} (stare curenta)`);
    const stillGranted = grantedAtCreate.filter(({ flag }) => explicitlyHas(currentBits, flag));
    if (!stillGranted.length) return;
    const verdict = await authorized(role.guild.id, actorId, stillGranted.map(({ label }) => label), role.id);
    if (!reverts(verdict)) return;
    if (verdict === "revert-raid") await reportRaidEscalation(deps, role.guild.id, actorId, "role-create");
    markProcessed(match);
    const steps = collectStepFailures();
    const failed = await revertEach([role], () => stillGranted.map(({ label }) => label).join(", "), async created =>
      created.setPermissions?.(currentBits & ~protectedMask(stillGranted), tr`Protectie anti-delegare: numai ownerul poate crea roluri cu permisiuni sensibile`));
    if (failed.length === 0) deps.metrics?.reverted();
    const sanction = await sanctionDelegationAuthor(deps, role.guild.id, actorId, verdict);
    const needsOwner = sanction.ownerInterventionRequired || failed.length > 0;
    await steps.attempt(() => recordServerAuditEntry(deps.GuildAuditLogModel, role.guild.id, {
      userId: actorId ?? "",
      action: failed.length > 0 ? INCOMPLETE_REVERT_ACTION : "protected-role-create-reverted",
      details: `roleId=${role.id}; roleName=${role.name ?? ""}; removed=${stillGranted.map(({ label }) => label).join("+")}`
    }));
    const observation = await steps.attempt(() => observeSensitiveAction(role.guild.id, actorId, match, "role-create", eventTime));
    if (shouldSendIndividualAlert(observation) || needsOwner) await deps.adminAlert(
      needsOwner ? "security:owner-intervention-required" : "security:permission-delegation",
      failed.length > 0 ? INCOMPLETE_REVERT_TITLE : "Rol nou creat cu permisiuni sensibile; permisiunile sensibile au fost eliminate",
      () => tr`Rol ${role.name ?? role.id}; ${failed.length > 0 ? tr`permisiuni ramase` : tr`permisiuni eliminate`}: ${stillGranted.map(({ label }) => label).join(", ")}; permisiunile neprotejate raman; actor ${actorId ? `<@${actorId}>` : tr`nedetectat`}. ${describeSanctionOutcome(sanction)}${failedRevertNote(failed)}`,
      role.guild.id,
      delegationAlertSubject(actorId, role.id)
    );
    steps.rethrowFirst();
  }

  return { handleRoleUpdate, handleGuildMemberUpdate, handleGuildMemberAvailable, handleRoleCreate };
}
