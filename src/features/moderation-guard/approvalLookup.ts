"use strict";

export type ApprovalLookup<T> =
  | { readable: true; approval: T | null }
  | { readable: false; approval: null };

export async function lookupApproval<T>(consume: () => Promise<T | null>): Promise<ApprovalLookup<T>> {
  try {
    return { readable: true, approval: await consume() };
  } catch {
    return { readable: false, approval: null };
  }
}
