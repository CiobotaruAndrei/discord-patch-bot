import test from "node:test";
import assert from "node:assert/strict";
import { ChannelType } from "discord.js";

import { returnChannelToPlace, rolePlace } from "../../app/runtime/listPosition.js";
import { roleEditPayload } from "../../features/protected-resources/resourceSnapshotPayload.js";
import { captureSnapshot } from "../../features/protected-resources/protectedResourceTypes.js";

function guildWithChannels(moved: number) {
  const asked: number[] = [];
  const channel = {
    id: "c", type: ChannelType.GuildText, parentId: "cat", rawPosition: moved,
    setPosition: async (position: number) => { asked.push(position); }
  };
  const others = [
    { id: "a", type: ChannelType.GuildText, parentId: "cat", rawPosition: 4 },
    { id: "b", type: ChannelType.GuildText, parentId: "cat", rawPosition: 6 },
    { id: "d", type: ChannelType.GuildText, parentId: "cat", rawPosition: 9 },
    { id: "voce", type: ChannelType.GuildVoice, parentId: "cat", rawPosition: 1 },
    { id: "altundeva", type: ChannelType.GuildText, parentId: "alta", rawPosition: 2 }
  ];
  const cache = new Map([...others, channel].map(entry => [entry.id, entry] as const));
  return { guild: { channels: { cache } }, asked };
}

test("un canal mutat revine intre vecinii lui, nu la numarul brut salvat", async () => {
  const { guild, asked } = guildWithChannels(12);
  assert.equal(await returnChannelToPlace(guild, "c", 7), true);
  assert.deepEqual(asked, [2], "doua canale text din aceeasi categorie sunt deasupra lui");
});

test("un canal aflat deja la locul lui nu mai este mutat", async () => {
  const { guild, asked } = guildWithChannels(7);
  assert.equal(await returnChannelToPlace(guild, "c", 7), true);
  assert.deepEqual(asked, []);
});

test("un rol refacut ajunge deasupra acelorasi roluri si isi pastreaza culoarea fara campul vechi", () => {
  const cache = new Map([["everyone", 0], ["r1", 1], ["r2", 2], ["r3", 3]].map(([id, rawPosition]) => [id, { id, rawPosition }]));
  const snapshot = captureSnapshot({ name: "Staff", rawPosition: 2, color: 255, hoist: true, mentionable: false, permissions: 0n });
  const payload = roleEditPayload(snapshot, saved => rolePlace({ roles: { cache } }, saved));

  assert.equal(payload.position, 2);
  assert.deepEqual(payload.colors, { primaryColor: 255 });
  assert.equal("color" in payload, false);
});
