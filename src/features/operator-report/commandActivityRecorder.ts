import type { CommandMetricRecorder } from "../../shared/metricRecorderPorts.js";
import type { OperatorActivityStore } from "./operatorActivity.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { createFailureLog } from "../../shared/failureLog.js";

export function createCommandActivityRecorder(
  inMemory: CommandMetricRecorder,
  activity: Pick<OperatorActivityStore, "record">,
  logger: LoggerFunction
): CommandMetricRecorder {
  const failures = createFailureLog(logger, "OPERATOR_REPORT");
  const count = (command: string, counts: "count" | "failures"): void => {
    activity.record({ kind: "command", name: command, title: `/${command}`, counts }).catch(failures.instead("record", undefined));
  };

  return {
    ran: (command, durationMs) => {
      inMemory.ran(command, durationMs);
      count(command, "count");
    },
    errored: command => {
      inMemory.errored(command);
      count(command, "failures");
    }
  };
}
