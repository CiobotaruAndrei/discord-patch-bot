import { tr } from "../../shared/language/botLanguage.js";
import type { createSanctionNotice, MemberNotice } from "./sanctionNotice.js";

export type WarnLimitBanOutcome = "applied" | "failed" | "skipped" | "not-reached";

interface SavedWarning {
  warningId: string;
  reason: string | undefined;
  appliedAt: Date;
  count: number;
  limit: number;
}

interface WarnLimitBanDeps extends ReturnType<typeof createSanctionNotice> {
  canBan: () => boolean | Promise<boolean>;
  ban: (reason: string) => Promise<unknown>;
  reportFailedAutoBan: (error: unknown) => void;
}

async function banAtLimit({ limit, count, appliedAt }: SavedWarning, deps: WarnLimitBanDeps): Promise<{ autoBan: WarnLimitBanOutcome; memberNotice?: MemberNotice }> {
  if (limit <= 0 || count < limit) return { autoBan: "not-reached" };
  try {
    if (!(await deps.canBan())) return { autoBan: "skipped" };
    const reason = tr`Limita de warn-uri atinsa (${limit})`;
    return { autoBan: "applied", memberNotice: await deps.removeAnnounced({ sanction: "ban", reason, appliedAt, expiresAt: null }, () => deps.ban(reason)) };
  } catch (error: unknown) {
    deps.reportFailedAutoBan(error);
    return { autoBan: "failed" };
  }
}

export async function announceWarningOrBan(warning: SavedWarning, deps: WarnLimitBanDeps): Promise<{ autoBan: WarnLimitBanOutcome; memberNotice: MemberNotice }> {
  const { autoBan, memberNotice } = await banAtLimit(warning, deps);
  const { warningId, reason, appliedAt, count } = warning;
  return {
    autoBan,
    memberNotice: memberNotice ?? await deps.announceApplied({ sanction: "warn", reason, appliedAt, expiresAt: null, warningId, warningCount: count })
  };
}
