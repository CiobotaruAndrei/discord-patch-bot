import { requiredText } from "../requiredValues.js";
import test from "node:test";
import assert from "node:assert/strict";
import { OverwriteType, PermissionFlagsBits } from "discord.js";

import { adaptRaidGuild } from "../../app/runtime/antiRaidGuildAdapter.js";
import { createRaidIncidentRepository } from "../../features/anti-raid/antiRaidIncidentRepository.js";
import { withRaidLockdown } from "../../features/protected-resources/raidLockdownView.js";
import { renderChannelLockOutcome } from "../../features/protection-settings/commands/securityCommandMessages.js";
import { hasActiveThreads, rolesWithExplicitWriting } from "../../features/channel-lock/channelOpenAccess.js";
import { raidIncidentStore } from "./raidIncidentStore.js";
import { shownReplyText } from "../shownReplyText.js";

type Flag = "SendMessages" | "SendMessagesInThreads";
type Fields = Partial<Record<Flag, boolean | null>>;

function overwrite(id: string, initial: Fields, type: OverwriteType = OverwriteType.Role) {
  const state: Fields = { ...initial };
  return {
    id, type, state,
    allow: { has: (flag: Flag) => state[flag] === true },
    deny: { has: (flag: Flag) => state[flag] === false }
  };
}

function role(id: string, elevated: readonly string[] = [], tags: Record<string, string> = {}) {
  return { id, name: id, tags, permissions: { has: (flag: string) => elevated.includes(flag) } };
}

function server(options: { refuse?: (id: string, fields: Fields) => boolean; locked?: string[]; everyone?: Fields; delayedCache?: boolean } = {}) {
  const entries = [
    overwrite("g1", options.everyone ?? {}),
    overwrite("membri", { SendMessages: true, SendMessagesInThreads: true }),
    overwrite("staff", { SendMessages: true }),
    overwrite("bot-rol", { SendMessages: true }),
    overwrite("u1", { SendMessages: true }, OverwriteType.Member)
  ];
  const overwrites = new Map(entries.map(entry => [entry.id, entry]));
  const remote = new Map(entries.map(entry => [entry.id, { ...entry.state }]));
  const refreshCache = () => { for (const [id, state] of remote) Object.assign(overwrites.get(id)?.state ?? {}, state); };
  const roles = new Map([role("membri"), role("staff", ["ModerateMembers"]), role("bot-rol", [], { botId: "bot-1" })].map(entry => [entry.id, entry]));
  const warnings: string[] = [];
  const channel = {
    id: "c1",
    permissionOverwrites: {
      cache: overwrites,
      edit: async (id: string, fields: Fields) => {
        if (options.refuse?.(id, fields)) throw new Error("Missing Permissions");
        remote.set(id, { ...overwrites.get(id)?.state, ...fields });
        if (!options.delayedCache) refreshCache();
      }
    }
  };
  const guild = { id: "g1", roles: { everyone: { id: "g1" }, cache: roles }, channels: { cache: new Map([["c1", channel]]) } };
  const port = adaptRaidGuild(guild, "g1", async () => ({ lockedChannelIds: options.locked ?? [] }), (_level, _scope, message) => { warnings.push(message); });
  return { port, roles, warnings, refreshCache, set: (id: string, fields: Fields) => { remote.set(id, { ...remote.get(id), ...fields }); refreshCache(); }, state: (id: string) => ({ ...remote.get(id) }) };
}

test("lockdown-ul inchide si rolurile de membri cu drept explicit si thread-urile, apoi reface exact starea", async () => {
  const setup = server({ everyone: { SendMessagesInThreads: true } });
  const locked = await setup.port.lockChannel("c1");

  assert.deepEqual(setup.state("g1"), { SendMessages: false, SendMessagesInThreads: false });
  assert.deepEqual(setup.state("membri"), { SendMessages: null, SendMessagesInThreads: null });
  assert.deepEqual(setup.state("staff"), { SendMessages: true }, "rolurile de moderare raman deschise");
  assert.deepEqual(setup.state("bot-rol"), { SendMessages: true });
  assert.deepEqual(setup.state("u1"), { SendMessages: true });

  assert.equal(await setup.port.unlockChannel("c1", locked.previousSendMessages, locked.previousAccess), true);
  assert.deepEqual(setup.state("g1"), { SendMessages: null, SendMessagesInThreads: true });
  assert.deepEqual(setup.state("membri"), { SendMessages: true, SendMessagesInThreads: true });
});

test("blocarea si restaurarea raman complete cand cache-ul Discord se actualizeaza cu intarziere", async () => {
  const setup = server({ delayedCache: true });
  const locked = await setup.port.lockChannel("c1");
  assert.deepEqual(setup.state("g1"), { SendMessages: false, SendMessagesInThreads: false });

  setup.refreshCache();
  await setup.port.unlockChannel("c1", locked.previousSendMessages, locked.previousAccess);
  assert.deepEqual(setup.state("g1"), { SendMessages: null, SendMessagesInThreads: null });
  assert.deepEqual(setup.state("membri"), { SendMessages: true, SendMessagesInThreads: true });
});

