import test from "node:test";
import assert from "node:assert/strict";

import { formatDuration, parseDuration, parseDurationWithin } from "../../shared/durationText.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

test("duratele se parseaza si se reafiseaza fara pierdere", () => {
  for (const [text, expected] of [["8s", 8_000], ["45m", 45 * MINUTE], ["24h", DAY], ["2d", 2 * DAY], ["36h", 36 * HOUR]] as const) {
    assert.equal(parseDuration(text), expected, text);
    assert.equal(formatDuration(expected), text);
  }
});

test("aceeasi durata se poate scrie scurt, cu spatiu sau in cuvinte, in romana si engleza", () => {
  const spellings: Record<string, number> = {
    "30 min": 30 * MINUTE, "30M": 30 * MINUTE, "1 minut": MINUTE, " 1 h ": HOUR, "1 ora": HOUR, "2 ore": 2 * HOUR, "2 hours": 2 * HOUR,
    "1 oră": HOUR, "1 zi": DAY, "20 de zile": 20 * DAY, "3 days": 3 * DAY, "2w": 14 * DAY, "o saptamana": NaN, "1 săptămână": 7 * DAY, "2 saptamani": 14 * DAY
  };
  for (const [text, expected] of Object.entries(spellings)) {
    assert.equal(parseDuration(text), Number.isNaN(expected) ? null : expected, text);
  }
});

test("un text care nu este o durata intreaga si pozitiva este refuzat", () => {
  for (const text of ["", "maine", "0m", "-5m", "1.5h", "30", "h", "2h 30m", "5 parsec", "9".repeat(30) + "d"]) {
    assert.equal(parseDuration(text), null, text);
  }
});

test("limitele fiecarei comenzi sunt incluse, iar ce le depaseste este refuzat", () => {
  const limits = { min: MINUTE, max: 28 * DAY };
  assert.equal(parseDurationWithin("1m", limits), MINUTE);
  assert.equal(parseDurationWithin("4w", limits), 28 * DAY);
  assert.equal(parseDurationWithin("59s", limits), null);
  assert.equal(parseDurationWithin("29d", limits), null);
  assert.equal(parseDurationWithin("1s", { max: DAY }), 1_000);
});
