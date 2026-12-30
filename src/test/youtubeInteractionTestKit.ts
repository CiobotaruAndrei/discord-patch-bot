import { createOperationJournalTestModel } from "./operationJournalTestModel.js";
import { isRecord, listOf, textsIn } from "../shared/unknownValues.js";
import { valueAt } from "./recordedValuePath.js";

function channelRouteOf(value: unknown): { channelId: string; discordChannelIds: string[] } | undefined {
  if (!isRecord(value) || typeof value.channelId !== "string") return undefined;
  return { channelId: value.channelId, discordChannelIds: textsIn(value.discordChannelIds) };
}
import installYouTube from "../features/youtube/commands/youtubeInteractionHandler.js";

export const HARNESS_RECENT_PUBLISHED_AT = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

type HandlerDeps = Parameters<typeof installYouTube.createYouTubeInteractionHandler>[0];
type HandlerInteraction = Parameters<ReturnType<typeof installYouTube.createYouTubeInteractionHandler>["handleYouTubeInteraction"]>[0];

interface InteractionOptions {
  group?: string | null;
  subcommand: string;
  strings?: Record<string, string>;
  integers?: Record<string, number>;
  booleans?: Record<string, boolean>;
  channelId?: string;
}

export function makeInteraction(options: InteractionOptions): HandlerInteraction {
  return {
    commandName: "youtube",
    guild: { id: "guild-1" },
    client: { user: { id: "bot" }, channels: { fetch: async () => null } },
    isChatInputCommand: () => true,
    options: {
      getSubcommand: () => options.subcommand,
      getSubcommandGroup: () => options.group || null,
      getString: name => options.strings?.[name] ?? null,
      getInteger: name => options.integers?.[name] ?? null,
      getBoolean: name => options.booleans?.[name] ?? null,
      getChannel: () => options.channelId ? { id: options.channelId } : null
    }
  };
}

type FindOneAndUpdateImpl = (filter: object, update: object, options?: object) => Promise<{ youtubeChannels?: Array<{ channelId: string }>; youtubeChannelRoutes?: Array<{ channelId: string; discordChannelIds: string[] }>; youtubeTitleIncludeWords?: string[] } | null>;
type YoutubeErrorSeed = { channelId: string; channelName: string; message: string; at: Date };
type HarnessOverrides = {
  findOneAndUpdate?: FindOneAndUpdateImpl;
  youtubeErrors?: YoutubeErrorSeed[];
  checkChannelPermissions?: () => Promise<{ viewChannel: boolean; sendMessages: boolean; embedLinks: boolean; readMessageHistory: boolean } | null>;
  removeSeenChannel?: (guildId: string, channelId: string) => Promise<void>;
};

