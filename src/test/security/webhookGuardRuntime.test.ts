import { silentFailures } from "../silentFailures.js";
import { authorId, authoredBy } from "./authoredBy.js";
import test from "node:test";
import { recordOf } from "../../shared/unknownValues.js";
import assert from "node:assert/strict";
import { valueAt } from "../recordedValuePath.js";

import { createWebhookGuardRuntime } from "../../features/webhook-guard/webhookGuardRuntime.js";
import { diffWebhooks } from "../../features/webhook-guard/webhookGuardTypes.js";
import { createPermissionRequestRepository } from "../../features/moderation-guard/permissionRequestRepository.js";
import { permissionRequestStore } from "./permissionRequestStore.js";
import { moduleContext } from "../moduleContextStub.js";
import { adaptWebhookGuardChannel } from "../../app/runtime/webhookGuardChannelAdapter.js";
import type { WebhookGuardChannel, WebhookGuardDeps } from "../../features/webhook-guard/webhookGuardRuntime.js";
import type { WebhookSnapshotEntry } from "../../features/webhook-guard/webhookGuardTypes.js";
import type { WebhookSnapshotModelLike } from "../../features/webhook-guard/webhookSnapshotRepository.js";
import { itemAt } from "../itemAt.js";

const NOW = Date.parse("2026-08-02T11:00:00.000Z");

function hook(webhookId: string, name: string, avatar: string | null = null): WebhookSnapshotEntry {
  return { webhookId, channelId: "chan-1", name, avatar, creatorId: "mod-1" };
}

function snapshotModel(seeded: readonly WebhookSnapshotEntry[] | null): WebhookSnapshotModelLike & {
  stored: WebhookSnapshotEntry[] | null;
  ownerInterventionAt: Date | null;
} {
  const state: { stored: WebhookSnapshotEntry[] | null; ownerInterventionAt: Date | null } = {
    stored: seeded ? [...seeded] : null,
    ownerInterventionAt: null
  };
  return {
    get stored() { return state.stored; },
    set stored(value: WebhookSnapshotEntry[] | null) { state.stored = value; },
    get ownerInterventionAt() { return state.ownerInterventionAt; },
    set ownerInterventionAt(value: Date | null) { state.ownerInterventionAt = value; },
    findOne() {
      return {
        lean: async () => (state.stored
          ? { _id: "g1:chan-1", entries: state.stored, capturedAt: new Date(NOW - 1000), ownerInterventionAt: state.ownerInterventionAt }
          : null)
      };
    },
    find: () => ({ lean: async () => state.stored ? [{ _id: "g1:chan-1", channelId: "chan-1", entries: state.stored, capturedAt: new Date(NOW - 1000) }] : [] }),
    async updateOne(filter: Record<string, unknown>, update: Record<string, unknown>) {
      if (state.stored === null && !("upsert" in filter)) {
        const upsertable = valueAt(update.$set, "entries") !== undefined;
        if (!upsertable) return { matchedCount: 0, modifiedCount: 0 };
      }
      if ("ownerInterventionAt" in filter && state.ownerInterventionAt !== filter.ownerInterventionAt) {
        return { matchedCount: 0, modifiedCount: 0 };
      }
      const set = (update.$set ?? {}) as { entries?: WebhookSnapshotEntry[]; ownerInterventionAt?: Date };
      if (set.entries !== undefined) state.stored = [...set.entries];
      if (set.ownerInterventionAt !== undefined) state.ownerInterventionAt = set.ownerInterventionAt;
      const unset = recordOf(update.$unset);
      if ("ownerInterventionAt" in unset) state.ownerInterventionAt = null;
      return { matchedCount: 1, modifiedCount: 1 };
    },
    async deleteMany() { state.stored = null; state.ownerInterventionAt = null; return { deletedCount: 1 }; }
  };
}

