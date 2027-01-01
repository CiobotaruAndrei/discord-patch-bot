import test from "node:test";
import installSetHandler from "../../features/guild-config/commands/setInteractionHandler.js";
import { routeThrough, type InteractionRoute } from "../commandChainTestKit.js";
import assert from "node:assert/strict";
import { valueAt } from "../recordedValuePath.js";
import { recordOf, textOf } from "../../shared/unknownValues.js";
import { showingRefusal } from "../shownReplyText.js";
import { itemAt } from "../itemAt.js";

function makeOptions(opts: {
  group: string | null;
  sub: string;
  string?: Record<string, string | null>;
  integer?: Record<string, number | null>;
}) {
  return {
    getSubcommandGroup: () => opts.group,
    getSubcommand: () => opts.sub,
    getString: (name: string) => opts.string?.[name] ?? null,
    getInteger: (name: string) => opts.integer?.[name] ?? null
  };
}

function makeInteraction(opts: {
  command: string;
  group: string | null;
  sub: string;
  string?: Record<string, string | null>;
  integer?: Record<string, number | null>;
}) {
  return {
    commandName: opts.command,
    guild: { id: "guild-1" },
    options: makeOptions(opts),
    isChatInputCommand: () => true,
    deferred: false,
    replied: false,
    reply: async () => undefined,
    followUp: async () => undefined
  };
}

function makeContext(opts: {
  prevDelegated?: InteractionRoute;
  updateOneResult?: { matchedCount: number; modifiedCount: number };
  updateOneThrows?: Error;
  guildSettings?: { notificationChannelId?: string | null; discountChannelId?: string | null; currency?: string | null; maxAbsolutePrice?: number };
}) {
  const updateCalls: Array<{ filter: unknown; update: unknown; opts?: unknown }> = [];
  const replies: string[] = [];
  const delegateCalls: Array<{ commandName: string }> = [];
  const logs: Array<{ level: string; context: string; msg: string }> = [];

  const deps = {
    GuildModel: {
      updateOne: async (filter: unknown, update: unknown, options?: unknown) => {
        updateCalls.push({ filter, update, opts: options });
        if (opts.updateOneThrows) throw opts.updateOneThrows;
        return opts.updateOneResult ?? { matchedCount: 1, modifiedCount: 1 };
      }
    },
    formatUserError: (_err: unknown, fallback: string) => fallback,
    safeDefer: async () => undefined,
    safeEdit: async (_interaction: unknown, content: string) => { replies.push(content); return content; },
    logger: (level: string, c: string, msg: string) => { logs.push({ level, context: c, msg }); },
    SUPPORTED_CURRENCIES: { USD: {}, EUR: {}, GBP: {}, RON: {} },
    MessageFlags: { Ephemeral: 64 },
    getGuildSettings: async () => opts.guildSettings ?? null
  };
  const delegate: InteractionRoute = opts.prevDelegated ?? (async interaction => {
    delegateCalls.push({ commandName: textOf(valueAt(interaction, "commandName")) });
  });
  const context = { handleInteraction: routeThrough(installSetHandler.buildCommandHandler(deps), delegate) };
  return { context, updateCalls, replies, delegateCalls, logs };
}

test("handles /set mode and writes notificationMode + confirms", async () => {
  const { context, updateCalls, replies, delegateCalls } = makeContext({});
  await context.handleInteraction(
    makeInteraction({ command: "set", group: null, sub: "mode", string: { value: "detailed" } }),
    []
  );
  assert.equal(updateCalls.length, 1);
  const update = recordOf(valueAt(itemAt(updateCalls, 0).update, "$set"));
  assert.equal(update.notificationMode, "detailed");
  assert.deepEqual(itemAt(updateCalls, 0).filter, { _id: "guild-1" });
  assert.match(itemAt(replies, 0), /Mod setat: \*\*detailed\*\*/);
  assert.equal(delegateCalls.length, 0, "nu trebuie sa delegheze mai jos");
});

test("handles /set mindiscount with valid 50 and rejects out-of-range", async () => {
  const { context, updateCalls, replies } = makeContext({});
  await showingRefusal(context.handleInteraction(
    makeInteraction({ command: "set", group: null, sub: "mindiscount", integer: { value: 50 } }),
    []
  ), text => replies.push(text));
  assert.equal(updateCalls.length, 1);
  const update = recordOf(valueAt(itemAt(updateCalls, 0).update, "$set"));
  assert.equal(update.minDiscountPercent, 50);
  assert.deepEqual(update.pendingDiscounts, [], "filter change reseteaza pendingDiscounts");

  await showingRefusal(context.handleInteraction(
    makeInteraction({ command: "set", group: null, sub: "mindiscount", integer: { value: 150 } }),
    []
  ), text => replies.push(text));
  assert.equal(updateCalls.length, 1, "nu trebuie scriere pe valoare invalida");
  assert.match(itemAt(replies, 1), /intre 0 si 100/);
});

test("handles /set currency with USD and rejects unknown codes", async () => {
  const { context, updateCalls, replies } = makeContext({});
  await showingRefusal(context.handleInteraction(
    makeInteraction({ command: "set", group: null, sub: "currency", string: { value: "EUR" } }),
    []
  ), text => replies.push(text));
  assert.equal(updateCalls.length, 1);
  const update = recordOf(valueAt(itemAt(updateCalls, 0).update, "$set"));
  assert.equal(update.currency, "EUR");

  await showingRefusal(context.handleInteraction(
    makeInteraction({ command: "set", group: null, sub: "currency", string: { value: "XYZ" } }),
    []
  ), text => replies.push(text));
  assert.equal(updateCalls.length, 1, "nu trebuie scriere pe currency necunoscut");
  assert.match(itemAt(replies, 1), /USD, EUR, GBP, RON/);
});

