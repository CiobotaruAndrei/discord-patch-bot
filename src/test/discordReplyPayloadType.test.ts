import test from "node:test";
import assert from "node:assert/strict";
import type { DiscordReplyPayload } from "../shared/discordReplyPayload.js";
import type { InteractionPayload } from "../features/subscriptions/commands/subscriptionCommandContracts.js";
import { valueAt } from "./recordedValuePath.js";

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Expect<T extends true> = T;

export type _InteractionPayloadIsShared = Expect<Same<InteractionPayload, DiscordReplyPayload>>;

test("DiscordReplyPayload: contract comun de payload de reply Discord (string sau obiect), reutilizat", () => {
  const asString: DiscordReplyPayload = "OK";
  const asObject: DiscordReplyPayload = { content: "salut", flags: 64 };
  assert.equal(typeof asString, "string");
  assert.equal(valueAt(asObject, "content"), "salut");
  assert.equal(true, true, "aserțiunea _InteractionPayloadIsShared e compile-time: tsc pica daca payload-ul comun re-diverge de DiscordReplyPayload");
});
