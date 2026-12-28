"use strict";

import { PermissionFlagsBits } from "discord.js";

import { numberOrNull, recordOf, textOf, textOrNull } from "../../shared/unknownValues.js";
import { asyncMethodOf, callMethod, hasMethod, recordsInCollection } from "../../shared/objectMethods.js";
import { readAuditEntries } from "../../shared/auditLogReading.js";
import { botHighestRolePosition, everyoneRoleId, fieldAt, identifier, identifierAt } from "../../shared/discordGuildReading.js";

import { lockRaidChannel, unlockRaidChannel } from "./raidChannelLockdown.js";
import { createProtectionAlertPublisher } from "./protectionAlertPublisher.js";
import { resolveProtectionChannel } from "../../features/command-security/securityChannelResolution.js";
import { assessMuteEffect, describeMuteEffect, resolveWriteProbe } from "../../features/command-security/permissions-and-delegation/muteEffectiveness.js";

import type { WritableChannelProbe } from "../../features/command-security/permissions-and-delegation/muteEffectiveness.js";

import type { RaidGuildPort, SanctionOutcome } from "../../features/command-security/anti-raid/antiRaidIntervention.js";
import type { SanctionStep } from "../../features/command-security/anti-raid/antiRaidIncidentTypes.js";
import { ELEVATED_PERMISSION_FLAGS } from "../../features/command-security/permissions-and-delegation/elevatedPermissions.js";
import { tr } from "../../shared/language/botLanguage.js";

const PURGE_BATCH = 100;
const PURGE_MAX_PAGES = 50;
const BULK_DELETE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

function messageTimestamp(message: unknown): number {
  return numberOrNull(recordOf(message).createdTimestamp) ?? Date.now();
}

function oldestMessage(fetched: unknown): { id: string | undefined; at: number } {
  let oldest: { id: string | undefined; at: number } = { id: undefined, at: Number.POSITIVE_INFINITY };
  for (const message of recordsInCollection(fetched)) {
    const at = messageTimestamp(message);
    if (at < oldest.at) oldest = { id: textOrNull(message.id) ?? oldest.id, at };
  }
  return oldest;
}

function sizeOf(collection: unknown): number {
  return numberOrNull(recordOf(collection).size) ?? 0;
}

const BOT_ADD_AUDIT_EVENT = 28;
const BOT_ADD_WINDOW_MS = 60_000;
const BOT_ADD_RETRY_DELAYS_MS = [0, 1_000, 2_000] as const;
const TIMEOUT_CAP_MS = 28 * 24 * 3_600_000;
const RETRYABLE_CODES = new Set([500, 502, 503, 504, 429]);

type Logger = (level: string, scope: string, message: string, detail?: Record<string, unknown>) => void;

const AUDIT_WINDOW_MS = 60_000;
const UNKNOWN_MEMBER_CODE = 10007;

function errorCode(error: unknown): number | null {
  const { status, httpStatus } = recordOf(error);
  return numberOrNull(status) ?? numberOrNull(httpStatus);
}

function isUnknownChannelError(error: unknown): boolean {
  const code = numberOrNull(recordOf(error).code);
  return code === 10003 || errorCode(error) === 404;
}

function isRetryable(error: unknown): boolean {
  const code = errorCode(error);
  if (code !== null) return RETRYABLE_CODES.has(code);
  const message = error instanceof Error ? error.message : String(error);
  return /timeout|ETIMEDOUT|ECONNRESET|rate limit/i.test(message);
}

function failure(error: unknown): SanctionOutcome {
  return {
    applied: false,
    retryable: isRetryable(error),
    error: error instanceof Error ? error.message : String(error)
  };
}

export async function findRaidStructureActor(
  guild: unknown,
  resourceId: string,
  now: () => number = Date.now
): Promise<{ id: string; bot: boolean } | null> {
  const eventTime = now();
  const entries = await readAuditEntries(guild, [], eventTime, entry =>
    entry.targetId === resourceId
    && entry.executorIsBot !== null
    && entry.createdTimestamp >= eventTime - AUDIT_WINDOW_MS).catch(() => []);
  const [latest] = entries.sort((left, right) => right.createdTimestamp - left.createdTimestamp);
  return latest?.executorId ? { id: latest.executorId, bot: latest.executorIsBot === true } : null;
}

