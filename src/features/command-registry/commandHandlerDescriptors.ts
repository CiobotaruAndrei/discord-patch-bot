import type { InteractionRoute } from "../command-routing/commandHandler.js";
import type { CommandDomainDeps } from "./commandDomainDeps.js";
import { selectHandlerDeps } from "./commandDomainSelection.js";
import { coreDescriptors } from "./descriptors/coreDescriptors.js";
import { adminDescriptors } from "./descriptors/adminDescriptors.js";
import { notificationsDescriptors } from "./descriptors/notificationsDescriptors.js";
import { gamesDescriptors } from "./descriptors/gamesDescriptors.js";
import { routingLeadingDescriptors, routingTrailingDescriptors } from "./descriptors/routingDescriptors.js";

export type CommandHandlerDomain = "routing" | "core" | "configuration" | "notifications" | "game-info" | "youtube" | "admin";

export interface CommandHandlerDescriptor<D extends CommandHandlerDomain = CommandHandlerDomain> {
  id: string;
  domain: D;
  needs: readonly (keyof CommandDomainDeps[D])[];
  build(context: CommandDomainDeps[D]): InteractionRoute;
  buildFrom(context: CommandDomainDeps[D]): InteractionRoute;
}

export type AnyCommandHandlerDescriptor = {
  [D in CommandHandlerDomain]: CommandHandlerDescriptor<D>
}[CommandHandlerDomain];

export type DefineDescriptor = <D extends CommandHandlerDomain, K extends keyof CommandDomainDeps[D]>(
  input: {
    id: string;
    domain: D;
    needs: readonly K[];
    build: (context: Pick<CommandDomainDeps[D], K>) => InteractionRoute;
  }
) => CommandHandlerDescriptor<D>;

export function createCommandHandlerDescriptors(): readonly AnyCommandHandlerDescriptor[] {
  function define<D extends CommandHandlerDomain, K extends keyof CommandDomainDeps[D]>(
    input: {
      id: string;
      domain: D;
      needs: readonly K[];
      build: (context: Pick<CommandDomainDeps[D], K>) => InteractionRoute;
    }
  ): CommandHandlerDescriptor<D> {
    return {
      ...input,
      buildFrom: (context: CommandDomainDeps[D]) => input.build(selectHandlerDeps<D, K>(context, input.needs))
    };
  }
  const descriptors: readonly AnyCommandHandlerDescriptor[] = [
    ...routingLeadingDescriptors(define),
    ...coreDescriptors(define),
    ...adminDescriptors(define),
    ...notificationsDescriptors(define),
    ...gamesDescriptors(define),
    ...routingTrailingDescriptors(define)
  ];
  const ids = new Set(descriptors.map(descriptor => descriptor.id));
  if (ids.size !== descriptors.length) throw new Error("Registrul handler-elor contine identificatori duplicati");
  return descriptors;
}
