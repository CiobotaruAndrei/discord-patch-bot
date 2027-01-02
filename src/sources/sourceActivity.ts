import { dateNow, timeNow } from "../shared/clock.js";
import { errorMessage, UserFacingError } from "../shared/errors.js";
import { msg, type DeferredText } from "../shared/language/botLanguage.js";
import type { LoggerFunction } from "../shared/logging.js";
import { recordOf } from "../shared/unknownValues.js";

export const TRACKED_SOURCES = ["youtube", "steam-dlc", "steam-reviews", "steam-players", "exchange-rates", "epic-server-status", "roblox-server-status"] as const;
export type TrackedSource = typeof TRACKED_SOURCES[number];

export const TRACKED_SOURCE_NAMES: Record<TrackedSource, DeferredText | string> = {
  youtube: "YouTube",
  "steam-dlc": msg("DLC-uri Steam"),
  "steam-reviews": msg("Recenzii Steam"),
  "steam-players": msg("Jucatori Steam"),
  "exchange-rates": msg("Curs valutar"),
  "epic-server-status": msg("Stare servere Epic"),
  "roblox-server-status": msg("Stare servere Roblox")
};

const SAVE_INTERVAL_MS = 60_000;
const LONGEST_FAILURE = 200;
const SILENCE_BEFORE_FAILING_MS = 30 * 60_000;

export interface SourceAnswer {
  source: TrackedSource;
  at: Date;
  failure: string | null;
}

export interface SourceActivity {
  lastAnsweredAt: Date | null;
  lastFailedAt: Date | null;
  lastFailure: string;
}

export type SourceActivities = Partial<Record<TrackedSource, SourceActivity>>;
type SourceActivityState = "never-asked" | "answering" | "last-request-failed" | "failing";
export type ObserveSource = <T>(source: TrackedSource, request: () => Promise<T>, problemOf?: (answer: T) => Error | null) => Promise<T>;

export function sourceActivityState(activity: SourceActivity | undefined): SourceActivityState {
  const answered = activity?.lastAnsweredAt?.getTime() ?? null;
  const failed = activity?.lastFailedAt?.getTime() ?? null;
  if (failed === null) return answered === null ? "never-asked" : "answering";
  if (answered === null) return "failing";
  if (answered >= failed) return "answering";
  return failed - answered > SILENCE_BEFORE_FAILING_MS ? "failing" : "last-request-failed";
}

export function failingSources(activities: SourceActivities): TrackedSource[] {
  return TRACKED_SOURCES.filter(source => sourceActivityState(activities[source]) === "failing");
}

function saysNothingAboutSource(error: unknown): boolean {
  const { code, name, response } = recordOf(error);
  return error instanceof UserFacingError || code === "ERR_CANCELED" || name === "AbortError" || recordOf(response).status === 404;
}

export function createSourceObserver(deps: { save: (answer: SourceAnswer) => Promise<void>; logger: LoggerFunction }): ObserveSource {
  const saved = new Map<TrackedSource, { failed: boolean; at: number }>();

  function remember(source: TrackedSource, failure: string | null): void {
    const previous = saved.get(source);
    const failed = failure !== null;
    if (previous && previous.failed === failed && timeNow() - previous.at < SAVE_INTERVAL_MS) return;
    saved.set(source, { failed, at: timeNow() });
    void deps.save({ source, at: dateNow(), failure: failure?.slice(0, LONGEST_FAILURE) ?? null }).catch((error: unknown) => {
      saved.delete(source);
      deps.logger("WARN", "SOURCE_ACTIVITY", `Nu am putut nota ultimul raspuns al sursei ${source}`, errorMessage(error));
    });
  }

  return async (source, request, problemOf) => {
    try {
      const answer = await request();
      const problem = problemOf?.(answer);
      remember(source, problem ? errorMessage(problem) : null);
      return answer;
    } catch (error) {
      if (!saysNothingAboutSource(error)) remember(source, errorMessage(error));
      throw error;
    }
  };
}
