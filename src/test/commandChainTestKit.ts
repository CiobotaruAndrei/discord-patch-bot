import type { CommandGame, CommandHandler } from "../features/command-registry/commandHandler.js";

export type InteractionRoute = (interaction: unknown, games?: readonly CommandGame[]) => Promise<unknown>;

export function routeThrough(handlers: CommandHandler<unknown> | ReadonlyArray<CommandHandler<unknown>>, next: InteractionRoute = async () => undefined): InteractionRoute {
  const ordered = ("canHandle" in handlers ? [handlers] : [...handlers]).reverse();
  return async (interaction, games = []) => {
    const owner = ordered.find(handler => handler.canHandle(interaction));
    return owner ? owner.handle(interaction, games) : next(interaction, games);
  };
}
