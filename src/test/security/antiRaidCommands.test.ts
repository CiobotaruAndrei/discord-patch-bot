import test from "node:test";
import assert from "node:assert/strict";

import attachAntiRaidHandler from "../../features/anti-raid/commands/antiRaidInteractionHandler.js";
import { createRaidIncidentRepository } from "../../features/anti-raid/antiRaidIncidentRepository.js";
import { statusLines, participantLines } from "../../features/anti-raid/commands/antiRaidMessages.js";
import { DEFAULT_ANTI_RAID_THRESHOLDS } from "../../features/anti-raid/antiRaidThresholds.js";
import { raidIncidentStore } from "./raidIncidentStore.js";
import { moduleContext } from "../moduleContextStub.js";

import type { RaidIncidentRecord } from "../../features/anti-raid/antiRaidIncidentTypes.js";
import { requiredText } from "../requiredValues.js";

const T0 = Date.parse("2026-08-01T12:00:00.000Z");

interface OptionFixture {
  strings?: Record<string, string>;
  booleans?: Record<string, boolean>;
  target?: { id: string; bot?: boolean } | null;
}

function interaction(subcommand: string, overrides: OptionFixture & Record<string, unknown> = {}) {
  const replies: Record<string, unknown>[] = [];
  const strings = overrides.strings ?? {};
  return {
    replies,
    guild: { id: "g1", ownerId: "owner-1" },
    user: { id: "owner-1" },
    isChatInputCommand: () => true,
    commandName: "anti-raid",
    reply: async (payload: Record<string, unknown>) => { replies.push(payload); return undefined; },
    followUp: async (payload: Record<string, unknown>) => { replies.push(payload); return undefined; },
    options: {
      getSubcommand: () => subcommand,
      getString: (name: string) => strings[name] ?? null,
      getBoolean: (name: string) => overrides.booleans?.[name] ?? null,
      getUser: () => overrides.target ?? null
    },
    ...overrides
  };
}

function handlerFor(model: ReturnType<typeof raidIncidentStore>) {
  return attachAntiRaidHandler.buildCommandHandler(moduleContext<Parameters<typeof attachAntiRaidHandler.buildCommandHandler>[0]>({
    RaidIncidentModel: model,
    getGuildSettings: async () => ({ antiRaidThresholds: null }),
    runRaidIntervention: async () => false
  }));
}

async function run(model: ReturnType<typeof raidIncidentStore>, subcommand: string, overrides: Record<string, unknown> = {}) {
  const handler = handlerFor(model);
  const call = interaction(subcommand, overrides);
  await handler.handle(moduleContext<Parameters<typeof handler.handle>[0]>(call), moduleContext<Parameters<typeof handler.handle>[1]>({}));
  return call;
}

test("subcomenzile owner-only sunt refuzate unui admin obisnuit", async () => {
  const model = raidIncidentStore();
  for (const subcommand of ["force-start", "force-stop", "participant-add", "participant-remove", "trusted-bot-add", "trusted-bot-remove"]) {
    const call = await run(model, subcommand, { user: { id: "admin-1" } });
    assert.match(requiredText(call.replies[0]?.content), /Doar proprietarul/, `${subcommand} trebuie sa fie owner-only`);
  }
});

test("status arata ca nu exista incident, fara sa arunce", async () => {
  const call = await run(raidIncidentStore(), "status");
  assert.match(requiredText(call.replies[0]?.content), /Nu exista niciun incident/);
});

test("force-start confirma manual un raid si il marcheaza ca pornit manual", async () => {
  const model = raidIncidentStore();
  const call = await run(model, "force-start");

  assert.match(requiredText(call.replies[0]?.content), /Raid confirmat manual/);
  const incident = await createRaidIncidentRepository(model).active("g1");
  assert.equal(incident?.stage, "confirmed");
  assert.equal(incident?.manual, true);
  assert.ok(incident?.confirmedAt, "un raid confirmat manual isi noteaza momentul, ca lockdown-ul sa poata fi masurat");
});

