import type { SliceUpdate } from "../../shared/guildSliceWritePlan.js";
import test from "node:test";
import assert from "node:assert/strict";

import { createModerationStore } from "../../features/moderation/moderationStore.js";
import { MODERATION_FIELDS } from "../../shared/guildModerationFields.js";
import { getModerationState } from "../../features/moderation/moderationStateReader.js";
import { saveTimeout } from "../../features/moderation/sanctionRepository.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";

type Doc = Record<string, unknown>;

function spion(seed: Record<string, Doc> = {}) {
  const store: Record<string, Doc> = { ...seed };
  const scrieri: Array<{ filter: Doc; update: unknown; options?: Doc | undefined }> = [];
  return {
    store,
    scrieri,
    model: {
      async findOne(filter: Doc): Promise<Doc | null> {
        const doc = store[requiredText(filter._id)];
        return doc ? { ...doc } : null;
      },
      async findOneAndUpdate(filter: Doc, update: SliceUpdate, options?: Doc): Promise<Doc | null> {
        scrieri.push({ filter, update, options });
        return store[requiredText(filter._id)] ?? null;
      },
      async updateOne(filter: Doc, update: SliceUpdate, options?: Doc) {
        scrieri.push({ filter, update, options });
        const id = requiredText(filter._id);
        const doc = store[id] ?? (options?.upsert === true ? (store[id] = { _id: id }) : null);
        if (doc && !Array.isArray(update) && "$set" in update) Object.assign(doc, update.$set);
        return {};
      },
      async updateMany(filter: Doc, update: SliceUpdate) {
        scrieri.push({ filter, update });
        return {};
      }
    }
  };
}

test("o sanctiune se scrie doar in colectia dedicata, inclusiv ca pipeline de agregare", async () => {
  const guild = spion({ g1: { _id: "g1" } });
  const dedicat = spion();
  const store = createModerationStore(guild.model, dedicat.model);

  await saveTimeout(store, "g1", {
    userId: "u1",
    username: "U1",
    moderatorId: "m1",
    appliedAt: new Date("2030-01-01")
  });

  assert.equal(guild.scrieri.length, 0, "migrarea 16 a scos campurile din documentul vechi; o scriere acolo ar fi citita ca stare reala");
  assert.equal(dedicat.scrieri.length, 1);
  assert.equal(itemAt(dedicat.scrieri, 0).options?.upsert, true, "apelantul cere upsert, deci documentul dedicat se creeaza la prima sanctiune");
});

test("o scriere care nu atinge moderarea nu ajunge in colectia noua", async () => {
  const guild = spion({ g2: { _id: "g2" } });
  const dedicat = spion();
  const store = createModerationStore(guild.model, dedicat.model);

  await store.updateOne({ _id: "g2" }, { $set: { notificationChannelId: "c1" } });

  assert.equal(dedicat.scrieri.length, 0, "colectia de moderare primeste doar campurile domeniului ei");
  assert.equal(guild.scrieri.length, 1);
});

test("lista de campuri mutate e explicita, ca sa nu ramana vreunul in urma", () => {
  assert.deepEqual(
    [...MODERATION_FIELDS],
    ["moderationTimeouts", "moderationMutes", "moderationWarnings", "moderationWarnBanLimit"],
    "un camp de moderare adaugat pe documentul Guild trebuie trecut si aici, altfel scapa din migrare"
  );
});

test("starea de moderare se citeste doar din colectia ei", async () => {
  const guild = spion({ g3: { _id: "g3", moderationWarnBanLimit: 3 } });
  const dedicat = spion({ g4: { _id: "g4", moderationWarnBanLimit: 5 } });
  const store = createModerationStore(guild.model, dedicat.model);

  assert.equal((await getModerationState(store, "g3")).moderationWarnBanLimit, 0);
  assert.equal((await getModerationState(store, "g4")).moderationWarnBanLimit, 5);
  assert.equal(dedicat.store.g3, undefined, "o citire nu copiaza nimic");
});
