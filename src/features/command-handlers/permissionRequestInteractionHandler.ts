import { errorDetail } from "../../shared/errors.js";
import { handledCommandError } from "../command-security/admin-access/commandOutcome.js";
import { ComponentType, TextInputStyle, type APIModalInteractionResponseCallbackData } from "discord.js";
import { matchesCommand, readCommandRoute } from "../command-registry/commandMatch.js";
import { requestedDurationLabel, validateRestrictionIsSubset } from "../command-security/permissions-and-delegation/approvalSubsetPolicy.js";

import type { AlwaysReplies, BaseChatInputInteraction, StringOption } from "./discordInteractionPorts.js";
import type { CommandHandler } from "../command-registry/commandHandler.js";
import { createPermissionRequestRepository } from "../command-security/permissions-and-delegation/permissionRequestRepository.js";
import type { PermissionRequestModelLike } from "../command-security/permissions-and-delegation/permissionRequestRepository.js";
import { appliesToType, isPermissionRequestStatus, isPermissionRequestType } from "../command-security/permissions-and-delegation/permissionRequestTypes.js";
import type { PermissionRequestRecord, PermissionRequestStatus, PermissionRequestType } from "../command-security/permissions-and-delegation/permissionRequestTypes.js";
import {
  RESTRICTION_INPUT_IDS,
  parsePermissionList,
  restrictionFromModal,
  unreadableRestriction,
  compareRequestedApproved
} from "../command-security/permissions-and-delegation/permissionRequestApproval.js";
import {
  displayPermissionRequest,
  orderPermissionRequests,
  permissionRequestButtons
} from "../command-presentation/permissionRequestMessages.js";
import { validatePermissionRequest } from "../command-security/permissions-and-delegation/permissionRequestValidation.js";
import { deferEphemeralResponder } from "../command-presentation/ephemeralResponder.js";
import { sendTextPages } from "../command-presentation/textPagination.js";
import type { Proven, ExactKeys } from "../../shared/dependencyKeyContract.js";
import type { DiscordReplyPayload } from "./discordInteractionPorts.js";
import { isGuildOwnerOrGlobalCode } from "../command-security/admin-access/adminAccessResolver.js";

type Channel = { id: string; send?(payload: DiscordReplyPayload): Promise<unknown> };
type RequesterMember = { id: string; send?(payload: DiscordReplyPayload): Promise<unknown> };
type Guild = {
  id: string;
  ownerId?: string;
  fetchOwner?: () => Promise<{ id?: string; user?: { id?: string } | null } | null>;
  channels?: { fetch?: (id: string) => Promise<Channel | null> };
  members?: { fetch?: (id: string) => Promise<RequesterMember | null> };
};

type ModalSubmission = {
  customId?: string;
  user?: { id?: string } | null;
  fields?: { getTextInputValue?: (id: string) => string };
  isFromMessage?: () => boolean;
  update?: (payload: DiscordReplyPayload) => Promise<unknown>;
  deferUpdate?: () => Promise<unknown>;
  editReply?: (payload: DiscordReplyPayload) => Promise<unknown>;
  reply?: (payload: DiscordReplyPayload) => Promise<unknown>;
};

type Interaction = BaseChatInputInteraction<Guild> & AlwaysReplies & {
  customId?: string;
  user?: { id?: string; username?: string } | null;
  globalAccessCodeAuthorized?: boolean;
  options?: StringOption & {
    getInteger?: (name: string, required?: boolean) => number | null;
  };
  isButton?: () => boolean;
  update?(payload: DiscordReplyPayload): Promise<unknown>;
  deferUpdate?(): Promise<unknown>;
  deferReply?(options: { ephemeral: boolean }): Promise<unknown>;
  editReply?(payload: DiscordReplyPayload): Promise<unknown>;
  followUp?(payload: DiscordReplyPayload): Promise<unknown>;
  showModal?(modal: APIModalInteractionResponseCallbackData): Promise<unknown>;
  awaitModalSubmit?: (options: { time: number; filter: (submission: ModalSubmission) => boolean }) => Promise<ModalSubmission | null>;
};

