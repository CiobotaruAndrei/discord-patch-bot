import { matchesCommand } from "../command-registry/commandMatch.js";
import type { AlwaysReplies, BaseChatInputInteraction, StringOption } from "./discordInteractionPorts.js";
import type { CommandHandler } from "../command-registry/commandHandler.js";
import { createRaidIncidentRepository } from "../command-security/anti-raid/antiRaidIncidentRepository.js";
import type { RaidIncidentModelLike } from "../command-security/anti-raid/antiRaidIncidentRepository.js";
import { formatDuration, readThresholds } from "../command-security/anti-raid/antiRaidThresholds.js";
import { participantLines, statusLines } from "../command-presentation/antiRaidMessages.js";
import { addTrustedBot, listTrustedBots, removeTrustedBot } from "./antiRaidTrustedBotsCommand.js";
import type { TrustedRaidBotSettings } from "../command-security/anti-raid/trustedRaidBots.js";
import type { GuildConfigWriteModelLike } from "../guild-config/guildConfigRepository.js";
import { sendTextPages } from "../command-presentation/textPagination.js";
import type { Proven, ExactKeys } from "../../shared/dependencyKeyContract.js";
import { isGuildOwnerOrGlobalCode } from "../command-security/admin-access/adminAccessResolver.js";

type Guild = { id: string; ownerId?: string; fetchOwner?: () => Promise<{ id?: string; user?: { id?: string } | null } | null> };

type Interaction = BaseChatInputInteraction<Guild> & AlwaysReplies & {
  user?: { id?: string } | null;
  client?: { user?: { id?: string } | null };
  globalAccessCodeAuthorized?: boolean;
  deferReply?: (payload?: { ephemeral?: boolean }) => Promise<unknown>;
  editReply?: (payload: { content: string }) => Promise<unknown>;
  options?: StringOption & {
    getSubcommand?(required?: true): string;
    getUser?: (name: string, required?: boolean) => { id?: string; bot?: boolean } | null;
    getBoolean?: (name: string, required?: boolean) => boolean | null;
  };
};

type Deps = {
  RaidIncidentModel: RaidIncidentModelLike;
  GuildModel: GuildConfigWriteModelLike;
  getGuildSettings: (guildId: string) => Promise<(TrustedRaidBotSettings & { antiRaidThresholds?: Record<string, unknown> | null }) | null>;
  runRaidIntervention: (guildId: string) => Promise<boolean>;
};

const OWNER_ONLY_SUBCOMMANDS = ["force-start", "force-stop", "participant-add", "participant-remove", "trusted-bot-add", "trusted-bot-remove"];

function isAntiRaidInteraction(interaction: unknown): boolean {
  return matchesCommand(interaction, { commandNames: ["anti-raid"], requireGuild: false });
}

async function deferredResponder(interaction: Interaction): Promise<(content: string) => Promise<unknown>> {
  if (!interaction.deferReply || !interaction.editReply) {
    return content => interaction.reply({ content, ephemeral: true });
  }
  await interaction.deferReply({ ephemeral: true });
  return async content => interaction.editReply?.({ content });
}

