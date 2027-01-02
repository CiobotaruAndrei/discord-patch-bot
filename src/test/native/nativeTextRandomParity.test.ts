import test from "node:test";
import assert from "node:assert/strict";

import { textLinkIndicators } from "../../features/threat-inspection/archiveContentIndicators.js";
import { cleanText, dealHash, extractAndRankListingCandidates, stableUpdateId } from "../../native/nativeCalls.js";
import { cleanTextFallback, dealHashFallback, extractAndRankListingCandidatesFallback, stableUpdateIdFallback } from "../../native/typescriptFallbacks.js";
import { inspectContent } from "../security/inProcessInspection.js";
import { itemAt } from "../itemAt.js";

const TEXT_PIECES = [
  "a", "B", "1", "İ", "ß", "Σ", "ς", "K", "ſ", "é", "®", "™", "😀", "\ud800", " ", "\t", "\v", "\u00a0", "\ufeff", "\u0085", "\u200b", "\u2028",
  "<", "<b>", "</b>", "<>", "< 6", ">", "&", "&amp;", "&amp", "&LT;", "&#39;", "&nbsp;", "-", "/", "|", ":", "2024-02-29", "2024/13/01", "patch", "UPDATE"
];
const LINK_PIECES = [
  "http://", "HTTPS://", "ftp://", "://", "//", "a.test", "b.test.", "c.test:80", "user@", "www.w3.org", "s.w3.org", "fara-punct", ".", "..", "@", ":",
  "/", "?", "#", ")", ">", "\"", "'", ",", "\\", " ", "\n", "\r\n", "\u00a0", "\ufeff", "\u0085", "x"
];

function pieceReader(seed: number): (pieces: readonly string[], longest: number) => string {
  let state = seed;
  const below = (limit: number): number => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return (state >> 8) % limit;
  };
  return (pieces, longest) => Array.from({ length: below(longest + 1) }, () => itemAt(pieces, below(pieces.length))).join("");
}

test("textele strans la intamplare dau acelasi rezultat in Rust si in TypeScript", () => {
  const next = pieceReader(7);
  for (let round = 0; round < 20_000; round++) {
    const [text, other, price] = [next(TEXT_PIECES, 7), next(TEXT_PIECES, 7), next(TEXT_PIECES, 3)];
    const shown = JSON.stringify([text, other, price]);
    assert.equal(cleanText(text), cleanTextFallback(text), shown);
    assert.equal(stableUpdateId(text, other), stableUpdateIdFallback(text, other), shown);
    const deal = { id: other, title: text, salePrice: price, normalPrice: "2.00", store: "GOG", savings: 50 };
    assert.equal(dealHash(deal), dealHashFallback(deal), shown);
    const anchors = [{ href: text, rawText: other }, { href: other, rawText: text }];
    assert.deepEqual(extractAndRankListingCandidates(anchors, ["patch", price], 0), extractAndRankListingCandidatesFallback(anchors, ["patch", price], 0), shown);
  }
});

test("linkurile dintr-un document facut la intamplare sunt aceleasi in Rust si in TypeScript", async () => {
  const next = pieceReader(11);
  for (let round = 0; round < 3_000; round++) {
    const text = next(LINK_PIECES, 12);
    const content = Buffer.from(text);
    const report = await inspectContent(content, "note.txt", "text/plain", "document");
    const found = report.indicators.filter(indicator => indicator.startsWith("link in textul documentului"));
    assert.deepEqual(found, textLinkIndicators(content), JSON.stringify(text));
  }
});

test("un semn & sau < obisnuit nu strica titlul unui update", () => {
  for (const clean of [cleanText, cleanTextFallback]) {
    assert.equal(clean("Q&A &amp; update"), "Q&A & update");
    assert.equal(clean("AT&T&#39;s patch"), "AT&T's patch");
    assert.equal(clean("5 < 6 patch"), "5 < 6 patch");
    assert.equal(clean("HP < 50 si damage > 10 in <b>patch</b>"), "HP < 50 si damage > 10 in patch");
  }
});
