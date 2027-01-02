import { type DeferredText, msg } from "../../../shared/language/botLanguage.js";

export const CONFIDENCE_LABELS: Record<"low" | "medium" | "high", DeferredText> = {
  low: msg("mica"),
  medium: msg("medie"),
  high: msg("mare")
};
