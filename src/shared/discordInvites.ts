"use strict";

import { extractUrls } from "./messageLinks.js";

const DISCORD_INVITE = /(?:discord(?:app)?\.com\/invite|discord\.gg|discord\.me|dsc\.gg|invite\.gg)\/[\w-]+/i;

export const DISCORD_INVITE_SOURCE = DISCORD_INVITE.source;

function decodedPath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

function openedAddress(link: string): string {
  const { hostname, pathname } = new URL(link);
  return `${hostname.replace(/\.$/, "")}${decodedPath(pathname).replace(/\/{2,}/g, "/")}`;
}

export function discordInviteIn(text: string): string | null {
  const written = DISCORD_INVITE.exec(text);
  if (written) return written[0];
  for (const link of extractUrls(text)) {
    const opened = DISCORD_INVITE.exec(openedAddress(link));
    if (opened) return opened[0];
  }
  return null;
}
