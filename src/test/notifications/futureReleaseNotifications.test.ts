import test from "node:test";
import assert from "node:assert/strict";

import {
  computeFutureReleaseUpdate,
  initialFutureReleaseState,
  parseReleaseTimestamp,
  type FutureReleaseGameState
} from "../../features/future-release/futureReleaseNotifications.js";

const NOW = Date.parse("2026-07-17T00:00:00.000Z");
const DAY = 86_400_000;

function iso(days: number): string {
  return new Date(NOW + days * DAY).toISOString();
}

test("baseline: activarea NU trimite un val cu informatiile deja existente si marcheaza pragurile deja trecute (audit, #11)", () => {
  const { notifications, nextState } = computeFutureReleaseUpdate(
    { gameName: "Silksong", releaseDate: iso(20), preorderPrice: "40 EUR" },
    initialFutureReleaseState(),
    NOW
  );
  assert.deepEqual(notifications, [], "baseline nu emite notificari");
  assert.equal(nextState.baselineDone, true);
  assert.deepEqual(nextState.notifiedThresholdDays, [30], "pragul de 30 e deja trecut (20 zile) => marcat, nu se va re-emite");
  assert.equal(nextState.preorderSeen, true);
  assert.equal(nextState.observedPreorderPrice, "40 EUR");
});

test("fiecare prag calendaristic e notificat cel mult o data (30/7/1) (audit, #11)", () => {
  let state: FutureReleaseGameState = { baselineDone: true, notifiedThresholdDays: [], preorderSeen: false, observedPreorderPrice: null };

  const at8 = computeFutureReleaseUpdate({ gameName: "G", releaseDate: iso(8) }, state, NOW);
  assert.deepEqual(at8.notifications.map(n => n.kind === "threshold" ? n.days : n.kind), [30], "la 8 zile s-a trecut doar de pragul 30");
  state = at8.nextState;

  const at6 = computeFutureReleaseUpdate({ gameName: "G", releaseDate: iso(6) }, state, NOW);
  assert.deepEqual(at6.notifications.map(n => n.kind === "threshold" ? n.days : n.kind), [7], "la 6 zile se emite pragul 7 (30 deja notificat)");
  state = at6.nextState;

  const at0 = computeFutureReleaseUpdate({ gameName: "G", releaseDate: iso(0) }, state, NOW);
  assert.deepEqual(at0.notifications.map(n => n.kind === "threshold" ? n.days : n.kind), [1], "in ziua lansarii se emite pragul 1");
  state = at0.nextState;

  const again = computeFutureReleaseUpdate({ gameName: "G", releaseDate: iso(0) }, state, NOW);
  assert.deepEqual(again.notifications, [], "nicio re-emitere pentru praguri deja notificate");
});

test("preorder devine disponibil => eveniment; schimbarea 40 -> 35 afiseaza ambele valori (audit, #11)", () => {
  let state = { baselineDone: true, notifiedThresholdDays: [30, 7, 1], preorderSeen: false, observedPreorderPrice: null } as FutureReleaseGameState;

  const appeared = computeFutureReleaseUpdate({ gameName: "G", releaseDate: iso(100), preorderPrice: "40 EUR" }, state, NOW);
  assert.deepEqual(appeared.notifications, [{ kind: "preorder-available", gameName: "G", price: "40 EUR" }]);
  state = appeared.nextState;

  const changed = computeFutureReleaseUpdate({ gameName: "G", releaseDate: iso(100), preorderPrice: "35 EUR" }, state, NOW);
  assert.deepEqual(changed.notifications, [{ kind: "price-changed", gameName: "G", from: "40 EUR", to: "35 EUR" }]);
  state = changed.nextState;

  const same = computeFutureReleaseUpdate({ gameName: "G", releaseDate: iso(100), preorderPrice: "35 EUR" }, state, NOW);
  assert.deepEqual(same.notifications, [], "pretul neschimbat nu emite nimic");
});

test("disparitia preorder-ului produce eveniment separat (audit, #11)", () => {
  const state = { baselineDone: true, notifiedThresholdDays: [30, 7, 1], preorderSeen: true, observedPreorderPrice: "35 EUR" } as FutureReleaseGameState;
  const removed = computeFutureReleaseUpdate({ gameName: "G", releaseDate: iso(100), preorderPrice: null }, state, NOW);
  assert.deepEqual(removed.notifications, [{ kind: "preorder-removed", gameName: "G" }]);
  assert.equal(removed.nextState.preorderSeen, false);
  assert.equal(removed.nextState.observedPreorderPrice, null);
});

