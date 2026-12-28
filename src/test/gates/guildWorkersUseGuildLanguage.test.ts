import test from "node:test";
import assert from "node:assert/strict";
import { calls, loadModule } from "./sourceStructureQueries.js";

const GUILD_WORKERS = [
  ["features", "notifications", "updateNotificationService.ts"],
  ["features", "notifications", "discountNotificationService.ts"],
  ["features", "notifications", "dlcNotificationService.ts"],
  ["features", "notifications", "futureReleaseNotificationService.ts"],
  ["features", "notifications", "dailyDigestService.ts"],
  ["features", "youtube", "youtubeNotificationService.ts"],
  ["features", "player-count", "playerCountNotifier.ts"]
] as const;

test("fiecare notificare programata pleaca in limba serverului care o primeste", () => {
  for (const file of GUILD_WORKERS) {
    const languages = calls(loadModule(...file)).filter(call => call.callee === "inLanguage").map(call => call.args[0]);
    assert.ok(languages.length > 0 && languages.every(language => language === "guild.language"), file.join("/"));
  }
});
