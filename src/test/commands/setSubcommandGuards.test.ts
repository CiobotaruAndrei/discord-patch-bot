import test from "node:test";
import { valueAt } from "../recordedValuePath.js";
import { routeThrough } from "../commandChainTestKit.js";
import assert from "node:assert/strict";

import installSetHandler from "../../features/guild-config/commands/setInteractionHandler.js";
import installGameFilterHandlers from "../../features/guild-config/commands/gameFilterHandlers.js";
import installRolePingHandlers from "../../features/subscriptions/commands/rolePingHandlers.js";
import { showingRefusal } from "../shownReplyText.js";
import { requiredText } from "../requiredValues.js";


function makeContext(replies: unknown[], mongoCalls: unknown[][]) {
  const deps = {
    MessageFlags: { Ephemeral: 64 },
    logger: () => undefined,
    DEFAULT_CURRENCY: "USD",
    SUPPORTED_CURRENCIES: { USD: {}, EUR: {}, GBP: {}, RON: {} },
    GuildModel: {
      updateOne: async (...args: unknown[]) => {
        mongoCalls.push(args);
        return { matchedCount: 1, modifiedCount: 1 };
      }
    },
    getGuildSettings: async () => null,
    safeDefer: async () => undefined,
    safeEdit: async (_interaction: unknown, payload: unknown) => { replies.push(payload); return payload; },
    formatUserError: (_err: unknown, fallback: string) => fallback
  };
  return {
    handleInteraction: routeThrough<ReturnType<typeof makeSetInteraction>>([
      installGameFilterHandlers.buildCommandHandler(deps),
      installRolePingHandlers.buildCommandHandler(deps),
      installSetHandler.buildCommandHandler(deps)
    ])
  };
}

function makeSetInteraction(opts: {
  group: string | null;
  sub: string;
  text?: (name: string) => string | null;
  integer?: (name: string) => number | null;
  role?: (name: string) => { id: string } | null;
}) {
  return {
    commandName: "set",
    guild: { id: "guild-1" },
    isChatInputCommand: () => true,
    options: {
      getSubcommandGroup: () => opts.group,
      getSubcommand: () => opts.sub,
      getString: (name: string) => opts.text?.(name) ?? null,
      getInteger: (name: string) => opts.integer?.(name) ?? null,
      getRole: (name: string) => opts.role?.(name) ?? null
    },
    deferred: false,
    replied: false,
    reply: async () => undefined,
    followUp: async () => undefined
  };
}

test("/set with unknown sub returns an error instead of writing empty $set", async () => {
  const replies: unknown[] = [];
  const mongoCalls: unknown[][] = [];
  const context = makeContext(replies, mongoCalls);

  await showingRefusal(context.handleInteraction(
    makeSetInteraction({ group: null, sub: "future-feature" }),
    []
  ), text => replies.push(text));

  assert.equal(mongoCalls.length, 0, "no Mongo write must happen for an unknown /set sub");
  assert.equal(replies.length, 1);
  assert.match(requiredText(replies[0]),
    /Subcomanda `\/set future-feature` nu este recunoscuta/,
    "user should see a clear error naming the unknown sub");
});

test("/set games with unknown sub replies to the user instead of leaving the interaction hanging", async () => {
  const replies: unknown[] = [];
  const mongoCalls: unknown[][] = [];
  const context = makeContext(replies, mongoCalls);

  await showingRefusal(context.handleInteraction(
    makeSetInteraction({
      group: "games",
      sub: "experimental",
      text: name => name === "joc" ? "cs2" : null
    }),
    [{ key: "cs2", name: "Counter-Strike 2" }]
  ), text => replies.push(text));

  assert.equal(mongoCalls.length, 0, "no Mongo write must happen for an unknown /set games sub");
  assert.equal(replies.length, 1);
  assert.match(requiredText(replies[0]),
    /Subcomanda `\/set games experimental` nu este recunoscuta/,
    "user should see a clear error naming the unknown sub");
});

test("/set role with unknown sub does not silently target discountRoleId", async () => {
  const replies: unknown[] = [];
  const mongoCalls: unknown[][] = [];
  const context = makeContext(replies, mongoCalls);

  await showingRefusal(context.handleInteraction(
    makeSetInteraction({
      group: "role",
      sub: "alerts",
      role: () => ({ id: "role-999" })
    }),
    []
  ), text => replies.push(text));

  assert.equal(mongoCalls.length, 0, "no Mongo write must happen for an unknown /set role sub");
  assert.equal(replies.length, 1);
  assert.match(requiredText(replies[0]),
    /Subcomanda `\/set role alerts` nu este recunoscuta/,
    "user should see a clear error naming the unknown sub");
});

test("/set role with known sub still works (regression for the new guard)", async () => {
  const replies: unknown[] = [];
  const mongoCalls: unknown[][] = [];
  const context = makeContext(replies, mongoCalls);

  await context.handleInteraction(
    makeSetInteraction({
      group: "role",
      sub: "updates",
      role: () => ({ id: "role-42" })
    }),
    []
  );

  assert.equal(mongoCalls.length, 1, "set role updates must still write");
  assert.deepEqual(valueAt(mongoCalls, 0, 0), { _id: "guild-1" });
  assert.equal(valueAt(mongoCalls, 0, 1, "$set", "notificationRoleId"), "role-42");
  assert.match(requiredText(replies[0]), /Rol pentru update-uri:/);
});

