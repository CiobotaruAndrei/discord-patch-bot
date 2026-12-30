import test from "node:test";
import assert from "node:assert/strict";

import type { IsolatedInspectionRouter } from "../../features/threat-inspection/isolatedInspection.js";
import type { InspectionReport } from "../../features/threat-inspection/passiveArchiveInspection.js";
import { createUntrustedContentInspection } from "../../features/threat-inspection/untrustedContentInspection.js";

function isolatedWith(report: InspectionReport | null) {
  const calls: string[] = [];
  const router: IsolatedInspectionRouter = {
    isolated: true,
    reason: "proba",
    inspect: async (_content, filename) => { calls.push(filename); return report; },
    stop: () => { calls.push("stop"); }
  };
  return { router, calls };
}

const REPORT: InspectionReport = {
  status: "uncertain", indicators: [], reason: "din procesul izolat", entriesInspected: 1, expandedBytes: 1, elapsedMs: 0,
  uninspectableFormat: "CHM", analysisBlindSpots: ["cod fara importuri rezolvabile"]
};

test("cu procese izolate, continutul trece prin ele, iar golurile de acoperire se numara", async () => {
  const { router, calls } = isolatedWith(REPORT);
  const gaps: string[] = [];
  const inspection = createUntrustedContentInspection({
    isolated: router,
    coverageGaps: { uninspectableFormat: format => { gaps.push(format); }, analysisBlindSpot: kind => { gaps.push(kind); } }
  });
  assert.equal((await inspection.inspect(Buffer.from("x"), "a.chm", "application/octet-stream")).reason, "din procesul izolat");
  inspection.stop();
  assert.deepEqual(calls, ["a.chm", "stop"], "oprirea ajunge la procesele copil");
  assert.deepEqual(gaps, ["CHM", "cod fara importuri rezolvabile"]);
});

test("daca procesul izolat nu da verdict, inspectia tot intoarce un raport", async () => {
  const { router } = isolatedWith(null);
  const report = await createUntrustedContentInspection({ coverageGaps: { uninspectableFormat: () => undefined, analysisBlindSpot: () => undefined }, isolated: router }).inspect(Buffer.from("text"), "a.zip", "application/zip", "archive");
  assert.equal(report.status, "uncertain");
});
