import { matchesGuildCommand } from "../../command-routing/commandMatch.js";
import { randomBytes } from "node:crypto";
import type { GameConfig } from "../../../config/configTypes.js";
import type { InteractionMessage, MessageComponentInteraction } from "../../command-presentation/paginationTypes.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import type { DiscordChannel, SubscriptionContext, SubscriptionInteraction, SubscriptionInteractionDeps } from "../../subscriptions/commands/subscriptionCommandContracts.js";
import type { ExactKeys, Proven } from "../../../shared/dependencyKeyContract.js";
import { INTERACTION_EDIT_WINDOW_MS } from "../../command-presentation/paginationControls.js";
import { buildSetupComponents, buildSetupEmbeds, SETUP_MODULES, setupControlId, type SetupModule, type SetupModuleKey, type SetupSelection } from "./setupPanel.js";
import { saveNotificationRole } from "../guildConfigRepository.js";
import { errorDetail, errorMessage } from "../../../shared/errors.js";
import { fieldAt } from "../../../shared/discordGuildReading.js";
import { callMethod } from "../../../shared/objectMethods.js";
import { isRecord } from "../../../shared/unknownValues.js";
import { createSubscriptionFamilies, SUBSCRIPTION_HANDLER_KEYS } from "../../subscriptions/commands/subscriptionNotificationHandlers.js";
import { rolePingProblem } from "../../subscriptions/commands/rolePingHandlers.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { failureText, refusal, success, isRefusal } from "../../../shared/commandReply.js";

type SetupInteraction = SubscriptionInteraction & { user?: { id: string } | null };

type SetupContext = Omit<SubscriptionContext, "safeEdit" | "canSendEmbeds" | "listMissingChannelPerms"> & {
  canSendEmbeds: (channel: unknown, botId: string) => boolean;
  listMissingChannelPerms: (channel: unknown, botId: string) => string[] | null;
  safeEdit: (interaction: SubscriptionInteraction, payload: Parameters<SubscriptionInteractionDeps["safeEdit"]>[1]) => Promise<InteractionMessage | null>;
  COLLECTOR_TIMEOUT_MS: number;
  MessageFlags: { Ephemeral: number };
};

function cached(interaction: SetupInteraction, collection: "channels" | "roles", id: string): unknown {
  return callMethod(fieldAt(interaction.guild, collection, "cache"), "get", id);
}

