import { type DeferredText, msg } from "../../../shared/language/botLanguage.js";
import type { ChannelLockOutcome } from "../../channel-lock/channelLockUseCase.js";

export const PERMISSION_STATE_LABELS: Record<Extract<ChannelLockOutcome, { kind: "diverged" }>["previous"], DeferredText> = {
  allow: msg("permis"),
  deny: msg("interzis"),
  inherit: msg("neutru (mostenit)")
};
