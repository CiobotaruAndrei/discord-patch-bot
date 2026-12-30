import type { LoggerFunction } from "../../../shared/logging.js";
import { createFailureLog } from "../../../shared/failureLog.js";
import { MessageFlags } from "discord.js";
import { PERMISSION_REQUEST_BUTTONS } from "../../command-routing/buttonIds.js";
import { isCommand, matchesGuildCommand, readInteractionSource } from "../../command-routing/commandMatch.js";
import { ComponentType, TextInputStyle, type APIModalInteractionResponseCallbackData } from "discord.js";
import { requestedDurationLabel, validateRestrictionIsSubset } from "../approvalSubsetPolicy.js";

import type { AlwaysReplies, BaseChatInputInteraction, StringOption } from "../../command-routing/discordInteractionPorts.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import { createPermissionRequestRepository } from "../permissionRequestRepository.js";
import type { PermissionRequestModelLike } from "../permissionRequestRepository.js";
import { appliesToType, isPermissionRequestStatus, isPermissionRequestType } from "../permissionRequestTypes.js";
import type { PermissionRequestRecord, PermissionRequestStatus, PermissionRequestType } from "../permissionRequestTypes.js";
import {
  RESTRICTION_INPUT_IDS,
  parsePermissionList,
  restrictionFromModal,
  unreadableRestriction
} from "../permissionRequestApproval.js";
import { timeNow } from "../../../shared/clock.js";
import {
  displayPermissionRequest,
  orderPermissionRequests,
  permissionDecisionMessage,
  permissionDecisionNotice,
  permissionRequestButtons,
  stalePermissionRequestMessage
} from "./permissionRequestMessages.js";
import { validatePermissionRequest } from "../../approval-requests/permissionRequestValidation.js";
import { deferEphemeralResponder } from "../../command-presentation/ephemeralResponder.js";
import { sendTextPages } from "../../../shared/textPagination.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import type { DiscordReplyPayload } from "../../command-routing/discordInteractionPorts.js";
import { isGuildOwnerOrGlobalCode } from "../../admin-access/adminAccessResolver.js";
import { commandFailure } from "../../command-routing/commandFailure.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";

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
  deferReply?(options: { flags: number }): Promise<unknown>;
  editReply?(payload: DiscordReplyPayload): Promise<unknown>;
  followUp?(payload: DiscordReplyPayload): Promise<unknown>;
  showModal?(modal: APIModalInteractionResponseCallbackData): Promise<unknown>;
  awaitModalSubmit?: (options: { time: number; filter: (submission: ModalSubmission) => boolean }) => Promise<ModalSubmission | null>;
};

type Deps = {
  logger: LoggerFunction;
  PermissionRequestModel: PermissionRequestModelLike;
  getGuildSettings: (guildId: string) => Promise<{ permissionRequestChannelId?: string | null } | null>;
};

const MODAL_TIMEOUT_MS = 5 * 60 * 1000;
const MODAL_VALUE_MAX_LENGTH = 1000;

