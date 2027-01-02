import { sameKnownId } from "../../shared/knownIds.js";
import { overwritesById } from "../resource-state/permissionChange.js";
import { type FailureLog } from "../../shared/failureLog.js";
import { AuditLogEvent } from "discord.js";

import { newValueOf, readAuditEntries, sameAuditValue, type AuditEntry } from "../../shared/auditLogReading.js";
import { AUTHOR_RETRY_DELAYS_MS, madeWithinWindow } from "../../shared/changeAuthor.js";
import { identifierAt } from "../../shared/discordGuildReading.js";
import { recordOf } from "../../shared/unknownValues.js";
import { waitFor } from "../../shared/wait.js";
import type { ProtectedOverwrite, ProtectedResourceSnapshot } from "../resource-state/resourceState.js";

type ScalarField = "name" | "parentId" | "topic" | "nsfw" | "rateLimitPerUser" | "bitrate" | "userLimit" | "channelType" | "permissions" | "color" | "hoist" | "mentionable";

interface ChangePart {
  provenBy: (entry: AuditEntry) => boolean;
  keep: (state: ProtectedResourceSnapshot) => ProtectedResourceSnapshot;
}

interface ChangeSearch {
  guild: unknown;
  ownerId: string | null;
  resourceId: string;
  at: number;
  wait?: (milliseconds: number) => Promise<void>;
  failures: FailureLog;
}

const AUDIT_KEYS: Record<ScalarField, string> = {
  name: "name", parentId: "parent_id", topic: "topic", nsfw: "nsfw", rateLimitPerUser: "rate_limit_per_user", bitrate: "bitrate", userLimit: "user_limit",
  channelType: "type", permissions: "permissions", color: "color", hoist: "hoist", mentionable: "mentionable"
};
const CHANNEL_FIELDS: readonly ScalarField[] = ["name", "parentId", "topic", "nsfw", "rateLimitPerUser", "bitrate", "userLimit", "channelType"];
const ROLE_FIELDS: readonly ScalarField[] = ["name", "permissions", "color", "hoist", "mentionable"];
const UPDATE_EVENTS = {
  channel: [AuditLogEvent.ChannelUpdate, AuditLogEvent.ChannelOverwriteCreate, AuditLogEvent.ChannelOverwriteUpdate, AuditLogEvent.ChannelOverwriteDelete],
  role: [AuditLogEvent.RoleUpdate]
} as const;
const WHOLE_RESOURCE_EVENTS = {
  channel: { created: AuditLogEvent.ChannelCreate, deleted: AuditLogEvent.ChannelDelete },
  role: { created: AuditLogEvent.RoleCreate, deleted: AuditLogEvent.RoleDelete }
} as const;

function newValue(entry: AuditEntry, key: string): { value: unknown } | null {
  const colors = key === "color" ? newValueOf(entry, "colors") : null;
  return newValueOf(entry, key) ?? (colors ? { value: recordOf(colors.value).primary_color } : null);
}

function withField<Field extends ScalarField>(state: ProtectedResourceSnapshot, field: Field, value: ProtectedResourceSnapshot[Field]): ProtectedResourceSnapshot {
  const next = { ...state };
  next[field] = value;
  return next;
}

function scalarPart(field: ScalarField, after: ProtectedResourceSnapshot): ChangePart {
  return {
    provenBy(entry) {
      const set = newValue(entry, AUDIT_KEYS[field]);
      return set !== null && sameAuditValue(set.value, after[field]);
    },
    keep: state => withField(state, field, after[field])
  };
}

function overwritePart(id: string, before: ProtectedOverwrite | undefined, after: ProtectedOverwrite | undefined): ChangePart {
  const sets = (entry: AuditEntry, key: "allow" | "deny"): boolean => {
    const set = newValue(entry, key);
    return set ? after !== undefined && sameAuditValue(set.value, after[key]) : (before?.[key] ?? "0") === after?.[key];
  };
  return {
    provenBy: entry => entry.overwriteId === id
      && (after ? entry.type !== AuditLogEvent.ChannelOverwriteDelete && sets(entry, "allow") && sets(entry, "deny") : entry.type === AuditLogEvent.ChannelOverwriteDelete),
    keep: state => ({
      ...state,
      overwrites: [...state.overwrites.filter(entry => entry.id !== id), ...(after ? [after] : [])].sort((left, right) => left.id.localeCompare(right.id))
    })
  };
}

function changedParts(kind: "channel" | "role", before: ProtectedResourceSnapshot, after: ProtectedResourceSnapshot): ChangePart[] {
  const fields = kind === "channel" ? CHANNEL_FIELDS : ROLE_FIELDS;
  const [previous, next] = [overwritesById(before.overwrites), overwritesById(after.overwrites)];
  const overwriteIds = [...new Set([...previous.keys(), ...next.keys()])].filter(id => {
    const [old, current] = [previous.get(id), next.get(id)];
    return old?.allow !== current?.allow || old?.deny !== current?.deny;
  });
  return [
    ...fields.filter(field => before[field] !== after[field]).map(field => scalarPart(field, after)),
    ...overwriteIds.map(id => overwritePart(id, previous.get(id), next.get(id)))
  ];
}

async function collectEntries(
  { guild, at, failures, wait = waitFor }: ChangeSearch,
  types: readonly number[],
  concerns: (entry: AuditEntry) => boolean,
  enough: (entries: readonly AuditEntry[]) => boolean
): Promise<readonly AuditEntry[]> {
  const found = new Map<string | null, AuditEntry>();
  for (const delay of AUTHOR_RETRY_DELAYS_MS) {
    if (delay > 0) await wait(delay);
    const entries = await readAuditEntries(guild, types, at, entry => madeWithinWindow(entry, at) && concerns(entry)).catch(failures.instead("readAuditEntries", [], identifierAt(guild, "id")));
    for (const entry of entries) found.set(entry.id, entry);
    if (enough([...found.values()])) break;
  }
  return [...found.values()];
}

export async function partMadeByOwner(
  search: ChangeSearch,
  kind: "channel" | "role",
  before: ProtectedResourceSnapshot,
  after: ProtectedResourceSnapshot
): Promise<ProtectedResourceSnapshot | null> {
  const parts = changedParts(kind, before, after);
  if (parts.length === 0) return null;
  const entries = await collectEntries(search, UPDATE_EVENTS[kind],
    entry => entry.targetId === search.resourceId && parts.some(part => part.provenBy(entry)),
    known => parts.every(part => known.some(entry => part.provenBy(entry))));
  const byOwner = entries.filter(entry => sameKnownId(entry.executorId, search.ownerId));
  const proven = parts.filter(part => byOwner.some(entry => part.provenBy(entry)));
  return proven.length > 0 ? proven.reduce((state, part) => part.keep(state), before) : null;
}

export async function madeByOwner(search: ChangeSearch, kind: "channel" | "role", action: "created" | "deleted"): Promise<boolean> {
  const entries = await collectEntries(search, [WHOLE_RESOURCE_EVENTS[kind][action]], entry => entry.targetId === search.resourceId, known => known.length > 0);
  return entries.some(entry => sameKnownId(entry.executorId, search.ownerId));
}

export async function webhooksDeletedByOwner(search: ChangeSearch): Promise<string[]> {
  const entries = await collectEntries(search, [AuditLogEvent.WebhookDelete], entry => entry.webhookChannelId === search.resourceId, () => false);
  return entries.flatMap(entry => sameKnownId(entry.executorId, search.ownerId) && entry.targetId ? [entry.targetId] : []);
}
