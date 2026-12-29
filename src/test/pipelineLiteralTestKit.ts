import type { FutureReleaseGameEntry } from "../features/guild-config/gameListSettingsTypes.js";
import type { PriceAlertRule } from "../features/guild-config/notificationSettingsTypes.js";
import { isRecord, listOf, textsIn } from "../shared/unknownValues.js";
import { valueAt } from "./recordedValuePath.js";

export function appendedLiteral(update: unknown, field: string): unknown {
  return valueAt(update, 0, "$set", field, "$let", "in", "$cond", 1, "$concatArrays", 1, 0, "$literal");
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function moment(value: unknown): Date | string | undefined {
  return value instanceof Date || typeof value === "string" ? value : undefined;
}

function nullable<T>(value: unknown, decode: (raw: unknown) => T | undefined): T | null | undefined {
  return value === null ? null : decode(value);
}

function present<K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } {
  const field: { [P in K]?: V } = {};
  if (value !== undefined) field[key] = value;
  return field;
}

export function futureReleaseEntryOf(value: unknown): FutureReleaseGameEntry | undefined {
  if (!isRecord(value)) return undefined;
  const gameName = text(value.gameName);
  const addedBy = text(value.addedBy);
  const addedAt = moment(value.addedAt);
  if (gameName === undefined || addedBy === undefined || addedAt === undefined) return undefined;
  const thresholds = Array.isArray(value.notifiedThresholdDays) ? listOf(value.notifiedThresholdDays).flatMap(day => finite(day) ?? []) : undefined;
  return {
    gameName,
    addedBy,
    addedAt,
    ...present("releaseDate", text(value.releaseDate)),
    ...present("manualReleaseDate", text(value.manualReleaseDate)),
    ...present("preorderPrice", text(value.preorderPrice)),
    ...present("sourceAppId", text(value.sourceAppId)),
    ...present("baselineDone", typeof value.baselineDone === "boolean" ? value.baselineDone : undefined),
    ...present("notifiedThresholdDays", thresholds),
    ...present("preorderSeen", typeof value.preorderSeen === "boolean" ? value.preorderSeen : undefined),
    ...present("observedPreorderPrice", nullable(value.observedPreorderPrice, text)),
    ...present("stateRevision", finite(value.stateRevision)),
    ...present("lastCheckedAt", nullable(value.lastCheckedAt, moment))
  };
}

export function priceAlertRuleOf(value: unknown): PriceAlertRule | undefined {
  if (!isRecord(value)) return undefined;
  const gameKey = text(value.gameKey);
  const gameName = text(value.gameName);
  const threshold = finite(value.threshold);
  const currency = text(value.currency);
  if (gameKey === undefined || gameName === undefined || threshold === undefined || currency === undefined) return undefined;
  return {
    gameKey,
    gameName,
    threshold,
    currency,
    ...present("appId", text(value.appId)),
    ...present("aliases", Array.isArray(value.aliases) ? textsIn(value.aliases) : undefined),
    ...present("triggeredAt", nullable(value.triggeredAt, moment)),
    ...present("lastObservedPrice", nullable(value.lastObservedPrice, finite)),
    ...present("lastObservedAt", nullable(value.lastObservedAt, moment)),
    ...present("absentCycles", nullable(value.absentCycles, finite))
  };
}
