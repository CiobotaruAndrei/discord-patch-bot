import { dateNow, timeNow } from "../../shared/clock.js";
import { recordsIn, textOf } from "../../shared/unknownValues.js";
import type { SourceRegistryApi } from "../../sources/sourceRegistryFactory.js";
import type { SteamAppDetailsSummary } from "../../sources/sourceApis.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { FetchResult, ValidatedDealInfo } from "../../sources/sourceTypes.js";
import type { CommandSimulation } from "./commandSimulation.js";
import type { DiscordActivity } from "./simulatedDiscordApi.js";
import { visibleTexts } from "./discordPayloadLimits.js";
import { romanianText } from "./romanianWords.js";
import { SIMULATED_IDS } from "./simulatedGuild.js";
import { seededRandom } from "./randomCommandsRun.js";
import { pageSourcesOver } from "./simulatedSources.js";
import { createSimulatedOutages, type OutageKind } from "./simulatedOutages.js";
import { itemAt } from "../itemAt.js";
import { describeValue } from "../../shared/plainValues.js";

const BETWEEN_CYCLES_MS = 31 * 60_000;
const NEW_UPDATE_SHARE = 0.3;
const NEW_DEAL_SHARE = 0.6;
const SOURCE_FAILURE_SHARE = 0.1;
const OUTAGE_SHARE = 0.35;
const WATCHED_DEAL_SHARE = 0.4;
const NEW_VIDEO_SHARE = 0.4;
const NEW_DLC_SHARE = 0.3;
const NEW_PREORDER_SHARE = 0.15;
const SHUTDOWN_SHARE = 0.15;
const LAST_ABORT_CHECK = 25;
const DIGEST_SWITCH_SHARE = 0.08;
const FUTURE_GAMES = 5;
const FUTURE_APP_ID = 700_000;
const YOUTUBE_CHANNEL_ID = "UCxxxxxxxxxxxxxxxxxxxxxx";
const FINAL_CYCLES = 12;
const FINAL_DAYS = 4;
const DAY_MS = 86_400_000;
const OUTAGES: readonly OutageKind[] = ["baza de date", "erori Discord", "limitari Discord", "oprire brusca"];
const STORES = ["Steam", "Epic Games", "GOG"];
export const NEWS_MARK = /noutatea-[a-z]+-\d+/g;

interface Publication {
  mark: string;
  seenInCalmCycle: boolean;
  isStartingPoint: boolean;
}

export interface ChangingSources {
  adapt: (sources: SourceRegistryApi) => SourceRegistryApi;
  publishUpdate: (game: string) => Publication;
  publishDeal: () => Publication;
  publishVideo: () => Publication;
  publishDlc: () => Publication;
  publishPreorder: () => Publication | null;
  failNext: () => void;
  calmCycleFinished: () => void;
  published: readonly Publication[];
}

const futureGameName = (index: number): string => `viitorul ${describeValue(["alfa", "beta", "gama", "delta", "omega"][index])}`;

