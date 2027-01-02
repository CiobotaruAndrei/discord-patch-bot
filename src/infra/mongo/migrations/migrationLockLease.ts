interface LockLease {
  assertHeld: () => void;
  stop: () => Promise<void>;
}

interface LockLeaseOptions {
  renew: () => Promise<boolean>;
  ttlMs: number;
  now: () => number;
  onRenewError: (error: unknown) => void;
}

const RENEWALS_PER_TTL = 3;

class MigrationLockLostError extends Error {
  readonly code = "MIGRATION_LOCK_LOST";

  constructor() {
    super("Lock-ul de migrari s-a pierdut in timpul rularii; opresc migrarile ca sa nu ruleze doua instante odata");
    this.name = "MigrationLockLostError";
  }
}

function keepLockAlive({ renew, ttlMs, now, onRenewError }: LockLeaseOptions): LockLease {
  let validUntil = now() + ttlMs;
  let lost = false;
  let inFlight: Promise<void> | null = null;

  async function renewOnce(): Promise<void> {
    const requestedAt = now();
    try {
      if (await renew()) validUntil = requestedAt + ttlMs;
      else lost = true;
    } catch (error) {
      onRenewError(error);
    }
  }

  const timer = setInterval(() => {
    if (lost || inFlight) return;
    inFlight = renewOnce().finally(() => { inFlight = null; });
  }, Math.max(1, Math.floor(ttlMs / RENEWALS_PER_TTL)));
  timer.unref();

  return {
    assertHeld() {
      if (lost || now() >= validUntil) throw new MigrationLockLostError();
    },
    async stop() {
      clearInterval(timer);
      await inFlight;
    }
  };
}

export { MigrationLockLostError, keepLockAlive };
export type { LockLease };
