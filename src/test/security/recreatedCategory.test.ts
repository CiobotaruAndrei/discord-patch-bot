import test from "node:test";
import assert from "node:assert/strict";

import { refillRecreatedCategory } from "../../features/resource-state/recreatedCategory.js";
import { itemAt } from "../itemAt.js";

async function refill(leftOut: string[], publishFails = false) {
  const published: string[] = [];
  const logs: string[] = [];
  await refillRecreatedCategory({ id: "g1", refillCategory: async () => leftOut }, "veche", "noua", {
    retryRefillLater: () => undefined,
    publish: async (_guildId, message) => {
      if (publishFails) throw new Error("Discord indisponibil");
      published.push(message);
    },
    logger: (_level, _scope, message) => { logs.push(message); }
  });
  return { published, logs };
}

test("adminii afla ce canale au ramas in afara categoriei recreate", async () => {
  const { published, logs } = await refill(["c1", "c2"]);
  assert.equal(published.length, 1);
  assert.match(itemAt(published, 0), /<#c1>, <#c2>/);
  assert.equal(logs.length, 1);
});

test("cand toate canalele au revenit nu se trimite nicio alerta", async () => {
  assert.deepEqual(await refill([]), { published: [], logs: [] });
});

test("o alerta netrimisa nu opreste sanctionarea si ramane in loguri", async () => {
  assert.equal((await refill(["c1"], true)).logs.length, 2);
});
