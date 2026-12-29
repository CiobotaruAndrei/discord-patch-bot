"use strict";
import { isCommand, matchesGuildCommand } from "../../command-routing/commandMatch.js";

import type {
  AlwaysFollowsUp,
  AlwaysReplies,
  BaseChatInputInteraction
} from "../../command-routing/discordInteractionPorts.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";

import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import { tr } from "../../../shared/language/botLanguage.js";

type GameConfig = { key: string; name: string; aliases?: readonly string[] } & Record<string, unknown>;
type DiscordInteraction = BaseChatInputInteraction & AlwaysReplies & AlwaysFollowsUp;

type SimpleCommandsDeps = {
  COMMAND_OUTPUT_MAX_CHARS: number;
};

type SimpleCommandsContext = SimpleCommandsDeps & {
};

function createSimpleCommandsHandler(deps: SimpleCommandsDeps) {
  const { COMMAND_OUTPUT_MAX_CHARS } = deps;

  async function handlePingInteraction(interaction: DiscordInteraction) {
    return interaction.reply("Pong!");
  }

  async function handleGamesInteraction(interaction: DiscordInteraction, games: readonly GameConfig[]) {
    if (!games.length) return interaction.reply(tr`Nu sunt jocuri configurate.`);
    const maxLineLength = Math.max(1, COMMAND_OUTPUT_MAX_CHARS - 40);
    const segmentLine = (line: string): string[] => {
      if (line.length <= maxLineLength) return [line];
      const segments: string[] = [];
      for (let offset = 0; offset < line.length; offset += maxLineLength) segments.push(line.slice(offset, offset + maxLineLength));
      return segments;
    };
    const lines = games.flatMap(g => {
      let item = `- **${g.name}** (\`${g.key}\`)`;
      if (g.aliases && g.aliases.length > 0) item += ` *[Alias: ${g.aliases.join(", ")}]*`;
      return segmentLine(item);
    });
    let currentMsg = tr`**Jocuri urmarite:**\n`;
    const messages: string[] = [];
    for (const line of lines) {
      if (currentMsg.length + line.length > COMMAND_OUTPUT_MAX_CHARS) {
        messages.push(currentMsg);
        currentMsg = "";
      }
      currentMsg += line + "\n";
    }
    if (currentMsg.trim()) messages.push(currentMsg);
    if (!messages.length) return interaction.reply(tr`Nu sunt jocuri configurate.`);
    await interaction.reply(messages[0]);
    for (let i = 1; i < messages.length; i++) await interaction.followUp(messages[i]).catch(() => null);
  }

  return { handlePingInteraction, handleGamesInteraction };
}

function isSimpleCommand(interaction: unknown): boolean {
  return matchesGuildCommand(interaction, "ping", "games");
}


function buildSimpleCommandsCommandHandler(target: SimpleCommandsContext) {
  const handlers = createSimpleCommandsHandler({
    COMMAND_OUTPUT_MAX_CHARS: target.COMMAND_OUTPUT_MAX_CHARS
  });
  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isSimpleCommand(interaction),
    handle: async (interaction, games) => {
      const di = interaction;
      if (isCommand(di, "ping")) return handlers.handlePingInteraction(di);
      return handlers.handleGamesInteraction(di, games);
    }
  };
  return { handlers, ...command };
}

export default { buildCommandHandler: buildSimpleCommandsCommandHandler };

export const SIMPLE_HANDLER_KEYS = [
  "COMMAND_OUTPUT_MAX_CHARS"
] as const;

export type SimpleKeysProof = Proven<ExactKeys<Parameters<typeof buildSimpleCommandsCommandHandler>[0], typeof SIMPLE_HANDLER_KEYS>>;
