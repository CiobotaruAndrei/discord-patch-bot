"use strict";

import { createGuildDomainSliceStore } from "../../shared/guildDomainSliceStore.js";
import { MODERATION_FIELDS } from "../../shared/guildModerationFields.js";

import type { ModerationGuildModel } from "./moderationModel.js";

export { MODERATION_FIELDS };

type Logger = (level: string, context: string, message: string, meta?: unknown) => void;

export function moderationStateModel(guildModel: ModerationGuildModel, moderationModel: ModerationGuildModel | undefined, logger?: Logger): ModerationGuildModel {
  if (!moderationModel) return guildModel;
  return createModerationStore(guildModel, moderationModel, guildId => {
    logger?.("INFO", "MODERATION_STORE", "Starea de moderare a fost mutata in colectia dedicata", { guildId });
  });
}

export function createModerationStore(
  guildModel: ModerationGuildModel,
  moderationModel: ModerationGuildModel,
  onBackfill?: (guildId: string) => void
): ModerationGuildModel {
  return createGuildDomainSliceStore(MODERATION_FIELDS, guildModel, moderationModel, onBackfill);
}
