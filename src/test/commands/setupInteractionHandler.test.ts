import test from "node:test";
import assert from "node:assert/strict";

import attachSetup from "../../features/guild-config/commands/setupInteractionHandler.js";
import type { ComponentCollector, MessageComponentInteraction } from "../../features/command-presentation/paginationTypes.js";
import { listOf, recordOf, textOf } from "../../shared/unknownValues.js";
import { subscriptionTestDeps } from "../subscriptionTestKit.js";
import { itemAt } from "../itemAt.js";

async function openSetup(canSend = true, failedEdits = 0) {
  const { deps, calls } = subscriptionTestDeps({ _id: "g1", dlcSubscribed: true, dlcChannelId: "c1" });
  const panels: Record<string, unknown>[] = [];
  const refused: unknown[] = [];
  let collect: (component: MessageComponentInteraction) => unknown = () => undefined;
  const collector: ComponentCollector = {
    on(event: "collect" | "end", listener: (component: MessageComponentInteraction) => unknown) {
      if (event === "collect") collect = listener;
      return this;
    },
    stop: () => undefined
  };
  let editsToFail = failedEdits;
  const show = (payload: unknown) => { panels.push(recordOf(payload)); };
  const command = attachSetup.buildCommandHandler({
    ...deps,
    canSendEmbeds: () => canSend,
    listMissingChannelPerms: () => [],
    MessageFlags: { Ephemeral: 64 },
    COLLECTOR_TIMEOUT_MS: 60_000,
    safeEdit: async (_interaction: unknown, payload: unknown) => {
      show(payload);
      return { edit: async (next: unknown) => {
        if (recordOf(next).components && textOf(JSON.stringify(next)).includes('"disabled":true') && editsToFail-- > 0) throw new Error("Discord 503");
        show(next);
      }, createMessageComponentCollector: () => collector };
    }
  });
  await command.handle({
    commandName: "setup", guild: { id: "g1" }, channel: { id: "c1" }, user: { id: "admin" }, client: { user: { id: "bot" } },
    isChatInputCommand: () => true, options: { getSubcommand: () => "" }
  }, [{ key: "cs2", name: "CS2", appId: "730" }]);
  const controls = listOf(itemAt(panels, 0).components).flatMap(row => listOf(recordOf(row).components)).map(control => textOf(recordOf(control).custom_id));
  const press = async (action: string, values: string[] = [], userId = "admin") => collect({
    user: { id: userId }, values,
    customId: controls.find(id => id.startsWith(`setup_${action}_`)) ?? "",
    deferUpdate: async () => undefined,
    reply: async payload => { refused.push(payload); }
  });
  return { calls, panels, refused, press, shown: () => JSON.stringify(panels.at(-1)) };
}

test("/setup porneste modulul ales in canalul ales, cu rolul lui", async () => {
  const setup = await openSetup();
  assert.match(setup.shown(), /DLC-uri noi\*\*: <#c1>/);
  await setup.press("modules", ["updates"]);
  await setup.press("channel", ["c2"]);
  await setup.press("role", ["r1"]);
  await setup.press("start");
  const written = setup.calls.map(call => recordOf(call.update.$set));
  assert.deepEqual(written[0], { notificationRoleId: "r1" });
  assert.equal(itemAt(written, 1).notificationChannelId, "c2");
  assert.match(setup.shown(), /Update-uri automate activate/);
});

test("/setup porneste modulul chiar daca panoul nu poate arata ca lucreaza, iar butoanele raman bune", async () => {
  const setup = await openSetup(true, 1);
  await setup.press("modules", ["updates"]);
  await setup.press("start");
  assert.match(setup.shown(), /Update-uri automate activate/);
  await setup.press("modules", ["updates"]);
  await setup.press("stop");
  assert.match(setup.shown(), /Update-uri oprite/);
});

test("/setup nu reporneste un modul deja pornit in acelasi canal, dar il poate opri", async () => {
  const setup = await openSetup();
  await setup.press("modules", ["dlc"]);
  await setup.press("start");
  assert.equal(setup.calls.length, 0);
  assert.match(setup.shown(), /deja pornit in <#c1>/);
  await setup.press("modules", ["dlc"]);
  await setup.press("stop");
  assert.equal(recordOf(itemAt(setup.calls, 0).update.$set).dlcSubscribed, false);
});

test("/setup refuza alt utilizator si un canal fara permisiuni", async () => {
  const setup = await openSetup(false);
  await setup.press("modules", ["updates"], "altcineva");
  assert.equal(setup.refused.length, 1);
  await setup.press("modules", ["updates"]);
  await setup.press("start");
  assert.equal(setup.calls.length, 0);
  assert.match(setup.shown(), /lipsesc permisiuni/);
});

test("/setup porneste toate cele cinci module si arata protectiile fara sa le schimbe", async () => {
  const setup = await openSetup();
  await setup.press("modules", ["updates", "reduceri", "dlc", "player-count", "daily-digest"]);
  await setup.press("channel", ["c9"]);
  await setup.press("start");
  const channels = Object.fromEntries(setup.calls.flatMap(call => Object.entries(recordOf(call.update.$set))));
  assert.deepEqual(
    ["notificationChannelId", "discountChannelId", "dlcChannelId", "playerCountChannelId", "digestChannelId"].map(field => channels[field]),
    ["c9", "c9", "c9", "c9", "c9"]
  );
  assert.deepEqual(Object.keys(channels).filter(field => /threat|antiRaid|moderationGuard|adProtection/.test(field)), []);
  assert.match(setup.shown(), /Protectii pornite: niciuna/);
});
