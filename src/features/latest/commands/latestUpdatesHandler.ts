"use strict";

import { createFailureLog } from "../../../shared/failureLog.js";
import type { CommandLogEnd } from "../../command-presentation/presentationContracts.js";
import { timeNow } from "../../../shared/clock.js";
import type { LoggerFunction } from "../../../shared/logging.js";
import type {
  InteractionGuildRef,
  InteractionUserRef,
  SubcommandOption
} from "../../command-routing/discordInteractionPorts.js";
import type { GameConfig } from "../../../config/configTypes.js";
import type { InteractionMessage } from "../../command-presentation/paginationTypes.js";
import type { EmbeddableUpdate, FetchResult } from "../../../sources/sourceTypes.js";

import { errorMessage } from "../../../shared/errors.js";
import { createLoadEstimate } from "./loadEstimate.js";
import { commandFailure } from "../../command-routing/commandFailure.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { refusal, success } from "../../../shared/commandReply.js";

const SNAPSHOT_FALLBACK_MAX_AGE_MS = 60 * 60 * 1000;

type NotificationMode = "compact" | "detailed";

type DiscordInteraction = {
  guild?: InteractionGuildRef | null;
  user?: InteractionUserRef;
  options: SubcommandOption;
};

type UpdateRecord = FetchResult;

interface GuildSettingsLite {
  enabledGames?: string[];
  notificationMode?: NotificationMode;
}

export interface LatestUpdatesHandlerDeps {
  logger: LoggerFunction;
  enforceCooldown: (interaction: DiscordInteraction, command: string) => Promise<boolean>;
  startCommandLog: (interaction: DiscordInteraction, command: string, extra?: Record<string, unknown>) => CommandLogEnd;
  safeDefer: (interaction: DiscordInteraction) => Promise<unknown>;
  safeEdit: (interaction: DiscordInteraction, payload: unknown) => Promise<InteractionMessage | null>;
  getUpdatesCacheData: () => UpdateRecord[] | null;
  setUpdatesCache: (data: UpdateRecord[]) => void;
  getLatestForAllGames: (games: readonly GameConfig[]) => Promise<UpdateRecord[]>;
  loadFetchSnapshot?: (id: string) => Promise<{ payload: unknown; fetchedAt: Date } | null>;
  decodeUpdateFetchSnapshot: (item: unknown) => FetchResult | null;
  getSystemTimes: () => Promise<{ all?: number }>;
  saveSystemTime: (key: string, value: number) => Promise<unknown>;
  smoothTime: (estimate: number, actual: number) => number;
  getGuildSettings: (guildId: string) => Promise<GuildSettingsLite | null>;
  buildUpdateEmbed: (gameName: string, latest: EmbeddableUpdate, mode: NotificationMode) => { setFooter: (opts: { text: string }) => unknown };
  handlePagination: <TItem, TEmbed>(
    msg: InteractionMessage,
    authorId: string,
    prefix: string,
    items: TItem[],
    itemsPerPage: number,
    generateEmbedsFn: (page: number, totalP: number, mode: NotificationMode) => Promise<TEmbed[]> | TEmbed[],
    defaultMode?: NotificationMode
  ) => Promise<void>;
  ITEMS_PER_PAGE: number;
}

function publishedTime(timestamp: string): number {
  const parsed = Date.parse(timestamp);
  return Number.isFinite(parsed) ? parsed : 0;
}

const MAX_LISTED_MISSING_GAMES = 15;

function missingGamesNote(names: readonly string[]): string {
  if (names.length === 0) return "";
  const hidden = names.length - MAX_LISTED_MISSING_GAMES;
  const listed = names.slice(0, MAX_LISTED_MISSING_GAMES).join(", ");
  return tr`\nFara update disponibil acum pentru: ${listed}${hidden > 0 ? tr` si inca ${hidden}` : ""}.`;
}

