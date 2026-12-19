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
