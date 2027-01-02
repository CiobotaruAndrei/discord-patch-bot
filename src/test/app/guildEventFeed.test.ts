import test from "node:test";
import assert from "node:assert/strict";

import { createGuildEventFeed } from "../../app/lifecycle/guildEventFeed.js";
import { recordingLifecycleClient } from "../lifecycleClientTestKit.js";

const permissions = { has: () => false };

const guild = { id: "g1" };

test("fiecare eveniment Discord are un singur abonat, oricate protectii il asculta", async () => {
  const { client, emit, registeredEvents } = recordingLifecycleClient();
  const feed = createGuildEventFeed(client);
  const seen: string[] = [];
  feed.on("channelDelete", ({ resourceId }) => { seen.push(`prima:${resourceId}`); });
  feed.on("channelDelete", ({ guildId }) => { seen.push(`a doua:${guildId}`); });
  await emit("channelDelete", { id: "c1", guild });
  assert.deepEqual(seen, ["prima:c1", "a doua:g1"]);
  assert.equal(new Set(registeredEvents).size, registeredEvents.length);
});

test("starea unei resurse este cea de la momentul evenimentului, chiar daca se schimba dupa", async () => {
  const { client, emit } = recordingLifecycleClient();
  const names: string[] = [];
  createGuildEventFeed(client).on("roleUpdate", ({ state, previousState }) => {
    queueMicrotask(() => { names.push(previousState.name, state.name); });
  });
  const previous = { id: "r1", guild, permissions, name: "vechi" };
  const next = { id: "r1", guild, permissions, name: "nou" };
  const delivered = emit("roleUpdate", previous, next);
  next.name = "schimbat iar";
  await delivered;
  assert.deepEqual(names, ["vechi", "nou"]);
});

test("membrul se recunoaste dupa cont, iar botii sunt marcati", async () => {
  const { client, emit } = recordingLifecycleClient();
  const seen: Array<[string, boolean]> = [];
  createGuildEventFeed(client).on("guildMemberAdd", ({ memberId, bot }) => { seen.push([memberId, bot]); });
  await emit("guildMemberAdd", { guild, user: { id: "u1", bot: true } });
  await emit("guildMemberAdd", { guild, id: "u2" });
  assert.deepEqual(seen, [["u1", true], ["u2", false]]);
});

test("un eveniment fara server, fara resursa sau fara starea noua nu ajunge la protectii", async () => {
  const { client, emit } = recordingLifecycleClient();
  const feed = createGuildEventFeed(client);
  const seen: string[] = [];
  feed.on("channelCreate", () => { seen.push("canal"); });
  feed.on("roleUpdate", () => { seen.push("rol"); });
  feed.on("guildMemberUpdate", () => { seen.push("membru"); });
  await emit("channelCreate", { id: "dm" });
  await emit("channelCreate", { id: "", guild });
  await emit("roleUpdate", { id: "r1", guild, permissions });
  await emit("guildMemberUpdate", { id: "u1", guild });
  assert.deepEqual(seen, []);
});
