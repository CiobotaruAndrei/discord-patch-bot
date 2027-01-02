import { sequentialRunner } from "../shared/transactionPort.js";
import { createPlayerCountWatchCollection } from "./playerCountWatchTestKit.js";
import test from "node:test";
import assert from "node:assert/strict";
import type { GuildAuditLogRecord } from "../features/admin-records/auditLogRepository.js";
import { recordOf } from "../shared/unknownValues.js";
import { valueAt } from "./recordedValuePath.js";

import mod from "../features/config-reset/commands/guildConfigurationAdminHandler.js";
import { createOperationJournalTestModel } from "./operationJournalTestModel.js";
import { showingRefusal } from "./shownReplyText.js";
import { itemAt } from "./itemAt.js";
import { requiredText } from "./requiredValues.js";

function makeHarness(permissionState = { viewChannel: true, sendMessages: true, embedLinks: true, readMessageHistory: true }, deadLetterCleanupFails = false) {
  const calls: Array<{ filter: Record<string, unknown>; update: Record<string, unknown>; options?: Record<string, unknown> | undefined }> = [];
  const replies: unknown[] = [];
  const deadLetterDeletes: string[] = [];
  const auditDocs: GuildAuditLogRecord[] = [];
  const cancelledApprovals: Array<{ source: string; filter: Record<string, unknown>; update: Record<string, unknown> }> = [];
  const approvals = (source: string) => ({
    updateMany: async (filter: Record<string, unknown>, update: Record<string, unknown>) => { cancelledApprovals.push({ source, filter, update }); }
  });
  const watch = createPlayerCountWatchCollection([
    { guildId: "guild-1", gameKey: "cs2", appId: "730", playerCount: 900_000, fetchedAt: new Date(0) },
    { guildId: "guild-2", gameKey: "cs2", appId: "730", playerCount: 900_000, fetchedAt: new Date(0) }
  ]);
  const handler = mod.createGuildConfigurationAdminHandler({
    transactionRunner: sequentialRunner,
    GuildModel: {
      updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>) => {
        calls.push({ filter, update, options });
        return { matchedCount: 1, modifiedCount: 1 };
      }
    },
    GuildYoutubeErrorModel: { deleteMany: async () => ({ deletedCount: 0 }) },
    GuildDeadLetterModel: { deleteMany: async (filter: Record<string, unknown>) => {
      deadLetterDeletes.push(requiredText(filter.guildId));
      if (deadLetterCleanupFails) throw new Error("Mongo indisponibil la stergerea listei dead-letter");
      return { deletedCount: 1 };
    } },
    OperationJournalModel: createOperationJournalTestModel(),
    GuildAuditLogModel: {
      create: async (doc: GuildAuditLogRecord) => { auditDocs.push(doc); return doc; },
      find: () => { const chain = { sort: () => chain, skip: () => chain, limit: () => chain, lean: async () => [] }; return chain; }
    },
    PlayerCountWatchModel: watch,
    PermissionRequestModel: approvals("permission"),
    AdRequestModel: approvals("ad"),
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload) => { replies.push(payload); return payload; },
    checkChannelPermissions: async () => permissionState,
    DEFAULT_CURRENCY: "USD",
    logger: () => undefined,
  });
  return { handler, calls, replies, deadLetterDeletes, auditDocs, watch, cancelledApprovals };
}

function interaction(
  commandName: "reset-config" | "admin-alerts",
  subcommand = "set",
  options: { confirm?: boolean; channelId?: string } = {}
) {
  return {
    commandName,
    guild: { id: "guild-1" },
    user: { id: "u1" },
    deferred: false,
    replied: false,
    isChatInputCommand: () => true,
    options: {
      getSubcommand: () => subcommand,
      getBoolean: () => options.confirm ?? null,
      getChannel: () => options.channelId ? { id: options.channelId } : null
    },
    reply: async (payload: unknown) => payload,
    followUp: async (payload: unknown) => payload
  };
}

test("/reset-config confirm:true reseteaza toate suprafetele de configurare", async () => {
  const { handler, calls, replies, deadLetterDeletes, watch } = makeHarness();

  await handler.handleGuildConfigurationAdmin(interaction("reset-config", "set", { confirm: true }));
  assert.deepEqual(watch.records().map(entry => entry.guildId), ["guild-2"], "cifrele player-count ale serverului dispar, ale altui server raman");

  const setDoc = recordOf(itemAt(calls, 0).update.$set);
  assert.equal(setDoc.subscribed, false);
  assert.equal(setDoc.discountsSubscribed, false);
  assert.equal(setDoc.currency, "USD");
  assert.deepEqual(setDoc.enabledGames, []);
  assert.deepEqual(setDoc.priceAlerts, []);
  assert.equal(setDoc.adminAlertChannelId, null);
  assert.equal(setDoc.youtubeHasActivated, false);
  assert.equal(setDoc.youtubeMessageTemplate, null);
  assert.deepEqual(setDoc.youtubeChannelRoutes, []);
  assert.deepEqual(setDoc.youtubeTitleIncludeWords, []);

  assert.deepEqual(deadLetterDeletes, ["guild-1"], "reset-ul sterge si lista dead-letter din colectia separata, ca sa nu ramana orfana");
  assert.match(requiredText(replies[0]), /resetata la valorile implicite/);
  assert.match(requiredText(replies[0]), /Lista de notificari nelivrate a fost stearsa/);
});