test("force-start nu deschide un al doilea incident peste unul activ", async () => {
  const model = raidIncidentStore();
  await run(model, "force-start");
  const call = await run(model, "force-start");

  assert.match(requiredText(call.replies[0]?.content), /Exista deja un incident activ/);
  assert.equal((await createRaidIncidentRepository(model).history("g1")).length, 1);
});

test("force-stop cere confirm:true explicit", async () => {
  const model = raidIncidentStore();
  await run(model, "force-start");
  const call = await run(model, "force-stop", { booleans: { confirm: false } });

  assert.match(requiredText(call.replies[0]?.content), /confirm:true/);
  assert.equal((await createRaidIncidentRepository(model).active("g1"))?.stage, "confirmed");
});

test("force-stop se poate folosi numai dupa un raid confirmat", async () => {
  const model = raidIncidentStore();
  await createRaidIncidentRepository(model).open({ guildId: "g1", triggerReason: "suspiciune" }, new Date(T0));

  const call = await run(model, "force-stop", { booleans: { confirm: true } });

  assert.match(requiredText(call.replies[0]?.content), /numai dupa un raid confirmat/);
  assert.equal((await createRaidIncidentRepository(model).active("g1"))?.stage, "suspected");
});

test("force-stop trece incidentul in restaurare si spune ca sanctiunile raman", async () => {
  const model = raidIncidentStore();
  await run(model, "force-start");

  const call = await run(model, "force-stop", { booleans: { confirm: true } });

  assert.match(requiredText(call.replies[0]?.content), /sanctiunile aplicate raman/);
  assert.equal((await createRaidIncidentRepository(model).active("g1"))?.stage, "recovery");
});

test("participant-add introduce membrul in fluxul de sanctiuni", async () => {
  const model = raidIncidentStore();
  await run(model, "force-start");

  const call = await run(model, "participant-add", { target: { id: "u1" } });

  assert.match(requiredText(call.replies[0]?.content), /Mute 24h -> Timeout 24h -> Ban/);
  const incident = await createRaidIncidentRepository(model).active("g1");
  assert.equal(incident?.participants[0]?.userId, "u1");
  assert.equal(incident?.participants[0].state, "pending");
});

test("ownerul nu poate fi adaugat ca participant la propriul incident", async () => {
  const model = raidIncidentStore();
  await run(model, "force-start");

  const call = await run(model, "participant-add", { target: { id: "owner-1" } });

  assert.match(requiredText(call.replies[0]?.content), /Proprietarul serverului nu poate fi adaugat/);
  assert.equal((await createRaidIncidentRepository(model).active("g1"))?.participants.length, 0);
});

test("botul insusi nu poate fi adaugat ca participant, altfel si-ar aplica singur sanctiunile", async () => {
  const model = raidIncidentStore();
  await run(model, "force-start");
  const call = await run(model, "participant-add", { target: { id: "bot-1", bot: true }, client: { user: { id: "bot-1" } } });
  assert.match(requiredText(call.replies[0]?.content), /nu poate fi adaugat ca participant/);
  assert.equal((await createRaidIncidentRepository(model).active("g1"))?.participants.length, 0);
});

test("participant-remove scoate membrul, dar spune raspicat ca sanctiunile raman", async () => {
  const model = raidIncidentStore();
  const repository = createRaidIncidentRepository(model);
  await run(model, "force-start");
  const incident = await repository.active("g1");
  await repository.addParticipant(requiredText(incident?._id), "u1", false, new Date(T0));
  await repository.recordSanction(requiredText(incident?._id), "u1", "mute", true, null, new Date(T0));

  const call = await run(model, "participant-remove", { target: { id: "u1" } });

  assert.match(requiredText(call.replies[0]?.content), /mute/);
  assert.match(requiredText(call.replies[0]?.content), /NU au fost anulate automat/);
  assert.equal((await repository.active("g1"))?.participants.length, 0);
});

