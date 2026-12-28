"use strict";

import { handledCommandError } from "../command-security/admin-access/commandOutcome.js";
import type { DiscordReplyPayload } from "../../shared/discordReplyPayload.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { InteractionMessage } from "../command-presentation/paginationTypes.js";
import type {
  ChatInputInteraction,
  StringOption,
  SubcommandGroupOption,
  SubcommandOption,
  UserOption
} from "./discordInteractionPorts.js";

import type { BugReportRecord, SaveReportResult, UserComplaintRecord } from "../feedback/reportRepository.js";
import type { CommandHandler } from "../command-registry/commandHandler.js";
import { matchesCommand } from "../command-registry/commandMatch.js";
import { REPORT_TYPES } from "../feedback/reportTypes.js";
import { errorDetail } from "../../shared/errors.js";
import { containsExternalLink } from "../moderation/moderationInputPolicy.js";

import { ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } from "discord.js";
import type { Proven, ExactKeys } from "../../shared/dependencyKeyContract.js";
import { tr, type TextPerLanguage } from "../../shared/language/botLanguage.js";

interface DiscordUser {
  id: string;
  bot?: boolean;
  username?: string;
}

interface ModalSubmit {
  customId: string;
  user?: DiscordUser | null;
  deferred?: boolean;
  replied?: boolean;
  fields: { getTextInputValue(id: string): string };
  deferReply?(options?: { flags?: number }): Promise<unknown>;
  editReply?(payload: DiscordReplyPayload): Promise<unknown>;
  reply?(payload: DiscordReplyPayload): Promise<unknown>;
  followUp?(payload: DiscordReplyPayload): Promise<unknown>;
}

type DiscordInteraction = ChatInputInteraction<
  SubcommandOption & SubcommandGroupOption & StringOption & UserOption<DiscordUser>
> & {
  user?: DiscordUser | null;
  showModal?(modal: unknown): Promise<unknown>;
  awaitModalSubmit?(options: { time: number; filter(interaction: ModalSubmit): boolean }): Promise<ModalSubmit>;
};

interface ReportDeclaredKeysDeps {
  logger(level: string, context: string, message: string, meta?: unknown): void;
  enforceCooldown(interaction: DiscordInteraction, command: string): Promise<boolean>;
  safeDefer(interaction: DiscordInteraction, ephemeral?: boolean): Promise<void>;
  safeEdit(interaction: DiscordInteraction, payload: unknown): Promise<InteractionMessage | null>;
  findGameAndSuggestion(query: string, games: readonly GameConfig[]): { game: GameConfig | null; suggestion: GameConfig | null };
  saveBug(input: { guildId: string; reportType: string; gameKey: string; description: string; authorId: string }): Promise<SaveReportResult<BugReportRecord>>;
  saveComplaint(input: { guildId: string; reporterId: string; targetId: string; reason: string }): Promise<SaveReportResult<UserComplaintRecord>>;
  listBugs(guildId: string): Promise<BugReportRecord[]>;
  listComplaints(guildId: string): Promise<UserComplaintRecord[]>;
  removeBug(guildId: string, id: string): Promise<boolean>;
  removeComplaint(guildId: string, id: string): Promise<boolean>;
  adminAlert(kind: string, title: TextPerLanguage, body: TextPerLanguage, guildId?: string, subject?: string): Promise<unknown>;
  handlePagination<TItem, TEmbed>(message: InteractionMessage, userId: string, prefix: string, items: TItem[], pageSize: number, render: (page: number, totalPages: number) => TEmbed[]): Promise<void>;
  MessageFlags: { Ephemeral: number };
}

const REPORT_PAGE_SIZE = 8;
const MAX_REPORT_PAGE_CHARS = 3800;
const MODAL_TIMEOUT_MS = 10 * 60_000;
const DESCRIPTION_INPUT_ID = "description";

function reportTypeLabel(value: string): string {
  return REPORT_TYPES.find(type => type.value === value)?.label.toString() || value;
}

