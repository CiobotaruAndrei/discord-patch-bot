"use strict";

import { handledCommandError } from "../command-security/admin-access/commandOutcome.js";
import { errorDetail } from "../../shared/errors.js";
import type { DealInfo } from "../../sources/sourceTypes.js";
import type { DiscordChannel, SubscriptionFamily, SubscriptionInteraction, SubscriptionInteractionDeps } from "./subscriptionCommandContracts.js";
import { confirmedDiscountStores, DISCOUNT_STORES, missingDiscountStores, steamDealsMissing } from "../notifications/discountRebaseline.js";
import { activeSubscriptionChannel, baselineFailureText, createSubscriptionService } from "../notifications/subscriptionService.js";
import { tr } from "../../shared/language/botLanguage.js";

export function createDiscountsSubscriptionFamily(deps: SubscriptionInteractionDeps): SubscriptionFamily {
  const {
    getGuildSettings, DEFAULT_CURRENCY, fetchDeals, dealHash, seedSeenDiscounts,
    DEALS_HISTORY_LIMIT, setDealsCache, safeEdit, formatUserError
  } = deps;
  const service = createSubscriptionService(deps);

  async function start(interaction: SubscriptionInteraction, guildId: string, channel: DiscordChannel) {
    try {
      const existingGuild = await getGuildSettings(guildId);
      const currency = existingGuild?.currency || DEFAULT_CURRENCY;
      let deals: DealInfo[] = [];
      const outcome = await service.startDiscounts(guildId, channel.id, async () => {
        deals = await fetchDeals({ currency });
        if (steamDealsMissing(deals)) throw new Error("Steam nu a raspuns, deci linia de start a reducerilor ar fi incompleta");
        const initHashes = deals.slice(0, DEALS_HISTORY_LIMIT).map((deal) => dealHash(deal));
        await seedSeenDiscounts(guildId, initHashes);
        const confirmed = confirmedDiscountStores(deals);
        return DISCOUNT_STORES.filter(store => confirmed.has(store));
      }, activeSubscriptionChannel({ subscribed: existingGuild?.discountsSubscribed, channelId: existingGuild?.discountChannelId, initializing: existingGuild?.discountsInitializing }));
      if (outcome.status === "superseded") {
        return safeEdit(interaction, tr`Activarea reducerilor a fost intrerupta de o comanda stop/start mai noua. Ruleaza din nou /start reduceri daca mai vrei activarea.`);
      }
      if (outcome.status === "baseline-failed") {
        await safeEdit(interaction, baselineFailureText(formatUserError(outcome.error, tr`Nu am activat reducerile fiindca baseline-ul initial nu a putut fi incarcat.`), outcome.keptChannelId));
        return handledCommandError(errorDetail(outcome.error));
      }
      setDealsCache(currency, deals);
      const missing = missingDiscountStores(deals);
      const pendingStores = missing.length ? tr`\nNu a raspuns complet: ${missing.join(", ")}. Ofertele de acolo care exista deja la primul raspuns complet nu se anunta; de atunci primesti doar ofertele noi.` : "";
      return safeEdit(interaction, tr`OK: Alerte reduceri activate pe acest canal. Valuta: **${currency}**.${pendingStores}`);
    } catch (err: unknown) {
      await safeEdit(interaction, formatUserError(err, tr`Eroare la activarea reducerilor.`));
      return handledCommandError(errorDetail(err));
    }
  }

  async function stop(interaction: SubscriptionInteraction, guildId: string) {
    await service.stopDiscounts(guildId);
    return safeEdit(interaction, tr`OK: Reduceri oprite.`);
  }

  return { start, stop };
}
