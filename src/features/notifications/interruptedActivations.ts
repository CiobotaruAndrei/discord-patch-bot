import { activationStartedAt } from "../../shared/activationId.js";
import { errorMessage } from "../../shared/errors.js";
import { matchedDocument } from "../../shared/persistenceOutcome.js";
import { recordOf, textOf } from "../../shared/unknownValues.js";
import { finishPlayerCountActivation } from "../player-count/playerCountSubscriptionRepository.js";
import { resumeActivation } from "./subscriptionStateRepository.js";

import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { GuildConfigWriteModelLike } from "../guild-config/guildConfigRepository.js";

export const INTERRUPTED_ACTIVATION_AFTER_MS = 20 * 60_000;

export type RecoverableActivation = "updates" | "discounts" | "dlc" | "player-count";

interface ActivationFields {
  initializing: string;
  activationId: string;
  resume: (GuildModel: GuildConfigWriteModelLike, guildId: string, activationId: string | null) => Promise<WriteCounts>;
}

const ACTIVATIONS: Record<RecoverableActivation, ActivationFields> = {
  updates: {
    initializing: "updatesInitializing",
    activationId: "updatesActivationId",
    resume: (model, guildId, activationId) => resumeActivation(model, "updates", guildId, activationId)
  },
  discounts: {
    initializing: "discountsInitializing",
    activationId: "discountsActivationId",
    resume: (model, guildId, activationId) => resumeActivation(model, "discounts", guildId, activationId)
  },
  dlc: {
    initializing: "dlcInitializing",
    activationId: "dlcActivationId",
    resume: (model, guildId, activationId) => resumeActivation(model, "dlc", guildId, activationId)
  },
  "player-count": {
    initializing: "playerCountInitializing",
    activationId: "playerCountActivationId",
    resume: finishPlayerCountActivation
  }
};

interface InterruptedActivationDeps {
  GuildModel: {
    find(filter: Record<string, unknown>): { lean(): Promise<readonly object[]> };
    updateOne?(filter: Record<string, unknown>, update: Record<string, unknown>): Promise<WriteCounts>;
  };
  logger: (level: string, context: string, message: string, meta?: unknown) => void;
  now?: () => number;
  forgetMeasurements?: (guildId: string) => Promise<void>;
}

function interrupted(activationId: string, now: number): boolean {
  const startedAt = activationStartedAt(activationId, now);
  return startedAt === null || now - startedAt >= INTERRUPTED_ACTIVATION_AFTER_MS;
}

export async function resumeInterruptedActivations(deps: InterruptedActivationDeps, kind: RecoverableActivation): Promise<void> {
  const { GuildModel, logger } = deps;
  const { initializing, activationId: activationField, resume } = ACTIVATIONS[kind];
  const now = (deps.now ?? Date.now)();
  try {
    const guilds = await GuildModel.find({ [initializing]: true }).lean();
    for (const guild of guilds) {
      const fields = recordOf(guild);
      const activationId = textOf(fields[activationField]);
      if (fields[initializing] !== true || !interrupted(activationId, now)) continue;
      await deps.forgetMeasurements?.(String(fields._id));
      const updateOne = GuildModel.updateOne?.bind(GuildModel);
      if (!updateOne) return;
      const resumed = await resume({ updateOne }, String(fields._id), activationId || null);
      if (matchedDocument(resumed)) {
        logger("WARN", "ACTIVATION_RECOVERY", `Pornirea ${kind} a ramas neterminata pentru guild ${String(fields._id)}; notificarile pornesc acum, cu linie de start noua`);
      }
    }
  } catch (error: unknown) {
    logger("WARN", "ACTIVATION_RECOVERY", `Pornirile ${kind} neterminate nu au putut fi verificate; se reincearca la ciclul urmator`, errorMessage(error));
  }
}
