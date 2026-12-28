import test from "node:test";
import assert from "node:assert/strict";

import { currentCommandPath, previousCommandPath } from "../../features/command-catalog/renamedCommands.js";
import { COMMAND_CATALOG_HELP } from "../../features/command-catalog/commandCatalog.js";
import { findCommandHelpEntry } from "../../features/command-help/commandHelpCatalog.js";
import { readCommandSnoozeUntil } from "../../features/command-snooze/commandSnoozeState.js";
import {
  buildAdminCommandAccessScopeLookupKeys,
  listScopedAdminCommandAccess,
  resolveAdminCommandAccessForScope
} from "../../features/command-security/admin-access/adminCommandAccessScope.js";
import { isAdminProtectedCommand, isOwnerOnlyAdminAccessCommand, isSensitiveAdminCommand } from "../../features/command-security/admin-access/adminAccessResolver.js";
import { parseAdminScopeId } from "../../features/command-security/admin-access/adminScopeIds.js";
import { clearCommandSnooze, setCommandSnooze } from "../../features/guild-config/guildConfigRepository.js";

const RENAMED = COMMAND_CATALOG_HELP
  .map(entry => entry.command.slice(1))
  .flatMap(current => {
    const previous = previousCommandPath(current);
    return previous ? [{ current, previous }] : [];
  });

function call(commandName: string, subcommand: string | null) {
  return { commandName, isChatInputCommand: () => true, options: { getSubcommand: () => subcommand ?? "", getSubcommandGroup: () => null } };
}

test("fiecare comanda redenumita exista in catalog si se gaseste in /help si dupa numele vechi", () => {
  assert.equal(RENAMED.length, 17);
  for (const { current, previous } of RENAMED) {
    assert.equal(currentCommandPath(previous), current);
    assert.equal(findCommandHelpEntry(`/${previous}`)?.command, `/${current}`);
  }
});

test("regula de rol salvata sub numele vechi ramane valabila doar pentru comanda ei", () => {
  const rule = { mode: "role", roleId: "r1" } as const;
  const doc = { adminCommandAccessByCommand: { timeout: rule, unmute: rule, "ad-attempts:list": rule } };
  for (const scope of ["timeout add", "mute remove", "ad attempts"]) {
    assert.equal(resolveAdminCommandAccessForScope(doc, scope)?.roleId, "r1", scope);
  }
  for (const scope of ["timeout remove", "mute add", "warn add"]) {
    assert.equal(resolveAdminCommandAccessForScope(doc, scope), null, scope);
  }
  assert.deepEqual(listScopedAdminCommandAccess(doc.adminCommandAccessByCommand).map(([scope]) => scope), ["ad:attempts", "mute:remove", "timeout:add"]);
});

test("salvarea unei reguli curata cheia veche, iar listele publice nu primesc reguli", () => {
  assert.deepEqual(buildAdminCommandAccessScopeLookupKeys("/warn ban-limit"), ["warn:ban-limit", "warn-ban-limit"]);
  assert.equal(parseAdminScopeId("/remove-warn"), null);
  assert.equal(parseAdminScopeId("/warn remove"), "warn:remove");
  assert.equal(parseAdminScopeId("/warn list"), null);
  assert.equal(parseAdminScopeId("/ad permissions"), null);
});

test("pauza salvata sub numele vechi opreste doar comanda ei, nu tot grupul", () => {
  const until = new Date(Date.now() + 60_000);
  const store = { warn: until, "ad-attempts__list": until, "crossplay__game": until };
  for (const path of ["warn add", "ad attempts", "game crossplay"]) assert.ok(readCommandSnoozeUntil(store, path), path);
  for (const path of ["warn remove", "warn list", "ad request", "game platforms", "game overview"]) assert.equal(readCommandSnoozeUntil(store, path), null, path);
  assert.equal(readCommandSnoozeUntil({ latest: until }, "latest updates")?.getTime(), until.getTime());
});

test("scrierile de pauza sterg si cheia veche", async () => {
  const calls: Array<{ filter: object; update: object }> = [];
  const model = {
    updateOne: async (filter: object, update: object) => {
      calls.push({ filter, update });
      return { modifiedCount: "commandSnoozes.warn" in filter ? 1 : 0, matchedCount: 1 };
    }
  };
  const until = new Date();
  await setCommandSnooze(model, "g1", "warn__add", until, ["warn"]);
  assert.deepEqual(calls[0].update, { $set: { "commandSnoozes.warn__add": until }, $unset: { "commandSnoozes.warn": "" } });
  assert.equal(await clearCommandSnooze(model, "g1", ["warn__add", "warn"]), true, "o pauza pusa inainte de redenumire se poate scoate");
  assert.equal(calls.length, 3);
});

test("comenzile grupate pastreaza nivelurile de acces: listele si cererea sunt publice, restul nu", () => {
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