function buildCommandHandler(deps: Deps): CommandHandler<Interaction> {
  const incidents = createRaidIncidentRepository(deps.RaidIncidentModel);

  async function triggerIntervention(guildId: string): Promise<boolean> {
    return deps.runRaidIntervention(guildId).catch(() => false);
  }

  async function thresholdsFor(guildId: string) {
    const settings = await deps.getGuildSettings(guildId);
    return readThresholds(settings?.antiRaidThresholds);
  }

  async function showStatus(interaction: Interaction, guild: Guild): Promise<unknown> {
    const incident = await incidents.active(guild.id) ?? await incidents.latest(guild.id);
    const thresholds = await thresholdsFor(guild.id);
    return sendTextPages(
      interaction,
      statusLines(incident, thresholds.safetyPeriodMs, Date.now()),
      "Nu exista niciun incident anti-raid pentru acest server.",
      true
    );
  }

  async function showParticipants(interaction: Interaction, guild: Guild): Promise<unknown> {
    const requestedId = interaction.options?.getString?.("incident-id", false)?.trim();
    const incident = requestedId
      ? await incidents.read(requestedId)
      : await incidents.active(guild.id) ?? await incidents.latest(guild.id);

    if (requestedId && incident && incident.guildId !== guild.id) {
      return interaction.reply({ content: "Incidentul cerut apartine altui server.", ephemeral: true });
    }
    return sendTextPages(
      interaction,
      incident ? participantLines(incident) : [],
      "Nu exista participanti de afisat pentru incidentul cerut.",
      true
    );
  }

  async function forceStart(interaction: Interaction, guild: Guild): Promise<unknown> {
    const existing = await incidents.active(guild.id);
    if (existing?.dryRun) {
      await incidents.resolveDryRuns(guild.id);
    } else if (existing) {
      return interaction.reply({
        content: `Exista deja un incident activ: \`${existing._id}\` (etapa ${existing.stage}). Foloseste \`/anti-raid status\`.`,
        ephemeral: true
      });
    }
    const respond = await deferredResponder(interaction);
    const incident = await incidents.open({
      guildId: guild.id,
      triggerReason: "confirmat manual de owner prin /anti-raid force-start",
      manual: true,
      stage: "confirmed"
    });
    if (!incident) {
      return respond("Nu am putut porni incidentul. Reincearca.");
    }
    const started = await triggerIntervention(guild.id);
    const { safetyPeriodMs } = await thresholdsFor(guild.id);
    const nextSteps = `Niciun canal nu este blocat inca: canalele si participantii intra in incident cand botul detecteaza atacul, iar pe cine lipseste il adaugi cu \`/anti-raid participant-add\`. Fara participanti, incidentul trece singur in restaurare dupa ${formatDuration(safetyPeriodMs)} fara activitate.`;
    return respond(started
      ? `Raid confirmat manual. Incident \`${incident._id}\`; interventia a pornit. ${nextSteps}`
      : `Raid confirmat manual. Incident \`${incident._id}\`. Interventia automata nu este disponibila in acest proces; foloseste \`/anti-raid status\` ca sa urmaresti incidentul.`);
  }

  async function forceStop(interaction: Interaction, guild: Guild): Promise<unknown> {
    if (interaction.options?.getBoolean?.("confirm", true) !== true) {
      return interaction.reply({ content: "Trebuie sa confirmi cu `confirm:true`.", ephemeral: true });
    }
    const incident = await incidents.active(guild.id);
    if (!incident) {
      return interaction.reply({ content: "Nu exista niciun incident activ de incheiat.", ephemeral: true });
    }
    if (incident.stage === "suspected") {
      return interaction.reply({
        content: "Comanda se poate folosi numai dupa un raid confirmat. Incidentul curent este doar suspectat.",
        ephemeral: true
      });
    }
    const respond = await deferredResponder(interaction);
    if (incident.stage === "recovery") {
      if (!(await incidents.requestClose(incident._id))) {
        return respond(`Incidentul \`${incident._id}\` s-a inchis intre timp.`);
      }
      const closing = await triggerIntervention(guild.id);
      return respond(closing
        ? `Am cerut inchiderea definitiva a incidentului \`${incident._id}\`, fara sa mai astept perioada de siguranta. Ce nu s-a putut restaura e listat in canalul anti-raid; sanctiunile aplicate raman.`
        : `Am cerut inchiderea definitiva a incidentului \`${incident._id}\`; se inchide la urmatorul ciclu. Sanctiunile aplicate raman.`);
    }
    const moved = await incidents.stopByOwner(incident._id, incident.stage);
    if (!moved) {
      return respond(`Incidentul \`${incident._id}\` este deja in restaurare sau inchis.`);
    }
    const started = await triggerIntervention(guild.id);
    return respond(started
      ? `Interventia pentru \`${incident._id}\` a fost incheiata. Restaurarea controlata a pornit; canalele se deblocheaza dupa ${formatDuration((await thresholdsFor(guild.id)).safetyPeriodMs)} fara activitate de raid, iar sanctiunile aplicate raman.`
      : `Interventia pentru \`${incident._id}\` a fost incheiata. Restaurarea automata nu este disponibila in acest proces si va porni la urmatorul ciclu; sanctiunile aplicate raman.`);
  }

  async function addParticipant(interaction: Interaction, guild: Guild): Promise<unknown> {
    const target = interaction.options?.getUser?.("utilizator", true);
    if (!target?.id) return interaction.reply({ content: "Alege un membru valid.", ephemeral: true });

    const incident = await incidents.active(guild.id);
    if (!incident) return interaction.reply({ content: "Nu exista niciun incident activ.", ephemeral: true });
    if (incident.stage === "recovery") {
      return interaction.reply({
        content: `Incidentul \`${incident._id}\` este deja in restaurare si nu mai primeste participanti adaugati manual. Daca atacul a reinceput, inchide-l cu \`/anti-raid force-stop confirm:true\`, apoi porneste unul nou cu \`/anti-raid force-start\`.`,
        ephemeral: true
      });
    }
    if (guild.ownerId && target.id === guild.ownerId) {
      return interaction.reply({ content: "Proprietarul serverului nu poate fi adaugat ca participant.", ephemeral: true });
    }

    if (interaction.client?.user?.id === target.id) {
      return interaction.reply({ content: "Botul care aplica sanctiunile nu poate fi adaugat ca participant.", ephemeral: true });
    }

    if (incident.participants.some(entry => entry.userId === target.id)) {
      return interaction.reply({ content: `<@${target.id}> era deja in incidentul \`${incident._id}\`.`, ephemeral: true });
    }

    const respond = await deferredResponder(interaction);
    const added = await incidents.addParticipant(incident._id, target.id, target.bot === true);
    if (!added) {
      return respond(`<@${target.id}> nu a putut fi adaugat in incidentul \`${incident._id}\`: a fost adaugat intre timp sau lista de participanti este plina. Verifica \`/anti-raid participant-list\`.`);
    }
    const started = await triggerIntervention(guild.id);
    if (incident.dryRun) {
      return respond(`<@${target.id}> a fost adaugat in simularea \`${incident._id}\`. Nicio sanctiune nu se aplica in modul de testare.`);
    }
    const flow = target.bot === true
      ? "Fiind bot, primeste direct ban."
      : "Intra in fluxul Mute 24h -> Timeout 24h -> Ban; treapta urmatoare se aplica numai daca cea dinainte esueaza.";
    const outcome = started
      ? "Rezultatul apare in `/anti-raid participant-list`."
      : "Interventia porneste la urmatorul ciclu.";
    return respond(`<@${target.id}> a fost adaugat in incidentul \`${incident._id}\`. ${flow} ${outcome}`);
  }

  async function removeParticipant(interaction: Interaction, guild: Guild): Promise<unknown> {
    const target = interaction.options?.getUser?.("utilizator", true);
    if (!target?.id) return interaction.reply({ content: "Alege un membru valid.", ephemeral: true });

    const incident = await incidents.active(guild.id);
    if (!incident) return interaction.reply({ content: "Nu exista niciun incident activ.", ephemeral: true });

    const participant = incident.participants.find(entry => entry.userId === target.id);
    if (!participant) {
      return interaction.reply({ content: `<@${target.id}> nu figureaza in incidentul \`${incident._id}\`.`, ephemeral: true });
    }

    await incidents.removeParticipant(incident._id, target.id);
    const applied = participant.appliedSteps.length > 0 ? participant.appliedSteps.join(", ") : "niciuna";
    return interaction.reply({
      content: `<@${target.id}> a fost scos din incidentul \`${incident._id}\`. Sanctiunile deja aplicate (${applied}) NU au fost anulate automat.`,
      ephemeral: true
    });
  }

  async function trustedBots(interaction: Interaction, guild: Guild, subcommand: string): Promise<unknown> {
    const port = { GuildModel: deps.GuildModel, getGuildSettings: deps.getGuildSettings, incidents };
    if (subcommand === "trusted-bot-list") {
      return interaction.reply({ content: await listTrustedBots(port, guild.id), ephemeral: true });
    }
    const request = {
      guildId: guild.id,
      target: interaction.options?.getUser?.("bot", true),
      selfId: interaction.client?.user?.id
    };
    const change = subcommand === "trusted-bot-add" ? addTrustedBot : removeTrustedBot;
    return interaction.reply({ content: await change(port, request), ephemeral: true });
  }

  async function handle(interaction: Interaction): Promise<unknown> {
    const guild = interaction.guild;
    const actorId = interaction.user?.id;
    if (!guild || !actorId) {
      return interaction.reply({ content: "Comanda este disponibila doar pe server.", ephemeral: true });
    }

    const subcommand = interaction.options?.getSubcommand?.() ?? "status";
    if (OWNER_ONLY_SUBCOMMANDS.includes(subcommand) && !(await isGuildOwnerOrGlobalCode(interaction))) {
      return interaction.reply({ content: "Doar proprietarul serverului poate folosi aceasta subcomanda.", ephemeral: true });
    }

    if (subcommand === "participant-list") return showParticipants(interaction, guild);
    if (subcommand === "force-start") return forceStart(interaction, guild);
    if (subcommand === "force-stop") return forceStop(interaction, guild);
    if (subcommand === "participant-add") return addParticipant(interaction, guild);
    if (subcommand === "participant-remove") return removeParticipant(interaction, guild);
    if (subcommand.startsWith("trusted-bot-")) return trustedBots(interaction, guild, subcommand);
    return showStatus(interaction, guild);
  }

  return {
    canHandle: (interaction: unknown): boolean => isAntiRaidInteraction(interaction),
    handle
  };
}

export default { buildCommandHandler };

export const ANTI_RAID_HANDLER_KEYS = ["RaidIncidentModel", "GuildModel", "getGuildSettings", "runRaidIntervention"] as const;

export type AntiRaidKeysProof = Proven<ExactKeys<Parameters<typeof buildCommandHandler>[0], typeof ANTI_RAID_HANDLER_KEYS>>;