function buildSetupCommandHandler(target: SetupContext) {
  async function familyResult(run: (deps: SubscriptionInteractionDeps) => Promise<unknown>): Promise<string> {
    const texts: string[] = [];
    try {
      await run({ ...target, safeEdit: async (_interaction, payload) => { texts.push(typeof payload === "string" ? payload : String(payload.content ?? "")); } });
    } catch (err: unknown) {
      if (!isRefusal(err)) target.logger("ERROR", "SETUP", "Un modul nu a putut fi schimbat din /setup", errorDetail(err));
      texts.push(target.formatUserError(err, tr`Eroare la baza de date.`));
    }
    return texts.join(" ") || failureText(tr`modulul nu a dat niciun raspuns.`);
  }

  async function saveRole(interaction: SetupInteraction, guildId: string, selection: SetupSelection, chosen: readonly SetupModule[]): Promise<string[]> {
    const fields = chosen.flatMap(module => module.roleField ? [module.roleField] : []);
    if (!selection.roleId || !fields.length) return [];
    if (selection.roleId === guildId) return [failureText(tr`@everyone nu poate fi folosit ca rol. Alege un rol creat pe server.`)];
    await saveNotificationRole(target.GuildModel, guildId, fields, selection.roleId);
    const role = cached(interaction, "roles", selection.roleId);
    const problem = isRecord(role) ? rolePingProblem({ id: selection.roleId, mentionable: role.mentionable !== false }, interaction.guild) : null;
    return [success(tr`rolul notificat este <@&${selection.roleId}>.`), ...(problem ? [problem] : [])];
  }

  async function startModules(interaction: SetupInteraction, guildId: string, selection: SetupSelection, chosen: readonly (SetupModule & { key: SetupModuleKey })[], games: readonly GameConfig[]): Promise<string[]> {
    const channel: DiscordChannel = { id: selection.channelId };
    const permissionTarget = selection.channelId === interaction.channel?.id ? interaction.channel : cached(interaction, "channels", selection.channelId);
    const botId = interaction.client?.user?.id;
    if (!botId || !target.canSendEmbeds(permissionTarget, botId)) {
      return [failureText(target.missingChannelPermsMessage(botId ? target.listMissingChannelPerms(permissionTarget, botId) : null))];
    }
    const results = await saveRole(interaction, guildId, selection, chosen);
    for (const module of chosen) {
      const settings = await target.getGuildSettings(guildId);
      results.push(module.channelOf(settings ?? {}) === channel.id
        ? tr`${module.label}: deja pornit in <#${channel.id}>.`
        : `${module.label}: ${await familyResult(async deps => createSubscriptionFamilies(deps)[module.key].start(interaction, guildId, channel, games))}`);
    }
    return results;
  }

  async function stopModules(interaction: SetupInteraction, guildId: string, chosen: readonly (SetupModule & { key: SetupModuleKey })[], games: readonly GameConfig[]): Promise<string[]> {
    const results: string[] = [];
    for (const module of chosen) {
      results.push(`${module.label}: ${await familyResult(async deps => createSubscriptionFamilies(deps)[module.key].stop(interaction, guildId, games))}`);
    }
    return results;
  }

  async function openPanel(interaction: SetupInteraction, guildId: string, initialChannelId: string, games: readonly GameConfig[]): Promise<unknown> {
    const sessionId = randomBytes(8).toString("hex");
    let selection: SetupSelection = { modules: [], channelId: initialChannelId, roleId: null };
    let results: readonly string[] = [];
    let busy = false;
    let ended = false;

    const render = async () => ({
      embeds: buildSetupEmbeds({ settings: await target.getGuildSettings(guildId), selection, results, busy }),
      components: ended ? [] : buildSetupComponents({ selection, sessionId, busy })
    });
    const message = await target.safeEdit(interaction, await render());
    if (!message) return null;

    async function refresh(panel: InteractionMessage): Promise<void> {
      await panel.edit(await render());
    }

    async function apply(panel: InteractionMessage, action: "start" | "stop"): Promise<void> {
      const chosen = SETUP_MODULES.filter(module => selection.modules.includes(module.key));
      if (!chosen.length) return;
      busy = true;
      await refresh(panel).catch(reportFailure);
      try {
        results = action === "start" ? await startModules(interaction, guildId, selection, chosen, games) : await stopModules(interaction, guildId, chosen, games);
        selection = { ...selection, modules: [] };
      } catch (err: unknown) {
        target.logger("ERROR", "SETUP", "Eroare la aplicarea setarilor din /setup", errorDetail(err));
        results = [target.formatUserError(err, tr`Eroare la salvarea setarilor.`)];
      } finally {
        busy = false;
      }
      await refresh(panel);
    }

    async function react(panel: InteractionMessage, component: MessageComponentInteraction): Promise<void> {
      await component.deferUpdate();
      if (busy) return;
      const values = component.values ?? [];
      if (component.customId === setupControlId("start", sessionId)) return apply(panel, "start");
      if (component.customId === setupControlId("stop", sessionId)) return apply(panel, "stop");
      if (component.customId === setupControlId("modules", sessionId)) {
        selection = { ...selection, modules: SETUP_MODULES.filter(module => values.includes(module.key)).map(module => module.key) };
      }
      if (component.customId === setupControlId("channel", sessionId)) selection = { ...selection, channelId: values[0] ?? selection.channelId };
      if (component.customId === setupControlId("role", sessionId)) selection = { ...selection, roleId: values[0] ?? null };
      await refresh(panel);
    }

    const reportFailure = (err: unknown) => target.logger("WARN", "SETUP", "Panoul /setup nu a putut fi actualizat", errorMessage(err));
    const collector = message.createMessageComponentCollector({ time: Math.min(target.COLLECTOR_TIMEOUT_MS, INTERACTION_EDIT_WINDOW_MS) });
    collector.on("collect", component => {
      if (component.user.id !== interaction.user?.id) {
        return component.reply({ content: tr`Doar cine a rulat /setup poate folosi panoul.`, flags: target.MessageFlags.Ephemeral }).catch(reportFailure);
      }
      return react(message, component).catch(reportFailure);
    });
    collector.on("end", () => {
      ended = true;
      return busy ? undefined : refresh(message).catch(reportFailure);
    });
    return message;
  }

  const command: CommandHandler<SetupInteraction> = {
    canHandle: interaction => matchesGuildCommand(interaction, "setup"),
    handle: async (interaction, games) => {
      const guildId = interaction.guild?.id;
      if (!guildId) return undefined;
      await target.safeDefer(interaction, true);
      if (!interaction.channel) throw refusal(tr`ruleaza /setup intr-un canal text al serverului.`);
      return openPanel(interaction, guildId, interaction.channel.id, games);
    }
  };
  return command;
}

export default { buildCommandHandler: buildSetupCommandHandler };

export const SETUP_HANDLER_KEYS = [...SUBSCRIPTION_HANDLER_KEYS, "COLLECTOR_TIMEOUT_MS", "MessageFlags"] as const;

export type SetupKeysProof = Proven<ExactKeys<SetupContext, typeof SETUP_HANDLER_KEYS>>;