interface Harness {
  runtime: ReturnType<typeof createWebhookGuardRuntime>;
  channel: WebhookGuardChannel;
  deleted: string[];
  edited: Array<{ webhookId: string; name: string }>;
  recreated: string[];
  removedRoles: string[];
  published: string[];
  audits: Array<{ action: string; details: string }>;
  addWebhook: (entry: WebhookSnapshotEntry) => void;
  model: ReturnType<typeof snapshotModel>;
}

function harness(options: {
  before: readonly WebhookSnapshotEntry[] | null;
  after: readonly WebhookSnapshotEntry[];
  actorId?: string | null | undefined;
  ownerId?: string | null;
  guardEnabled?: boolean | undefined;
  raidConfirmed?: boolean;
  approvals?: ReturnType<typeof permissionRequestStore> | undefined;
  reportRaidActor?: (guildId: string, actorId: string, surface: string) => Promise<unknown>;
  reportRaidWebhook?: (guildId: string, webhookId: string) => Promise<unknown>;
}): Harness {
  const deleted: string[] = [];
  const edited: Array<{ webhookId: string; name: string }> = [];
  const recreated: string[] = [];
  const removedRoles: string[] = [];
  const published: string[] = [];
  const audits: Array<{ action: string; details: string }> = [];
  const model = snapshotModel(options.before);
  const approvals = options.approvals ?? permissionRequestStore();
  const requests = createPermissionRequestRepository(approvals, silentFailures);

  let live = [...options.after];

  const deps: WebhookGuardDeps = {
    rememberPermitted: async () => undefined,
    rememberRecreated: async () => undefined,
    logger: () => undefined,
    retrySanctionLater: async () => undefined,
    WebhookSnapshotModel: model,
    gate: {
      readSituation: async () => ({
        guardEnabled: options.guardEnabled ?? true,
        raidConfirmed: options.raidConfirmed ?? false
      }),
      consumeApproval: async (guildId, actorId, channelId, action, webhookId) => {
        const onWebhook = action === "create"
          ? null
          : await requests.consume(guildId, "webhook", actorId, { target: webhookId, action }, new Date(NOW));
        return onWebhook ?? requests.consume(guildId, "webhook", actorId, { target: channelId, action }, new Date(NOW));
      }
    },
    publish: async (_guildId, message) => { published.push(message); },
    recordAudit: async (_guildId, entry) => { audits.push({ action: entry.action, details: entry.details }); },
    reportRaidActor: options.reportRaidActor ?? (async () => undefined),
    reportRaidWebhook: options.reportRaidWebhook ?? (async () => undefined),
    now: () => NOW
  };

  const channel = moduleContext<WebhookGuardChannel>({
    guildId: "g1",
    channelId: "chan-1",
    channelName: "anunturi",
    ownerId: options.ownerId ?? "owner-1",
    selfBotId: "bot-1",
    botHighestRolePosition: 10,
    everyoneRoleId: "everyone",
    listWebhooks: async () => [...live],
    findAuditActor: async () => authoredBy(options.actorId === undefined ? "mod-1" : options.actorId),
    deleteWebhook: async (webhookId: string) => {
      deleted.push(webhookId);
      live = live.filter(entry => entry.webhookId !== webhookId);
    },
    editWebhook: async (webhookId: string, patch: { name: string }) => {
      edited.push({ webhookId, name: patch.name });
      live = live.map(entry => (entry.webhookId === webhookId ? { ...entry, name: patch.name } : entry));
    },
    recreateWebhook: async (entry: WebhookSnapshotEntry) => {
      recreated.push(entry.webhookId);
      live = [...live, { ...entry, webhookId: `${entry.webhookId}-nou`, creatorId: "bot-1" }];
      return `${entry.webhookId}-nou`;
    },
    resolveActor: async () => ({
      roles: [{ id: "role-mod", name: "Moderator", position: 5, managed: false, elevated: true }],
      removeRoles: async (ids: readonly string[]) => { removedRoles.push(...ids); }
    })
  });

  return { runtime: createWebhookGuardRuntime(deps), channel, deleted, edited, recreated, removedRoles, published, audits, model, addWebhook: entry => { live = [...live, entry]; } };
}

