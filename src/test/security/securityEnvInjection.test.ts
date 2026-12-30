import { inertModel } from "../app/inertRuntimeModels.js";
import { inertRuntimeModels } from "../app/inertRuntimeModels.js";
import test from "node:test";
import assert from "node:assert/strict";

import { z } from "zod";
import { createEnv } from "../../shared/env.js";
import globalAccessCode from "../../features/admin-access/globalAccessCode.js";
import { adminCommandGuard as adminCommandRouterGuard } from "../adminGuardTestKit.js";

function makeEnvContext(): Parameters<typeof createEnv>[0] {
  return {
    z,
    logger: () => undefined,
    parseEnvNumber: (_name: string, defaultValue: number) => defaultValue,
    RAW_LOG_LEVEL: "INFO"
  };
}

test("shared/env parseaza BOT_SENSITIVE_USER_IDS ca lista si expune secretele de acces ca string-uri", () => {
  const { env } = createEnv(makeEnvContext(), {
    BOT_SENSITIVE_USER_IDS: " op-1 , op-2 ,,", MONGO_URI: "mongodb://localhost:27017/test-env", DISCORD_TOKEN: "token-test", DISCORD_CLIENT_ID: "client-test"
  });
  assert.deepEqual(env.BOT_SENSITIVE_USER_IDS, ["op-1", "op-2"]);
  assert.equal(env.BOT_GLOBAL_ACCESS_CODE, "");
  assert.equal(env.BOT_GLOBAL_ACCESS_CODE_HASH, "");
});

test("verifyGlobalAccessCode foloseste numai configuratia primita", () => {
  assert.equal(globalAccessCode.verifyGlobalAccessCode("secret-123", { BOT_GLOBAL_ACCESS_CODE: "secret-123" }), "valid");
  assert.equal(globalAccessCode.verifyGlobalAccessCode("gresit", { BOT_GLOBAL_ACCESS_CODE: "secret-123" }), "invalid");
  assert.equal(globalAccessCode.verifyGlobalAccessCode("orice", {}), "not-configured");
});

test("guard-ul de comenzi sensibile citeste allowlist-ul din configuratia primita", async () => {
  const replies: unknown[] = [];
  const interaction = {
    commandName: "reset-config",
    guild: { id: "guild-1" },
    user: { id: "altcineva" },
    deferred: false,
    replied: false,
    isChatInputCommand: () => true,
    memberPermissions: { has: () => true },
    options: { getSubcommand: () => "", getSubcommandGroup: () => null },
    reply: async (payload: unknown) => { replies.push(payload); },
    followUp: async (payload: unknown) => { replies.push(payload); }
  };
  const target = { GuildModel: inertModel, GuildAuditLogModel: inertRuntimeModels().GuildAuditLogModel, adminAlert: async () => undefined, env: { BOT_SENSITIVE_USER_IDS: ["op-1"] } };
  const guard = adminCommandRouterGuard.createAdminCommandGuard({ requireGuildAdmin: async () => true }, target);
  const delegated: string[] = [];
  const result = await guard.handleAdminProtectedCommand(interaction, [], async () => { delegated.push("next"); return "ok"; });
  assert.equal(result, undefined, "comanda sensibila e blocata pentru cine nu e in lista");
  assert.deepEqual(delegated, [], "handler-ul urmator nu e apelat");
  assert.match(JSON.stringify(replies), /Acces refuzat/);
});
