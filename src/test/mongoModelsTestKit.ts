import mongoose from "mongoose";
import attachMongoModels from "../infra/mongo/models.js";
import { createGuildSettingsEventBus } from "../infra/mongo/guildSettingsEventBus.js";
import attachDomain from "../shared/domain.js";
import { testRuntimeEnv } from "./runtimeEnvTestKit.js";

export type TestMongoModels = ReturnType<typeof attachMongoModels.buildFrom>;

let builtModels: TestMongoModels | null = null;

export function testMongoModels(envOverrides: Parameters<typeof testRuntimeEnv>[0] = {}): TestMongoModels {
  builtModels ??= attachMongoModels.buildFrom({
    mongoose,
    guildSettingsBus: createGuildSettingsEventBus(),
    SUPPORTED_CURRENCIES: attachDomain.buildFrom({}).SUPPORTED_CURRENCIES,
    DEFAULT_CURRENCY: "USD",
    ONE_DAY_MS: 86_400_000,
    env: testRuntimeEnv({
      GUILD_SEEN_DISCOUNT_TTL_DAYS: 60,
      GUILD_AUDIT_LOG_TTL_DAYS: 180,
      NOTIFICATION_OUTBOX_SENT_TTL_HOURS: 24,
      NOTIFICATION_HISTORY_TTL_DAYS: 30,
      FEEDBACK_REPORT_TTL_DAYS: 90,
      NOTIFICATION_DEAD_LETTER_REPLAY_TTL_DAYS: 7,
      ...envOverrides
    })
  });
  return builtModels;
}
