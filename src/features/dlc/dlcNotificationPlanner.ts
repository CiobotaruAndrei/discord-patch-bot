"use strict";

import { idIfKnown } from "../../shared/knownIds.js";
import type { GameDlc } from "../../sources/steam/steamDlcSource.js";
import { dlcSeenDedupKey, type SeenDlcEntry } from "../seen-items/seenDlcKeys.js";
import type { NotificationEmbed } from "../guild-config/notificationSettingsTypes.js";
import { tr } from "../../shared/language/botLanguage.js";
import { steamStoreUrl } from "../../sources/steam/steamStoreLinks.js";

interface DlcGameRef {
  key: string;
  name: string;
  appId?: string | number | null | undefined;
}

export interface DlcCandidate {
  gameKey: string;
  gameName: string;
  appId: string | undefined;
  dlc: GameDlc;
}

const DEFAULT_DLC_EMBED_COLOR = 0x1b2838;

export function planDlcCandidates(
  games: readonly DlcGameRef[],
  dlcsByGame: Map<string, GameDlc[]>,
  limit: number,
  alreadySeen: readonly SeenDlcEntry[] = []
): DlcCandidate[] {
  const seen = new Set(alreadySeen.map(entry => dlcSeenDedupKey(entry.gameKey, entry.dlcKey)));
  const candidates: DlcCandidate[] = [];
  for (const game of games) {
    if (candidates.length >= limit) break;
    const gameKey = idIfKnown(game?.key);
    if (!gameKey) continue;
    const dlcs = dlcsByGame.get(gameKey);
    if (!dlcs?.length) continue;
    const appId = idIfKnown(game.appId);
    const seenKeys = new Set<string>();
    for (const dlc of dlcs) {
      if (candidates.length >= limit) break;
      const dlcKey = idIfKnown(dlc?.dlcKey);
      const name = String(dlc?.name ?? "").trim();
      if (!dlcKey || !name || seenKeys.has(dlcKey)) continue;
      seenKeys.add(dlcKey);
      if (seen.has(dlcSeenDedupKey(gameKey, dlcKey))) continue;
      candidates.push({ gameKey, gameName: String(game.name ?? gameKey), appId, dlc: { dlcKey, name, price: dlc.price } });
    }
  }
  return candidates;
}

export function collectBaselineDlcEntries(
  games: readonly DlcGameRef[],
  dlcsByGame: Map<string, GameDlc[]>
): Array<{ gameKey: string; dlcKey: string }> {
  const entries: Array<{ gameKey: string; dlcKey: string }> = [];
  for (const game of games) {
    const gameKey = idIfKnown(game?.key);
    if (!gameKey) continue;
    const dlcs = dlcsByGame.get(gameKey);
    if (!dlcs?.length) continue;
    for (const dlc of dlcs) {
      const dlcKey = idIfKnown(dlc?.dlcKey);
      if (dlcKey) entries.push({ gameKey, dlcKey });
    }
  }
  return entries;
}

function dlcStoreUrl(candidate: DlcCandidate): string {
  const storeId = /^\d+$/.test(candidate.dlc.dlcKey) ? candidate.dlc.dlcKey : candidate.appId;
  return storeId ? steamStoreUrl(storeId) : "";
}

export function buildDlcEmbed(candidate: DlcCandidate, color: number = DEFAULT_DLC_EMBED_COLOR): NotificationEmbed {
  const storeUrl = dlcStoreUrl(candidate);
  const priceLine = candidate.dlc.price ? tr`\nPret: ${candidate.dlc.price}` : "";
  return {
    title: tr`DLC nou: ${candidate.gameName}`,
    ...(storeUrl ? { url: storeUrl } : {}),
    description: `**${candidate.dlc.name}**${priceLine}`,
    color
  };
}
