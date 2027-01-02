"use strict";

import { idIfKnown } from "../../shared/knownIds.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { CheerioAPI } from "cheerio";
import type { HttpRequestOptions } from "../httpRequestTypes.js";
import { requestOptionsFor } from "../sourcePolicies.js";
import { dlcPageHasAgeGate, dlcPageLooksLikeStorePage, parseDlcRows } from "./steamDlcPage.js";
import { steamStoreUrl } from "./steamStoreLinks.js";

interface SteamDlcSourceDeps {
  httpReq: (method: string, url: string, options?: HttpRequestOptions) => Promise<{ data: unknown }>;
  safeCheerioLoad: (html: unknown) => CheerioAPI;
  logger: LoggerFunction;
}

export interface GameDlc {
  dlcKey: string;
  name: string;
  price: string;
}

export type FetchGameDlcsOutcome =
  | { status: "ok"; dlcs: GameDlc[] }
  | { status: "age-gate" }
  | { status: "parse-error" }
  | { status: "unavailable" };

export function normalizeDlcKey(id: string | null | undefined, name: string): string {
  const trimmed = idIfKnown(id);
  if (trimmed !== undefined && /^\d+$/.test(trimmed)) return trimmed;
  return `name:${name.toLowerCase().replace(/\s+/g, " ").trim()}`;
}

export const STEAM_DLC_PAGE_LIMIT = 200;

export type SteamDlcSource = {
  fetchGameDlcs: (appId: string | number, country: string) => Promise<FetchGameDlcsOutcome>;
};

export function createSteamDlcSource(deps: SteamDlcSourceDeps): SteamDlcSource {
  async function fetchGameDlcs(appId: string | number, country: string): Promise<FetchGameDlcsOutcome> {
    const url = `${steamStoreUrl(appId)}?cc=${country}&l=english`;
    let html: unknown;
    try {
      const response = await deps.httpReq("GET", url, {
        ...requestOptionsFor("steam-dlc-page"),
        headers: { Cookie: "birthtime=283993201; mature_content=1;" }
      });
      html = response.data;
    } catch (err) {
      deps.logger("WARN", "DLC_SOURCE", `Nu am putut prelua pagina DLC pentru ${appId}`, err);
      return { status: "unavailable" };
    }
    const $ = deps.safeCheerioLoad(html);
    if (dlcPageHasAgeGate($)) return { status: "age-gate" };
    const rows = parseDlcRows($);
    if (!rows.length) return dlcPageLooksLikeStorePage($) ? { status: "ok", dlcs: [] } : { status: "parse-error" };
    return {
      status: "ok",
      dlcs: rows.map(row => ({ dlcKey: normalizeDlcKey(row.id, row.name), name: row.name, price: row.price }))
    };
  }

  return { fetchGameDlcs };
}
