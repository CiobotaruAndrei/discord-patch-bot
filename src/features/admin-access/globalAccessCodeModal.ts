"use strict";

import { requiredId } from "../../shared/knownIds.js";
import { timeNow } from "../../shared/clock.js";
import globalAccessCode from "./globalAccessCode.js";
import { commandAuditName, guildIdOf } from "./adminAccessResolver.js";
import type {
  AccessCodeContext,
  AdminGuardInteraction,
  AdminGuardPayload,
  DefaultRequireGuildAdmin,
  ModalSubmitLike
} from "./adminGuardContracts.js";

import {
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder
} from "discord.js";

import defaultRequireGuildAdminModule from "./adminPermissionGuard.js";
import { tr } from "../../shared/language/botLanguage.js";
const defaultRequireGuildAdmin: DefaultRequireGuildAdmin = defaultRequireGuildAdminModule;

const ACCESS_CODE_MODAL_INPUT_ID = "access-code";
const ACCESS_CODE_MODAL_TIMEOUT_MS = 60_000;

async function replyEphemeral(interaction: AdminGuardInteraction | ModalSubmitLike, content: string): Promise<void> {
  const payload: AdminGuardPayload = { content, flags: MessageFlags.Ephemeral };
  if ((interaction.deferred || interaction.replied) && typeof interaction.followUp === "function") {
    await interaction.followUp(payload);
    return;
  }
  if (typeof interaction.reply === "function") await interaction.reply(payload);
}

async function reportWrongCode(target: AccessCodeContext, interaction: AdminGuardInteraction, userId: string): Promise<void> {
  const { count, justLocked } = target.accessCodeAttempts.recordFailure(userId);
  if (!justLocked) return;
  await target.adminAlert(
    "security:access-code",
    "Incercari esuate pentru codul de acces global",
    () => tr`User ${userId} a introdus codul global gresit de ${count} ori pentru ${commandAuditName(interaction)}.`,
    guildIdOf(interaction),
    userId
  ).catch(() => undefined);
}

export async function promptGlobalAccessCode<T extends AdminGuardInteraction>(target: AccessCodeContext, interaction: T): Promise<T | null> {
  const userId = requiredId(interaction.user?.id, "interaction.user");
  if (target.accessCodeAttempts.isLocked(userId)) {
    await replyEphemeral(interaction, tr`Acces refuzat.`);
    return null;
  }
  if (!globalAccessCode.isGlobalAccessCodeConfigured(target.env)) {
    await defaultRequireGuildAdmin.rejectNonAdmin(interaction);
    return null;
  }
  if (typeof interaction.showModal !== "function" || typeof interaction.awaitModalSubmit !== "function") {
    await defaultRequireGuildAdmin.rejectNonAdmin(interaction);
    return null;
  }
  if (!userId) {
    await defaultRequireGuildAdmin.rejectNonAdmin(interaction);
    return null;
  }
  const customId = `global-access-code:${timeNow()}:${Math.random().toString(36).slice(2, 8)}`;
  const input = new TextInputBuilder()
    .setCustomId(ACCESS_CODE_MODAL_INPUT_ID)
    .setLabel(tr`Cod de acces`)
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMinLength(8)
    .setMaxLength(128);
  const row = new ActionRowBuilder<InstanceType<typeof TextInputBuilder>>().addComponents(input);
  const modal = new ModalBuilder()
    .setCustomId(customId)
    .setTitle(tr`Cod acces admin`)
    .addComponents(row);
  await interaction.showModal(modal);
  const submit = await interaction.awaitModalSubmit({
    time: ACCESS_CODE_MODAL_TIMEOUT_MS,
    filter: modalInteraction => modalInteraction.customId === customId && modalInteraction.user?.id === userId
  }).catch(() => null);
  if (!submit) return null;
  if (target.accessCodeAttempts.isLocked(userId)) {
    await replyEphemeral(submit, tr`Acces refuzat.`);
    return null;
  }
  const candidate = submit.fields?.getTextInputValue?.(ACCESS_CODE_MODAL_INPUT_ID) || "";
  const result = globalAccessCode.verifyGlobalAccessCode(candidate, target.env);
  if (result !== "valid") {
    await reportWrongCode(target, interaction, userId);
    await replyEphemeral(submit, tr`Acces refuzat.`);
    return null;
  }
  target.accessCodeAttempts.clear(userId);
  await replyEphemeral(submit, "Access granted.");
  answerThroughModal(interaction, submit);
  return interaction;
}

function answerThroughModal(granted: AdminGuardInteraction, submit: ModalSubmitLike): void {
  const syncState = (): void => {
    granted.deferred = submit.deferred === true;
    granted.replied = submit.replied === true;
  };
  const relay = <A extends unknown[]>(send: ((...args: A) => Promise<unknown>) | undefined) =>
    send ? async (...args: A): Promise<unknown> => {
      const result = await send(...args);
      syncState();
      return result;
    } : undefined;
  granted.globalAccessCodeAuthorized = true;
  granted.reply = (payload: AdminGuardPayload): Promise<unknown> => {
    const send = (submit.deferred || submit.replied) && submit.followUp
      ? submit.followUp.bind(submit)
      : submit.reply?.bind(submit);
    if (!send) return Promise.resolve(undefined);
    return send(payload).then(result => {
      syncState();
      return result;
    });
  };
  granted.followUp = relay(submit.followUp?.bind(submit));
  granted.deferReply = relay(submit.deferReply?.bind(submit));
  granted.editReply = relay(submit.editReply?.bind(submit));
  syncState();
}