test("data doar-an sau invalida => fara praguri calendaristice, dar preorder-ul functioneaza (audit, #11)", () => {
  assert.equal(parseReleaseTimestamp("2026"), null, "an-only nu produce timestamp");
  assert.equal(parseReleaseTimestamp("indisponibil"), null);
  assert.ok(parseReleaseTimestamp(iso(5)) !== null);

  const state = { baselineDone: true, notifiedThresholdDays: [], preorderSeen: false, observedPreorderPrice: null } as FutureReleaseGameState;
  const result = computeFutureReleaseUpdate({ gameName: "G", releaseDate: "2026", preorderPrice: "50 EUR" }, state, NOW);
  assert.deepEqual(result.notifications, [{ kind: "preorder-available", gameName: "G", price: "50 EUR" }], "fara praguri, dar preorder detectat");
  assert.deepEqual(result.nextState.notifiedThresholdDays, [], "niciun prag calendaristic pentru data doar-an");
});

test("o data de lansare trecuta nu emite praguri retroactive (audit, #26)", () => {
  const state: FutureReleaseGameState = { baselineDone: true, notifiedThresholdDays: [], preorderSeen: false, observedPreorderPrice: null };
  const result = computeFutureReleaseUpdate({ gameName: "G", releaseDate: iso(-1) }, state, NOW);
  assert.deepEqual(result.notifications, []);
  assert.deepEqual(result.nextState.notifiedThresholdDays, []);
});

test("tick ratat 31 -> 6 zile: trimite DOAR pragul util (7), nu si 'in 30 de zile'; ambele marcate (audit, #8)", () => {
  const state = { baselineDone: true, notifiedThresholdDays: [], preorderSeen: false, observedPreorderPrice: null } as FutureReleaseGameState;
  const result = computeFutureReleaseUpdate({ gameName: "G", releaseDate: iso(6) }, state, NOW);
  assert.deepEqual(result.notifications.map(n => n.kind === "threshold" ? n.days : n.kind), [7], "un singur mesaj, pragul cel mai apropiat inca util");
  assert.deepEqual(result.nextState.notifiedThresholdDays, [30, 7], "pragul sarit (30) si cel trimis (7) sunt ambele marcate atomic");
});

test("tick ratat 8 -> ziua lansarii: trimite DOAR pragul 1, nu 7 si 1 contradictoriu (audit, #8)", () => {
  const state = { baselineDone: true, notifiedThresholdDays: [30], preorderSeen: false, observedPreorderPrice: null } as FutureReleaseGameState;
  const result = computeFutureReleaseUpdate({ gameName: "G", releaseDate: iso(0) }, state, NOW);
  assert.deepEqual(result.notifications.map(n => n.kind === "threshold" ? n.days : n.kind), [1]);
  assert.deepEqual(result.nextState.notifiedThresholdDays, [30, 7, 1], "pragul sarit (7) si cel trimis (1) sunt marcate, restartul nu le re-emite");
});

test("dupa lansare (remaining < 0) nu se trimite niciun prag calendaristic (audit, #8)", () => {
  const state = { baselineDone: true, notifiedThresholdDays: [30], preorderSeen: false, observedPreorderPrice: null } as FutureReleaseGameState;
  const result = computeFutureReleaseUpdate({ gameName: "G", releaseDate: iso(-2) }, state, NOW);
  assert.deepEqual(result.notifications.filter(n => n.kind === "threshold"), []);
});

test("o data fara zi nu porneste numaratoarea spre 1 ianuarie", () => {
  for (const value of ["Fall 2027", "Early 2027", "March 2027", "Q1 2027", "2027-03", "03/2027"]) assert.equal(parseReleaseTimestamp(value), null, value);
  for (const value of ["15 Mar, 2027", "Mar 5, 2027", "2027-03-14"]) assert.notEqual(parseReleaseTimestamp(value), null, value);
});

