import { requiredDate } from "../requiredValues.js";
import { createAdminAlerts } from "../../features/admin-alerts/adminAlerts.js";
import { createOperatorWebhook } from "../../infra/http/operatorWebhook.js";
import { createAdminAlertCooldowns } from "../../infra/mongo/adminAlertCooldowns.js";
import { valueAt } from "../recordedValuePath.js";
import { testRuntimeEnv } from "../runtimeEnvTestKit.js";
import { inLanguage, tr } from "../../shared/language/botLanguage.js";
import test from "node:test";
import assert from "node:assert/strict";
import { requiredNumber } from "../requiredValues.js";


type CooldownDoc = { _id: string; lastSentAt: Date };
type AdminAlertsTarget = Omit<Parameters<typeof createAdminAlerts>[0], "cooldowns" | "webhook">
  & Parameters<typeof createAdminAlertCooldowns>[0]
  & { env: { ADMIN_WEBHOOK_URL: string }; axios: Parameters<typeof createOperatorWebhook>[0]["http"] };

function adminAlertsOver(target: AdminAlertsTarget) {
  return createAdminAlerts({
    ...target,
    cooldowns: createAdminAlertCooldowns(target).adminAlertCooldowns,
    webhook: createOperatorWebhook({ url: target.env.ADMIN_WEBHOOK_URL, http: target.axios })
  });
}

function makeAdminAlertsContext(opts: {
  axiosPostFails?: boolean;
  databaseDown?: boolean;
  initialCooldown?: CooldownDoc | null;
  webhookUrl?: string;
  guilds?: Array<{ _id: string; adminAlertChannelId?: string | null; language?: string }>;
}) {
  const updates: Array<{ filter: Record<string, unknown>; update: Record<string, unknown> }> = [];
  const creates: CooldownDoc[] = [];
  const posts: Array<{ url: string; payload: unknown }> = [];
  const logs: Array<{ level: string; context: string; msg: string }> = [];

  let cooldownState: CooldownDoc | null = opts.initialCooldown || null;

  const AdminAlertCooldownModel = {
    async findOneAndUpdate(filter: Record<string, unknown>, update: Record<string, unknown>) {
      if (opts.databaseDown) throw new Error("Mongo indisponibil");

      if (cooldownState && cooldownState._id === filter._id) {
        const threshold = valueAt(filter, "lastSentAt", "$lte");
        if (!threshold || cooldownState.lastSentAt <= requiredDate(threshold)) {
          const prior = { ...cooldownState };
          cooldownState = { ...cooldownState, lastSentAt: requiredDate(valueAt(update, "$set", "lastSentAt")) };
          return prior;
        }
        return null;
      }
      return null;
    },
    async create(doc: CooldownDoc) {
      if (cooldownState && cooldownState._id === doc._id) {
        const err = Object.assign(new Error("E11000 duplicate key"), { code: 11000 });
        throw err;
      }
      cooldownState = { ...doc };
      creates.push({ ...doc });
      return doc;
    },
    async updateOne(filter: Record<string, unknown>, update: Record<string, unknown>) {
      updates.push({ filter, update });
      if (cooldownState && cooldownState._id === filter._id) {
        cooldownState = { ...cooldownState, lastSentAt: requiredDate(valueAt(update, "$set", "lastSentAt")) };
      }
      return { matchedCount: 1, modifiedCount: 1 };
    }
  };

  const axios = {
    async post(url: string, payload: unknown) {
      posts.push({ url, payload });
      if (opts.axiosPostFails) {
        throw new Error("simulated webhook 503");
      }
      return { status: 204 };
    }
  };

  const counted: string[] = [];
  const target: AdminAlertsTarget = {
    operatorActivity: { record: async event => { counted.push(`${event.kind}|${event.name}|${event.title}`); } },
    env: testRuntimeEnv({ ADMIN_WEBHOOK_URL: opts.webhookUrl ?? "https://discord.example/webhook", ADMIN_ALERT_COOLDOWN_MS: 60_000 }),
    AdminAlertCooldownModel,
    GuildModel: {
      find: () => ({ lean: async () => opts.guilds || [] }),
      updateOne: async () => ({ matchedCount: 1, modifiedCount: 1 })
    },
    axios,
    logger: (level: string, context: string, msg: string) => { logs.push({ level, context, msg }); }
  };
  const runtime = adminAlertsOver(target);
  return {
    adminAlert: runtime.adminAlert,
    setAdminAlertDiscordClient: runtime.setAdminAlertDiscordClient,
    sendOperatorReport: runtime.sendOperatorReport,
    updates, creates, posts, logs, counted,
    getCooldownState: () => cooldownState
  };
}

