import test from "node:test";
import assert from "node:assert/strict";

import { createYoutubeStateReader } from "../../features/youtube/youtubeStateReader.js";
import type { YoutubeGuildReaderModel, YoutubeSliceDocument, YoutubeSliceReaderModel } from "../../features/youtube/youtubeStateReader.js";
import type { GuildSettings } from "../../features/guild-config/guildSettingsTypes.js";
import { itemAt } from "../itemAt.js";
import { textFrom } from "../../shared/plainValues.js";

interface RecordedFind {
  filter: Record<string, unknown>;
}

function guildModelOf(documents: GuildSettings[], calls: RecordedFind[] = []): YoutubeGuildReaderModel {
  return {
    find(filter: Record<string, unknown>) {
      calls.push({ filter });
      const ids = filter._id && typeof filter._id === "object" ? (filter._id as { $in?: unknown }).$in : null;
      if (Array.isArray(ids)) {
        const wanted = new Set(ids.map(textFrom));
        return { lean: async () => documents.filter(document => wanted.has(document._id)) };
      }
      return { lean: async () => documents.filter(document => (document.youtubeChannels ?? []).length > 0) };
    }
  };
}

function stateModelOf(
  documents: YoutubeSliceDocument[]
): YoutubeSliceReaderModel {
  return {
    find() {
      return { lean: async () => documents.filter(document => (document.youtubeChannels ?? []).length > 0) };
    }
  };
}

const subscription = { channelId: "UC1", channelName: "Canal", channelUrl: "https://youtube.com/channel/UC1", subscribedAt: "2026-01-01T00:00:00.000Z" };

test("enumerarea citeste starea YouTube doar din colectia ei", async () => {
  const reader = createYoutubeStateReader({
    guildModel: guildModelOf([{
      _id: "g1",
      youtubeChannels: [subscription],
      youtubeNotificationChannelId: "vechi",
      youtubeNotificationsEnabled: false
    }]),
    stateModel: stateModelOf([{
      _id: "g1",
      youtubeChannels: [subscription],
      youtubeNotificationChannelId: "nou",
      youtubeNotificationsEnabled: true
    }])
  });

  const guilds = await reader.listActiveGuilds();

  assert.equal(guilds.length, 1);
  assert.equal(itemAt(guilds, 0).youtubeNotificationChannelId, "nou");
  assert.equal(itemAt(guilds, 0).youtubeNotificationsEnabled, true);
});

test("campurile de guild din afara feliei vin din documentul serverului", async () => {
  const reader = createYoutubeStateReader({
    guildModel: guildModelOf([{
      _id: "g1",
      youtubeChannels: [subscription],
      timezone: "UTC",
      notificationChannelId: "canal-general"
    }]),
    stateModel: stateModelOf([{ _id: "g1", youtubeChannels: [subscription] }])
  });

  const guilds = await reader.listActiveGuilds();

  assert.equal(itemAt(guilds, 0).timezone, "UTC");
  assert.equal(itemAt(guilds, 0).notificationChannelId, "canal-general");
});

test("un guild activ doar in colectia dedicata e enumerat cu restul setarilor lui", async () => {
  const reader = createYoutubeStateReader({
    guildModel: guildModelOf([{ _id: "g1", timezone: "UTC" }]),
    stateModel: stateModelOf([{
      _id: "g1",
      youtubeChannels: [subscription],
      youtubeNotificationChannelId: "nou"
    }])
  });

  const guilds = await reader.listActiveGuilds();

  assert.equal(guilds.length, 1);
  assert.equal(itemAt(guilds, 0)._id, "g1");
  assert.equal(itemAt(guilds, 0).youtubeNotificationChannelId, "nou");
  assert.equal(itemAt(guilds, 0).timezone, "UTC");
});

test("un server fara document propriu ramane enumerat", async () => {
  const reader = createYoutubeStateReader({
    guildModel: guildModelOf([]),
    stateModel: stateModelOf([{ _id: "g9", youtubeChannels: [subscription] }])
  });

  const guilds = await reader.listActiveGuilds();

  assert.deepEqual(guilds.map(guild => guild._id), ["g9"]);
});

test("serverele se cauta o singura data, dupa ID, doar cand exista abonamente", async () => {
  const calls: RecordedFind[] = [];
  await createYoutubeStateReader({ guildModel: guildModelOf([], calls), stateModel: stateModelOf([]) }).listActiveGuilds();
  assert.deepEqual(calls, []);

  await createYoutubeStateReader({
    guildModel: guildModelOf([{ _id: "g1" }], calls),
    stateModel: stateModelOf([{ _id: "g1", youtubeChannels: [subscription] }])
  }).listActiveGuilds();
  assert.deepEqual(calls, [{ filter: { _id: { $in: ["g1"] } } }]);
});
