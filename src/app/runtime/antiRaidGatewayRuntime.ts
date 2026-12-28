import { createAntiRaidRuntime } from "../../features/command-security/anti-raid/antiRaidRuntime.js";
import { createRaidIncidentRepository } from "../../features/command-security/anti-raid/antiRaidIncidentRepository.js";
import { createRaidRecoveryRuntime } from "../../features/command-security/anti-raid/raidRecoveryRuntime.js";
import { createPermissionRequestRepository } from "../../features/command-security/permissions-and-delegation/permissionRequestRepository.js";
import { cachedGuild } from "../../shared/discordGuildReading.js";
import { SECURITY_FIELDS } from "../../shared/guildSecurityFields.js";
import { errorMessage } from "../../shared/errors.js";
import { recordOf } from "../../shared/unknownValues.js";
import { adaptRaidGuild, findRaidStructureActor } from "./antiRaidGuildAdapter.js";
import { adaptRecoveryGuild } from "./raidRecoveryGuildAdapter.js";

import type { createProtectedResourceRepository } from "../../features/command-security/guards/protectedResourceRepository.js";
import type { GatewayMongoContext, RuntimeServices } from "../appRuntimeContracts.js";

interface AntiRaidGatewayInput {
  readonly mongo: GatewayMongoContext;
  readonly client: RuntimeServices["client"];
  readonly protectedResources: ReturnType<typeof createProtectedResourceRepository>;
}

export function createAntiRaidGatewayRuntime({ mongo, client, protectedResources }: AntiRaidGatewayInput) {
  const { logger } = mongo;
  const permissionRequestModel = mongo.PermissionRequestModel;
  const readGuildSettings = mongo.getGuildSettings;
  const raidIncidentModel = mongo.RaidIncidentModel;
  const raidRecovery = createRaidRecoveryRuntime({
    RaidSnapshotModel: mongo.RaidSnapshotModel,
    readIncidentScope: async incidentId => {
      const incident = await createRaidIncidentRepository(raidIncidentModel).read(incidentId);
      return {
        createdChannelIds: incident?.raidCreatedChannelIds ?? [],
        createdRoleIds: incident?.raidCreatedRoleIds ?? []
      };
    },
    onResourceRecreated: async (guildId, previousResourceId, nextResourceId) => {
      const record = await protectedResources.read(guildId, previousResourceId);
      if (record?.deletedDuringRaidAt) await protectedResources.rebind(guildId, previousResourceId, nextResourceId);
      await protectedResources.replaceReferences(guildId, previousResourceId, nextResourceId);
    },
    logger
  });

  const applyProtection = async (guildId: string, field: string, enabled: boolean): Promise<boolean> => {
    const securityField = SECURITY_FIELDS.some(entry => entry === field);
    const target = securityField ? mongo.GuildSecurityModel : mongo.GuildModel;
    const result = await target
      .updateOne({ _id: guildId }, { $set: { [field]: enabled } }, { upsert: true })
      .catch(() => null);
    return result !== null;
  };

  const antiRaidRuntime = createAntiRaidRuntime({
    RaidIncidentModel: mongo.RaidIncidentModel,
    readGuildSettings: guildId => readGuildSettings(guildId),
    isGuildOwner: async (guildId, actorId) => recordOf(cachedGuild(client, guildId)).ownerId === actorId,
    consumeStructureApproval: async (guildId, actorId, resourceId, action) => {
      const approval = await createPermissionRequestRepository(permissionRequestModel)
        .consume(guildId, "server-structure", actorId, { target: resourceId, action })
        .catch(() => null);
      return approval !== null;
    },
    resolveGuild: async guildId => {
      const guild = cachedGuild(client, guildId);
      if (!guild) return null;
      const port = adaptRaidGuild(guild, guildId, readGuildSettings, logger, Date.now, undefined, (id, body, subject) =>
        mongo.adminAlert("security:protection-channel", "O alerta anti-raid nu a ajuns in canalul ei", body, id, subject));
      const recovery = adaptRecoveryGuild(guild, readGuildSettings, applyProtection, body => port.publish(body));
      if (!recovery) return port;
      return {
        ...port,
        captureStructureSnapshot: (incidentId, incidentStartedAt) =>
          raidRecovery.captureBeforeContainment(recovery, incidentId, incidentStartedAt),
        freezeStructureBaseline: () => raidRecovery.freezeBaseline(guildId),
        releaseStructureBaseline: async () => {
          await raidRecovery.releaseBaseline(guildId);
          return raidRecovery.refreshBaseline(recovery);
        },
        refreshStructureBaseline: () => raidRecovery.refreshBaseline(recovery),
        restoreStructure: async incidentId => {
          const outcome = await raidRecovery.restore(recovery, incidentId);
          if (outcome.kind === "nothing-to-restore") return { complete: true, blocked: 0 };
          if (outcome.kind === "unavailable") return { complete: false, blocked: 0 };
          if (outcome.kind === "no-snapshot") return { complete: false, blocked: 1 };
          return {
            complete: outcome.complete,
            blocked: outcome.operations.filter(entry => entry.status === "owner-intervention-required").length
          };
        }
      };
    },
    findStructureActor: async (guildId, resourceId) => {
      const guild = cachedGuild(client, guildId);
      return guild ? findRaidStructureActor(guild, resourceId) : null;
    },
    logger
  });

  const rememberRecreated = async (guildId: string, previousId: string, nextId: string): Promise<boolean> => {
    await protectedResources.replaceReferences(guildId, previousId, nextId).catch((error: unknown) => {
      logger("WARN", "PROTECTED_RESOURCE", "ID-ul recreat nu a putut fi trecut in resursele protejate", { guildId, previousId, nextId, error: errorMessage(error) });
    });
    return raidRecovery.rememberRecreated(guildId, previousId, nextId);
  };

  return { antiRaidRuntime, rememberRecreated };
}
