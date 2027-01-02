import test from "node:test";
import assert from "node:assert/strict";

import { inspectUntrustedContentFallback } from "../../features/threat-inspection/passiveArchiveInspection.js";
import { inspectMagicFallback } from "../../features/threat-inspection/contentTypeDetection.js";
import { cleanText } from "../../native/nativeCalls.js";
import { cleanTextFallback } from "../../native/typescriptFallbacks.js";
import { inspectContent } from "./inProcessInspection.js";

const CONTENT_BYTES = 250 * 1024;
const LONGEST_MS = 1_000;
const REPEATED = [
  "http://", "http://a.b ", "http://a@", "http://a.", "http://1.1.1.1 ", "http://xn--a.b/", "http://а.b", "://", ".", "@", "/", ":", "<", "<a ", "&", "&amp",
  "(", "[", "<<", "<< ", ">>", "obj ", "1 0 obj\n", "stream\n", "stream\nendstream\n", "/Filter ", "/JS ", "/#4a", "Target=\"", "TargetMode=\"", "<Relationship ",
  "DDE ", "MZ", "PK\u0003\u0004", "BT ", "re f ", "/URI (", "\\(", "<41", "\u0000", "\n", " ", "a", "a-", "1"
];
const OPENINGS = ["", "%PDF-1.4\n", "http://a"];

function slowContents(): { name: string; text: string }[] {
  return OPENINGS.flatMap(opening => REPEATED.map(piece => ({
    name: JSON.stringify(opening + piece),
    text: `${opening}${piece.repeat(Math.ceil(CONTENT_BYTES / piece.length))}`.slice(0, CONTENT_BYTES) + "\u0001"
  })));
}

async function durationOf(run: () => unknown): Promise<number> {
  const startedAt = performance.now();
  await run();
  return performance.now() - startedAt;
}

test("niciun continut repetat nu tine ocupata verificarea fisierelor sau curatarea textelor", async () => {
  const late: string[] = [];
  for (const { name, text } of slowContents()) {
    const content = Buffer.from(text);
    const runs: Record<"rust" | "typescript" | "tip" | "textRust" | "textTypescript", () => unknown> = {
      rust: () => inspectContent(content, "fisier.pdf", "application/pdf", "document"),
      typescript: () => inspectUntrustedContentFallback(content, "fisier.pdf", "application/pdf", "document"),
      tip: () => inspectMagicFallback(content, "fisier.pdf", "application/pdf"),
      textRust: () => cleanText(text),
      textTypescript: () => cleanTextFallback(text)
    };
    for (const [engine, run] of Object.entries(runs)) {
      const duration = await durationOf(run);
      if (duration > LONGEST_MS) late.push(`${engine} ${name}: ${Math.round(duration)} ms`);
    }
  }
  assert.deepEqual(late, [], "timpul trebuie sa creasca o data cu marimea fisierului, nu cu patratul ei");
});
