import type { GuildSliceModel } from "../../../shared/guildDomainSliceStore.js";
import type { APIModalInteractionResponseCallbackData, JSONEncodable } from "discord.js";
import { requiredId } from "../../../shared/knownIds.js";
import { createFailureLog } from "../../../shared/failureLog.js";
import { dateNow, timeNow } from "../../../shared/clock.js";
import type { LoggerFunction } from "../../../shared/logging.js";
import { APPEAL_BUTTONS } from "../../command-routing/buttonIds.js";
import { isCommand, matchesCommandAnywhere, matchesGuildCommand, readInteractionSource } from "../../command-routing/commandMatch.js";
import type { CommandPath } from "../../command-catalog/commandPaths.js";
import { ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } from "discord.js";

import type { CommandHandler } from "../../command-routing/commandHandler.js";
import { appealButtons, appealDecisionMessage, appealDecisionNotice, appealMessage, appealSummary } from "./moderationAppealMessages.js";
import { sendPaginatedEdit } from "../../../shared/textPagination.js";
import { loadAdminAccessDoc } from "../../admin-access/adminAccessResolver.js";
import { displayAdminCommandAccessScope, resolveAdminCommandAccessForScope } from "../../admin-access/adminCommandAccessScope.js";
import adminPermissionGuard from "../../admin-access/adminPermissionGuard.js";
import type { AdminGuardInteraction, GuildModelLike } from "../../admin-access/adminGuardContracts.js";
import { createAcceptedAppealLift, type AppealLift } from "../acceptedAppealLift.js";
import { createCommandIntents } from "../../../shared/unfinishedCommands.js";
import type { OperationJournalModelLike } from "../../../shared/operationJournalContracts.js";
import type { AppealLiftIntent } from "../unfinishedAppealLift.js";
import { contestableSanction } from "../contestableSanctions.js";
import { appealChannelId, type AppealChannelSettings } from "../appealChannel.js";
import { SUBMITTED_APPEAL_STATUSES, createModerationCaseRepository, type AppealDecision, type ModerationCase, type ModerationCaseModelLike } from "../moderationCaseRepository.js";
import type { ModerationGuild } from "../moderationInteractionAdapters.js";
import { validateModerationText } from "../moderationInputPolicy.js";
import { createModerationStore } from "../moderationStore.js";
import { asyncMethodOf } from "../../../shared/objectMethods.js";
import { memberOf } from "../../../shared/unknownValues.js";
import { errorDetail, errorMessage } from "../../../shared/errors.js";
import { commandFailure } from "../../command-routing/commandFailure.js";
import { tr } from "../../../shared/language/botLanguage.js";
import type { GuildLanguageRunner } from "../../../shared/language/guildLanguage.js";
import type { DiscordReplyPayload } from "../../command-routing/discordInteractionPorts.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";

interface AppealSubmit {
  customId: string;
  user?: { id: string } | null;
  fields: { getTextInputValue: (id: string) => string };
  deferReply: (options: { flags: number }) => Promise<unknown>;
  editReply: (payload: DiscordReplyPayload) => Promise<unknown>;
}

interface AppealClient {
  channels: { fetch: (channelId: string) => Promise<unknown> };
  users: { send: (userId: string, payload: DiscordReplyPayload) => Promise<unknown> };
}

type AppealInteraction = Pick<AdminGuardInteraction, "member" | "memberPermissions"> & {
  customId?: string;
  commandName?: string;
  options?: { getString: (name: string, required?: boolean) => string | null };
  deferReply?: (options: { flags: number }) => Promise<unknown>;
  guild?: (ModerationGuild & AdminGuardInteraction["guild"]) | null;
  user?: { id: string } | null;
  client?: AppealClient;
  reply: (payload: DiscordReplyPayload) => Promise<unknown>;
  deferUpdate?: () => Promise<unknown>;
  editReply?: (payload: DiscordReplyPayload) => Promise<unknown>;
  followUp?: (payload: DiscordReplyPayload) => Promise<unknown>;
  showModal?: (modal: JSONEncodable<APIModalInteractionResponseCallbackData>) => Promise<unknown>;
  awaitModalSubmit?: (options: { time: number; filter: (submit: AppealSubmit) => boolean }) => Promise<AppealSubmit>;
};

