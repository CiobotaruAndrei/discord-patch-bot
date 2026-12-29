import { tr } from "../../../shared/language/botLanguage.js";
import type { PermissionDelegationGatewayRuntime } from "../lifecycleContracts.js";
import type { GatewayEventModule } from "./gatewayEventModule.js";

interface GuardedEvent {
  event: string;
  label: string;
  alertKind: string;
  alertTitle: () => string;
  guildId: string | undefined;
}

export function permissionDelegationEvents(runtime: PermissionDelegationGatewayRuntime): GatewayEventModule {
  return {
    name: "permission-delegation",
    register({ client, logger, adminAlert, security, errorMessage, errorDetail, track }) {
      const guard = ({ event, label, alertKind, alertTitle, guildId }: GuardedEvent, work: Promise<void>): void => {
        track(label, work).catch(err => {
          security.runtimeErrored();
          logger("ERROR", "PERMISSION_DELEGATION", `${event} a esuat`, errorDetail(err));
          adminAlert(alertKind, alertTitle, errorMessage(err), guildId).catch(() => null);
        });
      };
      const memberRoles = { alertKind: "security:member-role-update", alertTitle: () => tr`Protectia rolurilor membrilor a esuat` };
      client.on("roleUpdate", (previous, next) => {
        if (!next) return;
        guard({
          event: "roleUpdate", label: "handleRoleUpdate", alertKind: "security:role-update",
          alertTitle: () => tr`Protectia rolurilor a esuat`, guildId: next.guild?.id
        }, runtime.handleRoleUpdate(previous, next));
      });
      client.on("guildMemberUpdate", (previous, next) => {
        if (!next) return;
        guard({ event: "guildMemberUpdate", label: "handleGuildMemberUpdate", ...memberRoles, guildId: next.guild?.id }, runtime.handleGuildMemberUpdate(previous, next));
      });
      client.on("guildMemberAvailable", member => guard(
        { event: "guildMemberAvailable", label: "handleGuildMemberAvailable", ...memberRoles, guildId: member.guild?.id },
        runtime.handleGuildMemberAvailable(member)
      ));
      client.on("roleCreate", role => guard({
        event: "roleCreate", label: "handleRoleCreate", alertKind: "security:role-create",
        alertTitle: () => tr`Protectia rolurilor noi a esuat`, guildId: role.guild?.id
      }, runtime.handleRoleCreate(role)));
      client.on("channelUpdate", (previous, next) => {
        if (!next) return;
        guard({
          event: "channelUpdate", label: "handleChannelUpdate", alertKind: "security:channel-update",
          alertTitle: () => tr`Protectia overwrite-urilor de canal a esuat`, guildId: next.guild?.id
        }, runtime.handleChannelUpdate(previous, next));
      });
      client.on("webhooksUpdate", channel => guard({
        event: "webhooksUpdate", label: "handleWebhookUpdate", alertKind: "security:webhook-update",
        alertTitle: () => tr`Monitorizarea webhook-urilor a esuat`, guildId: channel.guild?.id
      }, runtime.handleWebhookUpdate(channel)));
    }
  };
}