test("o lansare amanata isi reia pragurile pentru data noua", () => {
  const state: FutureReleaseGameState = { baselineDone: true, notifiedThresholdDays: [30, 7], preorderSeen: false, observedPreorderPrice: null };
  const postponed = computeFutureReleaseUpdate({ gameName: "G", releaseDate: iso(90) }, state, NOW);
  assert.deepEqual(postponed.notifications, []);
  assert.deepEqual(postponed.nextState.notifiedThresholdDays, []);
  const closer = computeFutureReleaseUpdate({ gameName: "G", releaseDate: iso(29) }, postponed.nextState, NOW);
  assert.deepEqual(closer.notifications.map(n => n.kind === "threshold" ? n.days : n.kind), [30]);
});

test("pretul lipsa sau in alta valuta devine noul reper, fara o falsa schimbare de pret", () => {
  for (const observedPreorderPrice of [null, "59,99€"]) {
    const result = computeFutureReleaseUpdate(
      { gameName: "G", releaseDate: iso(100), preorderPrice: "$59.99" },
      { baselineDone: true, notifiedThresholdDays: [], preorderSeen: true, observedPreorderPrice },
      NOW
    );
    assert.deepEqual(result.notifications, []);
    assert.equal(result.nextState.observedPreorderPrice, "$59.99");
  }
});

test("lansarea jocului nu este anuntata ca precomanda retrasa", () => {
  const state: FutureReleaseGameState = { baselineDone: true, notifiedThresholdDays: [30, 7, 1], preorderSeen: true, observedPreorderPrice: "35 EUR" };
  const launched = computeFutureReleaseUpdate({ gameName: "G", releaseDate: iso(-1), preorderPrice: null, released: true }, state, NOW);
  assert.deepEqual(launched.notifications, []);
  assert.equal(launched.nextState.preorderSeen, false);
});

test("preorder-price:indisponibil nu este un pret, deci precomanda reala se anunta cand apare", () => {
  const start: FutureReleaseGameState = { baselineDone: false, notifiedThresholdDays: [], preorderSeen: false, observedPreorderPrice: null };
  for (const placeholder of ["indisponibil", "TBA", "-"]) {
    const baseline = computeFutureReleaseUpdate({ gameName: "G", releaseDate: iso(100), preorderPrice: placeholder }, start, NOW);
    assert.equal(baseline.nextState.preorderSeen, false, placeholder);
    const opened = computeFutureReleaseUpdate({ gameName: "G", releaseDate: iso(100), preorderPrice: "59,99€" }, baseline.nextState, NOW);
    assert.deepEqual(opened.notifications, [{ kind: "preorder-available", gameName: "G", price: "59,99€" }]);
  }
});

test("datele scrise romaneste inseamna zi, luna, an", () => {
  const cases: Array<[string, string]> = [
    ["25.12.2026", "2026-12-25"], ["03.04.2027", "2027-04-03"], ["3/4/2027", "2027-04-03"], ["2027-03-14", "2027-03-14"],
    ["05.12.26", "2026-12-05"], ["5 12 2026", "2026-12-05"], ["5. 12. 2026", "2026-12-05"], ["5.12.2026 18:00", "2026-12-05"],
    ["2026.12.05", "2026-12-05"], ["marti 5 mai 2026", "2026-05-05"], ["5th December 2026", "2026-12-05"], ["Dec 5, 2026", "2026-12-05"]
  ];
  for (const [written, expected] of cases) assert.equal(parseReleaseTimestamp(written), Date.parse(expected), written);
  for (const [written, month] of [["12 iunie 2027", 5], ["1 mai 2027", 4], ["5 noiembrie 2026", 10], ["2 ianuarie 2027", 0], ["9 iulie 2027", 6]] as const) {
    assert.equal(new Date(parseReleaseTimestamp(written) ?? Number.NaN).getMonth(), month, written);
  }
  for (const invalid of ["31.02.2027", "12.13.2027", "2027-02-30", "31 iunie 2027", "5 nimic 2027", "decembrie 2026"]) assert.equal(parseReleaseTimestamp(invalid), null, invalid);
});

test("un prag atins tarziu spune zilele ramase, nu pragul", () => {
  const state: FutureReleaseGameState = { baselineDone: true, notifiedThresholdDays: [], preorderSeen: false, observedPreorderPrice: null };
  const { notifications } = computeFutureReleaseUpdate({ gameName: "G", releaseDate: iso(3) }, state, NOW + DAY / 2);
  assert.deepEqual(notifications.map(n => n.kind === "threshold" ? [n.days, n.remainingDays] : n.kind), [[7, 3]]);
});