type Deps = {
  PermissionRequestModel: PermissionRequestModelLike;
  getGuildSettings: (guildId: string) => Promise<{ permissionRequestChannelId?: string | null } | null>;
};

const MODAL_TIMEOUT_MS = 5 * 60 * 1000;
const MODAL_VALUE_MAX_LENGTH = 1000;

function newRequestId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function isOwner(interaction: Interaction): Promise<boolean> {
  return isGuildOwnerOrGlobalCode(interaction);
}

export function restrictionModal(record: PermissionRequestRecord, customId: string): APIModalInteractionResponseCallbackData {
  const optional = [
    { field: "amount" as const, id: RESTRICTION_INPUT_IDS.amount, label: "Cantitate maxima (gol = cea ceruta)", value: record.amount != null ? String(record.amount) : "" },
    { field: "permissions" as const, id: RESTRICTION_INPUT_IDS.permissions, label: "Permisiuni (gol = cele cerute)", value: (record.permissions ?? []).join(", ") },
    { field: "botId" as const, id: RESTRICTION_INPUT_IDS.botId, label: "Bot executor (gol = cel cerut)", value: record.botId ?? "" }
  ].filter(entry => appliesToType(record.type, entry.field));

  const rows = [
    { id: RESTRICTION_INPUT_IDS.target, label: "Tinta aprobata", value: record.target ?? "", required: true },
    { id: RESTRICTION_INPUT_IDS.action, label: "Actiunea aprobata", value: record.action ?? "", required: true },
    ...optional.map(entry => ({ id: entry.id, label: entry.label, value: entry.value, required: false })),
    { id: RESTRICTION_INPUT_IDS.duration, label: "Valabilitate (ex. 30m, 2h, 1d)", value: requestedDurationLabel(record), required: false }
  ];
  return {
    custom_id: customId,
    title: "Aproba cererea (poti restrange)",
    components: rows.map(row => ({
      type: ComponentType.ActionRow,
      components: [{
        type: ComponentType.TextInput,
        custom_id: row.id,
        label: row.label.slice(0, 45),
        style: TextInputStyle.Short,
        required: row.required,
        value: row.value.slice(0, MODAL_VALUE_MAX_LENGTH),
        max_length: MODAL_VALUE_MAX_LENGTH
      }]
    }))
  };
}

function isPermissionRequestInteraction(interaction: unknown): boolean {
  const route = readCommandRoute(interaction);
  if (route.kind === "button") return route.customId.startsWith("permission-request:");
  return matchesCommand(interaction, { commandNames: ["permission-request", "permission-requests"] });
}

