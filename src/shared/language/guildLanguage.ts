import { botLanguageOf, DEFAULT_BOT_LANGUAGE, inResolvedLanguage, type BotLanguage } from "./botLanguage.js";

interface KnownLanguage {
  language: BotLanguage;
  current: boolean;
}

export interface GuildLanguages {
  remember: (guildId: string, language: unknown) => void;
  expire: (guildId: string) => void;
  run: <Result>(guildId: string | null | undefined, action: () => Result) => Result;
  runLoaded: <Result>(guildId: string, action: () => Result | Promise<Result>) => Promise<Result>;
}

export type GuildLanguageRunner = Pick<GuildLanguages, "run" | "runLoaded">;

const LANGUAGE_READ_BUDGET_MS = 800;

export function createGuildLanguages(readSettings: (guildId: string) => Promise<unknown>): GuildLanguages {
  const known = new Map<string, KnownLanguage>();

  function languageOf(guildId: string | null | undefined): BotLanguage {
    return (guildId ? known.get(guildId)?.language : undefined) ?? DEFAULT_BOT_LANGUAGE;
  }

  async function load(guildId: string): Promise<void> {
    if (known.get(guildId)?.current === true) return;
    let timer: NodeJS.Timeout | undefined;
    const budget = new Promise<void>(resolve => {
      timer = setTimeout(resolve, LANGUAGE_READ_BUDGET_MS);
    });
    await Promise.race([readSettings(guildId).then(() => undefined, () => undefined), budget]);
    clearTimeout(timer);
  }

  function run<Result>(guildId: string | null | undefined, action: () => Result): Result {
    return inResolvedLanguage(() => languageOf(guildId), action);
  }

  return {
    remember: (guildId, language) => { known.set(guildId, { language: botLanguageOf(language), current: true }); },
    expire: guildId => {
      const entry = known.get(guildId);
      if (entry) entry.current = false;
    },
    run,
    runLoaded: async (guildId, action) => {
      await load(guildId);
      return run(guildId, action);
    }
  };
}
