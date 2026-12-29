import test from "node:test";
import assert from "node:assert/strict";
import { calls, loadModule } from "./sourceStructureQueries.js";

const GUILD_WORKERS = [
  ["features", "update-notifications", "updateNotificationService.ts"],
  ["features", "discount-notifications", "discountNotificationService.ts"],
  ["features", "dlc", "dlcNotificationService.ts"],
  ["features", "future-release", "futureReleaseNotificationService.ts"],
  ["features", "daily-digest", "dailyDigestService.ts"],
  ["features", "youtube", "youtubeNotificationService.ts"],
  ["features", "player-count", "playerCountNotifier.ts"]
] as const;

test("fiecare notificare programata pleaca in limba serverului care o primeste", () => {
  for (const file of GUILD_WORKERS) {
    const languages = calls(loadModule(...file)).filter(call => call.callee === "inLanguage").map(call => call.args[0]);
    assert.ok(languages.length > 0 && languages.every(language => language === "guild.language"), file.join("/"));
  }
});