function buildCommandHandler(deps: Deps): CommandHandler<Interaction> {
  const repository = createPermissionRequestRepository(deps.PermissionRequestModel);

  async function decide(interaction: Interaction, guild: Guild, decision: "approve" | "reject", requestId: string): Promise<unknown> {
    if (!(await isOwner(interaction))) {
      return interaction.reply({ content: "Doar proprietarul serverului poate decide cererile de securitate.", ephemeral: true });
    }
    const ownerId = interaction.user?.id ?? "";
    const pending = await repository.read(guild.id, requestId);
    if (!pending || pending.status !== "pending") {
      const notice = "Cererea nu mai este activa sau a expirat.";
      return interaction.update ? interaction.update({ content: notice, components: [] }) : interaction.reply({ content: notice, ephemeral: true });
    }

    let restriction = {};
    let modalSubmission: ModalSubmission | null = null;
    if (decision === "approve" && interaction.showModal && interaction.awaitModalSubmit) {
      const modalId = `permission-request-modal:${requestId}:${Date.now().toString(36)}`;
      await interaction.showModal(restrictionModal(pending, modalId));
      const submission = await interaction.awaitModalSubmit({
        time: MODAL_TIMEOUT_MS,
        filter: entry => entry.customId === modalId && entry.user?.id === ownerId
      }).catch(() => null);
      if (!submission) return undefined;
      modalSubmission = submission;
      const read = (id: string): string => submission.fields?.getTextInputValue?.(id) ?? "";
      const refuse = (problem: string): Promise<unknown> | undefined => submission.reply
        ? submission.reply({ content: `Aprobarea nu a fost aplicata. ${problem}`, ephemeral: true })
        : undefined;
      const submitted = {
        target: read(RESTRICTION_INPUT_IDS.target),
        action: read(RESTRICTION_INPUT_IDS.action),
        amount: read(RESTRICTION_INPUT_IDS.amount),
        permissions: read(RESTRICTION_INPUT_IDS.permissions),
        botId: read(RESTRICTION_INPUT_IDS.botId),
        duration: read(RESTRICTION_INPUT_IDS.duration)
      };
      const unreadable = unreadableRestriction(submitted);
      if (unreadable) return refuse(unreadable);
      restriction = restrictionFromModal(pending, submitted);

      const verdict = validateRestrictionIsSubset(pending, restriction);
      if (!verdict.ok) {
        return refuse(verdict.problem);
      }
      restriction = verdict.restriction;
    }

    const submittedFromMessage = modalSubmission === null || modalSubmission.isFromMessage === undefined || modalSubmission.isFromMessage();
    const source = modalSubmission ?? interaction;
    const acknowledged = submittedFromMessage && source.deferUpdate !== undefined && source.editReply !== undefined;
    if (acknowledged) await source.deferUpdate?.();

    const respond = (payload: { content: string; allowedMentions?: { parse: readonly string[]; users: readonly string[] } }): Promise<unknown> | undefined => {
      if (acknowledged) return source.editReply?.({ ...payload, components: [] });
      if (modalSubmission) {
        if (modalSubmission.update && submittedFromMessage) {
          return modalSubmission.update({ ...payload, components: [] });
        }
        return modalSubmission.reply ? modalSubmission.reply({ ...payload, ephemeral: true }) : undefined;
      }
      return interaction.update
        ? interaction.update({ ...payload, components: [] })
        : interaction.reply({ ...payload, ephemeral: true });
    };

    const record = await repository.resolve(guild.id, requestId, decision === "approve" ? "approved" : "rejected", ownerId, restriction);
    if (!record) {
      const notice = "Cererea nu mai este activa sau a expirat.";
      return respond({ content: notice });
    }

    const decided = decision === "approve" ? "Aprobata" : "Respinsa";
    const requesterNotice = decision === "approve"
      ? "cererea ta de securitate a fost aprobata; ai o singura fereastra pentru operatiunea aprobata."
      : "cererea ta de securitate a fost respinsa de owner.";
    const requester = guild.members?.fetch ? await guild.members.fetch(record.requesterId).catch(() => null) : null;
    const delivered = requester?.send
      ? await requester.send({ content: requesterNotice, allowedMentions: { parse: [] } }).then(() => true).catch(() => false)
      : false;
    const comparison = decision === "approve" ? compareRequestedApproved(record) + String.fromCharCode(10) : "";
    const content = `${decided}: ${displayPermissionRequest(record)}\n${comparison}<@${record.requesterId}> ${requesterNotice}\n`
      + (delivered ? "Notificare directa trimisa solicitantului." : "Notificarea directa nu a putut fi livrata; decizia ramane in acest canal.");
    const allowedMentions = { parse: [], users: [record.requesterId] };
    return respond({ content, allowedMentions });
  }

  async function listRequests(interaction: Interaction, guild: Guild): Promise<unknown> {
    if (!(await isOwner(interaction))) {
      return interaction.reply({ content: "Doar proprietarul serverului poate vedea lista cererilor de securitate.", ephemeral: true });
    }
    const statusOption = interaction.options?.getString("status", false)?.trim();
    const typeOption = interaction.options?.getString("type", false)?.trim();
    const filters: { status?: PermissionRequestStatus; type?: PermissionRequestType } = {};
    if (isPermissionRequestStatus(statusOption)) filters.status = statusOption;
    if (isPermissionRequestType(typeOption)) filters.type = typeOption;
    const responder = await deferEphemeralResponder(interaction);
    const records = await repository.list(guild.id, filters, 200);
    const ordered = orderPermissionRequests(records, Date.now());
    return sendTextPages(responder, ordered.map(displayPermissionRequest), "Nu exista cereri de securitate.", true);
  }

  async function createRequest(interaction: Interaction, guild: Guild): Promise<unknown> {
    const typeOption = interaction.options?.getString("type", true)?.trim();
    if (!isPermissionRequestType(typeOption)) {
      return interaction.reply({ content: "Tipul cererii nu este valid.", ephemeral: true });
    }
    const reason = interaction.options?.getString("reason", true)?.trim() ?? "";
    const validation = validatePermissionRequest({
      type: typeOption,
      target: interaction.options?.getString("target", true) ?? "",
      action: interaction.options?.getString("action", true) ?? "",
      reason,
      amount: interaction.options?.getInteger?.("amount", false) ?? null,
      permissions: parsePermissionList(interaction.options?.getString("permissions", false) ?? ""),
      botId: interaction.options?.getString("bot", false) ?? null,
      duration: interaction.options?.getString("duration", false) ?? ""
    });
    if (!validation.ok) {
      return interaction.reply({ content: validation.problem, ephemeral: true });
    }
    const validated = validation.value;

    const responder = await deferEphemeralResponder(interaction);
    const settings = await deps.getGuildSettings(guild.id);
    const channelId = settings?.permissionRequestChannelId;
    const channel = channelId && guild.channels?.fetch ? await guild.channels.fetch(channelId).catch(() => null) : null;
    if (!channel?.send) {
      return responder.reply({ content: "Canalul de cereri de securitate nu este configurat sau nu este disponibil.", ephemeral: true });
    }

    const requestId = newRequestId();
    const record = await repository.create({
      requestId,
      guildId: guild.id,
      type: typeOption,
      requesterId: interaction.user?.id ?? "",
      target: validated.target,
      action: validated.action,
      amount: validated.amount,
      permissions: validated.permissions,
      botId: validated.botId,
      reason,
      ttlMs: validated.ttlMs
    });
    if (!record) {
      return responder.reply({ content: "Cererea nu a putut fi salvata. Reincearca.", ephemeral: true });
    }

    try {
      await channel.send({
        content: `${guild.ownerId ? `<@${guild.ownerId}> ` : ""}Cerere de aprobare de securitate: ${displayPermissionRequest(record)}`,
        components: permissionRequestButtons(record._id),
        allowedMentions: guild.ownerId ? { parse: [], users: [guild.ownerId] } : { parse: [] }
      });
    } catch (error: unknown) {
      await repository.cancelUndelivered(guild.id, requestId).catch(() => false);
      await responder.reply({
        content: "Nu am putut livra cererea in canalul de aprobare; cererea a fost anulata. Reincearca.",
        ephemeral: true
      });
      return handledCommandError(errorDetail(error));
    }
    return responder.reply({ content: "Cererea a fost trimisa proprietarului serverului.", ephemeral: true });
  }

  async function handle(interaction: Interaction): Promise<unknown> {
    const guild = interaction.guild;
    if (!guild || !interaction.user?.id) {
      return interaction.reply({ content: "Comanda este disponibila doar pe server.", ephemeral: true });
    }
    if (interaction.isButton?.() === true) {
      const match = /^permission-request:(approve|reject):(.+)$/.exec(interaction.customId ?? "");
      if (!match) return undefined;
      return decide(interaction, guild, match[1] === "approve" ? "approve" : "reject", match[2]);
    }
    if (interaction.commandName === "permission-requests") return listRequests(interaction, guild);
    return createRequest(interaction, guild);
  }

  return {
    canHandle: (interaction: unknown): boolean => isPermissionRequestInteraction(interaction),
    handle
  };
}

export default { buildCommandHandler };

export const PERMISSION_REQUEST_HANDLER_KEYS = [
  "PermissionRequestModel",
  "getGuildSettings"
] as const;

export type PermissionRequestKeysProof = Proven<ExactKeys<Parameters<typeof buildCommandHandler>[0], typeof PERMISSION_REQUEST_HANDLER_KEYS>>;
