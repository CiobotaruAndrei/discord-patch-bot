"use strict";

import type mongoContext from "./mongoContext.js";
import type { MongoPorts } from "./mongoPorts.js";

export function createMongoPorts(context: Pick<typeof mongoContext, "cleanGuildCache">): MongoPorts {
  return { guildConfig: { sweepExpired: () => context.cleanGuildCache() } };
}
