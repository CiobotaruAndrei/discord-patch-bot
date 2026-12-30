import { inertModel } from "../app/inertRuntimeModels.js";
import { inertRuntimeModels } from "../app/inertRuntimeModels.js";
import test from "node:test";
import assert from "node:assert/strict";

import { createAccessCodeAttempts } from "../../features/admin-access/accessCodeAttempts.js";
import { promptGlobalAccessCode } from "../../features/admin-access/globalAccessCodeModal.js";
import globalAccessCode from "../../features/admin-access/globalAccessCode.js";
import { readInteractionSource, receivedSubcommand } from "../../features/command-routing/commandMatch.js";
import type { ModalSubmitLike } from "../../features/admin-access/adminGuardContracts.js";
import { recordOf, textOf } from "../../shared/unknownValues.js";

const ACCESS_CODE = "test-access-code-123";

class PrototypeModalSubmit implements ModalSubmitLike {
  deferred = false;
  replied = false;
  readonly sent: unknown[] = [];
  readonly methods: string[] = [];
  readonly user = { id: "user-1" };
  readonly fields = { getTextInputValue: () => ACCESS_CODE };
  constructor(readonly customId: string) {}
  async reply(payload: unknown): Promise<void> { this.methods.push("reply"); this.sent.push(payload); this.replied = true; }
  async followUp(payload: unknown): Promise<void> { this.methods.push("followUp"); this.sent.push(payload); }
  async deferReply(): Promise<void> { this.deferred = true; }
  async editReply(payload: unknown): Promise<void> { this.sent.push(payload); }
}

class PrototypeChatInputInteraction {
  readonly commandName = "set";
  deferred = false;
  replied = false;
  readonly user = { id: "user-1" };
  readonly options = { getSubcommand: () => "add", getSubcommandGroup: () => null };
  submit: PrototypeModalSubmit | null = null;
  globalAccessCodeAuthorized?: boolean;
  readonly originalCalls: string[] = [];
  get guild(): { id: string } { return { id: "guild-1" }; }
  isChatInputCommand(): boolean { return true; }
  async reply(_payload?: unknown): Promise<void> { this.originalCalls.push("reply"); this.replied = true; }
  async deferReply(): Promise<void> { this.originalCalls.push("deferReply"); }
  async editReply(_payload?: unknown): Promise<void> { this.originalCalls.push("editReply"); }
  async showModal(modal: unknown): Promise<void> {
    this.submit = new PrototypeModalSubmit(textOf(recordOf(recordOf(modal).data).custom_id));
    this.replied = true;
  }
  async awaitModalSubmit(options: { filter: (interaction: ModalSubmitLike) => boolean }): Promise<ModalSubmitLike> {
    const submit = this.submit;
    if (!submit || !options.filter(submit)) throw new Error("modal neasteptat");
    return submit;
  }
}

test("dupa codul global, comanda autorizata ramane o comanda de server: metodele si getterii de pe prototip nu se pierd", async () => {
  const interaction = new PrototypeChatInputInteraction();
  const authorized = await promptGlobalAccessCode({ GuildModel: inertModel, GuildAuditLogModel: inertRuntimeModels().GuildAuditLogModel, adminAlert: async () => undefined, accessCodeAttempts: createAccessCodeAttempts(), env: { BOT_SENSITIVE_USER_IDS: [], BOT_GLOBAL_ACCESS_CODE_HASH: globalAccessCode.sha256Hex(ACCESS_CODE) } }, interaction);
  assert.ok(authorized, "codul corect autorizeaza comanda");
  assert.equal(authorized.globalAccessCodeAuthorized, true);
  const route = readInteractionSource(authorized);
  assert.equal(route.kind, "command", "isChatInputCommand sta pe prototip in discord.js; o copie prin spread il pierdea si comanda nu mai ajungea la niciun handler");
  assert.equal(route.inGuild, true, "guild e getter in discord.js; o copie prin spread il pierdea");
  assert.equal(authorized.commandName, "set");
  assert.equal(receivedSubcommand(authorized), "add");
});

