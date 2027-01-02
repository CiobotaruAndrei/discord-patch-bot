import { captureSnapshot, type ProtectedResourceSnapshot } from "../../features/resource-state/resourceState.js";
import { timeNow } from "../../shared/clock.js";
import { identifierAt } from "../../shared/discordGuildReading.js";
import { recordOf } from "../../shared/unknownValues.js";
import type { LifecycleDiscordDeletedChannel, LifecycleDiscordGuildMember, LifecycleDiscordRole, LifecycleDiscordServerMember, LifecycleEventClient } from "./lifecycleContracts.js";

interface GuildEvent {
  guildId: string;
  at: number;
}

export interface MemberEvent<Member = LifecycleDiscordGuildMember> extends GuildEvent {
  memberId: string;
  bot: boolean;
  member: Member;
}

export interface MemberUpdateEvent extends MemberEvent<LifecycleDiscordServerMember> {
  previous: LifecycleDiscordServerMember;
}

export interface ResourceEvent<Resource> extends GuildEvent {
  guild: unknown;
  resourceId: string;
  resource: Resource;
  managed: boolean;
  state: ProtectedResourceSnapshot;
}

export interface ResourceUpdateEvent<Resource> extends ResourceEvent<Resource> {
  previous: Resource;
  previousState: ProtectedResourceSnapshot;
}

interface GuildEvents {
  guildMemberAdd: MemberEvent;
  guildMemberAvailable: MemberEvent<LifecycleDiscordServerMember>;
  guildMemberRemove: MemberEvent;
  guildMemberUpdate: MemberUpdateEvent;
  guildBanAdd: MemberEvent;
  guildBanRemove: MemberEvent;
  channelCreate: ResourceEvent<LifecycleDiscordDeletedChannel>;
  channelDelete: ResourceEvent<LifecycleDiscordDeletedChannel>;
  channelUpdate: ResourceUpdateEvent<LifecycleDiscordDeletedChannel>;
  roleCreate: ResourceEvent<LifecycleDiscordRole>;
  roleDelete: ResourceEvent<LifecycleDiscordRole>;
  roleUpdate: ResourceUpdateEvent<LifecycleDiscordRole>;
  webhooksUpdate: ResourceEvent<LifecycleDiscordDeletedChannel>;
}

type Listener<Name extends keyof GuildEvents> = (event: GuildEvents[Name]) => void;
type Listeners = { [Name in keyof GuildEvents]: Array<Listener<Name>> };

export interface GuildEventFeed {
  on: <Name extends keyof GuildEvents>(name: Name, listener: Listener<Name>) => void;
}

function readMember<Member extends LifecycleDiscordGuildMember>(member: Member): MemberEvent<Member> | null {
  const guildId = member.guild?.id;
  const memberId = member.user?.id ?? member.id;
  return guildId && memberId ? { guildId, at: timeNow(), memberId, bot: member.user?.bot === true, member } : null;
}

function readResource<Resource>(resource: Resource): ResourceEvent<Resource> | null {
  const { guild, managed } = recordOf(resource);
  const guildId = identifierAt(guild, "id");
  const resourceId = identifierAt(resource, "id");
  if (!guildId || !resourceId) return null;
  return { guildId, at: timeNow(), guild, resourceId, resource, managed: managed === true, state: captureSnapshot(resource) };
}

function readUpdate<Resource>(previous: Resource, next: Resource | undefined): ResourceUpdateEvent<Resource> | null {
  const event = next === undefined ? null : readResource(next);
  return event ? { ...event, previous, previousState: captureSnapshot(previous) } : null;
}

export function createGuildEventFeed(client: LifecycleEventClient): GuildEventFeed {
  const listeners: Listeners = {
    guildMemberAdd: [], guildMemberAvailable: [], guildMemberRemove: [], guildMemberUpdate: [], guildBanAdd: [], guildBanRemove: [],
    channelCreate: [], channelDelete: [], channelUpdate: [], roleCreate: [], roleDelete: [], roleUpdate: [], webhooksUpdate: []
  };
  function listenersOf<Name extends keyof GuildEvents>(name: Name): Array<Listener<Name>> {
    return listeners[name];
  }
  function deliver<Name extends keyof GuildEvents>(name: Name, event: GuildEvents[Name] | null): void {
    if (event === null) return;
    for (const listener of listenersOf(name)) listener(event);
  }

  client.on("guildMemberAdd", member => deliver("guildMemberAdd", readMember(member)));
  client.on("guildMemberAvailable", member => deliver("guildMemberAvailable", readMember(member)));
  client.on("guildMemberRemove", member => deliver("guildMemberRemove", readMember(member)));
  client.on("guildMemberUpdate", (previous, next) => {
    const event = next ? readMember(next) : null;
    deliver("guildMemberUpdate", event && { ...event, previous });
  });
  client.on("guildBanAdd", ban => deliver("guildBanAdd", readMember(ban)));
  client.on("guildBanRemove", ban => deliver("guildBanRemove", readMember(ban)));
  client.on("channelCreate", channel => deliver("channelCreate", readResource(channel)));
  client.on("channelDelete", channel => deliver("channelDelete", readResource(channel)));
  client.on("channelUpdate", (previous, next) => deliver("channelUpdate", readUpdate(previous, next)));
  client.on("roleCreate", role => deliver("roleCreate", readResource(role)));
  client.on("roleDelete", role => deliver("roleDelete", readResource(role)));
  client.on("roleUpdate", (previous, next) => deliver("roleUpdate", readUpdate(previous, next)));
  client.on("webhooksUpdate", channel => deliver("webhooksUpdate", readResource(channel)));

  return { on: (name, listener) => { listenersOf(name).push(listener); } };
}
