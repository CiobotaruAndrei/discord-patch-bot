import type { FoundAuthor } from "../../shared/changeAuthor.js";

export function authoredBy(executorId: string | null): FoundAuthor | null {
  return executorId === null ? null : { executorId, entryId: null, madeAt: 0, settled: false };
}

export async function authorId(found: Promise<FoundAuthor | null> | undefined): Promise<string | null> {
  return (await found)?.executorId ?? null;
}
