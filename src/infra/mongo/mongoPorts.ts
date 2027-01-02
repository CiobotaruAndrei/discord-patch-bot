"use strict";

export interface GuildConfigStore {
  sweepExpired: () => void;
}

export interface MongoPorts {
  guildConfig: GuildConfigStore;
}