function newRequestId(): string {
  return `${timeNow().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function isOwner(interaction: Interaction): Promise<boolean> {
  return isGuildOwnerOrGlobalCode(interaction);
}

export function restrictionModal(record: PermissionRequestRecord, customId: string): APIModalInteractionResponseCallbackData {
  const optional = [
    { field: "amount" as const, id: RESTRICTION_INPUT_IDS.amount, label: tr`Cantitate maxima (gol = cea ceruta)`, value: record.amount != null ? String(record.amount) : "" },
    { field: "permissions" as const, id: RESTRICTION_INPUT_IDS.permissions, label: tr`Permisiuni (gol = cele cerute)`, value: (record.permissions ?? []).join(", ") },
    { field: "botId" as const, id: RESTRICTION_INPUT_IDS.botId, label: tr`Bot executor (gol = cel cerut)`, value: record.botId ?? "" }
  ].filter(entry => appliesToType(record.type, entry.field));

  const rows = [
    { id: RESTRICTION_INPUT_IDS.target, label: tr`Tinta aprobata`, value: record.target ?? "", required: true },
    { id: RESTRICTION_INPUT_IDS.action, label: tr`Actiunea aprobata`, value: record.action ?? "", required: true },
    ...optional.map(entry => ({ id: entry.id, label: entry.label, value: entry.value, required: false })),
    { id: RESTRICTION_INPUT_IDS.duration, label: tr`Valabilitate (ex. 30m, 2h, 1d)`, value: requestedDurationLabel(record), required: false }
  ];
  return {
    custom_id: customId,
    title: tr`Aproba cererea (poti restrange)`,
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

function modalInputIds(modal: APIModalInteractionResponseCallbackData): ReadonlySet<string> {
  return new Set(modal.components.flatMap(row => row.type === ComponentType.ActionRow ? row.components.map(input => input.custom_id) : []));
}

function isPermissionRequestInteraction(interaction: unknown): boolean {
  const route = readInteractionSource(interaction);
  if (route.kind === "button") return PERMISSION_REQUEST_BUTTONS.read(route.customId) !== null;
  return matchesGuildCommand(interaction, "permission-request", "permission-requests");
}

function buildCommandHandler(deps: Deps): CommandHandler<Interaction> {
  const failures = createFailureLog(deps.logger, "PERMISSION_REQUEST");
  const repository = createPermissionRequestRepository(deps.PermissionRequestModel, failures);

  async function decide(interaction: Interaction, guild: Guild, decision: "approve" | "reject", requestId: string): Promise<unknown> {
    if (!(await isOwner(interaction))) {
      return interaction.reply({ content: tr`Doar proprietarul serverului poate decide cererile de securitate.`, flags: MessageFlags.Ephemeral });
    }
    const ownerId = interaction.user?.id ?? "";
    const pending = await repository.read(guild.id, requestId);
    if (!pending || pending.status !== "pending") {
      const notice = stalePermissionRequestMessage(pending);
      return interaction.update ? interaction.update({ content: notice, components: [] }) : interaction.reply({ content: notice, flags: MessageFlags.Ephemeral });
    }

    let restriction = {};
    let modalSubmission: ModalSubmission | null = null;
    if (decision === "approve" && interaction.showModal && interaction.awaitModalSubmit) {
      const modalId = `permission-request-modal:${requestId}:${timeNow().toString(36)}`;
      const modal = restrictionModal(pending, modalId);
      await interaction.showModal(modal);
      const submission = await interaction.awaitModalSubmit({
        time: MODAL_TIMEOUT_MS,
        filter: entry => entry.customId === modalId && entry.user?.id === ownerId
      }).catch(() => null);
      if (!submission) return undefined;
      modalSubmission = submission;
      const shownInputs = modalInputIds(modal);
      const read = (id: string): string => shownInputs.has(id) ? submission.fields?.getTextInputValue?.(id) ?? "" : "";
      const refuse = (problem: string): Promise<unknown> | undefined => submission.reply
        ? submission.reply({ content: tr`Aprobarea nu a fost aplicata. ${problem}`, flags: MessageFlags.Ephemeral })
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
        return modalSubmission.reply ? modalSubmission.reply({ ...payload, flags: MessageFlags.Ephemeral }) : undefined;
      }
      return interaction.update
        ? interaction.update({ ...payload, components: [] })
        : interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
    };

    const record = await repository.resolve(guild.id, requestId, decision === "approve" ? "approved" : "rejected", ownerId, restriction);
    if (!record) return respond({ content: stalePermissionRequestMessage(await repository.read(guild.id, requestId)) });

    const requester = guild.members?.fetch ? await guild.members.fetch(record.requesterId).catch(failures.instead("guild.members.fetch", null, guild.id)) : null;
    const delivered = requester?.send
      ? await requester.send({ content: permissionDecisionNotice(record), allowedMentions: { parse: [] } }).then(() => true).catch(failures.instead("requester.send", false, guild.id))
      : false;
    return respond({
      content: permissionDecisionMessage(record, delivered),
      allowedMentions: { parse: [], users: [record.requesterId] }
    });
  }

  async function listRequests(interaction: Interaction, guild: Guild): Promise<unknown> {
    if (!(await isOwner(interaction))) {
      return interaction.reply({ content: tr`Doar proprietarul serverului poate vedea lista cererilor de securitate.`, flags: MessageFlags.Ephemeral });
    }
    const options = optionsOf(interaction, "permission-requests list");
    const statusOption = options.textIfGiven("status")?.trim();
    const typeOption = options.textIfGiven("type")?.trim();
    const filters: { status?: PermissionRequestStatus; type?: PermissionRequestType } = {};
    if (isPermissionRequestStatus(statusOption)) filters.status = statusOption;
    if (isPermissionRequestType(typeOption)) filters.type = typeOption;
    const responder = await deferEphemeralResponder(interaction);
    const records = await repository.list(guild.id, filters, 200);
    const ordered = orderPermissionRequests(records, timeNow());
    return sendTextPages(responder, ordered.map(displayPermissionRequest), tr`Nu exista cereri de securitate.`, true);
  }

  async function createRequest(interaction: Interaction, guild: Guild): Promise<unknown> {
    const options = optionsOf(interaction, "permission-request");
    const typeOption = options.text("type").trim();
    if (!isPermissionRequestType(typeOption)) {
      return interaction.reply({ content: tr`Tipul cererii nu este valid.`, flags: MessageFlags.Ephemeral });
    }
    const reason = options.text("reason").trim();
    const validation = validatePermissionRequest({
      type: typeOption,
      target: options.text("target"),
      action: options.text("action"),
      reason,
      amount: options.integerIfGiven("amount"),
      permissions: parsePermissionList(options.textIfGiven("permissions") ?? ""),
      botId: options.textIfGiven("bot"),
      duration: options.textIfGiven("duration") ?? ""
    });
    if (!validation.ok) {
      return interaction.reply({ content: validation.problem, flags: MessageFlags.Ephemeral });
    }
    const validated = validation.value;

    const responder = await deferEphemeralResponder(interaction);
    const settings = await deps.getGuildSettings(guild.id);
    const channelId = settings?.permissionRequestChannelId;
    const channel = channelId && guild.channels?.fetch ? await guild.channels.fetch(channelId).catch(failures.instead("guild.channels.fetch", null, guild.id)) : null;
    if (!channel?.send) {
      return responder.reply({ content: tr`Canalul de cereri de securitate nu este configurat sau nu este disponibil.`, flags: MessageFlags.Ephemeral });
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
      return responder.reply({ content: tr`Cererea nu a putut fi salvata. Reincearca.`, flags: MessageFlags.Ephemeral });
    }

    try {
      await channel.send({
        content: tr`${guild.ownerId ? `<@${guild.ownerId}> ` : ""}Cerere de aprobare de securitate: ${displayPermissionRequest(record)}`,
        components: permissionRequestButtons(record._id),
        allowedMentions: guild.ownerId ? { parse: [], users: [guild.ownerId] } : { parse: [] }
      });
    } catch (error: unknown) {
      await repository.cancelUndelivered(guild.id, requestId).catch(failures.instead("repository.cancelUndelivered", false, guild.id));
      throw commandFailure(error, tr`Nu am putut livra cererea in canalul de aprobare; cererea a fost anulata. Reincearca.`);
    }
    return responder.reply({ content: tr`Cererea a fost trimisa proprietarului serverului.`, flags: MessageFlags.Ephemeral });
  }

  async function handle(interaction: Interaction): Promise<unknown> {
    const guild = interaction.guild;
    if (!guild || !interaction.user?.id) {
      return interaction.reply({ content: tr`Comanda este disponibila doar pe server.`, flags: MessageFlags.Ephemeral });
    }
    if (interaction.isButton?.() === true) {
      const pressed = PERMISSION_REQUEST_BUTTONS.read(interaction.customId);
      return pressed ? decide(interaction, guild, pressed.action, pressed.subject) : undefined;
    }
    if (isCommand(interaction, "permission-requests")) return listRequests(interaction, guild);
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
  "getGuildSettings", "logger"
] as const;

export type PermissionRequestKeysProof = Proven<ExactKeys<Parameters<typeof buildCommandHandler>[0], typeof PERMISSION_REQUEST_HANDLER_KEYS>>;
