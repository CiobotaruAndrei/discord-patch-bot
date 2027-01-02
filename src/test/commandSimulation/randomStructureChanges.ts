import assert from "node:assert/strict";
import { PermissionFlagsBits } from "discord.js";

import type { PermissionRequestScope, PermissionRequestType } from "../../features/moderation-guard/permissionRequestTypes.js";
import { listOf, recordsIn, textOf } from "../../shared/unknownValues.js";
import type { CommandSimulation } from "./commandSimulation.js";
import { visibleTexts } from "./discordPayloadLimits.js";
import { seededRandom } from "./randomCommandsRun.js";
import { runOwnerCommand } from "./runOwnerCommand.js";
import { createSimulatedOutages } from "./simulatedOutages.js";
import { SIMULATED_IDS, simulatedMember } from "./simulatedGuild.js";
import { firstThree, firstTwo, itemAt } from "../itemAt.js";
import { requiredNumber, requiredText } from "../requiredValues.js";

interface RandomChangesPlan {
  seed: number;
  actions: number;
}

interface Change {
  name: string;
  about: string;
  needs: { type: PermissionRequestType; scope: PermissionRequestScope } | null;
  make: (by: string) => void;
  happened: () => boolean;
  undone: () => boolean;
  accepted?: () => void;
}

interface Rivalry {
  name: string;
  needs: NonNullable<Change["needs"]>;
  approved: (by: string) => void;
  rival: (by: string) => void;
  settled: () => boolean;
}

interface Moderator {
  id: string;
  role: string;
}

type Item = Record<string, unknown> & { id: string };

const SLOWEST_ANSWER_MS = 15;
const { owner, guild: guildId, target: plainMember } = SIMULATED_IDS;
const ADMINISTRATOR = "8";
const SEND_MESSAGES = String(PermissionFlagsBits.SendMessages);
const MANAGE_ROLES = String(PermissionFlagsBits.ManageRoles);
const MANAGE_GUILD = String(PermissionFlagsBits.ManageGuild);
const CATEGORY = 4;
const ORDINARY_KEPT = 3;
const FIRST_ADDED_ID = 930_000_000_000_000_000n;
const ANNOUNCED_EVEN_IF_APPROVED = new Set(["bot adaugat"]);

const REVIEWED_LATER: ReadonlySet<PermissionRequestType> = new Set<PermissionRequestType>(["server-structure", "protected-resource-change", "webhook"]);
const NEEDS_SAVED_STATE = /^(canal|rol|categorie) (sters|stearsa)$/;

type Trouble = "bot oprit" | "baza de date cazuta" | "Discord cazut" | "oprire brusca";

