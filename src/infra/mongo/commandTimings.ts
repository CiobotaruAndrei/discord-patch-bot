import { observeDuration, type DurationHistograms } from "../../shared/durationHistogram.js";
import type { ReportSlowOperation } from "../../shared/slowOperationLog.js";
import { isRecord, recordOf, textOf } from "../../shared/unknownValues.js";

const TIMED_OPERATIONS: ReadonlySet<string> = new Set([
  "find", "aggregate", "count", "distinct", "insert", "update", "delete", "findAndModify", "bulkWrite"
]);
const MAX_STARTED = 5_000;

export interface MongoCommandEvents {
  on: {
    (event: "commandStarted", listener: (event: { requestId: number; commandName: string; command: unknown }) => void): void;
    (event: "commandSucceeded" | "commandFailed", listener: (event: { requestId: number; duration: number }) => void): void;
  };
}

interface MongoCommandTimingsDeps {
  durations: DurationHistograms;
  reportSlow: ReportSlowOperation;
}

function filterFieldsOf(command: Record<string, unknown>): string[] {
  const statements = [command.updates, command.deletes].find(Array.isArray);
  const filter = command.filter ?? command.query ?? recordOf(statements?.[0]).q;
  return isRecord(filter) ? Object.keys(filter) : [];
}

export function attachMongoCommandTimings(client: MongoCommandEvents, { durations, reportSlow }: MongoCommandTimingsDeps): void {
  const started = new Map<number, { key: string; filterFields: string[] }>();

  function finished(event: { requestId: number; duration: number }): void {
    const command = started.get(event.requestId);
    if (!command) return;
    started.delete(event.requestId);
    observeDuration(durations, command.key, event.duration);
    reportSlow("mongo", command.key, event.duration, { campuriFiltru: command.filterFields });
  }

  client.on("commandStarted", event => {
    if (!TIMED_OPERATIONS.has(event.commandName) || started.size >= MAX_STARTED) return;
    const command = recordOf(event.command);
    started.set(event.requestId, {
      key: `${textOf(command[event.commandName]) || "necunoscuta"}.${event.commandName}`,
      filterFields: filterFieldsOf(command)
    });
  });
  client.on("commandSucceeded", finished);
  client.on("commandFailed", finished);
}
