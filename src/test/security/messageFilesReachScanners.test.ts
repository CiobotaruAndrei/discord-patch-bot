import test from "node:test";
import assert from "node:assert/strict";

import { deflateSync } from "node:zlib";

import { inspectMagic, type DetectedKind } from "../../features/threat-inspection/contentTypeDetection.js";
import { createThreatInspectionService } from "../../features/threat-inspection/threatInspectionService.js";
import type { ThreatInspectionResult } from "../../features/threat-inspection/threatInspectionService.js";
import { buildInspectionFixtures, zipArchive } from "../../scripts/inspectionBenchmark.js";
import { inspectContent } from "./inProcessInspection.js";
import { QR_WITH_LINK } from "./qrSamples.js";

interface SentFile {
  name: string;
  mime: string;
  bytes: Buffer;
  verdict: ThreatInspectionResult["verdict"];
  scanned: boolean;
}

function fixtureBytes(name: string): Buffer {
  const fixture = buildInspectionFixtures().find(entry => entry.name === name);
  assert.ok(fixture, name);
  return fixture.bytes;
}

const SENT_FILES: Record<DetectedKind, SentFile> = {
  image: { name: "poza.png", mime: "image/png", bytes: QR_WITH_LINK, verdict: "uncertain", scanned: true },
  archive: { name: "pachet.zip", mime: "application/zip", bytes: fixtureBytes("zip-stored-curat"), verdict: "uncertain", scanned: true },
  document: { name: "act.pdf", mime: "application/pdf", bytes: Buffer.from("%PDF-1.7\nstartxref\n0\n%%EOF\n", "latin1"), verdict: "uncertain", scanned: true },
  executable: { name: "joc.exe", mime: "application/octet-stream", bytes: Buffer.concat([Buffer.from("MZ"), Buffer.alloc(200)]), verdict: "risky-file", scanned: false },
  script: { name: "ruleaza.sh", mime: "text/plain", bytes: Buffer.from("#!/bin/sh\necho salut\n"), verdict: "risky-file", scanned: false },
  media: { name: "clip.mp3", mime: "audio/mpeg", bytes: Buffer.concat([Buffer.from("ID3\u0003\u0000"), Buffer.alloc(200)]), verdict: "safe", scanned: false },
  text: { name: "note.txt", mime: "text/plain", bytes: Buffer.from("doar un text obisnuit"), verdict: "safe", scanned: false },
  other: { name: "date.bin", mime: "application/octet-stream", bytes: Buffer.from([1, 2, 3, 200, 201, 0, 7, 9]), verdict: "safe", scanned: false }
};

async function sendFile(file: Pick<SentFile, "name" | "mime" | "bytes">): Promise<{ result: ThreatInspectionResult; scans: number }> {
  let scans = 0;
  const service = createThreatInspectionService({
    inspectContent: (...input) => {
      scans++;
      return inspectContent(...input);
    },
    httpReq: async () => ({ status: 200, headers: { "content-type": file.mime, "content-length": String(file.bytes.length) }, data: file.bytes })
  });
  const result = await service.inspectMessage("", [{ url: `https://cdn.discordapp.com/${file.name}`, name: file.name, contentType: file.mime }]);
  return { result, scans };
}

for (const [kind, file] of Object.entries(SENT_FILES)) {
  test(`un fisier de tip ${kind} trimis intr-un mesaj ajunge la verificarea lui`, async () => {
    assert.equal(inspectMagic(file.bytes, file.name, file.mime).kind, kind);
    const { result, scans } = await sendFile(file);
    assert.equal(result.verdict, file.verdict, result.reason);
    assert.equal(scans > 0, file.scanned);
  });
}

test("un cod QR cu link dintr-o poza anunta adminii cu motivul, fara verdict confirmat", async () => {
  const { result } = await sendFile(SENT_FILES.image);
  assert.match(result.reason, /cod QR care contine un link in imagine/);
});

test("o imagine care nu poate fi citita nu este raportata drept scanata", async () => {
  const report = await inspectContent(QR_WITH_LINK.subarray(0, 200), "poza.png", "image/png", "auto");
  assert.equal(report.status, "uncertain");
  assert.equal(report.reason, "imagine neinspectata vizual");
  assert.deepEqual(report.analysisBlindSpots, ["imagine neinspectata vizual"]);
});

test("o imagine sarita dintr-o arhiva sau dintr-un PDF este numarata ca neinspectata", async () => {
  const album = zipArchive([{ name: "poza.png", data: QR_WITH_LINK.subarray(0, 200) }]);
  const fluxPixels = deflateSync(Buffer.alloc(64));
  const hugeImage = Buffer.concat([
    Buffer.from(`%PDF-1.4\n1 0 obj << /Subtype /Image /Width 9000 /Height 9000 /BitsPerComponent 8 /ColorSpace /DeviceGray /Filter /FlateDecode /Length ${fluxPixels.length} >>\nstream\n`),
    fluxPixels,
    Buffer.from("\nendstream\nendobj\n%%EOF\n")
  ]);
  for (const [content, name, mode] of [[album, "album.zip", "archive"], [hugeImage, "act.pdf", "document"]] as const) {
    const report = await inspectContent(content, name, "application/octet-stream", mode);
    assert.ok(report.analysisBlindSpots?.includes("imagine neinspectata vizual"), `${name}: ${JSON.stringify(report)}`);
  }
});
