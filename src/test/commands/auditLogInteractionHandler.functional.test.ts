import test from "node:test";
import { valueAt } from "../recordedValuePath.js";
import assert from "node:assert/strict";
import { recordOf } from "../../shared/unknownValues.js";

import type { GuildAuditLogRecord } from "../../features/admin-records/auditLogRepository.js";

import { frozenAt, parseAuditDateRange } from "../../features/admin-records/auditLogDateRange.js";
import installAuditLog from "../../features/admin-records/commands/auditLogInteractionHandler.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";

function makeAuditModel(seed: GuildAuditLogRecord[]) {
  const docs = [...seed];
  return {
    create: async (doc: GuildAuditLogRecord) => { docs.push(doc); return doc; },
    find(filter: Record<string, unknown>) {
      let results = docs.filter(doc => doc.guildId === filter.guildId && doc.kind === filter.kind);
      const from = valueAt(filter, "at", "$gte");
      const until = valueAt(filter, "at", "$lt");
      if (from instanceof Date && until instanceof Date) {
        results = results.filter(doc => {
          const at = new Date(doc.at ?? 0).getTime();
          return at >= from.getTime() && at < until.getTime();
        });
      }
      let skipCount = 0;
      let limitCount = results.length;
      const chain = {
        sort(spec: Record<string, 1 | -1>) {
          const direction = spec.at === -1 ? -1 : 1;
          results = [...results].sort((a, b) => direction * (new Date(a.at ?? 0).getTime() - new Date(b.at ?? 0).getTime()));
          return chain;
        },
        skip(count: number) { skipCount = count; return chain; },
        limit(count: number) { limitCount = count; return chain; },
        lean: async () => results.slice(skipCount, skipCount + limitCount)
      };
      return chain;
    }
  };
}

test("/bot-log render arata rezultatul in limba serverului si nu creeaza mentiuni invalide pentru user lipsa", () => {
  const text = installAuditLog.botLogLines([
    {
      userId: "user-1",
      command: "/backup add",
      result: "Access granted.",
      serverId: "guild-1",
      at: "2025-01-01T00:00:00.000Z"
    },
    {
      userId: "",
      command: "/backup load",
      result: "Access denied.",
      serverId: "guild-1",
      at: "2025-01-02T00:00:00.000Z"
    }
  ]).join("\n");

  assert.match(text, /rezultat: acces permis/);
  assert.match(text, /rezultat: acces refuzat/);
  assert.match(text, /<@user-1>/);
  assert.match(text, /user necunoscut/);
  assert.doesNotMatch(text, /<@necunoscut>/);
});

test("/server-log render afiseaza actiunea si detaliile auditului server", () => {
  const text = installAuditLog.serverLogLines([
    {
      userId: "user-1",
      action: "backup_load",
      details: "Loaded backup prod",
      serverId: "guild-1",
      at: "2025-01-01T00:00:00.000Z"
    }
  ]).join("\n");

  assert.match(text, /backup_load/);
  assert.match(text, /Backup incarcat prod/);
  assert.match(text, /<@user-1>/);
});

test("/server-log render escapeaza mentiunile, backtick-urile si newline-urile din detalii persistate (R[Low-Medium] #3)", () => {
  const text = installAuditLog.serverLogLines([
    {
      userId: "user-1",
      action: "backup_load",
      details: "ping <@999> si <@&777> cu `cod` injectat\na doua linie",
      serverId: "guild-1",
      at: "2025-01-01T00:00:00.000Z"
    }
  ]).join("\n");

  assert.match(text, /<@user-1>/, "mentiunea autorului auditului (controlata de bot) ramane");
  assert.doesNotMatch(text, /<@999>/, "mentiunea de user injectata in detalii e neutralizata (escapata)");
  assert.doesNotMatch(text, /<@&777>/, "mentiunea de rol injectata e neutralizata");
  assert.match(text, /\\@999/, "caracterul @ din detalii e escapat cu backslash");
  assert.match(text, /a doua linie/, "newline-ul din detalii e colapsat, nu rupe randul auditului");
  const detailsLine = text.split("\n").find(line => line.includes("a doua linie"));
  assert.ok(detailsLine && detailsLine.includes("backup_load"), "detaliile multi-linie raman pe acelasi rand cu actiunea");
});

