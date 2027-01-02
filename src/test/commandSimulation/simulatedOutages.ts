import { mock } from "node:test";
import mongoose from "mongoose";

import { neverAnswered, processStopped, stopsAfterThisChange } from "./simulatedProcess.js";
import type { SimulatedFailure } from "./simulatedDiscordApi.js";

export type OutageKind = "baza de date" | "erori Discord" | "limitari Discord" | "oprire brusca";

export interface SimulatedOutages {
  during: (kind: OutageKind, work: () => Promise<unknown>) => Promise<void>;
  pause: () => void;
}

const DATABASE_OPERATIONS = ["findOne", "find", "updateOne", "updateMany", "findOneAndUpdate", "deleteMany", "insertOne", "deleteOne", "bulkWrite"] as const;
const READS: ReadonlySet<string> = new Set(["findOne", "find"]);
const LOST_DATABASE_SHARE = 0.15;
const LOST_ANSWER_SHARE = 0.5;
const REFUSED_PATH_SHARE = 0.25;
const LIMITED_REQUEST_SHARE = 0.2;
const OPERATIONS_BEFORE_STOP = 260;
const RETRY_AFTER_SECONDS = 0.02;

const STOPPED = "botul simulat s-a oprit brusc";

function unansweredCursor(cursor: unknown): unknown {
  if (cursor instanceof mongoose.mongo.FindCursor) {
    for (const name of ["toArray", "next"] as const) mock.method(cursor, name, neverAnswered);
  }
  return cursor;
}

export function createSimulatedOutages(
  random: () => number,
  failRequests: (choose: ((path: string) => SimulatedFailure | null) | null) => void
): SimulatedOutages {
  let databaseLost = false;
  let operationsLeft: number | null = null;
  for (const name of DATABASE_OPERATIONS) {
    const original: unknown = Reflect.get(mongoose.mongo.Collection.prototype, name);
    if (typeof original !== "function") throw new Error(`Operatia Mongo ${name} nu exista.`);
    mock.method(mongoose.mongo.Collection.prototype, name, function interrupted(this: unknown, ...args: unknown[]): unknown {
      if (processStopped()) {
        return name === "find" ? unansweredCursor(Reflect.apply(original, this, args)) : neverAnswered();
      }
      if (operationsLeft !== null && operationsLeft-- <= 0) {
        if (name === "find") throw new Error(STOPPED);
        return Promise.reject(new Error(STOPPED));
      }
      const lost = databaseLost && random() < LOST_DATABASE_SHARE;
      if (!lost) {
        const answer: unknown = Reflect.apply(original, this, args);
        return READS.has(name) ? answer : Promise.resolve(answer).then(result => stopsAfterThisChange() ? neverAnswered() : result);
      }
      const failure = new mongoose.mongo.MongoServerError({ message: "baza de date simulata nu raspunde", code: 11600 });
      if (name === "find") {
        const cursor: unknown = Reflect.apply(original, this, args);
        if (cursor instanceof mongoose.mongo.FindCursor) mock.method(cursor, "toArray", async () => { throw failure; });
        return cursor;
      }
      if (READS.has(name) || random() >= LOST_ANSWER_SHARE) return Promise.reject(failure);
      const applied: unknown = Reflect.apply(original, this, args);
      return Promise.resolve(applied).then(() => { throw failure; });
    });
  }

  function refusals(): (path: string) => SimulatedFailure | null {
    const refused = new Map<string, boolean>();
    return path => {
      const known = refused.get(path) ?? random() < REFUSED_PATH_SHARE;
      refused.set(path, known);
      return known ? { status: 503, code: 0, message: "Service Unavailable" } : null;
    };
  }

  function refusedOnceStopped(): SimulatedFailure | null {
    return operationsLeft !== null && operationsLeft < 0 ? { status: 400, code: 0, message: STOPPED } : null;
  }

  const limits = (): SimulatedFailure | null => random() < LIMITED_REQUEST_SHARE
    ? { status: 429, code: 0, message: "You are being rate limited.", retryAfterSeconds: RETRY_AFTER_SECONDS }
    : null;

  function pause(): void {
    databaseLost = false;
    operationsLeft = null;
    failRequests(null);
  }

  return {
    pause,
    async during(kind, work) {
      databaseLost = kind === "baza de date";
      if (kind === "oprire brusca") {
        operationsLeft = Math.floor(random() * OPERATIONS_BEFORE_STOP);
        failRequests(refusedOnceStopped);
      } else if (!databaseLost) failRequests(kind === "erori Discord" ? refusals() : limits);
      try {
        await work();
      } finally {
        pause();
      }
    }
  };
}
