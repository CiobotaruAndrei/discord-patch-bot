import test from "node:test";
import assert from "node:assert/strict";

import { adFingerprint, scopeMatchesAdApproval } from "../../features/command-security/guards/adRequestTypes.js";
import type { AdRequestRecord } from "../../features/command-security/guards/adRequestTypes.js";

const TEXT = "Intră pe serverul meu discord.gg/test";

function approvedBeforeNormalizationChange(attachment = ""): AdRequestRecord {
  return {
    _id: "ad-1", guildId: "g1", requesterId: "u1", adText: TEXT,
    fingerprint: `intrăpeserverulmeudiscord.gg/test::${attachment}`,
    link: null, invite: null, attachmentUrl: null, target: null, status: "approved",
    ownerId: "owner", requestedAt: new Date(), respondedAt: new Date(), usedAt: null, expiresAt: null
  };
}

test("o aprobare data inainte de schimbarea normalizarii acopera in continuare acelasi text cu diacritice", () => {
  assert.equal(scopeMatchesAdApproval(approvedBeforeNormalizationChange(), adFingerprint(TEXT, null), "u1"), true);
});

test("compatibilitatea nu largeste aprobarea la alt text, alt atasament sau alt autor", () => {
  const record = approvedBeforeNormalizationChange("sha256:aprobat");

  assert.equal(scopeMatchesAdApproval(record, adFingerprint(TEXT, { hash: "aprobat" }), "u1"), true);
  assert.equal(scopeMatchesAdApproval(record, adFingerprint(TEXT, { hash: "altul" }), "u1"), false);
  assert.equal(scopeMatchesAdApproval(record, adFingerprint(TEXT, null), "u1"), false);
  assert.equal(scopeMatchesAdApproval(record, adFingerprint(`${TEXT} acum`, { hash: "aprobat" }), "u1"), false);
  assert.equal(scopeMatchesAdApproval(record, adFingerprint(TEXT, { hash: "aprobat" }), "u2"), false);
});

test("o aprobare nu acopera alta destinatie, nici daca difera doar literele mari sau textul de dupa 300 de caractere", () => {
  const approved = "Intra pe serverul meu https://discord.gg/AbCdEf";
  assert.notEqual(adFingerprint(approved, null), adFingerprint("Intra pe serverul meu https://discord.gg/abcdef", null));
  assert.notEqual(adFingerprint("vand cont www.site.ro/a?id=1", null), adFingerprint("vand cont www.site.ro/a/id/1", null));
  assert.equal(adFingerprint(approved, null), adFingerprint("INTRA pe  serverul meu https://discord.gg/AbCdEf!", null));
  const long = "vand cont ".repeat(40);
  assert.notEqual(adFingerprint(`${long}discord.gg/unu`, null), adFingerprint(`${long}discord.gg/doi`, null));
});