async function webhookApproval(action: string) {
  const model = permissionRequestStore();
  const repository = createPermissionRequestRepository(model, silentFailures);
  await repository.create({
    requestId: `req-${action}`, guildId: "g1", type: "webhook", requesterId: "mod-1",
    target: "chan-1", action, reason: "integrare"
  }, new Date(NOW - 60_000));
  await repository.resolve("g1", `req-${action}`, "approved", "owner-1", { target: "chan-1", action }, new Date(NOW - 60_000));
  return model;
}

test("diferenta de webhook-uri distinge creare, editare si stergere", () => {
  const changes = diffWebhooks(
    [hook("w1", "vechi"), hook("w2", "sters")],
    [hook("w1", "redenumit"), hook("w3", "nou")]
  );

  assert.deepEqual(changes.map(change => [change.kind, change.webhookId]), [
    ["update", "w1"],
    ["delete", "w2"],
    ["create", "w3"]
  ]);
});

test("prima observatie a unui canal doar captureaza baseline-ul, fara interventie", async () => {
  const setup = harness({ before: null, after: [hook("w1", "existent")] });

  const outcome = await setup.runtime.handleWebhookUpdate(setup.channel);

  assert.equal(outcome.kind, "baseline-captured");
  assert.deepEqual(setup.deleted, []);
  assert.match(setup.published[0] ?? "", /anunturi nu avea o stare de referinta/, "acceptarea fara verificare nu trece in tacere");
  assert.deepEqual(setup.model.stored?.map(entry => entry.webhookId), ["w1"]);
});

test("cu moderation-guard oprit, webhook-urile sunt doar urmarite, nu corectate", async () => {
  const setup = harness({ before: [hook("w1", "vechi")], after: [hook("w1", "vechi"), hook("w2", "nou")], guardEnabled: false });

  const outcome = await setup.runtime.handleWebhookUpdate(setup.channel);

  assert.equal(outcome.kind, "guard-disabled");
  assert.deepEqual(setup.deleted, [], "fara poarta activa nu se modifica nimic pe server");
  assert.deepEqual(setup.model.stored?.map(entry => entry.webhookId), ["w1", "w2"], "baseline-ul urmeaza realitatea");
});

test("un webhook creat fara aprobare este sters si autorul sanctionat", async () => {
  const setup = harness({ before: [hook("w1", "vechi")], after: [hook("w1", "vechi"), hook("w2", "malitios")] });

  const outcome = await setup.runtime.handleWebhookUpdate(setup.channel);

  assert.equal(outcome.kind, "reverted");
  assert.deepEqual(setup.deleted, ["w2"]);
  assert.deepEqual(setup.removedRoles, ["role-mod"], "autorul pierde rolurile cu permisiuni ridicate");
  assert.equal(setup.audits[0]?.action, "webhook-change-reverted");
  assert.match(setup.published[0] ?? "", /<@mod-1>/);
  assert.deepEqual(setup.model.stored?.map(entry => entry.webhookId), ["w1"], "snapshotul revine la starea aprobata");
});

test("un webhook editat fara aprobare este restaurat din snapshot", async () => {
  const setup = harness({ before: [hook("w1", "Anunturi")], after: [hook("w1", "Payouts oficiale")] });

  const outcome = await setup.runtime.handleWebhookUpdate(setup.channel);

  assert.equal(outcome.kind, "reverted");
  assert.deepEqual(setup.edited, [{ webhookId: "w1", name: "Anunturi" }]);
});

test("un webhook sters fara aprobare este recreat, cu avertisment despre URL-ul nou", async () => {
  const setup = harness({ before: [hook("w1", "Anunturi")], after: [] });

  const outcome = await setup.runtime.handleWebhookUpdate(setup.channel);

  assert.equal(outcome.kind, "reverted");
  assert.deepEqual(setup.recreated, ["w1"]);
  assert.match(setup.published[0] ?? "", /URL nou/);
});