test("/set mode rejects unknown values", async () => {
  const replies: unknown[] = [];
  const mongoCalls: unknown[][] = [];
  const context = makeContext(replies, mongoCalls);

  await showingRefusal(context.handleInteraction(
    makeSetInteraction({ group: null, sub: "mode", text: () => "future-mode" }),
    []
  ), text => replies.push(text));
  assert.equal(mongoCalls.length, 0, "no write on unknown mode value");
  assert.match(requiredText(replies[0]), /accepta doar `compact` sau `detailed`/);
});

test("/set mindiscount rejects out-of-range integers", async () => {
  const replies: unknown[] = [];
  const mongoCalls: unknown[][] = [];
  const context = makeContext(replies, mongoCalls);

  for (const value of [-1, 101, NaN]) {
    replies.length = 0;
    await showingRefusal(context.handleInteraction(
      makeSetInteraction({ group: null, sub: "mindiscount", integer: () => value }),
      []
    ), text => replies.push(text));
    assert.match(requiredText(replies[0]), /intreg intre 0 si 100/, `value=${value} trebuie respinsa`);
  }
  assert.equal(mongoCalls.length, 0, "no write on invalid mindiscount");

  await showingRefusal(context.handleInteraction(
    makeSetInteraction({ group: null, sub: "mindiscount", integer: () => 50 }),
    []
  ), text => replies.push(text));
  assert.equal(mongoCalls.length, 1, "mindiscount=50 trebuie persistat");
});

test("/set maxprice rejects out-of-range integers", async () => {
  const replies: unknown[] = [];
  const mongoCalls: unknown[][] = [];
  const context = makeContext(replies, mongoCalls);

  for (const value of [-5, 10001]) {
    replies.length = 0;
    await showingRefusal(context.handleInteraction(
      makeSetInteraction({ group: null, sub: "maxprice", integer: () => value }),
      []
    ), text => replies.push(text));
    assert.match(requiredText(replies[0]), /intreg intre 0 si 10000/, `value=${value} trebuie respinsa`);
  }
  assert.equal(mongoCalls.length, 0, "no write on invalid maxprice");
});

test("/set currency rejects unsupported codes", async () => {
  const replies: unknown[] = [];
  const mongoCalls: unknown[][] = [];
  const context = makeContext(replies, mongoCalls);

  for (const value of ["", "XYZ", "usd"]) {
    replies.length = 0;
    await showingRefusal(context.handleInteraction(
      makeSetInteraction({ group: null, sub: "currency", text: () => value }),
      []
    ), text => replies.push(text));
    assert.match(requiredText(replies[0]), /USD, EUR, GBP, RON/, `value=${JSON.stringify(value)} trebuie respinsa`);
  }
  assert.equal(mongoCalls.length, 0, "no write on invalid currency");

  await showingRefusal(context.handleInteraction(
    makeSetInteraction({ group: null, sub: "currency", text: () => "EUR" }),
    []
  ), text => replies.push(text));
  assert.equal(mongoCalls.length, 1, "currency=EUR trebuie persistat");
  assert.equal(valueAt(mongoCalls, 0, 1, "$set", "currency"), "EUR");
});

test("/set free rejects invalid values instead of mis-reporting them", async () => {
  const replies: unknown[] = [];
  const mongoCalls: unknown[][] = [];
  const context = makeContext(replies, mongoCalls);

  for (const value of ["", "maybe", "ON"]) {
    replies.length = 0;
    await showingRefusal(context.handleInteraction(
      makeSetInteraction({ group: null, sub: "free", text: () => value }),
      []
    ), text => replies.push(text));
    assert.match(requiredText(replies[0]), /`free` accepta doar `on` sau `off`/, `value=${JSON.stringify(value)} trebuie respinsa`);
  }
  assert.equal(mongoCalls.length, 0, "no write on invalid free");

  for (const [value, expected] of [["on", true], ["off", false]] as Array<[string, boolean]>) {
    mongoCalls.length = 0;
    await showingRefusal(context.handleInteraction(
      makeSetInteraction({ group: null, sub: "free", text: () => value }),
      []
    ), text => replies.push(text));
    assert.equal(mongoCalls.length, 1, `free=${value} trebuie persistat`);
    assert.equal(valueAt(mongoCalls, 0, 1, "$set", "includeFreeGames"), expected, `free=${value} -> includeFreeGames=${expected}`);
  }
});

test("/set paid rejects invalid values instead of mis-reporting them", async () => {
  const replies: unknown[] = [];
  const mongoCalls: unknown[][] = [];
  const context = makeContext(replies, mongoCalls);

  for (const value of ["", "maybe", "OFF"]) {
    replies.length = 0;
    await showingRefusal(context.handleInteraction(
      makeSetInteraction({ group: null, sub: "paid", text: () => value }),
      []
    ), text => replies.push(text));
    assert.match(requiredText(replies[0]), /`paid` accepta doar `on` sau `off`/, `value=${JSON.stringify(value)} trebuie respinsa`);
  }
  assert.equal(mongoCalls.length, 0, "no write on invalid paid");

  for (const [value, expected] of [["on", true], ["off", false]] as Array<[string, boolean]>) {
    mongoCalls.length = 0;
    await showingRefusal(context.handleInteraction(
      makeSetInteraction({ group: null, sub: "paid", text: () => value }),
      []
    ), text => replies.push(text));
    assert.equal(mongoCalls.length, 1, `paid=${value} trebuie persistat`);
    assert.equal(valueAt(mongoCalls, 0, 1, "$set", "includePaidDiscounts"), expected, `paid=${value} -> includePaidDiscounts=${expected}`);
  }
});