export function createHarness(settingsOverrides: object = {}, overrides: HarnessOverrides = {}) {
  const findOneAndUpdateOverride = overrides.findOneAndUpdate;
  const replies: unknown[] = [];
  const writes: Array<{ filter: object; update: object; options?: object }> = [];
  const seeded: string[][] = [];
  const removed: string[] = [];
  const invalidated: string[] = [];
  let cleared = 0;
  const settings = {
    _id: "guild-1",
    youtubeChannels: [],
    youtubeNotificationChannelId: null,
    youtubeNotificationsEnabled: false,
    youtubeFilters: {
      excludeShorts: true,
      excludeLives: true,
      excludePremieres: true,
      minDurationSeconds: 0
    },
    ...settingsOverrides
  };
  const youtubeErrorDocs = (overrides.youtubeErrors ?? []).map(entry => ({ guildId: "guild-1", ...entry }));
  const deps = {
    OperationJournalModel: createOperationJournalTestModel(),
    GuildModel: {
      updateOne: async (filter, update, options) => {
        writes.push({ filter, update, options });
        const word = valueAt(filter, "youtubeTitleIncludeWords");
        const matched = word === undefined || textsIn(valueAt(settings, "youtubeTitleIncludeWords")).some(entry => entry === word) ? 1 : 0;
        return { matchedCount: matched, modifiedCount: matched };
      },
      findOneAndUpdate: async (filter, update, options) => {
        writes.push({ filter, update, options });
        if (findOneAndUpdateOverride) return findOneAndUpdateOverride(filter, update, options);
        const stageSet = valueAt(update, 0, "$set");
        if (isRecord(stageSet) && "youtubeChannels" in stageSet) {
          return { youtubeChannels: settings.youtubeChannels || [] };
        }
        if (isRecord(stageSet) && "youtubeTitleIncludeWords" in stageSet) {
          const newWord = valueAt(stageSet, "youtubeTitleIncludeWords", "$let", "in", "$cond", 2, "$concatArrays", 1, 0, "$literal");
          const next = textsIn(valueAt(settings, "youtubeTitleIncludeWords"));
          if (typeof newWord === "string" && newWord && !next.includes(newWord) && next.length < 10) next.push(newWord);
          return { youtubeTitleIncludeWords: next };
        }
        const newRoute = channelRouteOf(valueAt(stageSet, "youtubeChannelRoutes", "$let", "in", "$cond", 2, "$concatArrays", 1, 0));
        const routes = listOf(valueAt(settings, "youtubeChannelRoutes")).flatMap(route => channelRouteOf(route) ?? []);
        if (newRoute) {
          const existingRoute = routes.find(route => route.channelId === newRoute.channelId);
          const discordId = newRoute.discordChannelIds[0];
          if (existingRoute) {
            if (!existingRoute.discordChannelIds.includes(discordId) && existingRoute.discordChannelIds.length < 5) {
              existingRoute.discordChannelIds.push(discordId);
            }
          } else {
            routes.push(newRoute);
          }
        }
        return { youtubeChannelRoutes: routes };
      }
    },
    GuildYoutubeErrorModel: {
      find: () => {
        let skipped = 0;
        let limited = Number.POSITIVE_INFINITY;
        let sorted = [...youtubeErrorDocs];
        const chain = {
          sort: () => {
            sorted = [...sorted].sort((a, b) => new Date(b.at ?? 0).getTime() - new Date(a.at ?? 0).getTime());
            return chain;
          },
          skip: (count: number) => { skipped = count; return chain; },
          limit: (count: number) => { limited = count; return chain; },
          lean: async () => sorted.slice(skipped, skipped + limited)
        };
        return chain;
      }
    },
    getGuildSettings: async () => settings,
    resolveYouTubeChannel: async () => ({
      channelId: "UC1234567890123456789012",
      channelName: "Canal Test",
      channelUrl: "https://www.youtube.com/channel/UC1234567890123456789012"
    }),
    fetchYouTubeFeed: async () => [{
      videoId: "abcdefghijk",
      channelId: "UC1234567890123456789012",
      channelName: "Canal Test",
      title: "Video",
      link: "https://www.youtube.com/watch?v=abcdefghijk",
      publishedAt: HARNESS_RECENT_PUBLISHED_AT,
      thumbnail: ""
    }],
    seedSeenVideos: async (_guildId, _channelId, videos) => { seeded.push(videos.map(video => video.videoId)); },
    removeSeenChannel: overrides.removeSeenChannel || (async (_guildId, channelId) => { removed.push(channelId); }),
    clearYouTubeErrors: async () => { cleared++; },
    checkChannelPermissions: overrides.checkChannelPermissions || (async () => ({
      viewChannel: true,
      sendMessages: true,
      embedLinks: true,
      readMessageHistory: true
    })),
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload) => { replies.push(payload); return {}; },
    logger: () => undefined,
    MessageFlags: { Ephemeral: 64 }
  } satisfies HandlerDeps;
  return {
    handler: installYouTube.createYouTubeInteractionHandler(deps),
    replies,
    writes,
    seeded,
    removed,
    invalidated,
    getCleared: () => cleared
  };
}
