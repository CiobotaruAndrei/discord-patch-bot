import test from "node:test";
import assert from "node:assert/strict";

import mod from "../../features/bot-status/commands/sourcesStatusHandler.js";
import { buildSourcesStatusEmbed } from "../../features/bot-status/commands/sourcesStatusView.js";
import { summarizeSourceHealth } from "../../sources/sourceHealth.js";

test("buildSourcesStatusEmbed afiseaza store-uri, feed-uri si vechimea ultimului fetch", () => {
  const now = new Date("2026-06-23T15:00:00.000Z");
  const embed = buildSourcesStatusEmbed(
    [
      { key: "cs2", name: "CS2" },
      { key: "fortnite", name: "Fortnite" }
    ],
    {
      fetchedAt: new Date("2026-06-23T14:50:00.000Z"),
      payload: [
        { game: { key: "cs2" }, latest: { id: "u1" }, error: null },
        { game: { key: "fortnite" }, latest: null, error: "schema drift" }
      ]
    },
    [
      {
        currency: "USD",
        fetchedAt: new Date("2026-06-23T14:45:00.000Z"),
        payload: [
          { store: "Steam", title: "Deal 1" },
          { store: "Epic Games", title: "Deal 2" },
          { store: "GOG", title: "Deal 3" }
        ]
      }
    ],
    null,
    {},
    now
  );

  assert.match(embed.description, /Steam: OK/);
  assert.match(embed.description, /Epic: OK/);
  assert.match(embed.description, /GOG: OK/);
  assert.match(embed.description, /Update feed CS2: OK/);
  assert.match(embed.description, /Update feed Fortnite: eroare/);
  assert.match(embed.description, /Ultimul fetch: acum 10 minute/);
  assert.equal(embed.color, 0xe67e22);
});

