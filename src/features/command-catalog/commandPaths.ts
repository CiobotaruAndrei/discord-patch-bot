import type { CommandAccessRule } from "./commandCatalogTypes.js";
import { CORE_CATALOG_HELP } from "./coreCatalog.js";
import { GAME_INFO_CATALOG_HELP } from "./gameInfoCatalog.js";
import { NOTIFICATIONS_CATALOG_HELP } from "./notificationsCatalog.js";
import { YOUTUBE_CATALOG_HELP } from "./youtubeCatalog.js";
import { ADMIN_CATALOG_HELP } from "./adminCatalog.js";

export const DECLARED_COMMANDS = [
  ...CORE_CATALOG_HELP,
  ...GAME_INFO_CATALOG_HELP,
  ...NOTIFICATIONS_CATALOG_HELP,
  ...YOUTUBE_CATALOG_HELP,
  ...ADMIN_CATALOG_HELP
] as const;

type FirstWord<Path extends string> = Path extends `${infer First} ${string}` ? First : Path;
type LastWord<Path extends string> = Path extends `${string} ${infer Rest}` ? LastWord<Rest> : Path;
type Prefixes<Path extends string> = Path extends `${infer First} ${infer Rest}` ? First | `${First} ${Prefixes<Rest>}` : Path;
type InnerPath<Path extends string, Name extends string> = Path extends `${Name} ${infer Rest}` ? Rest : never;
type ScopeText<Path extends string> = Path extends `${infer First} ${infer Rest}` ? `${First}:${ScopeText<Rest>}` : Path;
type RoleScope<Path extends string> = Path extends `${"start" | "stop"} ${infer Rest}` ? `start-stop:${ScopeText<Rest>}` : ScopeText<Path>;

export type CommandMention = (typeof DECLARED_COMMANDS)[number]["command"];
export type CommandPath = CommandMention extends `/${infer Path}` ? Path : never;
export type CommandName = FirstWord<CommandPath>;
export type CommandPrefix = Prefixes<CommandPath>;
export type SubcommandOf<Name extends CommandName> = LastWord<InnerPath<CommandPath, Name>>;
export type CommandRoleScope = "global" | RoleScope<CommandPath>;

export type DeclaredAccessRule = {
  [Name in CommandName]: Pick<CommandAccessRule, "access" | "discordAdminPermissions" | "ownerOnly"> & {
    command: Name;
    publicSubcommands?: readonly SubcommandOf<Name>[];
    adminRuntimePaths?: readonly InnerPath<CommandPath, Name>[];
    ownerOnlySubcommands?: readonly SubcommandOf<Name>[];
    sensitiveSubcommands?: readonly SubcommandOf<Name>[] | "all";
  }
}[CommandName];
