import type { CommandAccessRule, CommandCatalogHelpEntry } from "./commandCatalogTypes.js";

export const CORE_COMMAND_ACCESS = [
  { command: "ping", access: "public", discordAdminPermissions: false },
  { command: "games", access: "public", discordAdminPermissions: false },
  { command: "help", access: "public", discordAdminPermissions: false },
  { command: "status", access: "public", discordAdminPermissions: false },
  { command: "report", access: "public", discordAdminPermissions: false, adminRuntimePaths: ["list bugs", "list users", "remove bug", "remove user"] },
  { command: "suggest-command", access: "public", discordAdminPermissions: false },
  { command: "list", access: "admin", discordAdminPermissions: true },
  { command: "add", access: "admin", discordAdminPermissions: false, publicSubcommands: ["suggestion", "watchlist-game"] },
  { command: "remove", access: "admin", discordAdminPermissions: true },
  { command: "snooze", access: "admin", discordAdminPermissions: true },
  { command: "unsnooze", access: "admin", discordAdminPermissions: true },
  { command: "config", access: "admin", discordAdminPermissions: true },
  { command: "health", access: "admin", discordAdminPermissions: true }
] as const satisfies readonly CommandAccessRule[];

export const CORE_CATALOG_HELP = [
  { command: "/ping", topic: "general", description: "Verifica rapid daca botul raspunde la Discord.", example: "/ping" },
  { command: "/games", topic: "general", description: "Listeaza jocurile cunoscute de bot si cheile/poreclele pe care le poti folosi in comenzile cu joc.", example: "/games" },
  { command: "/help", topic: "general", description: "Afiseaza meniul general de ajutor. Daca alegi o comanda in optiunea command, primesti explicatia detaliata pentru comanda aceea.", example: "/help command:/set add games" },
  { command: "/config", topic: "preferences", description: "Afiseaza intr-un singur loc setarile curente ale serverului: mode, filtre de reduceri, valuta, store-uri, jocuri active, roluri si canale.", example: "/config" },
  { command: "/add backup", topic: "administration", description: "Salveaza configuratia curenta a botului pentru server intr-un backup numit. Backup-ul include canale, roluri, filtre, watchlist, snooze-uri, alerte de pret si configurarea YouTube.", example: "/add backup name:inainte-youtube" },
  { command: "/add price-alert", topic: "notifications", description: "Adauga sau actualizeaza o alerta care se declanseaza cand jocul ajunge la sau sub pragul ales, in valuta aleasa.", example: "/add price-alert joc:elden-ring price:30 currency:EUR", notes: ["Alerta foloseste canalul configurat prin /start reduceri si se rearmeaza dupa ce pretul urca din nou peste prag."] },
  { command: "/remove price-alert", topic: "notifications", description: "Sterge toate alertele de pret configurate pentru jocul ales.", example: "/remove price-alert joc:elden-ring" },
  { command: "/add suggestion", topic: "feedback", ephemeral: true, description: "Permite unui user sa propuna o comanda noua, cu numele si descrierea functionalitatii dorite.", example: "/add suggestion name:calendar description:Sa arate urmatoarele update-uri programate" },
  { command: "/suggest-command", topic: "feedback", ephemeral: true, description: "Permite unui user sa propuna direct o comanda noua, cu numele si descrierea functionalitatii dorite.", example: "/suggest-command name:calendar description:Sa arate urmatoarele update-uri programate" },
  { command: "/list suggest-command", topic: "feedback", description: "Listeaza comenzile propuse de useri pe server, cu numele propus si ce ar trebui sa faca.", example: "/list suggest-command numar:10" },
  { command: "/add watchlist-game", topic: "feedback", ephemeral: true, description: "Propune un joc nou pentru lista botului; este aliasul clar al rutei /watchlist-game add.", example: "/add watchlist-game game:silksong" },
  { command: "/snooze", topic: "notifications", description: "Pune temporar pe pauza o comanda existenta a botului pentru server. Comanda aleasa vine din autocomplete, iar durata accepta valori precum 30m, 2h sau 1d.", example: "/snooze command:/latest updates durata:2h", notes: ["Nu poate opri /snooze sau /unsnooze, ca adminii sa poata gestiona mereu pauzele."] },
  { command: "/unsnooze", topic: "notifications", description: "Scoate pauza temporara de pe o comanda pusa anterior in snooze.", example: "/unsnooze command:/latest updates" },
  { command: "/add watchlist", topic: "watchlist", description: "Adauga un joc deja cunoscut de bot in watchlist-ul serverului.", example: "/add watchlist joc:cs2" },
  { command: "/remove watchlist", topic: "watchlist", description: "Scoate un joc din watchlist-ul serverului.", example: "/remove watchlist joc:cs2" },
  { command: "/status game", topic: "games", description: "Afiseaza daca jocul este online, in mentenanta, degradat sau cu stare necunoscuta.", example: "/status game joc:minecraft" },
  { command: "/status watchlist", topic: "games", description: "Verifica independent starea serverelor pentru jocurile compatibile din watchlist si pagineaza rezultatele.", example: "/status watchlist" },
  { command: "/report bug", topic: "feedback", ephemeral: true, description: "Deschide un formular pentru descrierea obligatorie a unui bug si evita duplicatele pentru acelasi tip, joc si text.", example: "/report bug tip:sursa-stricata joc:cs2" },
  { command: "/report complaint", topic: "feedback", ephemeral: true, description: "Deschide un formular pentru reclamarea unui membru; nu permite auto-raportarea sau raportarea botilor.", example: "/report complaint target:@membru" },
  { command: "/report list bugs", topic: "feedback", description: "Listeaza exclusiv rapoartele de bug, cu paginare si ID-uri de stergere.", example: "/report list bugs" },
  { command: "/report list users", topic: "feedback", description: "Listeaza exclusiv reclamatiile impotriva membrilor, cu paginare.", example: "/report list users" },
  { command: "/report remove bug", topic: "feedback", description: "Sterge un ID numai din lista rapoartelor de bug.", example: "/report remove bug id:64a1f2b3c4d5e6f789012345" },
  { command: "/report remove user", topic: "feedback", description: "Sterge un ID numai din lista reclamatiilor impotriva membrilor.", example: "/report remove user id:64a1f2b3c4d5e6f789012345" },
  { command: "/health", topic: "general", description: "Afiseaza starea tehnica a botului: conexiune Discord, MongoDB, uptime si cache.", example: "/health" }
] as const satisfies readonly CommandCatalogHelpEntry[];
