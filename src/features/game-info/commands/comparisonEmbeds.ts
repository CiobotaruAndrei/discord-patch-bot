"use strict";

import { CONFIDENCE_LABELS } from "./confidenceLabels.js";
import type { SteamReviewData } from "../../../sources/sourceTypes.js";
import type { SteamAppDetailsSummary } from "../../../sources/sourceApis.js";
import type { ReviewTrendAnalysis } from "../reviewTrendAnalysis.js";
import {
  embedTitle, INFO_COLOR,
  WARNING_COLOR,
  hasCategory,
  normalizeText,
  platformList,
  type DiscordEmbed
} from "./gameInfoEmbedPrimitives.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { steamStoreUrl } from "../../../sources/steam/steamStoreLinks.js";

export function buildReviewTrendEmbed(
  query: string,
  appId: string | number,
  details: SteamAppDetailsSummary,
  review: SteamReviewData,
  analysis: ReviewTrendAnalysis | null = null,
  historyUnreadable = false
): DiscordEmbed {
  if (!review.success) {
    return {
      title: embedTitle("Review trend", details.name || query),
      url: steamStoreUrl(appId),
      color: WARNING_COLOR,
      description: tr`Steam nu a returnat suficiente date de review pentru acest joc.`
    };
  }
  const quality = review.qualityPercent;
  const label = quality >= 85 ? tr`foarte pozitiv` : quality >= 70 ? tr`pozitiv` : quality >= 50 ? tr`mixt` : tr`negativ`;
  const historical = analysis
    ? tr`${analysis.direction === "improving" ? tr`crestere` : analysis.direction === "declining" ? tr`scadere` : tr`stabil`}; ${analysis.qualityDelta >= 0 ? "+" : ""}${analysis.qualityDelta}% si ${analysis.newReviews} review-uri noi in ${analysis.windowDays ?? "?"} zile`
    : historyUnreadable ? tr`Istoricul nu a putut fi citit acum. Incearca din nou peste cateva minute.`
    : tr`Istoric insuficient: sunt necesare snapshot-uri valide din doua ferestre temporale.`;
  const bombing = analysis?.possibleReviewBombing
    ? tr`${analysis.note} Incredere ${CONFIDENCE_LABELS[analysis.confidence]}.`
    : analysis
      ? tr`Nu exista un semnal suficient de puternic pentru review-bombing. Incredere ${CONFIDENCE_LABELS[analysis.confidence]}.`
      : tr`Semnalul de review-bombing nu poate fi evaluat inca.`;
  return {
    title: embedTitle("Review trend", details.name || query),
    url: steamStoreUrl(appId),
    color: INFO_COLOR,
    fields: [
      { name: tr`Stare curenta`, value: tr`${quality}% pozitiv din ${review.totalReviews} review-uri (${label}).`, inline: false },
      { name: tr`Schimbare istorica`, value: historical, inline: false },
      { name: tr`Semnal prudent`, value: bombing, inline: false }
    ]
  };
}

export function buildCrossplayEmbed(query: string, appId: string | number, details: SteamAppDetailsSummary): DiscordEmbed {
  const crossplay = hasCategory(details, "Cross-Platform Multiplayer");
  const steamCloud = hasCategory(details, "Steam Cloud");
  return {
    title: embedTitle("Crossplay", details.name || query),
    url: steamStoreUrl(appId),
    color: INFO_COLOR,
    fields: [
      { name: "Crossplay", value: crossplay ? tr`Detectat pe Steam ca Cross-Platform Multiplayer.` : tr`Nedetectat in metadatele Steam curente.`, inline: false },
      { name: "Cross-save/progression", value: steamCloud ? tr`Steam Cloud este detectat, dar asta nu confirma automat cross-save intre magazine/platforme externe.` : tr`Nedetectat in metadatele Steam curente.`, inline: false }
    ]
  };
}

export function buildPlatformsEmbed(query: string, appId: string | number, details: SteamAppDetailsSummary, externalStores: string[]): DiscordEmbed {
  const platforms = platformList(details);
  const stores = ["Steam", ...externalStores].filter((store, index, list) => list.indexOf(store) === index);
  return {
    title: embedTitle("Platforms", details.name || query),
    url: steamStoreUrl(appId),
    color: INFO_COLOR,
    fields: [
      { name: tr`Platforme Steam`, value: platforms.length ? platforms.join(", ") : tr`Nedetectat in metadatele Steam curente.`, inline: false },
      { name: tr`Magazine detectate in sursele de reduceri`, value: stores.join(", "), inline: false }
    ]
  };
}

function hasExactCategory(details: SteamAppDetailsSummary, name: string): boolean {
  return (details.categories || []).some(category => normalizeText(String(category.description || "")) === normalizeText(name));
}

function cooperativeModes(details: SteamAppDetailsSummary): string[] {
  const modes = [
    hasCategory(details, "Online Co-op") ? "Online co-op" : "",
    hasCategory(details, "LAN Co-op") ? "LAN co-op" : "",
    hasCategory(details, "Shared/Split Screen Co-op") ? "Local/split-screen co-op" : ""
  ].filter(Boolean);
  if (modes.length > 0) return modes;
  return hasExactCategory(details, "Co-op") ? [tr`Co-op (Steam nu precizeaza daca este online sau local)`] : [];
}

export function buildCoopEmbed(query: string, appId: string | number, details: SteamAppDetailsSummary): DiscordEmbed {
  const modes: string[] = [
    hasCategory(details, "Single-player") ? "Single-player" : "",
    ...cooperativeModes(details),
    hasCategory(details, "PvP") ? "PvP" : "",
    hasCategory(details, "MMO") ? "MMO" : ""
  ].filter(Boolean);
  if (!modes.some(mode => mode !== "Single-player") && hasCategory(details, "Multi-player")) modes.push("Multiplayer");
  return {
    title: embedTitle("Co-op", details.name || query),
    url: steamStoreUrl(appId),
    color: INFO_COLOR,
    description: modes.length ? modes.join(", ") : tr`Steam nu listeaza modurile de joc in sursa curenta.`
  };
}
