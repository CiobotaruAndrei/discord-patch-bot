export interface ConfigBackupRecord {
  name: string;
  createdBy: string;
  createdAt: Date | string;
  snapshot: Record<string, unknown>;
}

export interface BotAuditLogEntry {
  userId: string;
  command: string;
  result: string;
  serverId: string;
  details?: string;
  at: Date | string;
}

export interface ServerAuditLogEntry {
  userId: string;
  actorId?: string;
  targetId?: string;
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
