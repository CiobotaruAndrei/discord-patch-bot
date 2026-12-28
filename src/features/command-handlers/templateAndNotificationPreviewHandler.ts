"use strict";

import { handledCommandError } from "../command-security/admin-access/commandOutcome.js";
import { matchesCommand } from "../command-registry/commandMatch.js";
import type {
  ChatInputInteraction,
  StringOption,
  SubcommandOption
} from "./discordInteractionPorts.js";
import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import type { CommandHandler } from "../command-registry/commandHandler.js";
import { buildNotificationContent } from "../notifications/notificationTemplate.js";
import { allYoutubeChannelsHaveDestination, renderYouTubeMessageTemplate } from "../youtube/youtubeDeliveryPolicy.js";
import { invalidTemplatePlaceholders, templateSpecFor } from "../notifications/templateCatalog.js";
import { errorDetail } from "../../shared/errors.js";
import { applyGuildConfigUpdate, type GuildConfigWriteModelLike } from "../guild-config/guildConfigRepository.js";
import { validateUserText } from "../command-security/threat-inspection/userTextPolicy.js";
import type { Proven, ExactKeys } from "../../shared/dependencyKeyContract.js";
import { tr } from "../../shared/language/botLanguage.js";

type DiscordInteraction = ChatInputInteraction<SubcommandOption & StringOption>;

interface TemplatePreviewDeps {
  logger(level: string, context: string, message: string, meta?: unknown): void;
  safeDefer(interaction: DiscordInteraction, ephemeral?: boolean): Promise<void>;
  safeEdit(interaction: DiscordInteraction, payload: unknown): Promise<unknown>;
  getGuildSettings(guildId: string): Promise<GuildSettings | null>;
  GuildModel: GuildConfigWriteModelLike;
  MessageFlags: { Ephemeral: number };
}

