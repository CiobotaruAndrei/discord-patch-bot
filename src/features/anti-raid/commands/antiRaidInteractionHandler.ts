import type { LoggerFunction } from "../../../shared/logging.js";
import { createFailureLog } from "../../../shared/failureLog.js";
import { MessageFlags } from "discord.js";
import { isOwnerOnlyCommandPath } from "../../command-catalog/commandCatalog.js";
import { isCommand, matchesCommandAnywhere, receivedSubcommand, subcommandOf } from "../../command-routing/commandMatch.js";
import type { AlwaysReplies, BaseChatInputInteraction, StringOption } from "../../command-routing/discordInteractionPorts.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import { createRaidIncidentRepository } from "../antiRaidIncidentRepository.js";
import type { RaidIncidentModelLike } from "../antiRaidIncidentRepository.js";
import { readThresholds } from "../antiRaidThresholds.js";
import { formatDuration } from "../../../shared/durationText.js";
import { timeNow } from "../../../shared/clock.js";
import { participantLines, statusLines } from "./antiRaidMessages.js";
import { addTrustedBot, listTrustedBots, removeTrustedBot } from "./antiRaidTrustedBotsCommand.js";
import type { TrustedRaidBotSettings } from "../trustedRaidBots.js";
import type { GuildWriteModel } from "../../guild-config/guildDocumentWrites.js";
import { sendTextPages } from "../../../shared/textPagination.js";
import { deferEphemeralResponder, type EphemeralResponder } from "../../command-presentation/ephemeralResponder.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import { isGuildOwnerOrGlobalCode } from "../../admin-access/adminAccessResolver.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";

type Guild = { id: string; ownerId?: string; fetchOwner?: () => Promise<{ id?: string; user?: { id?: string } | null } | null> };

type Interaction = BaseChatInputInteraction<Guild> & AlwaysReplies & {
  user?: { id?: string } | null;
  client?: { user?: { id?: string } | null };
  globalAccessCodeAuthorized?: boolean;
  deferReply?: (payload?: { flags?: number }) => Promise<unknown>;
  editReply?: (payload: { content: string }) => Promise<unknown>;
  options?: StringOption & {
    getSubcommand?(required?: true): string;
    getUser?: (name: string, required?: boolean) => { id?: string; bot?: boolean } | null;
    getBoolean?: (name: string, required?: boolean) => boolean | null;
  };
};

type Deps = {
  logger: LoggerFunction;
  RaidIncidentModel: RaidIncidentModelLike;
  GuildModel: GuildWriteModel;
  getGuildSettings: (guildId: string) => Promise<(TrustedRaidBotSettings & { antiRaidThresholds?: Record<string, unknown> | null }) | null>;
  runRaidIntervention: (guildId: string) => Promise<boolean>;
};

function isAntiRaidInteraction(interaction: unknown): boolean {
  return matchesCommandAnywhere(interaction, "anti-raid");
}

function plainAnswers(out: EphemeralResponder): (content: string) => Promise<unknown> {
  return content => out.reply({ content, flags: MessageFlags.Ephemeral });
}

