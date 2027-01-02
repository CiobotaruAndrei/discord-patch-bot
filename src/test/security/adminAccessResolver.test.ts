import test from "node:test";
import assert from "node:assert/strict";

import {
  commandAuditName,
  guildIdOf,
  isGuildOwner
} from "../../features/admin-access/adminAccessResolver.js";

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

test("guildIdOf spune ca id-ul lipseste cand comanda nu vine de pe un server", () => {
  assert.equal(guildIdOf({ guild: { id: "g1" } }), "g1");
  assert.equal(guildIdOf({}), undefined);
});
