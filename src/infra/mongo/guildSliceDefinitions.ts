import { FUTURE_RELEASE_FIELDS } from "../../shared/guildFutureReleaseFields.js";
import { MODERATION_FIELDS } from "../../shared/guildModerationFields.js";
import { SECURITY_FIELDS } from "../../shared/guildSecurityFields.js";
import { YOUTUBE_FIELDS } from "../../shared/guildYoutubeFields.js";

export interface GuildSliceModels<M> {
  GuildModerationModel: M;
  GuildSecurityModel: M;
  GuildYoutubeStateModel: M;
  GuildFutureReleaseModel: M;
}

export interface GuildSliceDefinition<M> {
  domain: string;
  fields: readonly string[];
  model: M;
}

export function guildSliceDefinitions<M>(models: GuildSliceModels<M>): readonly GuildSliceDefinition<M>[] {
  return [
    { domain: "moderation", fields: MODERATION_FIELDS, model: models.GuildModerationModel },
    { domain: "security", fields: SECURITY_FIELDS, model: models.GuildSecurityModel },
    { domain: "youtube", fields: YOUTUBE_FIELDS, model: models.GuildYoutubeStateModel },
    { domain: "future-release", fields: FUTURE_RELEASE_FIELDS, model: models.GuildFutureReleaseModel }
  ];
}
