import test from "node:test";
import assert from "node:assert/strict";

import { createOwnStructureChanges } from "../../app/runtime/ownStructureChanges.js";
import { createStructureRestorer } from "../../app/runtime/structureRestorer.js";
import { refillRecreatedCategory } from "../../features/resource-state/recreatedCategory.js";
import { createUnfinishedRefills, type ReturnedChannels } from "../../features/resource-state/unfinishedRefills.js";
import { silentFailures } from "../silentFailures.js";
import { itemAt } from "../itemAt.js";

const HOUR_MS = 60 * 60_000;

function refillsWith(answers: Array<ReturnedChannels | null | Error>, publishes: () => void = () => undefined) {
  let time = 0;
  const asked: string[][] = [];
  const published: string[] = [];
  const refills = createUnfinishedRefills(() => time);
  return {
    refills, asked, published,
    pass: (milliseconds: number) => { time += milliseconds; },
    retry: () => refills.retry("g1", {
      returnToCategory: async (_guildId, _categoryId, channelIds) => { asked.push([...channelIds]);
        const answer = answers.shift() ?? { returned: [], leftOut: [...channelIds] };
        if (answer instanceof Error) throw answer;
        return answer;
      },
      publish: async (_guildId, message) => { publishes(); published.push(message); },
      failures: silentFailures
    })
  };
}

test("canalele care nu au putut fi puse la loc sunt incercate din nou, doar cele ramase", async () => {
  const run = refillsWith([null, { returned: ["c1"], leftOut: ["c2"] }, { returned: ["c2"], leftOut: [] }]);
  await refillRecreatedCategory({ id: "g1", refillCategory: async () => ["c1", "c2"] }, "veche", "noua", { logger: () => undefined, publish: async () => undefined, retryRefillLater: run.refills.remember });

  assert.deepEqual([await run.retry(), await run.retry(), await run.retry(), await run.retry()], [false, false, true, true]);
  assert.deepEqual(run.asked, [["c1", "c2"], ["c1", "c2"], ["c2"]]);
  assert.equal(run.published.length, 2);
  assert.match(itemAt(run.published, 1), /<#c2>/);
});

test("o alerta netrimisa sau o eroare la o categorie nu pierde canalele ramase si nici celelalte categorii", async () => {
  const run = refillsWith(
    [{ returned: ["c1"], leftOut: ["c2"] }, new Error("Discord indisponibil")],
    () => { throw new Error("canal de alerte inaccesibil"); }
  );
  run.refills.remember("g1", { categoryId: "prima", channelIds: ["c1", "c2"] });
  run.refills.remember("g1", { categoryId: "a doua", channelIds: ["c3"] });

  assert.equal(await run.retry(), false);
  await run.retry();
  assert.deepEqual(run.asked, [["c1", "c2"], ["c3"], ["c2"], ["c3"]]);
});

test("dupa o ora botul nu mai incearca", async () => {
  const run = refillsWith([]);
  run.refills.remember("g1", { categoryId: "noua", channelIds: ["c1"] });
  await run.retry();
  run.pass(HOUR_MS);
  assert.equal(await run.retry(), true);
  assert.equal(run.asked.length, 1);
});

test("un canal pus intre timp de un admin in alta categorie nu este mutat de bot", async () => {
  const moved: string[] = [];
  const channel = (id: string, parentId: string | null) => [id, { id, parentId, setParent: async () => { moved.push(id); } }] as const;
  const guild = { channels: { cache: new Map([channel("ramas", null), channel("mutat-de-admin", "alta"), channel("strain", null)]) } };
  const restorer = createStructureRestorer(guild, createOwnStructureChanges(), () => "motiv", silentFailures);

  assert.deepEqual(await restorer.returnToCategory("noua", ["ramas", "mutat-de-admin", "sters"]), { returned: ["ramas"], leftOut: [] });
  assert.deepEqual(moved, ["ramas"]);
});
