"use strict";

export function createInteractionErrorPayload(MessageFlags: { Ephemeral: number }): { content: string; flags: number } {
  return {
    content: "Eroare: Eroare neasteptata la procesarea comenzii.",
    flags: MessageFlags.Ephemeral
  };
}
