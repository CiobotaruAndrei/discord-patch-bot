import { tr } from "../../../shared/language/botLanguage.js";
import { asyncMethodOf } from "../../../shared/objectMethods.js";
import { recordOf } from "../../../shared/unknownValues.js";

type WarnLimitBanOutcome = "applied" | "failed" | "not-reached";

export async function applyWarnLimitBan(
  members: unknown,
  userId: string,
  limit: number,
  count: number
): Promise<WarnLimitBanOutcome> {
  if (limit <= 0 || count < limit) return "not-reached";
  const member = await asyncMethodOf(members, "fetch")?.(userId).catch(() => null);
  const ban = asyncMethodOf(members, "ban");
  if (!ban || recordOf(member).bannable === false) return "failed";
  return ban(userId, { reason: tr`Limita de warn-uri atinsa (${limit})` }).then(() => "applied" as const).catch(() => "failed" as const);
}
