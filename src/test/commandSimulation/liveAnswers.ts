import type { SimulatedRun } from "./commandSimulation.js";

export interface LiveQuestion {
  command: string;
  options?: Readonly<Record<string, string | number>>;
  shows: readonly RegExp[];
  leastNumber?: { near: RegExp; atLeast: number };
  sourceMayBlock?: true;
}

const DAMAGED_TEXT = /\bundefined\b|\bNaN\b|\[object |Invalid Date/;

export const LIVE_QUESTIONS: readonly LiveQuestion[] = [
  { command: "price-check", options: { joc: "witcher 3" }, shows: [/Price check: The Witcher 3: Wild Hunt/, /Steam \[/] },
  { command: "price-check", options: { joc: "minecraft" }, shows: [/nu am gasit jocul/] },
  { command: "latest pret", options: { joc: "gothic" }, shows: [/Pret curent pe Steam: Gothic(?! Clicker)/, /\d|GRATUIT/] },
  { command: "review-trend game", options: { game: "marvel" }, shows: [/Marvel Rivals/], leastNumber: { near: /pozitiv din ([\d.,]+) review/, atLeast: 100_000 } },
  { command: "system requirements game", options: { game: "cs2" }, shows: [/Counter-Strike 2/, /\d+ GB/] },
  { command: "player-count game", options: { game: "cs2" }, shows: [/Counter-Strike 2/], leastNumber: { near: /acum: \*\*([\d.,]+)/, atLeast: 10_000 } },
  { command: "game co-op", options: { joc: "it takes two" }, shows: [/It Takes Two/, /co-op/] },
  { command: "game platforms", options: { joc: "stardew valley" }, shows: [/Stardew Valley/, /Windows/] },
  { command: "game size", options: { joc: "skyrim" }, shows: [/Elder Scrolls V: Skyrim/, /Aproximativ \*\*[\d.,]+ [GM]B/] },
  { command: "dlc", options: { joc: "dbd" }, shows: [/Dead by Daylight/], leastNumber: { near: /Am gasit \*\*(\d+)\*\* DLC/, atLeast: 20 } },
  { command: "best deals under", options: { buget: 200, currency: "EUR" }, shows: [/1\. \S/, /€\d/] },
  { command: "latest update", options: { joc: "cs2" }, shows: [/OK: Update \*\*Counter-Strike 2/] },
  { command: "future-release add", options: { game: "terraria" }, shows: [/`Terraria`, care este deja lansat/] },
  { command: "status game", options: { joc: "fortnite" }, shows: [/Stare:\*\* (?!Necunoscut)/], sourceMayBlock: true },
  { command: "youtube subscribe", options: { canal: "@LofiGirl" }, shows: [/Lofi Girl/], sourceMayBlock: true }
];

export type LiveRun = Pick<SimulatedRun, "texts" | "refusal" | "failure" | "problems">;

export function wrongAnswer(question: LiveQuestion, run: LiveRun): string | null {
  if (run.problems.length > 0) return run.problems.join("; ");
  if (run.failure !== null) return `comanda a esuat: ${run.failure}`;
  const answer = [...run.texts, run.refusal ?? ""].join("\n");
  const missing = question.shows.find(pattern => !pattern.test(answer));
  const shown = answer.replace(/\s+/g, " ").trim().slice(0, 300);
  if (missing) return `lipseste ${String(missing)} din raspuns: ${shown}`;
  if (DAMAGED_TEXT.test(answer)) return `raspunsul arata o valoare stricata: ${shown}`;
  if (!question.leastNumber) return null;
  const { near, atLeast } = question.leastNumber;
  const found = Number((near.exec(answer)?.[1] ?? "").replace(/[.,]/g, "") || NaN);
  return found >= atLeast ? null : `ma asteptam la cel putin ${atLeast}, am primit ${Number.isNaN(found) ? "niciun numar" : found}: ${shown}`;
}

export function questionLabel({ command, options }: LiveQuestion): string {
  return `/${command} ${Object.entries(options ?? {}).map(([name, value]) => `${name}:${value}`).join(" ")}`.trim();
}
