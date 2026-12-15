import test from "node:test";
import assert from "node:assert/strict";

import { canActOn, type ModerationGuild } from "../../features/moderation/moderationInteractionAdapters.js";

const guild: ModerationGuild = {
  id: "guild-1",
  ownerId: "owner",
  members: { me: { id: "bot", roles: { highest: { position: 50 } } }, fetch: async userId => ({ id: userId }) }
};

const target = { id: "target", roles: { highest: { position: 10 } } };

test("canActOn: actorul cu rol mai mare decat tinta poate actiona", () => {
  assert.equal(canActOn(guild, { actorId: "mod", actorMember: { roles: { highest: { position: 20 } } } }, target), true);
});

test("canActOn: actorul cu rol egal sau mai mic decat tinta este refuzat", () => {
  assert.equal(canActOn(guild, { actorId: "mod", actorMember: { roles: { highest: { position: 10 } } } }, target), false);
});

test("canActOn: membrul brut din API, cu roluri ca lista de id-uri, nu ocoleste ierarhia", () => {
  assert.equal(canActOn(guild, { actorId: "mod", actorMember: { roles: ["role-a", "role-b"] } }, target), false);
});

test("canActOn: botul cu rol sub tinta nu actioneaza, iar membrul lipsa din cache (null) nu blocheaza verificarea", () => {
  const lowBot: ModerationGuild = { ...guild, members: { me: { id: "bot", roles: { highest: { position: 5 } } }, fetch: guild.members.fetch } };
  assert.equal(canActOn(lowBot, { actorId: "mod", actorMember: { roles: { highest: { position: 20 } } } }, target), false);
  const uncachedBot: ModerationGuild = { ...guild, members: { me: null, fetch: guild.members.fetch } };
  assert.equal(canActOn(uncachedBot, { actorId: "mod", actorMember: { roles: { highest: { position: 20 } } } }, target), true);
});
