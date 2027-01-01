import type { LoggerFunction } from "../../shared/logging.js";

export type TransientFailurePolicy = "continue" | "stop";

type BatchOptions<Candidate, Entry> = {
  candidates?: readonly Candidate[] | undefined;
  pull?: (() => Candidate | null) | undefined;
  limit: number;
  context: string;
  logger: LoggerFunction;
  admit: (candidate: Candidate) => Promise<boolean>;
  prepare: (candidate: Candidate) => Entry | Promise<Entry>;
  describe: (candidate: Candidate) => string;
  onTransientError?: ((candidate: Candidate, err: unknown) => Promise<void> | void) | undefined;
  transientPolicy?: TransientFailurePolicy | undefined;
  errorMessage: (err: unknown) => string;
};

export type BatchResult<Candidate, Entry> = {
  batch: Entry[];
  remaining: Candidate[];
};

export async function collectNotificationBatch<Candidate, Entry>(
  options: BatchOptions<Candidate, Entry>
): Promise<BatchResult<Candidate, Entry>> {
  const batch: Entry[] = [];
  const list = options.candidates ?? [];
  const policy = options.transientPolicy ?? "continue";
  let index = 0;

  function takeNext(): Candidate | null {
    if (options.pull) return options.pull();
    if (index >= list.length) return null;
    const candidate = list[index];
    index += 1;
    return candidate ?? null;
  }

  function remainingCandidates(): Candidate[] {
    return options.pull ? [] : list.slice(index);
  }

  while (batch.length < options.limit) {
    const candidate = takeNext();
    if (candidate === null) break;

    try {
      if (!await options.admit(candidate)) continue;
      batch.push(await options.prepare(candidate));
    } catch (err: unknown) {
      await options.onTransientError?.(candidate, err);
      options.logger(
        "WARN",
        options.context,
        `Nu am putut pregati ${options.describe(candidate)}`,
        options.errorMessage(err)
      );
      if (policy === "stop") return { batch, remaining: remainingCandidates() };
    }
  }

  return { batch, remaining: remainingCandidates() };
}
