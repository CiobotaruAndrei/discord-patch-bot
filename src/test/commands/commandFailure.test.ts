import test from "node:test";
import assert from "node:assert/strict";

import { handledCommandErrorOf } from "../../features/admin-access/commandOutcome.js";
import { commandFailure, reportingFailures } from "../../features/command-routing/commandFailure.js";
import { refusal } from "../../shared/commandReply.js";
import { inLanguage } from "../../shared/language/botLanguage.js";
import { UserFacingError } from "../../shared/errors.js";
import { moduleContext } from "../moduleContextStub.js";
import { requiredText } from "../requiredValues.js";

type Sent = { via: string; payload: unknown };

function received(state: { deferred?: boolean; replied?: boolean; button?: boolean; unreachable?: boolean } = {}) {
  const sent: Sent[] = [];
  const send = (via: string) => async (payload: unknown) => {
    if (state.unreachable) throw new Error("Unknown interaction");
    sent.push({ via, payload });
  };
  const interaction = {
    commandName: "price-alert", options: { getSubcommandGroup: () => null, getSubcommand: () => "add" },
    isChatInputCommand: () => !state.button, isRepliable: () => true, deferred: Boolean(state.deferred), replied: Boolean(state.replied),
    reply: send("reply"), editReply: send("editReply"), followUp: send("followUp")
  };
  return { interaction, sent };
}

async function run(error: unknown, state: Parameters<typeof received>[0] = {}) {
  const { interaction, sent } = received(state);
  const logs: string[][] = [];
  const route = reportingFailures(
    { canHandle: () => true, handle: async () => { throw error; } },
    { MessageFlags: { Ephemeral: 64 }, logger: (level, _context, message, detail) => { logs.push([level, message, requiredText(detail)]); } }
  );
  const outcome = await route.handle(moduleContext(interaction), []);
  const unfinished = handledCommandErrorOf(outcome);
  return { sent, logs, reason: unfinished?.reason, refused: unfinished?.refused };
}

test("o eroare neasteptata ajunge in log cu cauza, iar utilizatorul vede doar ce comanda a esuat", async () => {
  const { sent, logs, reason, refused } = await run(new Error("mongo cazut"));
  assert.deepEqual(sent, [{ via: "reply", payload: { content: "Eroare: comanda `/price-alert add` nu a putut fi dusa la capat. Incearca din nou peste cateva minute.", flags: 64 } }]);
  assert.deepEqual(logs.map(([level, message]) => [level, message]), [["ERROR", "Comanda /price-alert add a esuat"]]);
  assert.match(logs[0]?.[2] ?? "", /mongo cazut/);
  assert.equal(reason, "mongo cazut");
  assert.equal(refused, false);
});

test("o greseala a utilizatorului este explicata fara sa umple logul", async () => {
  const { sent, logs, reason, refused } = await run(refusal("Canalul nu exista."));
  assert.deepEqual(sent, [{ via: "reply", payload: { content: "Eroare: Canalul nu exista.", flags: 64 } }]);
  assert.deepEqual(logs, []);
  assert.equal(reason, "Canalul nu exista.");
  assert.equal(refused, true);
});

test("o eroare explicata de comanda pastreaza codul, cauza si un singur prefix", async () => {
  const { sent, logs, reason } = await run(commandFailure(new Error("timeout"), "Eroare la salvare.", "ERR_SAVE"), { deferred: true });
  assert.deepEqual(sent, [{ via: "editReply", payload: { content: "Eroare la salvare. `[ERR_SAVE]`", embeds: [], components: [] } }]);
  assert.match(logs[0]?.[2] ?? "", /timeout/);
  assert.equal(reason, "timeout");
});

test("mesajul deja pregatit pentru utilizator nu este inlocuit de unul general", () => {
  const explained = new UserFacingError("Numele este folosit.");
  assert.equal(commandFailure(explained, "Eroare la baza de date."), explained);
});

test("un buton sau o comanda care a raspuns deja primeste un mesaj separat, vizibil doar celui care a apasat", async () => {
  const button = await run(new Error("x"), { button: true, deferred: true });
  assert.deepEqual(button.sent, [{ via: "followUp", payload: { content: "Eroare: actiunea nu a putut fi dusa la capat. Incearca din nou peste cateva minute.", flags: 64 } }]);
  assert.equal((await run(new Error("x"), { replied: true })).sent[0]?.via, "followUp");
});

test("cand nici mesajul de eroare nu poate fi trimis, esecul ramane consemnat", async () => {
  const { logs, reason } = await run(new Error("prima"), { unreachable: true });
  assert.deepEqual(logs.map(([level]) => level), ["ERROR", "WARN"]);
  assert.equal(reason, "prima");
});

test("mesajul de eroare este in limba serverului", async () => {
  const { sent } = await inLanguage("en", () => run(new Error("x")));
  assert.match(JSON.stringify(sent), /Error: the `\/price-alert add` command could not be completed/);
});
