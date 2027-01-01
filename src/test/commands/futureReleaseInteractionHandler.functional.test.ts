import test from "node:test";
import assert from "node:assert/strict";
import { valueAt } from "../recordedValuePath.js";

import { appendedLiteral, futureReleaseEntryOf } from "../pipelineLiteralTestKit.js";

import type { FutureReleaseGameEntry } from "../../features/guild-config/gameListSettingsTypes.js";
import type { GuildSettings } from "../../features/guild-config/guildSettingsTypes.js";

import installFutureRelease from "../../features/future-release/commands/futureReleaseInteractionHandler.js";
import { showingRefusal } from "../shownReplyText.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";

type MongoCall = {
  filter: Record<string, unknown>;
  update: Record<string, unknown> | Record<string, unknown>[];
  options?: Record<string, unknown> | undefined;
};

function recordFromPipeline(update: unknown): FutureReleaseGameEntry {
  return futureReleaseEntryOf(appendedLiteral(update, "futureReleaseGames")) ?? { gameName: "", addedBy: "", addedAt: new Date() };
}

function makeInteraction(subcommand: string, values: { game?: string; releaseDate?: string; preorderPrice?: string } = {}) {
  return {
    commandName: "future-release",
    guild: { id: "guild-1" },
    channel: { id: "channel-1" },
    client: { user: { id: "bot-1" } },
    user: { id: "admin-1" },
    deferred: false,
    replied: false,
    isChatInputCommand: () => true,
    options: {
      getSubcommand: () => subcommand,
      getString: (name: string) => {
        if (name === "game") return values.game ?? null;
        if (name === "release-date") return values.releaseDate ?? null;
        if (name === "preorder-price") return values.preorderPrice ?? null;
        return null;
      }
    },
    reply: async (payload: unknown) => payload,
    followUp: async (payload: unknown) => payload
  };
}

type SteamPorts = Partial<Pick<Parameters<typeof installFutureRelease.createFutureReleaseInteractionHandler>[0], "findSteamGame" | "fetchSteamPriceDetails">>;

function makeHarness(settings: GuildSettings | null, steam: SteamPorts = {}) {
  const calls: MongoCall[] = [];
  const replies: unknown[] = [];
  const deferModes: boolean[] = [];
  const existingGames: FutureReleaseGameEntry[] = Array.isArray(settings?.futureReleaseGames) ? settings.futureReleaseGames : [];
  const handler = installFutureRelease.createFutureReleaseInteractionHandler({
    GuildModel: {
      updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown> | Record<string, unknown>[], options?: Record<string, unknown>) => {
        calls.push({ filter, update, options });
        return { matchedCount: 1, modifiedCount: 1 };
      },
      findOneAndUpdate: async (filter: Record<string, unknown>, update: Record<string, unknown> | Record<string, unknown>[], options?: Record<string, unknown>) => {
        calls.push({ filter, update, options });
        const record = recordFromPipeline(update);
        const kept = existingGames.filter(game => game.gameName !== record.gameName);
        const futureReleaseGames = kept.length < 20 ? [...kept, record] : kept;
        return { futureReleaseGames };
      }
    },
    getGuildSettings: async () => settings,
    safeDefer: async (_interaction, ephemeral) => { deferModes.push(ephemeral === true); },
    safeEdit: async (_interaction, payload) => { replies.push(payload); return payload; },
    canSendEmbeds: () => true,
    listMissingChannelPerms: () => [],
    missingChannelPermsMessage: () => "lipsesc permisiuni",
    makeActivationId: () => "activation-1",
    logger: () => undefined,
    findSteamGame: async () => null,
    fetchSteamPriceDetails: async () => null,
    DEFAULT_CURRENCY: "EUR",
    ...steam
  });
  return { handler, calls, replies, deferModes };
}

