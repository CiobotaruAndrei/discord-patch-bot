import { silentFailures } from "../silentFailures.js";
import { createRaidInterventionSeam } from "../../features/anti-raid/antiRaidInterventionSeam.js";

import type { GatewayMongoContext, SchedulerMongoContext } from "../../app/appRuntimeContracts.js";

interface EmptyQuery {
  sort(spec: Record<string, number>): EmptyQuery;
  skip(count: number): EmptyQuery;
  limit(count: number): EmptyQuery;
  lean(): Promise<never[]>;
}

const emptyQuery: EmptyQuery = {
  sort: () => emptyQuery,
  skip: () => emptyQuery,
  limit: () => emptyQuery,
  lean: async () => []
};

const emptyDocument = { sort: () => emptyDocument, lean: async () => null };

export const inertModel = {
  find: () => emptyQuery,
  findOne: () => emptyDocument,
  findOneAndUpdate: async () => null,
  updateOne: async () => ({ matchedCount: 0, modifiedCount: 0, upsertedCount: 0 }),
  updateMany: async () => ({ matchedCount: 0, modifiedCount: 0 }),
  deleteOne: async () => ({ deletedCount: 0 }),
  deleteMany: async () => ({ deletedCount: 0 }),
  countDocuments: async () => 0,
  create: async () => ({}),
  exists: async () => null
};

type ModelKey = Extract<keyof GatewayMongoContext | keyof SchedulerMongoContext, `${string}Model`>;
type InertModels = Pick<GatewayMongoContext & SchedulerMongoContext, ModelKey | "departedGuildStore" | "operatorActivity" | "loadSourceHealth" | "loadSourceActivity" | "sendOperatorReport" | "raidIntervention" | "getGuildSettings">;

export function inertRuntimeModels(): InertModels {
  return {
    getGuildSettings: async () => null,
    departedGuildStore: {
      knownGuildIds: async () => new Set<string>(),
      departures: async () => new Map<string, Date>(),
      markDeparted: async () => undefined,
      forgetDepartures: async () => undefined,
      eraseGuild: async () => undefined
    },
    operatorActivity: {
      record: async () => undefined,
      recordServers: async () => undefined,
      serversIn: async () => null,
      entriesOf: async () => [],
      claimReport: async () => false,
      releaseReport: async () => undefined
    },
    loadSourceHealth: async () => [],
    loadSourceActivity: async () => ({}),
    sendOperatorReport: async () => undefined,
    raidIntervention: createRaidInterventionSeam(silentFailures),
    GuildModel: inertModel,
    GuildModerationModel: inertModel,
    GuildSecurityModel: inertModel,
    GuildAuditLogModel: inertModel,
    PermissionRequestModel: inertModel,
    ProtectedResourceModel: inertModel,
    WebhookSnapshotModel: inertModel,
    MassModerationModel: inertModel,
    RaidSnapshotModel: inertModel,
    RaidIncidentModel: inertModel,
    AuditEntryClaimModel: inertModel,
    ChangeReviewModel: inertModel,
    UnfinishedSanctionModel: inertModel,
    ModerationCaseModel: inertModel,
    AdRequestModel: inertModel,
    AdAttemptModel: inertModel,
    NewAccountAlertDeliveryModel: inertModel,
    ChannelLockRecoveryModel: inertModel
  };
}
