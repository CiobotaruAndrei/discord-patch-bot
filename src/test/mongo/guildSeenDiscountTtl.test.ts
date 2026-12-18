import test from "node:test";
import assert from "node:assert/strict";

import { testMongoModels } from "../mongoModelsTestKit.js";
import type { TestMongoModels } from "../mongoModelsTestKit.js";
import { valueAt } from "../recordedValuePath.js";

function attachOnce(): TestMongoModels {
  return testMongoModels({ GUILD_SEEN_DISCOUNT_TTL_DAYS: 45 });
}

function findTtlSeconds(model: TestMongoModels["GuildSeenDiscountModel"] | TestMongoModels["GuildSeenUpdateModel"], field: string): number | null {
  for (const [keys, opts] of model.schema.indexes()) {
    const ttl = valueAt(opts, "expireAfterSeconds");
    if (valueAt(keys, field) === 1 && typeof ttl === "number") {
      return ttl;
    }
  }
  return null;
}

test("GuildSeenDiscount: index TTL pe seenAt mentine setul de dedup marginit (clamp 30..365 zile, default 60)", () => {
  const target = attachOnce();
  const model = target.GuildSeenDiscountModel;
  const ttl = findTtlSeconds(model, "seenAt");
  assert.notEqual(ttl, null, "GuildSeenDiscount trebuie sa aiba index TTL pe seenAt");
  assert.equal(ttl, 45 * 86_400, "TTL-ul schemei provine din env.GUILD_SEEN_DISCOUNT_TTL_DAYS injectat (45 zile), nu din process.env citit local");
});

test("GuildSeenUpdate: NU are TTL pe seenAt (latest poate ramane valid la nesfarsit -> un TTL ar re-notifica jocurile dormante)", () => {
  const target = attachOnce();
  const model = target.GuildSeenUpdateModel;
  const ttl = findTtlSeconds(model, "seenAt");
  assert.equal(ttl, null, "GuildSeenUpdate nu trebuie sa expire: ar reaparea ca nevazut si ar re-trimite patch-ul curent al jocurilor inactive");
});
