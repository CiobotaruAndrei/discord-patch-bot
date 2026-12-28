import { COMMAND_CATALOG_HELP, permissionsLabelFor } from "../command-catalog/commandCatalog.js";
import type { CommandCatalogHelpEntry, CommandHelpTopic } from "../command-catalog/commandCatalogTypes.js";
import type { ExactKeys, Proven } from "../../shared/dependencyKeyContract.js";
import { type DeferredText, msg, tr, translated } from "../../shared/language/botLanguage.js";

export interface HelpMenuSection {
  name: string;
  value: string;
}

const TOPIC_TITLES: Readonly<Record<CommandHelpTopic, string | DeferredText>> = {
  general: msg("Utilitare"),
  games: msg("Jocuri, preturi si update-uri"),
  notifications: msg("Notificari automate"),
  preferences: msg("Preferinte server"),
  watchlist: msg("Watchlist si aliasuri"),
  youtube: "YouTube",
  moderation: msg("Moderare"),
  security: msg("Securitate si anti-raid"),
  administration: msg("Acces, backup si jurnale"),
  feedback: msg("Sugestii si rapoarte")
};

const TOPIC_ORDER = [
  "general", "games", "notifications", "preferences", "watchlist",
  "youtube", "moderation", "security", "administration", "feedback"
] as const satisfies readonly CommandHelpTopic[];

export type HelpTopicsCovered = Proven<ExactKeys<Record<CommandHelpTopic, string>, typeof TOPIC_ORDER>>;

function isAdminEntry(entry: CommandCatalogHelpEntry): boolean {
  return permissionsLabelFor(entry.command, entry.ephemeral).startsWith("Admin");
}

export function compactCommandPaths(commands: readonly string[]): string[] {
  const variants = new Map<string, string[]>();
  for (const command of commands) {
    const split = command.lastIndexOf(" ");
    const prefix = split < 0 ? command : command.slice(0, split);
    const known = variants.get(prefix) ?? [];
    if (split >= 0) known.push(command.slice(split + 1));
    variants.set(prefix, known);
  }
  return Array.from(variants, ([prefix, endings]) => endings.length ? `\`${prefix} ${endings.join("|")}\`` : `\`${prefix}\``);
}

function commandLine(label: string, entries: readonly CommandCatalogHelpEntry[]): string[] {
  return entries.length ? [`${label}: ${compactCommandPaths(entries.map(entry => entry.command)).join(" - ")}`] : [];
}

export function buildHelpMenuSections(entries: readonly CommandCatalogHelpEntry[] = COMMAND_CATALOG_HELP): HelpMenuSection[] {
  return TOPIC_ORDER.flatMap(topic => {
    const inTopic = entries.filter(entry => entry.topic === topic);
    const value = [
      ...commandLine(tr`Toti`, inTopic.filter(entry => !isAdminEntry(entry))),
      ...commandLine("Admin", inTopic.filter(isAdminEntry))
    ].join("\n");
    return value ? [{ name: translated(TOPIC_TITLES[topic]), value }] : [];
  });
}
