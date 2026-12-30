import { createFailureLog } from "../../shared/failureLog.js";
import { createAntiRaidRuntime } from "../../features/anti-raid/antiRaidRuntime.js";
import { createRaidIncidentRepository } from "../../features/anti-raid/antiRaidIncidentRepository.js";
import { createRaidRecoveryRuntime } from "../../features/anti-raid/raidRecoveryRuntime.js";
import { createPermissionRequestRepository } from "../../features/moderation-guard/permissionRequestRepository.js";
import { timeNow } from "../../shared/clock.js";
import { cachedGuild } from "../../shared/discordGuildReading.js";
import { saveProtectionEnabled, type ProtectionEnabledField } from "../../features/protection-settings/protectionSettingsRepository.js";
import { errorMessage } from "../../shared/errors.js";
import { recordOf } from "../../shared/unknownValues.js";
import { adaptRaidGuild } from "./antiRaidGuildAdapter.js";
import { adaptRecoveryGuild } from "./raidRecoveryGuildAdapter.js";

import { createPermittedChangeMemory } from "../../features/anti-raid/permittedChangeMemory.js";
import type { createProtectedResourceRepository } from "../../features/protected-resources/protectedResourceRepository.js";
import type { OwnStructureChanges } from "./ownStructureChanges.js";
import type { GatewayMongoContext, RuntimeServices } from "../appRuntimeContracts.js";

interface AntiRaidGatewayInput {
  readonly mongo: GatewayMongoContext;
  readonly client: RuntimeServices["client"];
  readonly protectedResources: ReturnType<typeof createProtectedResourceRepository>;
  readonly ownStructureChanges: OwnStructureChanges;
}

export function createAntiRaidGatewayRuntime({ mongo, client, protectedResources, ownStructureChanges }: AntiRaidGatewayInput) {
  const { logger } = mongo;
  const permissionRequestModel = mongo.PermissionRequestModel;
  const readGuildSettings = mongo.getGuildSettings;
  const raidIncidentModel = mongo.RaidIncidentModel;
  const failures = createFailureLog(logger, "ANTI_RAID");
  const raidRecovery = createRaidRecoveryRuntime({
    RaidSnapshotModel: mongo.RaidSnapshotModel,
    readIncidentScope: async incidentId => {
      const incident = await createRaidIncidentRepository(raidIncidentModel).read(incidentId);
      return {
        createdChannelIds: incident?.raidCreatedChannelIds ?? [],
        createdRoleIds: incident?.raidCreatedRoleIds ?? [],
        createdWebhookIds: incident?.raidWebhookIds ?? [],
        participantIds: incident?.participants.map(participant => participant.userId) ?? []
      };
    },
    onResourceRecreated: async (guildId, previousResourceId, nextResourceId) => {
      await protectedResources.rebind(guildId, previousResourceId, nextResourceId);
      await protectedResources.replaceReferences(guildId, previousResourceId, nextResourceId);
    },
    logger
  });

  const applyProtection = (guildId: string, field: ProtectionEnabledField, enabled: boolean): Promise<boolean> =>
    saveProtectionEnabled(mongo.GuildModel, guildId, field, enabled).then(() => true, failures.instead("saveProtectionEnabled", false, guildId));

  const antiRaidRuntime = createAntiRaidRuntime({
    RaidIncidentModel: mongo.RaidIncidentModel,
    readGuildSettings: guildId => readGuildSettings(guildId),
    guildLanguages: mongo.guildLanguages,
    guildIds: () => Array.from(client.guilds?.cache.values() ?? [], guild => guild.id),
    isGuildOwner: async (guildId, actorId) => recordOf(cachedGuild(client, guildId)).ownerId === actorId,
    consumeStructureApproval: async (guildId, actorId, resourceId, action) => {
      const approval = await createPermissionRequestRepository(permissionRequestModel, failures)
        .consume(guildId, "server-structure", actorId, { target: resourceId, action })
        .catch(failures.instead("consume", null, guildId));
      return approval !== null;
    },
    resolveGuild: async guildId => {
      const guild = cachedGuild(client, guildId);
      if (!guild) return null;
      const port = adaptRaidGuild(guild, guildId, readGuildSettings, logger, timeNow, undefined, (id, body, subject) =>
        mongo.adminAlert("security:protection-channel", "O alerta anti-raid nu a ajuns in canalul ei", body, id, subject));
      const recovery = adaptRecoveryGuild(guild, ownStructureChanges, readGuildSettings, applyProtection, body => port.publish(body), failures);
      if (!recovery) return port;
      return {
        ...port,
        captureStructureSnapshot: (incidentId, incidentStartedAt) =>
          raidRecovery.captureBeforeContainment(recovery, incidentId, incidentStartedAt),
        freezeStructureBaseline: () => raidRecovery.freezeBaseline(guildId),
        releaseStructureBaseline: async frozenBefore => {
          await raidRecovery.releaseBaseline(guildId, frozenBefore);
          return raidRecovery.refreshBaseline(recovery);
        },
        refreshStructureBaseline: () => raidRecovery.refreshBaseline(recovery),
        restoreStructure: async (incidentId, incidentStartedAt) => {
          const outcome = await raidRecovery.restore(recovery, incidentId, incidentStartedAt);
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
    logger
  });

  const rememberRecreated = async (guildId: string, previousId: string, nextId: string): Promise<boolean> => {
    await protectedResources.replaceReferences(guildId, previousId, nextId).catch((error: unknown) => {
      logger("WARN", "PROTECTED_RESOURCE", "ID-ul recreat nu a putut fi trecut in resursele protejate", { guildId, previousId, nextId, error: errorMessage(error) });
    });
    return raidRecovery.rememberRecreated(guildId, previousId, nextId);
  };

  return { antiRaidRuntime, rememberRecreated, rememberPermitted: createPermittedChangeMemory(readGuildSettings, raidRecovery.rememberPermitted, failures) };
}
