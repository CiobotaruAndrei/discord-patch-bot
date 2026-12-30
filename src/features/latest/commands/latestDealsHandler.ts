"use strict";

import { createFailureLog } from "../../../shared/failureLog.js";
import type { CommandLogEnd } from "../../command-presentation/presentationContracts.js";
import { timeNow } from "../../../shared/clock.js";
import type { LoggerFunction } from "../../../shared/logging.js";
import type {
  InteractionGuildRef,
  InteractionUserRef
} from "../../command-routing/discordInteractionPorts.js";
import type { InteractionMessage } from "../../command-presentation/paginationTypes.js";
import type { GuildSettings } from "../../guild-config/guildSettingsTypes.js";
import type { DealInfo, ValidatedDealInfo } from "../../../sources/sourceTypes.js";

import { errorMessage } from "../../../shared/errors.js";
import { incompleteStoresNote } from "../../discount-notifications/discountRebaseline.js";
import { createLoadEstimate } from "./loadEstimate.js";
import { commandFailure } from "../../command-routing/commandFailure.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { refusal, success } from "../../../shared/commandReply.js";

type NotificationMode = "compact" | "detailed";

const SNAPSHOT_FALLBACK_MAX_AGE_MS = 60 * 60 * 1000;
const LIVE_FETCH_NEGATIVE_BACKOFF_MS = 60 * 1000;

type DiscordInteraction = { guild?: InteractionGuildRef | null; user?: InteractionUserRef };

type GuildSettingsLite = GuildSettings;

export interface LatestDealsHandlerDeps {
  logger: LoggerFunction;
  enforceCooldown: (interaction: DiscordInteraction, command: string) => Promise<boolean>;
  startCommandLog: (interaction: DiscordInteraction, command: string, extra?: Record<string, unknown>) => CommandLogEnd;
  safeDefer: (interaction: DiscordInteraction) => Promise<unknown>;
  safeEdit: (interaction: DiscordInteraction, payload: unknown) => Promise<InteractionMessage | null>;
  getDealsCacheData: (currency: string) => DealInfo[] | null;
  setDealsCache: (currency: string, deals: DealInfo[]) => void;
  fetchDeals: (opts: { currency: string }) => Promise<DealInfo[]>;
  loadFetchSnapshot?: (id: string) => Promise<{ payload: unknown; fetchedAt: Date } | null>;
  decodePendingDiscountSnapshot: (snapshot: unknown) => ValidatedDealInfo | null;
  enrichDealData: (deal: DealInfo, currency: string) => Promise<DealInfo>;
  dealPassesFilters: (deal: DealInfo, guild: GuildSettingsLite | null) => boolean;
  getSystemTimes: () => Promise<{ reduceri?: number }>;
  saveSystemTime: (key: string, value: number) => Promise<unknown>;
  smoothTime: (estimate: number, actual: number) => number;
  getGuildSettings: (guildId: string) => Promise<GuildSettingsLite | null>;
  buildDealEmbed: (deal: DealInfo, mode: NotificationMode, currency: string) => { setFooter: (opts: { text: string }) => unknown };
  handlePagination: (
    msg: InteractionMessage,
    authorId: string,
    prefix: string,
    items: DealInfo[],
    itemsPerPage: number,
    generateEmbedsFn: (page: number, totalP: number, mode: NotificationMode) => Promise<unknown[]> | unknown[],
    defaultMode?: NotificationMode
  ) => Promise<void>;
  DEFAULT_CURRENCY: string;
  ITEMS_PER_PAGE: number;
  MAX_DEALS: number;
}

