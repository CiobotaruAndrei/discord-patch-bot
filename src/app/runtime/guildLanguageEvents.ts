import { identifierAt } from "../../shared/discordGuildReading.js";
import { inGuildLanguage } from "../../shared/language/guildLanguage.js";
import { recordOf } from "../../shared/unknownValues.js";

const GUILD_POSITION: Readonly<Record<string, number>> = { guildCreate: 0, guildAuditLogEntryCreate: 1 };

function guildIdOf(event: unknown, args: readonly unknown[]): string | null {
  const position = typeof event === "string" && Object.hasOwn(GUILD_POSITION, event) ? GUILD_POSITION[event] : null;
  if (position !== null) return identifierAt(args[position], "id");
  const [subject] = args;
  return identifierAt(subject, "guildId") ?? identifierAt(recordOf(subject).guild, "id");
}

export function deliverEventsInGuildLanguage(client: object): void {
  const emit: unknown = Reflect.get(client, "emit");
  if (typeof emit !== "function") return;
  Reflect.set(client, "emit", (event: unknown, ...args: readonly unknown[]): unknown =>
    inGuildLanguage(guildIdOf(event, args), (): unknown => Reflect.apply(emit, client, [event, ...args])));
}
