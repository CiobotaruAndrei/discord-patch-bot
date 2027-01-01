import { SlashCommandBuilder, PermissionsBitField, Routes, REST } from "discord.js";
import test from "node:test";
import assert from "node:assert/strict";

import attachSlashCommands from "../../features/command-definitions/slashCommandDefinitions.js";
import type { CurrencyRegistry } from "../../shared/currencyTypes.js";
import { isRecord, listOf } from "../../shared/unknownValues.js";
import { PRICE_ALERT_MAX_THRESHOLD, PRICE_ALERT_MIN_THRESHOLD } from "../../features/price-alerts/priceAlertRepository.js";
import { itemAt } from "../itemAt.js";
import { textFrom } from "../../shared/plainValues.js";
import { requiredNumber, requiredText } from "../requiredValues.js";

function asDefinitionNodes(value: unknown): Array<Record<string, unknown>> {
  return listOf(value).filter(isRecord);
}

function findDefinitionByName(value: unknown, name: string): Record<string, unknown> | undefined {
  return asDefinitionNodes(value).find(node => node.name === name);
}

const TEST_CURRENCIES: CurrencyRegistry = {
  USD: { cc: "US", symbol: "$", placement: "prefix" },
  EUR: { cc: "DE", symbol: "EUR", placement: "prefix" },
  GBP: { cc: "GB", symbol: "GBP", placement: "prefix" },
  RON: { cc: "RO", symbol: " lei", placement: "suffix" }
};

function makeContext(devGuildId?: string) {
  const calls: Array<{ route: string; bodyLength: number }> = [];
  const logs: Array<{ level: string; context: string; msg: string }> = [];
  const context: Parameters<typeof attachSlashCommands.createSlashCommandDefinitions>[0] = {
    env: {},
    SlashCommandBuilder,
    PermissionsBitField: { Flags: { Administrator: { toString: () => "8" } } },
    Routes: {
      applicationCommands: (clientId: string) => `/applications/${clientId}/commands`,
      applicationGuildCommands: (clientId: string, guildId: string) => `/applications/${clientId}/guilds/${guildId}/commands`
    },
    REST: class {
      constructor(_opts: { version: string }) {  }
      setToken(_token: string) {
        return {
          put: async (route: string, options: { body: unknown[] }) => {
            calls.push({ route, bodyLength: options.body.length });
            return undefined;
          }
        };
      }
    },
    SUPPORTED_CURRENCIES: TEST_CURRENCIES,
    logger: (level: string, c: string, msg: string) => { logs.push({ level, context: c, msg }); }
  };
  if (devGuildId !== undefined) {
    context.env = { DISCORD_DEV_GUILD_ID: devGuildId };
  }
  return { context, calls, logs };
}

test("createSlashCommandDefinitions accepta builder-ul discord.js REAL fara cast (tip dep corect, nu Like scris de mana)", () => {
  const defs = attachSlashCommands.createSlashCommandDefinitions({
    env: {},
    SlashCommandBuilder,
    PermissionsBitField,
    Routes,
    REST,
    SUPPORTED_CURRENCIES: TEST_CURRENCIES,
    logger: () => undefined
  });
  const names = defs.buildSlashCommandDefinitions().map(d => textFrom((d as { name?: unknown }).name));
  assert.ok(names.includes("ping") && names.includes("start"), "factory-ul produce definitii reale cu builder-ul discord.js, fara as unknown as");
});

test("anti-drift: pragul optiunii price din /add price-alert coincide cu politica din handler (audit #12)", () => {
  const defs = attachSlashCommands.createSlashCommandDefinitions({
    env: {},
    SlashCommandBuilder,
    PermissionsBitField,
    Routes,
    REST,
    SUPPORTED_CURRENCIES: TEST_CURRENCIES,
    logger: () => undefined
  });
  const built = defs.buildSlashCommandDefinitions();
  const addCommand = findDefinitionByName(built, "add");
  const priceAlertSub = findDefinitionByName(addCommand?.options, "price-alert");
  const priceOption = findDefinitionByName(priceAlertSub?.options, "price");
  assert.ok(priceOption, "optiunea `price` exista in /add price-alert");
  assert.equal(priceOption.min_value, PRICE_ALERT_MIN_THRESHOLD, "min_value din definitie trebuie sa fie exact politica PRICE_ALERT_MIN_THRESHOLD");
  assert.equal(priceOption.max_value, PRICE_ALERT_MAX_THRESHOLD, "max_value din definitie trebuie sa fie exact politica PRICE_ALERT_MAX_THRESHOLD");
});

