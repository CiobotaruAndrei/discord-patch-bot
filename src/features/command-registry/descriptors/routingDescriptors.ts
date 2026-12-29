import { AUTOCOMPLETE_HANDLER_KEYS } from "../../autocomplete/commands/autocompleteInteractionHandler.js";
import { FALLBACK_HANDLER_KEYS } from "../../command-routing/fallbackInteractionHandler.js";
import { anyInteractionRoute, autocompleteRoute } from "../../command-routing/commandHandler.js";
import type { DefineDescriptor, AnyCommandHandlerDescriptor } from "../commandHandlerDescriptors.js";
import attachAutocompleteInteractionHandler from "../../autocomplete/commands/autocompleteInteractionHandler.js";
import attachFallbackInteractionHandler from "../../command-routing/fallbackInteractionHandler.js";


export function routingLeadingDescriptors(define: DefineDescriptor): readonly AnyCommandHandlerDescriptor[] {
  return [
    define({ id: "autocomplete", needs: AUTOCOMPLETE_HANDLER_KEYS, domain: "routing", build: context => autocompleteRoute(attachAutocompleteInteractionHandler.buildCommandHandler(context)) })
  ];
}

export function routingTrailingDescriptors(define: DefineDescriptor): readonly AnyCommandHandlerDescriptor[] {
  return [
    define({ id: "fallback", needs: FALLBACK_HANDLER_KEYS, domain: "routing", build: context => anyInteractionRoute(attachFallbackInteractionHandler.buildCommandHandler(context)) })
  ];
}
