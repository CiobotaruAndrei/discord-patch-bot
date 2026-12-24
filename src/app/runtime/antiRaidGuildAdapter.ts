"use strict";

import { PermissionFlagsBits } from "discord.js";

import { numberOrNull, recordOf, textOf, textOrNull } from "../../shared/unknownValues.js";
import { asyncMethodOf, callMethod, hasMethod, recordsInCollection } from "../../shared/objectMethods.js";
import { auditEntriesIn, botHighestRolePosition, everyoneRoleId, fieldAt, identifier, identifierAt } from "../../shared/discordGuildReading.js";

import { sendInPages } from "../../features/command-presentation/textPagination.js";
import { resolveProtectionChannel } from "../../features/command-security/securityChannelResolution.js";
import { assessMuteEffect, describeMuteEffect, resolveWriteProbe } from "../../features/command-security/permissions-and-delegation/muteEffectiveness.js";

import type { WritableChannelProbe } from "../../features/command-security/permissions-and-delegation/muteEffectiveness.js";

import type { RaidGuildPort, SanctionOutcome } from "../../features/command-security/anti-raid/antiRaidIntervention.js";
import type { SanctionStep } from "../../features/command-security/anti-raid/antiRaidIncidentTypes.js";
import { ELEVATED_PERMISSION_FLAGS } from "../../features/command-security/permissions-and-delegation/elevatedPermissions.js";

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
  const payload = await asyncMethodOf(guild, "fetchAuditLogs")?.({ limit: 25 }).catch(() => null);
  const cutoff = now() - AUDIT_WINDOW_MS;
  let best: { id: string; bot: boolean; at: number } | null = null;
  for (const { executorId, executorIsBot, targetId, createdTimestamp: at } of auditEntriesIn(payload)) {
    if (!executorId || targetId !== resourceId || at < cutoff) continue;
    if (!best || at > best.at) best = { id: executorId, bot: executorIsBot, at };
  }
  return best ? { id: best.id, bot: best.bot } : null;
}

export function adaptRaidGuild(
  guild: unknown,
  guildId: string,
  readGuildSettings: (guildId: string) => Promise<{ antiRaidAlertChannelId?: string | null; permissionRequestChannelId?: string | null; lockedChannelIds?: readonly string[] } | null>,
  logger?: Logger,
  now: () => number = Date.now,
  wait: (ms: number) => Promise<void> = ms => new Promise<void>(resolve => setTimeout(resolve, ms))
): RaidGuildPort {
  function channel(channelId: string): unknown {
    return callMethod(fieldAt(guild, "channels", "cache"), "get", channelId);
  }

  async function sendAlert(content: string): Promise<unknown> {
    const settings = await readGuildSettings(guildId).catch(() => null);
    const channelId = identifier(resolveProtectionChannel("anti-raid", settings));
    const send = channelId ? asyncMethodOf(channel(channelId), "send") : undefined;
    return send ? sendInPages(send, { content }) : undefined;
  }

  async function keepAlertChannelWritable(channelId: string, edit: (...args: unknown[]) => Promise<unknown>): Promise<void> {
    const settings = await readGuildSettings(guildId).catch(() => null);
    const botId = identifierAt(fieldAt(guild, "members", "me"), "id");
    if (!botId || resolveProtectionChannel("anti-raid", settings) !== channelId) return;
    await edit(
      botId,
      { ViewChannel: true, SendMessages: true },
      { reason: "Anti-raid: alertele raman posibile in timpul lockdown-ului" }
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
      const overwrites = recordOf(channel(channelId)).permissionOverwrites;
      const edit = asyncMethodOf(overwrites, "edit");
      const everyoneId = everyoneRoleId(guild);
      if (!edit || !everyoneId) {
        return { locked: false, previousSendMessages: null };
      }
      const current = recordOf(callMethod(recordOf(overwrites).cache, "get", everyoneId));
      const previousSendMessages = callMethod(current.allow, "has", "SendMessages") === true
        ? true
        : callMethod(current.deny, "has", "SendMessages") === true ? false : null;

      await keepAlertChannelWritable(channelId, edit);
      await edit(everyoneId, { SendMessages: false }, { reason: "Anti-raid: lockdown" });
      return { locked: true, previousSendMessages };
    },

    async unlockChannel(channelId, previousSendMessages) {
      const settings = await readGuildSettings(guildId);
      if (settings?.lockedChannelIds?.includes(channelId)) return true;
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
      const edit = asyncMethodOf(recordOf(target).permissionOverwrites, "edit");
      const everyoneId = everyoneRoleId(guild);
      if (!edit || !everyoneId) return false;
      try {
        await edit(
          everyoneId,
          { SendMessages: previousSendMessages },
          { reason: "Anti-raid: ridicarea lockdown-ului" }
        );
        return true;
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
          if (!ban) return { applied: false, retryable: false, error: "banul nu este disponibil" };
          await ban({ reason });
          return { applied: true, retryable: false, error: null };
        }

        const target = await member(userId);
        if (!target) return { applied: false, retryable: false, error: "membrul nu a putut fi gasit" };

        if (step === "mute") {
          const role = mutedRole();
          const addRole = asyncMethodOf(recordOf(target).roles, "add");
          if (!role || !addRole) {
            return { applied: false, retryable: false, error: "nu exista un rol Muted aplicabil, deci mute-ul nu poate opri scrisul" };
          }
          const botPosition = botHighestRolePosition(guild);
          if (botPosition === null || role.position >= botPosition) {
            return { applied: false, retryable: false, error: "rolul Muted este peste rolul botului" };
          }
          await addRole(role.id, reason);
          await asyncMethodOf(recordOf(target).voice, "setMute")?.(true, reason).catch(() => undefined);
          const after = await member(userId);
          if (callMethod(fieldAt(after, "roles", "cache"), "has", role.id) !== true) {
            return { applied: false, retryable: true, error: "rolul Muted nu a ramas aplicat dupa verificare" };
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
        if (!timeout) return { applied: false, retryable: false, error: "timeout-ul nu este disponibil" };
        await timeout(Math.min(durationMs, TIMEOUT_CAP_MS), reason);
        const until = numberOrNull(recordOf(await member(userId)).communicationDisabledUntilTimestamp);
        if (until === null || until <= now()) {
          return { applied: false, retryable: true, error: "timeout-ul nu a ramas aplicat dupa verificare" };
        }
        return { applied: true, retryable: false, error: null };
      } catch (error: unknown) {
        return failure(error);
      }
    },

    async findBotAdder(botId: string) {
      const fetchAuditLogs = asyncMethodOf(guild, "fetchAuditLogs");
      if (!fetchAuditLogs) return null;
      const cutoff = now() - BOT_ADD_WINDOW_MS;
      for (const delayMs of BOT_ADD_RETRY_DELAYS_MS) {
        if (delayMs > 0) await wait(delayMs);
        const payload = await fetchAuditLogs({ type: BOT_ADD_AUDIT_EVENT, limit: 10 }).catch(() => null);
        const adder = auditEntriesIn(payload).find(entry =>
          entry.targetId === botId && entry.createdTimestamp >= cutoff && entry.executorId !== null);
        if (adder) return adder.executorId;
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
          logger?.("WARN", "ANTI_RAID", "Curatarea s-a oprit la plafonul de siguranta inainte de inceputul incidentului", {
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
      return sendAlert(`**Interventie necesara** ${body}`);
    }
  };
}
