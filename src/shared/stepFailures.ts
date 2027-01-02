export interface StepFailures {
  attempt: <T>(step: () => Promise<T>) => Promise<T | null>;
  rethrowFirst: () => void;
}

export function collectStepFailures(): StepFailures {
  const failures: unknown[] = [];
  return {
    async attempt(step) {
      try {
        return await step();
      } catch (error: unknown) {
        failures.push(error);
        return null;
      }
    },
    rethrowFirst() {
      if (failures.length > 0) throw failures[0];
    }
  };
}