test("/sources status arata si daca paginile de stare ale serverelor raspund", () => {
  const now = new Date("2026-12-30T12:00:00.000Z");
  const { description } = buildSourcesStatusEmbed([], null, [], null, {
    "epic-server-status": { lastAnsweredAt: now, lastFailedAt: null, lastFailure: "" },
    "roblox-server-status": { lastAnsweredAt: null, lastFailedAt: now, lastFailure: "timeout" }
  }, now);
  assert.match(description, /Stare servere Epic: OK \(ultimul raspuns/);
  assert.match(description, /Stare servere Roblox: eroare \(nu a raspuns niciodata, ultima cerere a esuat: timeout\)/);
});

test("buildSourcesStatusEmbed randeaza sumarul de sanatate al surselor si listeaza sursele cu probleme (R11 #1)", () => {
  const now = new Date("2026-06-23T15:00:00.000Z");
  const health = summarizeSourceHealth([
    { key: "cs2", fails: 0, cooldownUntil: null, schemaDriftFails: 0 },
    { key: "dota", fails: 3, cooldownUntil: null, schemaDriftFails: 0 },
    { key: "fortnite", fails: 5, cooldownUntil: new Date("2026-06-23T15:10:00.000Z"), schemaDriftFails: 0 },
    { key: "minecraft", fails: 0, cooldownUntil: null, schemaDriftFails: 4 }
  ], now);
  const embed = buildSourcesStatusEmbed([{ key: "cs2", name: "CS2" }], null, [], health, {}, now);
  assert.match(embed.description, /Sanatate surse \(circuit breaker\): 1\/4 sanatoase, 1 degradate, 1 in cooldown, 1 schema-drift/);
  assert.match(embed.description, /dota \(degradata\)/);
  assert.match(embed.description, /fortnite \(in cooldown\)/);
  assert.match(embed.description, /minecraft \(schema-drift\)/);
  assert.equal(embed.color, 0xe67e22, "cooldown/schema-drift => portocaliu");
});

test("summarizeSourceHealth: cooldown activ domina, fails->degradat, schemaDrift->drift, cooldown expirat->dupa fails/drift", () => {
  const now = new Date("2026-06-23T15:00:00.000Z");
  const s = summarizeSourceHealth([
    { key: "a", fails: 0, cooldownUntil: null, schemaDriftFails: 0 },
    { key: "b", fails: 2, cooldownUntil: new Date("2026-06-23T15:05:00.000Z"), schemaDriftFails: 1 },
    { key: "c", fails: 0, cooldownUntil: new Date("2026-06-23T14:55:00.000Z"), schemaDriftFails: 3 },
    { key: "d", fails: 1, cooldownUntil: "not-a-date", schemaDriftFails: 0 }
  ], now);
  assert.equal(s.healthy, 1);
  assert.equal(s.coolingDown, 1, "b are cooldown activ => cooling-down, indiferent de fails/drift");
  assert.equal(s.schemaDrift, 1, "c are cooldown expirat + schemaDrift => schema-drift");
  assert.equal(s.degraded, 1, "d are fails, cooldown invalid ignorat => degradat");
  assert.deepEqual(s.unhealthy.map(u => u.key), ["b", "c", "d"], "sortate alfabetic");
});

test("/sources status incarca snapshot-urile si raspunde ephemeral", async () => {
  const edits: unknown[] = [];
  const handler = mod.createSourcesStatusHandler({
    logger: () => undefined,
    enforceCooldown: async () => true,
    startCommandLog: () => () => undefined,
    safeDefer: async (_interaction, ephemeral) => {
      assert.equal(ephemeral, true);
    },
    safeEdit: async (_interaction, payload) => {
      edits.push(payload);
      return payload;
    },
    loadFetchSnapshot: async () => ({ payload: [], fetchedAt: new Date() }),
    loadDealsFetchSnapshots: async () => [],
    loadSourceActivity: async () => ({}),
    MessageFlags: { Ephemeral: 64 }
  });

  await handler.handleSourcesStatus({
    commandName: "sources",
    guild: { id: "g1" },
    deferred: false,
    replied: false,
    isChatInputCommand: () => true,
    reply: async payload => payload,
    followUp: async payload => payload,
    options: { getSubcommand: () => "status" }
  }, [{ key: "cs2", name: "CS2" }]);

  assert.equal(edits.length, 1);
  assert.match(JSON.stringify(edits[0]), /Status surse/);
});

test("/sources status spune ca starea nu a putut fi citita, nu ca lipsesc datele", async () => {
  const outcomes: string[] = [];
  const handler = mod.createSourcesStatusHandler({
    logger: () => undefined,
    enforceCooldown: async () => true,
    startCommandLog: () => outcome => { outcomes.push(outcome ?? ""); },
    safeDefer: async () => undefined,
    safeEdit: async () => assert.fail("nu exista date de aratat"),
    loadFetchSnapshot: async () => null,
    loadDealsFetchSnapshots: async () => [],
    loadSourceActivity: async () => ({}),
    loadSourceHealth: async () => { throw new Error("baza de date nu raspunde"); },
    MessageFlags: { Ephemeral: 64 }
  });

  await assert.rejects(() => handler.handleSourcesStatus({
    commandName: "sources",
    guild: { id: "g1" },
    deferred: false,
    replied: false,
    isChatInputCommand: () => true,
    reply: async payload => payload,
    followUp: async payload => payload,
    options: { getSubcommand: () => "status" }
  }, []), /Starea surselor nu a putut fi citita acum/);
  assert.deepEqual(outcomes, ["error"]);
});

test("buildSourcesStatusEmbed arata OK pentru o sursa care raspunde, dar nu are niciun patch note", () => {
  const embed = buildSourcesStatusEmbed([{ key: "battlefront2", name: "Battlefront II" }], {
    fetchedAt: new Date(),
    payload: [{ game: { key: "battlefront2" }, latest: null, error: null, outcome: "no-update" }]
  }, []);
  assert.match(embed.description, /Update feed Battlefront II: OK \(niciun patch note recent\)/);
});

test("/sources status nu prezinta un joc neurmarit drept sursa cu probleme", () => {
  const now = new Date("2026-06-23T15:00:00.000Z");
  const embed = buildSourcesStatusEmbed(
    [{ key: "cs2", name: "CS2" }, { key: "dota2", name: "Dota 2" }],
    { fetchedAt: now, payload: [{ game: { key: "cs2" }, latest: { id: "u1" }, error: null }] },
    [{ currency: "USD", fetchedAt: now, payload: [{ store: "Steam" }, { store: "Epic Games" }, { store: "GOG" }] }],
    null,
    {},
    now
  );
  assert.match(embed.description, /Update feed Dota 2: neverificata \(niciun server abonat nu urmareste jocul\)/);
  assert.equal(embed.color, 0x2ecc71);
});

test("buildSourcesStatusEmbed arata toate jocurile si se scurteaza numai la limita mesajului", () => {
  const games = (count: number, prefix: string) => Array.from({ length: count }, (_, index) => ({ key: `${prefix}${index}`, name: `${prefix}${index}` }));
  const full = buildSourcesStatusEmbed(games(26, "Joc"), null, []);
  assert.match(full.description, /Update feed Joc25:/);
  assert.doesNotMatch(full.description, /inca \d+ surse/);

  const long = buildSourcesStatusEmbed(games(300, "Joc cu nume lung "), null, []);
  assert.ok(long.description.length <= 4096, "descrierea unui embed Discord are cel mult 4096 de caractere");
  const shown = long.description.match(/Update feed/g)?.length ?? 0;
  assert.match(long.description, new RegExp(`inca ${308 - 8 - shown} surse care nu incap`));
});

test("/sources status arata cand un magazin a raspuns numai partial", () => {
  const fetchedAt = new Date();
  const epicLine = (payload: object[]) => buildSourcesStatusEmbed([], null, [{ currency: "USD", fetchedAt, payload }]).description.split("\n")[1];
  assert.equal(epicLine([{ store: "Epic Games", partialStoreFeed: true }]), "Epic: OK (date partiale: magazinul a raspuns incomplet)");
  assert.equal(epicLine([{ store: "Epic Games" }]), "Epic: OK");
});

test("/sources status arata ultimul raspuns de la YouTube, DLC-uri, recenzii, jucatori si cursul valutar", () => {
  const now = new Date("2026-12-30T12:00:00.000Z");
  const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
  const embed = buildSourcesStatusEmbed([], { fetchedAt: now, payload: [] }, [{ currency: "USD", fetchedAt: now, payload: [{ store: "Steam" }, { store: "Epic Games" }, { store: "GOG" }] }], null, {
    youtube: { lastAnsweredAt: minutesAgo(90), lastFailedAt: minutesAgo(1), lastFailure: "Request failed with status code 503" },
    "steam-dlc": { lastAnsweredAt: minutesAgo(10), lastFailedAt: null, lastFailure: "" },
    "steam-reviews": { lastAnsweredAt: minutesAgo(5), lastFailedAt: minutesAgo(1), lastFailure: "timeout" },
    "steam-players": { lastAnsweredAt: null, lastFailedAt: minutesAgo(1), lastFailure: "timeout" }
  }, now);
  const shown = (minutes: number) => `<t:${minutesAgo(minutes).getTime() / 1000}:R>`;
  assert.deepEqual(embed.description.split("\n").slice(3, 8), [
    `YouTube: eroare (ultimul raspuns ${shown(90)}, ultima cerere a esuat: Request failed with status code 503)`,
    `DLC-uri Steam: OK (ultimul raspuns ${shown(10)})`,
    `Recenzii Steam: OK (ultimul raspuns ${shown(5)}, ultima cerere a esuat: timeout)`,
    "Jucatori Steam: eroare (nu a raspuns niciodata, ultima cerere a esuat: timeout)",
    "Curs valutar: neverificata (nu a fost intrebata inca)"
  ]);
  assert.equal(embed.color, 0xe67e22);
});

test("/sources status arata si daca paginile de stare ale serverelor raspund", () => {
  const now = new Date("2026-12-30T12:00:00.000Z");
  const { description } = buildSourcesStatusEmbed([], null, [], null, {
    "epic-server-status": { lastAnsweredAt: now, lastFailedAt: null, lastFailure: "" },
    "roblox-server-status": { lastAnsweredAt: null, lastFailedAt: now, lastFailure: "timeout" }
  }, now);
  assert.match(description, /Stare servere Epic: OK \(ultimul raspuns/);
  assert.match(description, /Stare servere Roblox: eroare \(nu a raspuns niciodata, ultima cerere a esuat: timeout\)/);
});
