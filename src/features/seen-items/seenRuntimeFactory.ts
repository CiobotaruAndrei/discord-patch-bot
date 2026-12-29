"use strict";

import { createSeenRepository, type SeenRepositoryDeps } from "./seenRepository.js";

export function createSeenServices(deps: SeenRepositoryDeps) {
  const { GuildModel, GuildSeenDiscountModel, GuildSeenUpdateModel, GuildSeenDlcModel, withMongoRetry, SEEN_PER_GAME_LIMIT, DEALS_HISTORY_LIMIT, OP_UPDATE_OPTS } = deps;
  return createSeenRepository({
    GuildModel, GuildSeenDiscountModel, GuildSeenUpdateModel, GuildSeenDlcModel, withMongoRetry,
    SEEN_PER_GAME_LIMIT, DEALS_HISTORY_LIMIT, OP_UPDATE_OPTS, adminAlert: deps.adminAlert
  });
}

export type SeenServices = ReturnType<typeof createSeenServices>;
