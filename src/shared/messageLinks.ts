const TRAILING_PUNCTUATION = new Set(".,;:!?'\"*|]}`");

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

function linkedPart(matched: string, textBefore: string): string {
  let link = matched;
  for (const markup of WRAPPING_MARKUP) {
    if (textBefore.endsWith(markup)) link = link.split(markup, 1)[0];
  }
  const maskedLinkEnd = textBefore.endsWith("](") ? unmatchedClosingParenthesis(link) : -1;
  if (maskedLinkEnd >= 0) link = link.slice(0, maskedLinkEnd);
  while (link.length > 0) {
    const last = link[link.length - 1];
    if (!TRAILING_PUNCTUATION.has(last) && !(last === ")" && unmatchedClosingParenthesis(link) >= 0)) break;
    link = link.slice(0, -1);
  }
  return link;
}

export function extractUrls(content: string): string[] {
  const links = [...content.matchAll(/https?:\/\/[^\s<>]+|\bwww\.[^\s<>]+/gi)]
    .map(match => linkedPart(match[0], content.slice(0, match.index)))
    .map(link => /^www\./i.test(link) ? `https://${link}` : link);
  return [...new Set(links)].filter(link => URL.canParse(link));
}
