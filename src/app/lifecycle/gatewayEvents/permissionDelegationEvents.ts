import { tr } from "../../../shared/language/botLanguage.js";
import type { PermissionDelegationGatewayRuntime } from "../lifecycleContracts.js";
import type { GatewayEventModule } from "./gatewayEventModule.js";

interface GuardedEvent {
  event: string;
  label: string;
  alertKind: string;
  alertTitle: () => string;
  guildId: string;
}

export function permissionDelegationEvents(runtime: PermissionDelegationGatewayRuntime): GatewayEventModule {
  return {
    name: "permission-delegation",
    register({ guildEvents, logger, adminAlert, security, errorMessage, errorDetail, track }) {
      const guard = ({ event, label, alertKind, alertTitle, guildId }: GuardedEvent, work: Promise<void>): void => {
        track(label, work).catch(err => {
          security.runtimeErrored();
          logger("ERROR", "PERMISSION_DELEGATION", `${event} a esuat`, errorDetail(err));
          adminAlert(alertKind, alertTitle, errorMessage(err), guildId).catch(() => null);
        });
      };
      const memberRoles = { alertKind: "security:member-role-update", alertTitle: () => tr`Protectia rolurilor membrilor a esuat` };
      guildEvents.on("roleUpdate", ({ guildId, previous, resource }) => guard({
        event: "roleUpdate", label: "handleRoleUpdate", alertKind: "security:role-update",
        alertTitle: () => tr`Protectia rolurilor a esuat`, guildId
      }, runtime.handleRoleUpdate(previous, resource)));
      guildEvents.on("guildMemberUpdate", ({ guildId, previous, member }) => guard(
        { event: "guildMemberUpdate", label: "handleGuildMemberUpdate", ...memberRoles, guildId },
        runtime.handleGuildMemberUpdate(previous, member)
      ));
      guildEvents.on("guildMemberAvailable", ({ guildId, member }) => guard(
        { event: "guildMemberAvailable", label: "handleGuildMemberAvailable", ...memberRoles, guildId },
        runtime.handleGuildMemberAvailable(member)
      ));
      guildEvents.on("roleCreate", ({ guildId, resource }) => guard({
        event: "roleCreate", label: "handleRoleCreate", alertKind: "security:role-create",
        alertTitle: () => tr`Protectia rolurilor noi a esuat`, guildId
      }, runtime.handleRoleCreate(resource)));
      guildEvents.on("channelUpdate", ({ guildId, previous, resource }) => guard({
        event: "channelUpdate", label: "handleChannelUpdate", alertKind: "security:channel-update",
        alertTitle: () => tr`Protectia overwrite-urilor de canal a esuat`, guildId
      }, runtime.handleChannelUpdate(previous, resource)));
      guildEvents.on("webhooksUpdate", ({ guildId, resource }) => guard({
        event: "webhooksUpdate", label: "handleWebhookUpdate", alertKind: "security:webhook-update",
        alertTitle: () => tr`Monitorizarea webhook-urilor a esuat`, guildId
      }, runtime.handleWebhookUpdate(resource)));
    }
  };
}
