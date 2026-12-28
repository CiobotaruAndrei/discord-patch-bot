import { identifierAt } from "../../shared/discordGuildReading.js";
import { inGuildLanguage } from "../../shared/language/guildLanguage.js";
import { recordOf } from "../../shared/unknownValues.js";

interface EventSource {
  emit?(event: string, ...args: readonly unknown[]): boolean;
}

const GUILD_POSITION: Readonly<Record<string, number>> = { guildCreate: 0, guildAuditLogEntryCreate: 1 };

function guildIdOf(event: string, args: readonly unknown[]): string | null {
  if (Object.hasOwn(GUILD_POSITION, event)) return identifierAt(args[GUILD_POSITION[event]], "id");
  const [subject] = args;
  return identifierAt(subject, "guildId") ?? identifierAt(recordOf(subject).guild, "id");
}

export function deliverEventsInGuildLanguage(client: EventSource): void {
  const emit = client.emit?.bind(client);
  if (!emit) return;
  client.emit = (event, ...args) => inGuildLanguage(guildIdOf(event, args), () => emit(event, ...args));
}