test("/future-release add salveaza jocul cu data si pretul de preorder", async () => {
  const { handler, calls, replies } = makeHarness({ _id: "guild-1", futureReleaseGames: [] });

  await handler.handleFutureRelease(makeInteraction("add", {
    game: " Silksong ",
    releaseDate: "2026",
    preorderPrice: "indisponibil"
  }));

  assert.equal(calls.length, 1, "salvarea atomica foloseste un singur findOneAndUpdate cu pipeline");
  assert.ok(Array.isArray(itemAt(calls, 0).update), "update-ul e un aggregation pipeline atomic");
  assert.match(JSON.stringify(itemAt(calls, 0).update), /futureReleaseGames/);
  assert.match(JSON.stringify(itemAt(calls, 0).update), /silksong/);
  assert.match(requiredText(replies[0]), /silksong` a fost adaugat/);
});

test("/future-release list afiseaza canalul cand modulul e activ", async () => {
  const games = [{ gameName: "silksong", addedBy: "admin", addedAt: new Date() }];
  const { handler, replies, deferModes } = makeHarness({ _id: "guild-1", futureReleaseGames: games, futureReleaseSubscribed: true, futureReleaseChannelId: "chan-9" });
  await handler.handleFutureRelease(makeInteraction("list"));
  const content = requiredText(valueAt(replies[0], "content") ?? replies[0]);
  assert.match(content, /ON in <#chan-9>/);
  assert.deepEqual(deferModes, [false], "listarea publica nu este ephemeral");
});

test("/future-release list semnaleaza canal lipsa cand modulul e activ fara canal", async () => {
  const games = [{ gameName: "silksong", addedBy: "admin", addedAt: new Date() }];
  const { handler, replies } = makeHarness({ _id: "guild-1", futureReleaseGames: games, futureReleaseSubscribed: true });
  await handler.handleFutureRelease(makeInteraction("list"));
  const content = requiredText(valueAt(replies[0], "content") ?? replies[0]);
  assert.doesNotMatch(content, /<#undefined>/, "nu afiseaza canal invalid");
  assert.match(content, /canalul lipseste/);
  assert.match(content, /\/future-release start/);
});

test("/future-release list arata OFF cand modulul e oprit", async () => {
  const games = [{ gameName: "silksong", addedBy: "admin", addedAt: new Date() }];
  const { handler, replies } = makeHarness({ _id: "guild-1", futureReleaseGames: games });
  await handler.handleFutureRelease(makeInteraction("list"));
  const content = requiredText(valueAt(replies[0], "content") ?? replies[0]);
  assert.match(content, /Notificari: OFF/);
});

test("/future-release add refuza al 21-lea joc nou", async () => {
  const games = Array.from({ length: 20 }, (_value, index) => ({
    gameName: `game-${index}`,
    addedBy: "admin",
    addedAt: new Date()
  }));
  const { handler, calls, replies } = makeHarness({ _id: "guild-1", futureReleaseGames: games });

  await showingRefusal(handler.handleFutureRelease(makeInteraction("add", { game: "game-21" })), text => replies.push(text));

  assert.deepEqual(calls, []);
  assert.match(requiredText(replies[0]), /maxim 20/);
});

test("/future-release start salveaza canalul curent si activarea", async () => {
  const { handler, calls, replies, deferModes } = makeHarness({ _id: "guild-1" });

  await handler.handleFutureRelease(makeInteraction("start"));

  assert.ok(Array.isArray(itemAt(calls, 0).update), "activarea si resetarea baseline-ului folosesc un singur pipeline atomic");
  const update = JSON.stringify(itemAt(calls, 0).update);
  assert.match(update, /futureReleaseSubscribed/);
  assert.match(update, /futureReleaseChannelId/);
  assert.match(update, /futureReleaseActivationId/);
  assert.match(update, /futureReleaseGames/);
  assert.match(requiredText(replies[0]), /future-release este activ/);
  assert.deepEqual(deferModes, [true], "operatia admin ramane ephemeral");
});

test("/future-release stop opreste modulul si curata activarea", async () => {
  const { handler, calls, replies } = makeHarness({ _id: "guild-1" });

  await handler.handleFutureRelease(makeInteraction("stop"));

  assert.deepEqual(itemAt(calls, 0).update, {
    $set: {
      futureReleaseSubscribed: false,
      futureReleaseChannelId: null,
      futureReleaseInitializing: false
    },
    $unset: { futureReleaseActivationId: "" }
  });
  assert.match(requiredText(replies[0]), /oprite/);
});

test("/future-release add pe un joc existent schimba doar ce a fost scris", async () => {
  const games = [{ gameName: "silksong", addedBy: "admin", addedAt: new Date(), releaseDate: "2027-02-01", preorderPrice: "19.99 EUR" }];
  const { handler, calls, replies } = makeHarness({ _id: "guild-1", futureReleaseGames: games });
  await handler.handleFutureRelease(makeInteraction("add", { game: "Silksong", preorderPrice: "24.99 EUR" }));
  assert.match(requiredText(replies[0]), /era deja in lista future-release; am actualizat/);
  const record = recordFromPipeline(itemAt(calls, 0).update);
  assert.equal(record.releaseDate, "2027-02-01");
  assert.equal(record.preorderPrice, "24.99 EUR");
});

test("/future-release add spune cand data scrisa nu poate porni alertele", async () => {
  const exact = makeHarness({ _id: "guild-1", futureReleaseGames: [] });
  await exact.handler.handleFutureRelease(makeInteraction("add", { game: "Silksong", releaseDate: "25.12.2026" }));
  assert.equal(recordFromPipeline(itemAt(exact.calls, 0).update).manualReleaseDate, "25.12.2026");
  assert.doesNotMatch(requiredText(exact.replies[0]), /zi exacta/);

  const vague = makeHarness({ _id: "guild-1", futureReleaseGames: [] });
  await vague.handler.handleFutureRelease(makeInteraction("add", { game: "Silksong", releaseDate: "2026" }));
  assert.match(requiredText(vague.replies[0]), /zi exacta/);
});

test("/future-release add spune ce joc a gasit pe Steam si il urmareste pe acela", async () => {
  const cases = [
    { steam: { findSteamGame: async () => ({ id: "10", name: "The Witcher 4" }), fetchSteamPriceDetails: async () => ({ name: "The Witcher 4", release_date: { coming_soon: true } }) }, reply: /Pe Steam urmaresc `The Witcher 4`/, appId: "10" },
    { steam: { findSteamGame: async () => ({ id: "11", name: "Vice City" }), fetchSteamPriceDetails: async () => ({ name: "Vice City", release_date: { coming_soon: false } }) }, reply: /`Vice City`, care este deja lansat/, appId: "11" },
    { steam: { findSteamGame: async () => null }, reply: /Nu l-am gasit inca pe Steam/, appId: "" },
    { steam: { findSteamGame: async () => { throw new Error("503"); } }, reply: /Steam nu raspunde acum/, appId: "" }
  ];
  for (const { steam, reply, appId } of cases) {
    const { handler, calls, replies } = makeHarness({ _id: "guild-1" }, steam);
    await handler.handleFutureRelease(makeInteraction("add", { game: "joc nou" }));
    assert.match(requiredText(replies.at(-1)), reply);
    assert.equal(recordFromPipeline(itemAt(calls, 0).update).sourceAppId, appId);
  }
});

test("/future-release add pastreaza jocul gasit mai demult cand Steam nu raspunde", async () => {
  const previous: FutureReleaseGameEntry = { gameName: "joc nou", addedBy: "admin", addedAt: new Date(), sourceAppId: "77" };
  const { handler, calls } = makeHarness({ _id: "guild-1", futureReleaseGames: [previous] }, { findSteamGame: async () => { throw new Error("503"); } });
  await handler.handleFutureRelease(makeInteraction("add", { game: "joc nou", releaseDate: "25.12.2027" }));
  assert.equal(recordFromPipeline(itemAt(calls, 0).update).sourceAppId, "77");
});
