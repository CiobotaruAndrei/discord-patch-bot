"use strict";

import { escapeInlineText } from "../../../shared/discordText.js";
import type { DiscordInteraction, YouTubeInteractionDeps } from "./youtubeCommandTypes.js";
import {
  MAX_YOUTUBE_ROUTE_DESTINATIONS,
  parseDiscordChannelReference
} from "../youtubeDeliveryPolicy.js";
import {
  addYouTubeRouteDestination,
  removeYouTubeChannelRoute,
  removeYouTubeRouteDestination,
  setYouTubeNotificationChannel,
  setYouTubeNotificationsEnabled
} from "../youtubeGuildConfigRepository.js";
import { YOUTUBE_ROUTES_EMPTY, formatYouTubeStatus, sendYouTubePages, youTubeRouteLines } from "./youtubePresentation.js";
import { listYoutubeErrors } from "../youtubeErrorsRepository.js";

import { allYoutubeChannelsHaveDestination } from "../youtubeDeliveryPolicy.js";
import { tr, translated } from "../../../shared/language/botLanguage.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";

export function createYouTubeNotifyCommands(deps: YouTubeInteractionDeps) {
  const { GuildModel, GuildYoutubeErrorModel, getGuildSettings, checkChannelPermissions, safeEdit, MessageFlags } = deps;

  async function notify(interaction: DiscordInteraction, guildId: string, subcommand: "channel" | "on" | "off" | "status" | null): Promise<unknown> {
    const settings = await getGuildSettings(guildId);
    if (subcommand === "channel") {
      const channel = optionsOf(interaction, "youtube notify channel").channel("channel");
      if (!channel?.id) return safeEdit(interaction, tr`Eroare: trebuie sa alegi un canal Discord valid.`);
      const permissions = await checkChannelPermissions(interaction, channel.id);
      if (!permissions) return safeEdit(interaction, tr`Eroare: nu am putut verifica permisiunile botului pe canal.`);
      const missing = [
        !permissions.viewChannel ? "View Channel" : "",
        !permissions.sendMessages ? "Send Messages" : "",
        !permissions.embedLinks ? "Embed Links" : ""
      ].filter(Boolean);
      if (missing.length) {
        return safeEdit(interaction, tr`Eroare: botului ii lipsesc permisiunile ${missing.join(", ")} pe <#${channel.id}>.`);
      }
      await setYouTubeNotificationChannel(GuildModel, guildId, channel.id);
      return safeEdit(interaction, tr`OK: notificarile YouTube vor fi postate in <#${channel.id}>.`);
    }
    if (subcommand === "on") {
      if (!settings || !allYoutubeChannelsHaveDestination(settings)) {
        return safeEdit(interaction, tr`Eroare: seteaza mai intai canalul cu \`/youtube notify channel\`.`);
      }
      if (!settings.youtubeChannels?.length) {
        return safeEdit(interaction, tr`Eroare: adauga mai intai cel putin un canal cu \`/youtube subscribe\`.`);
      }
      await setYouTubeNotificationsEnabled(GuildModel, guildId, true);
      return safeEdit(interaction, settings.youtubeNotificationChannelId
        ? tr`OK: notificarile YouTube sunt active in <#${settings.youtubeNotificationChannelId}>.`
        : tr`OK: notificarile YouTube sunt active pe rutele speciale ale canalelor urmarite.`);
    }
    if (subcommand === "off") {
      await setYouTubeNotificationsEnabled(GuildModel, guildId, false);
      return safeEdit(interaction, tr`OK: notificarile YouTube sunt oprite. Canalele urmarite raman salvate.`);
    }
    return safeEdit(interaction, formatYouTubeStatus(settings, await listYoutubeErrors(GuildYoutubeErrorModel, guildId)));
  }

  async function channelRoute(
    interaction: DiscordInteraction,
    guildId: string,
    operation: "list" | "add" | "remove"
  ): Promise<unknown> {
    const settings = await getGuildSettings(guildId);
    if (operation === "list") return sendYouTubePages(interaction, payload => safeEdit(interaction, payload), MessageFlags.Ephemeral, youTubeRouteLines(settings), translated(YOUTUBE_ROUTES_EMPTY));
    const youtubeChannelId = optionsOf(interaction, "youtube add channel-route", "youtube remove channel-route").text("canal");
    const subscription = settings?.youtubeChannels?.find(channel => channel.channelId === youtubeChannelId);
    if (!subscription) {
      return safeEdit(interaction, tr`Eroare: alege un canal YouTube urmarit.`);
    }
    const existingRoute = (settings?.youtubeChannelRoutes || []).find(route => route.channelId === youtubeChannelId);
    if (operation === "add") {
      const discordChannel = optionsOf(interaction, "youtube add channel-route").channel("discord");
      if (!discordChannel?.id) return safeEdit(interaction, tr`Eroare: alege un canal Discord valid.`);
      const permissions = await checkChannelPermissions(interaction, discordChannel.id);
      if (!permissions?.viewChannel || !permissions.sendMessages || !permissions.embedLinks) {
        return safeEdit(interaction, tr`Eroare: botul are nevoie de View Channel, Send Messages si Embed Links pe canalul ales.`);
      }
      const currentDestinations = existingRoute?.discordChannelIds || [];
      if (!currentDestinations.includes(discordChannel.id) && currentDestinations.length >= MAX_YOUTUBE_ROUTE_DESTINATIONS) {
        return safeEdit(interaction, tr`Eroare: ai atins limita de ${MAX_YOUTUBE_ROUTE_DESTINATIONS} canale Discord pentru ruta lui **${escapeInlineText(subscription.channelName, 100)}**. Scoate o destinatie cu \`/youtube remove channel-route\` inainte sa adaugi alta.`);
      }
      const outcome = await addYouTubeRouteDestination(GuildModel, guildId, youtubeChannelId, discordChannel.id);
      if (!outcome.saved) {
        return safeEdit(interaction, tr`Eroare: ai atins limita de ${MAX_YOUTUBE_ROUTE_DESTINATIONS} canale Discord pentru ruta lui **${escapeInlineText(subscription.channelName, 100)}** (o comanda concurenta a ocupat ultimul loc). Scoate o destinatie cu \`/youtube remove channel-route\` inainte sa adaugi alta.`);
      }
      return safeEdit(interaction, tr`OK: videoclipurile de la **${escapeInlineText(subscription.channelName, 100)}** vor fi trimise exclusiv in rutele speciale configurate, inclusiv <#${discordChannel.id}>.`);
    }
    const requested = optionsOf(interaction, "youtube remove channel-route").text("discord");
    if (!existingRoute) return safeEdit(interaction, tr`Info: canalul YouTube nu are rute speciale configurate.`);
    if (requested === "toate") {
      await removeYouTubeChannelRoute(GuildModel, guildId, youtubeChannelId);
      return safeEdit(interaction, tr`OK: toate rutele speciale pentru **${escapeInlineText(subscription.channelName, 100)}** au fost sterse. Se foloseste din nou canalul principal.`);
    }
    const discordChannelId = parseDiscordChannelReference(requested);
    if (!discordChannelId || !existingRoute.discordChannelIds.includes(discordChannelId)) {
      return safeEdit(interaction, tr`Eroare: ruta Discord aleasa nu exista pentru acest canal YouTube.`);
    }
    if (existingRoute.discordChannelIds.length === 1) {
      await removeYouTubeChannelRoute(GuildModel, guildId, youtubeChannelId);
    } else {
      await removeYouTubeRouteDestination(GuildModel, guildId, youtubeChannelId, discordChannelId);
    }
    return safeEdit(interaction, tr`OK: ruta <#${discordChannelId}> a fost stearsa pentru **${escapeInlineText(subscription.channelName, 100)}**.`);
  }

  return { notify, channelRoute };
}
