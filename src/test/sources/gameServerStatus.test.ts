import test from "node:test";
import assert from "node:assert/strict";

import { createGameStatusEmbeds, type GameStatusEmbedsDeps } from "../../features/command-presentation/gameStatusEmbeds.js";
import { createServerStatusSource, serverStatusProviderOf } from "../../sources/gameServerStatus.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { ObserveSource } from "../../sources/sourceActivity.js";
import { errorMessage } from "../../shared/errors.js";
import { moduleContext } from "../moduleContextStub.js";
import { unobservedSource } from "./unobservedSource.js";
import { itemAt } from "../itemAt.js";

const FORTNITE: GameConfig = { key: "fortnite", name: "Fortnite", type: "epic_games" };
const ROBLOX: GameConfig = { key: "roblox", name: "Roblox", type: "roblox" };

function epicPage(indicator: string) {
  return { data: { status: { indicator, description: "detaliu" } } };
}

function statusOver(httpReq: (method: string, url: string) => Promise<{ data: unknown }>) {
  const { fetchServerStatus } = createServerStatusSource({ httpReq, observeSource: unobservedSource });
  return createGameStatusEmbeds(moduleContext<GameStatusEmbedsDeps>({ logger: () => undefined, fetchServerStatus })).fetchGameStatusSummary;
}

test("starea serverelor Epic este online, in mentenanta, degradata sau necunoscuta", async () => {
  const labels: string[] = [];
  for (const indicator of ["none", "maintenance", "major", ""]) {
    labels.push((await statusOver(async () => epicPage(indicator))(FORTNITE)).label);
  }
  assert.deepEqual(labels, ["Online", "In mentenanta", "Degradat", "Necunoscut"]);
  const failed = await statusOver(async () => { throw new Error("HTTP 503"); })(FORTNITE);
  assert.equal(failed.label, "Necunoscut");
  assert.match(failed.detail, /nu a putut fi verificata/);
  assert.equal(failed.statusUrl, "https://status.epicgames.com/");
});

test("statusul Roblox este citit din pagina lui oficiala, inclusiv mentenanta si problemele", async () => {
  const labels: string[] = [];
  const urls: string[] = [];
  for (const code of [100, 200, 300, 500, undefined]) {
    const status = await statusOver(async (_method, url) => {
      urls.push(url);
      return { data: { result: { status_overall: { status: "stare", status_code: code } } } };
    })(ROBLOX);
    labels.push(status.label);
  }
  assert.deepEqual(labels, ["Online", "In mentenanta", "Degradat", "Degradat", "Necunoscut"]);
  const statusUrl = new URL(itemAt(urls, 0));
  assert.equal(statusUrl.hostname, "4277980205320394.hostedstatus.com");
  assert.ok(statusUrl.pathname.startsWith("/1.0/status/"));
});

test("un joc fara pagina de stare nu trimite nicio cerere", async () => {
  const minecraft: GameConfig = { key: "minecraft", name: "Minecraft" };
  assert.equal(serverStatusProviderOf(minecraft), null);
  const status = await statusOver(async () => { throw new Error("cerere neasteptata"); })(minecraft);
  assert.match(status.detail, /nu are o sursa live/);
  assert.equal(new URL(status.statusUrl).hostname, "help.minecraft.net");
});

test("aceeasi pagina de stare este ceruta o data pe minut, oricate jocuri o folosesc", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  let requests = 0;
  const { fetchServerStatus } = createServerStatusSource({ httpReq: async () => { requests += 1; return epicPage("none"); }, observeSource: unobservedSource });
  const [first] = await Promise.all([fetchServerStatus("epic"), fetchServerStatus("epic"), fetchServerStatus("epic")]);
  t.mock.timers.setTime(1_059_000);
  assert.deepEqual((await fetchServerStatus("epic")).checkedAt, first.checkedAt, "ora afisata ramane cea a verificarii reale");
  assert.equal(requests, 1);
  t.mock.timers.setTime(1_060_000);
  await fetchServerStatus("epic");
  assert.equal(requests, 2);
});

test("un esec sau o pagina fara stare nu este tinuta minte si este notata ca problema a sursei", async () => {
  const notes: string[] = [];
  const observeSource: ObserveSource = async (source, request, problemOf) => {
    try {
      const answer = await request();
      const problem = problemOf?.(answer);
      notes.push(`${source}: ${problem ? errorMessage(problem) : "raspuns"}`);
      return answer;
    } catch (error) {
      notes.push(`${source}: ${errorMessage(error)}`);
      throw error;
    }
  };
  const answers = [new Error("503"), { data: "<html>" }, epicPage("none")];
  const { fetchServerStatus } = createServerStatusSource({ httpReq: async () => {
    const answer = answers.shift();
    if (!answer || answer instanceof Error) throw answer ?? new Error("cerere in plus");
    return answer;
  }, observeSource });
  await assert.rejects(fetchServerStatus("epic"));
  assert.equal((await fetchServerStatus("epic")).state, "unknown");
  assert.equal((await fetchServerStatus("epic")).state, "online");
  assert.deepEqual(notes, [
    "epic-server-status: 503",
    "epic-server-status: raspunsul nu contine starea serverelor",
    "epic-server-status: raspuns"
  ]);
});
