import type { ConditionalGet } from "./updatesContracts.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { NormalizedUpdate, PatchUpdate } from "../sourceTypes.js";
import { selectLatestSteamPatchNote } from "./steamPatchNotes.js";
import { steamNewsText } from "./steamNewsText.js";
import { NoUpdateAvailableError } from "../sourceOutcome.js";
import { requestOptionsFor } from "../sourcePolicies.js";
import { decodeSteamNewsResponse } from "../responseDecoders.js";
import { numberFrom, textFrom } from "../../shared/plainValues.js";

interface SteamUpdatesDeps {
  conditionalGet: ConditionalGet;
  normalizeUpdate: (data: PatchUpdate) => NormalizedUpdate;
  cleanText: (text: unknown) => string;
}

function createSteamUpdates(deps: SteamUpdatesDeps) {
  async function fetchSteamUpdate(game: GameConfig): Promise<NormalizedUpdate> {
    const { conditionalGet, normalizeUpdate, cleanText } = deps;
    if (!game.appId) throw new Error(`Jocul ${game.key} nu are appId Steam in config.json`);
    const url = `https://api.steampowered.com/ISteamNews/GetNewsForApp/v0002/?appid=${game.appId}&count=50&format=json`;
    return conditionalGet(url, (raw) => {
      const data = decodeSteamNewsResponse(raw);
      const newsitems = data.appnews?.newsitems || [];
      if (newsitems.length === 0) throw new Error("Feed-ul de stiri Steam este gol.");
      const latest = selectLatestSteamPatchNote(newsitems);
      if (!latest) throw new NoUpdateAvailableError(`Niciun patch note Steam in ultimele ${newsitems.length} stiri pentru ${game.key}.`);
      if (latest.gid === undefined || latest.gid === null || latest.gid === "") {
        throw new Error("Steam newsitem fără gid — posibil schema drift în feed-ul ISteamNews.");
      }
      const text = steamNewsText(latest.contents);
      const timestamp = computeSteamTimestamp(latest.date);
      return normalizeUpdate({
        id: textFrom(latest.gid),
        title: cleanText(latest.title),
        link: textFrom(latest.url),
        excerpt: text,
        fullText: text,
        timestamp
      });
    }, requestOptionsFor("steam-updates-feed"));
  }

  function computeSteamTimestamp(rawDate: unknown): string {
    const epochSec = numberFrom(rawDate);
    if (!Number.isFinite(epochSec) || epochSec <= 0) return "";
    const d = new Date(epochSec * 1000);
    return Number.isNaN(d.getTime()) ? "" : d.toISOString();
  }

  return { fetchSteamUpdate };
}

export { createSteamUpdates };
