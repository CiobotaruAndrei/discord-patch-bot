import { createFailureLog } from "../shared/failureLog.js";

export const silentFailures = createFailureLog(() => undefined, "TEST");
