import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { calls, exportedFunctionNames, loadModule, loadModulesUnder } from "./sourceStructureQueries.js";
import { itemAt } from "../itemAt.js";

const EVENT_MODULES_DIR = path.join(process.cwd(), "app", "lifecycle", "gatewayEvents");
const PORT_FILE = "gatewayEventModule.ts";
const gatewayRoot = loadModule("app", "runtime", "gatewayFeatureRuntimes.ts");
const protections = loadModulesUnder(["app", "runtime", "protections"]);

function eventModuleNames(): string[] {
  return fs.readdirSync(EVENT_MODULES_DIR).filter(file => file !== PORT_FILE).map(file => path.basename(file, ".ts"));
}

test("fiecare modul de evenimente este pornit de gateway", () => {
  const names = eventModuleNames();
  assert.ok(names.length >= 8, `nu am gasit modulele de evenimente (${names.length})`);
  const started = new Set([gatewayRoot, ...protections].flatMap(calls).map(call => call.callee));
  assert.deepEqual(
    names.filter(name => !started.has(name)),
    [],
    "un modul care exista dar nu e pornit are cod si teste, dar protectia lui nu ruleaza niciodata in productie"
  );
});

test("fiecare fisier de pornire a unei protectii este apelat de gateway", () => {
  const started = new Set([gatewayRoot, ...protections].flatMap(calls).map(call => call.callee));
  const factories = protections.flatMap(exportedFunctionNames);
  assert.ok(factories.length >= 9, `nu am gasit pornirile protectiilor (${factories.length})`);
  assert.deepEqual(factories.filter(name => !started.has(name)), [], "o pornire neapelata lasa protectia oprita in productie");
});

test("modulele pornite de gateway ajung la registerDiscordEvents", () => {
  const registration = calls(loadModule("app", "appRuntime.ts")).find(call => call.callee === "registerDiscordEvents");
  assert.match(registration?.args[0] ?? "", /eventModules:\s*gateway\.eventModules/);
});

test("doar modulele asculta evenimentele de protectie, nu si fisierul care porneste clientul", () => {
  const listened = calls(loadModule("app", "lifecycle", "events.ts")).filter(call => call.callee === "client.on").map(call => itemAt(call.args, 0).replaceAll("\"", ""));
  assert.deepEqual(listened, ["interactionCreate", "guildCreate", "guildAuditLogEntryCreate", "error", "warn", "shardError"]);
});
