"use strict";

import { handledCommandError } from "../../admin-access/commandOutcome.js";
import { errorDetail } from "../../../shared/errors.js";
import type { GameConfig } from "../../../config/configTypes.js";
import type { DiscordChannel, SubscriptionFamily, SubscriptionInteraction, SubscriptionInteractionDeps } from "./subscriptionCommandContracts.js";
import { activeSubscriptionChannel, baselineFailureText, createSubscriptionService } from "../subscriptionService.js";
import { resolveWatchedGames } from "../../player-count/playerCountWatchlist.js";
import { commandFailure } from "../../command-routing/commandFailure.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { success } from "../../../shared/commandReply.js";

const PENDING_GAMES_SHOWN = 10;

function pendingGamesNote(games: readonly string[]): string {
  if (games.length === 0) return "";
  const hidden = games.length - PENDING_GAMES_SHOWN;
  const names = games.slice(0, PENDING_GAMES_SHOWN).join(", ") + (hidden > 0 ? tr` si inca ${hidden}` : "");
  return tr`\nSteam nu a raspuns acum pentru: ${names}. Notificarile lor pornesc singure dupa prima verificare reusita.`;
}

export function createDlcSubscriptionFamily(deps: SubscriptionInteractionDeps): SubscriptionFamily {
  const { safeEdit, formatUserError } = deps;
  const service = createSubscriptionService(deps);

  async function start(interaction: SubscriptionInteraction, guildId: string, channel: DiscordChannel, games: readonly GameConfig[]) {
    try {
      const settings = await deps.getGuildSettings(guildId);
      const watched = resolveWatchedGames(settings?.enabledGames, games);
      let pendingGames: readonly string[] = [];
      const outcome = await service.startDlc(guildId, channel.id, async () => {
        if (deps.seedBaselineDlc) pendingGames = await deps.seedBaselineDlc(guildId, watched);
      }, activeSubscriptionChannel({ subscribed: settings?.dlcSubscribed, channelId: settings?.dlcChannelId, initializing: settings?.dlcInitializing }));
      if (outcome.status === "superseded") {
        return safeEdit(interaction, tr`Activarea DLC a fost intrerupta de o comanda stop/start mai noua. Ruleaza din nou /start dlc daca mai vrei activarea.`);
      }
      if (outcome.status === "baseline-failed") {
        await safeEdit(interaction, baselineFailureText(formatUserError(outcome.error, tr`Nu am activat notificarile DLC fiindca baseline-ul initial nu a putut fi incarcat.`), outcome.keptChannelId));
        return handledCommandError(errorDetail(outcome.error));
      }
      return safeEdit(interaction, success(tr`notificarile DLC au fost activate pentru jocurile active ale serverului.${pendingGamesNote(pendingGames)}`));
    } catch (err: unknown) {
      throw commandFailure(err, tr`Eroare la configurarea notificarilor DLC.`);
    }
  }

  async function stop(interaction: SubscriptionInteraction, guildId: string) {
    await service.stopDlc(guildId);
    return safeEdit(interaction, success(tr`Notificarile DLC au fost oprite.`));
  }

  return { start, stop };
}
