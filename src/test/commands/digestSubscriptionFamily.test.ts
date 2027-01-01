import test from "node:test";
import assert from "node:assert/strict";

import { createDigestSubscriptionFamily } from "../../features/subscriptions/commands/digestSubscriptionFamily.js";
import type { GuildSettings } from "../../features/guild-config/guildSettingsTypes.js";
import type { SubscriptionInteraction } from "../../features/subscriptions/commands/subscriptionCommandContracts.js";
import { subscriptionTestDeps } from "../subscriptionTestKit.js";
import { showingRefusal } from "../shownReplyText.js";
import { itemAt } from "../itemAt.js";

const TEN_LOCAL = () => new Date("2026-12-28T08:00:00Z");

function interactionWith(options: { ora?: number; "fus-orar"?: string } = {}): SubscriptionInteraction {
  return {
    commandName: "start",
    guild: { id: "g1" },
    isChatInputCommand: () => true,
    options: {
      getSubcommand: () => "daily-digest",
      getInteger: () => options.ora ?? null,
      getString: () => options["fus-orar"] ?? null
    }
  };
}

function setup(settings: GuildSettings | null) {
  const { deps, calls, replies } = subscriptionTestDeps(settings);
  return { family: createDigestSubscriptionFamily(deps, TEN_LOCAL), calls, replies };
}

test("/start daily-digest: ora trecuta porneste de maine, cu ora Romaniei implicita", async () => {
  const { family, calls, replies } = setup({ _id: "g1", timezone: "UTC", subscribed: true, discountsSubscribed: true });
  await family.start(interactionWith(), "g1", { id: "c1" }, []);
  assert.deepEqual(itemAt(calls, 0).update.$set, {
    digestEnabled: true, digestChannelId: "c1", digestHour: 9, timezone: "Europe/Bucharest", digestLastSentDay: "2026-12-28"
  });
  assert.match(itemAt(replies, 0), /ora 9:00 \(Europe\/Bucharest\), primul maine\. De acum update-urile si reducerile/);
});

test("/start daily-digest: ora viitoare porneste azi, iar fara abonamente spune ce lipseste", async () => {
  const { family, calls, replies } = setup(null);
  await family.start(interactionWith({ ora: 18 }), "g1", { id: "c1" }, []);
  assert.equal(itemAt(calls, 0).options?.upsert, true);
  assert.match(itemAt(replies, 0), /ora 18:00 .* primul azi\. .*`\/start updates` si `\/start reduceri`/);
});

test("/start daily-digest: UTC ales explicit ramane la urmatoarea schimbare de ora", async () => {
  const { family, calls } = setup({ _id: "g1", timezone: "UTC", digestEnabled: true, digestHour: 7 });
  await family.start(interactionWith({ ora: 20 }), "g1", { id: "c1" }, []);
  const set = itemAt(calls, 0).update.$set;
  assert.equal(JSON.stringify(set).includes('"timezone":"UTC"'), true);
});

test("/start daily-digest: un fus orar inexistent e refuzat fara sa scrie nimic", async () => {
  const { family, calls, replies } = setup(null);
  await showingRefusal(family.start(interactionWith({ "fus-orar": "Marte/Olimp" }), "g1", { id: "c1" }, []), text => replies.push(text));
  assert.deepEqual(calls, []);
  assert.match(itemAt(replies, 0), /Marte\/Olimp.*nu exista/);
});

test("/stop daily-digest revine la livrarea imediata", async () => {
  const { family, calls, replies } = setup(null);
  await family.stop(interactionWith(), "g1", []);
  assert.deepEqual(itemAt(calls, 0).update, { $set: { digestEnabled: false, digestChannelId: null, digestLastSentDay: null } });
  assert.match(itemAt(replies, 0), /din nou imediat/);
});