test("adminAlert resets cooldown when webhook POST fails (transient 5xx / timeout)", async () => {

  const { adminAlert, updates, posts, logs, getCooldownState } = makeAdminAlertsContext({
    axiosPostFails: true
  });

  assert.equal(await adminAlert("cron:fatal", "Cron a esuat", "Mongo down"), false, "apelantul afla ca alerta nu a ajuns");

  assert.equal(posts.length, 1, "webhook trebuie sa fie incercat");

  const resetCall = updates.find(u => requiredNumber(valueAt(u.update, "$set", "lastSentAt")) === 0);
  assert.ok(resetCall, "cooldown trebuie resetat la epoch dupa webhook fail");
  assert.equal(valueAt(resetCall.filter, "_id"), "cron:fatal");

  assert.ok(logs.some(l => l.level === "WARN" && /webhook/i.test(l.msg)),
    "trebuie sa loghez WARN pe esec webhook");

  const state = getCooldownState();
  assert.ok(state && state.lastSentAt.getTime() === 0,
    "cooldownState lastSentAt trebuie sa fie epoch dupa reset");
});

test("adminAlert does NOT reset cooldown when webhook succeeds", async () => {

  const { adminAlert, updates, posts, getCooldownState } = makeAdminAlertsContext({
    axiosPostFails: false
  });

  await adminAlert("boot:fatal", "Boot esuat", "config invalid");

  assert.equal(posts.length, 1);
  const resetCall = updates.find(u => requiredNumber(valueAt(u.update, "$set", "lastSentAt")) === 0);
  assert.equal(resetCall, undefined, "pe success NU resetam cooldown-ul");
  const state = getCooldownState();
  assert.ok(state && state.lastSentAt.getTime() > 0,
    "cooldownState lastSentAt trebuie sa fie pastrat (recent) pe success");
});

test("adminAlert skip when ADMIN_WEBHOOK_URL is empty", async () => {
  const target: AdminAlertsTarget = {
    operatorActivity: { record: async () => undefined },
    env: testRuntimeEnv({ ADMIN_WEBHOOK_URL: "", ADMIN_ALERT_COOLDOWN_MS: 60_000 }),
    AdminAlertCooldownModel: {
      findOneAndUpdate: async () => { throw new Error("trebuie sa nu fie apelat"); },
      create: async () => { throw new Error("trebuie sa nu fie apelat"); },
      updateOne: async () => { throw new Error("trebuie sa nu fie apelat"); }
    },
    GuildModel: {
      find: () => ({ lean: async () => [] }),
      updateOne: async () => ({ matchedCount: 0, modifiedCount: 0 })
    },
    axios: { post: async () => { throw new Error("trebuie sa nu fie apelat"); } },
    logger: () => undefined
  };
  const runtime = adminAlertsOver(target);

  await runtime.adminAlert("test", "test", "test");
});

test("adminAlert trimite in canalul Discord configurat pentru guild-ul cerut", async () => {
  const sent: unknown[] = [];
  const runtime = makeAdminAlertsContext({
    webhookUrl: "",
    guilds: [{ _id: "guild-1", adminAlertChannelId: "admin-channel" }]
  });
  runtime.setAdminAlertDiscordClient({
    user: { id: "bot-1" },
    channels: {
      fetch: async channelId => ({
        send: async (payload: unknown) => {
          assert.equal(channelId, "admin-channel");
          sent.push(payload);
          return { id: "message-1" };
        }
      })
    }
  });

  await runtime.adminAlert("feedback:report", "Raport nou", "Detalii", "guild-1");

  assert.equal(sent.length, 1);
  assert.match(JSON.stringify(sent[0]), /Raport nou/);
  runtime.setAdminAlertDiscordClient(null);
});

test("doua subiecte diferite ale aceleiasi alerte nu isi consuma reciproc pauza; acelasi subiect nu se repeta", async () => {
  const runtime = makeAdminAlertsContext({});
  await runtime.adminAlert("report:complaint", "Reclamatie 1", "motiv", "guild-1", "raport-1");
  assert.equal(runtime.getCooldownState()?._id, "report:complaint:guild-1:raport-1");
  await runtime.adminAlert("report:complaint", "Reclamatie 1", "motiv", "guild-1", "raport-1");
  assert.equal(runtime.posts.length, 1, "acelasi raport nu se anunta de doua ori");
  await runtime.adminAlert("report:complaint", "Reclamatie 2", "motiv", "guild-1", "raport-2");
  assert.equal(runtime.getCooldownState()?._id, "report:complaint:guild-1:raport-2");
  assert.equal(runtime.posts.length, 2, "al doilea raport are propria alerta");
});

test("cand baza de date nu raspunde, alerta pleaca prin webhook si nu se repeta in pauza", async () => {
  const { adminAlert, posts } = makeAdminAlertsContext({ databaseDown: true });

  await adminAlert("security:test", "Titlu", "corp", "g1");
  await adminAlert("security:test", "Titlu", "corp", "g1");
  await adminAlert("security:test", "Titlu", "corp", "g2");

  assert.equal(posts.length, 2);
});

test("cu baza de date cazuta, o alerta care nu a ajuns se poate retrimite", async () => {
  const { adminAlert, posts } = makeAdminAlertsContext({ databaseDown: true, axiosPostFails: true });

  await adminAlert("security:test", "Titlu", "corp", "g1");
  await adminAlert("security:test", "Titlu", "corp", "g1");

  assert.equal(posts.length, 2);
});