function modalFor(customId: string, title: string, label: string): InstanceType<typeof ModalBuilder> {
  const input = new TextInputBuilder()
    .setCustomId(DESCRIPTION_INPUT_ID)
    .setLabel(label)
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMinLength(5)
    .setMaxLength(1000);
  const row = new ActionRowBuilder<InstanceType<typeof TextInputBuilder>>().addComponents(input);
  return new ModalBuilder().setCustomId(customId).setTitle(title).addComponents(row);
}

async function awaitDescription(
  interaction: DiscordInteraction,
  title: string,
  label: string,
  ephemeralFlag: number
): Promise<{ submit: ModalSubmit; description: string } | null> {
  if (!interaction.showModal || !interaction.awaitModalSubmit || !interaction.user?.id) return null;
  const customId = `report:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
  await interaction.showModal(modalFor(customId, title, label));
  const submit = await interaction.awaitModalSubmit({
    time: MODAL_TIMEOUT_MS,
    filter: candidate => candidate.customId === customId && candidate.user?.id === interaction.user?.id
  }).catch(() => null);
  if (!submit) return null;
  const description = submit.fields.getTextInputValue(DESCRIPTION_INPUT_ID).replace(/\s+/g, " ").trim();
  if (!description) {
    await replyModal(submit, tr`Descrierea nu poate fi goala.`, ephemeralFlag).catch(() => undefined);
    return null;
  }
  return { submit, description };
}

async function replyModal(submit: ModalSubmit, payload: DiscordReplyPayload, flags: number): Promise<unknown> {
  if (!submit.deferred && !submit.replied && submit.deferReply) await submit.deferReply({ flags });
  if (submit.editReply) return submit.editReply(payload);
  if (submit.followUp) return submit.followUp({ ...(typeof payload === "object" && payload ? payload : { content: String(payload) }), flags });
  return submit.reply?.({ ...(typeof payload === "object" && payload ? payload : { content: String(payload) }), flags });
}

function withTypedText(message: string, typedText: string): string {
  return tr`${message}\nTextul tau, ca sa nu il scrii din nou:\n\`\`\`\n${typedText.replaceAll("```", "'''")}\n\`\`\``;
}

function bugLine(record: BugReportRecord): string {
  return tr`\`${record.id || tr`fara-id`}\` **${reportTypeLabel(record.reportType)}** | joc: \`${record.gameKey}\` | autor: <@${record.authorId}> | <t:${Math.floor(record.createdAt.getTime() / 1000)}:R>\n${record.description}`;
}

function complaintLine(record: UserComplaintRecord): string {
  return tr`\`${record.id || tr`fara-id`}\` reclamant: <@${record.reporterId}> | reclamat: <@${record.targetId}> | <t:${Math.floor(record.createdAt.getTime() / 1000)}:R>\n${record.reason}`;
}

type ModalSaveOutcome<TResult> =
  | { saved: true; result: TResult }
  | { saved: false; failure: ReturnType<typeof handledCommandError> };

function createReportInteractionHandler(deps: ReportDeclaredKeysDeps) {
  async function saveFromModal<TResult>({ submit, description }: { submit: ModalSubmit; description: string }, save: () => Promise<TResult>): Promise<ModalSaveOutcome<TResult>> {
    if (submit.deferReply) await submit.deferReply({ flags: deps.MessageFlags.Ephemeral });
    try {
      return { saved: true, result: await save() };
    } catch (error: unknown) {
      deps.logger("ERROR", "REPORT_INTERACTION", "Raportul trimis prin formular nu a putut fi salvat", errorDetail(error));
      await replyModal(submit, withTypedText(tr`Eroare: raportul nu a putut fi salvat. Incearca din nou.`, description), deps.MessageFlags.Ephemeral);
      return { saved: false, failure: handledCommandError(errorDetail(error)) };
    }
  }

  async function bug(interaction: DiscordInteraction, games: readonly GameConfig[], guildId: string): Promise<unknown> {
    if (!(await deps.enforceCooldown(interaction, "report bug"))) return undefined;
    const query = String(interaction.options.getString("joc", true) || "").trim();
    const { game, suggestion } = deps.findGameAndSuggestion(query, games);
    if (!game) return interaction.reply?.({ content: suggestion ? tr`Nu am gasit jocul. Te refereai la **${suggestion.name}**?` : tr`Nu am gasit jocul.`, flags: deps.MessageFlags.Ephemeral });
    const modal = await awaitDescription(interaction, tr`Raport de bug`, tr`Descrie problema`, deps.MessageFlags.Ephemeral);
    if (!modal) return undefined;
    if (containsExternalLink(modal.description)) return replyModal(modal.submit, withTypedText(tr`Descrierea nu poate contine linkuri. Descrie problema in text fara linkuri.`, modal.description), deps.MessageFlags.Ephemeral);
    const outcome = await saveFromModal(modal, () => deps.saveBug({
      guildId,
      reportType: String(interaction.options.getString("tip", true) || "altceva"),
      gameKey: game.key,
      description: modal.description,
      authorId: interaction.user?.id || ""
    }));
    if (!outcome.saved) return outcome.failure;
    const { result } = outcome;
    if (!result.created) return replyModal(modal.submit, tr`Problema exista deja. ID raport: \`${result.record.id}\`.`, deps.MessageFlags.Ephemeral);
    deps.adminAlert("report:bug", () => tr`Bug nou pentru ${game.name}`, () => `${result.record.description}\nID: ${result.record.id}`, guildId, result.record.id).catch(() => undefined);
    return replyModal(modal.submit, tr`OK: raportul de bug a fost salvat cu ID \`${result.record.id}\`.`, deps.MessageFlags.Ephemeral);
  }

  async function complaint(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    if (!(await deps.enforceCooldown(interaction, "report complaint"))) return undefined;
    const target = interaction.options.getUser("target", true);
    if (!target) return interaction.reply?.({ content: tr`Eroare: selecteaza un membru.`, flags: deps.MessageFlags.Ephemeral });
    if (target.id === interaction.user?.id) return interaction.reply?.({ content: tr`Eroare: nu te poti reclama pe tine.`, flags: deps.MessageFlags.Ephemeral });
    if (target.bot) return interaction.reply?.({ content: tr`Eroare: botii nu pot fi reclamati prin aceasta comanda.`, flags: deps.MessageFlags.Ephemeral });
    const modal = await awaitDescription(interaction, tr`Reclamatie membru`, tr`Motivul reclamatiei`, deps.MessageFlags.Ephemeral);
    if (!modal) return undefined;
    if (containsExternalLink(modal.description)) return replyModal(modal.submit, withTypedText(tr`Motivul reclamatiei nu poate contine linkuri. Descrie motivul in text fara linkuri.`, modal.description), deps.MessageFlags.Ephemeral);
    const outcome = await saveFromModal(modal, () =>
      deps.saveComplaint({ guildId, reporterId: interaction.user?.id || "", targetId: target.id, reason: modal.description }));
    if (!outcome.saved) return outcome.failure;
    const { result } = outcome;
    if (!result.created) return replyModal(modal.submit, tr`Ai trimis deja aceasta reclamatie. ID: \`${result.record.id}\`.`, deps.MessageFlags.Ephemeral);
    deps.adminAlert("report:complaint", () => tr`Reclamatie noua impotriva ${target.username || target.id}`, () => `${result.record.reason}\nID: ${result.record.id}`, guildId, result.record.id).catch(() => undefined);
    return replyModal(modal.submit, tr`OK: reclamatia a fost salvata cu ID \`${result.record.id}\`.`, deps.MessageFlags.Ephemeral);
  }

  async function list(interaction: DiscordInteraction, guildId: string, kind: "bugs" | "users"): Promise<unknown> {
    await deps.safeDefer(interaction, true);
    const rows: string[] = kind === "bugs" ? (await deps.listBugs(guildId)).map(bugLine) : (await deps.listComplaints(guildId)).map(complaintLine);
    if (!rows.length) return deps.safeEdit(interaction, kind === "bugs" ? tr`Nu exista rapoarte de bug.` : tr`Nu exista reclamatii impotriva membrilor.`);
    const pages: string[] = [];
    let current: string[] = [];
    let currentLength = 0;
    for (const rawRow of rows) {
      const row = rawRow.length > MAX_REPORT_PAGE_CHARS ? `${rawRow.slice(0, MAX_REPORT_PAGE_CHARS - 3)}...` : rawRow;
      const separator = current.length > 0 ? 2 : 0;
      if (current.length > 0 && (current.length >= REPORT_PAGE_SIZE || currentLength + separator + row.length > MAX_REPORT_PAGE_CHARS)) {
        pages.push(current.join("\n\n"));
        current = [row];
        currentLength = row.length;
      } else {
        current.push(row);
        currentLength += separator + row.length;
      }
    }
    if (current.length > 0) pages.push(current.join("\n\n"));
    const render = (page: number, totalPages: number) => [{
      title: kind === "bugs" ? tr`Rapoarte de bug` : tr`Reclamatii impotriva membrilor`,
      color: 0xe67e22,
      description: pages[page] ?? "",
      footer: { text: tr`Pagina ${page + 1}/${totalPages}` }
    }];
    const message = await deps.safeEdit(interaction, { embeds: render(0, pages.length) });
    if (message && interaction.user?.id) await deps.handlePagination(message, interaction.user.id, `report_${kind}`, pages, 1, render);
    return message;
  }

  async function remove(interaction: DiscordInteraction, guildId: string, kind: "bug" | "user"): Promise<unknown> {
    await deps.safeDefer(interaction, true);
    const id = String(interaction.options.getString("id", true) || "").trim();
    const removed = kind === "bug" ? await deps.removeBug(guildId, id) : await deps.removeComplaint(guildId, id);
    return deps.safeEdit(interaction, removed ? tr`OK: intrarea \`${id}\` a fost stearsa din lista ${kind === "bug" ? tr`de buguri` : tr`de reclamatii`}.` : tr`Nu exista ID-ul \`${id}\` in lista selectata.`);
  }

  async function handle(interaction: DiscordInteraction, games: readonly GameConfig[]): Promise<unknown> {
    const guildId = interaction.guild?.id;
    if (!guildId) return interaction.reply?.({ content: tr`Eroare: /report este guild-only.`, flags: deps.MessageFlags.Ephemeral });
    const group = interaction.options.getSubcommandGroup(false);
    const subcommand = interaction.options.getSubcommand(false);
    if (group === "list") return list(interaction, guildId, subcommand === "users" ? "users" : "bugs");
    if (group === "remove") return remove(interaction, guildId, subcommand === "user" ? "user" : "bug");
    return subcommand === "complaint" ? complaint(interaction, guildId) : bug(interaction, games, guildId);
  }

  return { handle };
}

function buildReportCommandHandler(target: ReportDeclaredKeysDeps) {
  const reports = createReportInteractionHandler(target);
  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => matchesCommand(interaction, { commandNames: ["report"] }),
    handle: async (interaction, games) => {
      try {
        return await reports.handle(interaction, games);
      } catch (error: unknown) {
        target.logger("ERROR", "REPORT_INTERACTION", "Eroare la /report", errorDetail(error));
        const payload = { content: tr`Eroare: raportul nu a putut fi procesat.`, flags: target.MessageFlags.Ephemeral };
        if ((interaction.deferred || interaction.replied) && interaction.followUp) await interaction.followUp(payload);
        else await interaction.reply?.(payload);
        return handledCommandError(errorDetail(error));
      }
    }
  };
  return { reports, ...command };
}

export default { createReportInteractionHandler, buildCommandHandler: buildReportCommandHandler };

export const REPORT_HANDLER_KEYS = [
  "MessageFlags",
  "adminAlert",
  "enforceCooldown",
  "findGameAndSuggestion",
  "handlePagination",
  "listBugs",
  "listComplaints",
  "logger",
  "removeBug",
  "removeComplaint",
  "safeDefer",
  "safeEdit",
  "saveBug",
  "saveComplaint"
] as const;

export type ReportKeysProof = Proven<ExactKeys<Parameters<typeof buildReportCommandHandler>[0], typeof REPORT_HANDLER_KEYS>>;
