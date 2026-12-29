import { HELP_HANDLER_KEYS } from "../../command-help/commands/helpInteractionHandler.js";
import { LATEST_HANDLER_KEYS } from "../../latest/commands/latestInteractionHandler.js";
import { REPORT_HANDLER_KEYS } from "../../feedback/commands/reportInteractionHandler.js";
import { SIMPLE_HANDLER_KEYS } from "../../bot-status/commands/simpleCommandsHandler.js";
import { STATUS_HANDLER_KEYS } from "../../bot-status/commands/statusInteractionHandler.js";
import { SUGGEST_COMMAND_HANDLER_KEYS } from "../../admin-records/commands/suggestCommandInteractionHandler.js";
import { chatInputRoute } from "../../command-routing/commandHandler.js";
import type { DefineDescriptor, AnyCommandHandlerDescriptor } from "../commandHandlerDescriptors.js";
import attachHelpInteractionHandler from "../../command-help/commands/helpInteractionHandler.js";
import attachLatestInteractionHandler from "../../latest/commands/latestInteractionHandler.js";
import attachReportInteractionHandler from "../../feedback/commands/reportInteractionHandler.js";
import attachSimpleCommandsHandler from "../../bot-status/commands/simpleCommandsHandler.js";
import attachStatusInteractionHandler from "../../bot-status/commands/statusInteractionHandler.js";
import attachSuggestCommandInteractionHandler from "../../admin-records/commands/suggestCommandInteractionHandler.js";


export function coreDescriptors(
  define: DefineDescriptor
): readonly AnyCommandHandlerDescriptor[] {
  return [
    define({ id: "suggest-command", needs: SUGGEST_COMMAND_HANDLER_KEYS, domain: "core", build: context => chatInputRoute(attachSuggestCommandInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "report", needs: REPORT_HANDLER_KEYS, domain: "core", build: context => chatInputRoute(attachReportInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "status", needs: STATUS_HANDLER_KEYS, domain: "core", build: context => chatInputRoute(attachStatusInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "latest", needs: LATEST_HANDLER_KEYS, domain: "core", build: context => chatInputRoute(attachLatestInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "simple", needs: SIMPLE_HANDLER_KEYS, domain: "core", build: context => chatInputRoute(attachSimpleCommandsHandler.buildCommandHandler(context)) }),
    define({ id: "help", needs: HELP_HANDLER_KEYS, domain: "core", build: context => chatInputRoute(attachHelpInteractionHandler.buildCommandHandler(context)) }),
  ];
}
