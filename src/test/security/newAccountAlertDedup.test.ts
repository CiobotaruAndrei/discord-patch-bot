import { silentFailures } from "../silentFailures.js";
import test from "node:test";
import assert from "node:assert/strict";

import {
  createNewAccountAlertDelivery,
  deliverNewAccountAlert,
  reconcileStuckNewAccountSends,
  countUnresolvedNewAccountSends
} from "../../features/account-security/newAccountAlertDedup.js";
import { FIXED_NOW, newAccountAlertStore } from "./newAccountAlertStore.js";

test("new-account delivery: claim concurent, delivered si deduplicare persistenta", async () => {
  const memory = newAccountAlertStore();
  let token = 0;
  const delivery = createNewAccountAlertDelivery(memory.model, () => `token-${++token}`, () => FIXED_NOW);
  const [first, second] = await Promise.all([delivery.claim("guild-1", "user-1"), delivery.claim("guild-1", "user-1")]);
  assert.ok(first);
  assert.equal(second, null);
  assert.equal(await first.beginSend(), true);
  assert.equal(await first.markDelivered(), true);
  assert.equal(await delivery.claim("guild-1", "user-1"), null);
});

test("new-account delivery: markDelivered esuat dupa send -> sent-unconfirmed, fara re-revendicare (audit 154b #3)", async () => {
  const memory = newAccountAlertStore(() => FIXED_NOW, { failStatuses: ["delivered"] });
  let token = 0;
  const delivery = createNewAccountAlertDelivery(memory.model, () => `token-${++token}`, () => FIXED_NOW);
  const claim = await delivery.claim("guild-1", "user-1");
  assert.ok(claim);
  assert.equal(await claim.beginSend(), true);
  assert.equal(await claim.markDelivered().catch(() => false), false, "markDelivered esueaza (hiccup Mongo dupa send reusit)");
  assert.equal(await claim.markSentUnconfirmed(), true, "starea persista drept sent-unconfirmed, nu succes complet");
  assert.equal(memory.rows.get("guild-1:user-1")?.status, "sent-unconfirmed");

  const laterDelivery = createNewAccountAlertDelivery(memory.model, () => "token-later", () => FIXED_NOW + 10 * 60_000);
  assert.equal(await laterDelivery.claim("guild-1", "user-1"), null, "dupa expirarea lease-ului (5 min) sent-unconfirmed NU se re-revendica -> fara duplicat / fara retrimitere oarba la restart");
  assert.equal(memory.rows.get("guild-1:user-1")?.status, "sent-unconfirmed", "starea protectoare ramane neschimbata dupa incercarea de re-revendicare");
});

test("new-account delivery: release dupa send esuat permite retry", async () => {
  const memory = newAccountAlertStore();
  let token = 0;
  const delivery = createNewAccountAlertDelivery(memory.model, () => `token-${++token}`, () => FIXED_NOW);
  const first = await delivery.claim("guild-1", "user-1");
  assert.ok(first);
  assert.equal(await first.release(), true);
  assert.ok(await delivery.claim("guild-1", "user-1"));
});

test("outage Mongo TOTAL dupa un send reusit: starea ramane nedeterminata si NU se retrimite dupa expirarea lease-ului (audit 154c #2)", async () => {
  const memory = newAccountAlertStore(() => FIXED_NOW, { failStatuses: ["delivered", "sent-unconfirmed"] });
  let token = 0;
  const delivery = createNewAccountAlertDelivery(memory.model, () => `token-${++token}`, () => FIXED_NOW);
  const claim = await delivery.claim("guild-1", "user-1");
  assert.ok(claim);

  let sends = 0;
  const outcome = await deliverNewAccountAlert(claim, async () => { sends++; }, silentFailures);
  assert.equal(sends, 1, "mesajul a fost trimis o data");
  assert.equal(outcome, "undetermined", "cand ambele scrieri de finalizare esueaza, starea raportata este nedeterminata, nu sent-unconfirmed confirmat");
  assert.equal(memory.rows.get("guild-1:user-1")?.status, "sending", "documentul ramane in starea protectoare persistata INAINTE de send");

  const afterLease = createNewAccountAlertDelivery(memory.model, () => "token-later", () => FIXED_NOW + 60 * 60_000);
  assert.equal(
    await afterLease.claim("guild-1", "user-1"),
    null,
    "dupa o ora (mult peste lease-ul de 5 minute) perechea guild+user NU poate fi re-revendicata, deci mesajul nu se retrimite"
  );
});