function buildCommandHandler(deps: Deps): CommandHandler<Interaction> {
  const failures = createFailureLog(deps.logger, "ANTI_RAID");
  const incidents = createRaidIncidentRepository(deps.RaidIncidentModel);

  async function triggerIntervention(guildId: string): Promise<boolean> {
    return deps.runRaidIntervention(guildId).catch(failures.instead("runRaidIntervention", false, guildId));
  }

  async function thresholdsFor(guildId: string) {
    const settings = await deps.getGuildSettings(guildId);
    return readThresholds(settings?.antiRaidThresholds);
  }

  async function showStatus(guild: Guild, out: EphemeralResponder): Promise<unknown> {
    const incident = await incidents.active(guild.id) ?? await incidents.latest(guild.id);
    const thresholds = await thresholdsFor(guild.id);
    return sendTextPages(
      out,
      statusLines(incident, thresholds.safetyPeriodMs, timeNow()),
      tr`Nu exista niciun incident anti-raid pentru acest server.`,
      true
    );
  }

  async function showParticipants(interaction: Interaction, guild: Guild, out: EphemeralResponder): Promise<unknown> {
    const requestedId = optionsOf(interaction, "anti-raid participant-list").textIfGiven("incident-id")?.trim();
    const incident = requestedId
      ? await incidents.read(requestedId)
      : await incidents.active(guild.id) ?? await incidents.latest(guild.id);

    if (requestedId && incident && incident.guildId !== guild.id) {
      return out.reply({ content: tr`Incidentul cerut apartine altui server.`, flags: MessageFlags.Ephemeral });
    }
    return sendTextPages(
      out,
      incident ? participantLines(incident) : [],
      tr`Nu exista participanti de afisat pentru incidentul cerut.`,
      true
    );
  }

  async function forceStart(guild: Guild, out: EphemeralResponder): Promise<unknown> {
    const existing = await incidents.active(guild.id);
    if (existing?.dryRun) {
      await incidents.resolveDryRuns(guild.id);
    } else if (existing) {
      return out.reply({
        content: tr`Exista deja un incident activ: \`${existing._id}\` (etapa ${existing.stage}). Foloseste \`/anti-raid status\`.`,
        flags: MessageFlags.Ephemeral
      });
    }
    const respond = plainAnswers(out);
    const incident = await incidents.open({
      guildId: guild.id,
      triggerReason: tr`confirmat manual de owner prin /anti-raid force-start`,
      manual: true,
      stage: "confirmed"
    }).catch(failures.instead("incidents.open", null, guild.id));
    if (!incident) {
      return respond(tr`Nu am putut porni incidentul. Reincearca.`);
    }
    const started = await triggerIntervention(guild.id);
    const { safetyPeriodMs } = await thresholdsFor(guild.id);
    const nextSteps = tr`Niciun canal nu este blocat inca: canalele si participantii intra in incident cand botul detecteaza atacul, iar pe cine lipseste il adaugi cu \`/anti-raid participant-add\`. Fara participanti, incidentul trece singur in restaurare dupa ${formatDuration(safetyPeriodMs)} fara activitate.`;
    return respond(started
      ? tr`Raid confirmat manual. Incident \`${incident._id}\`; interventia a pornit. ${nextSteps}`
      : tr`Raid confirmat manual. Incident \`${incident._id}\`. Interventia automata nu este disponibila in acest proces; foloseste \`/anti-raid status\` ca sa urmaresti incidentul.`);
  }

  async function forceStop(interaction: Interaction, guild: Guild, out: EphemeralResponder): Promise<unknown> {
    if (!optionsOf(interaction, "anti-raid force-stop").confirmed("confirm")) {
      return out.reply({ content: tr`Trebuie sa confirmi cu \`confirm:true\`.`, flags: MessageFlags.Ephemeral });
    }
    const incident = await incidents.active(guild.id);
    if (!incident) {
      return out.reply({ content: tr`Nu exista niciun incident activ de incheiat.`, flags: MessageFlags.Ephemeral });
    }
    if (incident.stage === "suspected") {
      return out.reply({
        content: tr`Comanda se poate folosi numai dupa un raid confirmat. Incidentul curent este doar suspectat.`,
        flags: MessageFlags.Ephemeral
      });
    }
    const respond = plainAnswers(out);
    if (incident.stage === "recovery") {
      if (!(await incidents.requestClose(incident._id))) {
        return respond(tr`Incidentul \`${incident._id}\` s-a inchis intre timp.`);
      }
      const closing = await triggerIntervention(guild.id);
      return respond(closing
        ? tr`Am cerut inchiderea definitiva a incidentului \`${incident._id}\`, fara sa mai astept perioada de siguranta. Ce nu s-a putut restaura e listat in canalul anti-raid; sanctiunile aplicate raman.`
        : tr`Am cerut inchiderea definitiva a incidentului \`${incident._id}\`; se inchide la urmatorul ciclu. Sanctiunile aplicate raman.`);
    }
    const moved = await incidents.stopByOwner(incident._id, incident.stage);
    if (!moved) {
      return respond(tr`Incidentul \`${incident._id}\` este deja in restaurare sau inchis.`);
    }
    const started = await triggerIntervention(guild.id);
    return respond(started
      ? tr`Interventia pentru \`${incident._id}\` a fost incheiata. Restaurarea controlata a pornit; canalele se deblocheaza dupa ${formatDuration((await thresholdsFor(guild.id)).safetyPeriodMs)} fara activitate de raid, iar sanctiunile aplicate raman.`
      : tr`Interventia pentru \`${incident._id}\` a fost incheiata. Restaurarea automata nu este disponibila in acest proces si va porni la urmatorul ciclu; sanctiunile aplicate raman.`);
  }

  async function addParticipant(interaction: Interaction, guild: Guild, out: EphemeralResponder): Promise<unknown> {
    const target = optionsOf(interaction, "anti-raid participant-add").user("utilizator");
    if (!target?.id) return out.reply({ content: tr`Alege un membru valid.`, flags: MessageFlags.Ephemeral });

    const incident = await incidents.active(guild.id);
    if (!incident) return out.reply({ content: tr`Nu exista niciun incident activ.`, flags: MessageFlags.Ephemeral });
    if (incident.stage === "recovery") {
      return out.reply({
        content: tr`Incidentul \`${incident._id}\` este deja in restaurare si nu mai primeste participanti adaugati manual. Daca atacul a reinceput, inchide-l cu \`/anti-raid force-stop confirm:true\`, apoi porneste unul nou cu \`/anti-raid force-start\`.`,
        flags: MessageFlags.Ephemeral
      });
    }
    if (guild.ownerId && target.id === guild.ownerId) {
      return out.reply({ content: tr`Proprietarul serverului nu poate fi adaugat ca participant.`, flags: MessageFlags.Ephemeral });
    }

    if (interaction.client?.user?.id === target.id) {
      return out.reply({ content: tr`Botul care aplica sanctiunile nu poate fi adaugat ca participant.`, flags: MessageFlags.Ephemeral });
    }

    if (incident.participants.some(entry => entry.userId === target.id)) {
      return out.reply({ content: tr`<@${target.id}> era deja in incidentul \`${incident._id}\`.`, flags: MessageFlags.Ephemeral });
    }

    const respond = plainAnswers(out);
    const added = await incidents.addParticipant(incident._id, target.id, target.bot === true);
    if (!added) {
      return respond(tr`<@${target.id}> nu a putut fi adaugat in incidentul \`${incident._id}\`: a fost adaugat intre timp sau lista de participanti este plina. Verifica \`/anti-raid participant-list\`.`);
    }
    const started = await triggerIntervention(guild.id);
    if (incident.dryRun) {
      return respond(tr`<@${target.id}> a fost adaugat in simularea \`${incident._id}\`. Nicio sanctiune nu se aplica in modul de testare.`);
    }
    const flow = target.bot === true
      ? tr`Fiind bot, primeste direct ban.`
      : tr`Intra in fluxul Mute 24h -> Timeout 24h -> Ban; treapta urmatoare se aplica numai daca cea dinainte esueaza.`;
    const outcome = started
      ? tr`Rezultatul apare in \`/anti-raid participant-list\`.`
      : tr`Interventia porneste la urmatorul ciclu.`;
    return respond(tr`<@${target.id}> a fost adaugat in incidentul \`${incident._id}\`. ${flow} ${outcome}`);
  }

  async function removeParticipant(interaction: Interaction, guild: Guild, out: EphemeralResponder): Promise<unknown> {
    const target = optionsOf(interaction, "anti-raid participant-remove").user("utilizator");
    if (!target?.id) return out.reply({ content: tr`Alege un membru valid.`, flags: MessageFlags.Ephemeral });

    const incident = await incidents.active(guild.id);
    if (!incident) return out.reply({ content: tr`Nu exista niciun incident activ.`, flags: MessageFlags.Ephemeral });

    const participant = incident.participants.find(entry => entry.userId === target.id);
    if (!participant) {
      return out.reply({ content: tr`<@${target.id}> nu figureaza in incidentul \`${incident._id}\`.`, flags: MessageFlags.Ephemeral });
    }

    await incidents.removeParticipant(incident._id, target.id);
    const applied = participant.appliedSteps.length > 0 ? participant.appliedSteps.join(", ") : tr`niciuna`;
    return out.reply({
      content: tr`<@${target.id}> a fost scos din incidentul \`${incident._id}\`. Sanctiunile deja aplicate (${applied}) NU au fost anulate automat.`,
      flags: MessageFlags.Ephemeral
    });
  }

  async function trustedBots(interaction: Interaction, guild: Guild, out: EphemeralResponder): Promise<unknown> {
    const port = { GuildModel: deps.GuildModel, getGuildSettings: deps.getGuildSettings, incidents };
    if (isCommand(interaction, "anti-raid trusted-bot-list")) {
      return out.reply({ content: await listTrustedBots(port, guild.id), flags: MessageFlags.Ephemeral });
    }
    const request = {
      guildId: guild.id,
      target: optionsOf(interaction, "anti-raid trusted-bot-add", "anti-raid trusted-bot-remove").user("bot"),
      selfId: interaction.client?.user?.id
    };
    const change = isCommand(interaction, "anti-raid trusted-bot-add") ? addTrustedBot : removeTrustedBot;
    return out.reply({ content: await change(port, request), flags: MessageFlags.Ephemeral });
  }

  async function handle(interaction: Interaction): Promise<unknown> {
    const guild = interaction.guild;
    const actorId = interaction.user?.id;
    if (!guild || !actorId) {
      return interaction.reply({ content: tr`Comanda este disponibila doar pe server.`, flags: MessageFlags.Ephemeral });
    }

    const subcommand = subcommandOf(interaction, "anti-raid", ["participant-list", "force-start", "force-stop", "participant-add", "participant-remove"]);
    if (isOwnerOnlyCommandPath("anti-raid", receivedSubcommand(interaction)) && !(await isGuildOwnerOrGlobalCode(interaction))) {
      return interaction.reply({ content: tr`Doar proprietarul serverului poate folosi aceasta subcomanda.`, flags: MessageFlags.Ephemeral });
    }

    const out = await deferEphemeralResponder(interaction);
    if (subcommand === "participant-list") return showParticipants(interaction, guild, out);
    if (subcommand === "force-start") return forceStart(guild, out);
    if (subcommand === "force-stop") return forceStop(interaction, guild, out);
    if (subcommand === "participant-add") return addParticipant(interaction, guild, out);
    if (subcommand === "participant-remove") return removeParticipant(interaction, guild, out);
    if (isCommand(interaction, "anti-raid trusted-bot-list", "anti-raid trusted-bot-add", "anti-raid trusted-bot-remove")) return trustedBots(interaction, guild, out);
    return showStatus(guild, out);
  }

  return {
    canHandle: (interaction: unknown): boolean => isAntiRaidInteraction(interaction),
    handle
  };
}

export default { buildCommandHandler };

export const ANTI_RAID_HANDLER_KEYS = ["RaidIncidentModel", "GuildModel", "getGuildSettings", "runRaidIntervention", "logger"] as const;

export type AntiRaidKeysProof = Proven<ExactKeys<Parameters<typeof buildCommandHandler>[0], typeof ANTI_RAID_HANDLER_KEYS>>;