export function adaptRaidGuild(
  guild: unknown,
  guildId: string,
  readGuildSettings: (guildId: string) => Promise<{ antiRaidAlertChannelId?: string | null; permissionRequestChannelId?: string | null; lockedChannelIds?: readonly string[] } | null>,
  logger?: Logger,
  now: () => number = Date.now,
  wait: (ms: number) => Promise<void> = ms => new Promise<void>(resolve => setTimeout(resolve, ms)),
  reportUndelivered: (guildId: string, body: string, subject: string) => Promise<unknown> = async () => undefined
): RaidGuildPort {
  function channel(channelId: string): unknown {
    return callMethod(fieldAt(guild, "channels", "cache"), "get", channelId);
  }

  const publishAlert = createProtectionAlertPublisher({
    readChannelId: async id => identifier(resolveProtectionChannel("anti-raid", await readGuildSettings(id))),
    fetchChannel: async channelId => channel(channelId),
    reportUndelivered,
    logger
  });

  async function sendAlert(content: string): Promise<unknown> {
    return publishAlert(guildId, content);
  }

  async function keepAlertChannelWritable(channelId: string, edit: (...args: unknown[]) => Promise<unknown>): Promise<void> {
    const settings = await readGuildSettings(guildId).catch(() => null);
    const botId = identifierAt(fieldAt(guild, "members", "me"), "id");
    if (!botId || resolveProtectionChannel("anti-raid", settings) !== channelId) return;
    await edit(
      botId,
      { ViewChannel: true, SendMessages: true },
      { reason: tr`Anti-raid: alertele raman posibile in timpul lockdown-ului` }
    ).catch(() => undefined);
  }

  async function member(userId: string): Promise<unknown> {
    const fetchMember = asyncMethodOf(recordOf(guild).members, "fetch");
    return await fetchMember?.({ user: userId, force: true }).catch(() => null) ?? null;
  }

  function probeWritableChannels(target: unknown): WritableChannelProbe[] {
    if (!hasMethod(target, "permissionsIn")) return [];
    return recordsInCollection(fieldAt(guild, "channels", "cache")).flatMap(candidate => {
      const channelId = identifier(candidate.id);
      if (!channelId) return [];
      if (hasMethod(candidate, "isTextBased") && callMethod(candidate, "isTextBased") !== true) return [];
      const isThread = callMethod(candidate, "isThread") === true;
      const permissions = callMethod(target, "permissionsIn", candidate);
      const allows = (flag: bigint): boolean | null =>
        hasMethod(permissions, "has") ? callMethod(permissions, "has", flag) === true : null;
      return [resolveWriteProbe({
        channelId,
        isThread,
        canView: allows(PermissionFlagsBits.ViewChannel),
        canPost: allows(isThread ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages)
      })];
    });
  }

  function mutedRole(): { id: string; position: number } | null {
    for (const role of recordsInCollection(fieldAt(guild, "roles", "cache"))) {
      const name = textOf(role.name).trim().toLowerCase();
      const id = identifier(role.id);
      if (id && (name === "muted" || name === "mut")) return { id, position: numberOrNull(role.position) ?? 0 };
    }
    return null;
  }

  return {
    id: guildId,

    async lockChannel(channelId) {
      return lockRaidChannel(
        guild,
        channel(channelId),
        edit => keepAlertChannelWritable(channelId, edit),
        (message, detail) => { logger?.("WARN", "ANTI_RAID", message, { guildId, channelId, ...detail }); }
      );
    },

    async unlockChannel(channelId, previousSendMessages, previousAccess = null) {
      const settings = await readGuildSettings(guildId);
      const lockedManually = settings?.lockedChannelIds?.includes(channelId) === true;
      if (lockedManually && !previousAccess) return true;
      let target = channel(channelId);
      if (!target) {
        const fetchChannel = asyncMethodOf(fieldAt(guild, "channels"), "fetch");
        if (!fetchChannel) return false;
        try {
          target = await fetchChannel(channelId);
        } catch (error) {
          return isUnknownChannelError(error);
        }
        if (!target) return true;
      }
      try {
        return await unlockRaidChannel(guild, target, { sendMessages: previousSendMessages, access: previousAccess, lockedManually });
      } catch (error) {
        if (isUnknownChannelError(error)) return true;
        throw error;
      }
    },

    async liftMute(userId, reason) {
      const fetchMember = asyncMethodOf(recordOf(guild).members, "fetch");
      if (!fetchMember) return false;
      let target: unknown;
      try {
        target = await fetchMember({ user: userId, force: true });
      } catch (error) {
        return numberOrNull(recordOf(error).code) === UNKNOWN_MEMBER_CODE;
      }
      const role = mutedRole();
      if (role && callMethod(fieldAt(target, "roles", "cache"), "has", role.id) === true) {
        const removeRole = asyncMethodOf(recordOf(target).roles, "remove");
        if (!removeRole) return false;
        await removeRole(role.id, reason);
      }
      if (fieldAt(target, "voice", "serverMute") !== true) return true;
      const setVoiceMute = asyncMethodOf(recordOf(target).voice, "setMute");
      return setVoiceMute ? setVoiceMute(false, reason).then(() => true, () => false) : false;
    },

    async applySanction(userId: string, step: SanctionStep, durationMs: number, reason: string) {
      try {
        if (step === "ban") {
          const createBan = asyncMethodOf(recordOf(guild).bans, "create");
          if (createBan) {
            await createBan(userId, { reason });
            return { applied: true, retryable: false, error: null };
          }
          const ban = asyncMethodOf(await member(userId), "ban");
          if (!ban) return { applied: false, retryable: false, error: tr`banul nu este disponibil` };
          await ban({ reason });
          return { applied: true, retryable: false, error: null };
        }

        const target = await member(userId);
        if (!target) return { applied: false, retryable: false, error: tr`membrul nu a putut fi gasit` };

        if (step === "mute") {
          const role = mutedRole();
          const addRole = asyncMethodOf(recordOf(target).roles, "add");
          if (!role || !addRole) {
            return { applied: false, retryable: false, error: tr`nu exista un rol Muted aplicabil, deci mute-ul nu poate opri scrisul` };
          }
          const botPosition = botHighestRolePosition(guild);
          if (botPosition === null || role.position >= botPosition) {
            return { applied: false, retryable: false, error: tr`rolul Muted este peste rolul botului` };
          }
          await addRole(role.id, reason);
          await asyncMethodOf(recordOf(target).voice, "setMute")?.(true, reason).catch(() => undefined);
          const after = await member(userId);
          if (callMethod(fieldAt(after, "roles", "cache"), "has", role.id) !== true) {
            return { applied: false, retryable: true, error: tr`rolul Muted nu a ramas aplicat dupa verificare` };
          }

          const effect = assessMuteEffect(probeWritableChannels(after));
          if (effect.kind === "still-writable") {
            return { applied: false, retryable: false, error: describeMuteEffect(effect) };
          }
          if (effect.kind === "unverifiable") {
            logger?.("WARN", "ANTI_RAID", "Mute aplicat fara verificarea permisiunilor efective", {
              guildId,
              userId,
              motiv: effect.reason
            });
          }
          return { applied: true, retryable: false, error: null };
        }

        const timeout = asyncMethodOf(target, "timeout");
        if (!timeout) return { applied: false, retryable: false, error: tr`timeout-ul nu este disponibil` };
        await timeout(Math.min(durationMs, TIMEOUT_CAP_MS), reason);
        const until = numberOrNull(recordOf(await member(userId)).communicationDisabledUntilTimestamp);
        if (until === null || until <= now()) {
          return { applied: false, retryable: true, error: tr`timeout-ul nu a ramas aplicat dupa verificare` };
        }
        return { applied: true, retryable: false, error: null };
      } catch (error: unknown) {
        return failure(error);
      }
    },

    async findBotAdder(botId: string) {
      const eventTime = now();
      for (const delayMs of BOT_ADD_RETRY_DELAYS_MS) {
        if (delayMs > 0) await wait(delayMs);
        const [added] = await readAuditEntries(guild, [BOT_ADD_AUDIT_EVENT], eventTime, entry =>
          entry.targetId === botId && entry.createdTimestamp >= eventTime - BOT_ADD_WINDOW_MS && entry.executorId !== null).catch(() => []);
        if (added) return added.executorId;
      }
      return null;
    },

    async stripElevatedRoles(userId: string, reason: string) {
      const target = await member(userId);
      const botPosition = botHighestRolePosition(guild);
      const removed: string[] = [];
      const blocked: string[] = [];
      const removable: string[] = [];

      for (const role of recordsInCollection(fieldAt(target, "roles", "cache"))) {
        const roleId = identifier(role.id);
        if (!roleId || roleId === everyoneRoleId(guild)) continue;
        if (!ELEVATED_PERMISSION_FLAGS.some(flag => callMethod(role.permissions, "has", flag) === true)) continue;
        const label = textOrNull(role.name) ?? roleId;
        const position = numberOrNull(role.position) ?? 0;
        if (role.managed === true || botPosition === null || position >= botPosition) {
          blocked.push(label);
          continue;
        }
        removable.push(roleId);
        removed.push(label);
      }

      if (removable.length > 0) {
        await asyncMethodOf(recordOf(target).roles, "remove")?.(removable, reason).catch(() => {
          blocked.push(...removed);
          removed.length = 0;
        });
      }
      return { removed, blocked };
    },

    async purgeMessages(channelIds, userIds, webhookIds, since) {
      const targets = new Set(userIds);
      const webhooks = new Set(webhookIds);
      if (targets.size === 0 && webhooks.size === 0) return { deleted: 0, unreachable: 0 };
      let deleted = 0;
      let unreachable = 0;
      const unscanned: Array<{ channelId: string; pagesScanned: number }> = [];

      const belongsToRaid = (message: unknown): boolean => {
        if (messageTimestamp(message) < since) return false;
        const authorId = identifierAt(recordOf(message).author, "id");
        const webhookId = identifierAt(message, "webhookId");
        return (authorId !== null && targets.has(authorId)) || (webhookId !== null && webhooks.has(webhookId));
      };

      for (const channelId of channelIds) {
        const target = channel(channelId);
        const fetchMessages = asyncMethodOf(recordOf(target).messages, "fetch");
        const bulkDelete = asyncMethodOf(target, "bulkDelete");
        if (!fetchMessages || !bulkDelete) continue;
        let before: string | undefined;

        let reachedIncidentStart = false;
        let pagesScanned = 0;
        let readable = true;

        for (let page = 0; page < PURGE_MAX_PAGES; page += 1) {
          try {
            const fetched = await fetchMessages(before ? { limit: PURGE_BATCH, before } : { limit: PURGE_BATCH });
            const size = sizeOf(fetched);
            pagesScanned += 1;
            if (size === 0) {
              reachedIncidentStart = true;
              break;
            }

            const cutoff = now() - BULK_DELETE_MAX_AGE_MS;
            const raidMessages = (kept: (at: number) => boolean): unknown =>
              callMethod(fetched, "filter", (message: unknown) => belongsToRaid(message) && kept(messageTimestamp(message)));
            unreachable += sizeOf(raidMessages(at => at < cutoff));

            const doomed = raidMessages(at => at >= cutoff);
            if (sizeOf(doomed) > 0) deleted += sizeOf(await bulkDelete(doomed, true));

            const oldest = oldestMessage(fetched);
            if (oldest.at < since) {
              reachedIncidentStart = true;
              break;
            }

            before = oldest.id;
            if (!before || size < PURGE_BATCH) {
              reachedIncidentStart = true;
              break;
            }
          } catch (error: unknown) {
            readable = false;
            logger?.("WARN", "ANTI_RAID", "Curatarea mesajelor a esuat pentru un canal", {
              guildId,
              channelId,
              error: error instanceof Error ? error.message : String(error)
            });
            break;
          }
        }

        if (!reachedIncidentStart) {
          unscanned.push({ channelId, pagesScanned });
          if (readable) logger?.("WARN", "ANTI_RAID", "Curatarea s-a oprit la plafonul de siguranta inainte de inceputul incidentului", {
            guildId,
            channelId,
            pagesScanned,
            plafon: PURGE_MAX_PAGES
          });
        }
      }
      return { deleted, unreachable, unscanned };
    },

    async publish(body) {
      return sendAlert(body);
    },

    async alertOwner(body) {
      return sendAlert(tr`**Interventie necesara** ${body}`);
    }
  };
}
