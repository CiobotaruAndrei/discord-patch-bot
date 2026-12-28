import test from "node:test";
import assert from "node:assert/strict";

import { readCommandSnoozeUntil } from "../../features/command-snooze/commandSnoozeState.js";
import { buildAdminCommandAccessScope, resolveAdminCommandAccessForScope } from "../../features/command-security/admin-access/adminCommandAccessScope.js";
import { isAdminProtectedCommand, isOwnerOnlyAdminAccessCommand, isSensitiveAdminCommand } from "../../features/command-security/admin-access/adminAccessResolver.js";
import { parseAdminScopeId } from "../../features/command-security/admin-access/adminScopeIds.js";

function call(commandName: string, subcommand: string | null) {
  return { commandName, isChatInputCommand: () => true, options: { getSubcommand: () => subcommand ?? "", getSubcommandGroup: () => null } };
}

test("comenzile grupate au niveluri de acces pe subcomanda: listele si cererea sunt publice, restul nu", () => {
  for (const command of ["timeout", "mute", "warn"]) {
    assert.equal(isAdminProtectedCommand(call(command, "list")), false, `/${command} list`);
    for (const subcommand of ["add", "remove"]) assert.equal(isAdminProtectedCommand(call(command, subcommand)), true, `/${command} ${subcommand}`);
  }
  assert.equal(isAdminProtectedCommand(call("warn", "ban-limit")), true);
  assert.equal(isAdminProtectedCommand(call("warn", null)), true, "o subcomanda necitita nu deschide accesul");
  assert.equal(isAdminProtectedCommand(call("ad", "request")), false);
  assert.equal(isAdminProtectedCommand(call("ad", "attempts")), true);
  assert.equal(isSensitiveAdminCommand(call("ad", "attempts")), true);
  assert.equal(isOwnerOnlyAdminAccessCommand(call("ad", "attempts")), false);
  assert.equal(isOwnerOnlyAdminAccessCommand(call("ad", "permissions")), true);
});

test("regula de rol si pauza se aplica doar subcomenzii alese, nu intregului grup", () => {
  const doc = { adminCommandAccessByCommand: { "warn:add": { mode: "role", roleId: "r1" } as const } };
  assert.equal(parseAdminScopeId("/warn add"), "warn:add");
  assert.equal(parseAdminScopeId("/warn list"), null);
  assert.equal(parseAdminScopeId("/ad permissions"), null);
  assert.equal(resolveAdminCommandAccessForScope(doc, "warn add")?.roleId, "r1");
  assert.equal(resolveAdminCommandAccessForScope(doc, "warn remove"), null);
  const store = { warn__add: new Date(Date.now() + 60_000) };
  assert.ok(readCommandSnoozeUntil(store, "warn add"));
  assert.equal(readCommandSnoozeUntil(store, "warn list"), null);
});

class ReceiverDependentOptions {
  readonly #subcommand: string;
  readonly #group: string | null;

  constructor(subcommand: string, group: string | null) {
    this.#subcommand = subcommand;
    this.#group = group;
  }

  getSubcommand(): string {
    return this.#subcommand;
  }

  getSubcommandGroup(): string | null {
    return this.#group;
  }
}

test("regula de rol se cauta dupa subcomanda chiar daca optiunile depind de this, ca in discord.js", () => {
  const scopeOf = (commandName: string, subcommand: string, group: string | null = null) =>
    buildAdminCommandAccessScope({ commandName, options: new ReceiverDependentOptions(subcommand, group) });
  assert.equal(scopeOf("warn", "remove"), "warn:remove");
  assert.equal(scopeOf("warn", "ban-limit"), "warn:ban-limit");
  assert.equal(scopeOf("stop", "updates"), "start-stop:updates");
  assert.equal(scopeOf("set", "games", "add"), "set:add:games");
});
