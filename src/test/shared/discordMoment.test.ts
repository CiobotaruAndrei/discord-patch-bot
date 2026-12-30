import test from "node:test";
import assert from "node:assert/strict";

import { discordMoment, discordTime } from "../../shared/discordMoment.js";
import { steamStoreUrl } from "../../sources/steam/steamStoreLinks.js";

test("ora Discord este aceeasi pentru data, text ISO sau milisecunde, in stilul cerut", () => {
  const at = new Date("2026-12-30T12:00:00.900Z");
  for (const value of [at, at.toISOString(), at.getTime()]) assert.equal(discordTime(value, "R"), "<t:1798632000:R>");
  assert.equal(discordMoment(at), "<t:1798632000:f>");
  assert.equal(discordMoment(null), "-");
});

test("linkul Steam duce la joc sau la pachetul cerut", () => {
  assert.equal(steamStoreUrl(381210), "https://store.steampowered.com/app/381210");
  assert.equal(steamStoreUrl("42", "bundle"), "https://store.steampowered.com/bundle/42");
});
