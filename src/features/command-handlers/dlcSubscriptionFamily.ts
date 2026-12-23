"use strict";

import type { GameConfig } from "../../config/configTypes.js";
import type { DiscordChannel, SubscriptionFamily, SubscriptionInteraction, SubscriptionInteractionDeps } from "./subscriptionCommandContracts.js";
import { activeSubscriptionChannel, baselineFailureText, createSubscriptionService } from "../notifications/subscriptionService.js";
import { resolveWatchedGames } from "../player-count/playerCountWatchlist.js";

export function createDlcSubscriptionFamily(deps: SubscriptionInteractionDeps): SubscriptionFamily {
  const { safeEdit, formatUserError } = deps;
  const service = createSubscriptionService(deps);

  async function start(interaction: SubscriptionInteraction, guildId: string, channel: DiscordChannel, games: readonly GameConfig[]) {
    try {
      const settings = await deps.getGuildSettings(guildId);
      const watched = resolveWatchedGames(settings?.enabledGames, games);
      const outcome = await service.startDlc(guildId, channel.id, async () => {
        if (deps.seedBaselineDlc) await deps.seedBaselineDlc(guildId, watched);
      }, activeSubscriptionChannel({ subscribed: settings?.dlcSubscribed, channelId: settings?.dlcChannelId, initializing: settings?.dlcInitializing }));
      if (outcome.status === "superseded") {
        return safeEdit(interaction, "Activarea DLC a fost intrerupta de o comanda stop/start mai noua. Ruleaza din nou /start dlc daca mai vrei activarea.");
      }
      if (outcome.status === "baseline-failed") {
        return safeEdit(interaction, baselineFailureText(formatUserError(outcome.error, "Nu am activat notificarile DLC fiindca baseline-ul initial nu a putut fi incarcat."), outcome.keptChannelId));
      }
      return safeEdit(interaction, "OK: notificarile DLC au fost activate pentru jocurile active ale serverului.");
    } catch (err: unknown) {
      return safeEdit(interaction, formatUserError(err, "Eroare la configurarea notificarilor DLC."));
    }
  }

  async function stop(interaction: SubscriptionInteraction, guildId: string) {
    await service.stopDlc(guildId);
    return safeEdit(interaction, "OK: Notificarile DLC au fost oprite.");
  }

  return { start, stop };
}
