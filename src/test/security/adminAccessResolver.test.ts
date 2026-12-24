import test from "node:test";
import assert from "node:assert/strict";

import {
  commandAuditName,
  guildIdOf,
  isGuildOwner,
  parseIdList
} from "../../features/command-security/admin-access/adminAccessResolver.js";

test("parseIdList imparte pe virgula, taie spatiile si arunca intrarile goale", () => {
  assert.deepEqual(parseIdList(" 1 , 2 ,, 3 "), ["1", "2", "3"]);
  assert.deepEqual(parseIdList(undefined), []);
  assert.deepEqual(parseIdList(""), []);
});

test("commandAuditName compune /comanda grup subcomanda si tolereaza options lipsa", () => {
  const interaction = {
    commandName: "youtube",
    options: {
      getSubcommandGroup: () => "filter",
      getSubcommand: () => "shorts"
    }
  };
  assert.equal(commandAuditName(interaction), "/youtube filter shorts");
  assert.equal(commandAuditName({ commandName: "config" }), "/config");
  assert.equal(commandAuditName({}), "/unknown");
});
test("isGuildOwner foloseste ownerId direct si cade pe fetchOwner cand lipseste", async () => {
  assert.equal(await isGuildOwner({ user: { id: "u1" }, guild: { id: "g", ownerId: "u1" } }), true);
  assert.equal(await isGuildOwner({ user: { id: "u2" }, guild: { id: "g", ownerId: "u1" } }), false);
  assert.equal(await isGuildOwner({
    user: { id: "u3" },
    guild: { id: "g", fetchOwner: async () => ({ user: { id: "u3" } }) }
  }), true);
  assert.equal(await isGuildOwner({ user: { id: "u4" } }), false);
});

test("guildIdOf intoarce text gol cand guild-ul lipseste", () => {
  assert.equal(guildIdOf({ guild: { id: "g1" } }), "g1");
  assert.equal(guildIdOf({}), "");
});
