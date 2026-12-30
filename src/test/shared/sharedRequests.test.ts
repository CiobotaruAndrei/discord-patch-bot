import test from "node:test";
import assert from "node:assert/strict";
import { createSharedRequests } from "../../shared/sharedRequests.js";

test("sharedRequests: cererile simultane cu aceeasi cheie pornesc o singura data", async () => {
  const shared: string[] = [];
  let started = 0;
  const request = createSharedRequests<number>(key => { shared.push(key); });
  const start = async (): Promise<number> => ++started;
  assert.deepEqual(await Promise.all([request("a", start), request("a", start), request("b", start)]), [1, 1, 2]);
  assert.deepEqual(shared, ["a"]);
  assert.equal(await request("a", start), 3, "dupa ce s-a terminat, urmatoarea porneste din nou");
});

test("sharedRequests: o cerere esuata nu ramane agatata", async () => {
  const request = createSharedRequests<string>();
  await assert.rejects(request("a", async () => { throw new Error("magazin oprit"); }), /magazin oprit/);
  assert.equal(await request("a", async () => "merge"), "merge");
});
