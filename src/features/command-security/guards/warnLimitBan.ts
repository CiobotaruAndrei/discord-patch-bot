import { tr } from "../../../shared/language/botLanguage.js";
import { asyncMethodOf } from "../../../shared/objectMethods.js";
import { recordOf } from "../../../shared/unknownValues.js";

export type WarnLimitBanOutcome = "applied" | "failed" | "not-reached";

export async function applyWarnLimitBan(
  members: unknown,
  userId: string,
  limit: number,
  count: number,
  announced: (reason: string, ban: () => Promise<unknown>) => Promise<unknown>
): Promise<WarnLimitBanOutcome> {
  if (limit <= 0 || count < limit) return "not-reached";
  const member = await asyncMethodOf(members, "fetch")?.(userId).catch(() => null);
  const ban = asyncMethodOf(members, "ban");
  if (!ban || recordOf(member).bannable === false) return "failed";
  const reason = tr`Limita de warn-uri atinsa (${limit})`;
  return announced(reason, () => ban(userId, { reason })).then(() => "applied" as const).catch(() => "failed" as const);
}
