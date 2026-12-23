import test from "node:test";
import assert from "node:assert/strict";
import { makeGuildDoc, makeNotificationDiscordClient, makeOutboxDiscordClient } from "./typedTestBuilders.js";

test("builder-ele de client/doc raman coerente cu valorile implicite si override-uri", () => {
  assert.equal(makeNotificationDiscordClient().user?.id, "bot-1");
  assert.equal(makeOutboxDiscordClient().isReady(), true);
  assert.equal(makeGuildDoc({ subscribed: false }).subscribed, false);
  assert.equal(makeGuildDoc().notificationChannelId, "channel-1");
});
