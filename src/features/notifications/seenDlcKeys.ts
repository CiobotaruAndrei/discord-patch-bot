export interface SeenDlcEntry {
  gameKey: string;
  dlcKey: string;
}

export function dlcSeenDedupKey(gameKey: string, dlcKey: string): string {
  return JSON.stringify([gameKey, dlcKey]);
}
