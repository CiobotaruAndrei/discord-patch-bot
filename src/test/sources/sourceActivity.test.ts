import test from "node:test";
import assert from "node:assert/strict";
import { UserFacingError } from "../../shared/errors.js";
import { createSourceObserver, failingSources, sourceActivityState, type SourceAnswer } from "../../sources/sourceActivity.js";
import { observedSources } from "../../sources/observedSources.js";
import { createSteamDeals } from "../../sources/deals/steamDeals.js";
import { createExchangeRates } from "../../sources/exchangeRates.js";
import { itemAt } from "../itemAt.js";

const at = (minutes: number) => new Date(Date.UTC(2026, 11, 30, 12, minutes));

function observer(save?: (answer: SourceAnswer) => Promise<void>) {
  const saved: SourceAnswer[] = [];
  const logged: string[] = [];
  const observe = createSourceObserver({
    save: save ?? (async answer => { saved.push(answer); }),
    logger: (_level, _context, message) => { logged.push(message); }
  });
  return { observe, logged, notes: () => saved.map(({ source, failure }) => `${source}: ${failure ?? "raspuns"}`) };
}

const rejecting = (error: unknown) => async (): Promise<never> => { throw error; };

test("o sursa este in eroare abia cand tace de peste 30 de minute, nu dupa o singura cerere esuata", () => {
  const state = (lastAnsweredAt: Date | null, lastFailedAt: Date | null) => sourceActivityState({ lastAnsweredAt, lastFailedAt, lastFailure: "503" });
  assert.equal(sourceActivityState(undefined), "never-asked");
  assert.equal(state(at(0), null), "answering");
  assert.equal(state(at(5), at(1)), "answering");
  assert.equal(state(at(0), at(30)), "last-request-failed");
  assert.equal(state(at(0), at(31)), "failing");
  assert.equal(state(null, at(1)), "failing");
  assert.deepEqual(failingSources({ youtube: { lastAnsweredAt: null, lastFailedAt: at(1), lastFailure: "503" }, "steam-dlc": { lastAnsweredAt: at(1), lastFailedAt: null, lastFailure: "" } }), ["youtube"]);
});

test("raspunsurile repetate se noteaza cel mult o data pe minut, dar fiecare trecere intre raspuns si esec se noteaza", async () => {
  const { observe, notes } = observer();
  await observe("youtube", async () => 1);
  await observe("youtube", async () => 2);
  await assert.rejects(observe("youtube", rejecting(new Error("503"))), /503/);
  await assert.rejects(observe("youtube", rejecting(new Error("504"))), /504/);
  await observe("youtube", async () => 3);
  await observe("steam-dlc", async () => 4);
  assert.deepEqual(notes(), ["youtube: raspuns", "youtube: 503", "youtube: raspuns", "steam-dlc: raspuns"]);
});

test("un canal inexistent, un refuz pentru user sau o cerere anulata nu spun nimic despre sursa", async () => {
  const { observe, notes } = observer();
  for (const error of [new UserFacingError("canal invalid"), { response: { status: 404 } }, { code: "ERR_CANCELED" }, { name: "AbortError" }]) {
    await assert.rejects(observe("youtube", rejecting(error)));
  }
  assert.deepEqual(notes(), []);
});

test("daca ultimul raspuns nu poate fi notat, cererea reuseste oricum si notarea se reincearca", async () => {
  let attempts = 0;
  const { observe, logged } = observer(async () => { attempts++; throw new Error("baza de date nu raspunde"); });
  assert.equal(await observe("youtube", async () => "videoclipuri"), "videoclipuri");
  await new Promise(resolve => { setImmediate(resolve); });
  await observe("youtube", async () => "videoclipuri");
  assert.equal(attempts, 2);
  assert.match(itemAt(logged, 0), /ultimul raspuns al sursei youtube/);
});

test("YouTube, DLC-urile si jucatorii sunt urmariti, inclusiv cand raspund cu o pagina fara date", async () => {
  const { observe, notes } = observer();
  const sources = observedSources(observe, {
    fetchSteamCurrentPlayers: async () => ({ appId: "1", playerCount: 0, success: false }),
    fetchGameDlcs: async (_appId, country) => country === "RO" ? { status: "ok", dlcs: [] } : { status: "parse-error" },
    resolveYouTubeChannel: async () => ({ channelId: "c", channelName: "n", channelUrl: "u" }),
    fetchYouTubeFeed: rejecting(new Error("503")),
    fetchYouTubeVideoMetadata: async () => ({ durationSeconds: 1, isShort: false, isLive: false, isPremiere: false })
  });
  await sources.fetchSteamCurrentPlayers("1");
  await sources.fetchGameDlcs("1", "RO");
  await sources.fetchGameDlcs("1", "US");
  await sources.resolveYouTubeChannel("@canal");
  await assert.rejects(sources.fetchYouTubeFeed({ channelId: "c", channelName: "n" }));
  await sources.fetchYouTubeVideoMetadata({ videoId: "v", channelId: "c", channelName: "n", title: "t", link: "l", publishedAt: "", thumbnail: "" });
  assert.deepEqual(notes(), [
    "steam-players: raspunsul nu contine numarul de jucatori",
    "steam-dlc: raspuns",
    "steam-dlc: pagina de magazin nu a putut fi citita",
    "youtube: raspuns",
    "youtube: 503",
    "youtube: raspuns"
  ]);
});

test("recenziile Steam si cursul valutar sunt urmarite, desi esecul lor nu opreste comanda", async () => {
  const { observe, notes } = observer();
  let data: unknown = { response: { query_summary: { total_reviews: 10, total_positive: 5 } } };
  const { fetchSteamReviewData } = createSteamDeals({
    httpReq: async () => ({ data }), logger: () => undefined, observeSource: observe,
    STEAM_SPECIALS_LIMIT: 1, STEAM_REVIEW_BATCH_SIZE: 1, STEAM_REVIEW_BATCH_DELAY_MS: 0
  });
  assert.equal((await fetchSteamReviewData(1)).success, true);
  data = { response: {} };
  assert.equal((await fetchSteamReviewData(1)).success, false);

  const rates = createExchangeRates({ httpReq: async () => ({ data: "pagina de eroare" }), logger: () => undefined, observeSource: observe });
  assert.equal(await rates.loadRates(), null);
  assert.deepEqual(notes(), ["steam-reviews: raspuns", "steam-reviews: raspunsul nu contine recenzii", "exchange-rates: raspunsul nu contine cursuri valide"]);
});
