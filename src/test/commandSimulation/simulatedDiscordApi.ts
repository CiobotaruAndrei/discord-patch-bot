import { dateNow, timeNow } from "../../shared/clock.js";
import { jsonRecord, listOf, recordOf, recordsIn, textOf } from "../../shared/unknownValues.js";
import { componentsOf, payloadProblems } from "./discordPayloadLimits.js";
import { neverAnswered, processStopped, stopsAfterThisChange } from "./simulatedProcess.js";
import { SIMULATED_IDS, simulatedUser, type SimulatedGuild } from "./simulatedGuild.js";
import type { SimulatedMessages, StoredMessage } from "./simulatedMessages.js";
import type { SimulatedStructure } from "./simulatedStructure.js";
import { requiredNumber } from "../requiredValues.js";

type Payload = Record<string, unknown>;

export interface RecordedMessage {
  message: Payload;
  id: string;
  initialResponse: boolean;
  sentToChannel: boolean;
}

export interface DiscordActivity {
  acknowledgements: Payload[];
  messages: RecordedMessage[];
  modals: Payload[];
  problems: string[];
}

export interface SimulatedFailure {
  status: number;
  code: number;
  message: string;
  retryAfterSeconds?: number;
}

interface ApiRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  body: Payload;
  list: readonly Payload[];
  reason: string | null;
}

type CalledParts = readonly [string, string];

interface ApiRoute {
  method: string;
  pattern: RegExp;
  answer: (request: ApiRequest, parts: CalledParts) => Response;
}

export interface SimulatedDiscordApi {
  makeRequest: (url: string, init: { method?: string; body?: unknown; headers?: unknown }) => Promise<Response>;
  startRecording: () => DiscordActivity;
  messagePayload: (message: Payload, id?: string) => Payload;
  failRequests: (choose: ((path: string) => SimulatedFailure | null) | null) => void;
  loseConnectionAfter: (requests: number, onLost: () => void) => void;
  reconnect: () => void;
  delayAnswers: (choose: () => number) => void;
  bannedUsers: () => readonly string[];
}

const MODAL_RESPONSE = 9;
const MESSAGE_RESPONSE = 4;
const UPDATE_RESPONSE = 7;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function done(): Response {
  return new Response(null, { status: 204 });
}

function refused({ status, code, message, retryAfterSeconds }: SimulatedFailure): Response {
  if (retryAfterSeconds === undefined) return json({ code, message }, status);
  const headers = { "content-type": "application/json", "retry-after": String(retryAfterSeconds), "x-ratelimit-scope": "user" };
  return new Response(JSON.stringify({ code, message, retry_after: retryAfterSeconds, global: false }), { status, headers });
}

function decodedBody(body: unknown): Payload {
  if (body instanceof FormData) return { ...jsonRecord(textOf(body.get("payload_json"), "{}")), files: true };
  return typeof body === "string" && body.startsWith("{") ? jsonRecord(body) : {};
}

function decodedList(body: unknown): readonly Payload[] {
  const list: unknown = typeof body === "string" && body.startsWith("[") ? JSON.parse(body) : [];
  return recordsIn(list);
}

function auditReason(headers: unknown): string | null {
  const reason = recordOf(headers)["X-Audit-Log-Reason"];
  return typeof reason === "string" ? decodeURIComponent(reason) : null;
}

