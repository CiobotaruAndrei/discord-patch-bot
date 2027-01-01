import type { LocalizationMap } from "discord.js";
import { inLanguage, translated } from "../../shared/language/botLanguage.js";

type TranslatedNames = { [Language in keyof LocalizationMap]?: LocalizationMap[Language] | undefined };

interface LocalizableChoice {
  name: string;
  name_localizations?: TranslatedNames | null | undefined;
}

interface LocalizableNode {
  description?: string;
  description_localizations?: TranslatedNames | null | undefined;
  options?: readonly LocalizableNode[] | undefined;
  choices?: readonly LocalizableChoice[] | undefined;
}

function englishLocalizations(romanian: string): LocalizationMap | null {
  const english = inLanguage("en", () => translated(romanian));
  return english === romanian ? null : { "en-US": english, "en-GB": english };
}

export function addEnglishLocalizations<Node extends LocalizableNode>(node: Node): Node {
  const description = node.description ? englishLocalizations(node.description) : null;
  if (description) node.description_localizations = description;
  for (const choice of node.choices ?? []) {
    const name = englishLocalizations(choice.name);
    if (name) choice.name_localizations = name;
  }
  for (const option of node.options ?? []) addEnglishLocalizations(option);
  return node;
}
