import { anyInteractionRoute, autocompleteRoute } from "../../command-routing/commandHandler.js";
import type { CommandHandlerDescriptor } from "../commandHandlerDescriptors.js";
import { buildFromServices } from "../../../shared/serviceComposition.js";
import attachAutocompleteInteractionHandler from "../../autocomplete/commands/autocompleteInteractionHandler.js";
import attachFallbackInteractionHandler from "../../command-routing/fallbackInteractionHandler.js";

export function routingLeadingDescriptors(): readonly CommandHandlerDescriptor[] {
  return [
    { id: "autocomplete", domain: "routing", build: services => autocompleteRoute(buildFromServices(attachAutocompleteInteractionHandler.buildCommandHandler, services)) }
  ];
}

export function routingTrailingDescriptors(): readonly CommandHandlerDescriptor[] {
  return [
    { id: "fallback", domain: "routing", build: services => anyInteractionRoute(buildFromServices(attachFallbackInteractionHandler.buildCommandHandler, services)) }
  ];
}
