const SOURCE_DOMAINS: ReadonlyArray<readonly [string, string]> = [
  ["steampowered.com", "steam"],
  ["epicgames.com", "epic"],
  ["gog.com", "gog"],
  ["fortnite.com", "fortnite"],
  ["youtube.com", "youtube"],
  ["minecraft.net", "minecraft"],
  ["mojang.com", "minecraft"],
  ["roblox.com", "roblox"],
  ["amd.com", "amd"],
  ["nvidia.com", "nvidia"],
  ["intel.com", "intel"],
  ["google.com", "google-news"],
  ["ecb.europa.eu", "curs-valutar"]
];

export const OTHER_SOURCE_LABEL = "altele";

export function requestSourceLabel(url: string): string {
  if (!URL.canParse(url)) return OTHER_SOURCE_LABEL;
  const host = new URL(url).hostname.toLowerCase();
  return SOURCE_DOMAINS.find(([domain]) => host === domain || host.endsWith(`.${domain}`))?.[1] ?? OTHER_SOURCE_LABEL;
}
