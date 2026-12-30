"use strict";

import type { MongoContext } from "./mongoContext.js";
import type { MongoPorts } from "./mongoPorts.js";

export function createMongoPorts(context: Pick<MongoContext["guildCache"], "cleanGuildCache">): MongoPorts {
  return { guildConfig: { sweepExpired: () => context.cleanGuildCache() } };
}
