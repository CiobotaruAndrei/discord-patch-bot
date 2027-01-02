import { AsyncLocalStorage } from "node:async_hooks";
import { ENGLISH_TEXTS } from "./english/index.js";
import { textFrom } from "../plainValues.js";

export const BOT_LANGUAGES = ["ro", "en"] as const;
export type BotLanguage = (typeof BOT_LANGUAGES)[number];
export const DEFAULT_BOT_LANGUAGE: BotLanguage = "ro";

const activeLanguage = new AsyncLocalStorage<() => BotLanguage>();
const templateKeys = new WeakMap<TemplateStringsArray, string>();

export function botLanguageOf(value: unknown): BotLanguage {
  return BOT_LANGUAGES.find(language => language === value) ?? DEFAULT_BOT_LANGUAGE;
}

export function currentLanguage(): BotLanguage {
  return activeLanguage.getStore()?.() ?? DEFAULT_BOT_LANGUAGE;
}

export function inLanguage<Result>(language: unknown, run: () => Result): Result {
  const chosen = botLanguageOf(language);
  return activeLanguage.run(() => chosen, run);
}

export function inResolvedLanguage<Result>(resolve: () => BotLanguage, run: () => Result): Result {
  return activeLanguage.run(resolve, run);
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
  if (translated !== undefined) return translated.replace(/\{(\d+)\}/g, (_match, index: string) => textFrom(values[Number(index)]));
  return strings.reduce((text, part, index) => `${text}${textFrom(values[index - 1])}${part}`);
}

export interface DeferredText {
  readonly romanian: string;
  toString: () => string;
}

export function translated(text: string | DeferredText): string {
  const romanian = typeof text === "string" ? text : text.romanian;
  return currentLanguage() === "en" ? english(romanian) ?? romanian : romanian;
}

export type TextPerLanguage = string | (() => string);

export function shownText(text: TextPerLanguage): string {
  return typeof text === "string" ? translated(text) : text();
}

export function msg(romanian: string): DeferredText {
  const text: DeferredText = { romanian, toString: () => translated(text) };
  return text;
}
