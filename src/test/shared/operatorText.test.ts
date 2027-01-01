import test from "node:test";
import assert from "node:assert/strict";

import { createLogging } from "../../shared/logging.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { operatorLanguage, operatorText, technicalText } from "../../shared/language/operatorText.js";
import { inLanguage } from "../../shared/language/botLanguage.js";
import { auditDetailText, auditResultText } from "../../features/admin-records/auditLogDetailText.js";
import { requiredText } from "../requiredValues.js";

function withOperatorLanguage<Result>(language: string | undefined, run: () => Result): Result {
  const before = process.env.BOT_OPERATOR_LANGUAGE;
  if (language === undefined) delete process.env.BOT_OPERATOR_LANGUAGE;
  else process.env.BOT_OPERATOR_LANGUAGE = language;
  try {
    return run();
  } finally {
    if (before === undefined) delete process.env.BOT_OPERATOR_LANGUAGE;
    else process.env.BOT_OPERATOR_LANGUAGE = before;
  }
}

function loggedLine(run: (logger: ReturnType<typeof createLogging>["logger"]) => void): string {
  const original = console.error;
  const lines: string[] = [];
  console.error = (line: unknown) => { lines.push(requiredText(line)); };
  try {
    run(createLogging({ AsyncLocalStorage }).logger);
  } finally {
    console.error = original;
  }
  return lines.join("\n");
}

test("logurile raman in romana fara setare si trec in engleza cu BOT_OPERATOR_LANGUAGE=en", () => {
  const write = () => loggedLine(logger => logger("ERROR", "MONGO", "Migrarea #7 (rute) a esuat", new Error("Baza de date nu este conectata")));
  const romanian = withOperatorLanguage(undefined, write);
  assert.match(romanian, /Migrarea #7 \(rute\) a esuat/);
  assert.match(romanian, /Baza de date nu este conectata/);
  const english = withOperatorLanguage(" EN ", write);
  assert.match(english, /Migration #7 \(rute\) failed/);
  assert.match(english, /The database is not connected/);
  assert.doesNotMatch(english, /Migrarea|Baza de date/);
});

test("limba logurilor nu depinde de limba serverului pentru care ruleaza codul", () => {
  assert.equal(withOperatorLanguage("en", () => inLanguage("ro", () => operatorText("Eroare MongoDB"))), "MongoDB error");
  assert.equal(withOperatorLanguage("ro", () => inLanguage("en", () => operatorText("Eroare MongoDB"))), "Eroare MongoDB");
  assert.equal(withOperatorLanguage("franceza", operatorLanguage), "ro");
});

test("textele necunoscute si valorile goale nu se strica", () => {
  withOperatorLanguage("en", () => {
    assert.equal(operatorText("connect ECONNREFUSED 127.0.0.1:27017"), "connect ECONNREFUSED 127.0.0.1:27017");
    assert.equal(operatorText("Drain outbox: 1 trimise, 0 reincercate, 0 dead-letter, 2 ramase in coada"), "Outbox drain: 1 sent, 0 retried, 0 dead-letter, 2 left in the queue");
    const long = "a: ".repeat(5_000);
    assert.equal(operatorText(long), long);
  });
  assert.equal(inLanguage("en", () => technicalText("#3: Baza de date nu este conectata")), "#3: The database is not connected");
});

test("/audit-log arata rezultatul si detaliile in limba serverului", () => {
  const details = "tip=channel; resursa=77; revenire=restore:confirmata";
  assert.equal(auditDetailText(details), details);
  assert.equal(inLanguage("en", () => auditDetailText(details)), "type=channel; resource=77; revert=restore:confirmed");
  assert.equal(inLanguage("en", () => auditDetailText("role=nu e voie (5); actor=necunoscut")), "role=nu e voie (5); actor=unknown");
  assert.equal(
    inLanguage("en", () => auditDetailText("roleId=123; roleName=tip; removed=Administrator")),
    "roleId=123; roleName=tip; removed=Administrator",
    "numele dat de oameni nu se traduce"
  );
  assert.equal(inLanguage("en", () => auditDetailText("sanctiune=aplicata; retrase=2")), "sanction=applied; removed=2");
  assert.equal(inLanguage("en", () => auditDetailText("actor=necunoscut; tinta=x; pana la 2027-01-01T00:00:00.000Z")), "actor=unknown; target=x; until 2027-01-01T00:00:00.000Z");
  assert.equal(auditDetailText("Saved backup zilnic"), "Backup salvat zilnic");
  assert.equal(auditResultText("Access denied."), "acces refuzat");
  assert.equal(inLanguage("en", () => auditResultText("Access denied.")), "access denied");
});
