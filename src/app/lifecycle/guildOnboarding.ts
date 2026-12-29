"use strict";

import type { LifecycleDiscordChannel, LifecycleDiscordGuild } from "./lifecycleContracts.js";
import { sendTargetOf, type SendTarget } from "../../features/notification-delivery/outboundChannel.js";
import { tr } from "../../shared/language/botLanguage.js";

type Logger = (level: "INFO" | "WARN" | "ERROR", context: string, message: string, meta?: unknown) => void;
type CanSendEmbeds = (channel: LifecycleDiscordChannel, botId: string) => boolean;
type ErrorFormatter = (err: unknown) => string;

type OnboardingGuildLike = LifecycleDiscordGuild;

export interface OnboardingEmbed {
  title: string;
  description: string;
  color: number;
  footer: { text: string };
}

export function buildOnboardingEmbed(): OnboardingEmbed {
  const steps = [
    tr`**1.** \`/setup\` — alegi dintr-un panou ce notificari pornesti, in ce canal si ce rol este notificat.`,
    tr`**2.** \`/start updates\` / \`/start reduceri\` — aceleasi porniri, direct pe canalul curent.`,
    tr`**3.** \`/set add games\` — alege ce jocuri urmaresti.`,
    tr`**4.** \`/set role updates\` / \`/set role discounts\` — rol pingat la notificari (optional).`,
    tr`**5.** \`/help\` — toate comenzile. \`/game overview\` — sumarul complet al unui joc.`
  ];
  return {
    title: tr`Salut! Sunt botul de update-uri si reduceri 🎮`,
    description: tr`Multumesc ca m-ai adaugat! Configurarea dureaza un minut:\n\n${steps.join("\n")}`,
    color: 0x5865f2,
    footer: { text: tr`Comenzile /start si /set cer permisiune de Administrator. Am nevoie de View Channel + Send Messages + Embed Links pe canalul de notificari.` }
  };
}

export function selectOnboardingChannel(guild: OnboardingGuildLike, botId: string, canSend: CanSendEmbeds): SendTarget | null {
  if (!botId) return null;
  const system = guild.systemChannel;
  const systemTarget = system && canSend(system, botId) ? sendTargetOf(system) : null;
  if (systemTarget) return systemTarget;
  const fallback = guild.channels?.cache?.find?.(channel => canSend(channel, botId) && sendTargetOf(channel) !== null);
  return sendTargetOf(fallback);
}

interface GuildOnboardingDeps {
  logger: Logger;
  canSendEmbeds: CanSendEmbeds;
  errorMessage: ErrorFormatter;
}

export function createGuildOnboarding(deps: GuildOnboardingDeps): { handleGuildCreate: (guild: OnboardingGuildLike) => Promise<void> } {
  const { logger, canSendEmbeds, errorMessage } = deps;

  async function handleGuildCreate(guild: OnboardingGuildLike): Promise<void> {
    try {
      const botId = guild.client?.user?.id;
      if (!botId) return;
      const channel = selectOnboardingChannel(guild, botId, canSendEmbeds);
      if (!channel) {
        logger("INFO", "ONBOARDING", `Guild nou ${guild.id || "?"}: niciun canal unde pot posta embed-ul de bun venit.`);
        return;
      }
      await channel.send({ embeds: [buildOnboardingEmbed()] });
      logger("INFO", "ONBOARDING", `Mesaj de bun venit trimis in guild-ul nou ${guild.id || "?"} (${guild.name || "?"}).`);
    } catch (err) {
      logger("WARN", "ONBOARDING", `Nu am putut trimite mesajul de bun venit pentru guild-ul ${guild.id || "?"}`, errorMessage(err));
    }
  }

  return { handleGuildCreate };
}
