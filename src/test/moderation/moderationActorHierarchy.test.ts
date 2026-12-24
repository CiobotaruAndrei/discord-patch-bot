import test from "node:test";
import assert from "node:assert/strict";

import { banAbsentPort, canActOn, resolveTargetPort, unbanPort, type ModerationGuild } from "../../features/moderation/moderationInteractionAdapters.js";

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

const moderator = { actorId: "mod", actorMember: { roles: { highest: { position: 20 } } } };

function guildFailing(code: number): ModerationGuild {
  const fail = async () => { throw Object.assign(new Error(`Discord ${code}`), { code }); };
  return { ...guild, members: { me: guild.members.me, fetch: fail }, bans: { remove: fail } };
}

test("un membru care a plecat este raportat ca absent, dar o eroare Discord nu trece drept absenta", async () => {
  assert.equal(await resolveTargetPort(guildFailing(10007), moderator, "target")(), null);
  await assert.rejects(resolveTargetPort(guildFailing(500), moderator, "target")(), /Discord 500/);
});

test("/unban deosebeste un utilizator nebanat de o eroare Discord", async () => {
  const banned: ModerationGuild = { ...guild, bans: { remove: async () => undefined } };
  assert.equal(await unbanPort(banned, "target")?.("motiv"), true);
  assert.equal(await unbanPort(guildFailing(10026), "target")?.("motiv"), false);
  await assert.rejects(async () => unbanPort(guildFailing(500), "target")?.("motiv"), /Discord 500/);
});

test("/ban pentru cine a plecat trece prin lista de banuri a serverului, cu motivul complet", async () => {
  const banned: unknown[] = [];
  const reachable: ModerationGuild = {
    ...guild,
    bans: { remove: async () => undefined, create: async (userId, options) => { banned.push({ userId, options }); } }
  };
  await banAbsentPort(reachable, "target")?.("spam | moderator mod");
  assert.deepEqual(banned, [{ userId: "target", options: { reason: "spam | moderator mod" } }]);
  assert.equal(banAbsentPort(guild, "target"), null);
});

test("un timeout activ pe Discord este recunoscut si fara inregistrare in bot", async () => {
  const withTimeout = (communicationDisabledUntilTimestamp: number | null): ModerationGuild => ({
    ...guild,
    members: { me: guild.members.me, fetch: async userId => ({ id: userId, communicationDisabledUntilTimestamp }) }
  });
  assert.equal((await resolveTargetPort(withTimeout(Date.now() + 60_000), moderator, "target")())?.isTimedOut, true);
  assert.equal((await resolveTargetPort(withTimeout(Date.now() - 60_000), moderator, "target")())?.isTimedOut, false);
  assert.equal((await resolveTargetPort(withTimeout(null), moderator, "target")())?.isTimedOut, false);
});
