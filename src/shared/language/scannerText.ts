import { currentLanguage } from "./botLanguage.js";
import { createComposedTextTranslator } from "./composedTextTranslator.js";
import scannerTexts from "./english/scanner.json" with { type: "json" };

const inEnglish = createComposedTextTranslator(scannerTexts);

export function scannerText(text: string): string {
  return currentLanguage() === "en" ? inEnglish(text) : text;
}
