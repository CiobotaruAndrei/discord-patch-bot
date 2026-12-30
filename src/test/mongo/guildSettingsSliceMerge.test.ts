import test from "node:test";
import assert from "node:assert/strict";

import { createGuildSettings } from "../../infra/mongo/guildSettings.js";
import { createGuildSettingsEventBus } from "../../infra/mongo/guildSettingsEventBus.js";
import { SECURITY_FIELDS } from "../../shared/guildSecurityFields.js";
import { YOUTUBE_FIELDS } from "../../shared/guildYoutubeFields.js";
import type { GuildSettings } from "../../features/guild-config/guildSettingsTypes.js";

function sliceModel(
  documents: Record<string, Record<string, unknown>>
) {
  return {
    findById(id: string) {
      return { lean: async () => documents[id] ?? null };
    }
  };
}

function guildModel(documents: Record<string, GuildSettings & Record<string, unknown>>, reads: string[] = []) {
  return {
    findById(id: string) {
      reads.push(id);
      return { lean: async (): Promise<(GuildSettings & Record<string, unknown>) | null> => documents[id] ?? null };
    }
  };
}

type Runtime = { getGuildSettings: (guildId: string) => Promise<GuildSettings | null>; invalidateGuildCache: (guildId: string) => void };

function build(context: Omit<Parameters<typeof createGuildSettings>[0], "env" | "guildSettingsBus">): Runtime {
  return createGuildSettings({
    ...context,
    guildSettingsBus: createGuildSettingsEventBus(),
    env: { GUILD_CACHE_TTL_MS: 60_000, GUILD_CACHE_MAX_SIZE: 100 }
  });
}

test("setarile unui server se compun din documentul lui si din colectiile dedicate", async () => {
  const runtime = build({
    GuildModel: guildModel({ g1: { _id: "g1", threatProtectionEnabled: false, newAccountAlertChannelId: "canal-10", notificationChannelId: "canal" } }),
    guildSlices: [{ domain: "security", fields: SECURITY_FIELDS, model: sliceModel({ g1: { _id: "g1", threatProtectionEnabled: true, newAccountAlertChannelId: "canal-50" } }) }]
  });

  const settings = await runtime.getGuildSettings("g1");

  assert.equal(settings?.threatProtectionEnabled, true);
  assert.equal(settings?.newAccountAlertChannelId, "canal-50");
  assert.equal(settings?.notificationChannelId, "canal");
});

test("fiecare domeniu isi imbina doar propriile campuri", async () => {
  const runtime = build({
    GuildModel: guildModel({ g6: { _id: "g6", threatProtectionEnabled: false, youtubeNotificationsEnabled: false } }),
    guildSlices: [
      { domain: "security", fields: SECURITY_FIELDS, model: sliceModel({ g6: { _id: "g6", threatProtectionEnabled: true, youtubeNotificationsEnabled: true } }) },
      { domain: "youtube", fields: YOUTUBE_FIELDS, model: sliceModel({ g6: { _id: "g6", youtubeNotificationsEnabled: true, threatProtectionEnabled: false } }) }
    ]
  });

  const settings = await runtime.getGuildSettings("g6");

  assert.equal(settings?.threatProtectionEnabled, true);
  assert.equal(settings?.youtubeNotificationsEnabled, true);
});

test("un guild care exista doar in colectiile dedicate ramane citibil", async () => {
  const runtime = build({
    GuildModel: guildModel({}),
    guildSlices: [{ domain: "security", fields: SECURITY_FIELDS, model: sliceModel({ g7: { _id: "g7", threatProtectionEnabled: true } }) }]
  });

  const settings = await runtime.getGuildSettings("g7");

  assert.equal(settings?._id, "g7");
  assert.equal(settings?.threatProtectionEnabled, true);
});

test("citirea imbinata trece prin acelasi cache: a doua cerere nu mai atinge Mongo", async () => {
  const reads: string[] = [];
  const runtime = build({
    GuildModel: guildModel({ g8: { _id: "g8", threatProtectionEnabled: true } }, reads),
    guildSlices: [{ domain: "security", fields: SECURITY_FIELDS, model: sliceModel({ g8: { _id: "g8", threatProtectionEnabled: false } }) }]
  });

  await runtime.getGuildSettings("g8");
  await runtime.getGuildSettings("g8");

  assert.deepEqual(reads, ["g8"]);
  runtime.invalidateGuildCache("g8");
  await runtime.getGuildSettings("g8");
  assert.deepEqual(reads, ["g8", "g8"]);
});

test("fara felii configurate citirea ramane exact pe documentul vechi", async () => {
  const reads: string[] = [];
  const runtime = build({ guildSlices: [], GuildModel: guildModel({ g9: { _id: "g9", threatProtectionEnabled: true } }, reads) });

  const settings = await runtime.getGuildSettings("g9");

  assert.equal(settings?.threatProtectionEnabled, true);
  assert.deepEqual(reads, ["g9"]);
});

test("un server fara niciun document nu are setari", async () => {
  const runtime = build({ GuildModel: guildModel({}), guildSlices: [{ domain: "security", fields: SECURITY_FIELDS, model: sliceModel({}) }] });
  assert.equal(await runtime.getGuildSettings("g10"), null);
});
