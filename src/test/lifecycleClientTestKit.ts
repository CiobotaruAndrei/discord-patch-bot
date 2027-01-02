import type {
  LifecycleDiscordDeletedChannel,
  LifecycleDiscordGuild,
  LifecycleDiscordGuildMember,
  LifecycleDiscordInteraction,
  LifecycleDiscordMessage,
  LifecycleDiscordRole,
  LifecycleDiscordServerMember,
  LifecycleEventClient
} from "../app/lifecycle/lifecycleContracts.js";

type LifecycleEventArgs = {
  clientReady: [];
  interactionCreate: [interaction: LifecycleDiscordInteraction];
  guildCreate: [guild: LifecycleDiscordGuild];
  guildMemberAdd: [member: LifecycleDiscordGuildMember];
  messageCreate: [message: LifecycleDiscordMessage];
  messageUpdate: [previous: LifecycleDiscordMessage, next?: LifecycleDiscordMessage];
  roleUpdate: [previous: LifecycleDiscordRole, next?: LifecycleDiscordRole];
  roleCreate: [role: LifecycleDiscordRole];
  roleDelete: [role: LifecycleDiscordRole];
  guildMemberUpdate: [previous: LifecycleDiscordServerMember, next?: LifecycleDiscordServerMember];
  guildMemberAvailable: [member: LifecycleDiscordServerMember];
  guildMemberRemove: [member: LifecycleDiscordGuildMember];
  guildBanAdd: [ban: LifecycleDiscordGuildMember];
  guildBanRemove: [ban: LifecycleDiscordGuildMember];
  channelCreate: [channel: LifecycleDiscordDeletedChannel];
  channelDelete: [channel: LifecycleDiscordDeletedChannel];
  channelUpdate: [previous: LifecycleDiscordDeletedChannel, next?: LifecycleDiscordDeletedChannel];
  webhooksUpdate: [channel: LifecycleDiscordDeletedChannel];
  guildAuditLogEntryCreate: [entry: unknown, guild: unknown];
  error: [err: unknown];
  shardError: [err: unknown];
  warn: [message: string];
};

type LifecycleEventName = keyof LifecycleEventArgs;
type Listener<E extends LifecycleEventName> = (...args: LifecycleEventArgs[E]) => unknown;
type ListenerBuckets = { [E in LifecycleEventName]: Array<Listener<E>> };

function bucketOf<E extends LifecycleEventName>(listeners: ListenerBuckets, event: E): Array<Listener<E>> {
  return listeners[event];
}

export function recordingLifecycleClient(user: LifecycleEventClient["user"] = { id: "bot-1", tag: "bot#0001" }) {
  const listeners: ListenerBuckets = {
    clientReady: [],
    interactionCreate: [],
    guildCreate: [],
    guildMemberAdd: [],
    messageCreate: [],
    messageUpdate: [],
    roleUpdate: [],
    roleCreate: [],
    roleDelete: [],
    guildMemberUpdate: [],
    guildMemberAvailable: [],
    guildMemberRemove: [],
    guildBanAdd: [],
    guildBanRemove: [],
    channelCreate: [],
    channelDelete: [],
    channelUpdate: [],
    webhooksUpdate: [],
    guildAuditLogEntryCreate: [],
    error: [],
    shardError: [],
    warn: []
  };
  const order: LifecycleEventName[] = [];
  function add<E extends LifecycleEventName>(event: E, listener: Listener<E>): void {
    const bucket: Array<Listener<E>> = listeners[event];
    bucket.push(listener);
    order.push(event);
  }
  const client: LifecycleEventClient = { user, once: add, on: add };
  return {
    client,
    registeredEvents: order,
    emit: <E extends LifecycleEventName>(event: E, ...args: LifecycleEventArgs[E]) => Promise.all(bucketOf(listeners, event).map(listener => listener(...args)))
  };
}