test("ownerul serverului poate modifica webhook-uri fara aprobare", async () => {
  const setup = harness({ before: [hook("w1", "vechi")], after: [hook("w1", "vechi"), hook("w2", "nou")], actorId: "owner-1" });

  const outcome = await setup.runtime.handleWebhookUpdate(setup.channel);

  assert.equal(outcome.kind, "allowed-owner");
  assert.deepEqual(setup.deleted, []);
});

test("o aprobare de tip webhook pentru actiunea exacta lasa modificarea sa treaca si se consuma", async () => {
  const approvals = await webhookApproval("create");
  const setup = harness({ before: [hook("w1", "vechi")], after: [hook("w1", "vechi"), hook("w2", "integrare")], approvals });

  const outcome = await setup.runtime.handleWebhookUpdate(setup.channel);

  assert.equal(outcome.kind, "allowed-approval");
  assert.deepEqual(setup.deleted, []);
  assert.equal(itemAt(approvals.records, 0).status, "used", "aprobarea este de unica folosinta");
});

test("o aprobare pentru o singura actiune nu acopera si celelalte modificari din acelasi eveniment", async () => {
  const approvals = await webhookApproval("create");
  const setup = harness({
    before: [hook("w1", "Anunturi"), hook("w2", "Statistici")],
    after: [hook("w1", "Anunturi"), hook("w2", "Payouts"), hook("w3", "integrare")],
    approvals
  });

  const outcome = await setup.runtime.handleWebhookUpdate(setup.channel);

  assert.equal(outcome.kind, "reverted");
  assert.deepEqual(setup.deleted, [], "crearea aprobata ramane");
  assert.deepEqual(setup.edited, [{ webhookId: "w2", name: "Statistici" }], "editarea neaprobata este revenita");
});

test("in timpul unui raid confirmat, webhook-ul E sters si autorul intra in incident (audit, F-30)", async () => {
  const escalated: string[] = [];
  const setup = harness({
    before: [hook("w1", "vechi")],
    after: [hook("w1", "vechi"), hook("w2", "nou")],
    raidConfirmed: true,
    reportRaidActor: async (_guildId: string, actorId: string) => { escalated.push(actorId); return true; }
  });

  const outcome = await setup.runtime.handleWebhookUpdate(setup.channel);

  assert.equal(outcome.kind, "reverted");
  assert.deepEqual(setup.deleted, ["w2"], "anti-raid nu asculta webhookUpdate, deci nimeni nu ar fi corectat");
  assert.deepEqual(escalated, ["mod-1"]);
  assert.equal(setup.audits[0]?.action, "webhook-change-reverted-in-raid");
});

async function webhookCreatedInRaid(options: { actorId?: string | null | undefined; guardEnabled?: boolean | undefined; approved?: boolean }) {
  const [actors, webhooks]: [string[], string[]] = [[], []];
  const setup = harness({
    before: [hook("w1", "vechi")],
    after: [hook("w1", "vechi"), hook("w2", "nou")],
    raidConfirmed: true,
    actorId: options.actorId,
    guardEnabled: options.guardEnabled,
    approvals: options.approved ? await webhookApproval("create") : undefined,
    reportRaidActor: async (_guildId, actorId) => { actors.push(actorId); },
    reportRaidWebhook: async (_guildId, webhookId) => { webhooks.push(webhookId); }
  });
  await setup.runtime.handleWebhookUpdate(setup.channel);
  return { deleted: setup.deleted, actors, webhooks };
}

test("un webhook aprobat sau creat de owner in timpul raidului ramane si nu acuza pe nimeni", async () => {
  const untouched = { deleted: [], actors: [], webhooks: [] };
  assert.deepEqual(await webhookCreatedInRaid({ approved: true }), untouched);
  assert.deepEqual(await webhookCreatedInRaid({ actorId: "owner-1" }), untouched);
  assert.deepEqual(await webhookCreatedInRaid({ actorId: "owner-1", guardEnabled: false }), untouched);
});