test("starea rolurilor si a thread-urilor trece prin baza de date, inclusiv la a doua blocare", async () => {
  const incidents = createRaidIncidentRepository(raidIncidentStore());
  const id = requiredText((await incidents.open({ guildId: "g1", triggerReason: "spam", stage: "containment" }))?._id);
  const first = { threads: { previous: null }, roles: [{ roleId: "membri", sendMessages: true, threadMessages: false }] };
  await incidents.lockChannel(id, "c1", null, new Date(1), first);
  assert.deepEqual((await incidents.read(id))?.lockedChannels[0]?.previousAccess, first);
  await incidents.markChannelRestored(id, "c1");
  await incidents.lockChannel(id, "c1", null, new Date(2), { threads: null, roles: [] });
  assert.deepEqual((await incidents.read(id))?.lockedChannels[0]?.previousAccess, { threads: null, roles: [] });
});

test("un refuz Discord pentru thread-uri sau un rol nu anuleaza blocarea canalului", async () => {
  const setup = server({ refuse: (id, fields) => id === "membri" || "SendMessagesInThreads" in fields });
  const locked = await setup.port.lockChannel("c1");
  assert.equal(locked.locked, true);
  assert.deepEqual(locked.previousAccess, { threads: null, roles: [] });
  assert.equal(setup.warnings.length, 2);
  assert.equal(await setup.port.unlockChannel("c1", null, locked.previousAccess), true);
  assert.deepEqual(setup.state("g1"), { SendMessages: null });
});

test("cu /lock-channel activ, sfarsitul raidului reface rolurile si thread-urile, dar canalul ramane blocat", async () => {
  const setup = server({ locked: ["c1"] });
  const locked = await setup.port.lockChannel("c1");
  await setup.port.unlockChannel("c1", locked.previousSendMessages, locked.previousAccess);
  assert.deepEqual(setup.state("g1"), { SendMessages: false, SendMessagesInThreads: null });
  assert.equal(setup.state("membri").SendMessages, true);
});

test("un rol sters in timpul raidului nu blocheaza restaurarea, iar o interdictie pusa intre timp ramane", async () => {
  const removed = server();
  const lockedRemoved = await removed.port.lockChannel("c1");
  removed.roles.delete("membri");
  assert.equal(await removed.port.unlockChannel("c1", null, lockedRemoved.previousAccess), true);
  assert.equal(removed.state("membri").SendMessages, null);

  const denied = server();
  const lockedDenied = await denied.port.lockChannel("c1");
  denied.set("membri", { SendMessages: false });
  await denied.port.unlockChannel("c1", null, lockedDenied.previousAccess);
  assert.deepEqual(denied.state("membri"), { SendMessages: false, SendMessagesInThreads: true });
});

test("spam-ul dintr-un thread blocheaza thread-ul, iar unul blocat dinainte ramane blocat", async () => {
  for (const before of [false, true]) {
    const thread = { id: "t1", locked: before, archived: false, isThread: () => true, edit: async (fields: { locked: boolean }) => { thread.locked = fields.locked; } };
    const guild = { id: "g1", roles: { everyone: { id: "g1" } }, channels: { cache: new Map([["t1", thread]]) } };
    const port = adaptRaidGuild(guild, "g1", async () => null, () => undefined);
    const locked = await port.lockChannel("t1");
    assert.equal(locked.locked, true);
    assert.equal(thread.locked, true);
    assert.equal(await port.unlockChannel("t1", locked.previousSendMessages, locked.previousAccess), true);
    assert.equal(thread.locked, before);
  }
});

test("garda resurselor protejate nu anuleaza inchiderea rolurilor facuta de lockdown", () => {
  const send = PermissionFlagsBits.SendMessages.toString();
  const base = { name: "general", position: 0, parentId: null, topic: null, nsfw: null, rateLimitPerUser: null, bitrate: null, userLimit: null, channelType: null, permissions: null, color: null, hoist: null, mentionable: null };
  const everyone = { id: "g1", type: 0, allow: "0", deny: "0" };
  const members = { id: "membri", type: 0, allow: send, deny: "0" };
  const expected = { ...base, overwrites: [everyone, members] };
  const closed = { ...members, allow: "0" };
  const during = { ...base, overwrites: [{ ...everyone, deny: send }, closed] };
  assert.deepEqual(withRaidLockdown(expected, during, { everyoneRoleId: "g1" }).overwrites, during.overwrites);
  assert.deepEqual(withRaidLockdown(expected, during, { everyoneRoleId: null }), expected, "fara id-ul rolului @everyone nu se poate spune ca este un lockdown");
  const withoutLock = { ...base, overwrites: [everyone, closed] };
  assert.deepEqual(withRaidLockdown(expected, withoutLock, { everyoneRoleId: "g1" }), expected, "fara lockdown, retragerea dreptului se corecteaza");
});

test("/lock-channel spune cine poate scrie in continuare", () => {
  const channel = {
    permissionOverwrites: { cache: new Map([["g1", overwrite("g1", { SendMessages: true })], ["membri", overwrite("membri", { SendMessages: true })]]) },
    threads: { cache: new Map([["t1", { id: "t1", archived: false, locked: false }]]) }
  };
  const openRoleIds = rolesWithExplicitWriting(channel, "g1").map(access => access.roleId);
  const context = { channelId: "c1", openRoleIds, openThreads: hasActiveThreads(channel) };
  const message = shownReplyText(renderChannelLockOutcome({ kind: "applied", command: "lock-channel", reason: null }, context));
  assert.match(message, /<@&membri> au dreptul explicit.*Thread-urile deschise ale canalului nu sunt blocate/);
  assert.equal(shownReplyText(renderChannelLockOutcome({ kind: "applied", command: "unlock-channel", reason: null }, context)), "OK: canalul a fost deblocat.");
});
