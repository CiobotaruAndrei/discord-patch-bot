import test from "node:test";
import assert from "node:assert/strict";
import { buildDealsCommandDefinitions } from "../../features/command-definitions/dealsCommandDefinitions.js";
import { buildGameInfoCommandDefinitions } from "../../features/command-definitions/gameInfoCommandDefinitions.js";
import { PermissionsBitField, SlashCommandBuilder } from "discord.js";

test("comenzile guild-only din deals si game-info declara setDMPermission(false)", () => {
  const tools = {
    SlashCommandBuilder,
    PermissionsBitField,
    CURRENCY_CHOICES: [{ name: "EUR", value: "EUR" }]
  };
  const deals = buildDealsCommandDefinitions(tools).map(cmd => cmd.toJSON());
  const gameInfo = buildGameInfoCommandDefinitions(tools).map(cmd => cmd.toJSON());
  const byName = new Map([...deals, ...gameInfo].map(cmd => [cmd.name, cmd]));

  for (const name of ["best", "ending", "review-trend", "system", "game", "top"]) {
    assert.equal(byName.get(name)?.dm_permission, false, `/${name} trebuie sa declare setDMPermission(false)`);
  }
});
