import { createGuildDomainSliceStore, type GuildSliceModel } from "../../shared/guildDomainSliceStore.js";
import { MODERATION_FIELDS } from "../../shared/guildModerationFields.js";

import type { ModerationGuildModel } from "./moderationModel.js";

export function createModerationStore(guildModel: GuildSliceModel, moderationModel: GuildSliceModel): ModerationGuildModel {
  return createGuildDomainSliceStore(MODERATION_FIELDS, guildModel, moderationModel);
}
