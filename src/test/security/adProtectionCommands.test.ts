import test from "node:test";
import assert from "node:assert/strict";
import { valueAt } from "../recordedValuePath.js";

import attachAdHandler from "../../features/ad-protection/commands/adProtectionInteractionHandler.js";
import { createAdProtectionRepository } from "../../features/ad-protection/adProtectionRepository.js";
import { adFingerprint } from "../../features/ad-protection/adRequestTypes.js";
import { adAttemptLines, adRequestLines, orderAdRequests } from "../../features/ad-protection/commands/adProtectionMessages.js";
import { START_STOP_TOGGLE_FIELDS, SET_CHANNEL_FIELDS } from "../../features/protection-settings/securityCommandFields.js";
import { adStore } from "./adStore.js";
import { moduleContext } from "../moduleContextStub.js";

import type { AdRequestRecord } from "../../features/ad-protection/adRequestTypes.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";
import { describeValue } from "../../shared/plainValues.js";

const T0 = new Date("2026-08-01T12:00:00.000Z");

function harness(settings: Record<string, unknown> = { adProtectionEnabled: true, adAlertChannelId: "c-ads" }) {
  const requests = adStore();
  const attempts = adStore();
  const sent: Record<string, unknown>[] = [];
  const handler = attachAdHandler.buildCommandHandler(moduleContext<Parameters<typeof attachAdHandler.buildCommandHandler>[0]>({
    AdRequestModel: requests,
    AdAttemptModel: attempts,
    logger: () => undefined,
    fetchAttachmentBytes: async () => Buffer.from("imagine"),
    getGuildSettings: async () => settings
  }));
  return { requests, attempts, sent, handler, repo: createAdProtectionRepository(requests, attempts) };
}

interface OptionFixture {
  strings?: Record<string, string>;
  target?: { id: string } | null;
  attachment?: { url: string } | null;
  subcommand?: string;
}

function interaction(overrides: OptionFixture & Record<string, unknown> = {}, sent: Record<string, unknown>[] = []) {
  const replies: Record<string, unknown>[] = [];
  const strings = overrides.strings ?? {};
  return {
    replies,
    guild: {
      id: "g1",
      ownerId: "owner-1",
      channels: { fetch: async () => ({ send: async (payload: Record<string, unknown>) => { sent.push(payload); return undefined; } }) }
    },
    user: { id: "u1" },
    isChatInputCommand: () => true,
    isButton: () => false,
    commandName: "ad",
    reply: async (payload: Record<string, unknown>) => { replies.push(payload); return undefined; },
    followUp: async (payload: Record<string, unknown>) => { replies.push(payload); return undefined; },
    update: async (payload: Record<string, unknown>) => { replies.push(payload); return undefined; },
    options: {
      getSubcommand: () => overrides.subcommand ?? "request",
      getString: (name: string) => strings[name] ?? null,
      getUser: () => overrides.target ?? null,
      getAttachment: () => overrides.attachment ?? null
    },
    ...overrides
  };
}

async function run(setup: ReturnType<typeof harness>, overrides: Record<string, unknown> = {}) {
  const call = interaction(overrides, setup.sent);
  await setup.handler.handle(
    moduleContext<Parameters<typeof setup.handler.handle>[0]>(call),
    moduleContext<Parameters<typeof setup.handler.handle>[1]>({})
  );
  return call;
}

test("ad-protection si ad-alert-channel sunt inregistrate ca protectie reala", () => {
  assert.equal(SET_CHANNEL_FIELDS["ad-alert-channel"], "adAlertChannelId");
  const toggle = START_STOP_TOGGLE_FIELDS["ad-protection"];
  assert.ok(toggle, "fara intrare in tabel, /start ad-protection ar cadea pe handlerul de abonamente");
  assert.equal(toggle.channel, "adAlertChannelId");
  assert.equal(toggle.enabled, "adProtectionEnabled");
});

