"use strict";

import type { SteamAppDetailsSummary, SteamLatestUpdateSizeSummary } from "../../../sources/sourceApis.js";
import {
  embedTitle, INFO_COLOR,
  extractInstallSize,
  requirementValue,
  type DiscordEmbed,
  type SafeCheerioLoad
} from "./gameInfoEmbedPrimitives.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { steamStoreUrl } from "../../../sources/steam/steamStoreLinks.js";

export function buildSystemRequirementsEmbed(query: string, appId: string | number, details: SteamAppDetailsSummary, load: SafeCheerioLoad): DiscordEmbed {
  const minimum = requirementValue(details, "minimum", load);
  const recommended = requirementValue(details, "recommended", load);
  return {
    title: embedTitle("System requirements", details.name || query),
    url: steamStoreUrl(appId),
    color: INFO_COLOR,
    fields: [
      { name: tr`Minim`, value: minimum.slice(0, 1000) || tr`Nedisponibil in metadatele Steam curente.`, inline: false },
      { name: tr`Recomandat`, value: recommended.slice(0, 1000) || tr`Nedisponibil in metadatele Steam curente.`, inline: false }
    ]
  };
}

export function buildGameSizeEmbed(query: string, appId: string | number, details: SteamAppDetailsSummary, load: SafeCheerioLoad, latestUpdate?: SteamLatestUpdateSizeSummary): DiscordEmbed {
  const installSize = extractInstallSize(details, load);
  return {
    title: embedTitle("Game size", details.name || query),
    url: steamStoreUrl(appId),
    color: INFO_COLOR,
    fields: [
      { name: tr`Instalare`, value: installSize ? tr`Aproximativ **${installSize}**` : tr`indisponibil`, inline: true },
      { name: tr`Ultimul update cu dimensiune publicata`, value: latestUpdate?.size ? tr`Aproximativ **${latestUpdate.size}**${latestUpdate.title ? `\n${latestUpdate.title}` : ""}` : tr`indisponibil`, inline: true }
    ],
    footer: { text: tr`Dimensiunea update-ului este afisata numai cand sursa Steam o publica explicit.` }
  };
}
