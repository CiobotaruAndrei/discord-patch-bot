import type { GameConfig } from "../../config/configTypes.js";
import type { NotificationDiscordClient } from "../../features/notification-delivery/outboundChannel.js";

type ShouldAbort = () => boolean;

export interface CronCommandsForJobs {
  checkForUpdates(client: unknown, games: readonly GameConfig[], shouldAbort: ShouldAbort): Promise<void>;
  checkForDiscounts(client: unknown, shouldAbort: ShouldAbort): Promise<void>;
  checkForDlcs(client: unknown, games: readonly GameConfig[], shouldAbort: ShouldAbort): Promise<void>;
  checkForFutureReleases(client: unknown, shouldAbort: ShouldAbort): Promise<void>;
  checkForDailyDigests(client: unknown, games: readonly GameConfig[], shouldAbort: ShouldAbort): Promise<void>;
  checkForPersonalPriceAlerts(client: unknown, shouldAbort: ShouldAbort): Promise<void>;
  checkForYouTube(client: unknown, shouldAbort: ShouldAbort): Promise<void>;
  refreshPlayerCountSnapshots(games: readonly GameConfig[], shouldAbort: ShouldAbort, client?: NotificationDiscordClient): Promise<unknown>;
  refreshReviewTrendSnapshots(games: readonly GameConfig[], shouldAbort: ShouldAbort): Promise<unknown>;
}

interface CronNotificationClient {
  user?: { id?: string } | null;
  channels?: NotificationDiscordClient["channels"];
}

export interface CronJob {
  label: string;
  run: Promise<unknown>;
}

export interface CronJobFailure {
  label: string;
  reason: unknown;
}

export function buildCronCycleJobs(
  commands: CronCommandsForJobs,
  client: CronNotificationClient,
  games: readonly GameConfig[],
  shedDiscounts: boolean,
  shouldAbort: ShouldAbort
): CronJob[] {
  const queueCollectors = [
    { label: "checkForUpdates", run: commands.checkForUpdates(client, games, shouldAbort) },
    ...(shedDiscounts ? [] : [{ label: "checkForDiscounts", run: commands.checkForDiscounts(client, shouldAbort) }])
  ];
  const queuesSettled = Promise.allSettled(queueCollectors.map(job => job.run));
  return [
    ...queueCollectors,
    { label: "checkForDlcs", run: commands.checkForDlcs(client, games, shouldAbort) },
    { label: "checkForFutureReleases", run: commands.checkForFutureReleases(client, shouldAbort) },
    { label: "checkForDailyDigests", run: queuesSettled.then(() => commands.checkForDailyDigests(client, games, shouldAbort)) },
    ...(shedDiscounts ? [] : [{ label: "checkForPersonalPriceAlerts", run: queuesSettled.then(() => commands.checkForPersonalPriceAlerts(client, shouldAbort)) }]),
    { label: "checkForYouTube", run: commands.checkForYouTube(client, shouldAbort) },
    { label: "refreshPlayerCountSnapshots", run: commands.refreshPlayerCountSnapshots(games, shouldAbort, client.channels ? { user: client.user, channels: client.channels } : undefined) },
    { label: "refreshReviewTrendSnapshots", run: commands.refreshReviewTrendSnapshots(games, shouldAbort) }
  ];
}

export async function runCronJobs(jobs: CronJob[], onFinished: (label: string) => void): Promise<CronJobFailure[]> {
  const settled = await Promise.allSettled(jobs.map(job => job.run.finally(() => onFinished(job.label))));
  const failures: CronJobFailure[] = [];
  settled.forEach((result, index) => {
    if (result.status === "rejected") failures.push({ label: jobs[index].label, reason: result.reason });
  });
  return failures;
}
