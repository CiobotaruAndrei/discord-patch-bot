import type { RuntimeServices, SchedulerCapabilities, Schedulers, SharedRuntimeDeps } from "../appRuntimeContracts.js";

function createSchedulers(deps: SharedRuntimeDeps & SchedulerCapabilities, services: RuntimeServices): Schedulers {
  const { mongoose, performance, crypto, createCronController, createOutboxWorker, errorMessage, errorDetail, commands, mongo } = deps;
  const { logger, env, acquireDbLock, renewDbLock, releaseDbLock, adminAlert, requestContext, getOutboxPaused } = mongo;
  const { client, recorders, lifecycle, config, games } = services;
  const cronController = createCronController({
    mongoose, performance, crypto, logger, env,
    acquireDbLock, renewDbLock, releaseDbLock, commands, adminAlert,
    client, games, config, metrics: recorders.cron, lifecycle, errorMessage, errorDetail, requestContext
  });
  const outboxEnabled = env.NOTIFICATION_OUTBOX_ENABLED;
  const outboxPerJobBudgetMs = env.DISCORD_SEND_RATE_MAX_WAIT_MS + 2000;
  const outboxWorker = createOutboxWorker({
    mongoose, client, logger, env, acquireDbLock, renewDbLock, releaseDbLock,
    drainOutbox: async (drainClient, shouldAbort) => commands.drainOutbox(drainClient, shouldAbort),
    lifecycle, metrics: recorders.outbox, errorMessage, adminAlert, isPaused: () => getOutboxPaused(),
    drainLimit: env.NOTIFICATION_OUTBOX_DRAIN_LIMIT, perJobBudgetMs: outboxPerJobBudgetMs
  });
  return { cronController, outboxWorker, outboxEnabled };
}

export { createSchedulers };

