import test from "node:test";
import assert from "node:assert/strict";

import { sendExistingAccountAlerts } from "../../features/protection-settings/securityInteractionAdapters.js";
import { createNewAccountAlertDelivery } from "../../features/account-security/newAccountAlertDedup.js";
import { newAccountAlertStore } from "./newAccountAlertStore.js";
import { moduleContext } from "../moduleContextStub.js";

type Interaction = Parameters<typeof sendExistingAccountAlerts>[0];
type Channel = Parameters<typeof sendExistingAccountAlerts>[1];

test("alerta pentru conturile noi deja prezente ajunge in canal", async () => {
  const sent: unknown[] = [];
  const channel = moduleContext<Channel>({
    id: "c1",
    async send(this: unknown, payload: unknown) {
      assert.equal(this, channel, "discord.js trimite prin this");
      sent.push(payload);
    }
  });
  const member = (id: string, createdTimestamp: number, bot = false) => [id, { id, user: { id, tag: id, bot, createdTimestamp } }] as const;
  const members = new Map([member("nou", Date.now() - 86_400_000), member("vechi", 0), member("bot", Date.now(), true)]);
  const interaction = moduleContext<Interaction>({ guild: { id: "g1", members: { fetch: async () => members } } });

  const outcome = await sendExistingAccountAlerts(interaction, channel, "g1", createNewAccountAlertDelivery(newAccountAlertStore(Date.now).model, () => "token").claim, () => undefined);

  assert.deepEqual(outcome, { delivered: 1, sentUnconfirmed: 0, undetermined: 0 });
  assert.equal(sent.length, 1);
});
