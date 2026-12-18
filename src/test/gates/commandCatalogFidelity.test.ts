import test from "node:test";
import assert from "node:assert/strict";

import { COMMAND_CATALOG_HELP } from "../../features/command-catalog/commandCatalog.js";

test("catalogul reflecta API-ul curent pentru player-count, anti-raid si comenzile ephemeral", () => {
  const byCommand = new Map(COMMAND_CATALOG_HELP.map(entry => [entry.command, entry] as const));

  assert.equal(byCommand.get("/start player-count")?.example, "/start player-count");
  assert.equal(byCommand.get("/stop player-count")?.example, "/stop player-count");
  assert.match((byCommand.get("/start anti-raid")?.notes ?? []).join(" "), /Ban Members/);
  assert.match(byCommand.get("/set mode")?.description ?? "", /\/latest update\b/);
  assert.match(byCommand.get("/template set")?.description ?? "", /500/);

  for (const command of ["/permission-request", "/ad-request", "/timeout-list", "/mute-list", "/warn-list"]) {
    assert.equal(byCommand.get(command)?.ephemeral, true, `${command} trebuie marcat ephemeral: true`);
  }
});