test("un webhook creat in raid de altcineva sau de un necunoscut este notat pentru eliminare", async () => {
  assert.deepEqual(await webhookCreatedInRaid({}), { deleted: ["w2"], actors: ["mod-1"], webhooks: ["w2"] });
  assert.deepEqual(await webhookCreatedInRaid({ actorId: null }), { deleted: [], actors: [], webhooks: ["w2"] });
  assert.deepEqual(await webhookCreatedInRaid({ guardEnabled: false }), { deleted: [], actors: [], webhooks: ["w2"] });
});

test("cand autorul nu poate fi identificat din Audit Log, nu se sanctioneaza nimeni", async () => {
  const setup = harness({ before: [hook("w1", "vechi")], after: [hook("w1", "vechi"), hook("w2", "nou")], actorId: null });

  const outcome = await setup.runtime.handleWebhookUpdate(setup.channel);

  assert.equal(outcome.kind, "actor-unknown");
  assert.deepEqual(setup.removedRoles, []);
  assert.deepEqual(setup.deleted, []);
});

test("o corectie esuata este raportata explicit, fara sa opreasca restul", async () => {
  const setup = harness({ before: [hook("w1", "Anunturi"), hook("w2", "Statistici")], after: [] });
  const channel = moduleContext<WebhookGuardChannel>({
    ...setup.channel,
    recreateWebhook: async (entry: WebhookSnapshotEntry) => (entry.webhookId === "w1" ? null : "w2-nou")
  });

  const outcome = await setup.runtime.handleWebhookUpdate(channel);

  assert.equal(outcome.kind, "reverted");
  assert.equal(outcome.kind === "reverted" ? outcome.failed : -1, 1);
  assert.match(setup.published[0] ?? "", /1 din 2 modificari NU au putut fi corectate/);
});

async function approvalsFor(entries: readonly { id: string; target: string; action: string }[]) {
  const model = permissionRequestStore();
  const repository = createPermissionRequestRepository(model, silentFailures);
  for (const entry of entries) {
    await repository.create({
      requestId: entry.id, guildId: "g1", type: "webhook", requesterId: "mod-1",
      target: entry.target, action: entry.action, reason: "integrare"
    }, new Date(NOW - 60_000));
    await repository.resolve("g1", entry.id, "approved", "owner-1", { target: entry.target, action: entry.action }, new Date(NOW - 60_000));
  }
  return model;
}

test("o singura aprobare de creare nu acopera doua webhook-uri create (F-47)", async () => {
  const approvals = await approvalsFor([{ id: "req-1", target: "chan-1", action: "create" }]);
  const setup = harness({
    before: [hook("w1", "existent")],
    after: [hook("w1", "existent"), hook("w2", "nou-a"), hook("w3", "nou-b")],
    approvals
  });

  const outcome = await setup.runtime.handleWebhookUpdate(setup.channel);

  assert.equal(outcome.kind, "reverted", "aprobarea consumata acopera o singura operatiune, nu tot lotul de acelasi tip");
  assert.equal(setup.deleted.length, 1, "exact un webhook ramane acoperit de aprobare; celalalt se sterge");
  assert.equal(approvals.records.filter(record => record.status === "used").length, 1);
});

test("doua aprobari de creare acopera exact doua webhook-uri create (F-47)", async () => {
  const approvals = await approvalsFor([
    { id: "req-1", target: "chan-1", action: "create" },
    { id: "req-2", target: "chan-1", action: "create" }
  ]);
  const setup = harness({
    before: [hook("w1", "existent")],
    after: [hook("w1", "existent"), hook("w2", "nou-a"), hook("w3", "nou-b")],
    approvals
  });

  const outcome = await setup.runtime.handleWebhookUpdate(setup.channel);

  assert.equal(outcome.kind, "allowed-approval");
  assert.deepEqual(setup.deleted, [], "cate o aprobare pentru fiecare operatiune inseamna lot acoperit complet");
  assert.equal(approvals.records.filter(record => record.status === "used").length, 2);
});

