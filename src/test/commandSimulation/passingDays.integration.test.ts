import test from "node:test";
import assert from "node:assert/strict";

import { timeNow } from "../../shared/clock.js";
import { mongoIsReachable, startCommandSimulation, type CommandSimulation } from "./commandSimulation.js";
import { resolveUser } from "./optionValues.js";
import { NEWS_MARK, createChangingSources } from "./randomNotifications.js";
import { seededRandom } from "./randomCommandsRun.js";
import { SIMULATED_IDS } from "./simulatedGuild.js";

const HOUR_MS = 3_600_000;
const CHECKS_PER_DAY = 4;
const DAYS = 8;
const BANNED_DAYS = 3;
const PAUSED_DAYS = 2;
const ready = mongoIsReachable("discord-patch-bot-itest-passing-days");
let simulation: CommandSimulation | undefined;

const dayInRomania = (): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Bucharest" }).format(timeNow());

test("zilele trec: rezumatul vine o data pe zi, banul temporar si pauza unei comenzi se termina la timp", async t => {
  if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
  const sources = createChangingSources(seededRandom(1));
  const running = await startCommandSimulation("working", { acceleratedTime: true, adaptSources: sources.adapt });
  simulation = running;

  async function run(path: string, values: Record<string, string | number> = {}) {
    const command = running.commands.find(candidate => candidate.path === path);
    assert.ok(command, path);
    const result = await running.run(command, (option, resolved) => option.name === "utilizator" ? resolveUser(running.guild, resolved, SIMULATED_IDS.target) : values[option.name]);
    assert.deepEqual(result.problems, [], path);
    return result;
  }

  await run("start updates");
  await run("start daily-digest", { ora: 9 });
  await running.runPeriodicChecks();
  await run("ban", { motiv: "proba", durata: `${BANNED_DAYS}d` });
  await run("snooze", { command: "latest updates", durata: `${PAUSED_DAYS}d` });
  const startedAt = timeNow();
  assert.deepEqual(running.bannedUsers(), [SIMULATED_IDS.target]);

  const digestsByDay = new Map<string, number>();
  const announced: string[] = [];
  for (let check = 1; check <= DAYS * CHECKS_PER_DAY; check += 1) {
    if (check % CHECKS_PER_DAY === 1) sources.publishUpdate("dbd");
    running.passTime(24 / CHECKS_PER_DAY * HOUR_MS);
    const { activity, problems } = await running.runPeriodicChecks();
    assert.deepEqual(problems, []);
    for (const { message } of activity.messages) {
      const marks = JSON.stringify(message).match(NEWS_MARK) ?? [];
      if (marks.length === 0) continue;
      announced.push(...new Set(marks));
      digestsByDay.set(dayInRomania(), (digestsByDay.get(dayInRomania()) ?? 0) + 1);
    }

    const daysPassed = (timeNow() - startedAt) / (24 * HOUR_MS);
    await running.sweepModeration();
    assert.deepEqual(running.bannedUsers(), daysPassed < BANNED_DAYS ? [SIMULATED_IDS.target] : [], `banul dupa ${daysPassed.toFixed(2)} zile`);
    const { texts } = await run("latest updates");
    assert.equal(texts.some(text => text.includes("pauza")), daysPassed < PAUSED_DAYS, `pauza dupa ${daysPassed.toFixed(2)} zile: ${texts.join(" / ").slice(0, 200)}`);
  }

  assert.deepEqual([...digestsByDay.values()].filter(count => count !== 1), [], "un singur rezumat pe zi");
  assert.ok(digestsByDay.size >= DAYS - 1, `rezumate in ${digestsByDay.size} zile`);
  assert.equal(new Set(announced).size, announced.length, "nicio noutate nu apare in doua rezumate");
  assert.ok(announced.length >= DAYS - 1, `noutati anuntate: ${announced.length}`);
});

test.after(async () => { await simulation?.close(); });
