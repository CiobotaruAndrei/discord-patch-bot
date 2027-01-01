import test from "node:test";
import { listOf } from "../../shared/unknownValues.js";
import assert from "node:assert/strict";
import { routeThrough } from "../commandChainTestKit.js";
import { textOf } from "../../shared/unknownValues.js";
import { valueAt } from "../recordedValuePath.js";
import helpHandler from "../../features/command-help/commands/helpInteractionHandler.js";
import { showingRefusal } from "../shownReplyText.js";
import { requiredText } from "../requiredValues.js";
import { describeValue } from "../../shared/plainValues.js";

function makeHelpInteraction(commandValue?: string | null) {
  const replies: unknown[] = [];
  return {
    interaction: {
      commandName: "help",
      guild: { id: "guild-1" },
      deferred: false,
      replied: false,
      isChatInputCommand: () => true,
      options: { getString: (name: string) => name === "command" ? commandValue ?? null : null },
      reply: async (payload: unknown) => { replies.push(payload); return payload; },
      followUp: async (payload: unknown) => { replies.push(payload); return payload; }
    },
    replies
  };
}

test("help handler replies with the injected help embed", async () => {
  const { interaction, replies } = makeHelpInteraction();
  const embed = { title: "Help" };
  const handlers = helpHandler.createHelpHandler({ MessageFlags: { Ephemeral: 64 }, buildHelpEmbed: () => embed });
  await handlers.handleHelpInteraction(interaction);
  assert.deepEqual(replies, [{ embeds: [embed] }]);
});

test("help handler replies ephemeral with command-specific details", async () => {
  const { interaction, replies } = makeHelpInteraction("/set add games");
  const handlers = helpHandler.createHelpHandler({
    buildHelpEmbed: () => ({ title: "Help" }),
    MessageFlags: { Ephemeral: 64 }
  });
  await handlers.handleHelpInteraction(interaction);
  const payload = replies[0];
  assert.equal(valueAt(payload, "flags"), 64);
  assert.match(requiredText(valueAt(payload, "content")), /\/set add games/);
  assert.match(requiredText(valueAt(payload, "content")), /Permisiuni: Admin/);
  assert.match(requiredText(valueAt(payload, "content")), /joc:cs2/);
});

test("help handler reports unknown command values as refusals", async () => {
  const { interaction, replies } = makeHelpInteraction("/nu-exista");
  const handlers = helpHandler.createHelpHandler({
    buildHelpEmbed: () => ({ title: "Help" }),
    MessageFlags: { Ephemeral: 64 }
  });
  await showingRefusal(handlers.handleHelpInteraction(interaction), text => replies.push(text));
  assert.match(requiredText(replies[0]), /Eroare: Nu am gasit comanda/);
});

test("help handler installer intercepts only /help", async () => {
  const { interaction, replies } = makeHelpInteraction();
  const delegated: string[] = [];
  const context = {
    MessageFlags: { Ephemeral: 64 },
    EmbedBuilder: CapturingEmbedBuilder,
    COLORS: { DARK: 0 }
  };
  const runtime = {
    handleInteraction: routeThrough(helpHandler.buildCommandHandler(context), async handledInteraction => {
      delegated.push(textOf(valueAt(handledInteraction, "commandName")));
      return "delegated";
    })
  };
  await runtime.handleInteraction(interaction, []);
  const result = await runtime.handleInteraction({
    commandName: "latest",
    guild: { id: "guild-1" },
    isChatInputCommand: () => true,
    reply: async () => undefined
  }, []);
  assert.equal(replies.length, 1);
  assert.ok(valueAt(replies[0], "embeds", 0) instanceof CapturingEmbedBuilder);
  assert.deepEqual(delegated, ["latest"]);
  assert.equal(result, "delegated");
});

class CapturingEmbedBuilder {
  fields: Array<{ name: string; value: string }> = [];
  setColor() { return this; }
  setTitle() { return this; }
  setDescription() { return this; }
  addFields(...fields: Array<{ name: string; value: string }>) {
    this.fields.push(...fields);
    return this;
  }
}

test("help handler real listeaza suita noua si nu mai afiseaza comenzile eliminate", async () => {
  const { interaction, replies } = makeHelpInteraction();
  const context = {
    MessageFlags: { Ephemeral: 64 },
    logger: () => undefined,
    EmbedBuilder: CapturingEmbedBuilder,
    COLORS: { DARK: 0 }
  };
  const runtime = { handleInteraction: routeThrough(helpHandler.buildCommandHandler(context)) };
  await runtime.handleInteraction(interaction, []);
  const payload = replies[0];
  const text = listOf(valueAt(payload, "embeds", 0, "fields")).map(field => `${describeValue(valueAt(field, "name"))}\n${describeValue(valueAt(field, "value"))}`).join("\n");
  assert.match(text, /\/game crossplay\|platforms\|co-op\|size\|overview/);
  assert.match(text, /\/anti-raid status/);
  assert.match(text, /\/template set/);
  assert.match(text, /\/report bug\|complaint/);
  assert.doesNotMatch(text, /\/outbox/);
  assert.doesNotMatch(text, /\/history/);
});

test("/help care nu poate construi meniul da eroarea mai departe", async () => {
  const { interaction, replies } = makeHelpInteraction();
  const handler = helpHandler.buildCommandHandler({
    MessageFlags: { Ephemeral: 64 },
    EmbedBuilder: class extends CapturingEmbedBuilder { override setTitle(): never { throw new Error("meniu indisponibil"); } },
    COLORS: { DARK: 0 }
  });
  await assert.rejects(async () => await handler.handle(interaction, []), /meniu indisponibil/);
  assert.equal(replies.length, 0);
});
