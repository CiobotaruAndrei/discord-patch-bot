import { identifierAt } from "../../shared/discordGuildReading.js";
import { inLanguage } from "../../shared/language/botLanguage.js";
import type { GuildLanguageRunner } from "../../shared/language/guildLanguage.js";
import { recordOf } from "../../shared/unknownValues.js";

interface EventSource {
  emit?: (event: string, ...args: readonly unknown[]) => boolean;
}

const GUILD_POSITION: ReadonlyMap<string, number> = new Map([["guildCreate", 0], ["guildAuditLogEntryCreate", 1]]);

function guildIdOf(event: string, args: readonly unknown[]): string | null {
  const position = GUILD_POSITION.get(event);
  if (position !== undefined) return identifierAt(args[position], "id");
  const [subject] = args;
  return identifierAt(subject, "guildId") ?? identifierAt(recordOf(subject).guild, "id");
}

function readerLanguage(args: readonly unknown[]): "en" | null {
  const { locale } = recordOf(args[0]);
  return locale === "en-US" || locale === "en-GB" ? "en" : null;
}

export function deliverEventsInGuildLanguage(client: EventSource, guildLanguages: Pick<GuildLanguageRunner, "run">): void {
  const emit = client.emit?.bind(client);
  if (!emit) return;
  client.emit = (event, ...args) => {
    const guildId = guildIdOf(event, args);
    const privateLanguage = guildId ? null : readerLanguage(args);
    const deliver = () => emit(event, ...args);
    return privateLanguage ? inLanguage(privateLanguage, deliver) : guildLanguages.run(guildId, deliver);
  };
}