test("o alerta generala ajunge la fiecare server in limba lui, iar webhook-ul operatorului ramane in romana", async () => {
  const { adminAlert, setAdminAlertDiscordClient, posts } = makeAdminAlertsContext({
    guilds: [
      { _id: "ro", adminAlertChannelId: "c-ro" },
      { _id: "en", adminAlertChannelId: "c-en", language: "en" }
    ]
  });
  const sent = new Map<string, string>();
  setAdminAlertDiscordClient({
    user: { id: "bot" },
    channels: { fetch: async channelId => ({ send: async (payload: unknown) => { sent.set(channelId, JSON.stringify(payload)); } }) }
  });
  try {
    assert.equal(await adminAlert("boot:cron", "Cron-ul nu a putut fi programat", () => tr`Canal: ${"c1"}\nMotiv: ${"x"}`), true);
  } finally {
    setAdminAlertDiscordClient(null);
  }
  const english = sent.get("c-en") ?? "";
  for (const text of ["The cron could not be scheduled", "Channel: c1", "What it means", "restart the bot"]) assert.ok(english.includes(text), text);
  for (const romanian of [sent.get("c-ro") ?? "", JSON.stringify(posts)]) {
    for (const text of ["Cron-ul nu a putut fi programat", "Canal: c1", "Ce inseamna"]) assert.ok(romanian.includes(text), text);
  }
});

test("webhook-ul operatorului urmeaza BOT_OPERATOR_LANGUAGE, chiar daca alerta porneste de pe un server in romana", async () => {
  const { adminAlert, posts } = makeAdminAlertsContext({});
  const before = process.env.BOT_OPERATOR_LANGUAGE;
  process.env.BOT_OPERATOR_LANGUAGE = "en";
  try {
    assert.equal(await inLanguage("ro", () => adminAlert("security:roleUpdate", () => tr`Protectia ${"roleUpdate"} a esuat`, "Baza de date nu este conectata", "g1")), true);
  } finally {
    if (before === undefined) delete process.env.BOT_OPERATOR_LANGUAGE;
    else process.env.BOT_OPERATOR_LANGUAGE = before;
  }
  const sent = JSON.stringify(posts);
  for (const text of ["The roleUpdate protection failed", "The database is not connected", "What to do"]) assert.ok(sent.includes(text), text);
});

test("raportul operatorului numara doar problemele globale, nu alertele unui server, rapoartele membrilor sau opririle controlate", async () => {
  const { adminAlert, counted } = makeAdminAlertsContext({});
  await adminAlert("cron:fatal", "Cron a esuat", "Mongo down");
  await adminAlert("cron:fatal", "Cron a esuat", "din nou, in pauza alertei");
  await adminAlert("drift:epic", "Sursa Epic nu mai raspunde", "0 rezultate");
  await adminAlert("security:role-update", "Rol schimbat", "detalii", "guild-1");
  await adminAlert("report:bug", "Bug nou", "detalii");
  await adminAlert("process:SIGTERM", "Oprire", "deploy");

  assert.deepEqual(counted, ["problem|cron:fatal|Cron a esuat", "source|drift:epic|Sursa Epic nu mai raspunde"]);
});

test("raportul operatorului pleaca pe webhook, iar un webhook picat ajunge ca eroare la apelant", async () => {
  const payload = { embeds: [], allowed_mentions: { parse: [] } };
  const working = makeAdminAlertsContext({});
  await working.sendOperatorReport(() => payload);
  assert.deepEqual(working.posts, [{ url: "https://discord.example/webhook", payload }]);
  await assert.rejects(makeAdminAlertsContext({ axiosPostFails: true }).sendOperatorReport(() => payload), /503/);
});

test("un webhook picat nu opreste alerta din canalele Discord, iar pauza ramane consumata", async () => {
  const { adminAlert, setAdminAlertDiscordClient, posts, getCooldownState } = makeAdminAlertsContext({
    axiosPostFails: true, guilds: [{ _id: "g1", adminAlertChannelId: "c1" }]
  });
  const sent: unknown[] = [];
  setAdminAlertDiscordClient({ user: { id: "bot" }, channels: { fetch: async () => ({ send: async (payload: unknown) => { sent.push(payload); } }) } });
  assert.equal(await adminAlert("cron:fatal", "Cron a esuat", "Mongo down"), true);
  assert.deepEqual([posts.length, sent.length], [1, 1]);
  assert.ok((getCooldownState()?.lastSentAt.getTime() ?? 0) > 0);
});

test("doua instante de alerte isi pastreaza fiecare webhook-ul si pauza din memorie", async () => {
  const first = makeAdminAlertsContext({ databaseDown: true, webhookUrl: "https://discord.example/primul" });
  const second = makeAdminAlertsContext({ databaseDown: true, webhookUrl: "https://discord.example/al-doilea" });

  await first.adminAlert("cron:fatal", "Cron a esuat", "Mongo down");
  await second.adminAlert("cron:fatal", "Cron a esuat", "Mongo down");

  assert.deepEqual(first.posts.map(post => post.url), ["https://discord.example/primul"]);
  assert.deepEqual(second.posts.map(post => post.url), ["https://discord.example/al-doilea"]);
});
