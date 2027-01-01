import type { GameConfig } from "../../config/configTypes.js";
import { textFrom } from "../../shared/plainValues.js";

interface FuzzyMatchKeys {
  gameKey: string | null;
  suggestionKey: string | null;
}

function normalizeCommandText(value: unknown): string {
  return textFrom(value).toLowerCase().replace(/[-_]/g, " ").trim();
}

function editDistance(a: string, b: string): number {
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let row = Array.from({ length: b.length }, (_, index) => index + 1);
  let distance = b.length;
  for (const [i, letter] of Array.from({ length: a.length }, (_, index) => a.charCodeAt(index)).entries()) {
    let diagonal = i;
    distance = i + 1;
    row = row.map((above, j) => {
      const substitution = diagonal + (letter === b.charCodeAt(j) ? 0 : 1);
      distance = Math.min(distance + 1, above + 1, substitution);
      diagonal = above;
      return distance;
    });
  }
  return distance;
}

export function findGameKeys(text: unknown, games: readonly GameConfig[], maxInput: number): FuzzyMatchKeys {
  let search = normalizeCommandText(text);

  const searchChars = Array.from(search);
  if (searchChars.length > maxInput) {
    search = searchChars.slice(0, maxInput).join("");
  }
  const searchLen = Array.from(search).length;

  if (searchLen < 2) {
    const exact = games.find(game => String(game.key).toLowerCase() === search);
    return { gameKey: exact?.key || null, suggestionKey: null };
  }

  const candidates: Array<{ game: GameConfig; dist: number; isStartsWith: boolean; isIncludes: boolean }> = [];
  for (const game of games) {
    const identifiers = [
      normalizeCommandText(game.key),
      normalizeCommandText(game.name),
      ...(Array.isArray(game.aliases) ? game.aliases.map(alias => normalizeCommandText(alias)) : [])
    ];
    if (identifiers.includes(search)) return { gameKey: game.key, suggestionKey: null };

    let bestDistForGame = Infinity;
    let isStartsWith = false;
    let isIncludes = false;
    for (const value of identifiers) {
      if (value.startsWith(search)) isStartsWith = true;
      if (value.includes(search)) isIncludes = true;
      bestDistForGame = Math.min(bestDistForGame, editDistance(search, value));
    }
    candidates.push({ game, dist: bestDistForGame, isStartsWith, isIncludes });
  }

  candidates.sort((a, b) => {
    if (a.isStartsWith !== b.isStartsWith) return a.isStartsWith ? -1 : 1;
    if (a.dist !== b.dist) return a.dist - b.dist;
    if (a.isIncludes !== b.isIncludes) return a.isIncludes ? -1 : 1;
    return 0;
  });

  const best = candidates[0];
  if (!best) return { gameKey: null, suggestionKey: null };

  const dynamicThreshold = Math.max(1, Math.floor(searchLen * 0.3));
  if (best.dist <= 1) return { gameKey: best.game.key, suggestionKey: null };
  if (best.dist <= dynamicThreshold || best.isStartsWith || best.isIncludes) {
    return { gameKey: null, suggestionKey: best.game.key };
  }
  return { gameKey: null, suggestionKey: null };
}
