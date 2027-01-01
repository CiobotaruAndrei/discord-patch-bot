import test from "node:test";
import { createOperationJournalTestModel } from "../operationJournalTestModel.js";
import assert from "node:assert/strict";

import { createAutomaticWarning } from "../../features/moderation/automaticWarning.js";
import type { ModerationGuildModel } from "../../features/moderation/moderationModel.js";
import { recordOf, textOf } from "../../shared/unknownValues.js";
import { moderationCaseStore } from "../moderationCaseStore.js";
import { itemAt } from "../itemAt.js";

const REASON = "Reclame neautorizate: 3 tentative";

function harness(options: { warnings: number; limit: number; banFails?: boolean; saveFails?: boolean; dmClosed?: boolean; me?: unknown; member?: () => Promise<unknown> }) {
  const store = moderationCaseStore();
  const steps: string[] = [];
  const messages: string[] = [];
  const logs: string[] = [];
  const GuildModel: ModerationGuildModel = {
    findOne: async () => null,
    updateOne: async () => ({ matchedCount: 1 }),
    findOneAndUpdate: async () => {
      if (options.saveFails) throw new Error("Mongo indisponibil");
      return {
        moderationWarnings: Array.from({ length: options.warnings }, (_, index) => ({
          warningId: `w${index}`, userId: "u1", username: "User", moderatorId: "bot", warnedAt: new Date()
        })),
        moderationWarnBanLimit: options.limit
      };
    }
  };
  let discordReason = "";
  const guild = {
    name: "Serverul meu",
    members: {
      me: options.me,
      fetch: options.member ?? (async () => ({ bannable: true })),
      ban: async (_userId: string, details: { reason: string }) => {
        if (options.banFails) throw new Error("Missing Permissions");
        discordReason = details.reason;
        steps.push("ban");
      }
    },
    bans: { fetch: async () => ({ reason: discordReason }) }
  };
  const warn = createAutomaticWarning({
    logger: (level, _context, message, meta) => { logs.push(`${level} ${message} ${JSON.stringify(meta)}`); },
    GuildModel,
    OperationJournalModel: createOperationJournalTestModel(),
    ModerationCaseModel: store,
    readGuild: () => guild,
    readUsers: () => ({
      send: async (userId: string, payload: unknown) => {
        if (options.dmClosed) throw new Error("Cannot send messages to this user");
        steps.push(`dm:${userId}`);
        messages.push(textOf(recordOf(payload).content));
        return { delete: async () => { steps.push("dm-retras"); } };
      }
    }),
    botUserId: () => "bot"
  });
  return { store, steps, messages, logs, warn };
}

test("warn-ul automat pentru reclame poate fi contestat, iar membrul afla motivul", async () => {
  const { store, messages, warn } = harness({ warnings: 1, limit: 3 });
  assert.deepEqual(await warn("g1", "u1", "User", REASON), { count: 1, limit: 3, autoBan: "not-reached" });
  assert.equal(store.records.length, 1);
  assert.equal(itemAt(store.records, 0).sanction, "warn");
  assert.equal(itemAt(store.records, 0).reason, REASON);
  assert.ok(textOf(itemAt(store.records, 0).warningId), "fara warningId, contestatia acceptata nu ar avea ce avertisment sa stearga");
  assert.match(itemAt(messages, 0), /avertisment pe serverul \*\*Serverul meu\*\*[\s\S]*3 tentative[\s\S]*\/contest/);
});

test("banul automat de la limita de warn-uri este anuntat inainte si ramane contestabil", async () => {
  const { store, steps, messages, warn } = harness({ warnings: 3, limit: 3 });
  assert.equal((await warn("g1", "u1", "User", REASON))?.autoBan, "applied");
  assert.deepEqual(steps, ["dm:u1", "ban"]);
  assert.match(itemAt(messages, 0), /banat permanent[\s\S]*Limita de warn-uri atinsa \(3\)/);
  assert.deepEqual(store.records.map(record => [record.sanction, record.banReason]), [["ban", "Limita de warn-uri atinsa (3)"]]);
});

test("daca banul automat esueaza, membrul ramane doar cu avertismentul contestabil", async () => {
  const { store, steps, messages, logs, warn } = harness({ warnings: 3, limit: 3, banFails: true });
  assert.equal((await warn("g1", "u1", "User", REASON))?.autoBan, "failed");
  assert.deepEqual(steps, ["dm:u1", "dm-retras", "dm:u1"]);
  assert.match(itemAt(messages, 1), /avertisment/);
  assert.match(logs.join("\n"), /ERROR Auto-ban-ul dupa warn a esuat.*Missing Permissions/, "jurnalul spune de ce a esuat banul");
  assert.deepEqual(store.records.map(record => record.sanction), ["warn"]);
});

test("banul automat este sarit, nu incercat, cand botul nu are voie; un membru plecat este banat", async () => {
  const withoutPermission = harness({ warnings: 3, limit: 3, me: { permissions: { has: () => false } } });
  assert.equal((await withoutPermission.warn("g1", "u1", "User", REASON))?.autoBan, "skipped");
  const aboveBot = harness({ warnings: 3, limit: 3, member: async () => ({ bannable: false }) });
  assert.equal((await aboveBot.warn("g1", "u1", "User", REASON))?.autoBan, "skipped");
  assert.deepEqual([...withoutPermission.steps, ...aboveBot.steps], ["dm:u1", "dm:u1"], "membrul primeste doar mesajul despre avertisment");
  const gone = harness({ warnings: 3, limit: 3, member: async () => { throw new Error("Unknown Member"); } });
  assert.equal((await gone.warn("g1", "u1", "User", REASON))?.autoBan, "applied");
});

test("mesajele private inchise nu opresc avertismentul, iar baza de date cazuta il raporteaza ca neemis", async () => {
  const closed = harness({ warnings: 1, limit: 0, dmClosed: true });
  assert.equal((await closed.warn("g1", "u1", "User", REASON))?.count, 1);
  assert.equal(closed.store.records.length, 1, "contestatia merge si fara mesajul privat, prin /contest");
  const down = harness({ warnings: 1, limit: 0, saveFails: true });
  assert.equal(await down.warn("g1", "u1", "User", REASON), null);
  assert.deepEqual(down.steps, []);
});
