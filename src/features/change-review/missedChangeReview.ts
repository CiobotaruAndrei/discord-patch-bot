import { createFailureLog } from "../../shared/failureLog.js";
import { timeNow } from "../../shared/clock.js";
import { errorMessage } from "../../shared/errors.js";
import type { GuildLanguageRunner } from "../../shared/language/guildLanguage.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { readGuardState, type GuardSituationReader } from "../moderation-guard/guardedChangeReview.js";
import type { ReviewCoverage } from "./reviewCoverage.js";

const LIVE_REVIEW_MS = 60_000;
const LATE_AUDIT_MS = 60_000;
const LONGEST_LOOK_BACK_MS = 7 * 24 * 60 * 60_000;

type StateReview = (guildId: string, since: number) => Promise<boolean>;

interface MissedChangeReviewDeps {
  coverage: ReviewCoverage;
  guard: GuardSituationReader;
  guildLanguages: Pick<GuildLanguageRunner, "runLoaded">;
  readyGuildIds: () => readonly string[];
  structure: (guildId: string, since: number, until: number) => Promise<boolean>;
  state: readonly StateReview[];
  followUnguarded: StateReview;
  retryUnfinished: ReadonlyArray<(guildId: string) => Promise<boolean>>;
  forgetSanctions: (guildId: string) => Promise<void>;
  logger: LoggerFunction;
}

export interface MissedChangeReview {
  begin: (guildId: string) => Promise<void>;
  reviewAll: () => Promise<void>;
}

export function createMissedChangeReview(deps: MissedChangeReviewDeps): MissedChangeReview {
  const { coverage } = deps;
  const failures = createFailureLog(deps.logger, "CHANGE_REVIEW");

  async function attempt(guildId: string, review: () => Promise<boolean>): Promise<boolean> {
    try {
      return await review();
    } catch (error: unknown) {
      deps.logger("WARN", "CHANGE_REVIEW", "Verificarea schimbarilor ratate nu s-a terminat; se reia la urmatorul ciclu", { guildId, error: errorMessage(error) });
      return false;
    }
  }

  async function reviewGuild(guildId: string): Promise<boolean> {
    const startedAt = timeNow();
    const { mode } = await readGuardState(deps.guard, guildId, failures);
    if (mode === "unreadable") return false;
    if (mode === "off") {
      await coverage.forget(guildId);
      await deps.forgetSanctions(guildId);
      return deps.followUnguarded(guildId, startedAt);
    }
    for (const retry of deps.retryUnfinished) await attempt(guildId, () => retry(guildId));
    const covered = await coverage.read(guildId);
    if (!covered) {
      await coverage.begin(guildId);
      return true;
    }
    if (mode === "raid") {
      await coverage.begin(guildId, new Date(startedAt));
      return true;
    }
    const oldest = startedAt - LONGEST_LOOK_BACK_MS;
    const guardedSince = Math.max(covered.guardedSince.getTime(), oldest);
    const until = startedAt - LIVE_REVIEW_MS;
    let complete = await attempt(guildId, () => deps.structure(guildId, Math.max(covered.reviewedUntil.getTime(), oldest), until));
    for (const review of deps.state) complete = await attempt(guildId, () => review(guildId, guardedSince)) && complete;
    if (complete) await coverage.advance(guildId, new Date(until - LATE_AUDIT_MS));
    return complete;
  }

  return {
    async begin(guildId) {
      await attempt(guildId, () => coverage.begin(guildId).then(() => true));
    },
    async reviewAll() {
      for (const guildId of deps.readyGuildIds()) {
        await attempt(guildId, () => deps.guildLanguages.runLoaded(guildId, () => reviewGuild(guildId)));
      }
    }
  };
}
