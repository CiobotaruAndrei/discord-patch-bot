import test from "node:test";
import { createOperationJournalTestModel } from "../operationJournalTestModel.js";
import assert from "node:assert/strict";

import { createGuildLanguages } from "../../shared/language/guildLanguage.js";
import attachModerationAppealHandler from "../../features/moderation/commands/moderationAppealHandler.js";
import { contestableServerChoices } from "../../features/moderation/contestableSanctions.js";
import { createModerationCaseRepository } from "../../features/moderation/moderationCaseRepository.js";
import { moderationCaseStore } from "../moderationCaseStore.js";
import { valueAt } from "../recordedValuePath.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";
import { describeValue } from "../../shared/plainValues.js";

const APPLIED = new Date("2026-12-28T10:00:00Z");
const EXPIRES = new Date(Date.now() + 3_600_000);

function caseRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    _id: "c1", guildId: "g1", guildName: "Serverul meu", userId: "u1", sanction: "ban", reason: "spam", appliedAt: APPLIED, expiresAt: null, liftAt: null,
    banReason: null, warningId: null, appealStatus: "none", appealText: "", appealedAt: null, appealDecidedBy: null, ...overrides
  };
}

interface HarnessOptions {
  settings?: { adminAlertChannelId?: string };
  state?: Record<string, unknown>;
  absent?: boolean;
  removeBan?: (userId: string, reason?: string) => Promise<unknown>;
  admin?: boolean;
  accessRoles?: Record<string, string>;
  memberRoles?: string[];
  currentBanReason?: string;
  text?: string;
  channelFails?: boolean;
}

function harness(record: Record<string, unknown>, options: HarnessOptions = {}, others: Record<string, unknown>[] = []) {
  const store = moderationCaseStore([record, ...others]);
  const channel: unknown[] = [];
  const channelIds: string[] = [];
  const followUps: unknown[] = [];
  const privately: Array<{ userId: string; payload: unknown }> = [];
  const replies: string[] = [];
  const edits: unknown[] = [];
  const effects: string[] = [];
  const pulls: unknown[] = [];
  const handler = attachModerationAppealHandler.buildCommandHandler({
    GuildModel: {
      findOne: async (): Promise<Record<string, unknown> | null> => options.accessRoles
        ? { adminCommandAccessByCommand: Object.fromEntries(Object.entries(options.accessRoles).map(([scope, roleId]) => [scope, { mode: "role", roleId }])) }
        : null,
      findOneAndUpdate: async () => null,
      updateOne: async () => ({ modifiedCount: 1 })
    },
    GuildModerationModel: {
      findOne: async () => options.state ?? null,
      findOneAndUpdate: async (filter: Record<string, unknown>) => { pulls.push(filter); return {}; },
      updateOne: async () => ({ modifiedCount: 1 })
    },
    OperationJournalModel: createOperationJournalTestModel(),
    ModerationCaseModel: store,
    MessageFlags: { Ephemeral: 64 },
    guildLanguages: createGuildLanguages(async () => null),
    getGuildSettings: async guildId => options.settings ?? { adminAlertChannelId: `staff-${guildId}` },
    logger: () => undefined
  });
  const note = (payload: unknown): void => { replies.push(requiredText(valueAt(payload, "content"))); };
  const press = (customId: string, userId: string, inGuild = true) => {
    let modalId = "";
    return handler.handle({
      customId,
      user: { id: userId },
      memberPermissions: { has: () => options.admin !== false },
      member: { roles: options.memberRoles ?? [] },
      guild: inGuild ? {
        id: "g1",
        name: "Serverul meu",
        members: { fetch: async () => { if (options.absent) throw Object.assign(new Error("Unknown Member"), { code: 10007 }); return { id: "u1", timeout: async (duration: number | null) => { effects.push(`timeout:${describeValue(duration)}`); } }; } },
        bans: { fetch: async () => ({ reason: options.currentBanReason ?? null }), remove: options.removeBan ?? (async (userId: string, reason?: string) => { effects.push(`unban:${userId}:${describeValue(reason)}`); }) }
      } : null,
      client: {
        channels: { fetch: async channelId => ({ send: async (payload: unknown) => { channelIds.push(channelId); if (options.channelFails) throw new Error("canal lipsa"); channel.push(payload); } }) },
        users: { send: async (target, payload) => { privately.push({ userId: target, payload }); return {}; } }
      },
      reply: async payload => note(payload),
      followUp: async payload => note(payload),
      deferUpdate: async () => undefined,
      editReply: async payload => { edits.push(payload); },
      showModal: async modal => { modalId = requiredText(valueAt(modal, "data", "custom_id")); },
      awaitModalSubmit: async ({ filter }) => {
        const submit = {
          customId: modalId, user: { id: userId },
          fields: { getTextInputValue: () => options.text ?? "Nu eu am scris mesajul." },
          deferReply: async () => undefined,
          editReply: async (payload: unknown) => note(payload)
        };
        assert.equal(filter(submit), true);
        return submit;
      }
    }, []);
  };
  const run = (commandName: string, options_: Record<string, string>, userId: string, guildId: string | null = null) => handler.handle({
    commandName,
    options: { getString: name => options_[name] ?? null },
    user: { id: userId },
    guild: guildId ? { id: guildId, members: { fetch: async () => { throw new Error("membru lipsa"); } } } : null,
    client: {
      channels: { fetch: async channelId => ({ send: async (payload: unknown) => { channelIds.push(channelId); channel.push(payload); } }) },
      users: { send: async () => ({}) }
    },
    reply: async payload => note(payload),
    deferReply: async () => undefined,
    editReply: async payload => note(payload),
    followUp: async payload => { followUps.push(payload); }
  }, []);
  return { store, channel, channelIds, followUps, privately, replies, edits, effects, pulls, press, run };
}

