import test from "node:test";
import assert from "node:assert/strict";

import { withRefusedUndone } from "../../features/protected-resources/refusedChangeReversal.js";
import { captureSnapshot } from "../../features/resource-state/resourceState.js";

const channel = (fields: Record<string, unknown> = {}, denied: readonly string[] = []) => captureSnapshot({
  name: "reguli", parentId: "cat-1", topic: "vechi", rawPosition: 1,
  permissionOverwrites: { cache: new Map(denied.map(id => [id, { id, type: 0, allow: 0n, deny: 2048n }])) }, ...fields
});
const saved = channel();

test("se anuleaza numai ce a fost refuzat, nu si ce a schimbat altcineva intre timp", () => {
  const refused = channel({ name: "furat" });
  const current = channel({ name: "furat", parentId: "cat-2", topic: "nou" }, ["rol-owner"]);
  assert.deepEqual(withRefusedUndone(saved, refused, current, ["rename"]), channel({ parentId: "cat-2", topic: "nou" }, ["rol-owner"]));
});

test("un nume schimbat din nou de altcineva este judecat la evenimentul lui", () => {
  const current = channel({ name: "numele ownerului" });
  assert.deepEqual(withRefusedUndone(saved, channel({ name: "furat" }), current, ["rename"]), current);
});

test("din permisiuni dispare doar partea refuzata", () => {
  const refused = channel({}, ["rol-strain"]);
  const current = channel({}, ["rol-owner", "rol-strain"]);
  assert.deepEqual(withRefusedUndone(saved, refused, current, ["permissions"]), channel({}, ["rol-owner"]));
});
