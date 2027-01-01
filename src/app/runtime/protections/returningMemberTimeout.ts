import { createReturningMemberTimeoutRuntime } from "../../../features/moderation/returningMemberTimeout.js";
import type { GatewayEventModule } from "../../lifecycle/gatewayEvents/gatewayEventModule.js";
import { returningMemberTimeoutEvents } from "../../lifecycle/gatewayEvents/returningMemberTimeoutEvents.js";
import type { ProtectionContext } from "./protectionContext.js";

export function startReturningMemberTimeout({ mongo }: ProtectionContext): GatewayEventModule {
  return returningMemberTimeoutEvents(createReturningMemberTimeoutRuntime({
    ModerationCaseModel: mongo.ModerationCaseModel,
    GuildModel: mongo.GuildModel,
    GuildModerationModel: mongo.GuildModerationModel,
    logger: mongo.logger,
    adminAlert: mongo.adminAlert
  }));
}
