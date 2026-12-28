import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";

import attachLogging from "../../shared/logging.js";

const LOGGING_URL = new URL("../../shared/logging.js", import.meta.url).href;

function printedBy(format: "text" | "json", metaExpression: string): string {
  const script = `
    import { AsyncLocalStorage } from "node:async_hooks";
    const { default: attachLogging } = await import(${JSON.stringify(LOGGING_URL)});
    const { logger } = attachLogging.buildFrom({ AsyncLocalStorage });
    logger("INFO", "PROBA", "mesaj", ${metaExpression});
  `;
  return execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: { ...process.env, LOG_FORMAT: format, LOG_LEVEL: "INFO", LOG_SAMPLE_RATE: "1" }
  });
}

test("logger: eroarea primita direct sau in detalii isi pastreaza cauza in ambele formate", () => {
  for (const format of ["text", "json"] as const) {
    assert.match(printedBy(format, `new Error("cauza directa")`), /cauza directa/, format);
    assert.match(printedBy(format, `{ guildId: "g1", error: new TypeError("cauza interioara") }`), /g1.*cauza interioara/s, format);
  }
});

test("logger: configuratia cererii HTTP nu ajunge in log prin toJSON", () => {
  const axiosLike = `Object.assign(new Error("cerere esuata"), { toJSON: () => ({ config: { headers: "antet-privat" } }) })`;
  for (const format of ["text", "json"] as const) {
    const line = printedBy(format, `{ error: ${axiosLike} }`);
    assert.match(line, /cerere esuata/, format);
    assert.doesNotMatch(line, /antet-privat/, format);
  }
});

test("logger: detaliile care se refera la ele insele nu opresc apelantul", () => {
  const { logger } = attachLogging.buildFrom({ AsyncLocalStorage });
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  assert.doesNotThrow(() => logger("DEBUG", "PROBA", "mesaj", circular));
  assert.match(printedBy("text", `(() => { const own = {}; own.self = own; return own; })()`), /mesaj/);
});