test("dupa codul global, raspunsurile comenzii pleaca prin modal si starea deferred/replied o urmeaza", async () => {
  const interaction = new PrototypeChatInputInteraction();
  const authorized = await promptGlobalAccessCode({ GuildModel: inertModel, GuildAuditLogModel: inertRuntimeModels().GuildAuditLogModel, adminAlert: async () => undefined, accessCodeAttempts: createAccessCodeAttempts(), env: { BOT_SENSITIVE_USER_IDS: [], BOT_GLOBAL_ACCESS_CODE_HASH: globalAccessCode.sha256Hex(ACCESS_CODE) } }, interaction);
  assert.ok(authorized);
  const submit = interaction.submit;
  assert.ok(submit);
  assert.equal(authorized.replied, true, "modalul a raspuns deja cu Access granted");
  await authorized.deferReply?.();
  assert.equal(authorized.deferred, true, "deferReply trimis prin modal se vede pe interactiunea autorizata");
  await authorized.editReply?.({ content: "config ok" });
  assert.deepEqual(submit.sent.at(-1), { content: "config ok" });
  assert.deepEqual(interaction.originalCalls, [], "interactiunea originala a raspuns deja cu modalul, deci nu mai poate primi raspunsuri");
});

test("dupa codul global, interaction.reply() face fallback la followUp() cand modalul a raspuns deja", async () => {
  const interaction = new PrototypeChatInputInteraction();
  const authorized = await promptGlobalAccessCode({ GuildModel: inertModel, GuildAuditLogModel: inertRuntimeModels().GuildAuditLogModel, adminAlert: async () => undefined, accessCodeAttempts: createAccessCodeAttempts(), env: { BOT_SENSITIVE_USER_IDS: [], BOT_GLOBAL_ACCESS_CODE_HASH: globalAccessCode.sha256Hex(ACCESS_CODE) } }, interaction);
  assert.ok(authorized);
  const submit = interaction.submit;
  assert.ok(submit);
  await authorized.reply({ content: "ok-after-modal", flags: 64 });
  assert.deepEqual(submit.methods, ["reply", "followUp"]);
  assert.deepEqual(submit.sent.at(-1), { content: "ok-after-modal", flags: 64 });
});

test("ferestrele deschise dinainte nu ocolesc blocarea dupa prea multe coduri gresite", async () => {
  const accessCodeAttempts = createAccessCodeAttempts();
  const target = { GuildModel: inertModel, GuildAuditLogModel: inertRuntimeModels().GuildAuditLogModel, adminAlert: async () => undefined, accessCodeAttempts, env: { BOT_SENSITIVE_USER_IDS: [], BOT_GLOBAL_ACCESS_CODE_HASH: globalAccessCode.sha256Hex(ACCESS_CODE) } };
  const interaction = new PrototypeChatInputInteraction();
  const openModal = interaction.showModal.bind(interaction);
  interaction.showModal = async modal => {
    await openModal(modal);
    for (let attempt = 0; attempt < 5; attempt += 1) accessCodeAttempts.recordFailure(interaction.user.id);
  };
  assert.equal(await promptGlobalAccessCode(target, interaction), null, "codul corect venit dupa blocare nu mai autorizeaza");
  assert.match(textOf(recordOf(interaction.submit?.sent.at(-1)).content), /Acces refuzat/);
});

test("fara cod global configurat, comanda este refuzata direct, fara o fereastra care nu poate accepta niciun cod", async () => {
  for (const env of [{ BOT_SENSITIVE_USER_IDS: [] }, { BOT_SENSITIVE_USER_IDS: [], BOT_GLOBAL_ACCESS_CODE_HASH: "change_me", BOT_GLOBAL_ACCESS_CODE: "change_me" }]) {
    const interaction = new PrototypeChatInputInteraction();
    assert.equal(await promptGlobalAccessCode({ GuildModel: inertModel, GuildAuditLogModel: inertRuntimeModels().GuildAuditLogModel, adminAlert: async () => undefined, accessCodeAttempts: createAccessCodeAttempts(), env }, interaction), null);
    assert.equal(interaction.submit, null, "fereastra pentru cod nu se deschide");
    assert.deepEqual(interaction.originalCalls, ["reply"]);
  }
});
