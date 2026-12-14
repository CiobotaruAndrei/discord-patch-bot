"use strict";

import type { ModerationGuildModel } from "./moderationModel.js";
import { getModerationState } from "./moderationStateReader.js";
import { cleanupExpiredModeration, pullModerationRecords, removeAllModerationForUser } from "./sanctionRepository.js";
import { planSanctionRemovals } from "./sanctionReconciliationPolicy.js";

type MemberEvent = { id?: string; user?: { id?: string } | null; guild?: { id?: string } | null };
type ReconciliationMember = { id: string; communicationDisabledUntil?: Date | null };
type ReconciliationMemberCollection = { values(): IterableIterator<ReconciliationMember> };
type ReconciliationGuild = { id: string; members: { fetch(): Promise<ReconciliationMemberCollection> } };
type ReconciliationClient = { guilds?: { cache: { values(): IterableIterator<ReconciliationGuild> } } };
type Logger = (level: string, context: string, message: string, meta?: object) => void;

export function createModerationLifecycleRuntime(GuildModel: ModerationGuildModel, logger?: Logger) {
  async function cleanupExpired(): Promise<void> {
    await cleanupExpiredModeration(GuildModel);
  }

  async function handleGuildMemberRemove(member: MemberEvent): Promise<void> {
    const guildId = member.guild?.id;
    const userId = member.user?.id ?? member.id;
    if (!guildId || !userId) return;
    await removeAllModerationForUser(GuildModel, guildId, userId);
  }

  async function reconcileGuild(guild: ReconciliationGuild): Promise<number> {
    const members = await guild.members.fetch();
    const activeDiscordIds = new Set<string>();
    const now = Date.now();
    for (const member of members.values()) {
      const expiresAt = member.communicationDisabledUntil?.getTime() ?? 0;
      if (expiresAt > now) activeDiscordIds.add(member.id);
    }
    const state = await getModerationState(GuildModel, guild.id);
    const removals = planSanctionRemovals(state.moderationTimeouts, state.moderationMutes, activeDiscordIds);
    return pullModerationRecords(GuildModel, guild.id, removals.timeoutUserIds, removals.muteUserIds);
  }

  async function reconcileClient(client: ReconciliationClient): Promise<number> {
    const guilds = client.guilds ? [...client.guilds.cache.values()] : [];
    let removed = 0;
    for (let index = 0; index < guilds.length; index += 3) {
      const batch = guilds.slice(index, index + 3);
      const results = await Promise.all(batch.map(async guild => {
        try {
          return await reconcileGuild(guild);
        } catch (error) {
          logger?.("WARN", "MODERATION_RECONCILIATION", "Reconcilierea sanctiunilor a esuat pentru un server", { guildId: guild.id, error: error instanceof Error ? error.message : String(error) });
          return 0;
        }
      }));
      removed += results.reduce((sum, value) => sum + value, 0);
    }
    return removed;
  }

  return Object.freeze({ cleanupExpired, handleGuildMemberRemove, reconcileClient });
}

export default { createModerationLifecycleRuntime };
