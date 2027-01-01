import test from "node:test";
import snoozeInteractions from "../../features/command-snooze/commands/snoozeInteractionHandler.js";
import assert from "node:assert/strict";
import { parseSnoozeDuration } from "../../features/command-snooze/commandSnoozeState.js";
import { valueAt } from "../recordedValuePath.js";
import { showingRefusal } from "../shownReplyText.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";

type UpdateCall = {
  filter: unknown;
  update: unknown;
  options?: unknown;
};


function makeContext(modifiedCount = 1) {
  const calls: UpdateCall[] = [];
  const replies: unknown[] = [];
  const edits: unknown[] = [];
  const runtime = snoozeInteractions.createSnoozeInteractionHandler({
    GuildModel: {
      updateOne: async (filter: unknown, update: unknown, options?: unknown) => {
        calls.push({ filter, update, options });
        return { matchedCount: modifiedCount, modifiedCount };
      }
    },
    safeDefer: async (interaction: { deferred?: boolean }) => { interaction.deferred = true; },
    safeEdit: async (_interaction: unknown, payload: unknown) => {
      edits.push(payload);
      return payload;
    }
  });
  return { runtime, calls, replies, edits };
}

function makeInteraction(commandName: string, command: string, durata = "2h") {
  const replies: unknown[] = [];
  return {
    interaction: {
      commandName,
      guild: { id: "guild-1" },
      deferred: false,
      replied: false,
      isChatInputCommand: () => true,
      options: {
        getString: (name: string) => {
          if (name === "command") return command;
          if (name === "durata") return durata;
          return null;
        }
      },
      reply: async (payload: unknown) => {
        replies.push(payload);
        return payload;
      }
    },
    replies
  };
}

test("/snooze salveaza comanda si durata in commandSnoozes", async () => {
  const { runtime, calls, edits } = makeContext();
  const { interaction, replies } = makeInteraction("snooze", "/latest updates", "2h");

  await runtime.handleSnoozeInteraction(interaction);

  assert.equal(replies.length, 0);
  assert.equal(calls.length, 1);
  assert.deepEqual(itemAt(calls, 0).filter, { _id: "guild-1" });
  assert.deepEqual(itemAt(calls, 0).options, { upsert: true });
  const update = itemAt(calls, 0).update;
  assert.ok(valueAt(update, "$set", "commandSnoozes.latest__updates") instanceof Date);
  assert.match(requiredText(edits[0]), /\/latest updates.*pauza/);
});

test("/unsnooze sterge pauza pentru comanda aleasa", async () => {
  const { runtime, calls, edits } = makeContext();
  const { interaction } = makeInteraction("unsnooze", "/latest updates");

  await runtime.handleSnoozeInteraction(interaction);

  assert.equal(valueAt(itemAt(calls, 0).filter, "_id"), "guild-1");
  assert.ok(valueAt(itemAt(calls, 0).filter, "commandSnoozes.latest__updates", "$gt") instanceof Date);
  assert.deepEqual(itemAt(calls, 0).update, { $unset: { "commandSnoozes.latest__updates": "" } });
  assert.match(requiredText(edits[0]), /nu mai este in pauza/);
});

test("/unsnooze spune adevarul cand comanda nu era in pauza", async () => {
  const { runtime, edits } = makeContext(0);
  await runtime.handleSnoozeInteraction(makeInteraction("unsnooze", "/latest updates").interaction);
  assert.match(requiredText(edits[0]), /nu era in pauza/);
  assert.doesNotMatch(requiredText(edits[0]), /^OK/);
});

test("/snooze respinge comenzi inexistente sau comenzi de control", async () => {
  const { runtime, calls } = makeContext();
  const missing = makeInteraction("snooze", "/nu-exista");
  const control = makeInteraction("snooze", "/unsnooze");

  await showingRefusal(runtime.handleSnoozeInteraction(missing.interaction), text => missing.replies.push(text));
  await showingRefusal(runtime.handleSnoozeInteraction(control.interaction), text => control.replies.push(text));

  assert.equal(calls.length, 0);
  assert.match(requiredText(missing.replies[0]), /comanda existenta/);
  assert.match(requiredText(control.replies[0]), /nu poti pune pe pauza/);
});

test("/snooze accepta durata la singular in romana", () => {
  const start = Date.parse("2026-12-23T10:00:00Z");
  const seconds = ["1 ora", "1 minut", "2 ore", "1 zi"].map(raw => {
    const parsed = parseSnoozeDuration(raw, start);
    return parsed.ok ? (parsed.until.getTime() - start) / 1000 : null;
  });
  assert.deepEqual(seconds, [3600, 60, 7200, 86400]);
});
