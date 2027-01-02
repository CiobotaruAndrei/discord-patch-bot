import { AuditLogEvent, PermissionFlagsBits } from "discord.js";

import { timeNow } from "../../shared/clock.js";
import { listOf, recordOf, recordsIn, textOf } from "../../shared/unknownValues.js";
import { afterProcessStops } from "./simulatedProcess.js";
import { SIMULATED_IDS, simulatedMember, simulatedRole, simulatedUser, type SimulatedGuild, type SimulatedMember } from "./simulatedGuild.js";
import { requiredNumber, requiredText } from "../requiredValues.js";

type Payload = Record<string, unknown>;
type Deliver = (type: string, data: Payload) => void;
type AuditDelivery = "before" | "after" | "late";

interface AuditRecord {
  type: AuditLogEvent;
  by: string;
  target: string;
  changes?: readonly Payload[];
  options?: Payload;
  reason?: string | null;
}

export interface SimulatedStructure {
  connect: (deliver: Deliver) => void;
  deliverAudit: (choose: () => AuditDelivery) => void;
  auditLog: (type: number | null) => readonly Payload[];
  createChannel: (by: string, data: Payload, reason?: string | null) => Payload & { id: string };
  editChannel: (by: string, id: string, data: Payload, reason?: string | null) => Payload | null;
  deleteChannel: (by: string, id: string, reason?: string | null) => Payload | null;
  editOverwrite: (by: string, channelId: string, targetId: string, overwrite: Payload | null, reason?: string | null) => boolean;
  moveChannels: (by: string, moves: readonly Payload[], reason?: string | null) => void;
  createRole: (by: string, data: Payload, reason?: string | null, managed?: boolean) => Payload & { id: string };
  editRole: (by: string, id: string, data: Payload, reason?: string | null) => Payload | null;
  deleteRole: (by: string, id: string, reason?: string | null) => boolean;
  moveRoles: (by: string, moves: readonly Payload[], reason?: string | null) => void;
  editMember: (by: string, id: string, data: Payload, reason?: string | null) => Payload | null;
  announceMember: (member: SimulatedMember) => void;
  addBot: (by: string, id: string, permissions: string) => void;
  removeMember: (by: string | null, id: string, reason?: string | null) => boolean;
  banMember: (by: string, id: string, reason?: string | null) => void;
  administrates: (id: string) => boolean;
  webhooks: (channelId: string | null) => readonly Payload[];
  createWebhook: (by: string, channelId: string, data: Payload, reason?: string | null) => Payload & { id: string };
  editWebhook: (by: string, id: string, data: Payload, reason?: string | null) => Payload | null;
  deleteWebhook: (by: string, id: string, reason?: string | null) => boolean;
  lateDeliveries: () => Promise<void>;
}

const DISCORD_EPOCH_MS = 1_420_070_400_000;
const LATE_DELIVERY_MS = 25;
const KEPT_ENTRIES = 300;
const PERMANENT_MEMBERS: ReadonlySet<string> = new Set(Object.values(SIMULATED_IDS));

const colorOf = (data: Payload): unknown => recordOf(data.colors).primary_color ?? data.color;
const positionOf = (item: Payload): number => requiredNumber(item.position ?? 0);
const same = (left: unknown, right: unknown): boolean => JSON.stringify(left ?? null) === JSON.stringify(right ?? null);

function changesBetween(before: Payload, after: Payload): Payload[] {
  return Object.keys(after).filter(key => !same(before[key], after[key])).map(key => ({ key, old_value: before[key], new_value: after[key] }));
}