function activeTemplate(settings: GuildSettings | null, field: "updateMessageTemplate" | "discountMessageTemplate" | "youtubeMessageTemplate"): string | null {
  const value = settings?.[field];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function createTemplatePreviewHandler(deps: TemplatePreviewDeps) {
  async function template(interaction: DiscordInteraction, guildId: string, settings: GuildSettings | null): Promise<unknown> {
    const subcommand = interaction.options.getSubcommand(false);
    const command = String(interaction.options.getString("command", true) || "").trim();
    const spec = templateSpecFor(command);
    if (!spec) return deps.safeEdit(interaction, tr`Comanda \`${command}\` nu suporta template personalizat.`);
    if (subcommand === "status") {
      const custom = activeTemplate(settings, spec.field);
      return deps.safeEdit(interaction, {
        embeds: [{
          title: `Template: ${spec.command}`,
          color: 0x5865f2,
          fields: [
            { name: tr`Activ`, value: `\`${custom || spec.defaultTemplate || tr`fara text suplimentar`}\`` },
            { name: tr`Implicit`, value: `\`${spec.defaultTemplate || tr`fara text suplimentar`}\`` },
            { name: tr`Placeholdere`, value: spec.placeholders.map(value => `\`{${value}}\``).join(", ") || tr`niciunul` }
          ]
        }]
      });
    }
    if (subcommand === "reset") {
      await applyGuildConfigUpdate(deps.GuildModel, guildId, { [spec.field]: null });
      return deps.safeEdit(interaction, tr`OK: template-ul pentru **${spec.command}** a revenit la valoarea implicita.`);
    }
    let text = "";
    try {
      text = validateUserText("template.text", String(interaction.options.getString("text", true) || ""));
    } catch {
      return deps.safeEdit(interaction, tr`Eroare: template-ul nu poate contine linkuri introduse manual.`);
    }
    const invalid = invalidTemplatePlaceholders(text, spec.placeholders);
    if (invalid.length) return deps.safeEdit(interaction, tr`Eroare: placeholdere nepermise: ${invalid.map(value => `\`{${value}}\``).join(", ")}.`);
    if (!text) return deps.safeEdit(interaction, tr`Eroare: template-ul nu poate fi gol. Foloseste /template reset.`);
    if (text.length > spec.maxLength) {
      return deps.safeEdit(interaction, tr`Eroare: template-ul are ${text.length} caractere, iar limita pentru **${spec.command}** este ${spec.maxLength}. Scurteaza-l; template-ul anterior a ramas neschimbat.`);
    }
    await applyGuildConfigUpdate(deps.GuildModel, guildId, { [spec.field]: text });
    return deps.safeEdit(interaction, tr`OK: template-ul pentru **${spec.command}** a fost actualizat.`);
  }

  async function preview(interaction: DiscordInteraction, settings: GuildSettings | null): Promise<unknown> {
    const command = String(interaction.options.getString("command", true) || "").trim();
    const spec = templateSpecFor(command);
    if (!spec) return deps.safeEdit(interaction, tr`Comanda \`${command}\` nu trimite notificari previzualizabile.`);
    const configuredTemplate = activeTemplate(settings, spec.field);
    if (spec.field === "youtubeMessageTemplate") {
      const missing = !settings || !allYoutubeChannelsHaveDestination(settings) ? tr`Configurare lipsa: canalul YouTube (/youtube notify channel).` : null;
      const content = renderYouTubeMessageTemplate(configuredTemplate, {
        channelId: "demo-channel",
        channelName: tr`Canal demonstrativ`,
        channelUrl: "https://youtube.com/@demo",
        subscribedAt: new Date()
      }, {
        videoId: "demo-video",
        channelId: "demo-channel",
        channelName: tr`Canal demonstrativ`,
        title: tr`Patch notes demonstrative`,
        link: "https://youtube.com/watch?v=demo-video",
        publishedAt: new Date().toISOString(),
        thumbnail: "https://i.ytimg.com/vi/demo-video/hqdefault.jpg"
      });
      return deps.safeEdit(interaction, {
        content: [missing, content].filter(Boolean).join("\n"),
        embeds: [{ title: tr`Patch notes demonstrative`, url: "https://youtube.com/watch?v=demo-video", color: 0xff0000, description: tr`Previzualizare YouTube fara livrare sau marcarea videoclipului.` }]
      });
    }
    const isUpdate = spec.field === "updateMessageTemplate";
    const roleId = isUpdate ? settings?.notificationRoleId : settings?.discountRoleId;
    const rendered = buildNotificationContent(configuredTemplate, { count: isUpdate ? 2 : 3 }, roleId);
    const missingChannel = isUpdate ? !settings?.notificationChannelId : !settings?.discountChannelId;
    const missing = missingChannel ? tr`Configurare lipsa: ${isUpdate ? "/start updates" : "/start reduceri"}.` : null;
    return deps.safeEdit(interaction, {
      ...rendered,
      content: [missing, rendered.content].filter(Boolean).join("\n") || undefined,
      embeds: [{
        title: isUpdate ? tr`Update demonstrativ` : tr`Reducere demonstrativa`,
        color: isUpdate ? 0x5865f2 : 0x2ecc71,
        description: isUpdate ? tr`Versiune 2.0 — modificari demonstrative.` : tr`Reducere 50% — pret demonstrativ 19,99 EUR.`
      }]
    });
  }

  async function handle(interaction: DiscordInteraction): Promise<unknown> {
    const guildId = interaction.guild?.id;
    if (!guildId) return undefined;
    await deps.safeDefer(interaction, true);
    const settings = await deps.getGuildSettings(guildId);
    return interaction.commandName === "template" ? template(interaction, guildId, settings) : preview(interaction, settings);
  }

  return { handle };
}

function isTemplateOrPreview(interaction: unknown): boolean {
  return matchesCommand(interaction, { commandNames: ["template"] })
    || matchesCommand(interaction, { commandNames: ["notification"], subcommand: "preview" });
}

function buildTemplatePreviewHandler(target: TemplatePreviewDeps) {
  const suite = createTemplatePreviewHandler(target);
  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isTemplateOrPreview(interaction),
    handle: async interaction => {
      try {
        return await suite.handle(interaction);
      } catch (error: unknown) {
        target.logger("ERROR", "TEMPLATE_PREVIEW", "Eroare la template sau preview", errorDetail(error));
        const payload = { content: tr`Eroare: operatia de template nu a putut fi finalizata.`, flags: target.MessageFlags.Ephemeral };
        if ((interaction.deferred || interaction.replied) && interaction.followUp) await interaction.followUp(payload);
        else await interaction.reply?.(payload);
        return handledCommandError(errorDetail(error));
      }
    }
  };
  return { suite, ...command };
}

export default { createTemplatePreviewHandler, buildCommandHandler: buildTemplatePreviewHandler };

export const TEMPLATE_PREVIEW_HANDLER_KEYS = [
  "GuildModel",
  "MessageFlags",
  "getGuildSettings",
  "logger",
  "safeDefer",
  "safeEdit"
] as const;

export type TemplatePreviewKeysProof = Proven<ExactKeys<Parameters<typeof buildTemplatePreviewHandler>[0], typeof TEMPLATE_PREVIEW_HANDLER_KEYS>>;