test("participant-list nu arata incidentul altui server", async () => {
  const model = raidIncidentStore();
  const repository = createRaidIncidentRepository(model);
  const other = await repository.open({ guildId: "g2", triggerReason: "spam" }, new Date(T0));
  await repository.addParticipant(requiredText(other?._id), "strain", false, new Date(T0));

  const call = await run(model, "participant-list", { strings: { "incident-id": requiredText(other?._id) } });

  assert.match(requiredText(call.replies[0]?.content), /apartine altui server/);
});

test("statusul arata etapa, canalele blocate, participantii si erorile", () => {
  const incident: RaidIncidentRecord = {
    _id: "raid-1", guildId: "g1", stage: "containment",
    startedAt: new Date(T0 - 10 * 60_000), confirmedAt: new Date(T0 - 9 * 60_000), resolvedAt: null,
    lastActivityAt: new Date(T0 - 60_000), triggerReason: "mesaje identice", manual: false, dryRun: false,
    participants: [
      { userId: "u1", bot: false, confirmedAt: new Date(T0), state: "stopped", appliedSteps: ["mute"], failedSteps: [], lastError: null },
      { userId: "u2", bot: false, confirmedAt: new Date(T0), state: "pending", appliedSteps: [], failedSteps: ["mute"], lastError: "Missing Permissions" }
    ],
    lockedChannels: [
      { channelId: "c1", previousSendMessages: true, lockedAt: new Date(T0), restoredAt: null },
      { channelId: "c2", previousSendMessages: true, lockedAt: new Date(T0), restoredAt: new Date(T0) }
    ],
    pendingActions: ["restaurare canal c1"], errors: ["Lockdown esuat pentru canalul c3"], raidWebhookIds: [], restoreProgress: 40
  };

  const lines = statusLines(incident, DEFAULT_ANTI_RAID_THRESHOLDS.safetyPeriodMs, T0).join("\n");

  assert.match(lines, /raid-1/);
  assert.match(lines, /izolare/);
  assert.match(lines, /<#c1>/);
  assert.doesNotMatch(lines, /<#c2>/, "un canal deja restaurat nu mai apare ca blocat");
  assert.match(lines, /opriti: 1, nesanctionabili: 0, ramasi: 1/);
  assert.match(lines, /Restaurare: 40%/);
  assert.match(lines, /Lockdown esuat pentru canalul c3/);
  assert.match(lines, /restaurare canal c1/);
});

test("lista participantilor arata sanctiunile aplicate, cele esuate si eroarea", () => {
  const incident: RaidIncidentRecord = {
    _id: "raid-2", guildId: "g1", stage: "containment",
    startedAt: new Date(T0), confirmedAt: new Date(T0), resolvedAt: null, lastActivityAt: new Date(T0),
    triggerReason: "spam", manual: false, dryRun: false,
    participants: [
      { userId: "bot-1", bot: true, confirmedAt: new Date(T0), state: "stopped", appliedSteps: ["ban"], failedSteps: [], lastError: null },
      { userId: "u2", bot: false, confirmedAt: new Date(T0), state: "failed", appliedSteps: [], failedSteps: ["mute", "timeout", "ban"], lastError: "ierarhie Discord" }
    ],
    lockedChannels: [], pendingActions: [], errors: [], raidWebhookIds: [], restoreProgress: 0
  };

  const lines = participantLines(incident).join("\n");

  assert.match(lines, /participanti: 2, opriti: 1, nesanctionabili: 1/);
  assert.match(lines, /<@bot-1> \(bot, sanctionat\)/);
  assert.match(lines, /esuate: mute, timeout, ban/);
  assert.match(lines, /ierarhie Discord/);
});

test("force-start porneste interventia, nu doar salveaza incidentul", async () => {
  const model = raidIncidentStore();
  const triggered: string[] = [];
  const handler = attachAntiRaidHandler.buildCommandHandler(moduleContext<Parameters<typeof attachAntiRaidHandler.buildCommandHandler>[0]>({
    RaidIncidentModel: model,
    getGuildSettings: async () => ({ antiRaidThresholds: null }),
    runRaidIntervention: async (guildId: string) => { triggered.push(guildId); return true; }
  }));
  const call = interaction("force-start");

  await handler.handle(moduleContext<Parameters<typeof handler.handle>[0]>(call), moduleContext<Parameters<typeof handler.handle>[1]>({}));

  assert.deepEqual(triggered, ["g1"], "un incident confirmat manual care nu porneste interventia ramane inert");
  assert.match(requiredText(call.replies[0]?.content), /interventia a pornit/);
});

test("force-stop porneste restaurarea, nu doar schimba etapa", async () => {
  const model = raidIncidentStore();
  const triggered: string[] = [];
  const handler = attachAntiRaidHandler.buildCommandHandler(moduleContext<Parameters<typeof attachAntiRaidHandler.buildCommandHandler>[0]>({
    RaidIncidentModel: model,
    getGuildSettings: async () => ({ antiRaidThresholds: null }),
    runRaidIntervention: async (guildId: string) => { triggered.push(guildId); return true; }
  }));
  await createRaidIncidentRepository(model).open({ guildId: "g1", triggerReason: "spam", stage: "containment" }, new Date(T0));
  const call = interaction("force-stop", { booleans: { confirm: true } });

  await handler.handle(moduleContext<Parameters<typeof handler.handle>[0]>(call), moduleContext<Parameters<typeof handler.handle>[1]>({}));

  assert.deepEqual(triggered, ["g1"]);
  assert.match(requiredText(call.replies[0]?.content), /restaurarea controlata a pornit/i);
});

test("fara interventie disponibila, raspunsul spune adevarul in loc sa pretinda ca a pornit", async () => {
  const model = raidIncidentStore();
  const call = await run(model, "force-start");

  assert.match(requiredText(call.replies[0]?.content), /nu este disponibila in acest proces/);
});

test("un participant adaugat dupa inceperea restaurarii e refuzat, nu acceptat degeaba", async () => {
  const model = raidIncidentStore();
  const repository = createRaidIncidentRepository(model);
  const incident = await repository.open({ guildId: "g1", triggerReason: "spam", stage: "containment" }, new Date(T0));
  await repository.advance(requiredText(incident?._id), "containment", "recovery", new Date(T0));

  const call = await run(model, "participant-add", { target: { id: "u1" } });

  assert.match(requiredText(call.replies[0]?.content), /deja in restaurare/);
  assert.equal((await repository.active("g1"))?.participants.length, 0,
    "un participant pending intr-un incident care se restaureaza nu ar fi fost niciodata sanctionat");
});

test("force-start si force-stop confirma interactiunea inainte de interventie, ca Discord sa nu o expire dupa 3 secunde", async () => {
  const model = raidIncidentStore();
  const order: string[] = [];
  const handler = attachAntiRaidHandler.buildCommandHandler(moduleContext<Parameters<typeof attachAntiRaidHandler.buildCommandHandler>[0]>({
    RaidIncidentModel: model,
    getGuildSettings: async () => ({ antiRaidThresholds: null }),
    runRaidIntervention: async () => { order.push("interventie"); return true; }
  }));
  const deferral = {
    booleans: { confirm: true },
    deferReply: async (payload: { flags?: number }) => { order.push(payload.flags === 64 ? "defer ephemeral" : "defer public"); },
    editReply: async (payload: { content: string }) => { order.push(payload.content.slice(0, 11)); }
  };
  for (const subcommand of ["force-start", "force-stop"]) {
    const call = interaction(subcommand, deferral);
    await handler.handle(moduleContext<Parameters<typeof handler.handle>[0]>(call), moduleContext<Parameters<typeof handler.handle>[1]>({}));
    assert.deepEqual(call.replies, [], "dupa defer se editeaza raspunsul, nu se trimite altul");
  }
  assert.deepEqual(order, ["defer ephemeral", "interventie", "Raid confir", "defer ephemeral", "interventie", "Interventia"]);
});

test("fiecare subcomanda anti-raid confirma interactiunea inainte sa citeasca baza de date", async () => {
  for (const subcommand of ["status", "participant-list", "participant-add", "participant-remove", "force-start", "force-stop", "trusted-bot-add", "trusted-bot-remove", "trusted-bot-list"]) {
    const order: string[] = [];
    const model = raidIncidentStore();
    const readActive = model.findOne.bind(model);
    const handler = attachAntiRaidHandler.buildCommandHandler(moduleContext<Parameters<typeof attachAntiRaidHandler.buildCommandHandler>[0]>({
      RaidIncidentModel: { ...model, findOne: (filter: Record<string, unknown>) => { order.push("citire"); return readActive(filter); } },
      GuildModel: { updateOne: async () => ({ matchedCount: 1, modifiedCount: 1 }) },
      getGuildSettings: async () => { order.push("citire"); return { antiRaidThresholds: null, antiRaidTrustedBotIds: [] }; },
      runRaidIntervention: async () => true
    }));
    const call = interaction(subcommand, {
      booleans: { confirm: true },
      target: { id: "bot-1", bot: true },
      deferReply: async () => { order.push("confirmare"); },
      editReply: async () => { order.push("raspuns"); }
    });
    await handler.handle(moduleContext<Parameters<typeof handler.handle>[0]>(call), moduleContext<Parameters<typeof handler.handle>[1]>({}));
    assert.equal(order[0], "confirmare", subcommand);
    assert.ok(order.includes("citire"), subcommand);
    assert.equal(order.at(-1), "raspuns", subcommand);
    assert.deepEqual(call.replies, [], subcommand);
  }
});

test("force-stop rulat din nou in restaurare inchide incidentul blocat", async () => {
  const model = raidIncidentStore();
  const repository = createRaidIncidentRepository(model);
  const incident = await repository.open({ guildId: "g1", triggerReason: "spam", stage: "containment" }, new Date(T0));
  await repository.advance(requiredText(incident?._id), "containment", "recovery", new Date(T0));

  const call = await run(model, "force-stop", { booleans: { confirm: true } });

  assert.match(requiredText(call.replies[0]?.content), /inchiderea definitiva/);
  assert.equal((await repository.active("g1"))?.closeRequested, true);
});

test("force-start inchide simularea activa si porneste incidentul real", async () => {
  const model = raidIncidentStore();
  const repository = createRaidIncidentRepository(model);
  await repository.open({ guildId: "g1", triggerReason: "simulare", dryRun: true }, new Date(T0));

  const call = await run(model, "force-start");

  const active = await repository.active("g1");
  assert.match(requiredText(call.replies[0]?.content), /Raid confirmat manual/);
  assert.equal(active?.dryRun, false, "o simulare in curs nu are voie sa blocheze raspunsul la un raid real");
  assert.equal(active?.manual, true);
});

test("participant-add porneste interventia imediat, nu la urmatorul ciclu", async () => {
  const model = raidIncidentStore();
  await run(model, "force-start");
  const triggered: string[] = [];
  const handler = attachAntiRaidHandler.buildCommandHandler(moduleContext<Parameters<typeof attachAntiRaidHandler.buildCommandHandler>[0]>({
    RaidIncidentModel: model,
    getGuildSettings: async () => ({ antiRaidThresholds: null }),
    runRaidIntervention: async (guildId: string) => { triggered.push(guildId); return true; }
  }));
  const call = interaction("participant-add", { target: { id: "bot-9", bot: true } });

  await handler.handle(moduleContext<Parameters<typeof handler.handle>[0]>(call), moduleContext<Parameters<typeof handler.handle>[1]>({}));

  assert.deepEqual(triggered, ["g1"]);
  assert.match(requiredText(call.replies[0]?.content), /primeste direct ban/);
});

function trustedBotsHarness(stored: string[] = []) {
  const model = raidIncidentStore();
  const trusted = new Set(stored);
  const handler = attachAntiRaidHandler.buildCommandHandler(moduleContext<Parameters<typeof attachAntiRaidHandler.buildCommandHandler>[0]>({
    RaidIncidentModel: model,
    GuildModel: {
      updateOne: async (_filter: unknown, update: { $addToSet?: { antiRaidTrustedBotIds: string }; $pull?: { antiRaidTrustedBotIds: string } }) => {
        if (update.$addToSet) trusted.add(update.$addToSet.antiRaidTrustedBotIds);
        if (update.$pull) trusted.delete(update.$pull.antiRaidTrustedBotIds);
        return { matchedCount: 1, modifiedCount: 1 };
      }
    },
    getGuildSettings: async () => ({ antiRaidTrustedBotIds: [...trusted] }),
    runRaidIntervention: async () => false
  }));
  const send = async (subcommand: string, target: { id: string; bot?: boolean } | null = null) => {
    const call = interaction(subcommand, { target, client: { user: { id: "self" } } });
    await handler.handle(moduleContext<Parameters<typeof handler.handle>[0]>(call), moduleContext<Parameters<typeof handler.handle>[1]>({}));
    return requiredText(call.replies[0]?.content);
  };
  return { model, trusted, send };
}

test("trusted-bot-add salveaza botul, trusted-bot-list il arata, iar trusted-bot-remove il scoate", async () => {
  const setup = trustedBotsHarness();
  assert.match(await setup.send("trusted-bot-list"), /Niciun bot/);
  assert.match(await setup.send("trusted-bot-add", { id: "bot-1", bot: true }), /nu il mai baneaza automat/);
  assert.deepEqual([...setup.trusted], ["bot-1"]);
  assert.match(await setup.send("trusted-bot-add", { id: "bot-1", bot: true }), /era deja/);
  assert.match(await setup.send("trusted-bot-list"), /1\/25.*<@bot-1>/);
  assert.match(await setup.send("trusted-bot-remove", { id: "bot-1", bot: true }), /il urmareste din nou/);
  assert.equal(setup.trusted.size, 0);
  assert.match(await setup.send("trusted-bot-remove", { id: "bot-1", bot: true }), /nu este pe lista/);
});

test("trusted-bot-add refuza membrii obisnuiti, botul propriu si al 26-lea bot", async () => {
  const setup = trustedBotsHarness(Array.from({ length: 25 }, (_, index) => `bot-${index}`));
  assert.match(await setup.send("trusted-bot-add", { id: "u1", bot: false }), /nu accepta membri obisnuiti/);
  assert.match(await setup.send("trusted-bot-add", { id: "self", bot: true }), /nu are nevoie/);
  assert.match(await setup.send("trusted-bot-add", { id: "bot-nou", bot: true }), /deja 25 boti/);
  assert.equal(setup.trusted.size, 25);
});

test("trusted-bot-add scoate botul din incidentul activ si spune ca sanctiunile raman", async () => {
  const setup = trustedBotsHarness();
  const incidents = createRaidIncidentRepository(setup.model);
  const incident = await incidents.open({ guildId: "g1", triggerReason: "spam", stage: "containment" });
  await incidents.addParticipant(requiredText(incident?._id), "bot-1", true);
  assert.match(await setup.send("trusted-bot-add", { id: "bot-1", bot: true }), /scos si din incidentul.*NU au fost anulate/);
  assert.deepEqual((await incidents.active("g1"))?.participants, []);
});
