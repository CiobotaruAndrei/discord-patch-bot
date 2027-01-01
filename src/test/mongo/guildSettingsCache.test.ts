import test from "node:test";
import { createGuildSettingsEventBus } from "../../infra/mongo/guildSettingsEventBus.js";
import assert from "node:assert/strict";
import { guildChangePublisher } from "../../infra/mongo/models.js";
import type { GuildSettingsChangedListener } from "../../infra/mongo/guildSettingsEventBus.js";

const cacheBus = createGuildSettingsEventBus();
const publishGuildSettingsChanged = (guildId: string): void => cacheBus.publish(guildId);
const subscribeGuildSettingsChanged = (listener: GuildSettingsChangedListener): (() => void) => cacheBus.subscribe(listener);
const publishChangedGuild = guildChangePublisher(cacheBus);

import { createGuildSettings } from "../../infra/mongo/guildSettings.js";
import { itemAt } from "../itemAt.js";
import { describeValue } from "../../shared/plainValues.js";

test("hook-ul post-query al schemei guild publica GuildSettingsChanged pentru _id string si _id.$in (inclusiv updateMany)", () => {
  const published: string[] = [];
  const unsubscribe = subscribeGuildSettingsChanged((guildId: string) => { published.push(guildId); });
  try {
    publishChangedGuild.call({ getFilter: () => ({ _id: "guild-hook-1" }) });
    publishChangedGuild.call({ getFilter: () => ({ _id: { $in: ["a", "b"] } }) });
    publishChangedGuild.call({ getFilter: () => ({}) });
    assert.deepEqual(published, ["guild-hook-1", "a", "b"], "publica pentru _id string si _id.$in; filtrele fara _id nu emit nimic");
  } finally {
    unsubscribe();
  }
});

function makeContext(maxSize: number, fetchedIds: string[]): Parameters<typeof createGuildSettings>[0] {
  return {
    guildSlices: [],
    guildSettingsBus: createGuildSettingsEventBus(),
    env: {
      GUILD_CACHE_TTL_MS: 60_000,
      GUILD_CACHE_MAX_SIZE: maxSize
    },
    GuildModel: {
      findById(id: string) {
        fetchedIds.push(id);
        return {
          lean: async () => ({ _id: id, marker: `data-for-${id}` })
        };
      }
    }
  };
}

test("guildSettingsCache evicts oldest entries past GUILD_CACHE_MAX_SIZE", async () => {
  const fetched: string[] = [];
  const target = makeContext(3, fetched);
  const context = createGuildSettings(target);
  const ids = ["evict-g1", "evict-g2", "evict-g3", "evict-g4"];

  await context.getGuildSettings(itemAt(ids, 0));
  await context.getGuildSettings(itemAt(ids, 1));
  await context.getGuildSettings(itemAt(ids, 2));
  assert.ok(context.getGuildCacheSize() >= 3,
    "all three working-set entries must be cached after first fetch");

  await context.getGuildSettings(itemAt(ids, 3));

  await context.getGuildSettings(itemAt(ids, 0));
  assert.equal(fetched.filter(id => id === ids[0]).length, 2,
    `${describeValue(ids[0])} must be re-fetched after eviction past cap`);
});

test("touching an entry refreshes its LRU position", async () => {
  const fetched: string[] = [];
  const target = makeContext(3, fetched);
  const context = createGuildSettings(target);
  const ids = ["touch-g1", "touch-g2", "touch-g3", "touch-g4"];

  await context.getGuildSettings(itemAt(ids, 0));
  await context.getGuildSettings(itemAt(ids, 1));
  await context.getGuildSettings(itemAt(ids, 2));

  await context.getGuildSettings(itemAt(ids, 0));
  await context.getGuildSettings(itemAt(ids, 3));

  await context.getGuildSettings(itemAt(ids, 0));
  await context.getGuildSettings(itemAt(ids, 1));

  assert.equal(fetched.filter(id => id === ids[0]).length, 1,
    `${describeValue(ids[0])} stayed cached after the touch (only fetched once)`);
  assert.equal(fetched.filter(id => id === ids[1]).length, 2,
    `${describeValue(ids[1])} was evicted by the bump, then re-fetched`);
});

test("GuildSettingsChanged invalideaza intrarea si forteaza recitirea din Mongo", async () => {
  const fetched: string[] = [];
  const target = makeContext(3, fetched);
  const context = createGuildSettings(target);
  const guildId = "changed-guild";
  await context.getGuildSettings(guildId);
  await context.getGuildSettings(guildId);
  target.guildSettingsBus.publish(guildId);
  await context.getGuildSettings(guildId);
  assert.equal(fetched.filter(id => id === guildId).length, 2, "invalidarea vine pe magistrala injectata in context");
});

test("o publicare pe alta magistrala nu invalideaza cache-ul acestui context", async () => {
  const fetched: string[] = [];
  const target = makeContext(3, fetched);
  const context = createGuildSettings(target);
  const guildId = "isolated-guild";
  await context.getGuildSettings(guildId);
  publishGuildSettingsChanged(guildId);
  await context.getGuildSettings(guildId);
  assert.equal(
    fetched.filter(id => id === guildId).length,
    1,
    "cat timp exista un singleton, orice runtime din proces invalida cache-ul oricarui alt runtime"
  );
});


test("a doua instanta de setari nu schimba baza si nici magistrala primei instante", async () => {
  const fetchedByFirst: string[] = [];
  const fetchedBySecond: string[] = [];
  const firstTarget = makeContext(3, fetchedByFirst);
  const first = createGuildSettings(firstTarget);
  const second = createGuildSettings(makeContext(3, fetchedBySecond));

  await first.getGuildSettings("g1");
  assert.deepEqual([fetchedByFirst, fetchedBySecond], [["g1"], []], "prima instanta citeste din baza ei");
  assert.equal(second.getGuildCacheSize(), 0, "cache-ul primei instante nu se vede in a doua");

  firstTarget.guildSettingsBus.publish("g1");
  assert.equal(first.getGuildCacheSize(), 0, "prima instanta ramane abonata dupa crearea celei de-a doua");
});