test("comenzile administrative (inclusiv /health) cer Administrator; cele publice raman deschise", () => {
  const defs = attachSlashCommands.createSlashCommandDefinitions({
    env: {},
    SlashCommandBuilder,
    PermissionsBitField,
    Routes,
    REST,
    SUPPORTED_CURRENCIES: TEST_CURRENCIES,
    logger: () => undefined
  });
  const adminFlag = PermissionsBitField.Flags.Administrator.toString();
  const byName = new Map<string, string | null | undefined>();
  const dmByName = new Map<string, boolean | undefined>();
  for (const d of defs.buildSlashCommandDefinitions()) {
    byName.set(d.name, d.default_member_permissions);
    dmByName.set(d.name, d.dm_permission);
  }
  for (const adminCmd of [
    "setup", "start", "stop", "set", "template", "notification", "game-alias", "health", "config", "reset-config",
    "admin-alerts", "price-alert", "youtube", "sources", "watchlist", "snooze", "unsnooze",
    "backup", "bot-log", "server-log", "maintenance", "admin-command-access", "delete"
  ]) {
    assert.equal(byName.get(adminCmd), adminFlag, `/${adminCmd} trebuie sa fie restrictionat la Administrator`);
    assert.equal(dmByName.get(adminCmd), false, `/${adminCmd} trebuie sa fie indisponibil in DM (dm_permission=false), ca sa nu ocoleasca guard-ul de admin`);
  }
  for (const [name, perms] of byName) {
    if (perms === adminFlag) {
      assert.equal(dmByName.get(name), false, `/${name} (admin) trebuie sa fie indisponibil in DM (dm_permission=false) - invariant pentru orice comanda admin noua`);
    }
  }
  for (const publicCmd of ["ping", "games", "help", "report", "price-check", "deal-score", "player-count", "game", "status", "top", "suggest-command", "watchlist-game", "future-release"]) {
    assert.ok(
      byName.get(publicCmd) === null || byName.get(publicCmd) === undefined,
      `/${publicCmd} trebuie sa ramana public (fara default_member_permissions)`
    );
  }
  for (const guildOnlyCmd of ["report", "player-count", "game", "status"]) {
    assert.equal(dmByName.get(guildOnlyCmd), false, `/${guildOnlyCmd} trebuie sa fie indisponibil in DM`);
  }
});

test("registerSlashCommands defaults to global registration when DISCORD_DEV_GUILD_ID is unset", async () => {
  const { context, calls, logs } = makeContext();
  const slash = attachSlashCommands.createSlashCommandDefinitions(context);

  await slash.registerSlashCommands("test-token", "client-id-1");

  assert.equal(calls.length, 1);
  assert.equal(itemAt(calls, 0).route, "/applications/client-id-1/commands");
  assert.ok(itemAt(calls, 0).bodyLength > 0, "must register at least one slash command");
  assert.ok(logs.some(l => l.context === "SLASH" && /global/.test(l.msg)),
    "log line must announce global registration");
});

test("registerSlashCommands switches to guild-scoped when DISCORD_DEV_GUILD_ID is set", async () => {
  const { context, calls, logs } = makeContext("123456789012345678");
  const slash = attachSlashCommands.createSlashCommandDefinitions(context);

  await slash.registerSlashCommands("test-token", "client-id-2");

  assert.equal(calls.length, 1);
  assert.equal(itemAt(calls, 0).route, "/applications/client-id-2/guilds/123456789012345678/commands");
  assert.ok(itemAt(calls, 0).bodyLength > 0);
  assert.ok(logs.some(l => l.context === "SLASH" && /GUILD-scoped/.test(l.msg) && /123456789012345678/.test(l.msg)),
    "log line must call out the guild and 'GUILD-scoped' so operators know which mode is active");
});

test("registerSlashCommands falls back to global when DISCORD_DEV_GUILD_ID is empty string", async () => {

  const { context, calls, logs } = makeContext("");
  const slash = attachSlashCommands.createSlashCommandDefinitions(context);

  await slash.registerSlashCommands("test-token", "client-id-3");

  assert.equal(calls.length, 1);
  assert.equal(itemAt(calls, 0).route, "/applications/client-id-3/commands");
  assert.ok(logs.some(l => /global/.test(l.msg)));
});

test("orice camp de text are o lungime maxima, ca raspunsul care il repeta sa incapa in limita Discord", () => {
  const { context } = makeContext();
  const unlimited: string[] = [];
  const visit = (node: Record<string, unknown>, path: string): void => {
    if (node.type === 3 && listOf(node.choices).length === 0 && !(requiredNumber(node.max_length) > 0)) unlimited.push(path);
    for (const option of asDefinitionNodes(node.options)) visit(option, `${path} ${requiredText(option.name)}`);
  };
  for (const definition of asDefinitionNodes(attachSlashCommands.createSlashCommandDefinitions(context).buildSlashCommandDefinitions())) visit(definition, requiredText(definition.name));
  assert.deepEqual(unlimited, []);
});

test("orice camp de canal ofera doar canale in care botul poate scrie, nu categorii sau forumuri", () => {
  const { context } = makeContext();
  const wrong: string[] = [];
  let checked = 0;
  const visit = (node: Record<string, unknown>, path: string): void => {
    if (node.type === 7) {
      checked += 1;
      const types = listOf(node.channel_types);
      if (types.length === 0 || types.includes(4) || types.includes(15) || types.includes(16)) wrong.push(path);
    }
    for (const option of asDefinitionNodes(node.options)) visit(option, `${path} ${requiredText(option.name)}`);
  };
  for (const definition of asDefinitionNodes(attachSlashCommands.createSlashCommandDefinitions(context).buildSlashCommandDefinitions())) visit(definition, requiredText(definition.name));
  assert.ok(checked > 5);
  assert.deepEqual(wrong, []);
});
