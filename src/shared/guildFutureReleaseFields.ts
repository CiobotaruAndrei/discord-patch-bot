export const FUTURE_RELEASE_FIELDS = [
  "futureReleaseGames",
  "futureReleaseSubscribed",
  "futureReleaseChannelId",
  "futureReleaseInitializing",
  "futureReleaseActivationId"
] as const;

export type FutureReleaseField = (typeof FUTURE_RELEASE_FIELDS)[number];
