"use strict";

import { requiredId } from "../../../shared/knownIds.js";
import { handledCommandError } from "../../admin-access/commandOutcome.js";
import type { GameConfig } from "../../../config/configTypes.js";
import { dateNow } from "../../../shared/clock.js";
import type { DiscordChannel, SubscriptionFamily, SubscriptionInteraction, SubscriptionInteractionDeps } from "./subscriptionCommandContracts.js";
import { activeSubscriptionChannel, baselineFailureText, createSubscriptionService } from "../subscriptionService.js";
import { errorDetail, errorMessage } from "../../../shared/errors.js";
import { resolveWatchedGames } from "../../player-count/playerCountWatchlist.js";
import { commandFailure } from "../../command-routing/commandFailure.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { refusal, success } from "../../../shared/commandReply.js";
export function createPlayerCountSubscriptionFamily(deps: SubscriptionInteractionDeps): SubscriptionFamily {
  const { getGuildSettings, safeEdit, formatUserError, fetchSteamCurrentPlayers } = deps;
  const service = createSubscriptionService(deps);

  async function start(interaction: SubscriptionInteraction, guildId: string, channel: DiscordChannel, games: readonly GameConfig[]) {
    const settings = await getGuildSettings(guildId);
    const watched = resolveWatchedGames(settings?.enabledGames, games);
    const eligible = watched.filter(game => Boolean(game.appId));
    if (!eligible.length) throw refusal(tr`watchlist-ul nu contine niciun joc eligibil cu Steam appId.`);
    try {
      const outcome = await service.startPlayerCount(guildId, channel.id, async () => {
        const fetchedAt = dateNow();
        const values = await Promise.all(eligible.map(async game => {
          const result = await fetchSteamCurrentPlayers(requiredId(game.appId, "game.appId")).catch((error: unknown) => {
            deps.logger("WARN", "START_PLAYER_COUNT", `Linia de start pentru ${game.key} nu a putut fi citita; o va seta prima verificare`, errorMessage(error));
            return null;
          });
          return result?.success ? { gameKey: game.key, appId: requiredId(game.appId, "game.appId"), playerCount: result.playerCount, fetchedAt } : null;
        }));
        return values.filter((value) => value !== null);
      }, activeSubscriptionChannel({ subscribed: settings?.playerCountSubscribed, channelId: settings?.playerCountChannelId, initializing: settings?.playerCountInitializing }));
      if (outcome.status === "superseded") return safeEdit(interaction, tr`Player-count nu a fost pornit deoarece activarea a fost oprita sau inlocuita intre timp.`);
      if (outcome.status === "baseline-failed") {
        await safeEdit(interaction, baselineFailureText(formatUserError(outcome.error, tr`Eroare la baseline-ul player-count.`), outcome.keptChannelId));
        return handledCommandError(errorDetail(outcome.error));
      }
      const omitted = watched.length - eligible.length;
      return safeEdit(interaction, success(tr`player-count pornit pentru watchlist. Jocuri eligibile: ${eligible.length}; fara Steam appId: ${omitted}.`));
    } catch (err: unknown) {
      throw commandFailure(err, tr`Eroare la pornirea player-count.`);
    }
  }

  async function stop(interaction: SubscriptionInteraction, guildId: string) {
    await service.stopPlayerCount(guildId);
    return safeEdit(interaction, success(tr`player-count oprit pentru intregul watchlist; starea pending a fost curatata.`));
  }

  return { start, stop };
}
