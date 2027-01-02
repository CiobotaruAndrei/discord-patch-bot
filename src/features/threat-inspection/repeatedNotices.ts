"use strict";

import { type DeferredText, msg, translated } from "../../shared/language/botLanguage.js";

const MAX_TRACKED_KEYS = 5_000;

export interface RepeatedNotice {
  repeated: boolean;
  detail: string;
  release: () => void;
}

export interface RepeatedNotices {
  noticeFor: (guildId: string, keys: readonly string[] | undefined) => RepeatedNotice;
}

const NOTHING_TO_RELEASE = (): void => undefined;

function createRepeatedNotices(now: () => number, windowMs: number, repeatNote: DeferredText | null): RepeatedNotices {
  const announcedAt = new Map<string, number>();

  function remember(key: string, at: number): void {
    announcedAt.delete(key);
    announcedAt.set(key, at);
    for (const [known, knownAt] of announcedAt) {
      if (announcedAt.size <= MAX_TRACKED_KEYS && at - knownAt < windowMs) return;
      announcedAt.delete(known);
    }
  }

  function noticeFor(guildId: string, keys: readonly string[] | undefined): RepeatedNotice {
    if (!keys || keys.length === 0) return { repeated: false, detail: "", release: NOTHING_TO_RELEASE };
    const at = now();
    const fresh = keys.filter(key => {
      const previous = announcedAt.get(`${guildId}:${key}`);
      return previous === undefined || at - previous >= windowMs;
    });
    if (fresh.length === 0) return { repeated: true, detail: "", release: NOTHING_TO_RELEASE };
    for (const key of fresh) remember(`${guildId}:${key}`, at);
    return {
      repeated: false,
      detail: repeatNote ? translated(repeatNote) : "",
      release: () => {
        for (const key of fresh) announcedAt.delete(`${guildId}:${key}`);
      }
    };
  }

  return { noticeFor };
}

export function createUnreachableHostNotices(now: () => number): RepeatedNotices {
  return createRepeatedNotices(now, 24 * 60 * 60_000, msg(" (pentru acelasi site nu mai trimit alta alerta timp de 24 de ore)"));
}

export function createRepeatedAlertNotices(now: () => number, windowMs: number): RepeatedNotices {
  return createRepeatedNotices(now, windowMs, null);
}

export function createRepeatedMemberNotices(now: () => number): RepeatedNotices {
  return createRepeatedNotices(now, 10 * 60_000, msg(" (acelasi motiv de la acelasi membru nu mai produce alta alerta timp de 10 minute)"));
}
