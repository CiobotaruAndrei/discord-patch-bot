import type { CommandAccessRule, CommandCatalogHelpEntry } from "./commandCatalogTypes.js";

export const GAME_INFO_COMMAND_ACCESS: readonly CommandAccessRule[] = [
  { command: "dlc", access: "public", discordAdminPermissions: false },
  { command: "price-check", access: "public", discordAdminPermissions: false },
  { command: "deal-score", access: "public", discordAdminPermissions: false },
  { command: "best", access: "public", discordAdminPermissions: false },
  { command: "ending", access: "public", discordAdminPermissions: false },
  { command: "review-trend", access: "public", discordAdminPermissions: false },
  { command: "crossplay", access: "public", discordAdminPermissions: false },
  { command: "platforms", access: "public", discordAdminPermissions: false },
  { command: "co-op", access: "public", discordAdminPermissions: false },
  { command: "system", access: "public", discordAdminPermissions: false },
  { command: "game-size", access: "public", discordAdminPermissions: false },
  { command: "player-count", access: "public", discordAdminPermissions: false },
  { command: "game", access: "public", discordAdminPermissions: false },
  { command: "top", access: "public", discordAdminPermissions: false }
];

export const GAME_INFO_CATALOG_HELP: readonly CommandCatalogHelpEntry[] = [
  { command: "/price-check", topic: "games", description: "Cauta pretul jocului pe Steam si il compara cu ofertele comparabile din sursele externe de reduceri folosite de bot. Cand exista oferte pentru acelasi joc (acelasi appId sau titlu identic), editiile si DLC-urile nu mai apar. Pretul Steam este afisat in embed verde.", example: "/price-check joc:elden-ring" },
  { command: "/deal-score", topic: "games", description: "Calculeaza un scor 1-10 pentru oferta activa a unui joc pe baza reducerii, pretului curent, semnalelor de calitate/popularitate si magazinului. Alege titlul cel mai apropiat de cautare (exact inaintea editiilor si DLC-urilor), apoi cea mai buna oferta dintre magazinele acelui titlu.", example: "/deal-score game:elden-ring" },
  { command: "/best deals under", topic: "games", description: "Cauta cele mai bune reduceri sub bugetul ales in toate sursele de deals active, nu doar in watchlist-ul serverului.", example: "/best deals under buget:50 currency:EUR numar:5" },
  { command: "/ending deals", topic: "games", description: "Afiseaza ofertele inca active care au termen de expirare detectat si le sorteaza dupa cat de aproape este expirarea; ofertele deja expirate nu apar.", example: "/ending deals currency:EUR numar:5" },
  { command: "/review-trend game", topic: "games", description: "Afiseaza semnalul curent al review-urilor Steam pentru joc: procent pozitiv, numar de review-uri si interpretare operationala.", example: "/review-trend game game:elden-ring" },
  { command: "/crossplay game", topic: "games", description: "Verifica metadatele Steam pentru semnale de crossplay si cross-save. Daca sursa nu confirma, raspunsul spune explicit ca nu este detectat.", example: "/crossplay game game:elden-ring" },
  { command: "/platforms game", topic: "games", description: "Afiseaza platformele Steam detectate si magazinele externe gasite in sursele de reduceri pentru jocul cautat.", example: "/platforms game game:elden-ring" },
  { command: "/co-op game", topic: "games", description: "Afiseaza modurile detectate in Steam pentru joc: single-player, co-op (online, LAN, local/split-screen sau neprecizat), PvP, MMO ori multiplayer.", example: "/co-op game game:elden-ring" },
  { command: "/system requirements game", topic: "games", description: "Afiseaza cerintele minime si recomandate returnate de Steam pentru joc.", example: "/system requirements game game:elden-ring" },
  { command: "/game-size game", topic: "games", description: "Extrage dimensiunea aproximativa de instalare din cerintele de sistem Steam, cand informatia este disponibila.", example: "/game-size game game:elden-ring" },
  { command: "/player-count game", topic: "games", description: "Afiseaza numarul curent de jucatori activi pe Steam cautand jocul global pe Steam. (Cerinta de Steam appId configurat se aplica la trend, milestone, peak-time, gainers si /top active games.)", example: "/player-count game game:Counter-Strike 2" },
  { command: "/player-count trend", topic: "games", description: "Afiseaza evolutia player-count, minimul, maximul, media, valoarea recenta si un grafic compact pentru 24h, 7d sau 30d.", example: "/player-count trend joc:cs2 period:7d" },
  { command: "/player-count milestone", topic: "games", description: "Afiseaza recordul istoric, data recordului, valoarea curenta si diferenta fata de record.", example: "/player-count milestone joc:cs2" },
  { command: "/player-count gainers", topic: "games", description: "Ordoneaza jocurile dupa cea mai mare crestere numerica de player-count in perioada selectata.", example: "/player-count gainers period:24h" },
  { command: "/player-count peak-time", topic: "games", description: "Calculeaza zilele si intervalele orare cu cea mai mare medie de jucatori in UTC (implicit; nu exista inca o comanda de schimbare a fusului orar).", example: "/player-count peak-time joc:cs2 period:7d" },
  { command: "/game overview", topic: "games", description: "Combina ultimul update, oferta, deal score, player-count, server status, DLC-uri recente si prezenta in watchlist, fara ca esecul unei surse sa ascunda restul.", example: "/game overview joc:cs2" },
  { command: "/top active games", topic: "games", description: "Afiseaza topul global al jocurilor cunoscute de bot care au Steam appId, sortat dupa player-count Steam. Nu este limitat de watchlist-ul sau filtrul de jocuri al serverului.", example: "/top active games numar:5" },
  { command: "/dlc", topic: "games", description: "Cauta DLC-uri pentru un joc.", example: "/dlc joc:Counter-Strike 2" }
];