test("cu protectia oprita, cererea e refuzata cu explicatie in loc sa fie salvata", async () => {
  const setup = harness({ adProtectionEnabled: false, adAlertChannelId: "c-ads" });
  const call = await run(setup, { strings: { reclama: "Intra pe serverul meu" } });

  assert.match(requiredText(call.replies[0]?.content), /nu este pornita/);
  assert.equal(setup.requests.records.length, 0);
});

test("fara canal configurat, cererea nu se salveaza degeaba", async () => {
  const setup = harness({ adProtectionEnabled: true, adAlertChannelId: null });
  const call = await run(setup, { strings: { reclama: "Intra pe serverul meu" } });

  assert.match(requiredText(call.replies[0]?.content), /nu este configurat/);
  assert.equal(setup.requests.records.length, 0);
});

test("cererea salveaza reclama exacta si ajunge in canal cu butoane", async () => {
  const setup = harness();
  const call = await run(setup, { strings: { reclama: "Intra pe serverul meu discord.gg/abcd" } });

  assert.equal(setup.requests.records.length, 1);
  assert.equal(itemAt(setup.requests.records, 0).requesterId, "u1");
  assert.equal(itemAt(setup.requests.records, 0).invite, "discord.gg/abcd");
  assert.ok(setup.sent[0]?.components, "ownerul primeste butoanele Aproba/Respinge");
  assert.match(requiredText(call.replies[0]?.content), /trimisa proprietarului/);
});

test("un text prea scurt e refuzat inainte de orice scriere", async () => {
  const setup = harness();
  const call = await run(setup, { strings: { reclama: "ab" } });

  assert.match(requiredText(call.replies[0]?.content), /prea scurt/);
  assert.equal(setup.requests.records.length, 0);
});

test("un non-owner nu poate decide o cerere si nu poate vedea lista", async () => {
  const setup = harness();
  await run(setup, { strings: { reclama: "Intra pe serverul meu" } });
  const requestId = requiredText(itemAt(setup.requests.records, 0)._id);

  const decision = await run(setup, { isButton: () => true, customId: `ad-request:approve:${requestId}`, user: { id: "alt" } });
  assert.match(requiredText(decision.replies[0]?.content), /Doar proprietarul/);
  assert.equal(itemAt(setup.requests.records, 0).status, "pending");

  const list = await run(setup, { subcommand: "permissions", user: { id: "alt" } });
  assert.match(requiredText(list.replies[0]?.content), /Doar proprietarul/);
});

test("ownerul aproba, iar mesajul spune limitele aprobarii si scoate butoanele", async () => {
  const setup = harness();
  await run(setup, { strings: { reclama: "Intra pe serverul meu" } });
  const requestId = requiredText(itemAt(setup.requests.records, 0)._id);

  const call = await run(setup, { isButton: () => true, customId: `ad-request:approve:${requestId}`, user: { id: "owner-1" } });

  assert.equal(itemAt(setup.requests.records, 0).status, "approved");
  assert.match(requiredText(call.replies[0]?.content), /o singura data/);
  assert.deepEqual(call.replies[0]?.components, []);
});

test("o cerere deja decisa nu mai poate fi decisa a doua oara", async () => {
  const setup = harness();
  await run(setup, { strings: { reclama: "Intra pe serverul meu" } });
  const requestId = requiredText(itemAt(setup.requests.records, 0)._id);
  await run(setup, { isButton: () => true, customId: `ad-request:reject:${requestId}`, user: { id: "owner-1" } });

  const second = await run(setup, { isButton: () => true, customId: `ad-request:approve:${requestId}`, user: { id: "owner-1" } });

  assert.match(requiredText(second.replies[0]?.content), /nu mai este in asteptare/);
  assert.equal(itemAt(setup.requests.records, 0).status, "rejected");
});