interface AppealDeps {
  GuildModel: GuildSliceModel & GuildModelLike;
  GuildModerationModel: GuildSliceModel;
  ModerationCaseModel: ModerationCaseModelLike;
  OperationJournalModel: OperationJournalModelLike;
  MessageFlags: { Ephemeral: number };
  getGuildSettings: (guildId: string) => Promise<AppealChannelSettings | null>;
  guildLanguages: Pick<GuildLanguageRunner, "runLoaded">;
  logger: LoggerFunction;
}

const MODAL_TIMEOUT_MS = 10 * 60_000;
const APPEAL_INPUT_ID = "appeal";
const MAX_PENDING_SHOWN = 10;
const MAX_HISTORY_SHOWN = 25;
const SANCTION_COMMANDS: Record<ModerationCase["sanction"], CommandPath> = {
  timeout: "timeout add", mute: "mute add", warn: "warn add", kick: "kick", ban: "ban"
};

function alreadyContested(): string {
  return tr`Ai contestat deja aceasta sanctiune. Moderatorii iti raspund in privat.`;
}

function appealModal(customId: string): ModalBuilder {
  const input = new TextInputBuilder()
    .setCustomId(APPEAL_INPUT_ID)
    .setLabel(tr`De ce crezi ca este o greseala?`)
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMinLength(5)
    .setMaxLength(1000);
  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle(tr`Contesta sanctiunea`)
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input));
}

