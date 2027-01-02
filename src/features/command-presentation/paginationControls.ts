"use strict";

import type { ButtonStyle, ComponentType } from "discord.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { ComponentCollector, InteractionMessage, MessageComponentInteraction } from "./paginationTypes.js";
import type { NotificationMode } from "../guild-config/notificationSettingsTypes.js";
import type { ActionRowComponent, ButtonComponent } from "./presentationContracts.js";
import { errorMessage } from "../../shared/errors.js";
import { tr } from "../../shared/language/botLanguage.js";

export const INTERACTION_EDIT_WINDOW_MS = 14 * 60_000;

interface PaginationControlsDeps<Button extends ButtonComponent> {
  crypto: {
    randomBytes: (size: number) => { toString: (encoding: BufferEncoding) => string };
  };
  ActionRowBuilder: new () => ActionRowComponent<Button>;
  ButtonBuilder: new () => Button;
  ButtonStyle: { Primary: ButtonStyle.Primary; Secondary: ButtonStyle.Secondary };
  ComponentType: { Button: ComponentType.Button };
  MessageFlags: { Ephemeral: number };
  COLLECTOR_TIMEOUT_MS: number;
  logger: LoggerFunction;
}

function pageButtonId(prefix: string, direction: "prev" | "next", sessionId: string): string {
  return `${prefix}_${direction}_${sessionId}`;
}

export function createPaginationControls<Button extends ButtonComponent>({ crypto, ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags, COLLECTOR_TIMEOUT_MS, logger }: PaginationControlsDeps<Button>) {
  function generateSessionId(): string {
    return crypto.randomBytes(8).toString("hex");
  }

  function buildPaginationButtons(prefix: string, sessionId: string, page: number, totalPages: number): ActionRowComponent<Button> {
    return new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(pageButtonId(prefix, "prev", sessionId)).setLabel(tr`<- Ant`).setStyle(ButtonStyle.Secondary).setDisabled(page <= 0),
      new ButtonBuilder().setCustomId(pageButtonId(prefix, "next", sessionId)).setLabel(tr`Urm ->`).setStyle(ButtonStyle.Primary).setDisabled(page >= totalPages - 1)
    );
  }

  async function handlePagination<TItem, TEmbed>(
    interactionMessage: InteractionMessage,
    authorId: string,
    prefix: string,
    items: TItem[],
    itemsPerPage: number,
    generateEmbedsFn: (currentPage: number, totalPages: number, mode: NotificationMode) => Promise<TEmbed[]> | TEmbed[],
    defaultMode: NotificationMode = "detailed"
  ): Promise<void> {
    if (!items || items.length === 0) return;
    let currentPage = 0;
    const totalPages = Math.max(1, Math.ceil(items.length / itemsPerPage));
    const sessionId = generateSessionId();
    let collector: ComponentCollector | null = null;
    let latestRender = 0;
    let ended = false;

    const updateMessage = async (): Promise<boolean> => {
      const render = ++latestRender;
      const page = currentPage;
      try {
        const embeds = await generateEmbedsFn(page, totalPages, defaultMode);
        if (ended || render !== latestRender) return true;
        await interactionMessage.edit({
          embeds,
          components: [buildPaginationButtons(prefix, sessionId, page, totalPages)]
        }).catch((err: unknown) => {
          logger("WARN", "PAGINATION", `Eroare la edit-ul paginii (prefix=${prefix})`, errorMessage(err));
        });
        return true;
      } catch (err) {
        logger("WARN", "PAGINATION", `Eroare la generarea embed-urilor (prefix=${prefix})`, errorMessage(err));
        if (collector) collector.stop("error");
        return false;
      }
    };

    if (!(await updateMessage())) return;
    collector = interactionMessage.createMessageComponentCollector({
      componentType: ComponentType.Button,
      time: Math.min(COLLECTOR_TIMEOUT_MS, INTERACTION_EDIT_WINDOW_MS)
    });
    const turnPage = async (btn: MessageComponentInteraction): Promise<void> => {
      if (btn.user.id !== authorId) {
        await btn.reply({ content: tr`Doar autorul comenzii poate naviga!`, flags: MessageFlags.Ephemeral }).catch(() => null);
        return;
      }
      const forward = btn.customId === pageButtonId(prefix, "next", sessionId);
      if (!forward && btn.customId !== pageButtonId(prefix, "prev", sessionId)) return;
      currentPage += forward ? 1 : -1;
      currentPage = Math.max(0, Math.min(totalPages - 1, currentPage));
      await btn.deferUpdate().catch(() => null);
      await updateMessage();
    };
    collector.on("collect", btn => turnPage(btn).catch((err: unknown) => {
      logger("WARN", "PAGINATION", `Eroare la schimbarea paginii (prefix=${prefix})`, errorMessage(err));
    }));
    collector.on("end", () => {
      ended = true;
      interactionMessage.edit({ components: [] }).catch((err: unknown) => {
        logger("WARN", "PAGINATION", `Eroare la cleanup-ul butoanelor (prefix=${prefix})`, errorMessage(err));
      });
    });
  }

  return { generateSessionId, buildPaginationButtons, handlePagination };
}
