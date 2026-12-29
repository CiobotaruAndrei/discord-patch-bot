import test from "node:test";
import assert from "node:assert/strict";
import { SnowflakeUtil } from "discord.js";

import { emptyProtections } from "../../features/anti-raid/raidSnapshotTypes.js";
import { withUnrecordedCreations } from "../../features/anti-raid/unrecordedCreation.js";
import { emptyRaidSnapshot } from "./emptySnapshotFixtures.js";

const CAPTURED = new Date("2026-12-29T10:00:00.000Z");
const idAt = (offset: number): string => SnowflakeUtil.generate({ timestamp: CAPTURED.getTime() + offset }).toString();

test("canalele si rolurile facute de atacatori, dar nenotate, se gasesc si se elimina", async () => {
  const [old, byAttacker, byOther, replacement, role] = [idAt(-60_000), idAt(1_000), idAt(2_000), idAt(3_000), idAt(4_000)];
  const asked: string[] = [];
  const scope = await withUnrecordedCreations(
    { participantIds: ["atacator"], createdChannelIds: ["notat"] },
    emptyRaidSnapshot(CAPTURED),
    { channelIds: [old, byAttacker, byOther, replacement, "notat"], roleIds: [role], webhookIds: [], inviteCodes: [], protections: emptyProtections() },
    [{ previousId: "c1", nextId: replacement }],
    async (_kind, id) => { asked.push(id); return id === byAttacker || id === role; }
  );
  assert.deepEqual(scope.createdChannelIds, ["notat", byAttacker]);
  assert.deepEqual(scope.createdRoleIds, [role]);
  assert.deepEqual(asked, [byAttacker, byOther, role], "resursele vechi, notate sau recreate de bot nu se verifica");
});

test("fara participanti cunoscuti nu se cauta nimic", async () => {
  const scope = {};
  const current = { channelIds: [idAt(1)], roleIds: [], webhookIds: [], inviteCodes: [], protections: emptyProtections() };
  assert.equal(await withUnrecordedCreations(scope, emptyRaidSnapshot(CAPTURED), current, [], async () => { throw new Error("nu trebuia cautat"); }), scope);
});