test("scrierea protectoare esuata INAINTE de send opreste trimiterea (fail-closed), nu trimite orbeste", async () => {
  let clock = FIXED_NOW;
  const memory = newAccountAlertStore(() => clock, { failStatuses: ["sending"] });
  let token = 0;
  const delivery = createNewAccountAlertDelivery(memory.model, () => `token-${++token}`, () => clock);
  const claim = await delivery.claim("guild-1", "user-1");
  assert.ok(claim);

  let sends = 0;
  await assert.rejects(deliverNewAccountAlert(claim, async () => { sends++; }, silentFailures), /user-1 nu a putut fi trimisa: baza de date nu a raspuns/);
  assert.equal(sends, 0, "fara starea protectoare persistata nu se trimite nimic");
  assert.equal(memory.rows.get("guild-1:user-1")?.status, "claimed", "documentul ramane doar revendicat, nu trece in starea de trimitere");

  clock = FIXED_NOW + 10 * 60_000;
  assert.ok(await delivery.claim("guild-1", "user-1"), "nimic nu a fost livrat, deci dupa expirarea lease-ului reincercarea este permisa");
});

test("un send esuat elibereaza claim-ul, deci alerta poate fi reincercata", async () => {
  const memory = newAccountAlertStore();
  let token = 0;
  const delivery = createNewAccountAlertDelivery(memory.model, () => `token-${++token}`, () => FIXED_NOW);
  const claim = await delivery.claim("guild-1", "user-1");
  assert.ok(claim);

  await assert.rejects(deliverNewAccountAlert(claim, async () => { throw new Error("Discord 503"); }, silentFailures));
  assert.equal(memory.rows.get("guild-1:user-1")?.status, "released");
  assert.ok(await delivery.claim("guild-1", "user-1"), "un esec de trimitere nu blocheaza definitiv alerta");
});

test("recovery-ul de la repornire inchide starea ambigua fara sa retrimita nimic (audit 154c #2)", async () => {
  const memory = newAccountAlertStore(() => FIXED_NOW, { failStatuses: ["delivered", "sent-unconfirmed"] });
  let token = 0;
  const delivery = createNewAccountAlertDelivery(memory.model, () => `token-${++token}`, () => FIXED_NOW);
  const claim = await delivery.claim("guild-1", "user-1");
  assert.ok(claim);
  await deliverNewAccountAlert(claim, async () => undefined, silentFailures);
  assert.equal(await countUnresolvedNewAccountSends(memory.model, "guild-1", silentFailures), 1, "starea nedeterminata este vizibila operational");

  const tooEarly = await reconcileStuckNewAccountSends(memory.model, 15 * 60_000, () => FIXED_NOW + 60_000);
  assert.equal(tooEarly, 0, "o trimitere in curs nu e inchisa prematur");

  const closed = await reconcileStuckNewAccountSends(memory.model, 15 * 60_000, () => FIXED_NOW + 30 * 60_000);
  assert.equal(closed, 1);
  assert.equal(memory.rows.get("guild-1:user-1")?.status, "sent-unconfirmed", "recovery-ul presupune ca mesajul a plecat si inchide starea; NU redeschide claim-ul");
  assert.equal(await countUnresolvedNewAccountSends(memory.model, "guild-1", silentFailures), 0);

  const afterRecovery = createNewAccountAlertDelivery(memory.model, () => "token-later", () => FIXED_NOW + 60 * 60_000);
  assert.equal(await afterRecovery.claim("guild-1", "user-1"), null, "dupa reconciliere alerta tot nu se retrimite");
});

test("o eroare a bazei de date nu este confundata cu o alerta deja trimisa", async () => {
  const memory = newAccountAlertStore();
  const delivery = createNewAccountAlertDelivery(
    { ...memory.model, findOneAndUpdate: async () => { throw new Error("mongo cazut"); } },
    () => "token",
    () => FIXED_NOW
  );
  await assert.rejects(delivery.claim("guild-1", "user-1"), /user-1 nu a putut fi trimisa.*mongo cazut/);
});
