"use strict";

import { handledCommandError } from "../command-security/admin-access/commandOutcome.js";
import { errorDetail } from "../../shared/errors.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { DiscordChannel, SubscriptionFamily, SubscriptionInteraction, SubscriptionInteractionDeps } from "./subscriptionCommandContracts.js";
import { activeSubscriptionChannel, baselineFailureText, createSubscriptionService } from "../notifications/subscriptionService.js";
import { resolveWatchedGames } from "../player-count/playerCountWatchlist.js";
import { tr } from "../../shared/language/botLanguage.js";

export function createUpdatesSubscriptionFamily(deps: SubscriptionInteractionDeps): SubscriptionFamily {
  const { getLatestForAllGames, seedSeenUpdates, safeEdit, formatUserError } = deps;
  const service = createSubscriptionService(deps);

  async function start(interaction: SubscriptionInteraction, guildId: string, channel: DiscordChannel, games: readonly GameConfig[]) {
    try {
      const settings = await deps.getGuildSettings(guildId);
      const watchedKeys = new Set(resolveWatchedGames(settings?.enabledGames, games).map(game => game.key));
      const outcome = await service.startUpdates(guildId, channel.id, async () => {
        const results = await getLatestForAllGames(games);
        const seedEntries = results.flatMap(result => result.latest ? [{ gameKey: result.game.key, updateId: result.latest.id, ...(result.latest.timestamp ? { publishedAt: result.latest.timestamp } : {}), ...(result.latest.aliasIds?.length ? { aliasIds: result.latest.aliasIds } : {}) }] : []);
        await seedSeenUpdates(guildId, seedEntries);
        return seedEntries.map(entry => entry.gameKey).filter(gameKey => watchedKeys.has(gameKey));
      }, activeSubscriptionChannel({ subscribed: settings?.subscribed, channelId: settings?.notificationChannelId, initializing: settings?.updatesInitializing }));
      if (outcome.status === "superseded") {
        return safeEdit(interaction, tr`Activarea update-urilor a fost intrerupta de o comanda stop/start mai noua. Ruleaza din nou /start updates daca mai vrei activarea.`);
      }
      if (outcome.status === "baseline-failed") {
        await safeEdit(interaction, baselineFailureText(formatUserError(outcome.error, tr`Nu am activat update-urile fiindca baseline-ul initial nu a putut fi incarcat.`), outcome.keptChannelId));
        return handledCommandError(errorDetail(outcome.error));
      }
      return safeEdit(interaction, tr`OK: Update-uri automate activate.`);
    } catch (err: unknown) {
      await safeEdit(interaction, formatUserError(err, tr`Eroare la activarea update-urilor.`));
      return handledCommandError(errorDetail(err));
    }
  }

  async function stop(interaction: SubscriptionInteraction, guildId: string) {
    await service.stopUpdates(guildId);
    return safeEdit(interaction, tr`OK: Update-uri oprite.`);
  }

  return { start, stop };
}