test("o aprobare de stergere legata de un webhook anume nu acopera stergerea altuia (F-47)", async () => {
  const approvals = await approvalsFor([{ id: "req-1", target: "w1", action: "delete" }]);
  const setup = harness({
    before: [hook("w1", "permis"), hook("w2", "protejat")],
    after: [],
    approvals
  });

  const outcome = await setup.runtime.handleWebhookUpdate(setup.channel);

  assert.equal(outcome.kind, "reverted");
  assert.deepEqual(setup.recreated, ["w2"], "aprobarea pe w1 nu are voie sa acopere stergerea lui w2");
});

test("aprobarea legata de un webhook acopera si modificarea aceluiasi webhook (F-47)", async () => {
  const approvals = await approvalsFor([{ id: "req-1", target: "w1", action: "update" }]);
  const setup = harness({
    before: [hook("w1", "vechi")],
    after: [hook("w1", "redenumit")],
    approvals
  });

  const outcome = await setup.runtime.handleWebhookUpdate(setup.channel);

  assert.equal(outcome.kind, "allowed-approval");
  assert.deepEqual(setup.edited, []);
});

test("un lot mixt consuma aprobari separate per operatiune, restul se corecteaza (F-47)", async () => {
  const approvals = await approvalsFor([{ id: "req-1", target: "w1", action: "update" }]);
  const setup = harness({
    before: [hook("w1", "vechi"), hook("w2", "protejat")],
    after: [hook("w1", "redenumit"), hook("w3", "nou")],
    approvals
  });

  const outcome = await setup.runtime.handleWebhookUpdate(setup.channel);

  assert.equal(outcome.kind, "reverted");
  assert.deepEqual(setup.edited, [], "update-ul aprobat ramane");
  assert.deepEqual(setup.recreated, ["w2"], "stergerea neaprobata se corecteaza");
  assert.deepEqual(setup.deleted, ["w3"], "crearea neaprobata se corecteaza");
});

test("cu autorul necunoscut, snapshotul anterior se pastreaza ca baseline (F-48)", async () => {
  const setup = harness({ before: [hook("w1", "vechi")], after: [hook("w1", "vechi"), hook("w2", "malitios")], actorId: null });

  await setup.runtime.handleWebhookUpdate(setup.channel);

  assert.deepEqual(
    setup.model.stored?.map(entry => entry.webhookId),
    ["w1"],
    "o modificare malitioasa nu are voie sa devina baseline legitim doar fiindca Audit Log a intarziat"
  );
});

test("modificarea ramane detectabila la urmatorul eveniment, fiindca baseline-ul nu a avansat (F-48)", async () => {
  const setup = harness({ before: [hook("w1", "vechi")], after: [hook("w1", "vechi"), hook("w2", "malitios")], actorId: null });

  await setup.runtime.handleWebhookUpdate(setup.channel);
  const second = harness({
    before: setup.model.stored,
    after: [hook("w1", "vechi"), hook("w2", "malitios")],
    approvals: permissionRequestStore()
  });
  const outcome = await second.runtime.handleWebhookUpdate(second.channel);

  assert.equal(outcome.kind, "reverted", "cand Audit Log ajunge din urma, webhook-ul neautorizat e tot acolo si se corecteaza");
  assert.deepEqual(second.deleted, ["w2"]);
});

test("incidentul de autor necunoscut e raportat o singura data, nu la fiecare eveniment (F-48)", async () => {
  const setup = harness({ before: [hook("w1", "vechi")], after: [hook("w1", "vechi"), hook("w2", "malitios")], actorId: null });

  await setup.runtime.handleWebhookUpdate(setup.channel);
  const firstReports = setup.published.length;
  await setup.runtime.handleWebhookUpdate(setup.channel);

  assert.equal(firstReports, 1, "ownerul trebuie anuntat ca baseline-ul e inghetat");
  assert.match(itemAt(setup.published, 0), /NU a fost actualizat/);
  assert.equal(setup.published.length, 1, "un webhookUpdate repetat nu are voie sa spameze canalul cu acelasi incident");
});

