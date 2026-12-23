import test from "node:test";
import assert from "node:assert/strict";

import { rankSteamPatchNote, selectLatestSteamPatchNote } from "../../sources/updates/steamPatchNotes.js";
import { steamNewsText } from "../../sources/updates/steamNewsText.js";

const PATCHES = [
  "Counter-Strike 2 Update",
  "Live Balance Update | December 17, 2026",
  "10.2.2b Backend Patch",
  "RoN v1.6 'The Fifth Gate' Release Changelog (v1.6.1)",
  "EA SPORTS FC 26 version 1.6.5",
  "BATTLEFIELD 6 GAME UPDATE 2.1.3.0",
  "Patch Notes - Update 44.2",
  "Small update, December 21, 2026",
  "Phasmophobia v0.20.0.0 - Compatibility Fix"
];
const RELEASES = [
  "Overwatch Reign of Talon - Season 6: Chasing Shadows Now Live",
  "Steel Hunter 2026: Autumn Launch",
  "Battlefield 6 Season 5: Casino Heist"
];
const OTHER_NEWS = [
  "Art Wishes You a Very Bloody Holiday!",
  "Battlefield 6 - Anticheat Metrics - November",
  "Battlefield 6 - Community Update - Happy Holidays and Happy 2027!",
  "PUBG: BATTLEGROUNDS Weekly Bans Notice (12/14~12/20)",
  "PGC 2026 Grand Finals Day 3 is LIVE!!",
  "Announcing Warrants: A Ready or Not Story",
  "Season 11.5: Dracula Joins the Roster // Dev Vision Vol. 24 | Marvel Rivals",
  "What to expect in the upcoming update. December 2026",
  "Get 90% off STAR WARS Battlefront II: Celebration Edition!",
  "PGC prize pool reaches $6.1M"
];

test("titlurile reale din Steam sunt impartite in patch-uri, lansari si alte stiri", () => {
  for (const title of PATCHES) assert.equal(rankSteamPatchNote(title, []), 2, title);
  for (const title of RELEASES) assert.equal(rankSteamPatchNote(title, []), 1, title);
  for (const title of OTHER_NEWS) assert.equal(rankSteamPatchNote(title, []), 0, title);
});

test("eticheta oficiala patchnotes conteaza mai mult decat titlul", () => {
  assert.equal(rankSteamPatchNote("Community Fixes", ["PatchNotes"]), 2);
  assert.equal(rankSteamPatchNote(undefined, undefined), 0);
});

function item(title: string, date: number, extra: Record<string, unknown> = {}) {
  return { title, date, url: `https://store.steampowered.com/news/${date}`, feed_type: 1, ...extra };
}

test("un patch mai vechi este ales inaintea unei stiri mai noi, iar o lansare doar cand nu exista patch", () => {
  const holiday = item("Art Wishes You a Very Bloody Holiday!", 300, { contents: "thanks for every update, patch and season" });
  const patch = item("Live Balance Update", 200);
  const season = item("Season 6 Now Live", 250);
  assert.equal(selectLatestSteamPatchNote([holiday, patch, season]), patch);
  assert.equal(selectLatestSteamPatchNote([holiday, season]), season);
  assert.equal(selectLatestSteamPatchNote([holiday]), null);
  assert.equal(selectLatestSteamPatchNote([]), null);
});

test("stirile din alte feed-uri sau cu link de imagine nu sunt patch-uri, iar la data egala ramane prima", () => {
  const press = item("Patch notes", 400, { feed_type: 0, feedname: "PCGamer" });
  const image = item("Patch notes", 400, { url: "https://cdn.steamstatic.com/img.png" });
  const announcement = item("Patch A", 100, { feed_type: 0, feedname: "steam_community_announcements" });
  assert.equal(selectLatestSteamPatchNote([press, image, announcement, item("Patch B", 100)]), announcement);
});

test("textul stirii pastreaza titlurile de sectiune si listele, fara marcaj, imagini sau linkuri", () => {
  const text = steamNewsText(
    "[p]\\[ MAPS ][/p][list][*][p]Fixed [b]Cache[/b][/p][/*][*][p]Vezi https://example.com/x acum[/p][/*][/list]" +
    "[img]{STEAM_CLAN_IMAGE}/1/a.png[/img][p]Nivel: \\[CLASSIFIED][/p]"
  );
  assert.equal(text, "[ MAPS ]\n• Fixed Cache\n• Vezi acum\nNivel: [CLASSIFIED]");
  assert.equal(steamNewsText(undefined), "");
});
