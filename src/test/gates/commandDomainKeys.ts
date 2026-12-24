"use strict";

import { createCommandHandlerDescriptors } from "../../features/command-registry/commandHandlerDescriptors.js";

import type { CommandHandlerDomain } from "../../features/command-registry/commandHandlerDescriptors.js";

type CommandDomainKeys = Readonly<Record<CommandHandlerDomain, readonly string[]>>;

export function deriveCommandDomainKeys(): CommandDomainKeys {
  const perDomain = new Map<CommandHandlerDomain, Set<string>>();
  for (const descriptor of createCommandHandlerDescriptors()) {
    const keys = perDomain.get(descriptor.domain) ?? new Set<string>();
    for (const key of descriptor.needs) keys.add(String(key));
    perDomain.set(descriptor.domain, keys);
  }
  const keysOf = (domain: CommandHandlerDomain): readonly string[] => [...(perDomain.get(domain) ?? [])].sort();
  return {
    routing: keysOf("routing"),
    core: keysOf("core"),
    configuration: keysOf("configuration"),
    notifications: keysOf("notifications"),
    "game-info": keysOf("game-info"),
    youtube: keysOf("youtube"),
    admin: keysOf("admin")
  };
}
