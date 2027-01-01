import test from "node:test";
import assert from "node:assert/strict";
import { ChannelType } from "discord.js";

import { returnChannelToPlace, returnToOrder } from "../../app/runtime/listPosition.js";
import { entryAt, itemAt } from "../itemAt.js";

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

function guildWithOrder(kind: "roles" | "channels", items: ReadonlyArray<Record<string, unknown> & { id: string }>, botPosition = 9) {
  const asked: unknown[] = [];
  const cache = new Map(items.map(item => [item.id, item]));
  const guild = {
    [kind]: { cache, setPositions: async (moves: unknown) => { asked.push(moves); } },
    members: { me: { roles: { highest: { position: botPosition } } } }
  };
  return { guild, asked };
}

test("ordinea rolurilor revine intr-o singura cerere, fara rolurile de la botul in sus si fara sa mute un rol nou", async () => {
  const { guild, asked } = guildWithOrder("roles", [
    { id: "1", position: 0 }, { id: "2", position: 1 }, { id: "3", position: 2 }, { id: "4", position: 3 }, { id: "5", position: 9 }
  ]);
  assert.equal(await returnToOrder(guild, "role", ["1", "4", "2", "5"], "raid"), true);
  assert.deepEqual(asked, [[{ role: "4", position: 1 }, { role: "3", position: 2 }, { role: "2", position: 3 }]]);
});

test("canalele se ordoneaza separat in fiecare categorie, iar pozitiile egale primesc numere diferite", async () => {
  const text = { type: ChannelType.GuildText, parentId: "9" };
  const { guild, asked } = guildWithOrder("channels", [
    { id: "1", ...text, rawPosition: 2 }, { id: "2", ...text, rawPosition: 2 }, { id: "3", ...text, parentId: null, rawPosition: 0 }
  ]);
  assert.equal(await returnToOrder(guild, "channel", ["3", "1", "2"], "raid"), true);
  assert.deepEqual(asked, [], "ordinea buna nu cere nicio modificare");
  assert.equal(await returnToOrder(guild, "channel", ["2", "1", "3"], "raid"), true);
  assert.deepEqual(asked, [[{ channel: "2", position: 2 }, { channel: "1", position: 3 }]]);
});

test("un refuz al Discord la ordonare este raportat ca esec", async () => {
  const { guild } = guildWithOrder("roles", [{ id: "1", position: 1 }, { id: "2", position: 2 }]);
  Object.assign(entryAt(guild, "roles"), { setPositions: async () => { throw new Error("Missing Permissions"); } });
  assert.equal(await returnToOrder(guild, "role", ["2", "1"], "raid"), false);
});

test("un rol de peste rolul botului se spune ca nu poate fi asezat, dar celelalte tot se ordoneaza", async () => {
  const { guild, asked } = guildWithOrder("roles", [{ id: "1", position: 1 }, { id: "2", position: 2 }, { id: "bot", position: 9 }]);
  Object.assign(guild.members.me.roles.highest, { id: "bot" });
  assert.equal(await returnToOrder(guild, "role", ["2", "bot", "1"], "raid"), false);
  assert.deepEqual(asked, [[{ role: "2", position: 1 }, { role: "1", position: 2 }]]);
});

test("cand Discord este cazut, ordonarea se reincearca in loc sa fie declarata imposibila", async () => {
  const { guild } = guildWithOrder("roles", [{ id: "1", position: 1 }, { id: "2", position: 2 }]);
  Object.assign(entryAt(guild, "roles"), { setPositions: async () => { throw Object.assign(new Error("Service Unavailable"), { status: 503 }); } });
  await assert.rejects(returnToOrder(guild, "role", ["2", "1"], "raid"), /Service Unavailable/);
});

test("ordinea se compara cu starea reala de la Discord, nu cu cea din memorie ramasa in urma", async () => {
  const items = [{ id: "1", position: 1 }, { id: "2", position: 2 }];
  const { guild, asked } = guildWithOrder("roles", items);
  Object.assign(entryAt(guild, "roles"), { fetch: async () => { [itemAt(items, 0).position, itemAt(items, 1).position] = [2, 1]; } });
  assert.equal(await returnToOrder(guild, "role", ["1", "2"], "raid"), true);
  assert.deepEqual(asked, [[{ role: "1", position: 1 }, { role: "2", position: 2 }]]);
});
