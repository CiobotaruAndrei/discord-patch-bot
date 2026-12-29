import type { PeriodicCheck } from "../notification-delivery/periodicCheck.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { DealInfo } from "../../sources/sourceTypes.js";
import { cheapestMatchingDeal } from "../../domain/deals/priceAlertMatching.js";
import { errorCode, errorMessage, isMemberMissingError } from "../../shared/errors.js";
import type { ExactKeys, Proven } from "../../shared/dependencyKeyContract.js";
import { inLanguage, tr } from "../../shared/language/botLanguage.js";
import { dealActionRow, type DealActionRow } from "./dealActionRow.js";
import { createPersonalPriceAlertRepository, type PersonalPriceAlert, type PersonalPriceAlertModelLike } from "./personalPriceAlertRepository.js";

const UNREACHABLE_USER_CODES: ReadonlySet<number> = new Set([50007, 50278]);

interface PersonalAlertMessage {
  embeds: { title: string; description: string; color: number; url?: string; thumbnail?: { url: string } }[];
  components: DealActionRow[];
}

export interface PrivateMessageClient {
  users?: { send(userId: string, payload: PersonalAlertMessage): Promise<unknown> };
}

interface PersonalPriceAlertRuntimeDeps {
  PersonalPriceAlertModel: PersonalPriceAlertModelLike;
  fetchDeals(options: { currency: string; fromCron?: boolean }): Promise<DealInfo[]>;
  fetchSteamAppPrices(appIds: readonly string[], currency: string): Promise<DealInfo[]>;
  getDealsCacheData(currency: string): DealInfo[] | null;
  setDealsCache(currency: string, deals: DealInfo[]): void;
  formatPrice(value: string | number, currencyCode?: string | null): string;
  sleepIfPositive(ms: number): Promise<void>;
  DISCORD_SEND_DELAY_MS: number;
  withMongoRetry<T>(fn: () => Promise<T>, options?: { label?: string }): Promise<T>;
  logger: LoggerFunction;
}

export function createPersonalPriceAlertRuntime(deps: PersonalPriceAlertRuntimeDeps) {
  const alerts = createPersonalPriceAlertRepository(deps.PersonalPriceAlertModel);
  const sentButActive = new Set<string>();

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

  async function deliver(users: NonNullable<PrivateMessageClient["users"]>, alert: PersonalPriceAlert, deal: DealInfo, price: number): Promise<boolean> {
    try {
      await users.send(alert.userId, inLanguage(alert.language, () => alertMessage(alert, deal, price)));
    } catch (error: unknown) {
      if (UNREACHABLE_USER_CODES.has(Number(errorCode(error)))) {
        await alerts.pause(alert.userId);
        return false;
      }
      if (!isMemberMissingError(error)) {
        deps.logger("WARN", "PERSONAL_PRICE_ALERT", "O alerta personala de pret nu a putut fi trimisa; se reincearca la ciclul urmator", errorMessage(error));
        return false;
      }
    }
    await finish(alert);
    await deps.sleepIfPositive(deps.DISCORD_SEND_DELAY_MS);
    return true;
  }

  async function finish(alert: PersonalPriceAlert): Promise<void> {
    const key = `${alert._id}:${alert.createdAt.getTime()}`;
    sentButActive.add(key);
    try {
      await deps.withMongoRetry(() => alerts.finish(alert), { label: "personalPriceAlert:finish" });
      sentButActive.delete(key);
    } catch (error: unknown) {
      deps.logger("WARN", "PERSONAL_PRICE_ALERT", "O alerta personala trimisa nu a putut fi incheiata; se incheie la ciclul urmator, fara alt mesaj", errorMessage(error));
    }
  }

  async function checkForPersonalPriceAlerts(client: PrivateMessageClient, shouldAbort: (() => boolean) | null = null): Promise<void> {
    if (shouldAbort?.() || !client.users) return;
    const unreachable = new Set<string>();
    for (const [currency, sameCurrency] of Map.groupBy(await alerts.active(), alert => alert.currency)) {
      const prices = await pricesIn(currency, [...new Set(sameCurrency.flatMap(alert => alert.appId || []))]);
      for (const alert of sameCurrency) {
        if (shouldAbort?.()) return;
        if (sentButActive.has(`${alert._id}:${alert.createdAt.getTime()}`)) {
          await finish(alert);
          continue;
        }
        if (unreachable.has(alert.userId)) continue;
        const best = cheapestMatchingDeal(prices, alert);
        if (!best || best.price > alert.threshold) continue;
        if (!(await deliver(client.users, alert, best.deal, best.price))) unreachable.add(alert.userId);
      }
    }
  }

  return { checkForPersonalPriceAlerts };
}

export const PERSONAL_PRICE_ALERT_RUNTIME_KEYS = [
  "DISCORD_SEND_DELAY_MS", "PersonalPriceAlertModel", "fetchDeals", "fetchSteamAppPrices", "formatPrice",
  "getDealsCacheData", "logger", "setDealsCache", "sleepIfPositive", "withMongoRetry"
] as const;

export type PersonalPriceAlertRuntimeKeysProof = Proven<ExactKeys<PersonalPriceAlertRuntimeDeps, typeof PERSONAL_PRICE_ALERT_RUNTIME_KEYS>>;

export function personalPriceAlertPeriodicCheck({ checkForPersonalPriceAlerts }: ReturnType<typeof createPersonalPriceAlertRuntime>): PeriodicCheck {
  return {
    label: "checkForPersonalPriceAlerts",
    queues: "reads",
    skippedWhenBehind: true,
    run: ({ client, shouldAbort }) => checkForPersonalPriceAlerts(client, shouldAbort)
  };
}
