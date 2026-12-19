import test from "node:test";
import assert from "node:assert/strict";

import { protectionToggleGate } from "../../features/command-security/protectionReadiness.js";
import maintenanceHandler from "../../features/command-handlers/maintenanceInteractionHandler.js";
import { buildDealsCommandDefinitions } from "../../features/command-definitions/dealsCommandDefinitions.js";
import { buildGameInfoCommandDefinitions } from "../../features/command-definitions/gameInfoCommandDefinitions.js";
import { PermissionsBitField, SlashCommandBuilder } from "discord.js";

test("protectionToggleGate permite /stop anti-raid cand interactiunea e autorizata prin codul global", () => {
  const gate = protectionToggleGate(
    {
      guild: { ownerId: "owner-1" },
      user: { id: "admin-2" },
      globalAccessCodeAuthorized: true,
      options: {
        getSubcommand: () => "anti-raid",
        getInteger: () => null,
        getString: () => null,
        getChannel: () => null,
        getBoolean: () => true
      }
    },
    "anti-raid"
  );
  assert.equal(gate.ownerOnly, true);
  assert.equal(gate.isOwner, true);
});

test("maintenanceInteractionHandler raporteaza ATENTIE cand getOutboxPaused() esueaza (null)", async () => {
  const edits: string[] = [];
  const handler = maintenanceHandler.createMaintenanceInteractionHandler({
    logger: () => undefined,
    enforceCooldown: async () => true,
    startCommandLog: () => () => undefined,
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload) => {
      edits.push(typeof payload === "string" ? payload : JSON.stringify(payload));
      return payload;
    },
    getGuildSettings: async () => ({ _id: "g1", subscribed: true, notificationChannelId: "c1" }),
    getOutboxPaused: async () => { throw new Error("redis down"); },
    NotificationOutboxModel: { countDocuments: async () => 0 },
    GuildConfigBackupModel: {
      find: () => {
        const query = {
          sort: () => query,
          skip: () => query,
          limit: () => query,
          lean: async () => [{ guildId: "g1", name: "b1", createdAt: new Date() }]
        };
        return query;
      }
    },
    GuildYoutubeErrorModel: { countDocuments: async () => 0 },
    GuildDeadLetterModel: { countDocuments: async () => 0 },
    MessageFlags: { Ephemeral: 64 }
  });

  await handler.handleMaintenance({
    guild: { id: "g1" }
  });
  assert.equal(edits.length, 1);
  assert.match(edits[0], /ATENTIE: drenare outbox - stare necunoscuta/);
});

test("comenzile guild-only din deals si game-info declara setDMPermission(false)", () => {
  const tools = {
    SlashCommandBuilder,
    PermissionsBitField,
    CURRENCY_CHOICES: [{ name: "EUR", value: "EUR" }]
  };
  const deals = buildDealsCommandDefinitions(tools).map(cmd => cmd.toJSON());
  const gameInfo = buildGameInfoCommandDefinitions(tools).map(cmd => cmd.toJSON());
  const byName = new Map([...deals, ...gameInfo].map(cmd => [cmd.name, cmd]));

  for (const name of ["best", "ending", "review-trend", "crossplay", "platforms", "co-op", "system", "game-size", "top"]) {
    assert.equal(byName.get(name)?.dm_permission, false, `/${name} trebuie sa declare setDMPermission(false)`);
  }
});
