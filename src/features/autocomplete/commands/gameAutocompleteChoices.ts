import { scoreTitleSuggestion } from "../../../shared/gameTitleMatching.js";
import { MAX_AUTOCOMPLETE_CHOICES, MAX_CHOICE_NAME_LEN, MAX_CHOICE_VALUE_LEN } from "./autocompleteChoiceBuilders.js";
import type { AutocompleteChoice, AutocompleteGame } from "./autocompleteChoiceBuilders.js";

function gameScore(game: AutocompleteGame, input: string): number {
  return Math.max(...[game.name, game.key, ...(game.aliases ?? [])].map(identifier => scoreTitleSuggestion(input, String(identifier))));
}

export function buildGameChoices(games: readonly AutocompleteGame[], input: string, useNameAsValue: boolean): AutocompleteChoice[] {
  const typed = input.trim();
  return games
    .map(game => ({ game, score: typed ? gameScore(game, typed) : 1 }))
    .filter(candidate => candidate.score > 0)
    .sort((left, right) => right.score - left.score
      || (left.game.name < right.game.name ? -1 : left.game.name > right.game.name ? 1 : 0))
    .slice(0, MAX_AUTOCOMPLETE_CHOICES)
    .map(({ game }) => ({
      name: `${game.name} (${game.key})`.slice(0, MAX_CHOICE_NAME_LEN),
      value: (useNameAsValue ? game.name : game.key).slice(0, MAX_CHOICE_VALUE_LEN)
    }));
}
