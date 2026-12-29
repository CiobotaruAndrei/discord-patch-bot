import { jsonRecord, recordOf, recordsIn, textOf } from "../../shared/unknownValues.js";
import { componentsOf, payloadProblems } from "./discordPayloadLimits.js";
import { SIMULATED_IDS, simulatedUser, type SimulatedGuild } from "./simulatedGuild.js";

type Payload = Record<string, unknown>;

export interface RecordedMessage {
  message: Payload;
  id: string;
  initialResponse: boolean;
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
}

interface ApiRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  body: Payload;
  reason: string | null;
}

interface ApiRoute {
  method: string;
  pattern: RegExp;
  answer(request: ApiRequest, parts: readonly string[]): Response;
}

export interface SimulatedDiscordApi {
  makeRequest(url: string, init: { method?: string; body?: unknown; headers?: unknown }): Promise<Response>;
  startRecording(): DiscordActivity;
  messagePayload(message: Payload, id?: string): Payload;
  failRequests(choose: ((path: string) => SimulatedFailure | null) | null): void;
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

function refused({ status, code, message }: SimulatedFailure): Response {
  return json({ code, message }, status);
}

function decodedBody(body: unknown): Payload {
  if (body instanceof FormData) return { ...jsonRecord(textOf(body.get("payload_json"), "{}")), files: true };
  return typeof body === "string" && body.startsWith("{") ? jsonRecord(body) : {};
}

function auditReason(headers: unknown): string | null {
  const reason = recordOf(headers)["X-Audit-Log-Reason"];
  return typeof reason === "string" ? decodeURIComponent(reason) : null;
}

export function createSimulatedDiscordApi(guild: SimulatedGuild, nextId: () => string): SimulatedDiscordApi {
  const bans = new Map<string, string | null>();
  const originalMessages = new Map<string, string>();
  let activity: DiscordActivity = emptyActivity();
  let chooseFailure: ((path: string) => SimulatedFailure | null) | null = null;

  function emptyActivity(): DiscordActivity {
    return { acknowledgements: [], messages: [], modals: [], problems: [] };
  }

  function messagePayload(message: Payload, id = nextId(), channelId: string = SIMULATED_IDS.channel): Payload {
    return {
      id, channel_id: channelId, guild_id: SIMULATED_IDS.guild, author: simulatedUser(SIMULATED_IDS.bot, "botul", true),
      content: textOf(message.content), embeds: recordsIn(message.embeds), components: recordsIn(message.components),
      timestamp: new Date().toISOString(), edited_timestamp: null, tts: false, mention_everyone: false, mentions: [], mention_roles: [],
      attachments: [], pinned: false, type: 0, flags: message.flags ?? 0
    };
  }

  function recordMessage(message: Payload, id: string, initialResponse = false): void {
    activity.messages.push({ message, id, initialResponse });
    activity.problems.push(...payloadProblems(message));
  }

  function answerInteraction({ body }: ApiRequest, [token]: readonly string[]): Response {
    const data = recordOf(body.data);
    const id = nextId();
    activity.acknowledgements.push(body);
    if (body.type === MODAL_RESPONSE) activity.modals.push(data);
    if (body.type === MESSAGE_RESPONSE || body.type === UPDATE_RESPONSE) {
      originalMessages.set(token, id);
      recordMessage(data, id, true);
    }
    return json({ interaction: { id: "1", type: 2 }, resource: { type: body.type, message: messagePayload(data, id) } });
  }

  function editInteractionMessage({ body }: ApiRequest, [token, target]: readonly string[]): Response {
    const known = originalMessages.get(token) ?? nextId();
    const id = target === "@original" ? known : target;
    if (target === "@original") originalMessages.set(token, id);
    recordMessage(body, id);
    return json(messagePayload(body, id));
  }

  function sendMessage({ body }: ApiRequest, channelId: string): Response {
    const id = nextId();
    recordMessage(body, id);
    return json(messagePayload(body, id, channelId));
  }

  function patched<Item extends Payload>(item: Item | undefined, body: Payload, missing: SimulatedFailure): Response {
    if (!item) return refused(missing);
    Object.assign(item, body);
    return json(item);
  }

  const memberById = (id: string) => guild.members.find(member => member.user.id === id);
  const channelById = (id: string) => guild.channels.find(channel => channel.id === id);
  const roleById = (id: string) => guild.roles.find(role => role.id === id);
  const unknown = (what: string, code: number): SimulatedFailure => ({ status: 404, code, message: `Unknown ${what}` });
  const banPayload = (id: string) => ({ user: simulatedUser(id, "tinta"), reason: bans.get(id) ?? null });

  function removeChannel(id: string): Response {
    const channel = channelById(id);
    if (!channel) return refused(unknown("Channel", 10003));
    guild.channels.splice(guild.channels.indexOf(channel), 1);
    return json(channel);
  }

  function createChannel(body: Payload): Response {
    const channel = { ...body, id: nextId(), type: typeof body.type === "number" ? body.type : 0, guild_id: SIMULATED_IDS.guild, permission_overwrites: recordsIn(body.permission_overwrites) };
    guild.channels.push(channel);
    return json(channel);
  }

  function addBan(id: string, reason: string | null): Response {
    bans.set(id, reason);
    return done();
  }

  const routes: readonly ApiRoute[] = [
    { method: "POST", pattern: /^\/interactions\/\d+\/([^/]+)\/callback$/, answer: answerInteraction },
    { method: "POST", pattern: /^\/webhooks\/\d+\/[^/]+$/, answer: ({ body }) => sendMessage({ body, method: "", path: "", query: new URLSearchParams(), reason: null }, SIMULATED_IDS.channel) },
    { method: "PATCH", pattern: /^\/webhooks\/\d+\/([^/]+)\/messages\/([^/]+)$/, answer: editInteractionMessage },
    { method: "DELETE", pattern: /^\/webhooks\//, answer: done },
    { method: "GET", pattern: /^\/channels\/\d+\/messages$/, answer: () => json([messagePayload({ content: "mesaj vechi" })]) },
    { method: "POST", pattern: /^\/channels\/(\d+)\/messages$/, answer: (request, [id]) => sendMessage(request, id) },
    { method: "PATCH", pattern: /^\/channels\/(\d+)\/messages\/(\d+)$/, answer: ({ body }, [channelId, id]) => { recordMessage(body, id); return json(messagePayload(body, id, channelId)); } },
    { method: "GET", pattern: /^\/channels\/(\d+)\/messages\/(\d+)$/, answer: (_request, [channelId, id]) => json(messagePayload({}, id, channelId)) },
    { method: "DELETE", pattern: /^\/channels\/\d+\/messages\/\d+$/, answer: done },
    { method: "POST", pattern: /^\/channels\/\d+\/messages\/bulk-delete$/, answer: done },
    { method: "PUT", pattern: /^\/channels\/\d+\/permissions\/\d+$/, answer: done },
    { method: "DELETE", pattern: /^\/channels\/\d+\/permissions\/\d+$/, answer: done },
    { method: "GET", pattern: /^\/channels\/(\d+)$/, answer: (_request, [id]) => patched(channelById(id), {}, unknown("Channel", 10003)) },
    { method: "PATCH", pattern: /^\/channels\/(\d+)$/, answer: ({ body }, [id]) => patched(channelById(id), body, unknown("Channel", 10003)) },
    { method: "DELETE", pattern: /^\/channels\/(\d+)$/, answer: (_request, [id]) => removeChannel(id) },
    { method: "GET", pattern: /^\/guilds\/\d+\/members(?:\/search)?$/, answer: () => json(guild.members) },
    { method: "GET", pattern: /^\/guilds\/\d+\/members\/(\d+)$/, answer: (_request, [id]) => patched(memberById(id), {}, unknown("Member", 10007)) },
    { method: "PATCH", pattern: /^\/guilds\/\d+\/members\/(\d+)$/, answer: ({ body }, [id]) => patched(memberById(id), body, unknown("Member", 10007)) },
    { method: "DELETE", pattern: /^\/guilds\/\d+\/members\/\d+$/, answer: done },
    { method: "PATCH", pattern: /^\/guilds\/\d+\/roles\/(\d+)$/, answer: ({ body }, [id]) => patched(roleById(id), body, unknown("Role", 10011)) },
    { method: "GET", pattern: /^\/guilds\/\d+\/roles$/, answer: () => json(guild.roles) },
    { method: "GET", pattern: /^\/guilds\/\d+\/bans$/, answer: () => json([...bans.keys()].map(banPayload)) },
    { method: "GET", pattern: /^\/guilds\/\d+\/bans\/(\d+)$/, answer: (_request, [id]) => bans.has(id) ? json(banPayload(id)) : refused(unknown("Ban", 10026)) },
    { method: "PUT", pattern: /^\/guilds\/\d+\/bans\/(\d+)$/, answer: ({ reason }, [id]) => addBan(id, reason) },
    { method: "DELETE", pattern: /^\/guilds\/\d+\/bans\/(\d+)$/, answer: (_request, [id]) => bans.delete(id) ? done() : refused(unknown("Ban", 10026)) },
    { method: "GET", pattern: /^\/guilds\/\d+\/(?:webhooks|invites|integrations)$/, answer: () => json([]) },
    { method: "GET", pattern: /^\/channels\/\d+\/(?:webhooks|invites)$/, answer: () => json([]) },
    { method: "GET", pattern: /^\/guilds\/\d+\/audit-logs$/, answer: () => json({ audit_log_entries: [], users: guild.members.map(member => member.user), webhooks: [], integrations: [], guild_scheduled_events: [], threads: [], application_commands: [], auto_moderation_rules: [] }) },
    { method: "GET", pattern: /^\/guilds\/\d+\/channels$/, answer: () => json(guild.channels) },
    { method: "POST", pattern: /^\/guilds\/\d+\/channels$/, answer: ({ body }) => createChannel(body) },
    { method: "GET", pattern: /^\/guilds\/\d+$/, answer: () => json(guild.payload()) },
    { method: "GET", pattern: /^\/users\/(\d+)$/, answer: (_request, [id]) => patched(memberById(id)?.user, {}, unknown("User", 10013)) },
    { method: "POST", pattern: /^\/users\/@me\/channels$/, answer: ({ body }) => json({ id: "900000000000000500", type: 1, recipients: [simulatedUser(textOf(body.recipient_id), "tinta")], last_message_id: null }) }
  ];

  return {
    async makeRequest(url, init) {
      const target = new URL(url);
      const path = decodeURIComponent(target.pathname.replace(/^\/api\/v\d+/, ""));
      const method = init.method ?? "GET";
      const failure = path.endsWith("/callback") ? null : chooseFailure?.(path);
      if (failure) return refused(failure);
      for (const route of routes) {
        const match = route.method === method ? route.pattern.exec(path) : null;
        if (match) return route.answer({ method, path, query: target.searchParams, body: decodedBody(init.body), reason: auditReason(init.headers) }, match.slice(1));
      }
      activity.problems.push(`cerere Discord nesimulata: ${method} ${path}`);
      return refused({ status: 404, code: 0, message: `${method} ${path}` });
    },
    startRecording() {
      activity = emptyActivity();
      return activity;
    },
    messagePayload,
    failRequests(choose) { chooseFailure = choose; }
  };
}

export function pressableComponents(activity: DiscordActivity): { component: Payload; shownIn: RecordedMessage }[] {
  return activity.messages.flatMap(shownIn => componentsOf(shownIn.message)
    .filter(component => typeof component.custom_id === "string" && component.disabled !== true)
    .map(component => ({ component, shownIn })));
}