export function createSimulatedStructure(guild: SimulatedGuild, nextId: () => string): SimulatedStructure {
  const log: Payload[] = [];
  const hooks: (Payload & { id: string; channel_id: string })[] = [];
  const late = new Set<Promise<void>>();
  let deliver: Deliver = () => undefined;
  let chooseAuditDelivery: () => AuditDelivery = () => "before";
  let entrySequence = 0n;

  const channelById = (id: string) => guild.channels.find(channel => channel.id === id);
  const roleById = (id: string) => guild.roles.find(role => role.id === id);
  const memberById = (id: string) => guild.members.find(member => member.user.id === id);
  const send = (type: string, data: Payload): void => deliver(type, structuredClone({ ...data, guild_id: SIMULATED_IDS.guild }));
  const channelChanged = (channel: Payload): void => send("CHANNEL_UPDATE", channel);
  const roleChanged = (role: Payload): void => send("GUILD_ROLE_UPDATE", { role });

  function audited(records: readonly AuditRecord[], announce: () => void): void {
    const entries = records.map(({ type, by, target, changes = [], options, reason }) => {
      entrySequence = (entrySequence + 1n) % 4_000_000n;
      return {
        id: String((BigInt(timeNow() - DISCORD_EPOCH_MS) << 22n) + entrySequence), action_type: Number(type), user_id: by, target_id: target,
        changes: [...changes], ...(options ? { options } : {}), ...(reason ? { reason } : {})
      };
    });
    log.unshift(...[...entries].reverse());
    log.length = Math.min(log.length, KEPT_ENTRIES);
    const announceEntries = (): void => { for (const entry of entries) send("GUILD_AUDIT_LOG_ENTRY_CREATE", entry); };
    const delivery = chooseAuditDelivery();
    if (delivery === "before") announceEntries();
    announce();
    if (delivery === "after") announceEntries();
    if (delivery !== "late") return;
    const waiting = new Promise<void>(resolve => setTimeout(() => { afterProcessStops(announceEntries); resolve(); }, LATE_DELIVERY_MS)).finally(() => late.delete(waiting));
    late.add(waiting);
  }

  function shiftFrom(items: readonly Payload[], position: number, by: number, moved: Payload): Payload[] {
    const shifted = items.filter(item => item !== moved && positionOf(item) >= position && positionOf(item) > 0);
    for (const item of shifted) item.position = positionOf(item) + by;
    return shifted;
  }

  function moveOne(items: readonly Payload[], id: string, position: number): { moved: Payload; before: number; shifted: Payload[] } | null {
    const moved = items.find(item => item.id === id);
    if (!moved || positionOf(moved) === position) return null;
    const before = positionOf(moved);
    const shifted = shiftFrom(items, before + 1, -1, moved).concat(shiftFrom(items, position, 1, moved));
    moved.position = position;
    return { moved, before, shifted: [...new Set(shifted)] };
  }

  function overwriteRecords(by: string, channelId: string, before: readonly Payload[], after: readonly Payload[], reason: string | null): AuditRecord[] {
    const records: AuditRecord[] = [];
    const changed = (overwrite: Payload, type: AuditLogEvent, old: Payload | undefined): AuditRecord => ({
      type, by, target: channelId, reason, options: { id: overwrite.id, type: requiredText(overwrite.type), role_name: "rol" },
      changes: changesBetween({ allow: old?.allow, deny: old?.deny }, { allow: overwrite.allow, deny: overwrite.deny })
    });
    for (const overwrite of after) {
      const old = before.find(candidate => candidate.id === overwrite.id);
      if (!old) records.push(changed(overwrite, AuditLogEvent.ChannelOverwriteCreate, old));
      else if (!same([old.allow, old.deny], [overwrite.allow, overwrite.deny])) records.push(changed(overwrite, AuditLogEvent.ChannelOverwriteUpdate, old));
    }
    for (const old of before) {
      if (!after.some(candidate => candidate.id === old.id)) records.push(changed(old, AuditLogEvent.ChannelOverwriteDelete, old));
    }
    return records;
  }

  const overwriteOf = (raw: Payload): Payload => ({ id: raw.id, type: requiredNumber(raw.type ?? 0), allow: requiredText(raw.allow ?? "0"), deny: requiredText(raw.deny ?? "0") });

  function editChannel(by: string, id: string, data: Payload, reason: string | null = null): Payload | null {
    const channel = channelById(id);
    if (!channel) return null;
    const { permission_overwrites: overwrites, ...fields } = data;
    const before = structuredClone(channel);
    const records: AuditRecord[] = [];
    const changes = changesBetween(before, fields);
    if (changes.length > 0) records.push({ type: AuditLogEvent.ChannelUpdate, by, target: id, changes, reason });
    if (Array.isArray(overwrites)) {
      const after = recordsIn(overwrites).map(overwriteOf);
      records.push(...overwriteRecords(by, id, recordsIn(before.permission_overwrites), after, reason));
      channel.permission_overwrites = after;
    }
    for (const { key, new_value: value } of changes) channel[textOf(key)] = value;
    if (records.length > 0) audited(records, () => channelChanged(channel));
    return channel;
  }

  function deleteRoleWith(by: string, id: string, reason: string | null): boolean {
    const role = roleById(id);
    if (!role) return false;
    guild.roles.splice(guild.roles.indexOf(role), 1);
    for (const member of guild.members) {
      if (Array.isArray(member.roles)) member.roles = member.roles.filter(roleId => roleId !== id);
    }
    const shifted = shiftFrom(guild.roles, positionOf(role), -1, role);
    audited([{ type: AuditLogEvent.RoleDelete, by, target: id, changes: changesBetween({}, { name: role.name }), reason }], () => {
      send("GUILD_ROLE_DELETE", { role_id: id });
      for (const neighbour of shifted) roleChanged(neighbour);
    });
    return true;
  }

  function createRole(by: string, data: Payload, reason: string | null = null, managed = false): Payload & { id: string } {
    const [name, permissions] = [textOf(data.name, "new role"), requiredText(data.permissions ?? "0")];
    const role = { ...simulatedRole(nextId(), name, permissions, 1, managed), color: colorOf(data) ?? 0, hoist: data.hoist === true, mentionable: data.mentionable === true };
    const shifted = shiftFrom(guild.roles, 1, 1, role);
    guild.roles.push(role);
    audited([{ type: AuditLogEvent.RoleCreate, by, target: role.id, changes: changesBetween({}, { name, permissions }), reason }], () => {
      send("GUILD_ROLE_CREATE", { role });
      for (const neighbour of shifted) roleChanged(neighbour);
    });
    return role;
  }

  function placeAll(items: readonly Payload[], moves: readonly Payload[], type: AuditLogEvent, by: string, reason: string | null, announce: (item: Payload) => void): void {
    const placed = moves.flatMap(move => {
      const item = items.find(candidate => candidate.id === move.id);
      const before = item ? positionOf(item) : null;
      if (!item || before === null || typeof move.position !== "number" || before === move.position) return [];
      item.position = move.position;
      return [{ item, before, after: move.position }];
    });
    const [furthest] = [...placed].sort((left, right) => Math.abs(right.after - right.before) - Math.abs(left.after - left.before));
    if (!furthest) return;
    audited([{ type, by, target: textOf(furthest.item.id), changes: [{ key: "position", old_value: furthest.before, new_value: furthest.after }], reason }], () => {
      for (const { item } of placed) announce(item);
    });
  }

  function moveAll(items: readonly Payload[], moves: readonly Payload[], type: AuditLogEvent, by: string, reason: string | null, announce: (item: Payload) => void): void {
    if (moves.length > 1) {
      placeAll(items, moves, type, by, reason, announce);
      return;
    }
    for (const move of moves) {
      if (move.position === undefined || move.position === null) continue;
      const result = moveOne(items, textOf(move.id), requiredNumber(move.position));
      if (!result) continue;
      const { moved, before, shifted } = result;
      audited([{ type, by, target: textOf(moved.id), changes: [{ key: "position", old_value: before, new_value: moved.position }], reason }], () => {
        announce(moved);
        for (const neighbour of shifted) announce(neighbour);
      });
    }
  }

  function memberChanged(member: SimulatedMember): void {
    send("GUILD_MEMBER_UPDATE", member);
  }

  function webhookRecord(type: AuditLogEvent, by: string, hook: Payload, changes: readonly Payload[], reason: string | null): void {
    audited([{ type, by, target: textOf(hook.id), changes, reason }], () => send("WEBHOOKS_UPDATE", { channel_id: hook.channel_id }));
  }

  function leave(id: string, announce: (member: SimulatedMember, leaving: () => void) => void): boolean {
    const member = memberById(id);
    if (!member) return false;
    if (PERMANENT_MEMBERS.has(id)) return true;
    guild.members.splice(guild.members.indexOf(member), 1);
    announce(member, () => send("GUILD_MEMBER_REMOVE", { user: member.user }));
    const own = guild.roles.find(role => recordOf(role.tags).bot_id === id);
    if (own) deleteRoleWith(id, own.id, null);
    return true;
  }

  return {
    connect(next) { deliver = next; },
    deliverAudit(choose) { chooseAuditDelivery = choose; },
    auditLog: type => log.filter(entry => type === null || entry.action_type === type),
    createChannel(by, data, reason = null) {
      const lowest = Math.max(-1, ...guild.channels.map(positionOf));
      const channel = {
        topic: null, nsfw: false, rate_limit_per_user: 0, last_message_id: null, ...data, id: nextId(), type: typeof data.type === "number" ? data.type : 0,
        guild_id: SIMULATED_IDS.guild, parent_id: data.parent_id ?? null, position: requiredNumber(data.position ?? lowest + 1), permission_overwrites: recordsIn(data.permission_overwrites).map(overwriteOf)
      };
      guild.channels.push(channel);
      audited([{ type: AuditLogEvent.ChannelCreate, by, target: channel.id, changes: changesBetween({}, { name: textOf(recordOf(data).name), type: channel.type }), reason }], () => send("CHANNEL_CREATE", channel));
      return channel;
    },
    editChannel,
    deleteChannel(by, id, reason = null) {
      const channel = channelById(id);
      if (!channel) return null;
      guild.channels.splice(guild.channels.indexOf(channel), 1);
      for (const hook of hooks.filter(candidate => candidate.channel_id === id)) hooks.splice(hooks.indexOf(hook), 1);
      const children = guild.channels.filter(candidate => candidate.parent_id === id);
      for (const child of children) child.parent_id = null;
      audited([{ type: AuditLogEvent.ChannelDelete, by, target: id, changes: changesBetween({}, { name: channel.name }), reason }], () => {
        for (const child of children) channelChanged(child);
        send("CHANNEL_DELETE", channel);
      });
      return channel;
    },
    editOverwrite(by, channelId, targetId, overwrite, reason = null) {
      const channel = channelById(channelId);
      if (!channel) return false;
      const others = recordsIn(channel.permission_overwrites).filter(candidate => candidate.id !== targetId);
      editChannel(by, channelId, { permission_overwrites: overwrite ? [...others, { ...overwrite, id: targetId }] : others }, reason);
      return true;
    },
    moveChannels(by, moves, reason = null) {
      for (const move of moves) {
        if (move.parent_id !== undefined) editChannel(by, textOf(move.id), { parent_id: move.parent_id }, reason);
      }
      moveAll(guild.channels, moves, AuditLogEvent.ChannelUpdate, by, reason, channelChanged);
    },
    createRole,
    editRole(by, id, data, reason = null) {
      const role = roleById(id);
      if (!role) return null;
      const { colors: _colors, ...fields } = data;
      const color = colorOf(data);
      const changes = changesBetween(structuredClone(role), color === undefined ? fields : { ...fields, color });
      for (const { key, new_value: value } of changes) role[textOf(key)] = value;
      if (changes.length > 0) audited([{ type: AuditLogEvent.RoleUpdate, by, target: id, changes, reason }], () => roleChanged(role));
      return role;
    },
    deleteRole: (by, id, reason = null) => deleteRoleWith(by, id, reason),
    moveRoles: (by, moves, reason = null) => moveAll(guild.roles, moves, AuditLogEvent.RoleUpdate, by, reason, roleChanged),
    editMember(by, id, { roles, ...fields }, reason = null) {
      const member = memberById(id);
      if (!member) return null;
      const records: AuditRecord[] = [];
      const changes = changesBetween(structuredClone(member), fields);
      for (const { key, new_value: value } of changes) member[textOf(key)] = value;
      if (changes.length > 0) records.push({ type: AuditLogEvent.MemberUpdate, by, target: id, changes, reason });
      if (Array.isArray(roles) && Array.isArray(member.roles)) {
        const [before, after] = [member.roles, roles.filter(roleId => roleId !== SIMULATED_IDS.guild)];
        const named = (roleId: unknown): Payload => ({ id: roleId, name: roleById(requiredText(roleId))?.name ?? "rol" });
        const added = after.filter(roleId => !before.includes(roleId)).map(named);
        const removed = before.filter(roleId => !after.includes(roleId)).map(named);
        const roleChanges = [...(added.length ? [{ key: "$add", new_value: added }] : []), ...(removed.length ? [{ key: "$remove", new_value: removed }] : [])];
        member.roles = after;
        if (roleChanges.length > 0) records.push({ type: AuditLogEvent.MemberRoleUpdate, by, target: id, changes: roleChanges, reason });
      }
      if (records.length > 0) audited(records, () => memberChanged(member));
      return member;
    },
    announceMember: member => send("GUILD_MEMBER_ADD", member),
    addBot(by, id, permissions) {
      const role = createRole(by, { name: `bot-${id}`, permissions }, null, true);
      role.tags = { bot_id: id };
      const member = simulatedMember(id, `bot-${id}`, permissions, [role.id], true);
      guild.members.push(member);
      audited([{ type: AuditLogEvent.BotAdd, by, target: id }], () => send("GUILD_MEMBER_ADD", member));
    },
    removeMember(by, id, reason = null) {
      return leave(id, (_member, leaving) => {
        if (by) audited([{ type: AuditLogEvent.MemberKick, by, target: id, reason }], leaving);
        else leaving();
      });
    },
    banMember(by, id, reason = null) {
      leave(id, (member, leaving) => audited([{ type: AuditLogEvent.MemberBanAdd, by, target: id, reason }], () => {
        leaving();
        send("GUILD_BAN_ADD", { user: member.user });
      }));
    },
    administrates: id => id === SIMULATED_IDS.owner || guild.roles.some(role =>
      listOf(memberById(id)?.roles).includes(role.id) && (BigInt(requiredText(role.permissions)) & PermissionFlagsBits.Administrator) !== 0n),
    webhooks: channelId => hooks.filter(hook => channelId === null || hook.channel_id === channelId),
    createWebhook(by, channelId, data, reason = null) {
      const id = nextId();
      const hook = { id, type: 1, channel_id: channelId, guild_id: SIMULATED_IDS.guild, name: textOf(data.name, "webhook"), avatar: null, token: `simulat${id}`, application_id: null, user: memberById(by)?.user ?? simulatedUser(by, "autor") };
      hooks.push(hook);
      webhookRecord(AuditLogEvent.WebhookCreate, by, hook, changesBetween({}, { name: hook.name, channel_id: channelId, type: 1 }), reason);
      return hook;
    },
    editWebhook(by, id, data, reason = null) {
      const hook = hooks.find(candidate => candidate.id === id);
      if (!hook) return null;
      const from = hook.channel_id;
      const changes = changesBetween({ name: hook.name, channel_id: from }, { name: data.name ?? hook.name, channel_id: data.channel_id ?? from });
      hook.name = textOf(data.name, textOf(hook.name));
      hook.channel_id = textOf(data.channel_id, from);
      if (changes.length > 0) webhookRecord(AuditLogEvent.WebhookUpdate, by, hook, changes, reason);
      if (hook.channel_id !== from) send("WEBHOOKS_UPDATE", { channel_id: from });
      return hook;
    },
    deleteWebhook(by, id, reason = null) {
      const hook = hooks.find(candidate => candidate.id === id);
      if (!hook) return false;
      hooks.splice(hooks.indexOf(hook), 1);
      webhookRecord(AuditLogEvent.WebhookDelete, by, hook, [{ key: "name", old_value: hook.name }, { key: "channel_id", old_value: hook.channel_id }], reason);
      return true;
    },
    async lateDeliveries() { while (late.size > 0) await Promise.all(late); }
  };
}
