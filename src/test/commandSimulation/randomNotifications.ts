import { recordsIn, textOf } from "../../shared/unknownValues.js";
import type { SourceRegistryApi } from "../../sources/sourceRegistryFactory.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { FetchResult, ValidatedDealInfo } from "../../sources/sourceTypes.js";
import type { CommandSimulation } from "./commandSimulation.js";
import type { DiscordActivity } from "./simulatedDiscordApi.js";
import { seededRandom } from "./randomCommandsRun.js";
import { createSimulatedOutages, type OutageKind } from "./simulatedOutages.js";

const BETWEEN_CYCLES_MS = 31 * 60_000;
const NEW_UPDATE_SHARE = 0.3;
const NEW_DEAL_SHARE = 0.6;
const SOURCE_FAILURE_SHARE = 0.1;
const OUTAGE_SHARE = 0.35;
const WATCHED_DEAL_SHARE = 0.4;
const FINAL_CYCLES = 12;
const CYCLES_PER_DAY = 25;
const OUTAGES: readonly OutageKind[] = ["baza de date", "erori Discord", "limitari Discord"];
const STORES = ["Steam", "Epic Games", "GOG"];
export const NEWS_MARK = /noutatea-[a-z]+-\d+/g;

interface Publication {
  mark: string;
  seenInCalmCycle: boolean;
  isStartingPoint: boolean;
}

export interface ChangingSources {
  adapt(sources: SourceRegistryApi): SourceRegistryApi;
  publishUpdate(game: string): Publication;
  publishDeal(): Publication;
  failNext(): void;
  calmCycleFinished(): void;
  published: readonly Publication[];
}

export function createChangingSources(random: () => number): ChangingSources {
  const latest = new Map<string, Publication>();
  const deals: ValidatedDealInfo[] = [];
  const published: Publication[] = [];
  const current = new Set<Publication>();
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
        excerpt: "Schimbari", fullText: "Text de proba.", image: null, thumbnail: null, timestamp: new Date(Date.now()).toISOString()
      }
    };
  }

  function dealsIn(currency: string): ValidatedDealInfo[] {
    if (failing) throw new Error("sursa simulata nu raspunde");
    return deals.map(deal => ({ ...deal, currency }));
  }

  return {
    published,
    adapt: sources => ({
      ...sources,
      executeFetchWithCircuitBreaker: async game => resultOf(game),
      getLatestForAllGames: async games => games.map(resultOf),
      fetchDeals: async options => dealsIn(options?.currency ?? "EUR")
    }),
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
        id: `deal-${sequence}`, title: publication.mark, link: `https://store.steampowered.com/app/${appId}`, store: STORES[sequence % STORES.length],
        appId, steamAppID: appId, normalPrice: "40.00", salePrice: "10.00", savings: "75", currency: "EUR", totalReviews: 12_000, qualityScore: 88,
        popularityScore: 90, endsAt: new Date(Date.now() + 30 * 86_400_000), endDateStr: "", enriched: true, thumbnail: null, image: null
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

function deliveredMarks(activity: DiscordActivity): string[] {
  return activity.messages.flatMap(({ message }) => recordsIn(message.embeds)
    .flatMap(embed => {
      const text = `${textOf(embed.title)} ${textOf(embed.description)} ${JSON.stringify(embed.fields ?? "")}`;
      const isPersonal = text.includes("/personal-price-alert");
      return [...new Set(text.match(NEWS_MARK) ?? [])].map(mark => isPersonal ? personalMark(mark) : mark);
    }));
}

export interface DeliveryQueue {
  makeDue(): Promise<unknown>;
  startNextDay(): Promise<unknown>;
  watchPrice(gameName: string): Promise<unknown>;
  abandonedMarks(): Promise<readonly string[]>;
}

export async function runRandomNotifications(
  simulation: CommandSimulation,
  sources: ChangingSources,
  { seed, cycles, queue, daily }: { seed: number; cycles: number; queue: DeliveryQueue; daily: boolean }
): Promise<string[]> {
  const random = seededRandom(seed);
  const problems: string[] = [];
  const delivered = new Map<string, number>();
  const watched: string[] = [];
  const outages = createSimulatedOutages(random, simulation.failRequests);

  async function run(path: string, values: Record<string, string | number> = {}): Promise<void> {
    const command = simulation.commands.find(candidate => candidate.path === path);
    if (!command) throw new Error(`Comanda ${path} nu exista.`);
    const result = await simulation.run(command, option => values[option.name]);
    problems.push(...result.problems.map(problem => `/${path}: ${problem}`), ...(result.refusal ?? result.failure ? [`/${path}: ${result.refusal ?? result.failure}`] : []));
  }

  async function cycle(outage: OutageKind | null): Promise<void> {
    simulation.passTime(BETWEEN_CYCLES_MS);
    await queue.makeDue();
    const work = async (): Promise<void> => {
      const { activity, problems: found } = await simulation.runPeriodicChecks();
      if (!outage) problems.push(...found.filter(problem => !problem.includes("sursa simulata nu raspunde")));
      for (const mark of deliveredMarks(activity)) delivered.set(mark, (delivered.get(mark) ?? 0) + 1);
    };
    if (outage) await outages.during(outage, work);
    else {
      await work();
      sources.calmCycleFinished();
    }
  }

  for (let index = 0; index < STORES.length; index += 1) sources.publishDeal().isStartingPoint = true;
  const games = ["dbd", "cs2", "phasmophobia", "wot"];
  await run("start updates");
  await run("start reduceri");
  if (daily) await run("start daily-digest", { ora: 0 });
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
    if (random() < SOURCE_FAILURE_SHARE) sources.failNext();
    if (index % CYCLES_PER_DAY === 0) await queue.startNextDay();
    await cycle(random() < OUTAGE_SHARE ? OUTAGES[Math.floor(random() * OUTAGES.length)] : null);
  }
  for (let index = 0; index < FINAL_CYCLES; index += 1) {
    await queue.startNextDay();
    await cycle(null);
  }

  for (const mark of watched) {
    const times = delivered.get(personalMark(mark)) ?? 0;
    if (times !== 1) problems.push(`${personalMark(mark)} a fost trimisa de ${times} ori`);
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
