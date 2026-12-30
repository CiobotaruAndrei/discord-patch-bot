"use strict";

import { ROMAN_SEQUELS, isSameGameOrEdition, matchGameTitle, normalizeGameTitle } from "../../shared/gameTitleMatching.js";
import type { ChooseBestSteamMatchOptions } from "../sourceApis.js";
import type { SteamSearchItem } from "../sourceTypes.js";

const GAME_TYPES = new Set(["", "game", "app"]);
const EXTRA_WORDS = [
  "dlc", "soundtrack", "demo", "expansion", "season pass", "ost", "artbook", "playtest", "redkit", "script extender",
  "upgrade", "starter pack", "deluxe pack", "content pack", "skin pack", "friends pass", "access pass", "battle pass",
  "bonus content", "dedicated server"
];
const EXTRA_WORD_TOKENS = new Set(["dlc", "soundtrack", "demo", "expansion", "ost", "artbook", "playtest"]);
const PREFIX_MIN_LENGTH = 3;
const SEQUEL_REACH = 3;
const FIRST_RELEASE_YEAR = 1970;
const NON_LATIN_LETTER = /[^\p{Script=Latin}\p{N}]/u;

function numbersInDigits(normalized: string): string[] {
  return normalized.split(" ").map((token, index) => (index > 0 ? ROMAN_SEQUELS.get(token) : undefined) ?? token);
}

function isSequelNumber(token: string): boolean {
  return /^\d+$/.test(token) && Number(token) < FIRST_RELEASE_YEAR;
}

function namesExtra(normalized: string): boolean {
  const padded = ` ${normalized} `;
  return EXTRA_WORDS.some(words => padded.includes(` ${words} `));
}

function sequelIsTheOneAsked(query: readonly string[], title: readonly string[]): boolean {
  return query.every((token, index) => {
    if (!isSequelNumber(token)) return true;
    const previous = index > 0 ? query[index - 1] : undefined;
    const from = previous === undefined ? -1 : title.findIndex(word => word.startsWith(previous));
    return from < 0 ? title.includes(token) : title.slice(from + 1, from + 1 + SEQUEL_REACH).includes(token);
  });
}

function isWrittenAcrossWords(joined: string, title: readonly string[]): boolean {
  return title.some((_, start) => {
    let written = "";
    for (let index = start; index < title.length && written.length < joined.length; index += 1) written += title[index];
    return written === joined;
  });
}

function closeness(query: readonly string[], title: readonly string[]): number | null {
  const words = query.filter(token => !isSequelNumber(token));
  if (words.every(token => title.includes(token))) return 1;
  const initials = title.map(word => word[0]).join("");
  const begins = (token: string, position: number): boolean =>
    title.some(word => word.startsWith(token) && (token.length >= PREFIX_MIN_LENGTH || position > 0));
  const abbreviates = (token: string, position: number): boolean =>
    token.length > 1 && (position > 0 ? initials.includes(token) : initials.startsWith(token));
  if (words.every((token, position) => begins(token, position) || abbreviates(token, position) || isWrittenAcrossWords(token, title))) return 2;
  return words.some(token => NON_LATIN_LETTER.test(token)) ? 3 : null;
}

function titleCloseness(wanted: string, asked: readonly string[], name: string): number | null {
  const title = numbersInDigits(name);
  if (title.join(" ") === numbersInDigits(wanted).join(" ") || name.replaceAll(" ", "") === wanted.replaceAll(" ", "")) return -1;
  if (isWrittenAcrossWords(asked.join(""), title)) return isSameGameOrEdition(wanted, name) ? 0 : 1;
  if (!sequelIsTheOneAsked(asked, title)) return null;
  if (isSameGameOrEdition(wanted, name)) return 0;
  return closeness(asked, title) ?? (matchGameTitle(wanted, name) ? 2 : null);
}

export function chooseBestSteamMatch(
  items: SteamSearchItem[] | null | undefined,
  query: string,
  options: ChooseBestSteamMatchOptions = {}
): SteamSearchItem | null {
  const wanted = normalizeGameTitle(query);
  if (!Array.isArray(items) || !wanted) return null;
  const wantsExtra = namesExtra(wanted);
  const asked = numbersInDigits(wanted).filter(token => !EXTRA_WORD_TOKENS.has(token));
  let best: SteamSearchItem | null = null;
  let bestCloseness = Infinity;
  for (const item of items) {
    const name = normalizeGameTitle(item.name ?? "");
    const extra = namesExtra(name) || !GAME_TYPES.has(String(item.type ?? "").toLowerCase());
    if (!name || (extra && !wantsExtra && options.forceGameOnly)) continue;
    const base = titleCloseness(wanted, asked, name);
    if (base === null) continue;
    const score = base + (extra === wantsExtra ? 0 : 0.5);
    if (score < bestCloseness) {
      best = item;
      bestCloseness = score;
    }
  }
  return best;
}