test("membrul banat contesta din mesajul privat, o singura data, iar moderatorii primesc textul lui", async () => {
  const h = harness(caseRecord());
  await h.press("moderation-appeal:open:c1", "u1", false);
  assert.match(itemAt(h.replies, 0), /a fost trimisa moderatorilor/);
  assert.match(JSON.stringify(h.channel[0]), /Nu eu am scris mesajul/);
  assert.match(JSON.stringify(h.channel[0]), /moderation-appeal:accept:c1/);
  assert.equal(itemAt(h.store.records, 0).appealStatus, "pending");

  await h.press("moderation-appeal:open:c1", "u1", false);
  assert.match(itemAt(h.replies, 1), /Ai contestat deja/);
  assert.equal(h.channel.length, 1);
});

test("altcineva nu poate contesta in locul membrului", async () => {
  const h = harness(caseRecord());
  await h.press("moderation-appeal:open:c1", "altcineva", false);
  assert.match(itemAt(h.replies, 0), /Doar membrul sanctionat/);
  assert.equal(itemAt(h.store.records, 0).appealStatus, "none");
});

test("contestatia ramane in /contest-list si cand canalul moderatorilor nu merge", async () => {
  const h = harness(caseRecord(), { channelFails: true });
  await h.press("moderation-appeal:open:c1", "u1", false);
  assert.equal(itemAt(h.store.records, 0).appealStatus, "pending");
  assert.match(itemAt(h.replies, 0), /a fost salvata.*nu au putut fi anuntati/);
  await h.run("contest-list", {}, "m1", "g1");
  assert.match(JSON.stringify(h.followUps), /Nu eu am scris mesajul/);
});

test("contestatia acceptata ridica ban-ul si anunta membrul", async () => {
  const h = harness(caseRecord({ appealStatus: "pending", appealText: "text" }));
  await h.press("moderation-appeal:accept:c1", "m1");
  assert.deepEqual(h.effects, ["unban:u1:Contestatie acceptata | moderator m1"]);
  assert.equal(itemAt(h.store.records, 0).appealStatus, "accepted");
  assert.equal(itemAt(h.privately, 0).userId, "u1");
  assert.match(JSON.stringify(itemAt(h.privately, 0).payload), /a fost acceptata/);
  assert.match(JSON.stringify(h.edits[0]), /Acceptata.*Sanctiunea a fost ridicata/);

  await h.press("moderation-appeal:reject:c1", "m2");
  assert.match(itemAt(h.replies, 0), /deja decisa/);
  assert.equal(itemAt(h.store.records, 0).appealStatus, "accepted");
});

test("contestatia acceptata nu ridica un ban dat ulterior, manual sau prin bot", async () => {
  const pending = { appealStatus: "pending", appealText: "text" };
  const manual = harness(caseRecord({ ...pending, banReason: "spam | moderator m1" }), { currentBanReason: "banat manual din Discord" });
  await manual.press("moderation-appeal:accept:c1", "m1");
  assert.deepEqual(manual.effects, []);
  assert.match(JSON.stringify(manual.edits[0]), /nu mai era activa/);

  const newer = harness(caseRecord(pending), {}, [caseRecord({ _id: "c2", appliedAt: new Date("2026-12-29T10:00:00Z"), expiresAt: EXPIRES, liftAt: EXPIRES })]);
  await newer.press("moderation-appeal:accept:c1", "m1");
  assert.deepEqual(newer.effects, []);
  assert.equal(itemAt(newer.store.records, 1).liftAt, EXPIRES, "ban-ul temporar mai nou expira in continuare la termenul lui");

  const same = harness(caseRecord({ ...pending, banReason: "spam | moderator m1" }), { currentBanReason: "spam | moderator m1" });
  await same.press("moderation-appeal:accept:c1", "m1");
  assert.equal(same.effects.length, 1);
});

