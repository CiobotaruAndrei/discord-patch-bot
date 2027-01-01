import test from "node:test";
import assert from "node:assert/strict";
import type { Interaction } from "discord.js";

import commandRegistry from "../../features/command-registry/commandRegistry.js";
import { loadModule } from "../gates/sourceStructureQueries.js";
import { ENGLISH_TEXTS } from "../../shared/language/english/index.js";
import { createGuildLanguages } from "../../shared/language/guildLanguage.js";
import { listOf, recordOf } from "../../shared/unknownValues.js";
import { moduleContext } from "../moduleContextStub.js";
import { realSlashCommandDefinitions } from "../slashDefinitionsTestKit.js";
import { commandInputWith } from "./commandTestInput.js";
import { requiredText } from "../requiredValues.js";
import { describeValue, textFrom } from "../../shared/plainValues.js";

async function answerTo(commandName: string, guildId: string, language: string): Promise<string> {
  const guildLanguages = createGuildLanguages(async id => { guildLanguages.remember(id, language); });
  const registry = commandRegistry.createCommandRegistry(commandInputWith({ guildLanguages }));
  const replies: unknown[] = [];
  await registry.handleInteraction(moduleContext<Interaction>({
    isChatInputCommand: () => true, isAutocomplete: () => false,
    guild: { id: guildId }, guildId, commandName, deferred: false, replied: false,
    reply: async (payload: unknown) => { replies.push(payload); return payload; }
  }), []);
  return JSON.stringify(replies);
}

test("dupa /set language value:en comenzile raspund in engleza, iar celelalte servere raman in romana", async () => {
  assert.match(await answerTo("comanda-inexistenta", "srv-ro", "ro"), /nu este recunoscuta/);
  const english = await answerTo("comanda-inexistenta", "srv-en", "en");
  assert.doesNotMatch(english, /nu este recunoscuta/);
  assert.match(english, /not recogni[sz]ed/);
  assert.match(await answerTo("help", "srv-en", "en"), /Moderation/);
  assert.match(await answerTo("help", "srv-ro", "ro"), /Moderare/);
});

test("limba aleasa intra in backup-ul configuratiei", () => {
  assert.match(loadModule("features", "config-backup", "configBackupRepository.ts").source.text, /"language"/);
});

test("numele comenzilor sunt aceleasi in ambele limbi, doar descrierile se traduc", () => {
  const named = (node: Record<string, unknown>): Record<string, unknown>[] => [node, ...listOf(node.options).map(recordOf).flatMap(named)];
  for (const command of realSlashCommandDefinitions().map(recordOf)) {
    for (const node of named(command)) assert.equal(node.name_localizations ?? undefined, undefined, requiredText(node.name));
  }
});

function nodesOf(node: unknown): Record<string, unknown>[] {
  const record = recordOf(node);
  return [record, ...listOf(record.options).flatMap(nodesOf), ...listOf(record.choices).map(recordOf)];
}

function longest(text: unknown, localized: unknown): number {
  return Math.max(...[text, ...Object.values(recordOf(localized))].map(value => textFrom(value).length));
}

test("descrierile comenzilor au varianta engleza si incap in limitele Discord", () => {
  for (const command of realSlashCommandDefinitions()) {
    let total = 0;
    for (const node of nodesOf(command)) {
      if (node.description) {
        const english = ENGLISH_TEXTS[requiredText(node.description)];
        const localized = english === node.description ? undefined : { "en-US": english, "en-GB": english };
        assert.deepEqual(node.description_localizations ?? undefined, localized, `${command.name}: ${describeValue(node.description)}`);
        assert.ok(longest(node.description, node.description_localizations) <= 100, `${command.name}: ${describeValue(node.description)}`);
      }
      assert.ok(longest(node.name, node.name_localizations) <= 100);
      total += longest(node.name, node.name_localizations) + longest(node.description, node.description_localizations) + textFrom(node.value).length;
    }
    assert.ok(total <= 8000, `/${command.name} are ${total} caractere`);
  }
});
