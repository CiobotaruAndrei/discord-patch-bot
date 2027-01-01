import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { z } from "zod";

import { createEnv } from "../../shared/env.js";
import { eachNode, loadModule } from "../gates/sourceStructureQueries.js";
import { itemAt } from "../itemAt.js";

const envExample = fs.readFileSync(path.join(process.cwd(), ".env.example"), "utf8");
const REQUIRED = { MONGO_URI: "mongodb://localhost/test", DISCORD_TOKEN: "test-token", DISCORD_CLIENT_ID: "test-client" };

const READ_ELSEWHERE: Readonly<Record<string, string>> = {
  ALLOW_NATIVE_FALLBACK: "native/nativeAddon.ts",
  BENCH_GUARD_REQUIRE_NATIVE: "scripts/benchmarkGuard.ts",
  BOT_OPERATOR_LANGUAGE: "shared/language/operatorText.ts",
  LOG_LEVEL: "shared/logging.ts"
};

function namesReadByConfiguration(): Set<string> {
  const names = new Set<string>();
  for (const file of ["env.ts", "envTuning.ts"]) {
    const module = loadModule("shared", file);
    eachNode(module, node => {
      if (ts.isPropertyAccessExpression(node) && node.expression.getText(module.source) === "source") names.add(node.name.text);
      if (!ts.isCallExpression(node) || !["parseEnvNumber", "whenSet"].includes(node.expression.getText(module.source))) return;
      const name = node.arguments[0];
      if (name && ts.isStringLiteral(name)) names.add(name.text);
    });
  }
  return names;
}

const SET_BY_PLATFORM = new Set(["GIT_SHA"]);

function documentedNames(): Set<string> {
  return new Set([...envExample.matchAll(/^#?\s?([A-Z][A-Z0-9_]+)=/gm)].map(match => itemAt(match, 1)));
}

test("fiecare variabila citita de bot este documentata in .env.example", () => {
  const documented = documentedNames();
  const missing = [...namesReadByConfiguration()].filter(name => !documented.has(name) && !SET_BY_PLATFORM.has(name));
  assert.deepEqual(missing, []);
});

test("fiecare variabila din .env.example este citita de bot", () => {
  const read = namesReadByConfiguration();
  const documented = documentedNames();
  assert.ok(documented.size > 40, String(documented.size));
  const unread = [...documented].filter(name => !read.has(name) && !(name in READ_ELSEWHERE));
  assert.deepEqual(unread, [], "o variabila documentata si necitita e o setare care nu face nimic");
});

test("caile si setarile inspectiei ajung din mediu in configuratia botului", () => {
  const values = {
    YARA_RULES_PATH: "/reguli", NATIVE_INSPECTOR_BINARY: "/inspector", NATIVE_INSPECTOR_ISOLATION: "on",
    NATIVE_INSPECTOR_PROCESSES: "3", CONFIG_PATH: "/config.json"
  };
  const { env } = createEnv(
    { z, logger: () => undefined, parseEnvNumber: (_name, defaultValue) => defaultValue, RAW_LOG_LEVEL: "INFO" },
    { ...REQUIRED, ...values }
  );
  assert.deepEqual(Object.fromEntries(Object.entries(env).filter(([name]) => name in values)), values);
});
