"use strict";

import { recordOf } from "../../shared/unknownValues.js";
import { asyncMethodOf } from "../../shared/objectMethods.js";
import { botHighestRolePosition, everyoneRoleId, identifierAt } from "../../shared/discordGuildReading.js";
import { resolveSanctionActor } from "./sanctionActorAdapter.js";

import type { MassModerationGuild } from "../../features/command-security/guards/massModerationRuntime.js";

export function adaptMassModerationGuild(guild: unknown): MassModerationGuild | null {
  const id = identifierAt(guild, "id");
  if (!id) return null;

  return {
    id,
    ownerId: identifierAt(guild, "ownerId"),
    botHighestRolePosition: botHighestRolePosition(guild),
    everyoneRoleId: everyoneRoleId(guild) ?? "",
    async resolveActor(actorId) {
      return resolveSanctionActor(guild, actorId);
    },
    async liftBan(targetId, reason) {
      const remove = asyncMethodOf(recordOf(guild).bans, "remove");
      if (!remove) return false;
      await remove(targetId, reason);
      return true;
    }
  };
}
