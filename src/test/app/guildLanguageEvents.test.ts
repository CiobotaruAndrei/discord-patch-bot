import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";

import { deliverEventsInGuildLanguage } from "../../app/runtime/guildLanguageEvents.js";
import { currentLanguage } from "../../shared/language/botLanguage.js";
import { createGuildLanguages } from "../../shared/language/guildLanguage.js";

test("fiecare eveniment Discord ruleaza in limba serverului din care vine, iar in privat in limba din Discord a utilizatorului", () => {
  const guildLanguages = createGuildLanguages(async () => null);
  guildLanguages.remember("ev-en", "en");
  const client = new EventEmitter<Record<string, unknown[]>>();
  deliverEventsInGuildLanguage(client, guildLanguages);
  const heard: string[] = [];
  const events: [string, unknown[]][] = [
    ["messageCreate", [{ guildId: "ev-en" }]],
    ["guildMemberAdd", [{ guild: { id: "ev-en" } }]],
    ["guildAuditLogEntryCreate", [{ id: "intrare" }, { id: "ev-en" }]],
    ["guildCreate", [{ id: "ev-en" }]],
    ["messageCreate", [{ guildId: "ev-ro" }]],
    ["clientReady", [{ user: { id: "ev-en" } }]],
    ["interactionCreate", [{ guildId: null, locale: "en-US" }]],
    ["interactionCreate", [{ guildId: null, locale: "ro" }]],
    ["interactionCreate", [{ guildId: "ev-ro", locale: "en-US" }]]
  ];
  for (const [event, args] of events) {
    client.once(event, (...received: unknown[]) => { heard.push(currentLanguage()); assert.deepEqual(received, args); });
    client.emit(event, ...args);
  }
  assert.deepEqual(heard, ["en", "en", "en", "en", "ro", "ro", "en", "ro", "ro"]);
});
