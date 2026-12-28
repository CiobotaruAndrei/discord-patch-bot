import { botLanguageOf, DEFAULT_BOT_LANGUAGE, inResolvedLanguage, type BotLanguage } from "./botLanguage.js";

interface KnownLanguage {
  language: BotLanguage;
  current: boolean;
}

const known = new Map<string, KnownLanguage>();

export function rememberGuildLanguage(guildId: string, language: unknown): void {
  known.set(guildId, { language: botLanguageOf(language), current: true });
}

export function expireGuildLanguage(guildId: string): void {
  const entry = known.get(guildId);
  if (entry) entry.current = false;
}

export function guildLanguageIsCurrent(guildId: string): boolean {
  return known.get(guildId)?.current === true;
}

export function guildLanguage(guildId: string | null | undefined): BotLanguage {
  return (guildId ? known.get(guildId)?.language : undefined) ?? DEFAULT_BOT_LANGUAGE;
}

export function inGuildLanguage<Result>(guildId: string | null | undefined, run: () => Result): Result {
  return inResolvedLanguage(() => guildLanguage(guildId), run);
}
