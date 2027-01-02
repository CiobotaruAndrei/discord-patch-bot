import type { BotConfig } from "../../config/configTypes.js";
import type { PeriodicCheck } from "../../features/notification-delivery/periodicCheck.js";
import { combineHealthSnapshots } from "./cronHealthWindow.js";
import { assertUniqueCheckLabels, checkSchedules } from "./cronJobRunner.js";
import { computeCronDelay, resolveCronScheduleConfig, type CronScheduleEnv } from "./cronScheduleConfig.js";
import { createScheduleRunner, type ScheduleRunnerDeps } from "./scheduleRunner.js";
import type { CronController } from "./schedulerTypes.js";

interface CronCommands {
  setGlobalCacheTtl: (ms: number) => void;
  periodicChecks: readonly PeriodicCheck[];
}

interface CreateCronControllerDeps extends ScheduleRunnerDeps {
  env: ScheduleRunnerDeps["env"] & CronScheduleEnv;
  commands: CronCommands;
  config: BotConfig;
}

function createCronController(deps: CreateCronControllerDeps): CronController {
  const { logger, env, commands, config } = deps;
  const timing = resolveCronScheduleConfig(config, env, logger);
  assertUniqueCheckLabels(commands.periodicChecks);
  commands.setGlobalCacheTtl(Math.min(30 * 60 * 1000, timing.cronIntervalMs));

  const runners = checkSchedules(commands.periodicChecks).map(schedule => createScheduleRunner(schedule, timing, deps));

  return {
    scheduleNextCron() {
      for (const runner of runners) runner.scheduleNext();
    },
    async runCronCycle() {
      await Promise.all(runners.map(runner => runner.runNow()));
    },
    async stop() {
      await Promise.all(runners.map(runner => runner.stop()));
    },
    getHealthSnapshot: () => combineHealthSnapshots(runners.map(runner => [runner.name, runner.getHealthSnapshot()] as const))
  };
}

export { createCronController, computeCronDelay };
export type { CreateCronControllerDeps };
