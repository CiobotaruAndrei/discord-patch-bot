import type { LoggerFunction } from "../../../shared/logging.js";
import { createFailureLog } from "../../../shared/failureLog.js";
import { MessageFlags } from "discord.js";
import { AD_REQUEST_BUTTONS } from "../../command-routing/buttonIds.js";
import { matchesCommandAnywhere, readInteractionSource, subcommandOf } from "../../command-routing/commandMatch.js";
import type { AlwaysReplies, BaseChatInputInteraction, StringOption } from "../../command-routing/discordInteractionPorts.js";
import { hashAttachment } from "../adAttachmentHash.js";
import type { FetchAttachmentBytes } from "../adAttachmentHash.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import { createAdProtectionRepository } from "../adProtectionRepository.js";
import type { AdAttemptModelLike, AdRequestModelLike } from "../adProtectionRepository.js";
import { adFingerprint, extractInvite, extractLink, extractPromotedTarget } from "../adRequestTypes.js";
import { timeNow } from "../../../shared/clock.js";
import { quoteUntrusted } from "../../../shared/discordText.js";
import { adAttemptLines, adDecisionMessage, adDecisionNotice, adRequestButtons, adRequestLines, staleAdRequestMessage } from "./adProtectionMessages.js";
import { deferEphemeralResponder } from "../../command-presentation/ephemeralResponder.js";
import { sendTextPages } from "../../../shared/textPagination.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import type { DiscordReplyPayload } from "../../command-routing/discordInteractionPorts.js";
import { isGuildOwnerOrGlobalCode } from "../../admin-access/adminAccessResolver.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";

type Channel = { id: string; send?(payload: DiscordReplyPayload): Promise<unknown> };
type Guild = {
  id: string;
  ownerId?: string;
  fetchOwner?: () => Promise<{ id?: string; user?: { id?: string } | null } | null>;
  name?: string;
  channels?: { fetch?: (id: string) => Promise<Channel | null> };
  members?: { fetch?: (id: string) => Promise<{ send?(payload: DiscordReplyPayload): Promise<unknown> } | null> };
};

type Interaction = BaseChatInputInteraction<Guild> & AlwaysReplies & {
  customId?: string;
  user?: { id?: string } | null;
  globalAccessCodeAuthorized?: boolean;
  isButton?: () => boolean;
  update?(payload: DiscordReplyPayload): Promise<unknown>;
  deferUpdate?(): Promise<unknown>;
  deferReply?(options: { flags: number }): Promise<unknown>;
  editReply?(payload: DiscordReplyPayload): Promise<unknown>;
  followUp?(payload: DiscordReplyPayload): Promise<unknown>;
  options?: StringOption & {
    getUser?: (name: string, required?: boolean) => { id?: string } | null;
    getAttachment?: (name: string, required?: boolean) => { url?: string; name?: string; size?: number } | null;
  };
};

type Deps = {
  logger: LoggerFunction;
  fetchAttachmentBytes?: FetchAttachmentBytes;
  AdRequestModel: AdRequestModelLike;
  AdAttemptModel: AdAttemptModelLike;
  getGuildSettings: (guildId: string) => Promise<{ adAlertChannelId?: string | null; adProtectionEnabled?: boolean } | null>;
};

const NEWLINE = String.fromCharCode(10);

