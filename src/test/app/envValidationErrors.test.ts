import test from "node:test";
import { formatEnvValidationErrors } from "../../shared/env.js";
import assert from "node:assert/strict";


import { z } from "zod";
import { itemAt } from "../itemAt.js";

test("formatEnvValidationErrors: eroare ZodError REALA (zod 4) -> {variable, problem} per camp invalid", () => {
  const schema = z.object({ DISCORD_TOKEN: z.string().min(1), PORT: z.coerce.number().int().positive() });
  let realError: unknown;
  try { schema.parse({ DISCORD_TOKEN: "", PORT: "abc" }); } catch (err) { realError = err; }
  assert.ok(realError, "parse-ul invalid arunca un ZodError real");
  const out = formatEnvValidationErrors(realError);
  const byVar = Object.fromEntries(out.map(p => [p.variable, p.problem]));
  assert.ok("DISCORD_TOKEN" in byVar && "PORT" in byVar, "ambele campuri invalide sunt mapate dupa numele variabilei");
  assert.ok(out.every(p => p.variable && p.problem), "fiecare are variabila + motiv (formatul zod e parsat corect)");
});

test("formatEnvValidationErrors: mapeaza issue-urile zod la {variable, problem} per secret", () => {
  const zodLikeError = {
    issues: [
      { path: ["DISCORD_TOKEN"], message: "DISCORD_TOKEN lipseste" },
      { path: ["DISCORD_CLIENT_ID"], message: "DISCORD_CLIENT_ID lipseste (necesar pentru slash commands)" },
      { path: ["PORT"], message: "PORT trebuie sa fie intre 1 si 65535" }
    ]
  };
  const out = formatEnvValidationErrors(zodLikeError);
  assert.equal(out.length, 3);
  assert.deepEqual(out[0], { variable: "DISCORD_TOKEN", problem: "DISCORD_TOKEN lipseste" });
  assert.equal(itemAt(out, 1).variable, "DISCORD_CLIENT_ID");
  assert.match(itemAt(out, 1).problem, /slash commands/);
  assert.equal(itemAt(out, 2).variable, "PORT");
});

test("formatEnvValidationErrors: issue fara path -> (general)", () => {
  const out = formatEnvValidationErrors({ issues: [{ message: "regula custom incalcata" }] });
  assert.equal(itemAt(out, 0).variable, "(general)");
  assert.equal(itemAt(out, 0).problem, "regula custom incalcata");
});

test("formatEnvValidationErrors: eroare non-zod -> fallback pe mesaj", () => {
  const out = formatEnvValidationErrors(new Error("ceva neasteptat"));
  assert.equal(out.length, 1);
  assert.equal(itemAt(out, 0).variable, "(general)");
  assert.equal(itemAt(out, 0).problem, "ceva neasteptat");
});

test("formatEnvValidationErrors: issue fara mesaj -> text implicit", () => {
  const out = formatEnvValidationErrors({ issues: [{ path: ["MONGO_URI"] }] });
  assert.equal(itemAt(out, 0).variable, "MONGO_URI");
  assert.equal(itemAt(out, 0).problem, "valoare invalida");
});
