"use strict";

import { callNative } from "../../native/nativeCalls.js";
import type { NativeBrandIdentity } from "../../native/nativeAddon.js";

export const PROTECTED_BRANDS: NativeBrandIdentity[] = [
  {
    name: "Discord",
    labels: ["discord", "discordapp"],
    domains: [
      "discord.com", "discord.gg", "discordapp.com", "discordapp.net", "discord.media", "discord.dev", "discord.new",
      "discord.gift", "discord.gifts", "discord.co", "discord.design", "discord.store", "discord.tools", "dis.gd",
      "discordstatus.com", "discordmerch.com", "discordsays.com", "discordactivities.com", "discord-activities.com",
      "discordpartygames.com"
    ]
  },
  {
    name: "Steam",
    labels: ["steam", "steamcommunity", "steampowered"],
    domains: [
      "steampowered.com", "steamcommunity.com", "steamgames.com", "steamstatic.com", "steamcontent.com",
      "steamusercontent.com", "steamserver.net", "steam-chat.com", "steamdeck.com", "steamchina.com", "steam.tv",
      "s.team", "valvesoftware.com"
    ]
  },
  {
    name: "Epic Games",
    labels: ["epicgames"],
    domains: ["epicgames.com", "epicgames.dev", "unrealengine.com", "fortnite.com"]
  },
  {
    name: "Roblox",
    labels: ["roblox"],
    domains: ["roblox.com", "rbxcdn.com", "roblox.cn"]
  }
];

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

export function brandImitations(urls: readonly string[]): string[] {
  const hosts = new Set(urls.map(hostOf).filter(host => host !== null));
  return [...hosts].flatMap(host =>
    callNative("analyzeUrlHost", addon => addon.analyzeUrlHost?.(host, PROTECTED_BRANDS), report => report.brandFindings) ?? []);
}
