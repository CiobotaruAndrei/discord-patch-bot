"use strict";

import { tr } from "../../shared/language/botLanguage.js";

export function createInteractionErrorPayload(MessageFlags: { Ephemeral: number }): { content: string; flags: number } {
  return {
    content: tr`Eroare neasteptata la procesarea comenzii.`,
    flags: MessageFlags.Ephemeral
  };
}
