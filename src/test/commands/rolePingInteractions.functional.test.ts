import test from "node:test";
import { textOf } from "../../shared/unknownValues.js";
import { valueAt } from "../recordedValuePath.js";
import { routeThrough } from "../commandChainTestKit.js";
import assert from "node:assert/strict";


import rolePingInteractionsModule from "../../features/subscriptions/commands/rolePingHandlers.js";
import { showingRefusal } from "../shownReplyText.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";
const rolePingInteractions = rolePingInteractionsModule;

type MongoCall = unknown[];

function makeSetRoleInteraction(sub: string, role: { id: string; mentionable?: boolean } | null = { id: "role-1" }) {
  return {
    commandName: "set",
    guild: { id: "guild-1" },
    deferred: false,
    replied: false,
    isChatInputCommand: () => true,
    options: {
      getSubcommandGroup: () => "role",
      getSubcommand: () => sub,
      getRole: (name: string) => name === "value" ? role : null
    },
    followUp: async () => undefined,
    reply: async () => undefined
  };
}

function makeBaseContext(calls: MongoCall[], replies: unknown[]) {
  return {
    MessageFlags: { Ephemeral: 64 },
    GuildModel: {
      updateOne: async (...args: unknown[]) => {
        calls.push(args);
        return { matchedCount: 1, modifiedCount: 1 };
      }
    },
    logger: (_level: string, _context: string, ..._args: unknown[]) => undefined,
    safeDefer: async (interaction: { deferred?: boolean }) => { interaction.deferred = true; },
    safeEdit: async (_interaction: unknown, payload: unknown) => { replies.push(payload); return payload; },
    formatUserError: (_err: unknown, fallback: string) => fallback
  };
}

test("role ping factory writes /set role updates through explicit deps", async () => {
  const calls: MongoCall[] = [];
  const replies: unknown[] = [];
  const handlers = rolePingInteractions.createRolePingInteractionHandlers(makeBaseContext(calls, replies));

  await handlers.handleSetRole(makeSetRoleInteraction("updates"), "updates", "guild-1");

  assert.deepEqual(itemAt(calls, 0)[0], { _id: "guild-1" });
  assert.deepEqual(itemAt(calls, 0)[1], { $set: { notificationRoleId: "role-1" } });
  assert.deepEqual(itemAt(calls, 0)[2], { upsert: true });
  assert.equal(replies[0], "OK: Rol pentru update-uri: <@&role-1> *(ping doar la prima notificare per ciclu)*");
});

test("/set role refuza @everyone, care nu poate fi mentionat ca rol", async () => {
  const calls: MongoCall[] = [];
  const replies: unknown[] = [];
  const handlers = rolePingInteractions.createRolePingInteractionHandlers(makeBaseContext(calls, replies));
  await showingRefusal(handlers.handleSetRole(makeSetRoleInteraction("updates", { id: "guild-1" }), "updates", "guild-1"), text => replies.push(text));
  assert.equal(calls.length, 0);
  assert.match(requiredText(replies[0]), /@everyone nu poate fi folosit/);
});

test("role ping factory clears /set role discounts when role is omitted", async () => {
  const calls: MongoCall[] = [];
  const replies: unknown[] = [];
  const handlers = rolePingInteractions.createRolePingInteractionHandlers(makeBaseContext(calls, replies));

  await handlers.handleSetRole(makeSetRoleInteraction("discounts", null), "discounts", "guild-1");

  assert.deepEqual(itemAt(calls, 0)[0], { _id: "guild-1" });
  assert.deepEqual(itemAt(calls, 0)[1], { $set: { discountRoleId: null } });
  assert.equal(replies[0], "OK: Rol pentru reduceri eliminat (fara ping).");
});

test("role ping rejects unknown sub-commands instead of silently defaulting to discountRoleId", async () => {
  const calls: MongoCall[] = [];
  const replies: unknown[] = [];
  const logs: Array<[string, string, ...unknown[]]> = [];
  const context = makeBaseContext(calls, replies);
  const loggingContext = context as typeof context & { logger: (...args: [string, string, ...unknown[]]) => void };
  loggingContext.logger = (...args: [string, string, ...unknown[]]) => { logs.push(args); };
  const handlers = rolePingInteractions.createRolePingInteractionHandlers(loggingContext);

  await showingRefusal(handlers.handleSetRole(makeSetRoleInteraction("typo-not-real"), "typo-not-real", "guild-1"), text => replies.push(text));

  assert.equal(calls.length, 0,
    "no DB write must happen for an unknown sub — old code silently $set discountRoleId");
  assert.equal(replies.length, 1);
  assert.match(requiredText(replies[0]), /typo-not-real.*nu este recunoscuta/);
  assert.ok(logs.some(([level, context]) => level === "WARN" && context === "SET_ROLE"),
    "must emit a WARN log so operators see the rejected sub");
});

test("role ping installer intercepts only /set role commands", async () => {
  const calls: MongoCall[] = [];
  const replies: unknown[] = [];
  const delegated: string[] = [];
  const context = makeBaseContext(calls, replies);
  const runtime = {
    handleInteraction: routeThrough(rolePingInteractions.buildCommandHandler(context), async interaction => {
      delegated.push(textOf(valueAt(interaction, "commandName")));
      return "delegated";
    })
  };
  await runtime.handleInteraction(makeSetRoleInteraction("updates"), []);
  const result = await runtime.handleInteraction({
    commandName: "latest",
    guild: { id: "guild-1" },
    isChatInputCommand: () => true,
    options: { getSubcommandGroup: () => null, getSubcommand: () => "", getRole: () => null }
  }, []);

  assert.deepEqual(itemAt(calls, 0)[1], { $set: { notificationRoleId: "role-1" } });
  assert.equal(replies[0], "OK: Rol pentru update-uri: <@&role-1> *(ping doar la prima notificare per ciclu)*");
  assert.deepEqual(delegated, ["latest"]);
  assert.equal(result, "delegated");
});

test("/set role avertizeaza cand botul nu poate notifica rolul ales", async () => {
  const run = async (mentionable: boolean, mentionEveryone: boolean) => {
    const replies: unknown[] = [];
    const handlers = rolePingInteractions.createRolePingInteractionHandlers(makeBaseContext([], replies));
    const interaction = {
      ...makeSetRoleInteraction("updates", { id: "role-1", mentionable }),
      guild: { id: "guild-1", members: { me: { permissions: { has: () => mentionEveryone } } } }
    };
    await handlers.handleSetRole(interaction, "updates", "guild-1");
    return requiredText(replies[0]);
  };
  assert.match(await run(false, false), /nu poate notifica acest rol/);
  assert.doesNotMatch(await run(true, false), /nu poate notifica/);
  assert.doesNotMatch(await run(false, true), /nu poate notifica/);
});
