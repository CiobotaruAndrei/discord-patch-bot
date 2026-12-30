import type { SteamSourceApi } from "./sourceApis.js";
import type { ObserveSource } from "./sourceActivity.js";
import type { FetchGameDlcsOutcome, SteamDlcSource } from "./steam/steamDlcSource.js";
import type { YouTubeSource } from "./youtube/youtubeSource.js";

const DLC_PROBLEMS = {
  ok: null,
  "age-gate": null,
  "parse-error": new Error("pagina de magazin nu a putut fi citita"),
  unavailable: new Error("pagina de magazin nu a raspuns")
} satisfies Record<FetchGameDlcsOutcome["status"], Error | null>;

export type ObservedSources = Pick<SteamSourceApi, "fetchSteamCurrentPlayers"> & SteamDlcSource & YouTubeSource;

export function observedSources(observeSource: ObserveSource, sources: ObservedSources): ObservedSources {
  return {
    fetchSteamCurrentPlayers: appId => observeSource("steam-players", () => sources.fetchSteamCurrentPlayers(appId),
      ({ success }) => success ? null : new Error("raspunsul nu contine numarul de jucatori")),
    fetchGameDlcs: (appId, country) => observeSource("steam-dlc", () => sources.fetchGameDlcs(appId, country),
      ({ status }) => DLC_PROBLEMS[status]),
    resolveYouTubeChannel: input => observeSource("youtube", () => sources.resolveYouTubeChannel(input)),
    fetchYouTubeFeed: channel => observeSource("youtube", () => sources.fetchYouTubeFeed(channel)),
    fetchYouTubeVideoMetadata: video => observeSource("youtube", () => sources.fetchYouTubeVideoMetadata(video))
  };
}