test("handles /set stores with steam,epic + rejects unknown store", async () => {
  const { context, updateCalls, replies } = makeContext({});
  await showingRefusal(context.handleInteraction(
    makeInteraction({ command: "set", group: null, sub: "stores", string: { value: "steam,epic" } }),
    []
  ), text => replies.push(text));
  assert.equal(updateCalls.length, 1);
  const update = recordOf(valueAt(itemAt(updateCalls, 0).update, "$set"));
  assert.deepEqual(update.enabledStores, ["Steam", "Epic Games"]);

  await showingRefusal(context.handleInteraction(
    makeInteraction({ command: "set", group: null, sub: "stores", string: { value: "humble" } }),
    []
  ), text => replies.push(text));
  assert.equal(updateCalls.length, 1, "nu trebuie scriere pe store necunoscut");
  assert.match(itemAt(replies, 1), /Store necunoscut/);
});

test("unknown sub returns explicit reply without empty $set write", async () => {
  const { context, updateCalls, replies, logs } = makeContext({});
  await showingRefusal(context.handleInteraction(
    makeInteraction({ command: "set", group: null, sub: "future-feature" }),
    []
  ), text => replies.push(text));
  assert.equal(updateCalls.length, 0);
  assert.match(itemAt(replies, 0), /nu este recunoscuta/);
  assert.ok(logs.some(l => l.level === "WARN" && l.context === "SET_COMMAND"));
});

test("delegates `/set games *` and `/set role *` to next handler (intercepted earlier in chain)", async () => {
  const { context, updateCalls, delegateCalls } = makeContext({});

  await context.handleInteraction(
    makeInteraction({ command: "set", group: "games", sub: "add", string: { joc: "cs2" } }),
    []
  );
  assert.equal(updateCalls.length, 0, "set games * NU trebuie scris de setInteractionHandler");
  assert.equal(delegateCalls.length, 1);

  await context.handleInteraction(
    makeInteraction({ command: "set", group: "role", sub: "updates" }),
    []
  );
  assert.equal(updateCalls.length, 0, "set role * NU trebuie scris de setInteractionHandler");
  assert.equal(delegateCalls.length, 2);
});

test("delegates non-/set commands to next handler", async () => {
  const { context, updateCalls, delegateCalls } = makeContext({});
  await context.handleInteraction(
    makeInteraction({ command: "ping", group: null, sub: "" }),
    []
  );
  assert.equal(updateCalls.length, 0);
  assert.equal(delegateCalls.length, 1);
  assert.equal(itemAt(delegateCalls, 0).commandName, "ping");
});

test("/set care nu poate salva da o eroare explicita", async () => {
  const { context, replies } = makeContext({
    updateOneThrows: new Error("simulated mongo write failure")
  });
  await assert.rejects(async () => await context.handleInteraction(
    makeInteraction({ command: "set", group: null, sub: "mode", string: { value: "compact" } }),
    []
  ), /Eroare la salvarea preferintelor/);
  assert.equal(replies.length, 0);
});

test("/set currency cere linie de start noua doar cand valuta chiar se schimba, ca reducerile vechi sa nu se retrimita", async () => {
  for (const [current, expected] of [["USD", 0], ["EUR", undefined]] as const) {
    const { context, updateCalls } = makeContext({ guildSettings: { currency: current } });
    await context.handleInteraction(makeInteraction({ command: "set", group: null, sub: "currency", string: { value: "EUR" } }), []);
    const update = recordOf(valueAt(itemAt(updateCalls, 0).update, "$set"));
    assert.equal(update.seenHashVersionDiscounts, expected, current);
    assert.deepEqual(update.pendingDiscounts, []);
  }
  const { context, updateCalls } = makeContext({ guildSettings: { currency: "USD" } });
  await context.handleInteraction(makeInteraction({ command: "set", group: null, sub: "mode", string: { value: "compact" } }), []);
  assert.equal(valueAt(itemAt(updateCalls, 0).update, "$set", "seenHashVersionDiscounts"), undefined);
});

test("/set currency spune ca pretul maxim ramane acelasi numar in noua valuta", async () => {
  const confirmationFor = async (maxAbsolutePrice: number, currency: string): Promise<string> => {
    const { context, replies } = makeContext({ guildSettings: { currency: "EUR", maxAbsolutePrice } });
    await context.handleInteraction(makeInteraction({ command: "set", group: null, sub: "currency", string: { value: currency } }), []);
    return itemAt(replies, 0);
  };
  assert.match(await confirmationFor(20, "RON"), /inseamna 20 RON.*\/set maxprice/);
  assert.doesNotMatch(await confirmationFor(0, "RON"), /maxprice/, "fara limita nu exista ce sa fie corectat");
  assert.doesNotMatch(await confirmationFor(20, "EUR"), /maxprice/, "valuta nu s-a schimbat");
});

test("/set language salveaza limba si confirma direct in limba aleasa", async () => {
  const { context, updateCalls, replies } = makeContext({});
  for (const value of ["en", "ro", "fr"]) {
    await showingRefusal(context.handleInteraction(makeInteraction({ command: "set", group: null, sub: "language", string: { value } }), []), text => replies.push(text));
  }
  assert.deepEqual(updateCalls.map(call => valueAt(call.update, "$set", "language")), ["en", "ro"]);
  assert.match(itemAt(replies, 0), /English/);
  assert.match(itemAt(replies, 1), /in romana/);
  assert.match(itemAt(replies, 2), /accepta doar/);
});
