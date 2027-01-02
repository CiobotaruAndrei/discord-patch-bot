"use strict";

import type { ComponentType } from "discord.js";
import type { DiscordReplyPayload } from "../../shared/discordReplyPayload.js";

export interface PaginationButtonInteraction {
  user: { id: string };
  customId: string;
  reply: (payload: DiscordReplyPayload) => Promise<unknown>;
  deferUpdate: () => Promise<unknown>;
}

export interface MessageComponentInteraction extends PaginationButtonInteraction {
  values?: readonly string[];
}

export interface ComponentCollector {
  on: {
    (event: "collect", listener: (component: MessageComponentInteraction) => void): ComponentCollector;
    (event: "end", listener: () => void): ComponentCollector;
  };
  stop: (reason?: string) => void;
}

interface ComponentCollectorOptions {
  componentType?: ComponentType.Button;
  time: number;
}

export interface InteractionMessage {
  edit: (payload: DiscordReplyPayload) => Promise<unknown>;
  createMessageComponentCollector: (options: ComponentCollectorOptions) => ComponentCollector;
}
