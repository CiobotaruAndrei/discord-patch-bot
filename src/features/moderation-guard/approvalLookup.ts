"use strict";

export type ApprovalLookup<T> =
  | { readable: true; approval: T | null }
  | { readable: false; approval: null };

export async function lookupApproval<T>(
  consume: () => Promise<T | null>,
  onUnreadable: (error: unknown) => unknown
): Promise<ApprovalLookup<T>> {
  try {
    return { readable: true, approval: await consume() };
  } catch (error: unknown) {
    onUnreadable(error);
    return { readable: false, approval: null };
  }
}
