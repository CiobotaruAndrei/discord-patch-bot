import test from "node:test";
import assert from "node:assert/strict";

import { announceWarningOrBan } from "../../features/moderation/warnLimitBan.js";
import { errorMessage } from "../../shared/errors.js";
import { describeValue } from "../../shared/plainValues.js";

const AT = new Date("2027-01-01T12:00:00Z");

async function reach(count: number, limit: number, options: { canBan?: boolean; banFails?: boolean } = {}) {
  const steps: string[] = [];
  const outcome = await announceWarningOrBan({ warningId: "w1", reason: "spam", appliedAt: AT, count, limit }, {
    canBan: async () => options.canBan ?? true,
    ban: async reason => {
      if (options.banFails) throw new Error("Missing Permissions");
      steps.push(`ban:${reason}`);
    },
    reportFailedAutoBan: error => { steps.push(`raportat:${errorMessage(error)}`); },
    removeAnnounced: async (sanction, act) => {
      steps.push(`anunt:${sanction.sanction}:${sanction.appliedAt.getTime()}`);
      await act();
      return { told: true, canAppeal: true };
    },
    announceApplied: async sanction => {
      steps.push(`anunt:${sanction.sanction}:${describeValue(sanction.reason)}:${describeValue(sanction.warningId)}:${describeValue(sanction.warningCount)}`);
      return { told: false, canAppeal: true };
    }
  });
  return { ...outcome, steps };
}

test("la limita, membrul afla despre ban in locul avertismentului", async () => {
  assert.deepEqual(await reach(3, 3), {
    autoBan: "applied", memberNotice: { told: true, canAppeal: true },
    steps: [`anunt:ban:${AT.getTime()}`, "ban:Limita de warn-uri atinsa (3)"]
  });
});

test("sub limita sau cu limita oprita nu se baneaza nimeni", async () => {
  for (const [count, limit] of [[2, 3], [9, 0]] as const) {
    assert.deepEqual(await reach(count, limit), {
      autoBan: "not-reached", memberNotice: { told: false, canAppeal: true }, steps: [`anunt:warn:spam:w1:${count}`]
    });
  }
});

test("un ban imposibil este sarit, iar unul refuzat de Discord ajunge in jurnal cu cauza", async () => {
  const skipped = await reach(3, 3, { canBan: false });
  assert.deepEqual([skipped.autoBan, ...skipped.steps], ["skipped", "anunt:warn:spam:w1:3"]);
  const failed = await reach(3, 3, { banFails: true });
  assert.deepEqual([failed.autoBan, ...failed.steps.slice(1)], ["failed", "raportat:Missing Permissions", "anunt:warn:spam:w1:3"]);
});