export function createLatestUpdatesHandler(deps: LatestUpdatesHandlerDeps) {
  const {
    logger,
    enforceCooldown, startCommandLog, safeDefer, safeEdit,
    getUpdatesCacheData, setUpdatesCache, getLatestForAllGames,
    loadFetchSnapshot, decodeUpdateFetchSnapshot,
    getGuildSettings, buildUpdateEmbed, handlePagination,
    ITEMS_PER_PAGE
  } = deps;
  const loadEstimate = createLoadEstimate(deps, "all");

  const failures = createFailureLog(logger, "LATEST_UPDATES");

  async function handleLatestUpdates(interaction: DiscordInteraction, games: readonly GameConfig[]) {
    if (!(await enforceCooldown(interaction, "latest updates"))) return;
    const endLog = startCommandLog(interaction, "latest updates");
    await safeDefer(interaction);

    const tryLoadUpdatesSnapshot = async (): Promise<{ data: UpdateRecord[]; ageMin: number } | null> => {
      const snapshot = loadFetchSnapshot ? await loadFetchSnapshot("updates").catch(failures.instead("loadFetchSnapshot", null)) : null;
      const ageMs = snapshot ? timeNow() - new Date(snapshot.fetchedAt).getTime() : Number.POSITIVE_INFINITY;
      const valid = snapshot && Array.isArray(snapshot.payload) && ageMs <= SNAPSHOT_FALLBACK_MAX_AGE_MS
        ? snapshot.payload.flatMap(item => { const result = decodeUpdateFetchSnapshot(item); return result ? [result] : []; })
        : [];
      if (!valid.length) return null;
      return { data: valid, ageMin: Math.max(1, Math.round(ageMs / 60000)) };
    };

    let data = getUpdatesCacheData();
    let snapshotAgeMin: number | null = null;
    if (!data) {
      const estMs = await loadEstimate.read();
      await safeEdit(interaction, tr`Se incarca: *Durata estimata: **${Math.max(1, Math.ceil(estMs / 1000))} secunde***`);
      const startTime = timeNow();
      try {
        data = await getLatestForAllGames(games);
        const hasAnyData = data.some(record => record.latest !== null);
        if (hasAnyData) {
          setUpdatesCache(data);
          await loadEstimate.record(estMs, timeNow() - startTime);
        } else {
          const fromSnapshot = await tryLoadUpdatesSnapshot();
          if (fromSnapshot) {
            logger("WARN", "LATEST_UPDATES", "Nicio sursa live nu a returnat date, folosesc snapshot-ul persistat pentru update-uri");
            snapshotAgeMin = fromSnapshot.ageMin;
            data = fromSnapshot.data;
          }
        }
      } catch (err: unknown) {
        const fromSnapshot = await tryLoadUpdatesSnapshot();
        if (!fromSnapshot) {
          endLog("error", { errorMsg: errorMessage(err) });
          throw commandFailure(err, tr`Nu am reusit sa obtin update-urile.`, "ERR_LATEST_UPDATES");
        }
        logger("WARN", "LATEST_UPDATES", "Fetch live esuat, folosesc snapshot-ul persistat pentru update-uri", errorMessage(err));
        snapshotAgeMin = fromSnapshot.ageMin;
        data = fromSnapshot.data;
      }
    }
    const guildId = interaction.guild?.id;
    const guild = guildId ? await getGuildSettings(guildId) : null;
    const guildGames = guild?.enabledGames;
    const enabledGames = Array.isArray(guildGames) ? guildGames : [];
    const enabledSet = enabledGames.length > 0 ? new Set(enabledGames) : null;
    const valid = data.filter(r => !enabledSet || enabledSet.has(r.game.key)).flatMap(r => r.latest !== null ? [{ ...r, latest: r.latest }] : [])
      .sort((left, right) => publishedTime(right.latest.timestamp) - publishedTime(left.latest.timestamp));
    if (!valid.length) {
      endLog("no_data");
      throw refusal(enabledSet
        ? tr`Nu am date disponibile pentru jocurile active ale acestui server.`
        : tr`Nu am date disponibile.`);
    }
    const mode: NotificationMode = guild?.notificationMode || "detailed";
    const shownKeys = new Set(valid.map(record => record.game.key));
    const missingNote = missingGamesNote(games
      .filter(game => (!enabledSet || enabledSet.has(game.key)) && !shownKeys.has(game.key))
      .map(game => game.name));
    const loadedNote = snapshotAgeMin === null
      ? success(tr`Date incarcate!`)
      : success(tr`Update-uri incarcate din ultimul snapshot salvat (fetch-ul live a esuat) - vechime ~${snapshotAgeMin} min.`);
    const msg = await safeEdit(interaction, `${loadedNote}${missingNote}`);
    const generateEmbeds = async (page: number, totalP: number, currentMode: NotificationMode) =>
      valid.slice(page * ITEMS_PER_PAGE, (page + 1) * ITEMS_PER_PAGE).map((r) =>
        buildUpdateEmbed(r.game.name, r.latest, currentMode).setFooter({ text: tr`${r.game.name} - Pagina ${page + 1}/${totalP}` })
      );
    endLog("ok", { resultCount: valid.length });
    if (msg && interaction.user) {
      await handlePagination(msg, interaction.user.id, "upd", valid, ITEMS_PER_PAGE, generateEmbeds, mode);
    }
  }

  return { handleLatestUpdates };
}
