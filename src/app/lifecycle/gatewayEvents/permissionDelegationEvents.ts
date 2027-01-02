import { tr } from "../../../shared/language/botLanguage.js";
import type { PermissionDelegationGatewayRuntime } from "../lifecycleContracts.js";
import type { GatewayEventModule } from "./gatewayEventModule.js";
import { createProtectionGuard } from "../protectionGuard.js";

export function permissionDelegationEvents(runtime: PermissionDelegationGatewayRuntime): GatewayEventModule {
  return {
    name: "permission-delegation",
    register(context) {
      const { guildEvents } = context;
      const guard = createProtectionGuard("PERMISSION_DELEGATION", context);
      const memberRoles = { alert: { kind: "security:member-role-update" as const, title: () => tr`Protectia rolurilor membrilor a esuat` } };
      guildEvents.on("roleUpdate", ({ guildId, previous, resource }) => guard({
        event: "roleUpdate", label: "handleRoleUpdate", guildId,
        alert: { kind: "security:role-update", title: () => tr`Protectia rolurilor a esuat` }
      }, () => runtime.handleRoleUpdate(previous, resource)));
      guildEvents.on("guildMemberUpdate", ({ guildId, previous, member }) => guard(
        { event: "guildMemberUpdate", label: "handleGuildMemberUpdate", ...memberRoles, guildId },
        () => runtime.handleGuildMemberUpdate(previous, member)
      ));
      guildEvents.on("guildMemberAvailable", ({ guildId, member }) => guard(
        { event: "guildMemberAvailable", label: "handleGuildMemberAvailable", ...memberRoles, guildId },
        () => runtime.handleGuildMemberAvailable(member)
      ));
      guildEvents.on("roleCreate", ({ guildId, resource }) => guard({
        event: "roleCreate", label: "handleRoleCreate", guildId,
        alert: { kind: "security:role-create", title: () => tr`Protectia rolurilor noi a esuat` }
      }, () => runtime.handleRoleCreate(resource)));
      guildEvents.on("channelUpdate", ({ guildId, previous, resource }) => guard({
        event: "channelUpdate", label: "handleChannelUpdate", guildId,
        alert: { kind: "security:channel-update", title: () => tr`Protectia overwrite-urilor de canal a esuat` }
      }, () => runtime.handleChannelUpdate(previous, resource)));
      guildEvents.on("webhooksUpdate", ({ guildId, resource }) => guard({
        event: "webhooksUpdate", label: "handleWebhookUpdate", guildId,
        alert: { kind: "security:webhook-update", title: () => tr`Monitorizarea webhook-urilor a esuat` }
      }, () => runtime.handleWebhookUpdate(resource)));
    }
  };
}
