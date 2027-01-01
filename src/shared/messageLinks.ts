import { firstPart } from "./firstPart.js";

const TRAILING_PUNCTUATION = new Set(".,;:!?'\"*|]}`");

const MASKED_LINK_OPENING = "](";

const WRAPPING_MARKUP = ["||", "**", "__", "~~"];

function unmatchedClosingParenthesis(value: string): number {
  let open = 0;
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === "(") open += 1;
    if (value[index] === ")") open -= 1;
    if (open < 0) return index;
  }
  return -1;
}

function withoutTrailingPunctuation(address: string): string {
  let link = address;
  while (link.length > 0) {
    const last = link.charAt(link.length - 1);
    if (!TRAILING_PUNCTUATION.has(last) && !(last === ")" && unmatchedClosingParenthesis(link) >= 0)) break;
    link = link.slice(0, -1);
  }
  return link;
}

function linkedPart(matched: string, textBefore: string): string {
  let link = matched;
  for (const markup of WRAPPING_MARKUP) {
    if (textBefore.endsWith(markup)) link = firstPart(link, markup);
  }
  const maskedLinkEnd = textBefore.endsWith(MASKED_LINK_OPENING) ? unmatchedClosingParenthesis(link) : -1;
  return withoutTrailingPunctuation(maskedLinkEnd >= 0 ? link.slice(0, maskedLinkEnd) : link);
}

function writtenLinks(content: string): string[] {
  const links: string[] = [];
  const scanner = /https?:\/\/[^\s<>]+|\bwww\.[^\s<>]+/gi;
  for (let match = scanner.exec(content); match; match = scanner.exec(content)) {
    const link = linkedPart(match[0], content.slice(0, match.index));
    const nextMaskedLink = link.indexOf(MASKED_LINK_OPENING);
    links.push(link);
    if (nextMaskedLink >= 0) links.push(withoutTrailingPunctuation(link.slice(0, nextMaskedLink).replace(/\[[^[]*$/, "")));
    scanner.lastIndex = match.index + Math.max(1, nextMaskedLink >= 0 ? nextMaskedLink : link.length);
  }
  return links;
}

export function extractUrls(content: string): string[] {
  const links = writtenLinks(content).map(link => /^www\./i.test(link) ? `https://${link}` : link);
  return [...new Set(links)].filter(link => URL.canParse(link));
}
