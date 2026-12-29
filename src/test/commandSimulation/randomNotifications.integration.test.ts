import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { mongoIsReachable, startCommandSimulation, type CommandSimulation } from "./commandSimulation.js";
import { createPersonalPriceAlertRepository } from "../../features/personal-alerts/personalPriceAlertRepository.js";
import { upsertPriceAlert } from "../../features/price-alerts/priceAlertRepository.js";
import { SIMULATED_IDS } from "./simulatedGuild.js";
import { seededRandom } from "./randomCommandsRun.js";
import { NEWS_MARK, createChangingSources, runRandomNotifications, type DeliveryQueue } from "./randomNotifications.js";

const SEED = Number(process.env.RANDOM_NOTIFICATIONS_SEED || 6);
const CYCLES = Number(process.env.RANDOM_NOTIFICATIONS_CYCLES || 40);
const ready = mongoIsReachable(`discord-patch-bot-itest-random-notifications-${SEED}`);
let simulation: CommandSimulation | undefined;

test(`fiecare noutate ajunge o singura data, oricum ar cadea sursele, Discord sau baza de date (samanta ${SEED}, ${CYCLES} cicluri)`, async t => {
  if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
  process.env.DISCORD_SEND_DELAY_MS = "0";
  process.env.NOTIFICATION_OUTBOX_ENABLED = String(SEED % 2 === 0);
  process.env.NOTIFICATION_OUTBOX_RECOVERY_VERIFY = "true";
  const sources = createChangingSources(seededRandom(SEED));
  simulation = await startCommandSimulation("working", { acceleratedTime: true, adaptSources: sources.adapt });
  const english = SEED % 4 > 1;
  const { connection } = mongoose;
  const personalAlerts = createPersonalPriceAlertRepository(mongoose.model("PersonalPriceAlert"));
  const queue: DeliveryQueue = {
    async watchPrice(gameName) {
      await personalAlerts.save({ userId: SIMULATED_IDS.member, game: { name: gameName }, threshold: 15, currency: "EUR", language: english ? "en" : "ro" });
      await upsertPriceAlert(mongoose.model("Guild"), SIMULATED_IDS.guild, { gameKey: gameName, gameName, threshold: 15, currency: "EUR" });
    },
    makeDue: () => connection.collection("notificationOutbox").updateMany({}, { $set: { availableAt: new Date(0), lockedUntil: null } }),
    startNextDay: () => connection.collection("guilds").updateMany({}, { $set: { digestLastSentDay: null } }),
    async abandonedMarks() {
      const [letters, jobs] = await Promise.all([
        connection.collection("guildDeadLetters").find({}).toArray(),
        connection.collection("notificationOutbox").find({ status: "dead-lettered" }).toArray()
      ]);
      return [...letters, ...jobs].flatMap(document => JSON.stringify(document).match(NEWS_MARK) ?? []);
    }
  };
  assert.deepEqual(await runRandomNotifications(simulation, sources, { seed: SEED, cycles: CYCLES, queue, daily: SEED % 3 === 0, english }), []);
});

test.after(async () => { await simulation?.close(); });
