import { inlineCode } from "../../../shared/discordText.js";
import { tr } from "../../../shared/language/botLanguage.js";

export function evictedSuggestionsNote(names: readonly string[], limit: number): string {
  if (names.length === 0) return "";
  const listed = names.map(name => inlineCode(name, 100)).join(", ");
  return names.length === 1
    ? tr` Lista pastreaza cel mult ${limit} propuneri, asa ca cea mai veche a fost scoasa: ${listed}.`
    : tr` Lista pastreaza cel mult ${limit} propuneri, asa ca cele mai vechi au fost scoase: ${listed}.`;
}
