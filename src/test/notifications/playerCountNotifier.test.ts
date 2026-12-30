import test from "node:test";
import assert from "node:assert/strict";
import { createPlayerCountNotifier } from "../../features/player-count/playerCountNotifier.js";
import { noneQueued } from "../outboundChannelTestKit.js";

test("playerCountNotifier: dezactiveaza abonarea pe eroare Discord permanenta (10003) fara a consuma claimChange", async () => {
  let claimed = 0;
  const updateFilters: Array<Record<string, unknown>> = [];
  const notifier = createPlayerCountNotifier({
    adminAlert: async () => undefined,
    GuildModel: {
      find: () => ({ lean: async () => [{ _id: "g-pc", playerCountChannelId: "dead-ch", playerCountSubscribed: true }] }),
      updateOne: async (filter, _update) => {
        updateFilters.push(filter);
        return { modifiedCount: 1 };
      }
    },
    logger: () => undefined,
    concurrency: 1,
    listWatched: async () => new Map(),
    claimChange: async () => {
      claimed += 1;
      return { significant: true, absoluteChange: 5000, percentChange: 50, direction: "up" };
    },
    releaseChange: async () => true
  });

  await notifier.notifyPlayerCountChanges(
    {
      channels: {
        fetch: async () => {
          throw Object.assign(new Error("Unknown Channel"), { code: 10003 });
        }
      }
    },
    { key: "cs2", name: "CS2", type: "steam", appId: "730" },
    15000,
    new Date()
  );

  assert.equal(claimed, 0);
  assert.deepEqual(updateFilters, [{ _id: "g-pc", playerCountChannelId: "dead-ch" }]);
});

test("o alerta player-count netrimisa din cauza unei erori temporare elibereaza schimbarea pentru ciclul urmator", async () => {
  const at = new Date("2026-12-23T10:00:00.000Z");
  const previous = { guildId: "g-pc", gameKey: "cs2", appId: "730", playerCount: 10000, fetchedAt: new Date(at.getTime() - 3_600_000) };
  const released: unknown[] = [];
  const disabled: unknown[] = [];
  const notifier = createPlayerCountNotifier({
    adminAlert: async () => undefined,
    GuildModel: {
      find: () => ({ lean: async () => [{ _id: "g-pc", playerCountChannelId: "ch", playerCountSubscribed: true }] }),
      updateOne: async filter => { disabled.push(filter); return { modifiedCount: 1 }; }
    },
    logger: () => undefined,
    concurrency: 1,
    listWatched: async () => new Map([["g-pc", previous]]),
    claimChange: async () => ({ significant: true, absoluteChange: 5000, percentChange: 50, direction: "up" }),
    releaseChange: async (record, claimed) => { released.push([record, claimed]); return true; }
  });
  await notifier.notifyPlayerCountChanges(
    { channels: { fetch: async () => ({ id: "ch", alreadyQueued: noneQueued, send: async () => { throw new Error("Discord 503"); } }) } },
    { key: "cs2", name: "CS2", type: "steam", appId: "730" },
    15000,
    at
  );
  assert.deepEqual(released, [[previous, { playerCount: 15000, fetchedAt: at }]]);
  assert.deepEqual(disabled, []);
});