test("decizia pastreaza textul reclamei in canal si anunta solicitantul cat timp mai poate publica", async () => {
  for (const decision of ["approve", "reject"]) {
    const setup = harness();
    await run(setup, { strings: { reclama: "Intra pe serverul meu" } });
    const requestId = requiredText(itemAt(setup.requests.records, 0)._id);
    const order: string[] = [];
    const edits: Record<string, unknown>[] = [];
    const notices: string[] = [];
    await run(setup, {
      isButton: () => true,
      customId: `ad-request:${decision}:${requestId}`,
      user: { id: "owner-1" },
      guild: {
        id: "g1", ownerId: "owner-1", name: "Serverul_Meu",
        members: { fetch: async (id: string) => ({ send: async (payload: { content: string }) => { order.push(`privat ${id}`); notices.push(payload.content); } }) }
      },
      deferUpdate: async () => { order.push(`confirmare ${describeValue(itemAt(setup.requests.records, 0).status)}`); },
      editReply: async (payload: Record<string, unknown>) => { edits.push(payload); }
    });
    assert.deepEqual(order, ["confirmare pending", "privat u1"]);
    assert.match(requiredText(edits[0]?.content), /> Intra pe serverul meu/);
    assert.match(requiredText(edits[0]?.content), /anuntat in privat/);
    assert.deepEqual(edits[0]?.components, []);
    assert.match(itemAt(notices, 0), decision === "approve" ? /Serverul\\_Meu a fost aprobata.*o singura data.*pana <t:\d+:t>/ : /respinsa de proprietar/);
  }
});

test("un buton vechi arata de ce cererea nu mai poate fi decisa, scoate butoanele si nu anunta pe nimeni", async () => {
  const setup = harness();
  await run(setup, { strings: { reclama: "Intra pe serverul meu" } });
  const requestId = requiredText(itemAt(setup.requests.records, 0)._id);
  itemAt(setup.requests.records, 0).status = "expired";
  const call = await run(setup, { isButton: () => true, customId: `ad-request:approve:${requestId}`, user: { id: "owner-1" } });
  assert.match(requiredText(call.replies[0]?.content), /nu mai este in asteptare: a expirat/);
  assert.deepEqual(call.replies[0]?.components, []);

  const missing = await run(setup, { isButton: () => true, customId: "ad-request:approve:lipsa", user: { id: "owner-1" } });
  assert.match(requiredText(missing.replies[0]?.content), /nu mai exista/);
});

test("/ad attempts arata contorul si istoricul, iar un membru curat primeste 0/3", async () => {
  const setup = harness();
  await setup.repo.recordAttempt("g1", "u9", "c1", "invitatie", T0);
  await setup.repo.recordAttempt("g1", "u9", "c1", "invitatie", T0);

  const call = await run(setup, { subcommand: "attempts", target: { id: "u9" } });
  assert.match(requiredText(call.replies[0]?.content), /2\/3/);

  const clean = await run(setup, { subcommand: "attempts", target: { id: "u-curat" } });
  assert.match(requiredText(clean.replies[0]?.content), /0\/3/);
});

test("lista de cereri pune activele inaintea istoricului", () => {
  const base = {
    guildId: "g1", requesterId: "u1", adText: "reclama", fingerprint: adFingerprint("reclama", null),
    link: null, invite: null, attachmentUrl: null, target: null, ownerId: null,
    respondedAt: null, usedAt: null, expiresAt: null
  };
  const records: AdRequestRecord[] = [
    { ...base, _id: "a", status: "used", requestedAt: new Date("2026-08-01T10:00:00Z") },
    { ...base, _id: "b", status: "pending", requestedAt: new Date("2026-08-01T09:00:00Z") },
    { ...base, _id: "c", status: "approved", requestedAt: new Date("2026-08-01T08:00:00Z") }
  ];

  assert.deepEqual(orderAdRequests(records).map(entry => entry._id), ["b", "c", "a"]);
  assert.match(itemAt(adRequestLines(records), 0), /active: 2/);
  assert.equal(adRequestLines([]).length, 0);
});

