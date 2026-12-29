"use strict";

import { isRecord, textOf } from "../../shared/unknownValues.js";

export interface HandledCommandError {
  readonly handledCommandError: true;
  readonly refused: boolean;
  readonly reason: string;
}

function outcome(reason: string, refused: boolean): HandledCommandError {
  return { handledCommandError: true, refused, reason: reason.slice(0, 300) };
}

export function handledCommandError(reason = ""): HandledCommandError {
  return outcome(String(reason), false);
}

export function refusedCommand(reason: string): HandledCommandError {
  return outcome(reason, true);
}

export function handledCommandErrorOf(value: unknown): HandledCommandError | null {
  return isRecord(value) && value.handledCommandError === true ? outcome(textOf(value.reason), value.refused === true) : null;
}
