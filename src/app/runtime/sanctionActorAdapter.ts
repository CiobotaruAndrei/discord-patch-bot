"use strict";

import { isMemberMissingError } from "../../shared/errors.js";
import { numberOrNull, recordOf } from "../../shared/unknownValues.js";
import { asyncMethodOf, callMethod, recordsInCollection } from "../../shared/objectMethods.js";
import { botHighestRolePosition, everyoneRoleId, fieldAt, identifier } from "../../shared/discordGuildReading.js";
import { ELEVATED_PERMISSION_FLAGS } from "../../features/moderation-guard/elevatedPermissions.js";

import type { SanctionRole } from "../../features/moderation-guard/elevatedRoleSanction.js";
import type { SanctionActorLike } from "../../features/moderation-guard/elevatedRoleSanction.js";
import type { SanctionServer } from "../../features/moderation-guard/elevatedRoleSanction.js";

function elevated(holder: Record<string, unknown>): boolean {
  return ELEVATED_PERMISSION_FLAGS.some(flag => callMethod(holder.permissions, "has", flag) === true);
}

export async function resolveSanctionActor(guild: unknown, actorId: string): Promise<SanctionActorLike | null> {
  const fetchMember = asyncMethodOf(recordOf(guild).members, "fetch");
  const member = await fetchMember?.({ user: actorId, force: true }).catch((error: unknown) => {
    if (isMemberMissingError(error)) return null;
    throw error;
  });
  if (!member) return null;

  const roles: SanctionRole[] = recordsInCollection(fieldAt(member, "roles", "cache")).flatMap(entry => {
    const id = identifier(entry.id);
    if (!id) return [];
    return [{
      id,
      name: identifier(entry.name) ?? id,
      position: numberOrNull(entry.position) ?? 0,
      managed: entry.managed === true,
      elevated: elevated(entry)
    }];
  });
  const remove = asyncMethodOf(recordOf(member).roles, "remove");
  return { roles, removeRoles: async (ids, reason) => remove?.(ids, reason) };
}

export function adaptSanctionServer(guild: unknown): SanctionServer | null {
  if (!guild) return null;
  return {
    get botHighestRolePosition() { return botHighestRolePosition(guild); },
    everyoneRoleId: everyoneRoleId(guild) ?? "",
    resolveActor: actorId => resolveSanctionActor(guild, actorId)
  };
}
