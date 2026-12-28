import { guildLanguageIsCurrent } from "../../shared/language/guildLanguage.js";

const LANGUAGE_READ_BUDGET_MS = 800;

export async function loadGuildLanguage(readSettings: (guildId: string) => Promise<unknown>, guildId: string): Promise<void> {
  if (guildLanguageIsCurrent(guildId)) return;
  let timer: NodeJS.Timeout | undefined;
  const budget = new Promise<void>(resolve => {
    timer = setTimeout(resolve, LANGUAGE_READ_BUDGET_MS);
  });
  await Promise.race([readSettings(guildId).then(() => undefined, () => undefined), budget]);
  clearTimeout(timer);
}
