interface ChannelJob {
  channelId: string;
}

interface ChannelLanesOptions<J extends ChannelJob> {
  limit: number;
  concurrency: number;
  claim: (busyChannelIds: readonly string[]) => Promise<J | null>;
  process: (job: J) => Promise<"continue" | "stop">;
  shouldAbort?: (() => boolean) | undefined;
}

export async function drainChannelLanes<J extends ChannelJob>(options: ChannelLanesOptions<J>): Promise<number> {
  const busy = new Set<string>();
  let claimed = 0;
  let stopped = false;
  let claims: Promise<unknown> = Promise.resolve();

  async function claimFreeChannel(): Promise<J | null> {
    if (stopped || claimed >= options.limit || options.shouldAbort?.()) return null;
    const job = await options.claim([...busy]);
    if (!job) return null;
    claimed += 1;
    busy.add(job.channelId);
    return job;
  }

  function claimInTurn(): Promise<J | null> {
    const turn = claims.then(claimFreeChannel);
    claims = turn.catch(() => undefined);
    return turn;
  }

  async function runLane(): Promise<void> {
    for (let job = await claimInTurn(); job; job = await claimInTurn()) {
      try {
        if (await options.process(job) === "stop") stopped = true;
      } finally {
        busy.delete(job.channelId);
      }
    }
  }

  const lanes = Array.from({ length: Math.max(1, Math.min(options.concurrency, options.limit)) }, () => runLane().catch((error: unknown) => {
    stopped = true;
    throw error;
  }));
  const outcomes = await Promise.allSettled(lanes);
  const failure = outcomes.find(outcome => outcome.status === "rejected");
  if (failure) throw failure.reason;
  return claimed;
}