test("/bot-log handler trimite payload cu allowedMentions golit (NO_MENTIONS), nu string brut (R[Low-Medium] #3)", async () => {
  const model = makeAuditModel([
    { guildId: "guild-1", kind: "bot", userId: "user-1", command: "/set mode", result: "Access granted. <@everyone>", at: new Date("2025-01-01T00:00:00.000Z") }
  ]);
  const payloads: Array<Record<string, unknown>> = [];
  const handler = installAuditLog.createAuditLogInteractionHandler({
    GuildAuditLogModel: model,
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload) => { payloads.push(recordOf(payload)); return payload; },
    logger: () => undefined,
    MessageFlags: { Ephemeral: 64 }
  });

  await handler.handleAuditLogInteraction({
    commandName: "bot-log",
    guild: { id: "guild-1" },
    deferred: false,
    replied: false,
    isChatInputCommand: () => true,
    options: {
      getSubcommand: () => "recent",
      getInteger: () => null,
      getString: () => null
    },
    reply: async payload => payload,
    followUp: async payload => payload
  });

  assert.equal(payloads.length, 1);
  const payload = itemAt(payloads, 0);
  assert.equal(typeof payload.content, "string", "se trimite un payload-obiect, nu un string brut");
  assert.deepEqual(payload.allowedMentions, { parse: [] }, "allowedMentions blocheaza orice mentiune din continutul persistat");
  assert.doesNotMatch(requiredText(payload.content), /<@everyone>/, "mentiunea injectata in rezultat e escapata in continut");
});

test("/bot-log older filtreaza pe luna si finalizeaza imediat un lot exact de 25", async () => {
  const entries: GuildAuditLogRecord[] = Array.from({ length: 25 }, (_value, index) => ({
    guildId: "guild-1",
    kind: "bot" as const,
    userId: `user-${index}`,
    command: "/set mode",
    result: "Access granted.",
    at: new Date(`2025-08-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`)
  }));
  const model = makeAuditModel([
    ...entries,
    { guildId: "guild-1", kind: "bot", userId: "old", command: "/set mode", result: "Access granted.", at: new Date("2025-07-01T00:00:00.000Z") }
  ]);
  const replies: unknown[] = [];
  const handler = installAuditLog.createAuditLogInteractionHandler({
    GuildAuditLogModel: model,
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload) => { replies.push(payload); return payload; },
    logger: () => undefined,
    MessageFlags: { Ephemeral: 64 }
  });

  await handler.handleAuditLogInteraction({
    commandName: "bot-log",
    guild: { id: "guild-1" },
    deferred: false,
    replied: false,
    isChatInputCommand: () => true,
    options: {
      getSubcommand: () => "older",
      getInteger: (name: string) => name === "offset" ? 0 : null,
      getString: (name: string) => name === "period" ? "luna" : name === "start" ? "2025-08" : null
    },
    reply: async payload => payload,
    followUp: async payload => payload
  });

  const text = requiredText(valueAt(replies, 0, "content") ?? replies[0]);
  assert.match(text, /Interval 2025-08/);
  assert.match(text, /Bot log \(25\)/);
  assert.match(text, /Livrare finalizata/);
  assert.doesNotMatch(text, /old/);
});

function makeAutomaticDeliveryHarness(count: number, failFollowUp = false, kind: "bot" | "server" = "bot", details = "", month = "2025-08") {
  const entries: GuildAuditLogRecord[] = Array.from({ length: count }, (_value, index) => ({
    guildId: "guild-1",
    kind,
    userId: `user-${index}`,
    command: "/set mode",
    result: "Access granted.",
    details,
    at: new Date(`${month}-01T${String(Math.floor(index / 60)).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}:00.000Z`)
  }));
  const scheduled: Array<{ task: () => Promise<void>; delayMs: number; cancelled: boolean }> = [];
  const payloads: Array<Record<string, unknown>> = [];
  const logs: string[] = [];
  const interaction = {
    id: `interaction-${count}`,
    commandName: kind === "bot" ? "bot-log" : "server-log",
    guild: { id: "guild-1" },
    deferred: false,
    replied: false,
    isChatInputCommand: () => true,
    options: {
      getSubcommand: () => "older",
      getInteger: (name: string) => name === "offset" ? 0 : null,
      getString: (name: string) => name === "period" ? "luna" : name === "start" ? month : null
    },
    reply: async (payload: unknown) => payload,
    followUp: async (payload: unknown) => {
      if (failFollowUp) throw new Error("Unknown interaction");
      payloads.push(recordOf(payload));
      return payload;
    }
  };
  const model = makeAuditModel(entries);
  const handler = installAuditLog.createAuditLogInteractionHandler({
    GuildAuditLogModel: model,
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload) => { payloads.push(recordOf(payload)); return payload; },
    logger: (_level, _context, message) => { logs.push(message); },
    MessageFlags: { Ephemeral: 64 }
  }, (task, delayMs) => {
    const item = { task, delayMs, cancelled: false };
    scheduled.push(item);
    return { cancel: () => { item.cancelled = true; } };
  });
  async function runScheduled(): Promise<void> {
    while (scheduled.length > 0) {
      const item = scheduled.shift();
      if (item && !item.cancelled) await item.task();
    }
  }
  return { handler, interaction, payloads, scheduled, logs, runScheduled };
}

const batchStarts = (payloads: Array<Record<string, unknown>>): Array<Record<string, unknown>> =>
  payloads.filter(payload => requiredText(payload.content).startsWith("Interval "));