test("contestatia respinsa lasa sanctiunea si anunta membrul", async () => {
  const h = harness(caseRecord({ appealStatus: "pending", appealText: "text" }));
  await h.press("moderation-appeal:reject:c1", "m1");
  assert.deepEqual(h.effects, []);
  assert.equal(itemAt(h.store.records, 0).appealStatus, "rejected");
  assert.match(JSON.stringify(itemAt(h.privately, 0).payload), /a fost respinsa/);
});

test("doar cine poate folosi comanda de sanctionare decide, si nu propria contestatie", async () => {
  const member = harness(caseRecord({ appealStatus: "pending" }), { admin: false });
  await member.press("moderation-appeal:accept:c1", "m1");
  const self = harness(caseRecord({ appealStatus: "pending" }));
  await self.press("moderation-appeal:accept:c1", "u1");
  for (const h of [member, self]) {
    assert.equal(itemAt(h.store.records, 0).appealStatus, "pending");
    assert.deepEqual(h.effects, []);
  }
  assert.match(itemAt(member.replies, 0), /Doar un moderator/);
  assert.match(itemAt(self.replies, 0), /propria contestatie/);
});

test("daca Discord nu ridica sanctiunea, contestatia ramane deschisa", async () => {
  const h = harness(caseRecord({ appealStatus: "pending" }), { removeBan: async () => { throw new Error("Missing Permissions"); } });
  await assert.rejects(async () => await h.press("moderation-appeal:accept:c1", "m1"), /ramane deschisa/);
  assert.equal(itemAt(h.store.records, 0).appealStatus, "pending");
  assert.deepEqual(h.privately, []);
});

test("o acceptare intrerupta inainte de ridicarea sanctiunii poate fi reluata", async () => {
  const h = harness(caseRecord({ appealStatus: "accepted", appealDecidedBy: "m1" }));
  await h.press("moderation-appeal:accept:c1", "m1");
  assert.equal(h.effects.length, 1, "altfel contestatia apare acceptata, iar banul ramane pentru totdeauna");
  assert.equal(h.privately.length, 1);

  const finished = harness(caseRecord({ appealStatus: "accepted", appealDecidedBy: "m1" }), { removeBan: async () => { throw Object.assign(new Error("Unknown Ban"), { code: 10026 }); } });
  await finished.press("moderation-appeal:accept:c1", "m2");
  assert.match(itemAt(finished.replies, 0), /deja decisa/);
  assert.deepEqual(finished.privately, []);
});

test("acceptarea ridica doar sanctiunea contestata, nu una mai noua", async () => {
  const active = { userId: "u1", username: "Ana", moderatorId: "m1", appliedAt: APPLIED, expiresAt: EXPIRES };
  const same = harness(caseRecord({ sanction: "timeout", expiresAt: EXPIRES, appealStatus: "pending" }), { state: { moderationTimeouts: [active] } });
  await same.press("moderation-appeal:accept:c1", "m1");
  assert.deepEqual(same.effects, ["timeout:null"]);

  const newer = harness(caseRecord({ sanction: "timeout", expiresAt: new Date(EXPIRES.getTime() - 60_000), appealStatus: "pending" }), { state: { moderationTimeouts: [active] } });
  await newer.press("moderation-appeal:accept:c1", "m1");
  assert.deepEqual(newer.effects, []);
  assert.match(JSON.stringify(newer.edits[0]), /nu mai era activa/);
  assert.match(JSON.stringify(itemAt(newer.privately, 0).payload), /daca ai primit alta dupa ea, aceea ramane/, "membrul nu afla gresit ca sanctiunea noua a fost ridicata");
});

test("daca membrul a iesit de pe server, timeout-ul contestat se ridica la revenire si nimeni nu afla altceva", async () => {
  const active = { userId: "u1", username: "Ana", moderatorId: "m1", appliedAt: APPLIED, expiresAt: EXPIRES };
  const h = harness(caseRecord({ sanction: "timeout", expiresAt: EXPIRES, appealStatus: "pending" }), { absent: true, state: { moderationTimeouts: [active] } });
  await h.press("moderation-appeal:accept:c1", "m1");
  assert.match(JSON.stringify(h.edits[0]), /ii ridica timeout-ul cand revine/);
  assert.match(JSON.stringify(itemAt(h.privately, 0).payload), /se ridica automat cand revii/);
});