export function createLatestDealsHandler(deps: LatestDealsHandlerDeps) {
  const liveFetchFailedAt = new Map<string, number>();
  const {
    logger, enforceCooldown, startCommandLog, safeDefer, safeEdit,
    getDealsCacheData, setDealsCache, fetchDeals, loadFetchSnapshot, decodePendingDiscountSnapshot, enrichDealData, dealPassesFilters,
    getGuildSettings, buildDealEmbed, handlePagination,
    DEFAULT_CURRENCY, ITEMS_PER_PAGE, MAX_DEALS
  } = deps;
  const loadEstimate = createLoadEstimate(deps, "reduceri");

  const failures = createFailureLog(logger, "LATEST_DEALS");

  async function handleLatestDeals(interaction: DiscordInteraction) {
    if (!(await enforceCooldown(interaction, "latest reduceri"))) return;
    const endLog = startCommandLog(interaction, "latest reduceri");
    await safeDefer(interaction);

    const guildId = interaction.guild?.id;
    const guild = guildId ? await getGuildSettings(guildId) : null;
    const currency = guild?.currency || DEFAULT_CURRENCY;
    const mode: NotificationMode = guild?.notificationMode || "detailed";

    let deals = getDealsCacheData(currency);
    let snapshotAgeMin: number | null = null;
    if (!deals) {
      const tryLoadSnapshot = async (): Promise<{ deals: DealInfo[]; ageMin: number } | null> => {
        const snapshot = loadFetchSnapshot ? await loadFetchSnapshot(`deals:${currency}`).catch(failures.instead("loadFetchSnapshot", null)) : null;
        const ageMs = snapshot ? timeNow() - new Date(snapshot.fetchedAt).getTime() : Number.POSITIVE_INFINITY;
        const validDeals = snapshot && Array.isArray(snapshot.payload) && ageMs <= SNAPSHOT_FALLBACK_MAX_AGE_MS
          ? snapshot.payload.flatMap(item => { const deal = decodePendingDiscountSnapshot(item); return deal ? [deal] : []; })
          : [];
        if (!validDeals.length) return null;
        return { deals: validDeals, ageMin: Math.max(1, Math.round(ageMs / 60000)) };
      };
      const failedAt = liveFetchFailedAt.get(currency) ?? 0;
      const inNegativeBackoff = timeNow() - failedAt < LIVE_FETCH_NEGATIVE_BACKOFF_MS;
      if (inNegativeBackoff) {
        const fromSnapshot = await tryLoadSnapshot();
        if (fromSnapshot) {
          logger("WARN", "LATEST_DEALS", `Fetch live in backoff negativ dupa esec recent, folosesc snapshot-ul persistat pentru ${currency}`);
          snapshotAgeMin = fromSnapshot.ageMin;
          deals = fromSnapshot.deals;
        }
      }
      if (!deals) {
        const estMs = await loadEstimate.read();
        await safeEdit(interaction, tr`Se incarca: *Durata estimata: **${Math.max(1, Math.ceil(estMs / 1000))} secunde***`);
        const startTime = timeNow();
        try {
          deals = await fetchDeals({ currency });
          liveFetchFailedAt.delete(currency);
          setDealsCache(currency, deals);
          await loadEstimate.record(estMs, timeNow() - startTime);
        } catch (err: unknown) {
          liveFetchFailedAt.set(currency, timeNow());
          const fromSnapshot = await tryLoadSnapshot();
          if (!fromSnapshot) {
            endLog("error", { errorMsg: errorMessage(err) });
            throw commandFailure(err, tr`Nu am putut interoga magazinele.`, "ERR_LATEST_DEALS");
          }
          logger("WARN", "LATEST_DEALS", `Fetch live esuat, folosesc snapshot-ul persistat pentru ${currency}`, errorMessage(err));
          snapshotAgeMin = fromSnapshot.ageMin;
          deals = fromSnapshot.deals;
        }
      }
    }
    const filterGuild: GuildSettings = guild ?? { _id: guildId || "", minDiscountPercent: 70 };
    const top = deals.filter(d => dealPassesFilters(d, filterGuild)).slice(0, MAX_DEALS);
    const storesNote = incompleteStoresNote(deals);
    const incompleteNote = storesNote ? `\n${storesNote}` : "";
    if (!top.length) {
      endLog("no_data");
      throw refusal(tr`Nu am gasit oferte care sa corespunda setarilor serverului.${incompleteNote}`);
    }
    const msg = await safeEdit(interaction, `${snapshotAgeMin === null
      ? success(tr`Oferte incarcate!`)
      : success(tr`Oferte incarcate din ultimul snapshot salvat (fetch-ul live a esuat) - vechime ~${snapshotAgeMin} min.`)}${incompleteNote}`);
    const generateEmbeds = async (page: number, totalP: number, currentMode: NotificationMode) => {
      const chunk = top.slice(page * ITEMS_PER_PAGE, (page + 1) * ITEMS_PER_PAGE);
      const dealsToRender = currentMode === "compact"
        ? chunk
        : await Promise.all(chunk.map(async (deal) => {
            try { return await enrichDealData(deal, currency); }
            catch (err: unknown) {
              logger("WARN", "ENRICH", "Eroare enrich command handler", errorMessage(err));
              return deal;
            }
          }));
      return dealsToRender.map((d) => buildDealEmbed(d, currentMode, currency).setFooter({ text: tr`Pagina ${page + 1}/${totalP}` }));
    };
    endLog("ok", { resultCount: top.length });
    if (msg && interaction.user) {
      await handlePagination(msg, interaction.user.id, "deals", top, ITEMS_PER_PAGE, generateEmbeds, mode);
    }
  }

  return { handleLatestDeals };
}
