import test from "node:test";
import assert from "node:assert/strict";

import { createReturningMemberTimeoutRuntime } from "../../features/moderation/returningMemberTimeout.js";
import { moderationCaseStore } from "../moderationCaseStore.js";

const NOW = Date.parse("2026-12-28T10:00:00Z");
const EXPIRES = NOW + 3_600_000;

const newerRecord = { userId: "u1", username: "Ana", moderatorId: "m1", appliedAt: new Date(NOW - 30_000), expiresAt: new Date(EXPIRES + 30_000), reason: "din nou" };
const noDocument = { findOne: async () => null, findOneAndUpdate: async () => null, updateOne: async () => ({ modifiedCount: 0 }) };

async function comeBack(options: { until?: number | null; appealStatus?: string; sanction?: string; fails?: boolean; newer?: "timeout" | "mute" } = {}) {
  const lifted: unknown[] = [];
  const alerts: string[] = [];
  const runtime = createReturningMemberTimeoutRuntime({
    ModerationCaseModel: moderationCaseStore([{
      _id: "c1", guildId: "g1", guildName: "Server", userId: "u1", sanction: options.sanction ?? "timeout", reason: "",
      appliedAt: new Date(NOW - 60_000), expiresAt: new Date(EXPIRES), appealStatus: options.appealStatus ?? "accepted"
    }]),
    GuildModel: noDocument,
    GuildModerationModel: { ...noDocument, findOne: async () => options.newer ? { [options.newer === "mute" ? "moderationMutes" : "moderationTimeouts"]: [newerRecord] } : null },
    logger: () => undefined,
    adminAlert: async kind => { alerts.push(kind); },
    now: () => NOW
  });
  await runtime.handleGuildMemberAdd({
    guild: { id: "g1" },
    user: { id: "u1" },
    communicationDisabledUntilTimestamp: options.until === undefined ? EXPIRES + 300 : options.until,
    timeout: async (duration: number | null) => {
      if (options.fails) throw new Error("Missing Permissions");
      lifted.push(duration);
    }
  });
  return { lifted, alerts };
}

test("membrul revenit scapa de timeout-ul a carui contestatie a fost acceptata", async () => {
  assert.deepEqual((await comeBack()).lifted, [null]);
  assert.deepEqual((await comeBack({ sanction: "mute" })).lifted, [null]);
});

test("ramane timeout-ul necontestat, respins sau dat ulterior", async () => {
  assert.deepEqual((await comeBack({ appealStatus: "rejected" })).lifted, []);
  assert.deepEqual((await comeBack({ appealStatus: "pending" })).lifted, []);
  assert.deepEqual((await comeBack({ until: EXPIRES + 600_000 })).lifted, []);
  assert.deepEqual((await comeBack({ until: null })).lifted, []);
});

test("ramane o sanctiune noua, data la cateva secunde dupa cea contestata si cu aceeasi durata", async () => {
  assert.deepEqual((await comeBack({ newer: "timeout", until: EXPIRES + 30_000 })).lifted, []);
  assert.deepEqual((await comeBack({ newer: "mute", until: EXPIRES + 30_000 })).lifted, []);
});

test("adminii afla cand timeout-ul contestat nu poate fi ridicat", async () => {
  assert.deepEqual((await comeBack({ fails: true })).alerts, ["moderation:appealed-timeout"]);
});
