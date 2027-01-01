import test from "node:test";
import assert from "node:assert/strict";
import { AuditLogEvent } from "discord.js";

import { AUTHOR_RETRY_DELAYS_MS, findChangeAuthor } from "../../shared/changeAuthor.js";
import { itemAt } from "../itemAt.js";

const EVENT_TIME = Date.parse("2026-12-29T12:00:00.000Z");
const BOT = "bot-propriu";

interface LoggedChange {
  by: string | null;
  at: number;
  target?: string;
}

function setup(pages: ReadonlyArray<readonly LoggedChange[] | Error>) {
  const waits: number[] = [];
  const failures: unknown[] = [];
  let requests = 0;
  const guild = {
    id: "g1",
    members: { me: { id: BOT } },
    fetchAuditLogs: async () => {
      const page = itemAt(pages, Math.min(requests, pages.length - 1));
      requests += 1;
      if (page instanceof Error) throw page;
      return {
        entries: page.map((change, index) => ({
          id: `e${index}`,
          executor: change.by ? { id: change.by } : null,
          target: { id: change.target ?? "c1" },
          createdTimestamp: EVENT_TIME + change.at
        }))
      };
    }
  };
  const find = (isAlreadyKnown?: () => boolean) => findChangeAuthor({
    guild,
    types: [AuditLogEvent.ChannelUpdate],
    eventTime: EVENT_TIME,
    concerns: entry => entry.targetId === "c1",
    wait: async ms => { waits.push(ms); },
    ...(isAlreadyKnown ? { isAlreadyKnown } : {}),
    reportFailure: error => { failures.push(error); }
  }).then(author => author?.executorId ?? null);
  return { find, waits, failures, requestCount: () => requests };
}

test("autorul este cel mai apropiat de moment, numai pentru resursa cautata", async () => {
  const { find } = setup([[{ by: "vechi", at: -30_000 }, { by: "autor", at: -300 }, { by: "altul", at: 0, target: "c2" }]]);
  assert.equal(await find(), "autor");
});

test("doi oameni care au lucrat aproape in acelasi timp nu sunt invinuiti", async () => {
  assert.equal(await setup([[{ by: "unu", at: -100 }, { by: "doi", at: -1_900 }]]).find(), null);
  assert.equal(await setup([[{ by: "unu", at: -100 }, { by: "doi", at: -2_200 }]]).find(), "unu");
});

test("corectia botului dinaintea unei noi abateri nu il ascunde pe cel care repeta", async () => {
  assert.equal(await setup([[{ by: "atacator", at: 0 }, { by: BOT, at: -500 }]]).find(), "atacator");
  assert.equal(await setup([[{ by: "om", at: -900 }, { by: BOT, at: 0 }]]).find(), null);
});

test("o intrare intarziata este asteptata cu aceleasi pauze peste tot", async () => {
  const late = setup([[], [{ by: null, at: 0 }], [{ by: "intarziat", at: -100 }]]);
  assert.equal(await late.find(), "intarziat");
  assert.deepEqual(late.waits, [1_000, 2_000]);

  const missing = setup([[]]);
  assert.equal(await missing.find(), null);
  assert.equal(missing.requestCount(), AUTHOR_RETRY_DELAYS_MS.length);
});

test("o intrare din afara ferestrei nu spune cine a facut modificarea de acum", async () => {
  assert.equal(await setup([[{ by: "vechi", at: -61_000 }]]).find(), null);
});

test("fara dreptul de a citi jurnalul nu se mai insista, iar o eroare trecatoare se reincearca", async () => {
  const forbidden = setup([Object.assign(new Error("Missing Permissions"), { code: 50013 })]);
  assert.equal(await forbidden.find(), null);
  assert.equal(forbidden.requestCount(), 1);
  assert.equal(forbidden.failures.length, 1);

  const flaky = setup([new Error("timeout"), [{ by: "autor", at: 0 }]]);
  assert.equal(await flaky.find(), "autor");
});

test("cand se afla intre timp ca modificarea este a botului, cautarea se opreste", async () => {
  const known = setup([[]]);
  let checks = 0;
  assert.equal(await known.find(() => { checks += 1; return checks > 1; }), null);
  assert.equal(known.requestCount(), 1);
});
