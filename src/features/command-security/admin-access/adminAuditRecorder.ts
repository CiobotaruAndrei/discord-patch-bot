"use strict";

import { recordBotAuditEntry } from "../../admin-records/auditLogRepository.js";
import { commandAuditName, guildIdOf } from "./adminAccessResolver.js";
import type { AdminCommandGuardContext, AdminGuardAuditModel, AdminGuardInteraction } from "./adminGuardContracts.js";

function usableAuditModel(model: AdminGuardAuditModel | null | undefined): AdminGuardAuditModel | null {
  if (!model || typeof model.create !== "function") return null;
  return typeof model.db?.readyState === "number" && model.db.readyState !== 1 ? null : model;
}

export async function recordAdminAudit(
  target: AdminCommandGuardContext | null | undefined,
  interaction: AdminGuardInteraction,
  result: string,
  details = ""
): Promise<void> {
  const guildId = guildIdOf(interaction);
  const auditModel = usableAuditModel(target?.GuildAuditLogModel);
  if (!guildId || !auditModel) return;
  await recordBotAuditEntry(auditModel, guildId, {
    userId: interaction.user?.id || "",
    command: commandAuditName(interaction),
    result,
    details
  }).catch(() => undefined);
}
