export interface ConfigBackupRecord {
  name: string;
  createdBy: string;
  createdAt: Date | string;
  snapshot: Record<string, unknown>;
}

export interface BotAuditLogEntry {
  userId: string | null | undefined;
  command: string;
  result: string;
  serverId: string;
  details?: string;
  at: Date | string;
}

export interface ServerAuditLogEntry {
  userId: string | null | undefined;
  actorId?: string | null | undefined;
  targetId?: string | null | undefined;
  action: string;
  serverId: string;
  details?: string;
  at: Date | string;
}

export interface SuggestedCommandEntry {
  commandName: string;
  description: string;
  createdBy: string;
  createdAt: Date | string;
}