test("cautarea autorului reincearca inainte sa declare Audit Log gol (F-48)", async () => {
  let calls = 0;
  const channel = adaptWebhookGuardChannel(moduleContext<object>({
    id: "chan-1",
    name: "anunturi",
    guild: {
      id: "g1",
      ownerId: "owner-1",
      roles: { everyone: { id: "everyone" } },
      fetchAuditLogs: async () => {
        calls += 1;
        if (calls <= 3) return { entries: new Map<string, never>() };
        return { entries: new Map([["e", { executor: { id: "intarziat" }, target: { id: "w1" }, createdTimestamp: NOW }]]) };
      }
    },
    fetchWebhooks: async () => []
  }), () => NOW, async () => undefined);

  assert.equal(await authorId(channel?.findAuditActor({ kind: "update", webhookId: "w1" })), "intarziat", "evenimentul de gateway poate sosi inaintea intrarii din Audit Log");
});

test("dupa toate reincercarile, autorul ramane necunoscut si nu se inventeaza unul (F-48)", async () => {
  const channel = adaptWebhookGuardChannel(moduleContext<object>({
    id: "chan-1",
    name: "anunturi",
    guild: {
      id: "g1",
      ownerId: "owner-1",
      roles: { everyone: { id: "everyone" } },
      fetchAuditLogs: async () => ({ entries: new Map([["e", { executor: null, target: { id: "w1" }, createdTimestamp: NOW }]]) })
    },
    fetchWebhooks: async () => []
  }), () => NOW, async () => undefined);

  assert.equal(await authorId(channel?.findAuditActor({ kind: "update", webhookId: "w1" })), null, "o intrare fara executor nu e un autor");
});

test("cand aprobarea nu poate fi citita, webhook-ul este corectat fara sanctiune", async () => {
  const setup = harness({ before: [], after: [hook("w1", "nou")], approvals: { ...permissionRequestStore(), find: () => { throw new Error("Mongo indisponibil"); } } });

  const outcome = await setup.runtime.handleWebhookUpdate(setup.channel);

  assert.equal(outcome.kind, "reverted");
  assert.deepEqual(setup.deleted, ["w1"]);
  assert.deepEqual(setup.removedRoles, []);
  assert.match(setup.published[0] ?? "", /nu a putut fi verificata/);
});

test("doua evenimente apropiate pe acelasi canal nu recreeaza webhook-ul de doua ori", async () => {
  const setup = harness({ before: [hook("w1", "anunturi"), hook("w2", "stiri")], after: [] });

  const outcomes = await Promise.all([setup.runtime.handleWebhookUpdate(setup.channel), setup.runtime.handleWebhookUpdate(setup.channel)]);

  assert.deepEqual(outcomes.map(outcome => outcome.kind), ["reverted", "no-change"]);
  assert.deepEqual([...setup.recreated].sort(), ["w1", "w2"]);
  assert.equal(setup.published.length, 1);
});

test("un webhook aparut cat timp botul corecta altul este verificat, nu acceptat in tacere", async () => {
  const setup = harness({ before: [hook("w1", "anunturi")], after: [hook("w1", "anunturi"), hook("w2", "spam")] });
  const deleteWebhook = setup.channel.deleteWebhook;
  setup.channel.deleteWebhook = async (webhookId, reason) => {
    await deleteWebhook(webhookId, reason);
    if (webhookId === "w2") setup.addWebhook(hook("w3", "spam nou"));
  };

  await setup.runtime.handleWebhookUpdate(setup.channel);
  assert.deepEqual(setup.model.stored?.map(entry => entry.webhookId), ["w1"]);

  await setup.runtime.handleWebhookUpdate(setup.channel);
  assert.deepEqual(setup.deleted, ["w2", "w3"]);
});

