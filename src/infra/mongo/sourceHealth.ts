"use strict";

import type { CollectionFilter } from "../../shared/collectionQueries.js";
import type { SourceHealthDoc } from "../../sources/sourceHealth.js";

interface CircuitBreakerModelLike {
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"circuitbreakers", Filter>) => { lean: () => Promise<unknown> };
}

type LoadSourceHealth = () => Promise<SourceHealthDoc[]>;

interface SourceHealthContext {
  CircuitBreakerModel: CircuitBreakerModelLike;
}

function toSourceHealthDoc(value: unknown): SourceHealthDoc | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as { _id?: unknown; fails?: unknown; cooldownUntil?: unknown; schemaDriftFails?: unknown };
  if (typeof raw._id !== "string") return null;
  return {
    key: raw._id,
    fails: typeof raw.fails === "number" ? raw.fails : 0,
    cooldownUntil: raw.cooldownUntil instanceof Date || typeof raw.cooldownUntil === "string" ? raw.cooldownUntil : null,
    schemaDriftFails: typeof raw.schemaDriftFails === "number" ? raw.schemaDriftFails : 0
  };
}

export function createSourceHealth(context: SourceHealthContext) {
  const { CircuitBreakerModel } = context;

  const loadSourceHealth: LoadSourceHealth = async () => {
    const raw = await CircuitBreakerModel.find({}).lean();
    return Array.isArray(raw)
      ? raw.map(toSourceHealthDoc).filter((doc) => doc !== null)
      : [];
  };

  return { loadSourceHealth };
}
