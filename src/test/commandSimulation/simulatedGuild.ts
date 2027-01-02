export const SIMULATED_IDS = {
  bot: "900000000000000001",
  owner: "900000000000000010",
  target: "900000000000000020",
  otherBot: "900000000000000030",
  member: "900000000000000040",
  guild: "900000000000000100",
  channel: "900000000000000200",
  category: "900000000000000201",
  role: "900000000000000300",
  botRole: "900000000000000301",
  attachment: "900000000000000700"
} as const;

type Payload = Record<string, unknown>;

export interface SimulatedMember extends Payload {
  user: Payload & { id: string };
}

export interface SimulatedGuild {
  channels: (Payload & { id: string; type: number })[];
  roles: (Payload & { id: string })[];
  members: SimulatedMember[];
  payload: () => Payload;
}

const EVERYONE_PERMISSIONS = "104320577";
const ALL_PERMISSIONS = "9007199254740991";
const JOINED_AT = "2024-01-01T00:00:00Z";

export function simulatedUser(id: string, username: string, bot = false): Payload & { id: string } {
  return { id, username, discriminator: "0", avatar: null, global_name: username, bot };
}

export function simulatedMember(id: string, username: string, permissions: string, roles: string[] = [], bot = false): SimulatedMember {
  return {
    user: simulatedUser(id, username, bot), roles, permissions, joined_at: JOINED_AT, deaf: false, mute: false, flags: 0,
    nick: null, avatar: null, premium_since: null, pending: false, communication_disabled_until: null
  };
}

export function simulatedRole(id: string, name: string, permissions: string, position: number, managed = false): Payload & { id: string } {
  return { id, name, permissions, position, color: 0, hoist: false, managed, mentionable: false };
}

export function createSimulatedGuild(): SimulatedGuild {
  const ids = SIMULATED_IDS;
  const channels: SimulatedGuild["channels"] = [
    { id: ids.channel, type: 0, name: "general", position: 1, permission_overwrites: [], nsfw: false, parent_id: ids.category, guild_id: ids.guild, rate_limit_per_user: 0, topic: null, last_message_id: null },
    { id: ids.category, type: 4, name: "categorie", position: 0, permission_overwrites: [], guild_id: ids.guild }
  ];
  const roles = [
    simulatedRole(ids.guild, "@everyone", EVERYONE_PERMISSIONS, 0),
    simulatedRole(ids.role, "Moderator", "0", 1),
    simulatedRole(ids.botRole, "Bot", "8", 5, true)
  ];
  const members = [
    simulatedMember(ids.owner, "owner", ALL_PERMISSIONS, [ids.role]),
    simulatedMember(ids.target, "tinta", EVERYONE_PERMISSIONS),
    simulatedMember(ids.bot, "botul", ALL_PERMISSIONS, [ids.botRole], true),
    simulatedMember(ids.otherBot, "altbot", EVERYONE_PERMISSIONS, [], true),
    simulatedMember(ids.member, "oarecare", EVERYONE_PERMISSIONS)
  ];
  const payload = (): Payload => ({
    id: ids.guild, name: "Server de proba", icon: null, owner_id: ids.owner, roles, members, channels, member_count: members.length,
    emojis: [], stickers: [], features: [], threads: [], presences: [], voice_states: [], stage_instances: [], guild_scheduled_events: [],
    soundboard_sounds: [], verification_level: 1, default_message_notifications: 0, explicit_content_filter: 0, mfa_level: 0, premium_tier: 0,
    preferred_locale: "ro", nsfw_level: 0, joined_at: JOINED_AT, large: false, system_channel_flags: 0, premium_progress_bar_enabled: false, afk_timeout: 0
  });
  return { channels, roles, members, payload };
}
