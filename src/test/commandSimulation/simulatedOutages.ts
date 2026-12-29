import { mock } from "node:test";
import mongoose from "mongoose";

import { neverAnswered, processStopped } from "./simulatedProcess.js";
import type { SimulatedFailure } from "./simulatedDiscordApi.js";

export type OutageKind = "baza de date" | "erori Discord" | "limitari Discord";

export interface SimulatedOutages {
  during(kind: OutageKind, work: () => Promise<unknown>): Promise<void>;
}

const DATABASE_OPERATIONS = ["findOne", "find", "updateOne", "updateMany", "findOneAndUpdate", "insertOne", "deleteOne"] as const;
const LOST_DATABASE_SHARE = 0.15;
const REFUSED_PATH_SHARE = 0.25;
const LIMITED_REQUEST_SHARE = 0.2;
const RETRY_AFTER_SECONDS = 0.02;

export function createSimulatedOutages(
  random: () => number,
  failRequests: (choose: ((path: string) => SimulatedFailure | null) | null) => void
): SimulatedOutages {
  let databaseLost = false;
  for (const name of DATABASE_OPERATIONS) {
    const original: unknown = Reflect.get(mongoose.mongo.Collection.prototype, name);
    if (typeof original !== "function") throw new Error(`Operatia Mongo ${name} nu exista.`);
    mock.method(mongoose.mongo.Collection.prototype, name, function interrupted(this: unknown, ...args: unknown[]): unknown {
      if (processStopped()) {
        if (name === "find") throw new Error("Procesul simulat s-a oprit.");
        return neverAnswered();
      }
      if (databaseLost && random() < LOST_DATABASE_SHARE) throw new mongoose.mongo.MongoServerError({ message: "baza de date simulata nu raspunde", code: 11600 });
      return Reflect.apply(original, this, args);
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

  const limits = (): SimulatedFailure | null => random() < LIMITED_REQUEST_SHARE
    ? { status: 429, code: 0, message: "You are being rate limited.", retryAfterSeconds: RETRY_AFTER_SECONDS }
    : null;

  return {
    async during(kind, work) {
      databaseLost = kind === "baza de date";
      if (!databaseLost) failRequests(kind === "erori Discord" ? refusals() : limits);
      try {
        await work();
      } finally {
        databaseLost = false;
        failRequests(null);
      }
    }
  };
}
