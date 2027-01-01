import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { Client, InteractionCollector } from "discord.js";
import { setTimeout as delay } from "node:timers/promises";

import { callMethod } from "../../shared/objectMethods.js";
import { trackCollectorWork } from "./collectorWork.js";

test("munca pornita de un buton este asteptata pana la capat, oricat dureaza dupa confirmare", async t => {
  t.after(() => mock.restoreAll());
  const work = trackCollectorWork();
  const client = new Client({ intents: [] });
  mock.method(client, "isReady", () => true);
  assert.ok(client.isReady());
  const collector = new InteractionCollector(client, { time: 1000 });
  let finished = false;
  collector.on("collect", () => delay(40).then(() => { finished = true; }).catch(assert.fail));
  callMethod(collector, "emit", "collect", { user: { id: "1" } });
  assert.equal(finished, false);
  await work.settled();
  assert.equal(finished, true);
  collector.stop();
  await client.destroy();
});