function newRequestId(): string {
  return `ad-${timeNow().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function isAdInteraction(interaction: unknown): boolean {
  const route = readInteractionSource(interaction);
  if (route.kind === "button") return AD_REQUEST_BUTTONS.read(route.customId) !== null;
  return matchesCommandAnywhere(interaction, "ad");
}

function isOwner(interaction: Interaction): Promise<boolean> {
  return isGuildOwnerOrGlobalCode(interaction);
}

function buildCommandHandler(deps: Deps): CommandHandler<Interaction> {
  const failures = createFailureLog(deps.logger, "AD_PROTECTION");
  const repository = createAdProtectionRepository(deps.AdRequestModel, deps.AdAttemptModel);

  async function createRequest(interaction: Interaction, guild: Guild, requesterId: string): Promise<unknown> {
    const adText = optionsOf(interaction, "ad request").text("reclama").trim();
    if (adText.length < 3) {
      return interaction.reply({ content: tr`Textul reclamei este prea scurt.`, flags: MessageFlags.Ephemeral });
    }

    const responder = await deferEphemeralResponder(interaction);
    const respond = (content: string): Promise<unknown> => responder.reply({ content, flags: MessageFlags.Ephemeral });
    const settings = await deps.getGuildSettings(guild.id);
    if (settings?.adProtectionEnabled !== true) {
      return respond(tr`Protectia impotriva reclamelor nu este pornita pe acest server, deci nu e nevoie de aprobare.`);
    }
    const channelId = settings.adAlertChannelId;
    if (!channelId) {
      return respond(tr`Canalul pentru reclame nu este configurat. Un admin trebuie sa ruleze \`/set ad-alert-channel\`.`);
    }

    const attachment = optionsOf(interaction, "ad request").attachmentIfGiven("atasament");
    const attachmentUrl = attachment?.url ?? null;
    const requestId = newRequestId();

    const record = await repository.createRequest({
      requestId,
      guildId: guild.id,
      requesterId,
      adText,
      fingerprint: adFingerprint(adText, attachment
        ? {
          name: attachment.name,
          size: attachment.size,
          hash: deps.fetchAttachmentBytes
            ? await hashAttachment({ url: attachmentUrl, size: attachment.size }, deps.fetchAttachmentBytes, failures)
            : null
        }
        : null),
      link: extractLink(adText),
      invite: extractInvite(adText),
      attachmentUrl,
      target: extractPromotedTarget(adText, attachmentUrl)
    });
    if (!record) return respond(tr`Nu am putut salva cererea. Reincearca.`);

    const channel = await guild.channels?.fetch?.(channelId).catch(failures.instead("guild.channels.fetch", null, guild.id));
    const delivered = channel?.send
      ? await channel.send({
        content: [
          tr`<@${guild.ownerId ?? ""}> cerere noua de reclama de la <@${requesterId}> (\`${requesterId}\`)`,
          attachmentUrl ? tr`Atasament: ${attachmentUrl}` : tr`Atasament: niciunul`,
          tr`Textul reclamei:`,
          quoteUntrusted(adText)
        ].join(NEWLINE),
        components: adRequestButtons(requestId),
        allowedMentions: { parse: [], users: guild.ownerId ? [guild.ownerId] : [] }
      }).then(() => true).catch(failures.instead("channel.send", false, guild.id))
      : false;

    if (!delivered) {
      await repository.cancelRequest(guild.id, requestId).catch(failures.instead("repository.cancelRequest", null, guild.id));
      return respond(tr`Nu am putut livra cererea in canalul de reclame; cererea a fost anulata. Reincearca.`);
    }
    return respond(tr`Cererea de reclama a fost trimisa proprietarului serverului.`);
  }

  async function decide(interaction: Interaction, guild: Guild, approve: boolean, requestId: string): Promise<unknown> {
    if (!(await isOwner(interaction))) {
      return interaction.reply({ content: tr`Doar proprietarul serverului poate decide cererile de reclama.`, flags: MessageFlags.Ephemeral });
    }
    const ownerId = interaction.user?.id ?? "";
    const acknowledged = interaction.deferUpdate !== undefined && interaction.editReply !== undefined;
    if (acknowledged) await interaction.deferUpdate?.();
    const respond = (content: string): Promise<unknown> | undefined => {
      const payload = { content, components: [], allowedMentions: { parse: [] } };
      if (acknowledged) return interaction.editReply?.(payload);
      return interaction.update ? interaction.update(payload) : interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
    };
    const resolved = await repository.resolveRequest(guild.id, requestId, approve ? "approved" : "rejected", ownerId);
    if (!resolved) return respond(staleAdRequestMessage(await repository.readRequest(guild.id, requestId)));

    const requester = await guild.members?.fetch?.(resolved.requesterId).catch(failures.instead("guild.members.fetch", null, guild.id));
    const notified = requester?.send
      ? await requester.send({ content: adDecisionNotice(resolved, guild.name), allowedMentions: { parse: [] } }).then(() => true, failures.instead("requester.send", false, guild.id))
      : false;
    return respond(adDecisionMessage(resolved, ownerId, notified));
  }

  async function listRequests(interaction: Interaction, guild: Guild): Promise<unknown> {
    if (!(await isOwner(interaction))) {
      return interaction.reply({ content: tr`Doar proprietarul serverului poate vedea cererile de reclama.`, flags: MessageFlags.Ephemeral });
    }
    const responder = await deferEphemeralResponder(interaction);
    const records = await repository.listRequests(guild.id);
    return sendTextPages(responder, adRequestLines(records), tr`Nu exista cereri de reclama pentru acest server.`, true);
  }

  async function listAttempts(interaction: Interaction, guild: Guild): Promise<unknown> {
    const target = optionsOf(interaction, "ad attempts").user("utilizator");
    if (!target?.id) return interaction.reply({ content: tr`Alege un membru valid.`, flags: MessageFlags.Ephemeral });
    const responder = await deferEphemeralResponder(interaction);
    const record = await repository.readAttempts(guild.id, target.id);
    return sendTextPages(responder, adAttemptLines(target.id, record), tr`Nu exista tentative de afisat.`, true);
  }

  async function handle(interaction: Interaction): Promise<unknown> {
    const guild = interaction.guild;
    const actorId = interaction.user?.id;
    if (!guild || !actorId) {
      return interaction.reply({ content: tr`Comanda este disponibila doar pe server.`, flags: MessageFlags.Ephemeral });
    }

    if (interaction.isButton?.() === true) {
      const pressed = AD_REQUEST_BUTTONS.read(interaction.customId);
      return pressed ? decide(interaction, guild, pressed.action === "approve", pressed.subject) : undefined;
    }

    switch (subcommandOf(interaction, "ad", ["permissions", "attempts", "request"])) {
      case "permissions": return listRequests(interaction, guild);
      case "attempts": return listAttempts(interaction, guild);
      case "request": return createRequest(interaction, guild, actorId);
      default: return interaction.reply({ content: tr`Subcomanda necunoscuta.`, flags: MessageFlags.Ephemeral });
    }
  }

  return {
    canHandle: (interaction: unknown): boolean => isAdInteraction(interaction),
    handle
  };
}

export default { buildCommandHandler };

export const AD_PROTECTION_HANDLER_KEYS = ["AdRequestModel", "AdAttemptModel", "getGuildSettings", "fetchAttachmentBytes", "logger"] as const;

export type AdKeysProof = Proven<ExactKeys<Parameters<typeof buildCommandHandler>[0], typeof AD_PROTECTION_HANDLER_KEYS>>;