export function createSimulatedDiscordApi(guild: SimulatedGuild, structure: SimulatedStructure, messages: SimulatedMessages, nextId: () => string): SimulatedDiscordApi {
  const bans = new Map<string, string | null>();
  const originalMessages = new Map<string, string>();
  let activity: DiscordActivity = emptyActivity();
  let answersLeft: number | null = null;
  let connectionLost: () => void = () => undefined;
  let chooseFailure: ((path: string) => SimulatedFailure | null) | null = null;
  let chooseDelay: (() => number) | null = null;

  function emptyActivity(): DiscordActivity {
    return { acknowledgements: [], messages: [], modals: [], problems: [] };
  }

  function messagePayload(message: Payload, id = nextId(), channelId: string = SIMULATED_IDS.channel): StoredMessage {
    return {
      id, channel_id: channelId, guild_id: SIMULATED_IDS.guild, author: simulatedUser(SIMULATED_IDS.bot, "botul", true),
      content: textOf(message.content), embeds: recordsIn(message.embeds), components: recordsIn(message.components),
      timestamp: dateNow().toISOString(), edited_timestamp: null, tts: false, mention_everyone: false, mentions: [], mention_roles: [],
      attachments: [], pinned: false, type: 0, flags: message.flags ?? 0
    };
  }

  function recordMessage(message: Payload, id: string, { initialResponse = false, sentToChannel = false } = {}): void {
    activity.messages.push({ message, id, initialResponse, sentToChannel });
    activity.problems.push(...payloadProblems(message));
  }

  function answerInteraction({ body }: ApiRequest, [token]: CalledParts): Response {
    const data = recordOf(body.data);
    const id = nextId();
    activity.acknowledgements.push(body);
    if (body.type === MODAL_RESPONSE) activity.modals.push(data);
    if (body.type === MESSAGE_RESPONSE || body.type === UPDATE_RESPONSE) {
      originalMessages.set(token, id);
      recordMessage(data, id, { initialResponse: true });
    }
    return json({ interaction: { id: "1", type: 2 }, resource: { type: body.type, message: messagePayload(data, id) } });
  }

  function editInteractionMessage({ body }: ApiRequest, [token, target]: CalledParts): Response {
    const known = originalMessages.get(token) ?? nextId();
    const id = target === "@original" ? known : target;
    if (target === "@original") originalMessages.set(token, id);
    recordMessage(body, id);
    return json(messagePayload(body, id));
  }

  function sendMessage({ body }: ApiRequest, channelId: string, sentToChannel = true): Response {
    const id = nextId();
    recordMessage(body, id, { sentToChannel });
    const sent = messagePayload(body, id, channelId);
    messages.keep(sent);
    return json(sent);
  }

  function found(item: Payload | null | undefined, missing: SimulatedFailure): Response {
    return item ? json(item) : refused(missing);
  }

  const bot = SIMULATED_IDS.bot;
  const memberById = (id: string) => guild.members.find(member => member.user.id === id);
  const channelById = (id: string) => guild.channels.find(channel => channel.id === id);
  const roleById = (id: string) => guild.roles.find(role => role.id === id);
  const unknown = (what: string, code: number): SimulatedFailure => ({ status: 404, code, message: `Unknown ${what}` });
  const banPayload = (id: string) => ({ user: simulatedUser(id, "tinta"), reason: bans.get(id) ?? null });

  function changeMemberRole(memberId: string, reason: string | null, change: (roles: readonly unknown[]) => readonly unknown[]): Response {
    const member = memberById(memberId);
    if (!member) return refused(unknown("Member", 10007));
    structure.editMember(bot, memberId, { roles: change(listOf(member.roles)) }, reason);
    return done();
  }

  function deleteRole(id: string, reason: string | null): Response {
    if (roleById(id)?.managed) return refused({ status: 400, code: 50028, message: "Invalid Role" });
    return structure.deleteRole(bot, id, reason) ? done() : refused(unknown("Role", 10011));
  }

  function addBan(id: string, reason: string | null): Response {
    bans.set(id, reason);
    structure.banMember(bot, id, reason);
    return done();
  }

  function inSimulatedTime(computedByDiscordLibrary: string): string {
    return new Date(Date.parse(computedByDiscordLibrary) - Date.now() + timeNow()).toISOString();
  }

  function editMember(id: string, body: Payload, reason: string | null): Response {
    const silencedUntil = textOf(body.communication_disabled_until);
    if (silencedUntil && structure.administrates(id)) return refused({ status: 403, code: 50013, message: "Missing Permissions" });
    return found(structure.editMember(bot, id, silencedUntil ? { ...body, communication_disabled_until: inSimulatedTime(silencedUntil) } : body, reason), unknown("Member", 10007));
  }

  function readMessages(channelId: string, query: URLSearchParams): Response {
    const known = messages.in(channelId, Number(query.get("limit") ?? 50), query.get("before"));
    return json(known.length > 0 || query.has("before") ? known : [messagePayload({ content: "mesaj vechi" })]);
  }

  function deleteMessages(channelId: string, ids: readonly unknown[]): Response {
    messages.remove(channelId, ids);
    return done();
  }

  function routeAnswer(method: string, path: string, query: URLSearchParams, init: { body?: unknown; headers?: unknown }): Response | null {
    for (const route of routes) {
      const match = route.method === method ? route.pattern.exec(path) : null;
      if (match) return route.answer({ method, path, query, body: decodedBody(init.body), list: decodedList(init.body), reason: auditReason(init.headers) }, [match[1] ?? "", match[2] ?? ""]);
    }
    return null;
  }

  const routes: readonly ApiRoute[] = [
    { method: "POST", pattern: /^\/interactions\/\d+\/([^/]+)\/callback$/, answer: answerInteraction },
    { method: "POST", pattern: /^\/webhooks\/\d+\/[^/]+$/, answer: request => sendMessage(request, SIMULATED_IDS.channel, false) },
    { method: "PATCH", pattern: /^\/webhooks\/\d+\/([^/]+)\/messages\/([^/]+)$/, answer: editInteractionMessage },
    { method: "PATCH", pattern: /^\/webhooks\/(\d+)$/, answer: ({ body, reason }, [id]) => found(structure.editWebhook(bot, id, body, reason), unknown("Webhook", 10015)) },
    { method: "PATCH", pattern: /^\/webhooks\/(\d+)\/[^/]+$/, answer: ({ body, reason }, [id]) => found(structure.editWebhook(bot, id, body, reason), unknown("Webhook", 10015)) },
    { method: "DELETE", pattern: /^\/webhooks\/(\d+)(?:\/simulat\d+)?$/, answer: ({ reason }, [id]) => structure.deleteWebhook(bot, id, reason) ? done() : refused(unknown("Webhook", 10015)) },
    { method: "DELETE", pattern: /^\/webhooks\//, answer: done },
    { method: "GET", pattern: /^\/channels\/(\d+)\/messages$/, answer: ({ query }, [id]) => readMessages(id, query) },
    { method: "POST", pattern: /^\/channels\/(\d+)\/messages$/, answer: (request, [id]) => sendMessage(request, id) },
    { method: "PATCH", pattern: /^\/channels\/(\d+)\/messages\/(\d+)$/, answer: ({ body }, [channelId, id]) => { recordMessage(body, id, { sentToChannel: true }); return json(messagePayload(body, id, channelId)); } },
    { method: "GET", pattern: /^\/channels\/(\d+)\/messages\/(\d+)$/, answer: (_request, [channelId, id]) => json(messagePayload({}, id, channelId)) },
    { method: "DELETE", pattern: /^\/channels\/(\d+)\/messages\/(\d+)$/, answer: (_request, [channelId, id]) => deleteMessages(channelId, [id]) },
    { method: "POST", pattern: /^\/channels\/(\d+)\/messages\/bulk-delete$/, answer: ({ body }, [id]) => deleteMessages(id, listOf(body.messages)) },
    { method: "PUT", pattern: /^\/channels\/(\d+)\/permissions\/(\d+)$/, answer: ({ body, reason }, [id, target]) => structure.editOverwrite(bot, id, target, body, reason) ? done() : refused(unknown("Channel", 10003)) },
    { method: "DELETE", pattern: /^\/channels\/(\d+)\/permissions\/(\d+)$/, answer: ({ reason }, [id, target]) => structure.editOverwrite(bot, id, target, null, reason) ? done() : refused(unknown("Channel", 10003)) },
    { method: "GET", pattern: /^\/channels\/(\d+)$/, answer: (_request, [id]) => found(channelById(id), unknown("Channel", 10003)) },
    { method: "PATCH", pattern: /^\/channels\/(\d+)$/, answer: ({ body, reason }, [id]) => found(structure.editChannel(bot, id, body, reason), unknown("Channel", 10003)) },
    { method: "DELETE", pattern: /^\/channels\/(\d+)$/, answer: ({ reason }, [id]) => found(structure.deleteChannel(bot, id, reason), unknown("Channel", 10003)) },
    { method: "GET", pattern: /^\/guilds\/\d+\/members(?:\/search)?$/, answer: () => json(guild.members) },
    { method: "GET", pattern: /^\/guilds\/\d+\/members\/(\d+)$/, answer: (_request, [id]) => found(memberById(id), unknown("Member", 10007)) },
    { method: "PATCH", pattern: /^\/guilds\/\d+\/members\/(\d+)$/, answer: ({ body, reason }, [id]) => editMember(id, body, reason) },
    { method: "DELETE", pattern: /^\/guilds\/\d+\/members\/(\d+)$/, answer: ({ reason }, [id]) => structure.removeMember(bot, id, reason) ? done() : refused(unknown("Member", 10007)) },
    { method: "PUT", pattern: /^\/guilds\/\d+\/members\/(\d+)\/roles\/(\d+)$/, answer: ({ reason }, [id, role]) => changeMemberRole(id, reason, roles => [...roles, role]) },
    { method: "DELETE", pattern: /^\/guilds\/\d+\/members\/(\d+)\/roles\/(\d+)$/, answer: ({ reason }, [id, role]) => changeMemberRole(id, reason, roles => roles.filter(held => held !== role)) },
    { method: "POST", pattern: /^\/guilds\/\d+\/roles$/, answer: ({ body, reason }) => json(structure.createRole(bot, body, reason)) },
    { method: "PATCH", pattern: /^\/guilds\/\d+\/roles$/, answer: ({ list, reason }) => { structure.moveRoles(bot, list, reason); return json(guild.roles); } },
    { method: "DELETE", pattern: /^\/guilds\/\d+\/roles\/(\d+)$/, answer: ({ reason }, [id]) => deleteRole(id, reason) },
    { method: "PATCH", pattern: /^\/guilds\/\d+\/roles\/(\d+)$/, answer: ({ body, reason }, [id]) => found(structure.editRole(bot, id, body, reason), unknown("Role", 10011)) },
    { method: "GET", pattern: /^\/guilds\/\d+\/roles$/, answer: () => json(guild.roles) },
    { method: "GET", pattern: /^\/guilds\/\d+\/bans$/, answer: () => json([...bans.keys()].map(banPayload)) },
    { method: "GET", pattern: /^\/guilds\/\d+\/bans\/(\d+)$/, answer: (_request, [id]) => bans.has(id) ? json(banPayload(id)) : refused(unknown("Ban", 10026)) },
    { method: "PUT", pattern: /^\/guilds\/\d+\/bans\/(\d+)$/, answer: ({ reason }, [id]) => addBan(id, reason) },
    { method: "DELETE", pattern: /^\/guilds\/\d+\/bans\/(\d+)$/, answer: (_request, [id]) => bans.delete(id) ? done() : refused(unknown("Ban", 10026)) },
    { method: "GET", pattern: /^\/guilds\/\d+\/webhooks$/, answer: () => json(structure.webhooks(null)) },
    { method: "GET", pattern: /^\/channels\/(\d+)\/webhooks$/, answer: (_request, [id]) => json(structure.webhooks(id)) },
    { method: "POST", pattern: /^\/channels\/(\d+)\/webhooks$/, answer: ({ body, reason }, [id]) => channelById(id) ? json(structure.createWebhook(bot, id, body, reason)) : refused(unknown("Channel", 10003)) },
    { method: "GET", pattern: /^\/guilds\/\d+\/(?:invites|integrations)$/, answer: () => json([]) },
    { method: "GET", pattern: /^\/channels\/\d+\/invites$/, answer: () => json([]) },
    { method: "GET", pattern: /^\/guilds\/\d+\/audit-logs$/, answer: ({ query }) => json({ audit_log_entries: structure.auditLog(query.has("action_type") ? requiredNumber(query.get("action_type")) : null).filter(entry => !query.get("before") || BigInt(textOf(entry.id)) < BigInt(query.get("before") ?? "0")).slice(0, Number(query.get("limit") ?? 50)), users: guild.members.map(member => member.user), webhooks: [], integrations: [], guild_scheduled_events: [], threads: [], application_commands: [], auto_moderation_rules: [] }) },
    { method: "GET", pattern: /^\/guilds\/\d+\/channels$/, answer: () => json(guild.channels) },
    { method: "POST", pattern: /^\/guilds\/\d+\/channels$/, answer: ({ body, reason }) => json(structure.createChannel(bot, body, reason)) },
    { method: "PATCH", pattern: /^\/guilds\/\d+\/channels$/, answer: ({ list, reason }) => {
      if (list.filter(move => move.parent_id !== undefined).length > 1) return refused({ status: 400, code: 50035, message: "Invalid Form Body: only one channel's parent can be changed at a time" });
      structure.moveChannels(bot, list, reason);
      return done();
    } },
    { method: "GET", pattern: /^\/guilds\/\d+$/, answer: () => json(guild.payload()) },
    { method: "GET", pattern: /^\/users\/(\d+)$/, answer: (_request, [id]) => found(memberById(id)?.user, unknown("User", 10013)) },
    { method: "POST", pattern: /^\/users\/@me\/channels$/, answer: ({ body }) => json({ id: "900000000000000500", type: 1, recipients: [simulatedUser(textOf(body.recipient_id), "tinta")], last_message_id: null }) }
  ];

  async function delayed(): Promise<void> {
    const delay = chooseDelay?.() ?? 0;
    if (delay > 0) await new Promise<void>(resolve => setTimeout(resolve, delay));
  }

  return {
    bannedUsers: () => [...bans.keys()],
    async makeRequest(url, init) {
      await delayed();
      const target = new URL(url);
      const path = decodeURIComponent(target.pathname.replace(/^\/api\/v\d+/, ""));
      const method = init.method ?? "GET";
      if (processStopped()) return neverAnswered();
      if (answersLeft !== null) {
        answersLeft -= 1;
        if (answersLeft === 0) {
          routeAnswer(method, path, target.searchParams, init);
          connectionLost();
        }
        if (answersLeft <= 0) return neverAnswered();
      }
      const failure = path.endsWith("/callback") ? null : chooseFailure?.(path);
      if (failure) return refused(failure);
      const answer = routeAnswer(method, path, target.searchParams, init);
      if (method !== "GET" && stopsAfterThisChange()) return neverAnswered();
      await delayed();
      if (answer) return answer;
      activity.problems.push(`cerere Discord nesimulata: ${method} ${path}`);
      return refused({ status: 404, code: 0, message: `${method} ${path}` });
    },
    startRecording() {
      activity = emptyActivity();
      return activity;
    },
    messagePayload,
    failRequests(choose) { chooseFailure = choose; },
    loseConnectionAfter(requests, onLost) {
      answersLeft = requests;
      connectionLost = onLost;
    },
    reconnect() { answersLeft = null; },
    delayAnswers(choose) { chooseDelay = choose; }
  };
}

export function pressableComponents(activity: DiscordActivity): { component: Payload; shownIn: RecordedMessage }[] {
  return activity.messages.flatMap(shownIn => componentsOf(shownIn.message)
    .filter(component => typeof component.custom_id === "string" && component.disabled !== true)
    .map(component => ({ component, shownIn })));
}
