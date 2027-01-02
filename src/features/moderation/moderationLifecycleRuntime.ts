"use strict";

import { timeNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { ModerationGuildModel } from "./moderationModel.js";
import { getModerationState } from "./moderationStateReader.js";
import { cleanupExpiredModeration, pullModerationRecords } from "./sanctionRepository.js";
import { planSanctionRemovals } from "./sanctionReconciliationPolicy.js";
import { errorMessage } from "../../shared/errors.js";

type ReconciliationMember = { id: string; communicationDisabledUntil?: Date | null };
type ReconciliationMemberCollection = { values: () => IterableIterator<ReconciliationMember> };
type ReconciliationGuild = { id: string; members: { fetch: () => Promise<ReconciliationMemberCollection> } };
type ReconciliationClient = { guilds?: { cache: { values: () => IterableIterator<ReconciliationGuild> } } };

export function createModerationLifecycleRuntime(GuildModel: ModerationGuildModel, logger: LoggerFunction) {
  async function cleanupExpired(): Promise<void> {
    await cleanupExpiredModeration(GuildModel);
  }

  async function reconcileGuild(guild: ReconciliationGuild): Promise<number> {
    const state = await getModerationState(GuildModel, guild.id);
    const members = await guild.members.fetch();
    const activeDiscordIds = new Set<string>();
    const presentIds = new Set<string>();
    const now = timeNow();
    for (const member of members.values()) {
      presentIds.add(member.id);
      const expiresAt = member.communicationDisabledUntil?.getTime() ?? 0;
      if (expiresAt > now) activeDiscordIds.add(member.id);
    }
    const removals = planSanctionRemovals(state.moderationTimeouts, state.moderationMutes, activeDiscordIds, presentIds);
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
          logger("WARN", "MODERATION_RECONCILIATION", "Reconcilierea sanctiunilor a esuat pentru un server", { guildId: guild.id, error: errorMessage(error) });
          return 0;
        }
      }));
      removed += results.reduce((sum, value) => sum + value, 0);
    }
    return removed;
  }

  return Object.freeze({ cleanupExpired, reconcileClient });
}