export function createChangingSources(random: () => number): ChangingSources {
  const latest = new Map<string, Publication>();
  const deals: ValidatedDealInfo[] = [];
  const published: Publication[] = [];
  const current = new Set<Publication>();
  const videos: { id: string; mark: string; publishedAt: string }[] = [];
  const dlcs: string[] = [];
  const preorders: string[] = [];
  let sequence = 0;
  let failing = false;

  function publish(): Publication {
    sequence += 1;
    const word = Array.from({ length: 14 }, () => String.fromCharCode(97 + Math.floor(random() * 26))).join("");
    const publication = { mark: `noutatea-${word}-${sequence}`, seenInCalmCycle: false, isStartingPoint: false };
    published.push(publication);
    current.add(publication);
    return publication;
  }

  function resultOf(game: GameConfig): FetchResult {
    const publication = latest.get(game.key);
    if (failing && random() < 0.5) return { game, latest: null, error: "sursa simulata nu raspunde", outcome: "transient-error" };
    return {
      game, error: null, outcome: "ok",
      latest: {
        id: publication?.mark ?? `vechi-${game.key}`, title: publication?.mark ?? `Patch vechi ${game.name}`, link: `https://example.com/${game.key}`,
        excerpt: "Schimbari", fullText: "Text de proba.", image: null, thumbnail: null, timestamp: dateNow().toISOString()
      }
    };
  }

  function dealsIn(currency: string): ValidatedDealInfo[] {
    if (failing) throw new Error("sursa simulata nu raspunde");
    return deals.map(deal => ({ ...deal, currency }));
  }

  function videoFeed(): string {
    const entries = videos.map(video => `<entry><id>yt:video:${video.id}</id><title>${video.mark}</title><link rel="alternate" href="https://www.youtube.com/watch?v=${video.id}"/><published>${video.publishedAt}</published></entry>`);
    return `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Canal de proba</title>${entries.slice(-15).join("")}</feed>`;
  }

  function pageAt(url: string): string {
    if (failing && random() < 0.5) throw new Error("sursa simulata nu raspunde");
    const { hostname, pathname } = new URL(url);
    const onYouTube = hostname === "www.youtube.com";
    if (onYouTube && pathname === "/feeds/videos.xml") return videoFeed();
    if (onYouTube && pathname === "/watch") return "<script>var ytInitialPlayerResponse = {\"videoDetails\":{\"lengthSeconds\":\"600\"}};</script>";
    if (onYouTube) return "<title>Canal de proba - YouTube</title>";
    const rows = pathname.startsWith("/app/381210") ? dlcs.map((mark, index) => `<a class="game_area_dlc_row" data-ds-appid="${800_000 + index}"><div class="game_area_dlc_name">${mark}</div><div class="game_area_dlc_price">9,99€</div></a>`) : [];
    return `<html><body><div class="apphub_AppName">Joc</div>${rows.join("")}</body></html>`;
  }

  function futureGame(appId: string): SteamAppDetailsSummary | null {
    if (failing) throw new Error("sursa simulata nu raspunde");
    const index = Number(appId) - FUTURE_APP_ID;
    if (!(index >= 0 && index < FUTURE_GAMES)) return null;
    const mark = preorders[index];
    return {
      name: mark ?? futureGameName(index), release_date: { coming_soon: true, date: "2031" },
      ...(mark ? { price_overview: { currency: "EUR", initial: 5999, final: 5999, discount_percent: 0, final_formatted: "59,99€" } } : {})
    };
  }

  return {
    published,
    adapt: sources => ({
      ...sources,
      executeFetchWithCircuitBreaker: async game => resultOf(game),
      getLatestForAllGames: async games => games.map(resultOf),
      fetchDeals: async options => dealsIn(options?.currency ?? "EUR"),
      ...pageSourcesOver(async (_method, url) => ({ data: pageAt(url) }), sources),
      findSteamGame: async (_games, name) => {
        const index = Array.from({ length: FUTURE_GAMES }, (_unused, position) => futureGameName(position)).indexOf(name);
        return index < 0 ? null : { id: String(FUTURE_APP_ID + index), name };
      },
      fetchSteamPriceDetails: async appId => futureGame(String(appId))
    }),
    publishVideo() {
      const publication = publish();
      videos.push({ id: String(sequence).padStart(11, "v"), mark: publication.mark, publishedAt: dateNow().toISOString() });
      return publication;
    },
    publishDlc() {
      const publication = publish();
      dlcs.push(publication.mark);
      return publication;
    },
    publishPreorder() {
      if (preorders.length === FUTURE_GAMES) return null;
      const publication = publish();
      preorders.push(publication.mark);
      return publication;
    },
    publishUpdate(game) {
      const previous = latest.get(game);
      if (previous) current.delete(previous);
      const publication = publish();
      latest.set(game, publication);
      return publication;
    },
    publishDeal() {
      const publication = publish();
      const appId = String(500_000 + sequence);
      deals.push({
        id: `deal-${sequence}`, title: publication.mark, link: `https://store.steampowered.com/app/${appId}`, store: itemAt(STORES, sequence % STORES.length),
        appId, steamAppID: appId, normalPrice: "40.00", salePrice: "10.00", savings: "75", currency: "EUR", totalReviews: 12_000, qualityScore: 88,
        popularityScore: 90, endsAt: new Date(timeNow() + 30 * DAY_MS), endDateStr: "", enriched: true, thumbnail: null, image: null
      });
      return publication;
    },
    failNext() { failing = true; },
    calmCycleFinished() {
      if (!failing) for (const publication of current) publication.seenInCalmCycle = true;
      failing = false;
    }
  };
}

const personalMark = (mark: string): string => `alerta personala ${mark}`;
const serverAlertMark = (mark: string): string => `alerta serverului ${mark}`;

function deliveredMarks(activity: DiscordActivity): string[] {
  return activity.messages.flatMap(({ message }) => recordsIn(message.embeds)
    .flatMap(embed => {
      const text = `${textOf(embed.title)} ${textOf(embed.description)} ${JSON.stringify(embed.fields ?? "")}`;
      const nameOf = text.includes("/personal-price-alert") ? personalMark : text.includes("/remove price-alert") ? serverAlertMark : (mark: string): string => mark;
      return [...new Set(text.match(NEWS_MARK) ?? [])].map(nameOf);
    }));
}

export interface DeliveryQueue {
  watchPrice: (gameName: string) => Promise<unknown>;
  abandonedMarks: () => Promise<readonly string[]>;
}

