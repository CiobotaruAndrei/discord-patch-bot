"use strict";

import { isRecord, textOf } from "../../../shared/unknownValues.js";

export interface HandledCommandError {
  readonly handledCommandError: true;
  readonly reason: string;
}

export function handledCommandError(reason = ""): HandledCommandError {
  return { handledCommandError: true, reason: String(reason).slice(0, 300) };
}

export function handledCommandErrorOf(value: unknown): HandledCommandError | null {
  return isRecord(value) && value.handledCommandError === true ? handledCommandError(textOf(value.reason)) : null;
}

export function isHandledCommandError(value: unknown): boolean {
  return handledCommandErrorOf(value) !== null;
}

export function outcomeFailure(outcome: { readonly kind: string; readonly error?: unknown }): unknown {
  if (outcome.kind === "diverged") return "Discord si baza de date au ramas cu stari diferite";
  return outcome.error;
}
