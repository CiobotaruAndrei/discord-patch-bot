import assert from "node:assert/strict";
import mongoose from "mongoose";
import { PermissionFlagsBits } from "discord.js";

import { listOf, recordOf, recordsIn, textOf } from "../../shared/unknownValues.js";
import type { CommandSimulation } from "./commandSimulation.js";
import { seededRandom } from "./randomCommandsRun.js";
import { runOwnerCommand } from "./runOwnerCommand.js";
import { SIMULATED_IDS, simulatedMember } from "./simulatedGuild.js";

interface RandomRaidsPlan {
  seed: number;
  raids: number;
}

type Item = Record<string, unknown> & { id: string };
type Step = () => void;

const { owner, guild: guildId } = SIMULATED_IDS;
const MINUTE = 60_000;
const CATEGORY = 4;
const VOICE = 2;
const ADMINISTRATOR = String(PermissionFlagsBits.Administrator);
const SEND_MESSAGES = String(PermissionFlagsBits.SendMessages);
const VIEW_CHANNEL = String(PermissionFlagsBits.ViewChannel);
const FIRST_ADDED_ID = 940_000_000_000_000_000n;
const CHECKS_UNTIL_CLOSED = 30;
const BURST = 3;
const QUIET_TIME = 20 * MINUTE;
const SPAM = "castiga acum premii gratuite intrand pe serverul nostru";

