import { AsyncLocalStorage } from "node:async_hooks";
import { ENGLISH_TEXTS } from "./english/index.js";

export const BOT_LANGUAGES = ["ro", "en"] as const;
export type BotLanguage = (typeof BOT_LANGUAGES)[number];
export const DEFAULT_BOT_LANGUAGE: BotLanguage = "ro";

const activeLanguage = new AsyncLocalStorage<BotLanguage>();
const templateKeys = new WeakMap<TemplateStringsArray, string>();

export function botLanguageOf(value: unknown): BotLanguage {
  return BOT_LANGUAGES.find(language => language === value) ?? DEFAULT_BOT_LANGUAGE;
}

export function currentLanguage(): BotLanguage {
  return activeLanguage.getStore() ?? DEFAULT_BOT_LANGUAGE;
}

export function inLanguage<Result>(language: unknown, run: () => Result): Result {
  return activeLanguage.run(botLanguageOf(language), run);
}

export function keepLanguage<Args extends unknown[], Result>(run: (...args: Args) => Result): (...args: Args) => Result {
  const language = currentLanguage();
  return (...args) => activeLanguage.run(language, () => run(...args));
}

function templateKey(strings: TemplateStringsArray): string {
  const known = templateKeys.get(strings);
  if (known !== undefined) return known;
  const key = strings.reduce((text, part, index) => `${text}{${index - 1}}${part}`);
  templateKeys.set(strings, key);
  return key;
}

function english(key: string): string | undefined {
  return Object.hasOwn(ENGLISH_TEXTS, key) ? ENGLISH_TEXTS[key] : undefined;
}

export function tr(strings: TemplateStringsArray, ...values: readonly unknown[]): string {
  const translated = currentLanguage() === "en" ? english(templateKey(strings)) : undefined;
  if (translated !== undefined) return translated.replace(/\{(\d+)\}/g, (_match, index: string) => String(values[Number(index)]));
  return strings.reduce((text, part, index) => `${text}${String(values[index - 1])}${part}`);
}

export function msg(text: string): string {
  return text;
}

export function translated(text: string): string {
  return currentLanguage() === "en" ? english(text) ?? text : text;
}
