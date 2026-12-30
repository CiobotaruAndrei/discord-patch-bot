import type { PeriodicCheck } from "../notification-delivery/periodicCheck.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { DealInfo } from "../../sources/sourceTypes.js";
import { cheapestMatchingDeal } from "../../domain/deals/priceAlertMatching.js";
import { errorMessage } from "../../shared/errors.js";
import type { ExactKeys, Proven } from "../../shared/dependencyKeyContract.js";
import { inLanguage, tr } from "../../shared/language/botLanguage.js";
import { PERSONAL_ALERT_KIND } from "../../shared/notificationKinds.js";
import type { OutboxRuntime } from "../notification-delivery/outboxTypes.js";
import { dealActionRow, type DealActionRow } from "./dealActionRow.js";
import { createPersonalPriceAlertRepository, personalAlertItemKey, type PersonalPriceAlert, type PersonalPriceAlertModelLike } from "./personalPriceAlertRepository.js";

const PERSONAL_JOBS_GUILD = "personal";

interface PersonalAlertMessage {
  [key: string]: unknown;
  embeds: { title: string; description: string; color: number; url?: string; thumbnail?: { url: string } }[];
  components: DealActionRow[];
}

interface PersonalPriceAlertRuntimeDeps {
  PersonalPriceAlertModel: PersonalPriceAlertModelLike;
  fetchDeals(options: { currency: string; fromCron?: boolean }): Promise<DealInfo[]>;
  fetchSteamAppPrices(appIds: readonly string[], currency: string): Promise<DealInfo[]>;
  getDealsCacheData(currency: string): DealInfo[] | null;
  setDealsCache(currency: string, deals: DealInfo[]): void;
  formatPrice(value: string | number, currencyCode?: string | null): string;
  enqueueOutbox: OutboxRuntime["enqueueOutbox"];
  withMongoRetry<T>(fn: () => Promise<T>, options?: { label?: string }): Promise<T>;
  logger: LoggerFunction;
}

export function createPersonalPriceAlertRuntime(deps: PersonalPriceAlertRuntimeDeps) {
  const alerts = createPersonalPriceAlertRepository(deps.PersonalPriceAlertModel);

  async function readable(label: string, load: () => Promise<DealInfo[]>): Promise<DealInfo[]> {
    try {
      return await load();
    } catch (error: unknown) {
      deps.logger("WARN", "PERSONAL_PRICE_ALERT", `Preturile din ${label} nu au putut fi citite; alertele personale se verifica din nou la ciclul urmator`, errorMessage(error));
      return [];
    }
  }

  async function pricesIn(currency: string, appIds: readonly string[]): Promise<DealInfo[]> {
    const [feed, steam] = await Promise.all([
      readable(`lista de reduceri ${currency}`, async () => {
        const cached = deps.getDealsCacheData(currency);
        if (cached) return cached;
        const deals = await deps.fetchDeals({ currency, fromCron: true });
        deps.setDealsCache(currency, deals);
        return deals;
      }),
      readable(`Steam ${currency}`, async () => appIds.length ? deps.fetchSteamAppPrices(appIds, currency) : [])
    ]);
    return [...feed, ...steam];
  }

  function alertMessage(alert: PersonalPriceAlert, deal: DealInfo, price: number): PersonalAlertMessage {
    const image = deal.image || deal.thumbnail;
    const link = String(deal.link || deal.url || "");
    const actions = dealActionRow({ ...deal, title: alert.gameName }, alert.currency);
    return {
      embeds: [{
        title: tr`${alert.gameName} a ajuns la pretul dorit`.slice(0, 256),
        description: tr`Acum costa **${deps.formatPrice(price, alert.currency)}** pe **${deal.store ?? tr`magazin necunoscut`}**; ai cerut **${deps.formatPrice(alert.threshold, alert.currency)}** sau mai putin.\nAlerta s-a incheiat. Pentru alta, foloseste \`/personal-price-alert add\`.`,
        color: 0x2ecc71,
        ...(link ? { url: link } : {}),
        ...(typeof image === "string" && image.startsWith("http") ? { thumbnail: { url: image } } : {})
      }],
      components: actions ? [actions] : []
    };
  }

  async function queueAlert(alert: PersonalPriceAlert, deal: DealInfo, price: number): Promise<void> {
    const outcome = await deps.enqueueOutbox({
      guildId: PERSONAL_JOBS_GUILD,
      channelId: alert.userId,
      kind: PERSONAL_ALERT_KIND,
      itemKey: personalAlertItemKey(alert),
      payload: inLanguage(alert.language, () => alertMessage(alert, deal, price))
    });
    if (outcome === "already-sent") await deps.withMongoRetry(() => alerts.finish(alert), { label: "personalPriceAlert:finish" });
  }

  async function checkForPersonalPriceAlerts(shouldAbort: (() => boolean) | null = null): Promise<void> {
    if (shouldAbort?.()) return;
    for (const [currency, sameCurrency] of Map.groupBy(await alerts.active(), alert => alert.currency)) {
      const prices = await pricesIn(currency, [...new Set(sameCurrency.flatMap(alert => alert.appId || []))]);
      for (const alert of sameCurrency) {
        if (shouldAbort?.()) return;
        const best = cheapestMatchingDeal(prices, alert);
        if (!best || best.price > alert.threshold) continue;
        try {
          await queueAlert(alert, best.deal, best.price);
        } catch (error: unknown) {
          deps.logger("WARN", "PERSONAL_PRICE_ALERT", "O alerta personala de pret nu a putut fi pusa in coada; se reincearca la ciclul urmator", errorMessage(error));
        }
      }
    }
  }

  return { checkForPersonalPriceAlerts };
}

export const PERSONAL_PRICE_ALERT_RUNTIME_KEYS = [
  "PersonalPriceAlertModel", "enqueueOutbox", "fetchDeals", "fetchSteamAppPrices", "formatPrice",
  "getDealsCacheData", "logger", "setDealsCache", "withMongoRetry"
] as const;

export type PersonalPriceAlertRuntimeKeysProof = Proven<ExactKeys<PersonalPriceAlertRuntimeDeps, typeof PERSONAL_PRICE_ALERT_RUNTIME_KEYS>>;

export function personalPriceAlertPeriodicCheck({ checkForPersonalPriceAlerts }: ReturnType<typeof createPersonalPriceAlertRuntime>): PeriodicCheck {
  return {
    label: "checkForPersonalPriceAlerts",
    queues: "reads",
    skippedWhenBehind: true,
    run: ({ shouldAbort }) => checkForPersonalPriceAlerts(shouldAbort)
  };
}