export async function runRandomNotifications(
  simulation: CommandSimulation,
  sources: ChangingSources,
  { seed, cycles, queue, daily, english }: { seed: number; cycles: number; queue: DeliveryQueue; daily: boolean; english: boolean }
): Promise<string[]> {
  const random = seededRandom(seed);
  const problems: string[] = [];
  const delivered = new Map<string, number>();
  const watched: string[] = [];
  let digestOn = daily;
  const outages = createSimulatedOutages(random, simulation.failRequests);

  async function run(path: string, values: Record<string, string | number> = {}): Promise<void> {
    const command = simulation.commands.find(candidate => candidate.path === path);
    if (!command) throw new Error(`Comanda ${path} nu exista.`);
    const result = await simulation.run(command, (option, resolved) => {
      if (option.name === "channel") resolved.channels[SIMULATED_IDS.channel] = { ...simulation.guild.channels[0], permissions: "8" };
      return values[option.name];
    });
    problems.push(...result.problems.map(problem => `/${path}: ${problem}`), ...(result.refusal ?? result.failure ? [`/${path}: ${describeValue(result.refusal ?? result.failure)}`] : []));
  }

  function shutdownDuringCycle(): () => boolean {
    let checksLeft = Math.floor(random() * LAST_ABORT_CHECK);
    return () => checksLeft-- <= 0;
  }

  async function cycle(outage: OutageKind | null, shouldAbort?: () => boolean): Promise<void> {
    simulation.passTime(BETWEEN_CYCLES_MS);
    const work = async (): Promise<void> => {
      const { activity, problems: found } = await simulation.runPeriodicChecks(shouldAbort);
      if (!outage) problems.push(...found.filter(problem => !problem.includes("sursa simulata nu raspunde")));
      const untranslated = english ? romanianText(activity.messages.flatMap(({ message }) => visibleTexts(message))) : undefined;
      if (untranslated) problems.push(`text in romana pe un server in engleza: ${untranslated}`);
      for (const mark of deliveredMarks(activity)) delivered.set(mark, (delivered.get(mark) ?? 0) + 1);
    };
    if (outage) await outages.during(outage, work);
    else {
      await work();
      if (!shouldAbort) sources.calmCycleFinished();
    }
  }

  for (let index = 0; index < STORES.length; index += 1) sources.publishDeal().isStartingPoint = true;
  const games = ["dbd", "cs2", "phasmophobia", "wot"];
  if (english) await run("set language", { value: "en" });
  await run("start updates");
  await run("start reduceri");
  if (daily) await run("start daily-digest", { ora: 0 });
  sources.publishDlc().isStartingPoint = true;
  await run("start dlc");
  await run("youtube subscribe", { canal: YOUTUBE_CHANNEL_ID });
  await run("youtube notify channel", { channel: SIMULATED_IDS.channel });
  await run("youtube notify on");
  for (let index = 0; index < FUTURE_GAMES; index += 1) await run("future-release add", { game: futureGameName(index), "release-date": "2031", "preorder-price": "indisponibil" });
  await run("future-release start");
  await cycle(null);
  await cycle(null);
  for (let index = 0; index < cycles; index += 1) {
    for (const game of games) if (random() < NEW_UPDATE_SHARE) sources.publishUpdate(game);
    if (random() < NEW_DEAL_SHARE) {
      const { mark } = sources.publishDeal();
      if (random() < WATCHED_DEAL_SHARE) {
        watched.push(mark);
        await queue.watchPrice(mark);
      }
    }
    if (random() < NEW_VIDEO_SHARE) sources.publishVideo();
    if (random() < NEW_DLC_SHARE) sources.publishDlc();
    if (random() < NEW_PREORDER_SHARE) sources.publishPreorder();
    if (random() < SOURCE_FAILURE_SHARE) sources.failNext();
    if (daily && random() < DIGEST_SWITCH_SHARE) {
      digestOn = !digestOn;
      if (digestOn) await run("start daily-digest", { ora: 0 });
      else await run("stop daily-digest");
    }
    await cycle(random() < OUTAGE_SHARE ? itemAt(OUTAGES, Math.floor(random() * OUTAGES.length)) : null, random() < SHUTDOWN_SHARE ? shutdownDuringCycle() : undefined);
  }
  for (let index = 0; index < FINAL_CYCLES; index += 1) await cycle(null);
  for (let day = 0; day < FINAL_DAYS; day += 1) {
    simulation.passTime(DAY_MS - BETWEEN_CYCLES_MS);
    await cycle(null);
  }

  for (const alert of watched.flatMap(mark => [personalMark(mark), serverAlertMark(mark)])) {
    const times = delivered.get(alert) ?? 0;
    if (times !== 1) problems.push(`${alert} a fost trimisa de ${times} ori`);
  }
  const abandoned = new Set(await queue.abandonedMarks());
  for (const { mark, seenInCalmCycle, isStartingPoint } of sources.published) {
    const times = delivered.get(mark) ?? 0;
    if (isStartingPoint && times > 0) problems.push(`${mark} exista dinainte de pornire, dar a fost trimisa`);
    if (times > 1) problems.push(`${mark} a fost trimisa de ${times} ori`);
    if (times === 0 && seenInCalmCycle && !isStartingPoint && !abandoned.has(mark)) problems.push(`${mark} nu a fost trimisa niciodata`);
  }
  return problems;
}