test("o modificare aprobata ramane in snapshot chiar daca o alta corectie din acelasi eveniment esueaza", async () => {
  const approvals = await webhookApproval("create");
  const setup = harness({
    before: [hook("w2", "Statistici")],
    after: [hook("w2", "Payouts"), hook("w3", "integrare")],
    approvals
  });
  setup.channel.editWebhook = async () => { throw new Error("Discord 500"); };

  await setup.runtime.handleWebhookUpdate(setup.channel);
  assert.deepEqual(setup.model.stored?.map(entry => [entry.webhookId, entry.name]), [["w2", "Statistici"], ["w3", "integrare"]]);

  await setup.runtime.handleWebhookUpdate(setup.channel);
  assert.deepEqual(setup.deleted, [], "aprobarea a fost deja consumata, deci webhook-ul aprobat nu mai are voie sa para neaprobat");
});

test("primul webhook dintr-un canal creat dupa pornirea protectiei cere aprobare", async () => {
  const setup = harness({ before: null, after: [hook("w1", "malitios")] });

  const [, outcome] = await Promise.all([
    setup.runtime.handleChannelCreate("g1", "chan-1"),
    setup.runtime.handleWebhookUpdate(setup.channel)
  ]);

  assert.equal(outcome.kind, "reverted");
  assert.deepEqual(setup.deleted, ["w1"]);
  assert.deepEqual(setup.removedRoles, ["role-mod"]);
});

test("cu protectia oprita, un canal nou nu primeste stare de referinta", async () => {
  const setup = harness({ before: null, after: [], guardEnabled: false });
  await setup.runtime.handleChannelCreate("g1", "chan-1");
  assert.equal(setup.model.stored, null);
});

test("un webhook modificat fara autor este anuntat si cand baza de date nu poate salva marcajul", async () => {
  const setup = harness({ before: [hook("w1", "vechi")], after: [hook("w1", "vechi"), hook("w2", "nou")], actorId: null });
  setup.model.updateOne = async () => { throw new Error("Mongo picat"); };

  const outcome = await setup.runtime.handleWebhookUpdate(setup.channel);

  assert.equal(outcome.kind, "actor-unknown");
  assert.equal(setup.published.length, 1);
  assert.match(itemAt(setup.published, 0), /fara autor identificabil/);
});

test("webhook-uri care nu pot fi citite nu trec drept canal neschimbat", async () => {
  const setup = harness({ before: [hook("w1", "vechi")], after: [] });
  const channel = moduleContext<WebhookGuardChannel>({
    ...setup.channel,
    listWebhooks: async () => { throw new Error("Missing Permissions"); }
  });

  assert.deepEqual(await setup.runtime.handleWebhookUpdate(channel), { kind: "guard-unavailable" });
});

test("fiecare webhook modificat este pus pe seama celui care l-a modificat", async () => {
  const setup = harness({ before: [hook("w1", "vechi"), hook("w2", "vechi")], after: [hook("w1", "de la owner"), hook("w2", "malitios")] });
  setup.channel.findAuditActor = async ({ webhookId }) => authoredBy(webhookId === "w1" ? "owner-1" : "mod-1");

  const outcome = await setup.runtime.handleWebhookUpdate(setup.channel);

  assert.equal(outcome.kind, "reverted");
  assert.deepEqual(setup.edited, [{ webhookId: "w2", name: "vechi" }], "schimbarea ownerului ramane");
  assert.deepEqual(setup.model.stored?.map(entry => entry.name), ["de la owner", "vechi"]);
});

test("un webhook fara autor cunoscut nu este pus pe seama celui care modifica altul", async () => {
  const setup = harness({ before: [hook("w1", "vechi")], after: [hook("w1", "vechi"), hook("w2", "necunoscut"), hook("w3", "malitios")] });
  setup.channel.findAuditActor = async ({ webhookId }) => authoredBy(webhookId === "w3" ? "mod-1" : null);

  const outcome = await setup.runtime.handleWebhookUpdate(setup.channel);

  assert.equal(outcome.kind, "reverted");
  assert.deepEqual(setup.deleted, ["w3"]);
  assert.deepEqual(setup.model.stored?.map(entry => entry.webhookId), ["w1"], "webhook-ul necunoscut nu devine stare de referinta");
  assert.ok(setup.model.ownerInterventionAt, "semnalarea catre owner ramane deschisa");
});
