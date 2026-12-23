import type { RssItem } from "./updateHelpers.js";

export interface DriverRelease {
  item: RssItem;
  version: string;
}

function publishedAtMs(item: RssItem): number {
  const time = Date.parse(String(item.pubDate || ""));
  return Number.isFinite(time) ? time : 0;
}

function compareVersions(left: string, right: string): number {
  const leftParts = left.split(".").map(Number);
  const rightParts = right.split(".").map(Number);
  for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index++) {
    const difference = (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

export function newestVersion(versions: readonly string[]): string | null {
  return versions.reduce<string | null>((newest, version) => newest && compareVersions(newest, version) >= 0 ? newest : version, null);
}

export function newestDriverRelease(items: readonly RssItem[], versionPattern: RegExp): DriverRelease | null {
  let newest: DriverRelease | null = null;
  for (const item of items) {
    const version = String(item.title || "").match(versionPattern)?.[1];
    if (version && (!newest || compareVersions(version, newest.version) > 0)) newest = { item, version };
  }
  return newest;
}

export function newestNewsItem(items: readonly RssItem[], accepts: (title: string) => boolean): RssItem | null {
  let newest: RssItem | null = null;
  for (const item of items) {
    if (!accepts(String(item.title || ""))) continue;
    if (!newest || publishedAtMs(item) > publishedAtMs(newest)) newest = item;
  }
  return newest;
}
