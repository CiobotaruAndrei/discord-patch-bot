import test from "node:test";
import assert from "node:assert/strict";
import { makeNotificationDiscordClient, makeOutboxDiscordClient } from "./typedTestBuilders.js";

test("builder-ele de client raman coerente cu valorile implicite si override-uri", () => {
  assert.equal(makeNotificationDiscordClient().user?.id, "bot-1");
  assert.equal(makeOutboxDiscordClient().isReady(), true);
});
