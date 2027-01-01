import fs from "node:fs";
import path from "node:path";

import * as cheerio from "cheerio";

import { decodeSteamDetailsResponse } from "../../sources/responseDecoders.js";
import type { SteamAppDetailsSummary } from "../../sources/sourceApis.js";
import { isRecord, jsonRecord, recordOf, textOf } from "../../shared/unknownValues.js";
import { requiredNumber } from "../requiredValues.js";

export interface RecordedResponse {
  status: number;
  contentType: string;
  body: unknown;
}

export interface Recording {
  recordedAt: string;
  responses: Readonly<Record<string, RecordedResponse>>;
}

export const RECORDING_FILE = path.join(process.cwd(), "test", "fixtures", "recordedStoreResponses.json");

const LONGEST_TEXT = 160;
const LONG_TEXTS_READ_BY_COMMANDS = new Set(["minimum", "recommended"]);
const UNREAD_FIELDS = new Set([
  "about_the_game", "achievements", "author", "background", "background_raw", "capsule_image", "capsule_imagev5", "content_descriptors", "detailed_description",
  "developers", "features", "tags", "dlc", "editions", "extra", "ext_user_account_notice", "keyImages", "large_capsule_image", "legal_notice", "mac_requirements",
  "movies", "package_groups", "packages", "ratings", "reviews", "screenshots", "short_description", "small_capsule_image", "support_info", "supported_languages",
  "linux_requirements", "userPreferredStores"
]);
const READ_FROM_STEAM_PAGE = ".apphub_AppName, .game_area_dlc_row, .game_purchase_discount_countdown";
const READ_FROM_CHANNEL_PAGE = "meta[itemprop=channelId], link[rel=canonical], meta[property='og:title'], title";

export function requestKey(method: string | undefined, url: string): string {
  return `${(method ?? "get").toUpperCase()} ${url}`;
}

function usefulPart(value: unknown, field = ""): unknown {
  if (typeof value === "string") return LONG_TEXTS_READ_BY_COMMANDS.has(field) ? value : value.slice(0, LONGEST_TEXT);
  if (Array.isArray(value)) return value.map(item => usefulPart(item, field));
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([name]) => !UNREAD_FIELDS.has(name)).map(([name, inner]) => [name, usefulPart(inner, name)]));
}

function usefulPage(html: string): string {
  const page = cheerio.load(html);
  page("script, style, img, svg").remove();
  const kept = [...page(READ_FROM_STEAM_PAGE), ...page(READ_FROM_CHANNEL_PAGE)].map(node => page.html(node).replace(/\s+/g, " "));
  return `<html><body>${kept.join("\n")}</body></html>`;
}

export function usefulBody(contentType: string, body: string): unknown {
  if (contentType.includes("json")) return usefulPart(jsonRecord(body));
  if (contentType.includes("html")) return usefulPage(body);
  return body.replace(/<media:group>[\s\S]*?<\/media:group>/g, "");
}

export function readRecording(file = RECORDING_FILE): Recording {
  const stored = jsonRecord(fs.readFileSync(file, "utf8"));
  const responses = Object.entries(recordOf(stored.responses)).map(([key, value]): [string, RecordedResponse] => {
    const response = recordOf(value);
    return [key, { status: requiredNumber(response.status), contentType: textOf(response.contentType), body: response.body }];
  });
  return { recordedAt: textOf(stored.recordedAt), responses: Object.fromEntries(responses) };
}

export interface RecordedGame {
  id: string;
  name: string;
  details: SteamAppDetailsSummary;
}

export function recordedGames(recording: Recording): RecordedGame[] {
  return Object.entries(recording.responses)
    .filter(([key]) => key.includes("/api/appdetails"))
    .flatMap(([, { body }]) => Object.entries(decodeSteamDetailsResponse(body)))
    .flatMap(([id, entry]) => entry?.data?.name ? [{ id, name: entry.data.name, details: entry.data }] : []);
}
