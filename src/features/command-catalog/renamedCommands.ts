const PREVIOUS_COMMAND_PATHS: ReadonlyMap<string, string> = new Map([
  ["timeout add", "timeout"],
  ["timeout remove", "remove-timeout"],
  ["timeout list", "timeout-list"],
  ["mute add", "mute"],
  ["mute remove", "unmute"],
  ["mute list", "mute-list"],
  ["warn add", "warn"],
  ["warn remove", "remove-warn"],
  ["warn list", "warn-list"],
  ["warn ban-limit", "warn-ban-limit"],
  ["ad request", "ad-request"],
  ["ad permissions", "ad-permissions list"],
  ["ad attempts", "ad-attempts list"],
  ["game crossplay", "crossplay game"],
  ["game platforms", "platforms game"],
  ["game co-op", "co-op game"],
  ["game size", "game-size game"]
]);

const CURRENT_COMMAND_PATHS: ReadonlyMap<string, string> = new Map(
  Array.from(PREVIOUS_COMMAND_PATHS, ([current, previous]) => [previous, current] as const)
);

export function previousCommandPath(path: string): string | null {
  return PREVIOUS_COMMAND_PATHS.get(path) ?? null;
}

export function currentCommandPath(path: string): string {
  return CURRENT_COMMAND_PATHS.get(path) ?? path;
}

export function isPreviousCommandPath(path: string): boolean {
  return CURRENT_COMMAND_PATHS.has(path);
}