function buildCommandHandler(deps: AppealDeps): CommandHandler<AppealInteraction> {
  const cases = createModerationCaseRepository(deps.ModerationCaseModel);
  const liftAppealed = createAcceptedAppealLift({
    cases,
    GuildModel: createModerationStore(deps.GuildModel, deps.GuildModerationModel)
  });
  const recorded = createCommandIntents(deps);
  const ephemeral = (content: string): DiscordReplyPayload => ({ content, flags: deps.MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

  async function forwardAppeal(interaction: AppealInteraction, record: ModerationCase, appealText: string): Promise<boolean> {
    const channelId = appealChannelId(await deps.getGuildSettings(record.guildId));
    const send = channelId ? asyncMethodOf(await interaction.client?.channels.fetch(channelId), "send") : null;
    if (!send) return false;
    await send({ content: appealMessage(record, appealText), components: appealButtons(record._id), allowedMentions: { parse: [] } });
    return true;
  }

  async function recordAppeal(interaction: AppealInteraction, record: ModerationCase, rawText: string): Promise<string> {
    let appealText: ReturnType<typeof validateModerationText>;
    try {
      appealText = validateModerationText(rawText);
    } catch (error: unknown) {
      return errorMessage(error);
    }
    if (!appealText) return tr`Scrie de ce crezi ca sanctiunea este o greseala.`;
    if (!(await cases.submitAppeal(record._id, record.userId, appealText, dateNow()))) return alreadyContested();
    const announced = await forwardAppeal(interaction, record, appealText).catch((error: unknown) => {
      deps.logger("WARN", "MODERATION_APPEAL", "Contestatia este salvata, dar nu a putut fi anuntata in canalul moderatorilor", errorDetail(error));
      return false;
    });
    if (!announced) return tr`Contestatia a fost salvata pentru moderatorii serverului **${record.guildName}**, dar ei nu au putut fi anuntati acum. O gasesc in lista de contestatii, iar tu primesti raspunsul in privat.`;
    return tr`Contestatia a fost trimisa moderatorilor serverului **${record.guildName}**. Primesti raspunsul in privat.`;
  }

  async function contest(interaction: AppealInteraction): Promise<unknown> {
    await interaction.deferReply?.({ flags: deps.MessageFlags.Ephemeral });
    const choice = await contestableSanction(cases, requiredId(interaction.user?.id, "interaction.user"), optionsOf(interaction, "contest").text("server"));
    if (!choice) return interaction.editReply?.({ content: tr`Nu am gasit nicio sanctiune a ta pe acest server. Alege serverul din lista care apare cand completezi \`server\`.` });
    return deps.guildLanguages.runLoaded(choice.guildId, async () => interaction.editReply?.({
      content: choice.appealStatus === "none"
        ? await recordAppeal(interaction, choice, optionsOf(interaction, "contest").text("motiv"))
        : alreadyContested(),
      allowedMentions: { parse: [] }
    }));
  }

  async function listAppeals(interaction: AppealInteraction, guildId: string): Promise<unknown> {
    await interaction.deferReply?.({ flags: deps.MessageFlags.Ephemeral });
    const requested = optionsOf(interaction, "contest-list").textIfGiven("stare") ?? "pending";
    const status = memberOf(SUBMITTED_APPEAL_STATUSES, requested);
    if (status === "pending") {
      const pending = await cases.appealsOf(guildId, "pending", MAX_PENDING_SHOWN + 1);
      const shown = pending.slice(0, MAX_PENDING_SHOWN);
      await interaction.editReply?.({
        content: !shown.length ? tr`Nu exista contestatii in asteptare.`
          : pending.length > shown.length ? tr`Cele mai vechi ${shown.length} contestatii in asteptare. Dupa ce le decizi, ruleaza din nou comanda pentru restul.`
            : tr`Contestatii in asteptare: **${shown.length}**.`
      });
      for (const record of shown) {
        await interaction.followUp?.({
          content: appealMessage(record, record.appealText), components: appealButtons(record._id),
          flags: deps.MessageFlags.Ephemeral, allowedMentions: { parse: [] }
        });
      }
      return undefined;
    }
    const history = await cases.appealsOf(guildId, status, MAX_HISTORY_SHOWN);
    return sendPaginatedEdit(interaction, async payload => interaction.editReply?.(payload), history.map(record => `${appealSummary(record)}\n`), {
      emptyMessage: tr`Nu exista contestatii in aceasta lista.`, allowedMentions: { parse: [] }
    });
  }

  async function openAppeal(interaction: AppealInteraction, record: ModerationCase): Promise<unknown> {
    const userId = interaction.user?.id;
    if (userId !== record.userId) return interaction.reply(ephemeral(tr`Doar membrul sanctionat poate contesta.`));
    if (record.appealStatus !== "none") return interaction.reply(ephemeral(alreadyContested()));
    if (!interaction.showModal || !interaction.awaitModalSubmit) return interaction.reply(ephemeral(tr`Contestatia nu poate fi scrisa acum. Reincearca.`));

    const modalId = `moderation-appeal-text:${record._id}:${timeNow().toString(36)}`;
    await interaction.showModal(appealModal(modalId));
    const submit = await interaction.awaitModalSubmit({
      time: MODAL_TIMEOUT_MS,
      filter: candidate => candidate.customId === modalId && candidate.user?.id === userId
    }).catch(() => null);
    if (!submit) return undefined;
    await submit.deferReply({ flags: deps.MessageFlags.Ephemeral });

    return submit.editReply({ content: await recordAppeal(interaction, record, submit.fields.getTextInputValue(APPEAL_INPUT_ID)) });
  }

  async function mayDecide(interaction: AppealInteraction, record: ModerationCase): Promise<boolean> {
    if (adminPermissionGuard.isGuildAdmin(interaction)) return true;
    const access = await loadAdminAccessDoc({ GuildModel: deps.GuildModel }, record.guildId);
    return adminPermissionGuard.hasConfiguredAdminRole(interaction, resolveAdminCommandAccessForScope(access, SANCTION_COMMANDS[record.sanction]));
  }

  async function wasAcceptedWithoutLift(record: ModerationCase): Promise<boolean> {
    if (record.sanction === "kick") return false;
    return (await cases.read(record._id))?.appealStatus === "accepted";
  }

  async function acceptAppeal(guild: ModerationGuild, record: ModerationCase, moderatorId: string): Promise<AppealLift | "already-decided"> {
    const decidedNow = await cases.decideAppeal(guild.id, record._id, "accepted", moderatorId);
    if (!decidedNow && !(await wasAcceptedWithoutLift(record))) return "already-decided";
    try {
      const lift = await liftAppealed(guild, record, moderatorId);
      return !decidedNow && lift === "inactive" ? "already-decided" : lift;
    } catch (error: unknown) {
      await cases.reopenAppeal(record._id);
      throw commandFailure(error, tr`Sanctiunea nu a putut fi ridicata, deci contestatia ramane deschisa. Verifica permisiunile botului si reincearca.`);
    }
  }

  async function decideAppeal(interaction: AppealInteraction, guild: ModerationGuild, record: ModerationCase, decision: AppealDecision): Promise<unknown> {
    const moderatorId = requiredId(interaction.user?.id, "interaction.user");
    if (!(await mayDecide(interaction, record))) return interaction.reply(ephemeral(tr`Doar un moderator care poate folosi \`${displayAdminCommandAccessScope(SANCTION_COMMANDS[record.sanction])}\` decide contestatiile.`));
    if (moderatorId === record.userId) return interaction.reply(ephemeral(tr`Nu poti decide propria contestatie.`));
    await interaction.deferUpdate?.();
    const lift = decision === "accepted"
      ? await recorded("appeal-lift", { guildId: guild.id, caseId: record._id, moderatorId } satisfies AppealLiftIntent, () => acceptAppeal(guild, record, moderatorId))
      : await cases.decideAppeal(guild.id, record._id, decision, moderatorId) ? null : "already-decided";
    if (lift === "already-decided") return interaction.followUp?.(ephemeral(tr`Contestatia a fost deja decisa.`));
    const notified = await Promise.resolve(interaction.client?.users.send(record.userId, {
      content: appealDecisionNotice(record, decision, lift, guild.name ?? guild.id), allowedMentions: { parse: [] }
    })).then(message => message !== undefined, createFailureLog(deps.logger, "MODERATION_APPEAL").instead("users.send", false, guild.id));
    return interaction.editReply?.({
      content: appealDecisionMessage(record, decision, moderatorId, lift, notified), components: [], allowedMentions: { parse: [] }
    });
  }

  async function handle(interaction: AppealInteraction): Promise<unknown> {
    if (isCommand(interaction, "contest")) return contest(interaction);
    if (isCommand(interaction, "contest-list")) return interaction.guild ? listAppeals(interaction, interaction.guild.id) : undefined;
    const pressed = APPEAL_BUTTONS.read(interaction.customId);
    if (!pressed) return undefined;
    const record = await cases.read(pressed.subject);
    if (!record) return interaction.reply(ephemeral(tr`Contestatia nu mai este disponibila.`));
    return deps.guildLanguages.runLoaded(record.guildId, () => {
      if (pressed.action === "open") return openAppeal(interaction, record);
      const guild = interaction.guild;
      if (guild?.id !== record.guildId) return interaction.reply(ephemeral(tr`Contestatia nu mai este disponibila.`));
      return decideAppeal(interaction, guild, record, pressed.action === "accept" ? "accepted" : "rejected");
    });
  }

  return {
    canHandle: interaction => {
      const route = readInteractionSource(interaction);
      return route.kind === "button" ? APPEAL_BUTTONS.read(route.customId) !== null
        : matchesCommandAnywhere(interaction, "contest") || matchesGuildCommand(interaction, "contest-list");
    },
    handle
  };
}

export default { buildCommandHandler };
