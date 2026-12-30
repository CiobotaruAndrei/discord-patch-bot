"use strict";

type TitleMatchRank = 1 | 2 | 3;

export interface TitleMatch {
  rank: TitleMatchRank;
  extraTokens: number;
}

const FUZZY_TOKEN_COVERAGE = 0.75;
const PREFIX_MIN_LENGTH = 3;

const EDITION_WORDS = "standard|digital|deluxe|premium|ultimate|definitive|complete|gold|enhanced|anniversary|collectors|game of the year|goty|special|legendary|limited|launch|royal";
const EDITION_SUFFIX = new RegExp(`(?:(?: (?:${EDITION_WORDS}))* edition| game of the year| goty)$`);

const EDITION_NAME = /(?: (?:standard|digital|deluxe|premium|ultimate|definitive|complete|gold))+$/;

const DOTTED_ACRONYM = /(?<![\p{L}\p{N}])(?:\p{L}\.){3,}/gu;

export function normalizeGameTitle(value: string): string {
  return value
    .replace(/[®©™'’]/g, "")
    .replace(DOTTED_ACRONYM, letters => letters.replaceAll(".", ""))
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function isSameGameOrEdition(game: string, title: string): boolean {
  const wanted = normalizeGameTitle(game);
  const offered = normalizeGameTitle(title);
  return wanted !== "" && [offered, offered.replace(EDITION_SUFFIX, ""), offered.replace(EDITION_NAME, "")].includes(wanted);
}

function coversQuery(queryTokens: readonly string[], titleTokens: readonly string[]): boolean {
  const titleSet = new Set(titleTokens);
  return queryTokens.every((token, index) =>
    titleSet.has(token)
    || (index > 0 && index === queryTokens.length - 1 && token.length >= PREFIX_MIN_LENGTH && titleTokens.some(candidate => candidate.startsWith(token))));
}

export const ROMAN_SEQUELS: ReadonlyMap<string, string> = new Map([
  ["ii", "2"], ["iii", "3"], ["iv", "4"], ["v", "5"], ["vi", "6"], ["vii", "7"], ["viii", "8"], ["ix", "9"], ["x", "10"],
  ["xi", "11"], ["xii", "12"], ["xiii", "13"], ["xiv", "14"], ["xv", "15"], ["xvi", "16"]
]);

function isTitleWord(token: string): boolean {
  return token.length >= 2 && !ROMAN_SEQUELS.has(token);
}

function fuzzyCoverage(queryTokens: readonly string[], titleTokens: readonly string[]): number {
  const significant = queryTokens.filter(isTitleWord);
  const titleSet = new Set(titleTokens.filter(isTitleWord));
  if (!significant.length || !titleSet.size) return 0;
  return significant.filter(token => titleSet.has(token)).length / significant.length;
}

function sequelNumbers(tokens: readonly string[]): Set<string> {
  return new Set(tokens.map(token => ROMAN_SEQUELS.get(token) ?? token).filter(token => /^\d+$/.test(token)));
}

function sameSequel(queryTokens: readonly string[], titleTokens: readonly string[]): boolean {
  const wanted = sequelNumbers(queryTokens);
  const offered = sequelNumbers(titleTokens);
  return wanted.size === offered.size && [...wanted].every(number => offered.has(number));
}

function namesAnotherGame(queryTokens: readonly string[], titleTokens: readonly string[]): boolean {
  const missing = queryTokens.filter(token => isTitleWord(token) && !titleTokens.includes(token));
  const extra = titleTokens.filter(token => isTitleWord(token) && !queryTokens.includes(token));
  return extra.length > 0 && missing.some(token => !extra.some(other => other.slice(0, PREFIX_MIN_LENGTH) === token.slice(0, PREFIX_MIN_LENGTH)));
}

export function matchGameTitle(query: string, title: string): TitleMatch | null {
  const normalizedQuery = normalizeGameTitle(query);
  const normalizedTitle = normalizeGameTitle(title);
  if (!normalizedQuery || !normalizedTitle) return null;
  if (normalizedQuery === normalizedTitle) return { rank: 3, extraTokens: 0 };
  const queryTokens = normalizedQuery.split(" ");
  const titleTokens = normalizedTitle.split(" ");
  const extraTokens = Math.max(0, titleTokens.length - new Set(queryTokens).size);
  if (coversQuery(queryTokens, titleTokens)) return { rank: 2, extraTokens };
  const baseTokens = normalizedQuery.replace(EDITION_SUFFIX, "").split(" ");
  const sameGame = sameSequel(baseTokens, titleTokens) && !namesAnotherGame(baseTokens, titleTokens);
  if (sameGame && fuzzyCoverage(baseTokens, titleTokens) >= FUZZY_TOKEN_COVERAGE) return { rank: 1, extraTokens };
  return null;
}

export function compareTitleMatches(left: TitleMatch, right: TitleMatch): number {
  return right.rank - left.rank || left.extraTokens - right.extraTokens;
}

export function closestTitleMatches<T>(items: readonly T[], query: string, titleOf: (item: T) => string): T[] {
  let best: TitleMatch | null = null;
  let closest: T[] = [];
  for (const item of items) {
    const match = matchGameTitle(query, titleOf(item));
    if (!match) continue;
    const order = best ? compareTitleMatches(match, best) : -1;
    if (order < 0) {
      best = match;
      closest = [item];
    } else if (order === 0) {
      closest.push(item);
    }
  }
  return closest;
}

const SUGGESTION_EXACT = 5;
const SUGGESTION_PREFIX = 4;
const SUGGESTION_WORDS = 3;
const SUGGESTION_CONTAINS = 2;
const SUGGESTION_FUZZY = 1;

function compact(normalized: string): string {
  return normalized.replaceAll(" ", "");
}

export function scoreTitleSuggestion(typed: string, title: string): number {
  const input = normalizeGameTitle(typed);
  const candidate = normalizeGameTitle(title);
  if (!input || !candidate) return 0;
  const compactInput = compact(input);
  const compactTitle = compact(candidate);
  if (compactInput === compactTitle) return SUGGESTION_EXACT;
  if (compactTitle.startsWith(compactInput)) return SUGGESTION_PREFIX;
  const titleTokens = candidate.split(" ");
  if (input.split(" ").every(token => titleTokens.some(word => word.startsWith(token)))) return SUGGESTION_WORDS;
  if (compactTitle.includes(compactInput)) return SUGGESTION_CONTAINS;
  return matchGameTitle(typed, title) ? SUGGESTION_FUZZY : 0;
}