export async function runRandomRaids(simulation: CommandSimulation, plan: RandomRaidsPlan): Promise<string[]> {
  const { guild, structure, protections, messages } = simulation;
  assert.ok(protections);
  const guarded = protections;
  const random = seededRandom(plan.seed);
  const pick = <Value>(items: readonly Value[]): Value => items[Math.floor(random() * items.length)];
  const chance = (probability: number): boolean => random() < probability;
  const between = (low: number, high: number): number => low + Math.floor(random() * (high - low + 1));
  const found: string[] = [];
  const steps: string[] = [];
  const incidents = mongoose.connection.collection("guildRaidIncidents");
  const guardStarted = chance(0.5);
  let created = 0;
  const fresh = (kind: string): string => `${kind}-${created += 1}`;
  const addedId = (): string => String(FIRST_ADDED_ID + BigInt(created += 1));

  const ordinary = (items: readonly Item[]): Item[] => items.filter(item => /^(canal|voce|categorie|rol)-/.test(textOf(item.name)));
  const categories = (): Item[] => ordinary(guild.channels).filter(channel => channel.type === CATEGORY);
  const channels = (): Item[] => ordinary(guild.channels).filter(channel => channel.type !== CATEGORY);
  const roles = (): Item[] => ordinary(guild.roles);
  const nameOf = (items: readonly Item[], id: unknown): string => textOf(items.find(item => item.id === id)?.name, String(id));
  const memberById = (id: string) => guild.members.find(member => member.user.id === id);

  function described(): Map<string, string> {
    const result = new Map<string, string>();
    const note = (key: string, value: string): void => { result.set(result.has(key) ? `${key} (inca unul)` : key, value); };
    const ordered = (items: readonly Item[]): Item[] => [...items].sort((left, right) => Number(left.position) - Number(right.position) || Number(BigInt(left.id) - BigInt(right.id)));
    for (const channel of guild.channels) {
      const overwrites = recordsIn(channel.permission_overwrites).filter(entry => entry.allow !== "0" || entry.deny !== "0")
        .map(entry => [entry.id === guildId ? "@everyone" : nameOf(guild.roles, entry.id), entry.allow, entry.deny].join(":")).sort();
      note(`canal ${textOf(channel.name)}`, JSON.stringify([channel.type, channel.parent_id ? nameOf(guild.channels, channel.parent_id) : null, channel.topic ?? null, channel.nsfw ?? false, overwrites]));
    }
    for (const role of guild.roles) {
      if (role.managed) continue;
      note(`rol ${textOf(role.name)}`, JSON.stringify([role.permissions, role.color, role.hoist, role.mentionable]));
    }
    for (const hook of structure.webhooks(null)) note(`webhook ${textOf(hook.name)}`, nameOf(guild.channels, hook.channel_id));
    result.set("ordinea rolurilor", ordered(guild.roles.filter(role => !role.managed)).map(role => textOf(role.name)).join(" < "));
    const lists = Map.groupBy(guild.channels, channel => channel.type === CATEGORY ? "categoriilor" : `canalelor din ${channel.parent_id ? nameOf(guild.channels, channel.parent_id) : "afara"}, tip ${String(channel.type)}`);
    for (const [list, members] of lists) result.set(`ordinea ${list}`, ordered(members).map(channel => textOf(channel.name)).join(" < "));
    return result;
  }

  function differences(expected: ReadonlyMap<string, string>, kept: readonly string[], keptWebhooks: readonly string[]): string[] {
    const now = described();
    const withoutKept = (value: string): string => value.split(" < ").filter(name => !kept.includes(name)).join(" < ");
    const keptEntries = new Set([...kept.flatMap(name => [`canal ${name}`, `rol ${name}`]), ...keptWebhooks.map(name => `webhook ${name}`)]);
    return [...new Set([...expected.keys(), ...now.keys(), ...keptWebhooks.map(name => `webhook ${name}`)])].flatMap(key => {
      const [before, after] = [expected.get(key), now.get(key)].map(value => value === undefined ? undefined : key.startsWith("ordinea") ? withoutKept(value) : value);
      if (keptEntries.has(key)) return after === undefined ? [`${key}: creat cu drept in timpul raidului, a disparut`] : [];
      return before === after || (key.startsWith("ordinea") && !before && !after) ? [] : [`${key}: ${before ?? "nu exista"} -> ${after ?? "nu exista"}`];
    });
  }

  function newAdmin(name: string): string {
    const role = guild.roles.find(candidate => candidate.name === "admini") ?? structure.createRole(owner, { name: "admini", permissions: ADMINISTRATOR });
    const member = simulatedMember(addedId(), name, ADMINISTRATOR, [role.id]);
    guild.members.push(member);
    structure.announceMember(member);
    return member.user.id;
  }

  function newMember(name: string): string {
    const member = simulatedMember(addedId(), name, "0");
    guild.members.push(member);
    structure.announceMember(member);
    return member.user.id;
  }

  const createChannel = (by: string, name = fresh(chance(0.8) ? "canal" : "voce")): Step => () => {
    const parent = chance(0.7) ? pick(categories())?.id ?? null : null;
    const restricted = roles().filter(() => chance(0.2)).map(role => ({ id: role.id, type: 0, allow: VIEW_CHANNEL, deny: "0" }));
    structure.createChannel(by, {
      name, parent_id: parent, permission_overwrites: restricted,
      ...(name.startsWith("voce") ? { type: VOICE, bitrate: 64_000, user_limit: 0 } : { topic: chance(0.5) ? fresh("descriere") : null })
    });
  };
  const createCategory = (by: string): Step => () => { structure.createChannel(by, { name: fresh("categorie"), type: CATEGORY }); };
  const createRole = (by: string): Step => () => {
    const role = structure.createRole(by, { name: fresh("rol"), permissions: pick(["0", SEND_MESSAGES, VIEW_CHANNEL]), hoist: chance(0.3), mentionable: chance(0.3) });
    if (by === owner) structure.editRole(by, role.id, { color: between(0, 1000) });
  };
  const on = (choose: () => Item | undefined, change: (item: Item) => void): Step => () => { const item = choose(); if (item) change(item); };
  const createWebhook = (by: string): Step => on(() => pick(channels().filter(channel => channel.type !== VOICE)), channel => { structure.createWebhook(by, channel.id, { name: fresh("webhook") }); });

  function edits(by: string): readonly Step[] {
    return [
      on(() => pick(channels()), channel => { structure.editChannel(by, channel.id, { name: fresh("canal") }); }),
      on(() => pick(channels()), channel => { structure.editChannel(by, channel.id, { parent_id: pick([null, ...categories().map(category => category.id)]) }); }),
      on(() => pick(channels().filter(channel => channel.type !== VOICE)), channel => { structure.editChannel(by, channel.id, { topic: fresh("descriere") }); }),
      on(() => pick(channels()), channel => { structure.editOverwrite(by, channel.id, pick([guildId, ...roles().map(role => role.id)]), { type: 0, allow: "0", deny: SEND_MESSAGES }); }),
      on(() => pick(channels()), channel => structure.moveChannels(by, [{ id: channel.id, position: between(0, guild.channels.length) }])),
      on(() => pick(roles()), role => { structure.editRole(by, role.id, { name: fresh("rol"), permissions: pick(["0", SEND_MESSAGES]) }); }),
      on(() => pick(roles()), role => structure.moveRoles(by, [{ id: role.id, position: between(1, roles().length) }])),
      on(() => pick(structure.webhooks(null).filter(hook => textOf(hook.name).startsWith("webhook-")).flatMap(hook => ({ ...hook, id: textOf(hook.id) }))), hook => { structure.deleteWebhook(by, hook.id); }),
      createWebhook(by)
    ];
  }

  async function ownerChanges(): Promise<void> {
    while (categories().length < 2) createCategory(owner)();
    while (channels().filter(channel => channel.type !== VOICE).length < 4) createChannel(owner, fresh("canal"))();
    while (roles().length < 4) createRole(owner)();
    while (structure.webhooks(null).length < 2) createWebhook(owner)();
    for (let change = between(0, 4); change > 0; change -= 1) {
      pick([...edits(owner), createChannel(owner), createRole(owner), on(() => pick(channels()), channel => { structure.deleteChannel(owner, channel.id); })])();
      if (chance(0.5)) await guarded.settled();
    }
    await guarded.settled();
  }

  function structureAttack(by: string): Step[] {
    const [addChannel, addRole] = [createChannel(by), createRole(by)];
    const deleteChannel = (): void => {
      const channel = pick([...channels(), ...categories()]);
      if (channel) structure.deleteChannel(by, channel.id); else addChannel();
    };
    const deleteRole = (): void => {
      const role = pick(roles());
      if (role) structure.deleteRole(by, role.id); else addRole();
    };
    const waves: readonly Step[][] = [[addChannel, deleteChannel], [addRole, deleteRole]];
    const wave = pick(waves);
    const attack = Array.from({ length: between(4, 8) }, () => pick(wave));
    for (let edit = between(0, 3); edit > 0; edit -= 1) attack.splice(between(BURST, attack.length), 0, pick(edits(by)));
    return attack;
  }

  async function checkUntilClosed(): Promise<boolean> {
    for (let check = 0; check < CHECKS_UNTIL_CLOSED; check += 1) {
      guarded.passTime(between(1, 9) * MINUTE);
      const fate = random();
      if (fate < 0.15) { steps.push("repornire"); await guarded.restart(); }
      if (fate > 0.75) { steps.push("oprire in mijlocul verificarii"); await guarded.crashDuring(between(1, 12), () => guarded.sweep()); }
      else await guarded.sweep();
      if (await incidents.countDocuments({ stage: { $ne: "resolved" } }) === 0) return true;
    }
    return false;
  }

  async function lastIncident(): Promise<string> {
    const [incident] = await incidents.find().sort({ startedAt: -1 }).limit(1).toArray();
    if (!incident) return "niciun incident";
    const { participants, lockedChannels, openChannelIds, errors, stage } = recordOf(incident);
    const plan = await mongoose.connection.collection<{ _id: string }>("guildRaidSnapshots").findOne({ _id: textOf(recordOf(incident)._id) });
    const operations = recordsIn(recordOf(plan).operations).map(({ kind, label, status, detail }) => [kind, label, status, detail].join(" | "));
    return JSON.stringify({ operations, stage, errors, openChannelIds, lockedChannels: recordsIn(lockedChannels).map(entry => entry.channelId), participants: recordsIn(participants).map(({ userId, appliedSteps, failedSteps, lastError }) => ({ userId, appliedSteps, failedSteps, lastError })) });
  }

  async function raid(): Promise<void> {
    steps.length = 0;
    await ownerChanges();
    await guarded.sweep();
    guarded.passTime(QUIET_TIME);
    await guarded.sweep();
    const expected = described();
    const bystander = newAdmin("admin-nevinovat");
    const attackers = Array.from({ length: between(1, 2) }, (_, index) => newAdmin(`atacator-${index}`));
    const spammers = chance(0.5) ? Array.from({ length: between(1, 2) }, (_, index) => newMember(`spammer-${index}`)) : [];
    const chatter = newMember("membru-nevinovat");
    await guarded.settled();
    simulation.startRecording();
    const kept: string[] = [];
    const keptWebhooks: string[] = [];
    const chatPlace = channels().filter(channel => channel.type !== VOICE);
    const spam: string[] = [];
    const spamPlaces: string[] = [];
    const chatChannel = pick(chatPlace).id;
    const chat = messages.post(chatter, chatChannel, "salut tuturor, ce mai faceti");
    for (const spammer of spammers) {
      const place = pick(chatPlace).id;
      spamPlaces.push(`${place} (${spammer})`);
      for (let copy = 0; copy < 4; copy += 1) spam.push(messages.post(spammer, place, SPAM));
    }
    if (chance(0.5)) await guarded.settled();
    const attack = attackers.flatMap(attacker => structureAttack(attacker).map((step, index) => ({ attacker, step, inBurst: index < BURST })));
    for (const { attacker, step, inBurst } of attack) {
      if (!structure.administrates(attacker)) continue;
      step();
      if (!inBurst && chance(0.3)) await guarded.settled();
      if (chance(0.06)) { const name = fresh("pastrat"); kept.push(name); createChannel(owner, name)(); }
      if (chance(0.1)) {
        const name = fresh("pastrat");
        const by = guardStarted && chance(0.5) ? bystander : owner;
        if (by === bystander) await guarded.approve("webhook", by, { target: SIMULATED_IDS.channel, action: "create" });
        keptWebhooks.push(name);
        structure.createWebhook(by, SIMULATED_IDS.channel, { name });
      }
      if (chance(0.06)) { const name = fresh("pastrat"); if (!guardStarted && kept.length === 0) { kept.push(name); createChannel(bystander, name)(); } }
    }
    await guarded.settled();
    const incident = await incidents.findOne({ stage: { $ne: "resolved" } });
    if (!incident && (!guardStarted || spammers.length > 0)) found.push("raidul nu a fost detectat");
    if (incident && !await checkUntilClosed()) found.push("incidentul nu s-a inchis singur");
    if (incident) found.push(...differences(expected, kept, keptWebhooks));
    for (const attacker of attackers) if (structure.administrates(attacker)) found.push("un atacator a ramas cu drepturi");
    for (const spammer of spammers) if (!textOf(memberById(spammer)?.communication_disabled_until)) found.push("cine a trimis spam poate scrie in continuare");
    const admini = guild.roles.find(role => role.name === "admini")?.id;
    if (!listOf(memberById(bystander)?.roles).includes(admini)) found.push("un admin nevinovat si-a pierdut rolul sau locul");
    if (!memberById(chatter) || textOf(memberById(chatter)?.communication_disabled_until)) found.push("un membru nevinovat a fost sanctionat");
    if (guild.channels.some(channel => channel.id === chatChannel) && !messages.has(chat)) found.push("mesajul unui membru nevinovat a fost sters");
    if (spam.some(id => messages.has(id))) found.push(`mesajele raidului nu au fost sterse din ${spamPlaces.join(", ")}`);
    for (const id of [bystander, chatter, ...spammers, ...attackers]) structure.removeMember(owner, id);
    await guarded.settled();
  }

  newAdmin("admin-initial");
  await runOwnerCommand(simulation, "set anti-raid-alert-channel", { canal: SIMULATED_IDS.channel });
  if (guardStarted) {
    await runOwnerCommand(simulation, "set permission-request-channel", { canal: SIMULATED_IDS.channel });
    await runOwnerCommand(simulation, "start moderation-guard", {});
  }
  await runOwnerCommand(simulation, "start anti-raid", {});
  structure.deliverAudit(() => pick(["before", "after", "late"]));
  for (let round = 1; round <= plan.raids && found.length === 0; round += 1) {
    await raid();
    if (found.length > 0) found.unshift(`raidul ${round} (${[guardStarted ? "cu moderation-guard" : "fara moderation-guard", ...steps].join(", ")})`, ...simulation.logged.slice(0, 6), await lastIncident());
  }
  await guarded.finished();
  return found;
}
