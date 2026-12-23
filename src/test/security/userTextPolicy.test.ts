import test from "node:test";
import assert from "node:assert/strict";

import {
  USER_TEXT_FIELD_POLICIES,
  containsExternalLink,
  validateUserText
} from "../../features/command-security/threat-inspection/userTextPolicy.js";

test("catalogul central declara toate campurile text auditate", () => {
  for (const field of [
    "moderation.reason",
    "report.bug.description",
    "report.complaint.reason",
    "suggest-command.name",
    "suggest-command.description",
    "game-alias.alias",
    "template.text",
    "youtube.message-template",
    "youtube.channel-reference",
    "moderation.attachment"
  ]) assert.ok(field in USER_TEXT_FIELD_POLICIES, `${field} are politica declarata`);
});

test("validatorul refuza scheme, www, domenii si invitatii, dar accepta text si emoji", () => {
  for (const value of [
    "https://evil.example/path",
    "ftp://evil.example/file",
    "www.evil.example",
    "evil.example/path",
    "discord.gg/invite"
  ]) assert.throws(() => validateUserText("suggest-command.name", value));
  assert.equal(
    validateUserText("suggest-command.description", "Comanda utila \u{1F3AE} fara link"),
    "Comanda utila \u{1F3AE} fara link",
  );
  assert.equal(containsExternalLink("text normal"), false);
});

test("versiunile, orele, fisierele si adresele IP simple nu sunt linkuri, dar domeniile ascunse printre ele sunt", () => {
  for (const text of [
    "crash in versiunea 1.04 dupa patch",
    "am asteptat 2.5 ore",
    "eldenring.exe nu porneste",
    "am atasat crash.log si save.data.sav",
    "versiunea 1.2.3.4",
    "gata...merge"
  ]) assert.equal(containsExternalLink(text), false, text);
  for (const text of [
    "versiunea 1.04 de pe evil.example",
    "crash.txt/ascuns",
    "10.0.0.1/login",
    "10.0.0.1:8080/login",
    "xn--80ak6aa92e.xn--p1ai",
    "discord.com/invite/abc",
    "HTTPS://EVIL"
  ]) assert.equal(containsExternalLink(text), true, text);
});

test("campul URL explicit ramane acceptat", () => {
  assert.equal(validateUserText("youtube.channel-reference", "https://youtube.com/@canal"), "https://youtube.com/@canal");
});