const batchCount = (payloads: Array<Record<string, unknown>>): number => batchStarts(payloads).length;
const lastBatch = (payloads: Array<Record<string, unknown>>): Record<string, unknown> | undefined => batchStarts(payloads).at(-1);

for (const count of [10, 25, 26, 60]) {
  test(`/bot-log older livreaza automat ${count} rezultate in loturi de cel mult 25`, async () => {
    const suite = makeAutomaticDeliveryHarness(count);
    await suite.handler.handleAuditLogInteraction(suite.interaction);
    await suite.runScheduled();
    assert.equal(batchCount(suite.payloads), Math.ceil(count / 25));
    for (const payload of suite.payloads) {
      assert.equal(payload.flags, 64, "fiecare lot ramane ephemeral");
      assert.deepEqual(payload.allowedMentions, { parse: [] });
      assert.doesNotMatch(requiredText(payload.content), /Bot log \((?:2[6-9]|[3-9]\d)\)/, "niciun lot nu depaseste 25 de intrari");
    }
    assert.match(requiredText(lastBatch(suite.payloads)?.content), /Livrare finalizata/);
  });
}

test("/server-log older foloseste aceeasi livrare automata in loturi", async () => {
  const suite = makeAutomaticDeliveryHarness(26, false, "server");
  await suite.handler.handleAuditLogInteraction(suite.interaction);
  await suite.runScheduled();
  assert.equal(batchCount(suite.payloads), 2);
  assert.match(requiredText(suite.payloads[0]?.content), /Server log \(25\)/);
  assert.match(requiredText(lastBatch(suite.payloads)?.content), /Server log \(1\)/);
  assert.match(requiredText(lastBatch(suite.payloads)?.content), /Livrare finalizata/);
});

test("livrarea automata se opreste la 175 de intrari si recomanda un interval mai mic", async () => {
  const suite = makeAutomaticDeliveryHarness(176);
  await suite.handler.handleAuditLogInteraction(suite.interaction);
  await suite.runScheduled();
  assert.equal(batchCount(suite.payloads), 7);
  assert.match(requiredText(lastBatch(suite.payloads)?.content), /oprita dupa 175 intrari.*interval mai mic/i);
});

test("livrarea automata poate fi anulata inainte de urmatorul lot", async () => {
  const suite = makeAutomaticDeliveryHarness(26);
  await suite.handler.handleAuditLogInteraction(suite.interaction);
  assert.equal(suite.scheduled.length, 1);
  assert.equal(itemAt(suite.scheduled, 0).delayMs, 120000);
  assert.equal(suite.handler.cancelAuditDelivery(suite.interaction), true);
  await suite.runScheduled();
  assert.equal(batchCount(suite.payloads), 1);
});

test("livrarea automata se opreste cand tokenul nu mai accepta follow-up", async () => {
  const suite = makeAutomaticDeliveryHarness(60, true);
  await suite.handler.handleAuditLogInteraction(suite.interaction);
  await suite.runScheduled();
  assert.equal(suite.payloads.length, 1);
  assert.ok(suite.logs.some(message => message.includes("expirat")));
  assert.equal(suite.scheduled.length, 0);
});

test("/bot-log older si recent arata fiecare intrare, chiar cand detaliile lungi depasesc un mesaj", async () => {
  const older = makeAutomaticDeliveryHarness(60, false, "bot", "detaliu ".repeat(40));
  await older.handler.handleAuditLogInteraction(older.interaction);
  await older.runScheduled();
  const shown = (payloads: Array<Record<string, unknown>>): Set<string> =>
    new Set(payloads.flatMap(payload => [...requiredText(payload.content).matchAll(/<@(user-\d+)>/g)].map(match => itemAt(match, 1))));
  assert.equal(shown(older.payloads).size, 60);
  assert.ok(older.payloads.every(payload => requiredText(payload.content).length <= 2000));

  const recent = makeAutomaticDeliveryHarness(25, false, "server", "detaliu ".repeat(40));
  await recent.handler.handleAuditLogInteraction({
    ...recent.interaction,
    options: { getSubcommand: () => "recent", getInteger: () => 25, getString: () => null }
  });
  assert.equal(shown(recent.payloads).size, 25);
});

test("capatul intervalului se fixeaza la momentul comenzii, ca intrarile noi sa nu decaleze loturile urmatoare", () => {
  const range = parseAuditDateRange("luna", "2025-08");
  assert.ok(range);
  const during = new Date("2025-08-15T12:00:00.000Z");
  assert.deepEqual(frozenAt(range, during), { ...range, end: during });
  assert.equal(frozenAt(range, new Date("2025-09-02T00:00:00.000Z")), range);
});

test("/server-log older nu livreaza intrari de dupa momentul comenzii", async () => {
  const suite = makeAutomaticDeliveryHarness(3, false, "server", "", "2999-01");
  await suite.handler.handleAuditLogInteraction(suite.interaction);
  await suite.runScheduled();
  assert.match(requiredText(suite.payloads[0]?.content), /Nu exista schimbari importante/);
});