test("raportul de tentative spune cate warn-uri au fost emise, nu doar contorul curent", () => {
  const lines = adAttemptLines("u1", {
    _id: "g1:u1", guildId: "g1", userId: "u1", strikes: 1, totalDeleted: 7, totalWarns: 2,
    lastAttemptAt: T0, lastChannelId: "c1",
    history: [{ at: T0, channelId: "c1", summary: "invitatie", warned: true }]
  }).join("\n");

  assert.match(lines, /contor activ: \*\*1\/3\*\*/);
  assert.match(lines, /sterse in total: 7/);
  assert.match(lines, /warn-uri automate: 2/);
  assert.match(lines, /\(warn emis\)/);
});

test("textul reclamei nu poate face botul sa mentioneze pe cineva", async () => {
  const setup = harness();
  await run(setup, { strings: { reclama: "@everyone @here <@&999> intra pe serverul meu" } });

  const payload = setup.sent[0];
  assert.deepEqual(valueAt(payload, "allowedMentions", "parse"), [],
    "fara asta, orice utilizator ar putea face botul sa dea ping la @everyone printr-o comanda publica");
  assert.deepEqual(valueAt(payload, "allowedMentions", "users"), ["owner-1"], "doar ownerul e notificat, si acela explicit");
});

test("mesajul catre owner arata solicitantul si atasamentul, nu doar textul", async () => {
  const setup = harness();
  await run(setup, {
    strings: { reclama: "Intra pe serverul meu" },
    attachment: { url: "https://cdn.discordapp.com/x.png" }
  });

  const content = requiredText(valueAt(setup.sent[0], "content"));
  assert.match(content, /<@u1>/, "ownerul trebuie sa vada pe cine acopera aprobarea de unica folosinta");
  assert.match(content, /x\.png/, "si ce fisier aproba");
  assert.match(content, /> Intra pe serverul meu/, "textul netrusted e citat, nu interpretat");
});

test("cand livrarea esueaza, doar cererea nelivrata e anulata, nu si a altora", async () => {
  const setup = harness();
  await run(setup, { strings: { reclama: "prima reclama de test" }, user: { id: "alt-user" } });
  const otherId = requiredText(itemAt(setup.requests.records, 0)._id);

  const failing = interaction({
    strings: { reclama: "Intra pe serverul meu" },
    guild: {
      id: "g1", ownerId: "owner-1",
      channels: { fetch: async () => ({ send: async () => { throw new Error("Missing Access"); } }) }
    }
  }, setup.sent);
  await setup.handler.handle(
    moduleContext<Parameters<typeof setup.handler.handle>[0]>(failing),
    moduleContext<Parameters<typeof setup.handler.handle>[1]>({})
  );

  assert.match(requiredText(failing.replies[0]?.content), /a fost anulata/);
  const mine = setup.requests.records.find(record => record.requesterId === "u1");
  const other = setup.requests.records.find(record => record._id === otherId);
  assert.equal(mine?.status, "cancelled", "un esec de livrare e o anulare, nu o respingere a ownerului");
  assert.equal(mine?.ownerId, null, "nu se inventeaza o decizie a ownerului");
  assert.equal(other?.status, "pending", "cererea altui utilizator ramane neatinsa");
});

test("toate protectiile si canalele de securitate sunt marcate sensibile, derivate din sursa unica", async () => {
  const { NOTIFICATIONS_COMMAND_ACCESS } = await import("../../features/command-catalog/notificationsCatalog.js");
  const rules = NOTIFICATIONS_COMMAND_ACCESS as ReadonlyArray<{ command: string; sensitiveSubcommands?: readonly string[] | "all" }>;
  const startRule = rules.find(rule => rule.command === "start");
  const setRule = rules.find(rule => rule.command === "set");

  for (const subcommand of Object.keys(START_STOP_TOGGLE_FIELDS)) {
    assert.ok(startRule?.sensitiveSubcommands !== "all" && startRule?.sensitiveSubcommands?.includes(subcommand),
      `${subcommand} trebuie sa fie sensibila`);
  }
  for (const subcommand of Object.keys(SET_CHANNEL_FIELDS)) {
    assert.ok(setRule?.sensitiveSubcommands !== "all" && setRule?.sensitiveSubcommands?.includes(subcommand),
      `${subcommand} trebuie sa fie sensibila`);
  }
});
