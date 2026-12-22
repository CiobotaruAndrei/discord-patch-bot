"use strict";

export type TitleMatchRank = 1 | 2 | 3;

export interface TitleMatch {
  rank: TitleMatchRank;
  extraTokens: number;
}

const FUZZY_TOKEN_COVERAGE = 0.75;
const PREFIX_MIN_LENGTH = 3;

export function normalizeDealTitle(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function coversQuery(queryTokens: readonly string[], titleTokens: readonly string[]): boolean {
  const titleSet = new Set(titleTokens);
  return queryTokens.every((token, index) =>
    titleSet.has(token)
    || (index > 0 && index === queryTokens.length - 1 && token.length >= PREFIX_MIN_LENGTH && titleTokens.some(candidate => candidate.startsWith(token))));
}

function fuzzyCoverage(queryTokens: readonly string[], titleTokens: readonly string[]): number {
  const significant = queryTokens.filter(token => token.length >= 2);
  const titleSet = new Set(titleTokens.filter(token => token.length >= 2));
  if (!significant.length || !titleSet.size) return 0;
  return significant.filter(token => titleSet.has(token)).length / significant.length;
}

export function matchDealTitle(query: string, title: string): TitleMatch | null {
  const normalizedQuery = normalizeDealTitle(query);
  const normalizedTitle = normalizeDealTitle(title);
  if (!normalizedQuery || !normalizedTitle) return null;
  if (normalizedQuery === normalizedTitle) return { rank: 3, extraTokens: 0 };
  const queryTokens = normalizedQuery.split(" ");
  const titleTokens = normalizedTitle.split(" ");
  const extraTokens = Math.max(0, titleTokens.length - new Set(queryTokens).size);
  if (coversQuery(queryTokens, titleTokens)) return { rank: 2, extraTokens };
  if (fuzzyCoverage(queryTokens, titleTokens) >= FUZZY_TOKEN_COVERAGE) return { rank: 1, extraTokens };
  return null;
}

export function compareTitleMatches(left: TitleMatch, right: TitleMatch): number {
  return right.rank - left.rank || left.extraTokens - right.extraTokens;
}

export function closestTitleMatches<T>(items: readonly T[], query: string, titleOf: (item: T) => string): T[] {
  let best: TitleMatch | null = null;
  let closest: T[] = [];
  for (const item of items) {
    const match = matchDealTitle(query, titleOf(item));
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