test("/reset-config anuleaza aprobarile active, ca sa nu reinvie cand protectiile sunt repornite", async () => {
  const { handler, cancelledApprovals, replies } = makeHarness();
  await handler.handleGuildConfigurationAdmin(interaction("reset-config", "set", { confirm: true }));
  assert.deepEqual(cancelledApprovals, ["permission", "ad"].map(source => ({
    source,
    filter: { guildId: "guild-1", status: { $in: ["pending", "approved"] } },
    update: { $set: { status: "cancelled" } }
  })));
  assert.match(requiredText(replies[0]), /cererile de aprobare active au fost anulate/);
});

test("/reset-config pastreaza avertismentele membrilor si reseteaza doar canalul si limita lor", async () => {
  const { handler, calls, replies } = makeHarness();
  await handler.handleGuildConfigurationAdmin(interaction("reset-config", "set", { confirm: true }));

  const warnedAt = new Date("2026-12-01T00:00:00Z");
  const before = {
    moderationWarnings: [{ warningId: "w1", userId: "u1", username: "Ana", moderatorId: "m1", warnedAt }],
    moderationWarnBanLimit: 3,
    warningChannelId: "warns"
  };
  const after = { ...before, ...recordOf(itemAt(calls, 0).update.$set) };
  assert.deepEqual(after.moderationWarnings, before.moderationWarnings);
  assert.equal(after.moderationWarnBanLimit, 0);
  assert.equal(after.warningChannelId, null);
  assert.match(requiredText(replies[0]), /Avertismentele membrilor raman/);
});

test("/reset-config confirm:true: daca stergerea listei dead-letter esueaza, operatia ramane recuperabila si nu raporteaza succes", async () => {
  const { handler, calls, replies } = makeHarness(undefined, true);

  await assert.rejects(
    handler.handleGuildConfigurationAdmin(interaction("reset-config", "set", { confirm: true })),
    /Mongo indisponibil/
  );

  assert.ok(calls.length >= 1, "pasii idempotenti efectuati pot fi reluati de journal recovery");
  assert.equal(replies.length, 0, "nu se raporteaza succes sau succes partial inainte de finalizarea operatiei jurnalizate");
});

test("/reset-config refuza operatia fara confirm:true (nu sterge lista dead-letter)", async () => {
  const { handler, calls, replies, deadLetterDeletes } = makeHarness();

  await handler.handleGuildConfigurationAdmin(interaction("reset-config", "set", { confirm: false }));
  assert.deepEqual(deadLetterDeletes, [], "fara confirm nu se sterge nimic");

  assert.equal(calls.length, 0);
  assert.match(requiredText(replies[0]), /anulata/);
});

test("/admin-alerts set verifica permisiunile si salveaza canalul", async () => {
  const { handler, calls, replies } = makeHarness();

  await handler.handleGuildConfigurationAdmin(interaction("admin-alerts", "set", { channelId: "bot-logs" }));

  assert.deepEqual(itemAt(calls, 0).update, { $set: { adminAlertChannelId: "bot-logs" } });
  assert.match(requiredText(replies[0]), /bot-logs/);
});

test("/admin-alerts set refuza canalul fara Embed Links", async () => {
  const { handler, calls, replies } = makeHarness({
    viewChannel: true,
    sendMessages: true,
    embedLinks: false,
    readMessageHistory: true
  });

  await showingRefusal(handler.handleGuildConfigurationAdmin(interaction("admin-alerts", "set", { channelId: "bot-logs" })), text => replies.push(text));

  assert.equal(calls.length, 0);
  assert.match(requiredText(replies[0]), /Embed Links/);
});

test("/admin-alerts set refuza canalul fara View Channel (R[Medium] #2)", async () => {
  const { handler, calls, replies } = makeHarness({
    viewChannel: false,
    sendMessages: true,
    embedLinks: true,
    readMessageHistory: true
  });

  await showingRefusal(handler.handleGuildConfigurationAdmin(interaction("admin-alerts", "set", { channelId: "bot-logs" })), text => replies.push(text));

  assert.equal(calls.length, 0, "fara View Channel nu se salveaza canalul de alerte");
  assert.match(requiredText(replies[0]), /View Channel/, "mesajul listeaza permisiunea lipsa View Channel (livrarea reala o cere)");
});

test("/reset-config scrie resetul pe guild si intrarea de audit reset_config in colectia guildAuditLogs (R6 #7 + #6 audit split)", async () => {
  const { handler, calls, auditDocs } = makeHarness();
  await handler.handleGuildConfigurationAdmin(interaction("reset-config", "set", { confirm: true }));
  assert.equal(calls.length, 1, "reset = un singur updateOne pe documentul guild");
  const update = itemAt(calls, 0).update;
  assert.ok(valueAt(update, "$set"), "reset-ul ramane in $set");
  assert.equal(valueAt(update, "$push"), undefined, "auditul nu mai e $push pe documentul guild");
  assert.equal(auditDocs.length, 1);
  assert.match(requiredText(itemAt(auditDocs, 0).action), /reset_config/);
});
