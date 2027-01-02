import { idIfKnown } from "../../shared/knownIds.js";
import { isSameGameOrEdition, normalizeGameTitle } from "../../shared/gameTitleMatching.js";
import { comparableDealPrice, type PricedDeal } from "./comparablePrice.js";

interface ListedDeal extends PricedDeal {
  title?: string | undefined;
  appId?: string;
  steamAppID?: string | number | null;
}

interface WatchedPrice {
  gameKey: string;
  gameName: string;
  appId?: string;
  aliases?: readonly string[];
  currency: string;
}

export function isMatchableTitle(title: string): boolean {
  return normalizeGameTitle(title).length >= 3;
}

export function dealMatchesPriceAlert(deal: ListedDeal, alert: WatchedPrice): boolean {
  const alertAppId = idIfKnown(alert.appId);
  const dealAppId = idIfKnown(deal.appId || deal.steamAppID);
  if (alertAppId && dealAppId) return alertAppId === dealAppId;
  const title = String(deal.title ?? "");
  const terms = [alert.gameName, alert.gameKey, ...(alert.aliases || [])]
    .map(term => String(term ?? ""))
    .filter(isMatchableTitle);
  return terms.some(term => isSameGameOrEdition(term, title));
}

export function cheapestMatchingDeal<Deal extends ListedDeal>(deals: readonly Deal[], alert: WatchedPrice): { deal: Deal; price: number } | null {
  let selected: { deal: Deal; price: number } | null = null;
  for (const deal of deals) {
    if (!dealMatchesPriceAlert(deal, alert)) continue;
    const price = comparableDealPrice(deal, String(alert.currency || ""));
    if (price === null) continue;
    if (!selected || price < selected.price) selected = { deal, price };
  }
  return selected;
}
