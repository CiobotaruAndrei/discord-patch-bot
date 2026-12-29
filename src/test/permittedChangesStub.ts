import type { PermittedChangeMemory } from "../features/anti-raid/permittedChangeMemory.js";

const ignored = async (): Promise<void> => undefined;

export const ignoredPermittedChanges: PermittedChangeMemory = {
  remember: ignored, created: ignored, updated: ignored, deleted: ignored, webhooksChanged: ignored
};
