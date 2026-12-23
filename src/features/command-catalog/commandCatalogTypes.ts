export type CommandAccessTier = "public" | "admin";

export interface CommandAccessRule {
  command: string;
  access: CommandAccessTier;
  discordAdminPermissions: boolean;
  publicSubcommands?: readonly string[];
  adminRuntimeSubcommands?: readonly string[];
  adminRuntimePaths?: readonly string[];
  ownerOnly?: boolean;
  ownerOnlySubcommands?: readonly string[];
  sensitiveSubcommands?: readonly string[] | "all";
}

export type CommandHelpTopic =
  | "general"
  | "games"
  | "notifications"
  | "preferences"
  | "watchlist"
  | "youtube"
  | "moderation"
  | "security"
  | "administration"
  | "feedback";

export interface CommandCatalogHelpEntry {
  command: string;
  topic: CommandHelpTopic;
  ephemeral?: boolean;
  description: string;
  example: string;
  notes?: readonly string[];
  aliases?: readonly string[];
}

export type CommandCatalogDomain = "core" | "game-info" | "notifications" | "youtube" | "admin";
