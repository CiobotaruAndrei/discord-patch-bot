import { ApplicationCommandOptionType } from "discord.js";
import { listOf, recordOf, recordsIn, textOf } from "../../shared/unknownValues.js";
import { SIMULATED_IDS, type SimulatedGuild } from "./simulatedGuild.js";
import { itemAt } from "../itemAt.js";
import { requiredNumber, requiredText } from "../requiredValues.js";

type Payload = Record<string, unknown>;
type OptionValue = string | number | boolean;

export interface OptionDefinition {
  name: string;
  type: number;
  required: boolean;
  choices: readonly OptionValue[];
  channelTypes: readonly unknown[];
  minValue: number | null;
  maxValue: number | null;
  minLength: number;
  maxLength: number;
}

export interface ResolvedOptions {
  users: Payload;
  members: Payload;
  channels: Payload;
  roles: Payload;
  attachments: Payload;
}

const ids = SIMULATED_IDS;
const EVERYDAY_VALUES: Readonly<Record<string, OptionValue>> = {
  joc: "dbd", game: "dbd", durata: "10m", duration: "1h", name: "proba", canal: "UCxxxxxxxxxxxxxxxxxxxxxx", start: "2026-12-01", text: "Salut {game}",
  alias: "dbdx", reclama: "https://discord.gg/abcdef", server: ids.guild, word: "trailer", stores: "steam,epic", id: "000000000000000000000000",
  command: "ping", "release-date": "2027-03-01", "preorder-price": "59.99", target: `<#${ids.channel}>`, action: "add", ora: 9,
  "fus-orar": "Europe/Bucharest", discord: ids.channel, "incident-id": "nimic", amount: 5, permissions: "ManageRoles", bot: ids.otherBot,
  window: "30s", "raid-window": "30s", "raid-duration": "30s", lockdown: "30s"
};

const VALUES_OF_COMMAND: Readonly<Record<string, OptionValue>> = {
  "admin-command-access list.command": "ban",
  "delete admin-command-access.command": "ban",
  "set admin-command-access.command": "ban",
  "template set.command": "latest reduceri",
  "template reset.command": "latest reduceri",
  "template status.command": "latest reduceri",
  "notification preview.command": "latest reduceri",
  "protected-resource.target": ids.channel,
  "protected-resource.type": "channel",
  "permission-request.target": ids.target,
  "permission-request.action": "grant",
  "permission-request.type": "permission-grant",
  "set stores.value": "steam,epic",
  "bot-log older.period": "zi",
  "server-log older.period": "zi",
  "ad request.durata": "1h"
};

export function optionDefinition(raw: Payload): OptionDefinition {
  return {
    name: textOf(raw.name), type: requiredNumber(raw.type), required: raw.required === true,
    choices: recordsIn(raw.choices).map(choice => typeof choice.value === "number" ? choice.value : requiredText(choice.value)),
    channelTypes: listOf(raw.channel_types),
    minValue: typeof raw.min_value === "number" ? raw.min_value : null,
    maxValue: typeof raw.max_value === "number" ? raw.max_value : null,
    minLength: requiredNumber(raw.min_length ?? 0), maxLength: requiredNumber(raw.max_length ?? 6000)
  };
}

export function noResolvedOptions(): ResolvedOptions {
  return { users: {}, members: {}, channels: {}, roles: {}, attachments: {} };
}

export function resolveUser(guild: SimulatedGuild, resolved: ResolvedOptions, id: string): string {
  const { user, ...member } = guild.members.find(candidate => candidate.user.id === id) ?? itemAt(guild.members, 0);
  resolved.users[user.id] = user;
  resolved.members[user.id] = member;
  return user.id;
}

export function resolveChannel(guild: SimulatedGuild, resolved: ResolvedOptions, id: string): string {
  resolved.channels[id] = { ...recordOf(guild.channels.find(channel => channel.id === id)), permissions: "8" };
  return id;
}

export function resolveRole(guild: SimulatedGuild, resolved: ResolvedOptions, id: string): string {
  resolved.roles[id] = guild.roles.find(role => role.id === id);
  return id;
}

export function resolveAttachment(resolved: ResolvedOptions): string {
  const url = "https://cdn.discordapp.com/x.png";
  resolved.attachments[ids.attachment] = { id: ids.attachment, filename: "p.png", size: 10, url, proxy_url: url, content_type: "image/png" };
  return ids.attachment;
}

export function everydayValue(path: string, option: OptionDefinition, guild: SimulatedGuild, resolved: ResolvedOptions): OptionValue {
  switch (option.type) {
    case ApplicationCommandOptionType.User: return resolveUser(guild, resolved, option.name.includes("bot") ? ids.otherBot : ids.target);
    case ApplicationCommandOptionType.Channel: return resolveChannel(guild, resolved, ids.channel);
    case ApplicationCommandOptionType.Role: return resolveRole(guild, resolved, ids.role);
    case ApplicationCommandOptionType.Attachment: return resolveAttachment(resolved);
    case ApplicationCommandOptionType.Boolean: return true;
  }
  const chosen = VALUES_OF_COMMAND[`${path}.${option.name}`] ?? option.choices[0] ?? EVERYDAY_VALUES[option.name];
  if (option.type === ApplicationCommandOptionType.String) {
    const fallback = /window|period|duration|lockdown/.test(option.name) ? "30s" : "proba";
    return String(chosen ?? fallback).slice(0, option.maxLength);
  }
  return typeof chosen === "number" ? chosen : Math.max(option.minValue ?? 1, Math.min(option.maxValue ?? 20, 20));
}
