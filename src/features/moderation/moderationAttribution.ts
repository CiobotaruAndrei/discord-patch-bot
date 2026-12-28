"use strict";

import { tr } from "../../shared/language/botLanguage.js";

const AUDIT_REASON_LIMIT = 512;
const ATTRIBUTION = / \| moderator (\d{17,20})$/;

export function attributeReason(reason: string | undefined, moderatorId: string): string | undefined {
  if (!moderatorId) return reason;
  const suffix = ` | moderator ${moderatorId}`;
  const text = reason?.trim() || tr`fara motiv text`;
  return `${text.slice(0, AUDIT_REASON_LIMIT - suffix.length)}${suffix}`;
}

export function attributedModerator(reason: string | null | undefined): string | null {
  return ATTRIBUTION.exec(reason ?? "")?.[1] ?? null;
}
