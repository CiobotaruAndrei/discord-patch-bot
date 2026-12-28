"use strict";

import { msg, translated } from "../../../shared/language/botLanguage.js";

const NOTICE_WINDOW_MS = 24 * 60 * 60_000;
const MAX_TRACKED_HOSTS = 5_000;

export interface UnreachableHostNotice {
  repeated: boolean;
  detail: string;
  release: () => void;
}

const REPEAT_NOTE = msg(" (pentru acelasi site nu mai trimit alta alerta timp de 24 de ore)");
const NOTHING_TO_RELEASE = (): void => undefined;

export function createUnreachableHostNotices(now: () => number) {
  const announcedAt = new Map<string, number>();

  function remember(key: string, at: number): void {
    announcedAt.delete(key);
    announcedAt.set(key, at);
    for (const [known, knownAt] of announcedAt) {
      if (announcedAt.size <= MAX_TRACKED_HOSTS && at - knownAt < NOTICE_WINDOW_MS) return;
      announcedAt.delete(known);
    }
  }

  function noticeFor(guildId: string, hosts: readonly string[] | undefined): UnreachableHostNotice {
    if (!hosts || hosts.length === 0) return { repeated: false, detail: "", release: NOTHING_TO_RELEASE };
    const at = now();
    const fresh = hosts.filter(host => {
      const previous = announcedAt.get(`${guildId}:${host}`);
      return previous === undefined || at - previous >= NOTICE_WINDOW_MS;
    });
    if (fresh.length === 0) return { repeated: true, detail: "", release: NOTHING_TO_RELEASE };
    for (const host of fresh) remember(`${guildId}:${host}`, at);
    return {
      repeated: false,
      detail: translated(REPEAT_NOTE),
      release: () => {
        for (const host of fresh) announcedAt.delete(`${guildId}:${host}`);
      }
    };
  }

  return { noticeFor };
}
