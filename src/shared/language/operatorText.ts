import { BOT_LANGUAGES, botLanguageOf, currentLanguage, type BotLanguage } from "./botLanguage.js";
import { createComposedTextTranslator } from "./composedTextTranslator.js";
import { ENGLISH_TEXTS } from "./english/index.js";
import logTexts from "./english/logs.json" with { type: "json" };
import scannerTexts from "./english/scanner.json" with { type: "json" };

const LONGEST_TRANSLATED_TEXT = 4_000;
const LABELLED_TEXT = { "{0}: {1}": "{0}: {1}" };
const fixedTexts = Object.fromEntries(Object.entries(ENGLISH_TEXTS).filter(([romanian]) => !/\{\d+\}/.test(romanian)));
const inEnglish = createComposedTextTranslator(
  { ...fixedTexts, ...scannerTexts, ...logTexts, ...LABELLED_TEXT },
  { acceptsEmptyValues: true, maxDepth: 4 }
);

export function operatorLanguage(): BotLanguage {
  return botLanguageOf(String(process.env.BOT_OPERATOR_LANGUAGE ?? "").trim().toLowerCase());
}

export function isOperatorLanguage(value: string): boolean {
  return BOT_LANGUAGES.some(language => language === value.trim().toLowerCase());
}

function technicalTextIn(language: BotLanguage, text: string): string {
  if (language !== "en" || text.length > LONGEST_TRANSLATED_TEXT) return text;
  return text.split("\n").map(inEnglish).join("\n");
}

export function operatorText(text: string): string {
  return technicalTextIn(operatorLanguage(), text);
}

export function technicalText(text: string): string {
  return technicalTextIn(currentLanguage(), text);
}