export async function runRandomStructureChanges(simulation: CommandSimulation, plan: RandomChangesPlan): Promise<string[]> {
  const { guild, structure, protections } = simulation;
  assert.ok(protections);
  const guarded = protections;
  const random = seededRandom(plan.seed);
  const pick = <Value>(items: readonly Value[]): Value => itemAt(items, Math.floor(random() * items.length));
  const pickIfAny = <Value>(items: readonly Value[]): Value | undefined => items.at(Math.floor(random() * items.length));
  const found = new Map<string, string>();
  const outages = createSimulatedOutages(random, simulation.failRequests);
  const names = { channel: "canal-protejat", category: "categorie-protejata", role: "rol-protejat" };
  let created = 0;
  const freshName = (kind: string): string => `${kind}-${created += 1}`;
  const addedId = (): string => String(FIRST_ADDED_ID + BigInt(created += 1));

  const moderators: Moderator[] = ["admin-a", "admin-b", "admin-c"].map(name => {
    const role = structure.createRole(owner, { name, permissions: ADMINISTRATOR }).id;
    const member = simulatedMember(addedId(), name, ADMINISTRATOR, [role]);
    guild.members.push(member);
    structure.announceMember(member);
    return { id: member.user.id, role };
  });
  await guarded.settled();

  const channelNamed = (name: string) => guild.channels.find(channel => channel.name === name);
  const channelOrder = (channel: Item): string => guild.channels
    .filter(candidate => candidate.parent_id === channel.parent_id && (candidate.type === 4) === (channel.type === 4))
    .sort((left, right) => requiredNumber(left.position) - requiredNumber(right.position) || Number(left.id) - Number(right.id))
    .map(candidate => String(candidate.id)).join();
  const roleNamed = (name: string) => guild.roles.find(role => role.name === name);
  const ordinaryChannels = (): Item[] => guild.channels.filter(channel => textOf(channel.name).startsWith("canal-obisnuit"));
  const ordinaryRoles = (): Item[] => guild.roles.filter(role => textOf(role.name).startsWith("rol-obisnuit"));
  const ordinaryCategories = (): Item[] => guild.channels.filter(channel => textOf(channel.name).startsWith("categorie-obisnuita"));
  const addedBots = () => guild.members.filter(member => textOf(member.user.username).startsWith("bot-"));
  const holds = (moderator: Moderator): boolean => listOf(guild.members.find(member => member.user.id === moderator.id)?.roles).includes(moderator.role);
  const rolesOf = (id: string): unknown[] => listOf(guild.members.find(member => member.user.id === id)?.roles);

  const changes: readonly (() => Change | null)[] = [
    () => {
      const name = freshName("canal-obisnuit");
      return {
        name: "canal creat", about: name, needs: { type: "server-structure", scope: { target: "lot:channel", action: "create", amount: 1 } },
        make: by => { structure.createChannel(by, { name }); }, happened: () => Boolean(channelNamed(name)), undone: () => !channelNamed(name)
      };
    },
    () => {
      const channel = pick(ordinaryChannels());
      const name = textOf(channel.name);
      return {
        name: "canal sters", about: name, needs: { type: "server-structure", scope: { target: channel.id, action: "delete" } },
        make: by => { structure.deleteChannel(by, channel.id); }, happened: () => !channelNamed(name), undone: () => Boolean(channelNamed(name))
      };
    },
    () => {
      const name = freshName("rol-obisnuit");
      return {
        name: "rol creat", about: name, needs: { type: "server-structure", scope: { target: "lot:role", action: "create", amount: 1 } },
        make: by => { structure.createRole(by, { name }); }, happened: () => Boolean(roleNamed(name)), undone: () => !roleNamed(name)
      };
    },
    () => {
      const role = pick(ordinaryRoles());
      const name = textOf(role.name);
      return {
        name: "rol sters", about: name, needs: { type: "server-structure", scope: { target: role.id, action: "delete" } },
        make: by => { structure.deleteRole(by, role.id); }, happened: () => !roleNamed(name), undone: () => Boolean(roleNamed(name))
      };
    },
    () => {
      const category = pick(ordinaryCategories());
      const name = textOf(category.name);
      const members = guild.channels.filter(channel => channel.parent_id === category.id);
      return {
        name: "categorie stearsa", about: `${name}+protejate`, needs: { type: "server-structure", scope: { target: category.id, action: "delete" } },
        make: by => { structure.deleteChannel(by, category.id); }, happened: () => !channelNamed(name),
        undone: () => Boolean(channelNamed(name)) && members.every(channel => channel.parent_id === channelNamed(name)?.id)
      };
    },
    () => protectedEdit("canal protejat redenumit", names.channel, "rename", name => ({ name }), "canal-protejat"),
    () => protectedEdit("categorie protejata redenumita", names.category, "rename", name => ({ name }), "categorie-protejata"),
    () => {
      const role = roleNamed(names.role);
      if (!role) return null;
      const before = names.role;
      const name = freshName("rol-protejat");
      return {
        name: "rol protejat redenumit", about: "rol protejat", needs: { type: "protected-resource-change", scope: { target: role.id, action: "rename" } },
        make: by => { structure.editRole(by, role.id, { name }); }, happened: () => role.name === name, undone: () => role.name === before, accepted: () => { names.role = name; }
      };
    },
    () => {
      const channel = channelNamed(names.channel);
      if (!channel) return null;
      const before = JSON.stringify(channel.permission_overwrites);
      const deny = String((BigInt(textOf(recordsIn(channel.permission_overwrites).find(entry => entry.id === guildId)?.deny, "0"))) ^ BigInt(SEND_MESSAGES));
      return {
        name: "permisiuni pe canal protejat", about: "canal protejat", needs: { type: "protected-resource-change", scope: { target: channel.id, action: "permissions" } },
        make: by => { structure.editOverwrite(by, channel.id, guildId, { type: 0, allow: "0", deny }); },
        happened: () => JSON.stringify(channel.permission_overwrites) !== before,
        undone: () => sameOverwrites(before, channel.permission_overwrites)
      };
    },
    () => {
      const channel = channelNamed(names.channel);
      const parent = pick(ordinaryCategories());
      if (!channel || channel.parent_id === parent.id) return null;
      const before = channel.parent_id;
      return {
        name: "canal protejat mutat in alta categorie", about: `canal protejat+${textOf(parent.name)}`, needs: { type: "protected-resource-change", scope: { target: channel.id, action: "move" } },
        make: by => { structure.editChannel(by, channel.id, { parent_id: parent.id }); }, happened: () => channel.parent_id === parent.id, undone: () => channel.parent_id === before
      };
    },
    () => {
      const channel = channelNamed(names.channel);
      if (!channel) return null;
      const before = requiredNumber(channel.position);
      const order = channelOrder(channel);
      return {
        name: "canal protejat repozitionat", about: "canal protejat", needs: { type: "protected-resource-change", scope: { target: channel.id, action: "reposition" } },
        make: by => { structure.moveChannels(by, [{ id: channel.id, position: before + 2 }]); }, happened: () => channel.position === before + 2, undone: () => channelOrder(channel) === order
      };
    },
    () => protectedDelete("canal protejat sters", "canal protejat", names.channel),
    () => {
      const role = roleNamed(names.role);
      if (!role) return null;
      const name = names.role;
      return {
        name: "rol protejat sters", about: "rol protejat", needs: { type: "protected-resource-change", scope: { target: role.id, action: "delete" } },
        make: by => { structure.deleteRole(by, role.id); }, happened: () => !roleNamed(name), undone: () => Boolean(roleNamed(name))
      };
    },
    () => {
      const role = pick(ordinaryRoles());
      const before = textOf(role.permissions);
      if (before !== "0") return null;
      return {
        name: "permisiuni sensibile pe rol", about: textOf(role.name), needs: { type: "permission-grant", scope: { target: role.id, action: "grant", permissions: ["Manage Guild"] } },
        make: by => { structure.editRole(by, role.id, { permissions: MANAGE_GUILD }); }, happened: () => role.permissions === MANAGE_GUILD, undone: () => role.permissions === before
      };
    },
    () => {
      const role = ordinaryRoles().find(candidate => candidate.permissions === MANAGE_GUILD);
      if (!role || rolesOf(plainMember).includes(role.id)) return null;
      return {
        name: "rol sensibil dat unui membru", about: textOf(role.name), needs: { type: "permission-grant", scope: { target: plainMember, action: "grant", permissions: ["Manage Guild"] } },
        make: by => { structure.editMember(by, plainMember, { roles: [...rolesOf(plainMember), role.id] }); },
        happened: () => rolesOf(plainMember).includes(role.id), undone: () => !rolesOf(plainMember).includes(role.id)
      };
    },
    () => {
      const channel = pick(ordinaryChannels());
      if (recordsIn(channel.permission_overwrites).length > 0) return null;
      const allowed = (): boolean => recordsIn(channel.permission_overwrites).some(entry => (BigInt(textOf(entry.allow, "0")) & BigInt(MANAGE_ROLES)) !== 0n);
      return {
        name: "permisiune sensibila pe canal", about: textOf(channel.name), needs: { type: "permission-grant", scope: { target: channel.id, action: "grant", permissions: ["Manage Roles"] } },
        make: by => { structure.editOverwrite(by, channel.id, plainMember, { type: 1, allow: MANAGE_ROLES, deny: "0" }); }, happened: allowed, undone: () => !allowed()
      };
    },
    () => {
      const id = addedId();
      const present = (): boolean => guild.members.some(member => member.user.id === id);
      return {
        name: "bot adaugat", about: id, needs: { type: "bot-add", scope: { target: id, action: "add", botId: id } },
        make: by => { structure.addBot(by, id, ADMINISTRATOR); }, happened: present, undone: () => !present()
      };
    },
    () => {
      const channel = pick(ordinaryChannels());
      const name = freshName("webhook");
      const present = (): boolean => structure.webhooks(channel.id).some(hook => hook.name === name);
      return {
        name: "webhook creat", about: textOf(channel.name), needs: { type: "webhook", scope: { target: channel.id, action: "create" } },
        make: by => { structure.createWebhook(by, channel.id, { name }); }, happened: present, undone: () => !present()
      };
    },
    () => {
      const hook = pickIfAny(structure.webhooks(null));
      if (!hook) return null;
      const before = hook.name;
      const name = freshName("webhook");
      return {
        name: "webhook redenumit", about: textOf(channelById(hook.channel_id)?.name), needs: { type: "webhook", scope: { target: textOf(hook.id), action: "update" } },
        make: by => { structure.editWebhook(by, textOf(hook.id), { name }); }, happened: () => hook.name === name, undone: () => hook.name === before
      };
    },
    () => {
      const hook = pickIfAny(structure.webhooks(null));
      if (!hook) return null;
      const present = (): boolean => structure.webhooks(textOf(hook.channel_id)).some(candidate => candidate.name === hook.name);
      return {
        name: "webhook sters", about: textOf(channelById(hook.channel_id)?.name), needs: { type: "webhook", scope: { target: textOf(hook.id), action: "delete" } },
        make: by => { structure.deleteWebhook(by, textOf(hook.id)); }, happened: () => !present(), undone: present
      };
    },
    () => {
      const channel = pick(ordinaryChannels());
      return harmless("canal obisnuit mutat", textOf(channel.name), by => structure.moveChannels(by, [{ id: channel.id, position: 1 + Math.floor(random() * 6) }]));
    },
    () => {
      const role = pick(ordinaryRoles());
      return harmless("rol obisnuit mutat", textOf(role.name), by => structure.moveRoles(by, [{ id: role.id, position: 1 + Math.floor(random() * 6) }]));
    },
    () => {
      const role = pick(ordinaryRoles());
      return harmless("culoare de rol", textOf(role.name), by => { structure.editRole(by, role.id, { color: Math.floor(random() * 1000) }); });
    },
    () => {
      const channel = channelNamed(names.channel);
      return channel ? harmless("descrierea canalului protejat", "canal protejat", by => { structure.editChannel(by, channel.id, { topic: freshName("descriere") }); }) : null;
    },
    () => {
      const bot = pickIfAny(addedBots());
      return bot ? harmless("bot dat afara", bot.user.id, by => { structure.removeMember(by, bot.user.id); }) : null;
    },
    () => {
      const bot = pickIfAny(addedBots());
      return bot ? harmless("bot plecat singur", bot.user.id, () => { structure.removeMember(null, bot.user.id); }) : null;
    }
  ];

  function channelById(id: unknown): Item | undefined {
    return guild.channels.find(channel => channel.id === id);
  }

  function sameOverwrites(before: string, after: unknown): boolean {
    const sorted = (value: unknown): string => JSON.stringify(recordsIn(value)
      .filter(entry => entry.allow !== "0" || entry.deny !== "0").map(entry => [entry.id, entry.allow, entry.deny].join()).sort());
    const earlier: unknown = JSON.parse(before);
    return sorted(earlier) === sorted(after);
  }

  function harmless(name: string, about: string, make: (by: string) => void): Change {
    return { name, about, needs: null, make, happened: () => true, undone: () => false };
  }

  function protectedEdit(name: string, current: string, action: string, edit: (name: string) => Record<string, unknown>, kind: "canal-protejat" | "categorie-protejata"): Change | null {
    const channel = channelNamed(current);
    if (!channel) return null;
    const next = freshName(kind);
    return {
      name, about: kind === "canal-protejat" ? "canal protejat" : kind, needs: { type: "protected-resource-change", scope: { target: channel.id, action } },
      make: by => { structure.editChannel(by, channel.id, edit(next)); }, happened: () => channel.name === next, undone: () => channel.name === current,
      accepted: () => { names[kind === "canal-protejat" ? "channel" : "category"] = next; }
    };
  }

  function protectedDelete(name: string, about: string, current: string): Change | null {
    const channel = channelNamed(current);
    if (!channel) return null;
    return {
      name, about, needs: { type: "protected-resource-change", scope: { target: channel.id, action: "delete" } },
      make: by => { structure.deleteChannel(by, channel.id); }, happened: () => !channelNamed(current), undone: () => Boolean(channelNamed(current))
    };
  }

  async function prepareServer(): Promise<void> {
    while (ordinaryChannels().length < ORDINARY_KEPT) structure.createChannel(owner, { name: freshName("canal-obisnuit") });
    while (ordinaryRoles().length < ORDINARY_KEPT) structure.createRole(owner, { name: freshName("rol-obisnuit") });
    while (ordinaryCategories().length < 2) structure.createChannel(owner, { name: freshName("categorie-obisnuita"), type: CATEGORY });
    const missing: { type: string; target: string }[] = [];
    if (!channelNamed(names.channel)) missing.push({ type: "channel", target: structure.createChannel(owner, { name: names.channel, parent_id: pick(ordinaryCategories()).id }).id });
    if (!channelNamed(names.category)) missing.push({ type: "category", target: structure.createChannel(owner, { name: names.category, type: CATEGORY }).id });
    if (!roleNamed(names.role)) missing.push({ type: "role", target: structure.createRole(owner, { name: names.role }).id });
    await guarded.settled();
    for (const resource of missing) await runOwnerCommand(simulation, "protected-resource", { action: "add", ...resource });
    guarded.passTime(5_000);
  }

  function report(step: string, problem: string): void {
    const kind = `${step.replace(/[\d-]+/g, "#")} ${problem.replace(/\d+/g, "#").slice(0, 90)}`;
    if (!found.has(kind)) found.set(kind, `${step}: ${problem}`);
  }

  async function returnRoles(): Promise<void> {
    for (const moderator of moderators.filter(candidate => !holds(candidate))) structure.editMember(owner, moderator.id, { roles: [moderator.role] });
    await guarded.settled();
    if (moderators.some(moderator => !holds(moderator))) report("rol dat inapoi de owner", "rolul nu a ramas");
  }

  const nextChange = (): Change => {
    for (;;) {
      const change = pick(changes)();
      if (change) return change;
    }
  };
  const overlap = (left: Change, right: Change): boolean => left.about.split("+").some(part => right.about.split("+").includes(part))
    || [left, right].some(change => change.about.includes("protejat")) && [left, right].some(change => /mutat|repozitionat|categorie/.test(change.name));

  async function make(trouble: Trouble, changesToMake: () => void): Promise<void> {
    if (trouble === "bot oprit") await guarded.whileStopped(changesToMake);
    else if (trouble === "oprire brusca") await guarded.crashDuring(1 + Math.floor(random() * 12), async () => changesToMake());
    else await outages.during(trouble === "Discord cazut" ? "erori Discord" : "baza de date", async () => { changesToMake(); await guarded.settled(); });
    guarded.passTime(random() < 0.3 ? 2 * 60 * 60_000 : 90_000);
    await guarded.reviewMissedChanges();
    guarded.passTime(5 * 60_000);
    await guarded.reviewMissedChanges();
  }

  async function runDuringTrouble(): Promise<void> {
    const trouble = pick<Trouble>(["bot oprit", "baza de date cazuta", "Discord cazut", "oprire brusca"]);
    let change = nextChange();
    while (change.needs && !REVIEWED_LATER.has(change.needs.type)) change = nextChange();
    const by = pick([...moderators.map(moderator => moderator.id), owner]);
    const permitted = by === owner || change.needs === null || random() < 0.5;
    if (change.needs && permitted && by !== owner) await guarded.approve(change.needs.type, by, change.needs.scope);
    simulation.startRecording();
    await make(trouble, () => change.make(by));
    const step = `${trouble}: ${change.name} (${by === owner ? "owner" : permitted ? change.needs ? "cu aprobare" : "liber" : "fara aprobare"})`;
    for (const moderator of moderators) {
      const guilty = !permitted && moderator.id === by;
      if (!guilty && !holds(moderator)) report(step, "un om nevinovat si-a pierdut rolul");
      if (guilty && holds(moderator) && trouble !== "baza de date cazuta") report(step, "autorul nu a fost sanctionat");
    }
    const stateKnown = trouble === "baza de date cazuta" || trouble === "Discord cazut" || !NEEDS_SAVED_STATE.test(change.name);
    if (!permitted && stateKnown && !change.undone()) report(step, "schimbarea interzisa a ramas");
    if (permitted && !change.happened() && trouble !== "baza de date cazuta") report(step, "schimbarea permisa a fost anulata");
    if (permitted && change.happened()) change.accepted?.();
    for (const items of [guild.channels, guild.roles]) {
      const named = items.map(item => textOf(item.name));
      const twice = named.find((name, index) => named.indexOf(name) !== index);
      if (twice) report(step, `${twice} exista de doua ori`);
    }
    await guarded.forgetApprovals();
  }

  async function runTogether(): Promise<void> {
    const authors = [...moderators.map(moderator => moderator.id), owner].sort(() => random() - 0.5);
    const planned = [nextChange()];
    if (random() < 0.25) {
      const second = nextChange();
      if (!overlap(itemAt(planned, 0), second)) planned.push(second);
    }
    const steps = planned.map((change, index) => {
      const by = itemAt(authors, index);
      return { change, by, permitted: by === owner || change.needs === null || random() < 0.5 };
    });
    for (const { change, by, permitted } of steps) {
      if (change.needs && permitted && by !== owner) await guarded.approve(change.needs.type, by, change.needs.scope);
    }
    const activity = simulation.startRecording();
    const step = steps.map(({ change, by, permitted }) => `${change.name} (${by === owner ? "owner" : permitted ? change.needs ? "cu aprobare" : "liber" : "fara aprobare"})`).join(" + ");
    for (const { change, by } of steps) change.make(by);
    await guarded.settled();

    const guilty = new Set(steps.filter(({ permitted }) => !permitted).map(({ by }) => by));
    for (const moderator of moderators) {
      if (holds(moderator) === guilty.has(moderator.id)) report(step, guilty.has(moderator.id) ? "autorul nu a fost sanctionat" : "un om nevinovat si-a pierdut rolul");
    }
    for (const { change, permitted } of steps) {
      if (permitted && !change.happened()) report(step, `${change.name}: schimbarea permisa a fost anulata`);
      if (!permitted && !change.undone()) report(step, `${change.name}: schimbarea interzisa a ramas`);
      if (permitted) change.accepted?.();
    }
    const texts = activity.messages.flatMap(({ message }) => visibleTexts(message));
    if (guilty.size === 0 && texts.length > 0 && !steps.some(({ change }) => ANNOUNCED_EVEN_IF_APPROVED.has(change.name))) report(step, `alerta fara motiv: ${texts.join(" / ").slice(0, 300)}`);
    for (const problem of [...activity.problems, ...simulation.logged]) report(step, problem);
  }

  async function runAgainstEachOther(): Promise<void> {
    const channel = channelNamed(names.channel);
    if (!channel) return;
    const [approved, rival, bystander] = firstThree([...moderators].sort(() => random() - 0.5));
    await guarded.approve("protected-resource-change", approved.id, { target: channel.id, action: "rename" });
    simulation.startRecording();
    const approvedName = freshName("canal-protejat");
    structure.editChannel(approved.id, channel.id, { name: approvedName });
    structure.editChannel(rival.id, channel.id, { name: freshName("canal-protejat") });
    await guarded.settled();
    if (!holds(approved)) report("doi autori deodata pe canalul protejat", "cel cu aprobare si-a pierdut rolul");
    if (holds(rival)) report("doi autori deodata pe canalul protejat", "cel fara aprobare nu a fost sanctionat");
    if (textOf(channel.name) !== approvedName) report("doi autori deodata pe canalul protejat", "numele aprobat nu a ramas");
    await returnRoles();
    guarded.passTime(90_000);
    structure.editChannel(bystander.id, channel.id, { topic: freshName("descriere") });
    await guarded.settled();
    if (!holds(bystander)) report("descriere schimbata dupa doi autori deodata", "un om nevinovat si-a pierdut rolul");
    guarded.passTime(90_000);
    await guarded.forgetApprovals();
    names.channel = freshName("canal-protejat");
    structure.editChannel(owner, channel.id, { name: names.channel });
    await guarded.settled();
  }

  function grantsOnSameRole(): Rivalry {
    const role = structure.createRole(owner, { name: freshName("rol-obisnuit") });
    const both = String(BigInt(MANAGE_GUILD) | BigInt(MANAGE_ROLES));
    return {
      name: "permisiuni pe acelasi rol", needs: { type: "permission-grant", scope: { target: role.id, action: "grant", permissions: ["Manage Guild"] } },
      approved: by => { structure.editRole(by, role.id, { permissions: MANAGE_GUILD }); },
      rival: by => { structure.editRole(by, role.id, { permissions: both }); },
      settled: () => guild.roles.find(candidate => candidate.id === role.id)?.permissions === MANAGE_GUILD
    };
  }

  function grantsOnSameChannel(): Rivalry {
    const channel = structure.createChannel(owner, { name: freshName("canal-obisnuit") });
    const allowedTo = (id: string): boolean => recordsIn(channelById(channel.id)?.permission_overwrites)
      .some(entry => entry.id === id && (BigInt(textOf(entry.allow, "0")) & BigInt(MANAGE_ROLES)) !== 0n);
    const grant = (by: string, id: string, type: number): void => { structure.editOverwrite(by, channel.id, id, { type, allow: MANAGE_ROLES, deny: "0" }); };
    return {
      name: "permisiuni pe acelasi canal", needs: { type: "permission-grant", scope: { target: channel.id, action: "grant", permissions: ["Manage Roles"] } },
      approved: by => grant(by, plainMember, 1), rival: by => grant(by, guildId, 0),
      settled: () => allowedTo(plainMember) && !allowedTo(guildId)
    };
  }

  function editsOfSameWebhook(): Rivalry {
    const channel = pick(ordinaryChannels());
    const hook = structure.createWebhook(owner, channel.id, { name: freshName("webhook") });
    const [firstName, secondName] = [freshName("webhook"), freshName("webhook")];
    return {
      name: "acelasi webhook redenumit", needs: { type: "webhook", scope: { target: textOf(hook.id), action: "update" } },
      approved: by => { structure.editWebhook(by, textOf(hook.id), { name: firstName }); },
      rival: by => { structure.editWebhook(by, textOf(hook.id), { name: secondName }); },
      settled: () => hook.name !== secondName
    };
  }

  async function runRivals(): Promise<void> {
    const [approved, rival] = firstTwo([...moderators].sort(() => random() - 0.5));
    const rivalry = pick([grantsOnSameRole, grantsOnSameChannel, editsOfSameWebhook])();
    await guarded.settled();
    guarded.passTime(90_000);
    await guarded.approve(rivalry.needs.type, approved.id, rivalry.needs.scope);
    simulation.startRecording();
    rivalry.approved(approved.id);
    rivalry.rival(rival.id);
    await guarded.settled();
    const step = `doi autori deodata: ${rivalry.name}`;
    if (!holds(approved)) report(step, "cel cu aprobare si-a pierdut rolul");
    if (holds(rival)) report(step, "cel fara aprobare nu a fost sanctionat");
    if (!rivalry.settled()) report(step, "nu a ramas doar schimbarea aprobata");
    await returnRoles();
    await guarded.forgetApprovals();
    guarded.passTime(90_000);
  }

  async function runWebhookMove(): Promise<void> {
    const [from, to] = firstTwo([...ordinaryChannels()].sort(() => random() - 0.5));
    const hook = structure.createWebhook(owner, from.id, { name: freshName("webhook") });
    await guarded.settled();
    guarded.passTime(90_000);
    const mover = pick(moderators);
    const byOwner = random() < 0.5;
    simulation.startRecording();
    structure.editWebhook(byOwner ? owner : mover.id, textOf(hook.id), { channel_id: to.id });
    await guarded.settled();
    const isIn = (channel: Item): boolean => structure.webhooks(channel.id).some(candidate => candidate.name === hook.name);
    if (holds(mover) !== byOwner) report("webhook mutat in alt canal", byOwner ? "un om nevinovat si-a pierdut rolul" : "autorul nu a fost sanctionat");
    if (isIn(to) !== byOwner || isIn(from) === byOwner) report("webhook mutat in alt canal", byOwner ? "mutarea ownerului a fost anulata" : "webhook-ul nu a fost pus la loc");
    await returnRoles();
    guarded.passTime(90_000);
  }

  function editsOfProtected(kind: "channel" | "role", id: string) {
    const item = (): Item | undefined => kind === "channel" ? channelById(id) : guild.roles.find(role => role.id === id);
    const edit = (by: string, fields: Record<string, unknown>): void => {
      if (kind === "channel") structure.editChannel(by, id, fields); else structure.editRole(by, id, fields);
    };
    const setting = (action: string | null, field: string, value: unknown) => {
      const initial = item()?.[field];
      return { action, make: (by: string) => { edit(by, { [field]: value }); }, holdsNew: () => item()?.[field] === value, holdsOld: () => item()?.[field] === initial };
    };
    const name = setting("rename", "name", freshName(`${kind}-doi-autori`));
    if (kind === "role") return [name, setting("permissions", "permissions", SEND_MESSAGES), setting(null, "color", 1000)];
    const denied = (): boolean => recordsIn(channelById(id)?.permission_overwrites).some(entry => entry.id === guildId && entry.deny === SEND_MESSAGES);
    return [
      name, setting(null, "topic", freshName("descriere")), setting("move", "parent_id", structure.createChannel(owner, { name: freshName("categorie-doi-autori"), type: CATEGORY }).id),
      { action: "permissions", make: (by: string) => { structure.editOverwrite(by, id, guildId, { type: 0, allow: "0", deny: SEND_MESSAGES }); }, holdsNew: denied, holdsOld: () => !denied() }
    ];
  }

  async function runOnDifferentSettings(): Promise<void> {
    const kind = pick(["channel", "role"] as const);
    const resource = kind === "channel" ? structure.createChannel(owner, { name: freshName("canal-doi-autori") }) : structure.createRole(owner, { name: freshName("rol-doi-autori") });
    const edits = editsOfProtected(kind, resource.id);
    await guarded.settled();
    await runOwnerCommand(simulation, "protected-resource", { action: "add", type: kind, target: resource.id });
    guarded.passTime(90_000);
    const [entitled, rival] = firstTwo([...moderators].sort(() => random() - 0.5));
    const refused = pick(edits.filter(edit => edit.action !== null));
    const permitted = pick(edits.filter(edit => edit !== refused));
    const by = random() < 0.5 ? owner : entitled.id;
    if (by !== owner && permitted.action) await guarded.approve("protected-resource-change", by, { target: resource.id, action: permitted.action });
    simulation.startRecording();
    const steps = [() => { permitted.make(by); }, () => { refused.make(rival.id); }];
    for (const step of random() < 0.5 ? steps : steps.reverse()) step();
    await guarded.settled();
    const about = `doua setari deodata pe aceeasi resursa protejata (${kind}: permis ${permitted.action ?? "liber"}, refuzat ${requiredText(refused.action)})`;
    if (!permitted.holdsNew()) report(about, "schimbarea permisa a fost anulata");
    if (!refused.holdsOld()) report(about, "schimbarea interzisa a ramas");
    if (!holds(entitled)) report(about, "un om nevinovat si-a pierdut rolul");
    if (holds(rival)) report(about, "cel fara aprobare nu a fost sanctionat");
    await returnRoles();
    await guarded.forgetApprovals();
    if (kind === "channel") structure.deleteChannel(owner, resource.id); else structure.deleteRole(owner, resource.id);
    await guarded.settled();
    guarded.passTime(90_000);
  }

  await runOwnerCommand(simulation, "set permission-request-channel", { canal: SIMULATED_IDS.channel });
  await runOwnerCommand(simulation, "start moderation-guard", {});
  structure.deliverAudit(() => pick(["before", "after", "late"]));
  simulation.delayAnswers(() => Math.random() < 0.5 ? 0 : 1 + Math.floor(Math.random() * SLOWEST_ANSWER_MS));
  for (let action = 0; action < plan.actions && found.size === 0; action += 1) {
    await prepareServer();
    const kind = random();
    if (kind < 0.04) await runAgainstEachOther();
    else if (kind < 0.1) await runRivals();
    else if (kind < 0.12) await runWebhookMove();
    else if (kind < 0.18) await runOnDifferentSettings();
    else if (kind < 0.3) await runDuringTrouble();
    else await runTogether();
    await returnRoles();
    guarded.passTime(3_000 + Math.floor(random() * 90_000));
  }
  await guarded.finished();
  return [...found.values()];
}
