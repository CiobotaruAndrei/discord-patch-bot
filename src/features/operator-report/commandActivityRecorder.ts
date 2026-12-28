import type { CommandMetricRecorder } from "../../shared/metricRecorderPorts.js";
import type { OperatorActivityStore } from "./operatorActivity.js";

export function createCommandActivityRecorder(inMemory: CommandMetricRecorder, activity: Pick<OperatorActivityStore, "record">): CommandMetricRecorder {
  return {
    ran: (command, durationMs) => {
      inMemory.ran(command, durationMs);
      void activity.record({ kind: "command", name: command, title: `/${command}` });
    },
    errored: command => {
      inMemory.errored(command);
      void activity.record({ kind: "command", name: command, title: `/${command}`, counts: "failures" });
    }
  };
}
