import type { Interaction } from "discord.js";

import type { LoggerFunction } from "../../shared/logging.js";
import { UserFacingError, errorDetail, errorMessage } from "../../shared/errors.js";
import { tr } from "../../shared/language/botLanguage.js";
import { handledCommandError } from "../admin-access/commandOutcome.js";
import type { InteractionRoute } from "./commandHandler.js";
import { receivedCommandPath } from "./commandMatch.js";

interface CommandFailureDeps {
  MessageFlags: { Ephemeral: number };
  logger: LoggerFunction;
}

const ALREADY_NAMES_ERROR = /^(?:eroare|error|database error)\b/i;

export function failureText(message: string): string {
  return ALREADY_NAMES_ERROR.test(message) ? message : tr`Eroare: ${message}`;
}

export function commandFailure(error: unknown, message: string, code?: string): UserFacingError {
  if (error instanceof UserFacingError) return error;
  return new UserFacingError(code ? `${message} \`[${code}]\`` : message, { cause: error });
}

async function showFailure(interaction: Interaction, content: string, ephemeral: number): Promise<void> {
  if (!interaction.isRepliable()) return;
  if (interaction.isChatInputCommand() && interaction.deferred) {
    await interaction.editReply({ content, embeds: [], components: [] });
    return;
  }
  const payload = { content, flags: ephemeral };
  if (interaction.deferred || interaction.replied) await interaction.followUp(payload);
  else await interaction.reply(payload);
}

export function reportingFailures(route: InteractionRoute, { logger, MessageFlags }: CommandFailureDeps): InteractionRoute {
  return {
    canHandle: interaction => route.canHandle(interaction),
    handle: async (interaction, games) => {
      try {
        return await route.handle(interaction, games);
      } catch (error: unknown) {
        const path = interaction.isChatInputCommand() ? receivedCommandPath(interaction) : null;
        const explained = error instanceof UserFacingError;
        const cause = explained ? error.cause : error;
        if (cause !== undefined) {
          logger("ERROR", "COMMAND", path ? `Comanda /${path} a esuat` : "Un buton sau un meniu nu a putut fi procesat", errorDetail(cause));
        }
        const content = explained ? failureText(error.message)
          : path ? tr`Eroare: comanda \`/${path}\` nu a putut fi dusa la capat. Incearca din nou peste cateva minute.`
            : tr`Eroare: actiunea nu a putut fi dusa la capat. Incearca din nou peste cateva minute.`;
        await showFailure(interaction, content, MessageFlags.Ephemeral).catch((replyError: unknown) => {
          logger("WARN", "COMMAND", "Utilizatorul nu a putut fi anuntat ca o comanda a esuat", errorMessage(replyError));
        });
        return handledCommandError(errorMessage(cause ?? error));
      }
    }
  };
}