test("avertismentul contestat si acceptat este sters", async () => {
  const h = harness(caseRecord({ sanction: "warn", warningId: "w1", appealStatus: "pending" }));
  await h.press("moderation-appeal:accept:c1", "m1");
  assert.deepEqual(h.pulls, [{ _id: "g1", "moderationWarnings.warningId": "w1" }]);
});

test("/contest trimite contestatia doar adminilor serverului unde a fost data sanctiunea", async () => {
  const other = caseRecord({ _id: "c2", guildId: "g2", guildName: "Alt server" });
  const h = harness(caseRecord(), {}, [other]);
  await h.run("contest", { server: "alt server", motiv: "Am fost confundat cu altcineva." }, "u1");
  assert.deepEqual(h.channelIds, ["staff-g2"]);
  assert.match(itemAt(h.replies, 0), /moderatorilor serverului \*\*Alt server\*\*/);
  assert.deepEqual(h.store.records.map(record => record.appealStatus), ["none", "pending"]);

  await h.run("contest-list", { stare: "all" }, "m1", "g1");
  assert.match(itemAt(h.replies, 1), /Nu exista contestatii/, "adminii altui server nu o vad");
  await h.run("contest-list", {}, "m2", "g2");
  assert.match(itemAt(h.replies, 2), /in asteptare: \*\*1\*\*/);
  assert.match(JSON.stringify(h.followUps[0]), /<@u1>[\s\S]*Am fost confundat[\s\S]*moderation-appeal:accept:c2/);
});

test("/contest refuza un server unde membrul nu are sanctiuni si o a doua contestatie", async () => {
  const h = harness(caseRecord());
  await h.run("contest", { server: "Serverul meu", motiv: "Motivul meu" }, "altcineva");
  await h.run("contest", { server: "c1", motiv: "Motivul meu" }, "u1");
  await h.run("contest", { server: "c1", motiv: "Inca o data" }, "u1");
  assert.match(itemAt(h.replies, 0), /Nu am gasit nicio sanctiune a ta/);
  assert.match(itemAt(h.replies, 1), /a fost trimisa/);
  assert.match(itemAt(h.replies, 2), /Ai contestat deja/);
  assert.equal(h.channel.length, 1);
});

test("/contest-list arata cine a decis contestatiile vechi, dupa starea ceruta", async () => {
  const h = harness(
    caseRecord({ appealStatus: "accepted", appealText: "unu", appealedAt: APPLIED, appealDecidedBy: "m7" }), {},
    [caseRecord({ _id: "c2", userId: "u2", appealStatus: "rejected", appealText: "doi", appealedAt: APPLIED, appealDecidedBy: "m8" })]
  );
  await h.run("contest-list", { stare: "rejected" }, "m1", "g1");
  assert.match(itemAt(h.replies, 0), /<@u2>[\s\S]*doi[\s\S]*Respinsa\*\* de <@m8>/);
  assert.doesNotMatch(itemAt(h.replies, 0), /<@u1>/);
  await h.run("contest-list", { stare: "all" }, "m1", "g1");
  assert.match(itemAt(h.replies, 1), /<@m7>[\s\S]*<@m8>/);
});

test("autocomplete-ul pentru server arata doar sanctiunile inca necontestate ale membrului", async () => {
  const cases = createModerationCaseRepository(moderationCaseStore([
    caseRecord(), caseRecord({ _id: "c2", appealStatus: "pending" }), caseRecord({ _id: "c3", userId: "u2" })
  ]));
  assert.deepEqual(await contestableServerChoices(cases, "u1", "serv"), [{ name: "Serverul meu - ban 2026-12-28", value: "c1" }]);
  assert.deepEqual(await contestableServerChoices(cases, "u1", "alt"), []);
});

test("rolul primit pentru /warn add, /timeout add sau /mute add decide si contestatiile acelei sanctiuni", async () => {
  for (const sanction of ["warn", "timeout", "mute"]) {
    const record = () => caseRecord({ sanction, appealStatus: "pending" });
    const allowed = harness(record(), { admin: false, accessRoles: { [`${sanction}:add`]: "moderator" }, memberRoles: ["moderator"] });
    await allowed.press("moderation-appeal:reject:c1", "m1");
    assert.equal(itemAt(allowed.store.records, 0).appealStatus, "rejected", sanction);

    const other = harness(record(), { admin: false, accessRoles: { [`${sanction}:remove`]: "moderator" }, memberRoles: ["moderator"] });
    await other.press("moderation-appeal:reject:c1", "m1");
    assert.equal(itemAt(other.store.records, 0).appealStatus, "pending", sanction);
    assert.ok(itemAt(other.replies, 0).includes(`/${sanction} add`), "mesajul numeste comanda care exista");
  }
});
