import type { CommandGame, CommandHandler } from "../features/command-registry/commandHandler.js";

export type InteractionRoute<I = unknown> = (interaction: I, games?: readonly CommandGame[]) => Promise<unknown>;

export function routeThrough<I>(handlers: CommandHandler<I> | ReadonlyArray<CommandHandler<I>>, next: InteractionRoute<I> = async () => undefined): InteractionRoute<I> {
  const ordered = ("canHandle" in handlers ? [handlers] : [...handlers]).reverse();
  return async (interaction, games = []) => {
    const owner = ordered.find(handler => handler.canHandle(interaction));
    return owner ? owner.handle(interaction, games) : next(interaction, games);
  };
}
