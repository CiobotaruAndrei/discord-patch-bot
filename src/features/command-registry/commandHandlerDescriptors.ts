import type { InteractionRoute } from "../command-routing/commandHandler.js";
import type { CommandAppServices } from "./appServices.js";
import { coreDescriptors } from "./descriptors/coreDescriptors.js";
import { adminDescriptors } from "./descriptors/adminDescriptors.js";
import { notificationsDescriptors } from "./descriptors/notificationsDescriptors.js";
import { gamesDescriptors } from "./descriptors/gamesDescriptors.js";
import { routingLeadingDescriptors, routingTrailingDescriptors } from "./descriptors/routingDescriptors.js";

export type CommandHandlerDomain = "routing" | "core" | "configuration" | "notifications" | "game-info" | "youtube" | "admin";

export interface CommandHandlerDescriptor {
  id: string;
  domain: CommandHandlerDomain;
  build: (services: CommandAppServices) => InteractionRoute;
}

export function createCommandHandlerDescriptors(): readonly CommandHandlerDescriptor[] {
  const descriptors: readonly CommandHandlerDescriptor[] = [
    ...routingLeadingDescriptors(),
    ...coreDescriptors(),
    ...adminDescriptors(),
    ...notificationsDescriptors(),
    ...gamesDescriptors(),
    ...routingTrailingDescriptors()
  ];
  const ids = new Set(descriptors.map(descriptor => descriptor.id));
  if (ids.size !== descriptors.length) throw new Error("Registrul handler-elor contine identificatori duplicati");
  return descriptors;
}
