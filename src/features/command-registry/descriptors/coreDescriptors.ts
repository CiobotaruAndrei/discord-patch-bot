import { chatInputRoute } from "../../command-routing/commandHandler.js";
import type { CommandHandlerDescriptor } from "../commandHandlerDescriptors.js";
import { buildFromServices } from "../../../shared/serviceComposition.js";
import attachHelpInteractionHandler from "../../command-help/commands/helpInteractionHandler.js";
import attachLatestInteractionHandler from "../../latest/commands/latestInteractionHandler.js";
import attachReportInteractionHandler from "../../feedback/commands/reportInteractionHandler.js";
import attachSimpleCommandsHandler from "../../bot-status/commands/simpleCommandsHandler.js";
import attachStatusInteractionHandler from "../../bot-status/commands/statusInteractionHandler.js";
import attachSuggestCommandInteractionHandler from "../../admin-records/commands/suggestCommandInteractionHandler.js";

export function coreDescriptors(): readonly CommandHandlerDescriptor[] {
  return [
    { id: "suggest-command", domain: "core", build: services => chatInputRoute(buildFromServices(attachSuggestCommandInteractionHandler.buildCommandHandler, services)) },
    { id: "report", domain: "core", build: services => chatInputRoute(buildFromServices(attachReportInteractionHandler.buildCommandHandler, services)) },
    { id: "status", domain: "core", build: services => chatInputRoute(buildFromServices(attachStatusInteractionHandler.buildCommandHandler, services)) },
    { id: "latest", domain: "core", build: services => chatInputRoute(buildFromServices(attachLatestInteractionHandler.buildCommandHandler, services)) },
    { id: "simple", domain: "core", build: services => chatInputRoute(buildFromServices(attachSimpleCommandsHandler.buildCommandHandler, services)) },
    { id: "help", domain: "core", build: services => chatInputRoute(buildFromServices(attachHelpInteractionHandler.buildCommandHandler, services)) },
  ];
}
