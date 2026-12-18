import type { DeadLetterKind } from "../../shared/notificationKinds.js";

export interface GuildYoutubeErrorDoc {
  guildId: string;
  channelId?: string;
  channelName?: string;
  message?: string;
  at?: Date;
}

export interface GuildDeadLetterDoc {
  guildId: string;
  kind: DeadLetterKind;
  itemId?: string;
  title?: string;
  channelId?: string;
  dedupeKey?: string;
  reason?: string;
  attempts?: number;
  failedAt?: Date;
}
