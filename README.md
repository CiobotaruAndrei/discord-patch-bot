# Discord Patch Bot

[![CI](https://github.com/CiobotaruAndrei/discord-patch-bot/actions/workflows/ci.yml/badge.svg)](https://github.com/CiobotaruAndrei/discord-patch-bot/actions/workflows/ci.yml)
[![Dependency Audit](https://github.com/CiobotaruAndrei/discord-patch-bot/actions/workflows/dependency-review.yml/badge.svg)](https://github.com/CiobotaruAndrei/discord-patch-bot/actions/workflows/dependency-review.yml)
![Node](https://img.shields.io/badge/node-24.x-339933?logo=node.js&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-blue.svg)
![TypeScript](https://img.shields.io/badge/typescript-strict%20global-3178c6?logo=typescript&logoColor=white)
![Docker](https://img.shields.io/badge/docker-GHCR%20ready-2496ed?logo=docker&logoColor=white)

Bot Discord pentru notificari despre update-uri, DLC-uri, reduceri si videoclipuri noi de pe canale YouTube urmarite. Proiectul ruleaza pe Node.js/TypeScript, foloseste MongoDB pentru persistenta si include guard-uri pentru scraping fragil, rate limiting, health checks, metrics si deployment cu Docker.

## Ce face botul

- Monitorizeaza jocuri configurate per server Discord.
- Trimite notificari pentru update-uri noi si reduceri relevante.
- Urmareste canale YouTube publice prin feed-urile Atom oficiale si posteaza videoclipurile noi intr-un canal Discord configurat.
- Expune comenzi slash pentru abonare, configurare, verificari manuale si status.
- Evita duplicatele prin colectii `seen` persistate in MongoDB pentru update-uri, reduceri si videoclipuri YouTube.
- Are fallback-uri, validare DNS/IP pentru request-uri externe si circuit breaker pentru surse fragile.
- Expune endpoint-uri locale `/healthz` si `/metrics`.

## Comenzi principale

La adaugarea botului pe un server nou, acesta trimite automat un mesaj de bun venit (pe system channel sau primul canal unde poate posta) care ghideaza configurarea: `/setup` (panoul cu toate notificarile), `/start updates`, `/start reduceri`, `/add watchlist`, `/set role updates`, `/help`.

- `/setup` - panou din care se pornesc si se opresc notificarile, cu canal si rol.
- `/start daily-digest` - aduna update-urile si reducerile intr-un singur mesaj pe zi.
- `/start updates` - activeaza notificarile de update-uri pentru server.
- `/start reduceri` - activeaza notificarile de reduceri pentru server.
- `/start dlc` - (admin) activeaza notificarile DLC automate pentru jocurile active ale serverului.
- `/start player-count` - (admin) porneste urmarirea player-count pentru intregul watchlist eligibil (cu Steam appId).
- `/stop updates` - dezactiveaza notificarile de update-uri.
- `/stop reduceri` - dezactiveaza notificarile de reduceri.
- `/stop dlc` - opreste notificarile DLC si curata canalul salvat.
- `/stop player-count` - (admin) opreste urmarirea player-count pentru intregul watchlist al serverului.
- `/watchlist show | reset` - (admin) afiseaza si reseteaza jocurile urmarite explicit pe server; `reset` revine la toate jocurile configurate. Adaugarea/scoaterea unui joc se face cu `/add watchlist` si `/remove watchlist`.
- `/set add games`, `/set remove games`, `/set games reset` - (admin) gestioneaza acelasi filtru per-joc prin suprafata veche, fara listare; pentru afisare foloseste `/watchlist show`.
- `/set language` - (admin) limba botului pe server: romana (implicit) sau engleza. In mesajele private conteaza limba din Discord a utilizatorului.
- `/set mode | mindiscount | maxprice | free | paid | currency | stores` - (admin) configurari de afisare si filtrare per-server.
- `/template set | reset | status` si `/notification preview` - (admin) gestioneaza template-urile active pentru update-uri, reduceri si YouTube si permite randarea lor cu date demo fara efecte secundare.
- `/set admin-command-access`, `/admin-command-access list` si `/delete admin-command-access` - (owner-only) configureaza sau sterge regula prin care un rol exact ori un rol egal/mai mare poate folosi comenzi admin pe langa `Administrator` si codul global de acces. Fara `command`, regula este fallback global; cu `command`, regula se aplica doar unei comenzi sau unui pachet precum `/start updates`; pachetele `start`/`stop` pentru acelasi modul folosesc aceeasi regula, deci `/start player-count` acopera automat si `/stop player-count`.
- `/snooze` si `/unsnooze` - (admin) pune temporar pe pauza o comanda existenta, apoi o reporneste manual inainte de expirare daca este nevoie; optiunea `command` are autocomplete ca optiunea `command` din `/help`.
- `/config` - (admin) afiseaza intr-un singur loc setarile curente ale serverului: mod, reduceri minime, pret maxim, free/paid, valuta, magazine, jocuri active, roluri si canale de notificare.
- `/add backup`, `/backup list`, `/backup preview`, `/backup load` si `/backup delete` - (admin) gestioneaza backup-uri ale configuratiei botului pentru server. `load` si `delete` cer `confirm:true`, iar `preview` arata setarile si ID-urile de canale/roluri care vor fi restaurate.
- `/reset-config` - (admin) cu optiunea obligatorie `confirm:true`, reseteaza setarile serverului la valorile implicite si curata starea operationala asociata configuratiei; avertismentele membrilor si sanctiunile active raman.
- `/admin-alerts set` si `/admin-alerts off` - (admin) configureaza sau dezactiveaza canalul Discord pentru alerte operationale, dead-letter, permisiuni si rapoarte noi.
- `/add price-alert`, `/remove price-alert` si `/price-alert list` - (admin) gestioneaza alerte de pret. Alerta se trimite pe canalul activat prin `/start reduceri`, se declanseaza o singura data cand pretul ajunge la/sub prag si se rearmeaza fie cand pretul urca peste prag, fie cand jocul lipseste din feed-ul de reduceri `PRICE_ALERT_REARM_ABSENT_CYCLES` cicluri la rand (oferta s-a terminat si jocul a iesit din feed); rearmarea pe absenta nu se face pe esec de fetch al surselor.
- `/price-check` - compara pretul Steam al unui joc cu ofertele comparabile din sursele externe de reduceri folosite de bot; pretul Steam este afisat in embed verde.
- `/youtube subscribe`, `/youtube unsubscribe` si `/youtube list` - (admin) gestioneaza canalele YouTube publice urmarite; adaugarea accepta link, handle `@nume` sau channel ID si pastreaza eligibile numai videoclipurile din ultima luna pentru prima activare.
- `/youtube notify channel`, `/youtube notify on`, `/youtube notify off` si `/youtube notify status` - (admin) configureaza canalul Discord si porneste/opreste postarile automate fara sa stearga abonamentele.
- `/youtube filter shorts`, `/youtube filter lives`, `/youtube filter premieres`, `/youtube filter min-duration` si `/youtube filter status` - (admin) controleaza ce tipuri de videoclipuri pot fi postate.
- `/youtube add channel-route`, `/youtube remove channel-route`, `/youtube channel-route list`, `/youtube add title-filter`, `/youtube remove title-filter`, `/youtube title-filter list` si `/youtube title-filter clear` - (admin) ruteaza separat creatorii si permite numai titlurile care contin cel putin una dintre valorile configurate.
- `/youtube status` si `/youtube clear-errors` - (admin) ofera diagnoza si curata erorile memorate pentru monitorizarea YouTube.
- `/latest updates` / `/latest reduceri` - cele mai recente update-uri / reduceri pentru server; `/latest update` si `/latest pret` pentru un joc anume (cu optiunea `joc`).
- `/dlc` - afiseaza DLC-uri cunoscute.
- `/start dlc` / `/stop dlc` - (admin) activeaza sau opreste notificarile DLC automate pentru server.
- `/game overview`, `/status game` si `/status watchlist` - agrega informatiile principale despre joc si verifica starea serverelor individual sau pentru watchlist, cu esecuri izolate pe surse.
- `/report bug`, `/report complaint`, `/report list bugs`, `/report list users`, `/report remove bug` si `/report remove user` - foloseste formulare pentru bug-uri si reclamatii, colectii separate, deduplicare si administrare separata.
- `/suggest-command`, `/list suggest-command` si `/delete suggest-command` - utilizatorii pot propune comenzi noi, iar adminii pot lista sau sterge propunerile salvate pe server; `/add suggestion` ramane alias compatibil.
- `/watchlist-game add`, `/watchlist-game list` si `/watchlist-game delete` - utilizatorii pot propune jocuri noi pentru bot, iar adminii pot curata lista de propuneri.
- `/future-release list` (public) si `/future-release add | delete | start | stop` (admin) - afiseaza si gestioneaza lista de maxim 20 jocuri care urmeaza sa apara si canalul folosit pentru notificarile future-release.
- `/personal-price-alert add | remove | list` - oricine isi poate cere un mesaj privat cand un joc ajunge la pretul dorit; acelasi lucru il face butonul de sub notificarile de reduceri.
- `/contest` si `/contest-list` (admin) - membrul sanctionat contesta din mesajul privat al botului, iar adminii acelui server accepta sau resping.
- `/deal-score` - calculeaza un scor 1-10 pentru o oferta activa folosind reducerea, pretul, semnalele de calitate/popularitate si magazinul.
- `/player-count game | trend | milestone | gainers | peak-time` si `/top active games` - afiseaza valoarea curenta, istoric, recorduri, cresteri si ore de varf pentru jocurile cu Steam appId.
- `/watchlist coverage` si `/game-alias add | remove | list` - (admin) verifica acoperirea surselor si gestioneaza aliasurile locale serverului.
- `/maintenance` - (admin) afiseaza zonele operationale care trebuie verificate: surse cu erori, outbox, dead-letter, backup, canale lipsa si module de notificare oprite.
- `/health` - (admin) starea botului (Discord, MongoDB, cache, uptime); raspuns ephemeral, restrictionat la Administrator fiindca expune stare interna a infrastructurii. Restrictia e dubla (defense-in-depth): permisiunea slash declarata in Discord **plus** guard-ul runtime din `adminCommandRouterGuard` (`isAdminProtectedCommand`). Pentru metrici detaliate (surse, coada outbox, cron) vezi endpoint-ul de metrics.
- `/sources status` - (admin) afiseaza starea ultimelor snapshot-uri de surse externe: Steam/Epic/GOG, feed-uri de update pe joc si varsta ultimei verificari persistate, ultimul raspuns de la YouTube, DLC-uri, recenzii, jucatori, cursul valutar si paginile de stare ale serverelor Epic si Roblox, plus un sumar de sanatate al surselor derivat din starea circuit breaker-elor (cate sunt sanatoase / degradate / in cooldown / cu schema-drift suspectat) si lista surselor cu probleme.
- `/help` - afiseaza meniul general de ajutor; optiunea `command` intoarce ephemeral explicatia detaliata pentru o comanda exacta, cu autocomplete pe comenzile existente.
- `/bot-log recent`, `/bot-log older`, `/server-log recent` si `/server-log older` - (admin) afiseaza auditul comenzilor admin si schimbarile importante persistate de bot pentru server, inclusiv cautare pe intervale istorice controlate.

Comenzile administrative sunt validate atat prin permisiunile slash command declarate in Discord, cat si prin verificari runtime. Runtime-ul accepta implicit `Administrator`, apoi regula de rol dedicata comenzii daca ownerul a setat una prin `/set admin-command-access` cu optiunea `command:<comanda>`, apoi fallback-ul global configurat prin `/set admin-command-access` fara `command`, apoi codul global de acces introdus prin modal ephemeral. Pentru modulele cu pereche `start`/`stop`, scope-ul este comun: o regula pusa pe `/start updates`, `/start reduceri`, `/start dlc` sau `/start player-count` se aplica automat si comenzii `/stop` corespunzatoare. Codul global se configureaza preferabil ca hash in `BOT_GLOBAL_ACCESS_CODE_HASH`; `BOT_GLOBAL_ACCESS_CODE` ramane doar fallback de development local sau secret manager. Pana ownerul seteaza o regula de rol, rolurile simple nu dau acces admin; raman valabile doar `Administrator` si codul global corect. Comenzile owner-only accepta ownerul serverului sau codul global corect. Refuzul vizibil este `Acces refuzat.` (`Access denied.` pe un server in engleza), iar rezultatele `Access granted.`/`Access denied.` sunt salvate in `/bot-log`. Comenzile sensibile pot cere si user ID in `BOT_SENSITIVE_USER_IDS`; operatiile foarte sensibile folosesc confirmare explicita prin optiune precum `confirm:true`. La `/start updates` / `/start reduceri`, daca botul nu poate posta pe canal, mesajul de eroare listeaza **exact** ce permisiuni ii lipsesc pe acel canal (dintre **View Channel**, **Send Messages**, **Embed Links**) in loc de un mesaj generic, ca adminul sa stie precis ce sa adauge.

## Cerinte

- Node.js 24.x (LTS; require(esm) e necesar pentru module-le ESM emise)
- npm 10+
- MongoDB 7+ sau Docker Compose
- Token Discord si aplicatie Discord configurata cu slash commands

## Setup rapid

```bash
cd src
npm ci
cp .env.example .env
npm run doctor:local
npm run dev
```

`npm run check:env` valideaza mediul primit de proces, iar `npm run check:env:local` incarca automat `.env`. `npm run check:mongo:local` conecteaza baza indicata de `MONGO_URI`, executa un `ping`, afiseaza numele bazei si inchide conexiunea; `npm run check:redis:local` verifica Redis cu acelasi fisier. `npm run doctor:local` compileaza TypeScript o singura data si ruleaza succesiv verificarile pentru `.env`, configuratie, MongoDB si Redis. `npm run dev` face build-ul complet si porneste botul prin `start:local`, deci foloseste automat `.env`.

`npm run start:local` incarca `.env` prin `node --env-file` (botul citeste doar `process.env` — nu exista dotenv). `npm start` (`node dist/app/main.js`) NU incarca `.env`. Imaginea Docker nu ruleaza `npm start`: CMD-ul din `Dockerfile` porneste direct `node dist/app/main.js` (iar `npm`/`npx` sunt sterse din imaginea finala), deci nici acolo nu se incarca `.env` — containerul primeste variabilele prin `env_file` din `docker-compose.yml`, iar in productie vin din mediul orchestratorului.

Pentru development local cu MongoDB inclus:

```bash
docker compose up --build
```

MongoDB ruleaza doar in reteaua interna Docker; botul se conecteaza prin `MONGO_URI`.

## Variabile de mediu

Fisierul `src/.env.example` documenteaza variabilele importante. Cele minime pentru rulare sunt:

```env
DISCORD_TOKEN=...
DISCORD_CLIENT_ID=...
MONGO_URI=mongodb://mongo:27017/discord-patch-bot
```

Variabile utile suplimentare:

- `DISCORD_DEV_GUILD_ID` - optional, pentru comenzi guild-scoped in development.
- `PORT` - portul serverului local de health/metrics.
- `METRICS_TOKEN` - token optional pentru acces la `/metrics`.
- `METRICS_PUBLIC` - permite metrics fara token **doar in dev/local**; in productie e ignorat (METRICS_TOKEN e obligatoriu, altfel boot-ul pica).
- `LOG_LEVEL` - nivelul de logging.
- `BOT_ROLE` - `all` (implicit), `web` sau `worker`. `all` = un singur proces care face tot (comportamentul actual). `web` = doar interactiuni Discord + slash commands + HTTP, fara job-uri de fundal. `worker` = doar job-urile de fundal (cron, drain outbox, housekeeping) + HTTP health/metrics, fara sa trateze interactiuni. Cele doua roluri se pot rula ca procese separate (`npm start` / `npm run start:worker`) si se coordoneaza prin lock-urile DB. **Setul de intents Discord se deriva din rol**, prin aceeasi conditie care decide ce listeneri se inregistreaza: `web` si `all` primesc tot setul, iar `worker` primeste doar `Guilds`, cat ii trebuie ca sa rezolve canalele in care trimite. Asa un worker nu mai cere `GuildMembers` si `MessageContent`, care sunt intents privilegiate, pentru evenimente pe care nu le asculta. Vezi sectiunea [Worker separat](#worker-separat).
- `REDIS_URL` - optional (implicit gol). Cand este setat, botul deschide o conexiune Redis la boot (dupa Mongo, inainte de hidratarea cache-ului) si o inchide curat la shutdown. Cand lipseste, Redis ramane dezactivat si botul porneste normal. Vezi sectiunea [Redis](#redis).
- `PROXY_URLS` - proxy-uri HTTP optionale (template cu `{url}`) pentru surse externe; setarea lor inseamna opt-in explicit. Pune cheia proxy-ului intr-un parametru cu nume clar (`api_key`, `token`): valorile acestor parametri sunt ascunse in loguri.
- `ALLOW_DEFAULT_PROXIES` - proxy-urile implicite third-party (allorigins/codetabs) sunt active doar in `NODE_ENV=development`; in alte medii non-productie (ex. staging) seteaza `ALLOW_DEFAULT_PROXIES=true` ca sa le activezi (altfel raman oprite, ca sa nu scurga URL-uri tinta). In productie raman mereu dezactivate.
- `TRUST_PROXY` / `TRUSTED_PROXY_COUNT` - cand botul ruleaza in spatele unui reverse proxy/LB, seteaza `TRUST_PROXY=true` ca rate limiter-ul sa ia IP-ul clientului din `X-Forwarded-For`. `TRUSTED_PROXY_COUNT` (implicit `1`) = cate proxy-uri trusted ai in fata botului; IP-ul clientului e al **`TRUSTED_PROXY_COUNT`-lea IP numarand de la dreapta** din `X-Forwarded-For` (`segments[length - TRUSTED_PROXY_COUNT]`) — adica IP-ul inregistrat de proxy-ul tau cel mai din exterior (acelasi model ca `trust proxy = N` din Express/`proxy-addr`). Intrarile mai din stanga sunt puse de client si sunt **ignorate** (anti-spoof). Pentru un singur reverse proxy/LB lasa `1` (XFF are doar IP-ul real al clientului, adaugat de proxy); mareste-l (ex. `2` pentru `CDN -> LB -> bot`) ca toti clientii din spatele aceluiasi proxy sa NU fie grupati pe acelasi IP. Un lant XFF mai scurt decat valoarea cade pe IP-ul socket-ului (anti-truncare).
- `ALLOW_NATIVE_FALLBACK` - in `NODE_ENV=production`, addon-ul Rust e obligatoriu si lipsa lui opreste boot-ul (fail-fast), fiindca fallback-ul TypeScript poate produce hash-uri divergente -> spam de notificari. Seteaza `ALLOW_NATIVE_FALLBACK=true` doar daca accepti explicit rularea pe fallback TS in productie.
- `MIGRATIONS_CONTINUE_ON_ERROR` - migrarile DB ruleaza la boot; implicit o migrare esuata este fatala (fail-fast), deci botul nu porneste cu o schema inconsistenta (ex. lipsa indexului unic de dedupe -> notificari duplicate), iar repornirea orchestratorului reincearca migrarea. Cand **alta instanta** tine deja lock-ul de migrari, instanta curenta nu mai sare peste boot orbeste, ci **asteapta** pana cand `migrationState.lastApplied` ajunge la ultima migrare (schema sincronizata) si abia apoi continua; daca nu se sincronizeaza intr-un timeout (lock TTL + 1 min), porneste fail-fast (nu serveste trafic pe o schema posibil neactualizata). Seteaza `MIGRATIONS_CONTINUE_ON_ERROR=true` doar ca escape hatch de urgenta, pentru a porni oricum peste o migrare esuata sau peste timeout-ul de asteptare (pe propriul risc).
- `ADMIN_WEBHOOK_URL` - webhook optional pentru alerte operationale. Aceleasi embed-uri pot fi livrate per-server intr-un canal Discord configurat cu `/admin-alerts set`; rapoartele utilizatorilor sunt trimise numai serverului lor, iar alertele globale ale botului ajung la toate canalele administrative configurate. Tot aici vine, luni dupa ora 8:00 UTC, raportul saptamanal: numarul de servere, comenzile cele mai folosite, sursele cu probleme si ce s-a stricat.
- `BOT_GLOBAL_ACCESS_CODE_HASH` - hash SHA-256 al codului global de acces folosit ca fallback runtime pentru comenzi admin si owner-only. Se tine in env/deployment secrets; in repo si `.env.example` ramane doar placeholder-ul `change_me`.
- `BOT_GLOBAL_ACCESS_CODE` - fallback simplu doar pentru development local sau secret manager. Nu se comite niciodata codul real in GitHub.
- `BOT_OPERATOR_LANGUAGE` - limba logurilor si a alertelor trimise la `ADMIN_WEBHOOK_URL`: `ro` (implicit) sau `en`. Limba fiecarui server se alege separat, cu `/set language`.
- `BOT_SENSITIVE_USER_IDS` - lista separata prin virgula de Discord user ID-uri autorizate pentru comenzi sensibile precum `/backup load`, `/backup delete`, `/reset-config` si operatii outbox globale/distructive. Daca lista este goala, ramane doar verificarea de admin.
- Toate notificarile trec printr-o singura coada, `notificationOutbox`: verificarile pun mesajele in ea, iar un worker dedicat le trimite pe propriul interval. Cat timp Discord sau baza de date nu raspund, mesajele raman in coada si se reincearca (la cel mult 30 de minute) pana la `NOTIFICATION_OUTBOX_MAX_AGE_MS`; un mesaj refuzat de Discord ajunge in dead-letter dupa 5 incercari. Inainte de livrare, worker-ul verifica din nou abonarea serverului sau alerta personala.
- `NOTIFICATION_OUTBOX_DRAIN_INTERVAL_MS` - cat de des draneaza worker-ul outbox-ul, independent de ciclul cron (implicit `15000`; min `2000`, max `600000`). Dupa un lot plin, urmatorul porneste imediat.
- `NOTIFICATION_OUTBOX_DRAIN_LIMIT` - cate job-uri se draneaza intr-un ciclu (implicit `50`; min `1`, max `1000`). TTL-ul lock-ului de drenare se dimensioneaza automat din aceasta valoare si bugetul de trimitere Discord, deci marirea limitei pastreaza lock-ul valid pe toata durata drenarii.
- `NOTIFICATION_OUTBOX_CHANNEL_CONCURRENCY` - cate canale primesc mesaje in acelasi timp intr-o drenare (implicit `4`; min `1`, max `16`). Un canal isi primeste mesajele pe rand, in ordinea din coada. Viteza totala ramane sub `DISCORD_SEND_RATE_*`.
- `NOTIFICATION_OUTBOX_LOCK_TTL_MS` - override optional pentru TTL-ul lock-ului `outbox_drain` (implicit auto-dimensionat; min `120000`, max `3600000`).
- `NOTIFICATION_OUTBOX_SENT_TTL_HOURS` - cat timp se pastreaza istoricul de livrari (`notificationOutboxSent`) folosit pentru a evita re-trimiterea unui job recuperat dupa un crash (implicit `24`; min `1`, max `168`).
- `NOTIFICATION_OUTBOX_MAX_AGE_MS` - varsta de la care un job ramas nelivrat in coada este mutat in **dead-letter** la urmatoarea drenare, **inainte** ca TTL-ul de 7 zile pe `notificationOutbox.createdAt` sa-l stearga tacut (implicit `6 zile`; min `1h`, max `7 zile`). Da un audit clar (dead-letter cu motiv `expired-near-ttl`) pentru joburi blocate (ex. worker-ul de livrare oprit mult timp), in loc de disparitie silentioasa prin TTL.
- `NOTIFICATION_OUTBOX_RECOVERY_VERIFY` - protectie suplimentara optionala (implicit `false`) pentru fereastra rara `send -> markSent`: cand e `true`, fiecare embed primeste un marker `dedupeKey` in footer, iar un job re-revendicat verifica intai ultimele mesaje din canal pentru acel marker. Metricile dedicate sunt expuse la `/metrics`.
- `NOTIFICATION_OUTBOX_RECOVERY_HISTORY_LIMIT` - cate mesaje recente din canal scaneaza verificarea de recovery pentru marker (implicit `25`; min `5`, max `100`).
- `NOTIFICATION_OUTBOX_RECOVERY_STRICT` - mod strict optional (implicit `false`) pentru recovery-verify: cand fetch-ul de istoric esueaza (nu poate citi mesajele), in loc sa trimita oricum (fail-open), nu trimite, reprogrameaza jobul cu backoff si numara `recoveryFailures` + trimite admin alert (fail-closed). Util pe servere unde duplicatele sunt foarte grave.
- `GUILD_SEEN_DISCOUNT_TTL_DAYS` - fereastra de deduplicare (zile) pentru setul `guildSeenDiscounts` (hash-urile de reduceri deja notificate per guild). Un index TTL pe `seenAt` expira hash-urile vechi, deci colectia ramane marginita si incarcarea ei la fiecare ciclu (`loadSeenDiscountHashes`) nu creste la nesfarsit (implicit `60`; clamp `30`..`365`). Trebuie tinut confortabil peste durata celui mai lung sale (sezonierele Steam tin ~2 saptamani), ca o oferta care lipseste temporar din feed sa nu fie re-notificata; pentru ofertele care apar in feed, `seenAt` se reinnoieste dupa 7 zile, deci record-ul lor nu expira cat timp sunt active; o reducere identica ce revine dupa fereastra e anuntata din nou. `guildSeenUpdates` **nu** are TTL intentionat: „latest"-ul unui joc poate ramane valid la nesfarsit, deci expirarea lui ar re-notifica jocurile dormante.
- `DATABASE_BACKUP_ENABLED` - copia zilnica a bazei de date (implicit `true`). Ruleaza doar in rolurile `worker` si `all`.
- `DATABASE_BACKUP_DIR` - folderul copiilor (implicit `backups`, relativ la `src`; in Docker este volumul `bot-backups`). Contine datele tuturor serverelor: nu se publica si nu se comite.
- `DATABASE_BACKUP_KEEP` - cate copii se pastreaza (implicit `7`; min `1`, max `90`).
- `GUILD_AUDIT_LOG_TTL_DAYS` - retentia (zile) a audit-ului admin din colectia `guildAuditLogs` (intrarile `/bot-log` si `/server-log`). Un index TTL pe `at` expira intrarile vechi, inlocuind vechiul cap de 100 de intrari per array de pe documentul guild: intrarile expira dupa timp, nu dupa numar, deci un val de comenzi nu mai poate impinge afara istoricul recent (implicit `180`; clamp `30`..`730`).
- `THREAT_REPUTATION_TIMEOUT_MS` - cat asteapta botul raspunsul motorului extern de reputatie (implicit `8000`; min `1000`, max `60000`).
- `YARA_RULES_PATH` - optional, fisier sau folder cu reguli YARA proprii (`.yar`/`.yara`, cel mult 8 MiB). O potrivire marcheaza fisierul ca nesigur, dar nu il declara niciodata malware confirmat.
- `CONFIG_PATH` - calea catre lista de jocuri (implicit `./config.json`).
- `LOG_FORMAT` - `json` sau `text`; implicit text in terminal si JSON in rest.
- `LOG_SAMPLE_RATE` - pastreaza un log din N pentru nivelurile sub `WARN` (implicit `1`, toate).
- `NATIVE_INSPECTOR_ISOLATION` - unde ruleaza inspectia de continut netrusted: `auto` (implicit), `on` sau `off`. Pe `auto`, inspectia ruleaza in procesul separat cu filtru de syscall **doar in productie Linux** (`NODE_ENV=production` + `process.platform === "linux"`) si doar daca binarul `native-inspector` exista; in rest ramane addon-ul in-proces. `on` forteaza procesul izolat oriunde exista binarul (fara filtru seccomp pe alte platforme), `off` il opreste complet. Cand ruta izolata e activa si procesul nu produce verdict (ucis, termen depasit, raspuns necitibil), inspectia **nu** se intoarce la addon-ul in-proces, ci cade pe parserul TypeScript: un input care doboara parserul nativ in sandbox nu trebuie rulat prin acelasi parser nativ fara sandbox.
- `NATIVE_INSPECTOR_PROCESSES` - cate procese de inspectie ruleaza in paralel cand ruta izolata e activa (implicit `2`, plafon `8`). Protocolul e o cerere per proces, deci numarul de procese e si limita de atasamente inspectate simultan.
- `NATIVE_INSPECTOR_BINARY` - cale explicita catre binarul `native-inspector`. Fara ea, se cauta langa addon (`native/native-inspector`), apoi in `native/target/release/`.
- Sanatatea outbox-ului este expusa la `/metrics`, inclusiv livrari, retry-uri, dead-letter, vechimea cozii, erori de lock si verificari recovery. Coada `notificationOutbox` are un index unic sparse pe `dedupeKey`, iar worker-ul ridica alerte administrative pentru degradarile importante.

## Redis

Redis este **optional** momentan si serveste ca fundatie pentru un cache extern / coada de joburi viitoare (BullMQ si un worker separat **nu** sunt inca incluse — acest pas adauga doar conexiunea).

- Fara `REDIS_URL`, botul porneste normal si nu deschide nicio conexiune (`connect()` devine no-op cu un log informativ, iar preflight-ul de env doar avertizeaza).
- Cu `REDIS_URL` setat, clientul se creeaza din URL (`createClient({ url: REDIS_URL })`) si se conecteaza la boot dupa Mongo si inainte de hidratarea cache-ului. Daca URL-ul e setat dar conexiunea esueaza, boot-ul se opreste fail-fast (nu pornim cu o dependenta configurata dar indisponibila), dupa 5 reincercari scurte.
- Daca Redis cade dupa pornire, clientul se reconecteaza singur, iar pana atunci comenzile Redis esueaza imediat (fara coada offline, cel mult 2 secunde pentru una fara raspuns), deci botul foloseste sursa live in loc sa astepte.
- La shutdown, conexiunea se inchide cu `quit()` (sau `destroy()`, daca tocmai se reconecteaza) dupa oprirea cron/outbox/housekeeping si inainte de inchiderea Mongo/HTTP; o eroare de inchidere e logata ca WARN si nu blocheaza shutdown-ul.
- Comanda `/health` afiseaza statusul Redis pe una dintre starile `⚪ dezactivat` (fara `REDIS_URL`), `🟢 conectat` sau `🔴 deconectat` (`REDIS_URL` setat dar conexiunea nu e utilizabila, inclusiv in timpul reconectarii). Statusul e pur informativ — Redis fiind optional, nu marcheaza botul ca degradat.
- `npm run check:redis` verifica rapid conexiunea fara sa porneasca botul: fara `REDIS_URL` raporteaza „dezactivat" si iese cu cod `0`; cu `REDIS_URL` se conecteaza, trimite `PING`, inchide conexiunea si iese cu `0` la succes sau `1` la esec. Cu `.env` local: `node --env-file=.env dist/scripts/check-redis.js`.
- Cand Redis e activ, numararea de jucatori Steam pentru player-count e cache-uita scurt (cheie `player-count:steam:<appId>`, TTL 60s) ca sa nu se reinterogheze Steam pentru acelasi joc de mai multe ori la rand. E best-effort: fara `REDIS_URL` sau la orice eroare de Redis se cade automat pe fetch-ul live (rezultatul comenzii `/player-count` ramane identic), iar Mongo ramane sursa persistenta a snapshot-urilor.
- `/metrics` expune 5 serii Redis (in sistemul de metrici existent, nu Prometheus nou): `bot_redis_connect_success`, `bot_redis_connect_failure`, `bot_redis_cache_hit`, `bot_redis_cache_miss`, `bot_redis_errors`. Fara `REDIS_URL` raman `0` (contoarele nu se incrementeaza cand Redis e dezactivat).

Exemplu `.env` (parola de mai jos este doar un placeholder):

```env
REDIS_URL=redis://default:password@host:port
```

Parola si URL-ul Redis se tin **doar in env / secret manager**, niciodata in cod si niciodata comise pe GitHub. Fisierul local `.env` este in `.gitignore`, iar `src/.env.example` pastreaza doar un placeholder.

## Worker separat

Botul poate rula ca **un singur proces** (implicit) sau impartit in **doua roluri** care ruleaza ca procese separate din aceeasi imagine/cod, controlate de variabila `BOT_ROLE`:

- `all` (implicit) — un proces face tot: interactiuni Discord + slash commands + toate job-urile de fundal (cron update-uri/reduceri/YouTube, drain outbox, housekeeping) + HTTP. **Comportamentul actual, neschimbat.**
- `web` — doar interactiunile Discord (slash commands, onboarding la guild nou) + HTTP. **Nu** porneste niciun job de fundal — graful runtime `web` nici macar nu le construieste (cron controller, outbox worker si housekeeping nu exista in procesul `web`, iar `/healthz` nu are sectiunea `cronHealth`).
- `worker` — doar job-urile de fundal (cron, drain outbox, housekeeping) + HTTP health/metrics. **Nu** inregistreaza slash commands si **nu** trateaza interactiuni.

Rulare:

```bash
# un singur proces (implicit)
npm start                       # BOT_ROLE=all (sau nesetat)

# impartit in doua procese
npm run start:web                # procesul care raspunde la comenzi
npm run start:worker             # procesul de fundal

# aceleasi roluri cu .env incarcat local
npm run start:web:local
npm run start:worker:local
```

Cele doua procese se **coordoneaza prin lock-urile distribuite din MongoDB** (`acquireDbLock`), la fel ca doua instante `all`: cron-ul si drain-ul outbox nu se pot dubla, iar interactiunile sunt tratate doar de `web`. Cand rulezi doua procese pe aceeasi masina, da-le **`PORT` diferit** (fiecare rol expune propriul `/healthz` + `/metrics`).

Nota (un singur bot token): ambele roluri deschid o conexiune la gateway-ul Discord (`worker`-ul are nevoie de client ca sa trimita notificarile). Pentru un bot ne-shardat, varianta cea mai simpla ramane `all` intr-un singur proces; impartirea `web`/`worker` e utila cand vrei sa separi incarcarea, tinand cont ca lock-urile DB previn dublarea job-urilor, iar interactiunile raman doar pe `web`. Sharding-ul propriu-zis ramane un pas ulterior (vezi `docs/architecture/scaling-readiness.md`).

## Structura proiectului

```text
src/
  app/
    main.ts                 # entry subtire: cablare deps + apel boot
    appRuntime.ts           # createAppRuntime(deps) -> { start, stop, schedulers }
    scheduler/              # cron, outbox worker, housekeeping
    lifecycle/              # inregistrare event-uri Discord/Mongo si shutdown
    health/httpServer.ts    # /healthz si /metrics
  config/                   # loader si validator pentru config.json
  domain/deals/             # filtre pure pentru deal-uri si pending queues
  features/
    admin-records/          # backup-uri de configuratie, audit admin/server si sugestii comenzi
    command-cache/          # cache-uri in-memory pentru comenzi
    command-registry/       # instalare module de comenzi
    command-runtime/        # context runtime pentru comenzi
    command-definitions/    # definitii slash commands
    command-presentation/   # embed-uri, paginare si UI Discord
    admin-access/           # cine poate rula comenzile admin: roluri, cod global, scope-uri
    account-security/       # boti adaugati, conturi noi, observarea botilor
    ad-protection/          # reclame neautorizate si aprobarile lor
    anti-raid/              # detectie, interventie si restaurare dupa raid
    approval-requests/      # validarea unei cereri de aprobare, pe tipuri
    channel-lock/           # blocarea si redeschiderea canalelor
    mass-moderation/        # sanctiuni date in masa
    moderation-guard/       # aprobari one-time si retragerea rolurilor ridicate
    permission-delegation/  # acordarea de permisiuni ridicate prin roluri sau canale
    protected-resources/    # canale si roluri protejate
    protection-settings/    # pornirea, oprirea si canalele protectiilor
    security-alerts/        # trimiterea alertelor de securitate
    security-overview/      # /security-status si /security-log
    server-structure/       # canale si roluri create ori sterse fara aprobare
    threat-inspection/      # linkuri si fisiere periculoase
    webhook-guard/          # webhook-uri create sau modificate
    <modul>/commands/       # comenzile fiecarui modul, langa functia lor
    subscriptions/          # pornirea si oprirea notificarilor pe canale
    update-notifications/   # planificarea si trimiterea update-urilor
    discount-notifications/ # planificarea si trimiterea reducerilor
    price-alerts/           # alertele de pret ale serverului
    daily-digest/           # rezumatul zilnic
    notification-cycle/     # parcurgerea serverelor la fiecare verificare
    notification-outbox/    # coada de trimitere, reincercari si limite Discord
    notification-templates/ # sabloane si previzualizarea notificarilor
    seen-items/             # ce a fost deja trimis, contra duplicatelor
    dead-letters/           # notificarile care nu au putut fi trimise
    notifications/          # doar leaga modulele de mai sus si verificarile lor periodice
    youtube/                # rezolvare canal, feed Atom, filtre, deduplicare si dispatch YouTube
  infra/
    http/                   # client HTTP, proxy, retry, limitari, DNS/IP guard
    mongo/                  # conexiune, modele, locks, migratii
  shared/                   # tipuri/utilitare comune
  sources/                  # surse Steam/Epic/GOG/listing/RSS si registry
  docs/                     # harti de context si functie
  native/                   # optional Rust/N-API pentru operatii hot-path
.github/workflows/          # CI, audit, dependency review, release
```

Nu mai exista un `command-router` activ ca structura curenta. Codul fiecarei comenzi este in `src/features/<modul>/commands/`, iar `command-routing/fallbackInteractionHandler.ts` ramane doar ca fallback de final pentru interactiuni necunoscute sau neacoperite explicit. O comanda care esueaza arunca eroarea (sau `commandFailure(eroare, mesaj)`, cand poate explica ce s-a intamplat); raspunsul catre utilizator, logul si metrica se fac numai in `command-routing/commandFailure.ts`. Optiunile se citesc cu `optionsOf(interaction, "comanda")`; lista lor este in `command-catalog/commandOptions.ts`. Raspunsurile se scriu cu `success(...)`, `notice(...)` sau `warning(...)` din `shared/commandReply.ts`, iar un refuz se arunca: `throw refusal(...)`.

## Testare

```bash
cd src
npm test
npm run test:e2e
npm run typecheck
npm run lint
npm run check
npm run check:full
npm run build
npm audit
```

Scripturi de conveniența: `npm run check:quick` compileaza TypeScript o singura data, apoi ruleaza direct verificarile de sintaxa si configuratie; `npm run lint` compileaza o singura data si verifica sintaxa, absenta comentariilor si constructiile care slabesc tiparea. `npm run check:full` reutilizeaza build-ul produs de `check` pentru E2E prin `test:e2e:prebuilt`, in timp ce `npm run test:e2e` ramane comanda independenta care isi face propriul build. `npm run test:notifications` ruleaza doar testele de notificari/outbox, `npm run test:commands:random` ruleaza comenzi si butoane la intamplare intr-un Discord simulat (`RANDOM_COMMANDS_SEED` schimba ordinea, `RANDOM_COMMANDS_ACTIONS` numarul lor; aceeasi samanta repeta aceeasi rulare), `npm run test:protections:random` face schimbari de roluri, canale, boti si webhook-uri la intamplare si pica daca un om nevinovat pierde un rol sau daca o schimbare neaprobata ramane (`RANDOM_CHANGES_SEED`, `RANDOM_CHANGES_ACTIONS`), `npm run test:notifications:random` publica noutati simulate cat timp sursele, Discord si MongoDB cad uneori si pica daca una se pierde sau vine de doua ori (`RANDOM_NOTIFICATIONS_SEED`, `RANDOM_NOTIFICATIONS_CYCLES`), `npm run clean` / `npm run rebuild` curata sau reconstruiesc proiectul, iar `npm run audit:strict` esueaza la orice vulnerabilitate.

Pentru operare locala, `npm run doctor:local` verifica intr-un singur flux `.env`, `config.json`, conectivitatea MongoDB si Redis. `npm run db:export:guilds` exporta implicit numai configuratia restaurabila a fiecarui guild si exclude cozile, starile tranzitorii si regulile sensibile de acces. Exportul complet al documentelor Mongo este disponibil numai explicit prin `npm run db:export:guilds:raw`; fisierul brut trebuie tratat ca material sensibil.

### Dependinte native pentru build-ul addon-ului Rust

Addon-ul leaga opt librarii C/C++: **libmagic** (detectia tipului real, etapa 1), **ZXing-C++** (decodarea codurilor din imagini, inclusiv din imaginile gasite in arhive si din imaginile incorporate in PDF-uri, al caror bitmap e reconstruit din dictionarul obiectului, din previzualizarea JPEG a unui container HEIC/AVIF cand exista, si din codurile desenate vectorial in pagina PDF, rasterizate bounded din dreptunghiurile umplute ale fluxului de continut, etapa 9), **libyara** (motorul
de reguli, etapa 2), **libarchive** (decodarea continutului arhivelor, etapa 3), **qpdf** (analiza
structurala a PDF-urilor, etapa 4), inclusiv extragerea adreselor din textul vizibil si trecerea lor prin analiza de identitate a gazdei, si **Capstone** (citirea instructiunilor din executabile, etapa 10), **libmspack** (decompresia containerelor CAB si CHM, etapa 11) si **TLSH** (potrivirea aproximativa cu mostrele cunoscute, etapa 12). libyara, libarchive, qpdf si Capstone sunt compilate din surse si legate
structurala a PDF-urilor, etapa 4), inclusiv extragerea adreselor din textul vizibil si trecerea lor prin analiza de identitate a gazdei, ** libyara, libarchive, qpdf si Capstone sunt compilate din surse si legate
static (libyara, qpdf si Capstone nu cer niciun pachet de sistem in plus; libarchive cere un lant de librarii de
compresie la build). **libmagic** e o librarie de sistem: pe Linux se leaga dinamic la `libmagic1`
(`magic_load(NULL)` gaseste `/usr/lib/file/magic.mgc`), la build cere `libmagic-dev`. Cand baza
`magic.mgc` lipseste, detectorul cade pe un tabel de semnaturi Rust, deci build-ul nu se rupe pe medii
fara libmagic.

**Capstone** (feature `disassembly`) inchide punctele oarbe pe care analiza structurala a
executabilelor nu le putea explica. Cand un executabil are cod real dar nicio tabela de importuri,
`analysis_blind_spots` raporta `cod fara importuri rezolvabile`: stiam ca nu vedem ce apeleaza, nu si
ce face. Acum sectiunea executabila cea mai mare e dezasamblata bounded (cel mult 4096 instructiuni
si 256 KB, x86, x86-64, ARM si ARM64) si se cauta sase tipare care nu se vad structural: citirea
directa a PEB (`fs:[0x30]` / `gs:[0x60]`), `syscall` direct, secventa call/pop de cod independent de
pozitie, control indirect prin registru, bucla care rescrie memorie (stub de despachetare) si sirurile
construite pe stiva. Cand dezasamblarea gaseste ceva, punctul orb dispare si in locul lui apare un
indicator concret; cand nu gaseste nimic, punctul orb ramane, fiindca o necunoscuta nu se inlocuieste
cu o certitudine falsa. O arhitectura pe care nu o citim e raportata explicit, nu tratata drept curata.
**libmspack** (feature `mspack`, etapa 11) deschide efectiv continutul containerelor Microsoft. Un CAB
era pana acum raportat `uncertain` fara niciun indicator, iar la un CHM se puteau citi doar numele
intrarilor din chunk-urile PMGL, nu si continutul lor comprimat. Acum intrarile sunt decomprimate in
memorie, printr-o implementare proprie de `mspack_system` care citeste si scrie in buffere, fara sa
atinga discul cu continut netrusted, iar octetii rezultati trec prin aceleasi verificari de nume si
aceeasi cautare de adrese ca orice alt continut. Decompresia e plafonata pe intrare, pe numar de
intrari si pe total, iar cand un plafon taie ceva, raportul o spune. Ca si libmagic si libseccomp,
libmspack se leaga **dinamic** la libraria de sistem: `libmspack-dev` la build, `libmspack0` la rulare.
Legatura dinamica nu e o comoditate, ci cerinta licentei LGPL-2.1 sub care e publicata libraria.
Legaturile sunt generate cu bindgen in `native/mspack-sys`, fiindca structurile libmspack contin `off_t`,
care are latimi diferite pe Windows si pe Linux; scrise de mana ar fi fost corecte pe o platforma si
gresite tacut pe cealalta.

**TLSH** (feature `fuzzy`, etapa 12) extinde potrivirea cu corpusul etichetat de la identica la
apropiata. Cautarea dupa SHA-256 gasea o mostra cunoscuta doar daca fisierul era identic la octet, deci
orice repachetare o rata. Amprenta TLSH se schimba proportional cu continutul, nu total, iar distanta
dintre doua amprente e o masura reala de asemanare. Masurat pe mostrele proprii: un octet schimbat da
distanta 4, saisprezece octeti contigui dau 34, un prefix de 64 de octeti pus in fata da 45, o coada de
128 de octeti inlocuita da 137, iar o modificare in 64 de puncte raspandite da 160. De aici pragurile:
sub 30 se raporteaza „foarte apropiat", sub 100 „inrudit", peste nu se raporteaza nimic. Potrivirea
aproximativa se incearca doar cand cea exacta nu gaseste nimic, deci o mostra identica ramane raportata
ca identica. Amprentele stau in acelasi index versionat ca cele exacte si sunt recalculate din mostrele
inghetate la fiecare rulare de teste. TLSH alege ordinea campurilor `Q1ratio`/`Q2ratio` dupa `__BYTE_ORDER__ == __ORDER_BIG_ENDIAN__`, iar
compilatorul Microsoft nu defineste niciunul dintre macro-uri: ambele devin 0, conditia iese adevarata
si Windows ar compila ramura big-endian pe o masina little-endian, producand alta amprenta decat Linux
pentru acelasi continut. Build-ul o declara explicit, dupa endianness-ul tintei. libyara isi vendorizeaza propria copie a TLSH, iar `topval` — singura variabila globala mutabila din
sursa — se bate cu a noastra la link pe Linux; build-ul o redenumeste la compilare, fara sa modifice
sursa vendorizata. Pe Windows ciocnirea nu apare, deci linia e pazita de un gate.
Sursa C++ e vendorizata in `native/tlsh-sys/vendor`, cu licenta si
commit-ul upstream fixate: TLSH se publica sub Apache sau BSD, deci compilarea statica e curata, si nu
exista niciun crate care sa lege implementarea de referinta.

Separat de addon, binarul `native/inspector` (etapa 5) foloseste **libseccomp** pentru filtrul de
syscall-uri. Acesta e singurul care cere `libseccomp-dev` la build si `libseccomp2` la rulare, si numai
pe Linux — pe Windows crate-ul nici nu se compileaza, iar procesul raporteaza explicit ca ruleaza fara
filtru. Din acelasi motiv, testul care verifica efectiv ca un syscall interzis omoara procesul ruleaza
exclusiv in CI; `check:native` include acum si crate-ul de inspectie, altfel acel test nu ar rula nicaieri.

Pe **Linux** (CI si Docker) e suficient apt:

```bash
sudo apt-get install -y --no-install-recommends   cmake clang libclang-dev libmagic-dev libmspack-dev libssl-dev zlib1g-dev libbz2-dev liblzma-dev libzstd-dev liblz4-dev libxml2-dev libacl1-dev
```

Pe **Windows** (dezvoltare) sunt necesare CMake, LLVM (pentru `libclang`, folosit de bindgen) si vcpkg:

```powershell
winget install Kitware.CMake
winget install LLVM.LLVM
git clone --depth 1 https://github.com/microsoft/vcpkg C:\vcpkg
C:\vcpkg\bootstrap-vcpkg.bat
C:\vcpkg\vcpkg.exe install zlib bzip2 liblzma zstd lz4 libmagic libmspack openssl --triplet x64-windows
Copy-Item C:\vcpkg\installed\x64-windows\lib\z.lib C:\vcpkg\installed\x64-windows\lib\zlib.lib
```

Apoi variabilele de mediu (utilizator): `VCPKG_INSTALLATION_ROOT=C:\vcpkg`,
`CMAKE_TOOLCHAIN_FILE=C:\vcpkg\scripts\buildsystems\vcpkg.cmake`,
`LIBCLANG_PATH=C:\Program Files\LLVM\bin`, iar `BINDGEN_EXTRA_CLANG_ARGS` trebuie sa contina
`--target=x86_64-pc-windows-msvc -fms-compatibility -fms-extensions` plus cate un `-I` pentru fiecare
director din `%INCLUDE%` al `vcvars64.bat`. `PATH` primeste `C:\Program Files\CMake\bin`,
`C:\Program Files\LLVM\bin` si `C:\vcpkg\installed\x64-windows\bin`.

Trei capcane verificate pe teren:

1. MSBuild refuza sa construiasca sub `%TEMP%` sau pe cai care depasesc 260 de caractere
   (`FTK1011`/`MSB8029`).
2. vcpkg instaleaza zlib ca `z.lib`, in timp ce `libarchive2-sys` cere `zlib.lib` — de aici copierea
   de mai sus.
3. Tripletul `x64-windows` produce librarii **dinamice**, deci `C:\vcpkg\installed\x64-windows\bin` trebuie sa fie in
   `PATH` si **la rulare**, nu doar la build. Fara el `require` pe addon esueaza cu mesajul generic
   napi „Cannot find native binding", care ascunde adevarata cauza (`The specified module could not
   be found` — un DLL de compresie lipsa). Pe Linux nu apare: librariile apt sunt deja pe calea
   loader-ului.
4. **libmagic pe Windows**: Node cauta DLL-urile dependente ale unui `.node` **langa fisierul `.node`**,
   nu in `PATH`, deci `magic-1.dll` (si dependintele lui vcpkg) trebuie copiate in `src\native\` inainte
   de a incarca addon-ul (workflow-ul de CI o face automat). In plus, libmagic n-are pe Windows o cale
   implicita catre baza de semnaturi, deci `DPB_MAGIC_DB` trebuie sa indice
   `C:\vcpkg\installed\x64-windows\share\libmagic\misc\magic.mgc`. Fara baza, detectorul cade pe tabelul
   de semnaturi Rust (nu se blocheaza). Pe Linux/Docker nimic din toate astea: `libmagic1` de sistem si
   baza lui sunt gasite automat de loader si de `magic_load(NULL)`.

`npm run check` e un orchestrator: compileaza mai intai TypeScript o singura data, construieste addon-ul Rust, apoi deleaga la `npm run check:prebuilt` — varianta care ruleaza toate gate-urile si testele in acelasi timp (`run-checks.ts`), direct pe artefactele existente, fara niciun build. `npm run check:ts-prebuilt` reconstruieste doar TypeScript si refoloseste addon-ul nativ deja construit (iteratie locala rapida pe cod TS). Scriptul `typecheck` ramane disponibil separat pentru verificarea fara emit.

Conventia `:prebuilt` e generala, nu doar pentru `check`: **orice** script care ruleaza cod compilat are o pereche — `X` construieste si deleaga, `X:prebuilt` ruleaza pe `dist`-ul existent. Comanda reala traieste intr-un singur loc, in varianta `:prebuilt`, deci nu se poate desincroniza de varianta cu build. Workflow-urile de CI construiesc o singura data per job si cheama mai departe numai variantele `:prebuilt`: `ci.yml` construieste prin `check` si ruleaza apoi `benchmark:guard:prebuilt` si `test:e2e:prebuilt`; `release.yml` construieste prin `check:full` si ruleaza `canary:sources:prebuilt`; `canary.yml` si `staging-smoke.yml` au un pas explicit de build, dupa care probele ruleaza prebuilt. Gate-ul `prebuiltScriptPolicy.test.ts` respinge un script care construieste si ruleaza `dist` in aceeasi comanda, un `:prebuilt` care construieste totusi ceva, un job de workflow care compileaza TypeScript de doua ori si o cale catre `dist` scrisa direct in YAML.

Gate-urile statice (sintaxa, comentarii, octeti NUL, tipare slabita, cod mort, config, dependinte, importuri intre
straturi, sincronizarea regulilor, indecsii Mongo, referinta de comenzi) ruleaza **in paralel**, printr-un
singur orchestrator (`scripts/run-gates.ts`). Sunt validatoare independente, read-only, deci nu au de ce
sa se astepte unul pe altul: ~2,6s secvential devin ~1,1s. Diferenta mai importanta e insa la raportare:
lantul `&&` de dinainte se oprea la primul gate picat, deci vedeai o problema pe rulare. Acum ruleaza
toate si le vezi pe toate deodata, cu iesirea grupata pe gate; procesul iese in continuare cu cod diferit
de zero daca oricare a picat.

**Garda pentru cod mort** (`npm run check:dead-code`, `scripts/check-dead-code.ts`) porneste de la intrarile reale
(`app/main.ts`, `app/worker.ts`, `app/web.ts` si scripturile pornite din `package.json`, workflow-uri sau alte scripturi) si
urmareste cu verificatorul TypeScript ce se foloseste de fapt. Pica pe: functii, tipuri si constante neatinse, inclusiv lanturi
care se cheama doar intre ele; metode intoarse de o factory, dar neapelate; exporturi neimportate; fisiere neincarcate; dependinte cerute, dar necitite; erori
prinse si necitite; cod de productie folosit doar de teste. O portita ceruta chiar de teste se declara cu motiv in
`scripts/dead-code-test-api.json`; declaratia pica si ea cand nu mai e nevoie de ea. Functiile Rust expuse catre TypeScript
sunt verificate la fel in `napiFacadeSplitByDomain.test.ts`.

Un gate nou trebuie inregistrat in `PROJECT_GATES`. Un test verifica asta: orice `scripts/check-*.ts`
care nu e nici in lista de gate-uri, nici marcat explicit ca verificare de runtime (`check-env`,
`check-mongo`, `check-redis`) face testele sa pice — ca un validator nou sa nu poata deveni tacit
decorativ.

`npm run profile:tests` cronometreaza fiecare fisier de test separat si raporteaza doua lucruri diferite:
cat a durat rularea si **cat a stat procesul agatat dupa ce testele s-au terminat**. A doua coloana e
cea utila: un fisier care isi termina testele in 400 ms dar iese abia dupa 7 secunde tine un timer viu —
fie o asteptare reala nefalsificata, fie o santinela `setTimeout` dintr-un `Promise.race` care nu se
anuleaza dupa ce cursa s-a incheiat. Remediul e injectarea ceasului (dependinta `wait`) sau `unref()` pe
santinela; ambele pastreaza aserttiile neatinse.

Merita rulat cand suita incepe sa para lenta: costul nu e distribuit uniform. La ultima masuratoare,
mediana pe fisier era 110 ms, iar 17 fisiere din 301 consumau o treime din tot timpul.

`npm run check` ruleaza si `check:comments` (`scripts/check-no-comments.ts`), care esueaza daca exista comentarii (`//` sau `/* */`) in fisierele sursa `.ts`/`.js`/`.rs`, conform regulii „fara comentarii in cod". Allowlist-ul de exceptii este gol (zero exceptii); rationale-ul subtil de concurenta din `cron.ts` a fost mutat in `docs/architecture/CONTEXT_REPO_CLEAN.md`.

Regula „fara comentarii" se aplica **doar codului sursa runtime/test** (`.ts`/`.js`/`.rs`). Fisierele care **nu** sunt cod — workflow-urile GitHub Actions (`.yml`), `Dockerfile`, `Markdown`, `JSON` de config — sunt in afara scope-ului si pot purta comentarii explicative (ex. comentariile care explica gate-urile din `release.yml`). Scanner-ul nici nu le citeste (`checkedExtensions` = `.ts`/`.js`/`.rs`).

Gate-ul de straturi (`scripts/check-layer-imports.ts`, rulat de `npm run check` si de CI) **nu mai are niciun mecanism de exceptie**: nu exista allowlist, waiver sau lista de fisiere scutite, deci o incalcare e raportata indiferent de cine o produce. Mecanismul a existat cat timp exista datorie de wiring (`commandRuntimeDependencies.ts`, `operationJournalRuntime.ts`, apoi `sources/sourceRegistry.ts` si locatorii Redis din `infra/redis/`); dupa ce toate au fost rezolvate — motorul de jurnal traieste acum in `shared/`, iar instantele de surse si Redis in composition root — allowlist-ul a fost **sters**, nu golit. Gardat de `layerGateWithoutExceptions.test.ts`, care verifica pe cod ca gate-ul nu are cum sa scuteasca un fisier, si ca un import de **tip** pe aceeasi cale ramane permis (nu creeaza dependinta la runtime).

`npm run check` ruleaza si `check:weakening` (`scripts/check-no-weakening-types.ts`), care **esueaza** daca exista constructii care **slabesc tiparea** in codul sursa (`.ts`/`.js`, inclusiv `src/test/`), conform regulii 2: `any`, `as never`, sau dubla asertiune `as unknown as`. Verificat pe AST (TypeScript), nu pe text, deci nu da fals pozitiv pe string-uri. **NU** e interzis `unknown` (tipul top, type-safe, opusul lui `any`). Exceptia regulii 2 este stricta: testele pot contine constructii deliberate care slabesc tiparea doar cand fisierul este in allowlist-ul explicit pentru teste bug-catching, in prezent `src/test/gates/checkNoWeakeningTypes.test.ts`.

`npm run check` ruleaza si `check:types-evidence` (`scripts/check-type-evidence.ts`), care intreaba compilatorul, nu textul: pica la orice `any` ascuns (venit de la o biblioteca, fara sa fie scris), la directivele `@ts-*`, la o valoare care poate lipsi transformata direct in text sau numar la o operatie pornita fara ca eroarea ei sa fie prinsa, la un raspuns `unknown` ignorat, la o operatie optionala pe care tipul valorii nu o mai arata destinatarului si la doua id-uri care pot fi amandoua necunoscute, comparate direct. Opreste si un cod intern (`risky-file`, `containment`) pus direct intr-un mesaj `tr`; numele pe care utilizatorii le scriu in comenzi sunt trecute in `src/scripts/shownCodeChecks.ts`. Un tabel scris in cod (explicatii, etichete) isi declara exact cheile, iar fiecare tip de alerta din `shared/adminAlertKinds.ts` are explicatia lui; altfel codul nu compileaza sau pica `fixedTablesAreComplete`. Suita de teste compara si numele campurilor folosite in cererile Mongo cu schemele reale. Suita de teste opreste si un id lipsa transformat in text gol, si contractele scrise cu `nume(parametri): raspuns`, pe care compilatorul nu le compara strict. Conversiile `as X` nedovedite, functiile `x is T`, `Record<string, unknown>` dat drept tip cu campuri optionale (si cand este ascuns intr-o lista, intr-un camp sau in raspunsul ori parametrul unei functii), `!` si scrierile neverificabile au un plafon pe fisier in `src/scripts/type-evidence-baseline.json`. Dupa ce scoti cateva, rulezi `npm run types:baseline`; comanda refuza un total mai mare. Compilatorul cere si el, in tot codul si in teste, ca un element de lista sau un camp optional care poate lipsi sa fie tratat explicit (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`).

Testele acopera zonele importante:

- validare env si configuratie;
- registrul de comenzi si guard-uri anti-regresie;
- handler-e functionale pentru `/help`, `/ping`, `/games`, `/set`, `/template`, `/notification`, `/watchlist`, `/game-alias`, `/snooze`, `/unsnooze`, `/backup`, `/bot-log`, `/server-log`, `/price-check`, `/deal-score`, `/game`, `/player-count`, `/report`, `/youtube`, `/latest`, `/dlc`, `/status` si autocomplete;
- servicii de notificari pentru update-uri, reduceri si YouTube;
- repository-ul `seen` pentru deduplicare;
- fluxuri E2E pentru update-uri si reduceri, plus teste functionale directe pentru sursa, repository-ul, serviciul si comenzile YouTube;
- parsere, filtre, shape drift pe scrapers, circuit breaker, cooldown-uri si rate limiting;
- integrare pe MongoDB real (`outboxMongoIndex.integration.test.ts`): verifica indexul unic sparse pe `notificationOutbox.dedupeKey`; ruleaza in CI (serviciu `mongo:7`) si local cand `MONGO_URI` indica un Mongo pornit, altfel se auto-sare.
- crash-simulation outbox (`outboxCrashRecovery.functional.test.ts`): send reuseste dar `markSent` nu apuca (crash), iar la repornire recovery-verify previne duplicatul (cu test-contrast care arata duplicatul fara recovery-verify).
- multi-instance pe Mongo real (`outboxMultiInstance.integration.test.ts`): doi workeri dreneaza simultan aceeasi coada si lease-ul atomic garanteaza livrare exact-o-data (zero duplicate); ruleaza in CI / local cu Mongo pornit, altfel se auto-sare.

In CI (`ci.yml`), pe langa `npm run check`, se ruleaza si validarea Rust prin scriptul unic `npm run check:native`: `cargo clippy --release --workspace --all-targets -- -D warnings` si `cargo test --release -p discord_patch_bot_logic` (teste unitare pe crate-ul pur). Profilul `--release` e ales intentionat: partajeaza target cache-ul cu `napi build --release` din `npm run check`, deci dependentele Rust se compileaza O SINGURA data per rulare CI, nu de doua ori (o data debug pentru clippy/test, o data release pentru addon). `native/` e un workspace Cargo cu doua crate-uri: `native/core/` (`discord_patch_bot_logic`, rlib pur, fara napi — toata logica si testele traiesc aici si ruleaza fara build-ul N-API) si wrapper-ul cdylib `discord_patch_bot_core` (`native/src/lib.rs`, doar conversii `#[napi]` care deleaga la core). Compilarea Rust se face deja prin `napi build` din `npm run build`.

Testele automate (unit/functional/integrare/E2E) nu confirma singure comportamentul live cu un token Discord real si gateway real. Pentru asta exista un smoke de staging **semi-automatizat** plus un checklist manual, complementare:

- `npm run smoke:staging` (`scripts/stagingSmoke.ts`) — proba HTTP a unei instante de staging: `GET /healthz` (asteapta `status: ok`, `mongo: 1`, `discord: ready`) si `GET /metrics` (metrici cheie `bot_*`). Activata de `STAGING_BASE_URL` (+ optional `STAGING_METRICS_TOKEN`); fara ele **esueaza (exit 1, fail-closed)** — skip-ul intentionat cere explicit `ALLOW_STAGING_SMOKE_SKIP=true` (iese 0 si scrie artifact cu `skipped:true`, pe care gate-ul de release oricum il respinge).
- `npm run smoke:staging:discord` (`scripts/stagingDiscordSmoke.ts`) — proba **live Discord** pe un **guild de test**: se autentifica cu token-ul real (token + gateway), verifica prin REST ca slash command-urile sunt inregistrate, verifica permisiunile botului pe canalul de test si — cu `STAGING_DISCORD_SEND_TEST=true` — trimite si sterge un embed real (notificare end-to-end). Activata de `STAGING_DISCORD_TOKEN` / `STAGING_DISCORD_CLIENT_ID` / `STAGING_TEST_GUILD_ID` / `STAGING_TEST_CHANNEL_ID`; fara ele **esueaza (exit 1, fail-closed)**, cu acelasi opt-out explicit `ALLOW_STAGING_SMOKE_SKIP=true`.
- Workflow-ul `Staging Smoke` (`.github/workflows/staging-smoke.yml`) ruleaza ambele probe saptamanal si la cerere (`workflow_dispatch`), folosind secretele de repo de mai sus.
- Ce nu poate fi automatizat (un utilizator care *tasteaza* slash commands, notificari live pe un ciclu cron real, ping de rol, shutdown) ramane in checklist-ul manual din `STAGING_SMOKE.md`. Inainte de orice release, gate-ul din `RELEASING.md` cere ca ambele (smoke automat + checklist manual) sa fi trecut.

## Build, start si release

Build-ul si start-ul sunt separate:

```bash
cd src
npm run build
npm start
```

`npm start` ruleaza codul deja compilat din `dist/`. In productie, build-ul trebuie facut in CI, Docker image sau pipeline separat.

Workflow-ul de release poate publica un GitHub Release si o imagine Docker pe GitHub Container Registry cand este impins un tag `v*`. Body-ul release-ului vine strict din sectiunea tag-ului din `CHANGELOG.md`, extrasa in `release-notes.md`.

## Docker

```bash
docker compose up --build
```

Imaginea este multi-stage, instaleaza dependintele cu `npm ci`, compileaza proiectul si ruleaza procesul Node ca user non-root.

**Politica de imagini si rebuild (decizie documentata):** imaginile din `Dockerfile` (`node:24-bookworm-slim` si stage-ul de toolchain `rust:1.96.0-slim-bookworm`) sunt fixate pe **tag plus digest**, deci acelasi commit porneste mereu de la aceeasi baza. Digest-ul nu ramane in urma: Dependabot are ecosistemul `docker` si propune saptamanal digest-ul nou al aceluiasi tag, iar schimbarea trece prin CI ca orice PR. Versiunile mari nu se schimba automat: Node urmeaza politica Node 24, iar Rust ramane sincronizat cu `src/native/rust-toolchain.toml` (gard in `supplyChainConfig.test.ts`). `mongo:7` din `docker-compose.yml` si din serviciile CI ramane pe tag, fiindca nu intra in imaginea livrata. Toolchain-ul Rust vine prin `COPY --from` din imaginea oficiala, nu prin `curl | sh`. Straturile grele (toolchain, librarii C/C++) stau in stage-ul `native-build`; TypeScript se compileaza separat, in `ts-build`, iar imaginea finala ia din `native-artifacts` doar fisierele native livrate. Protectii active: (1) `apt-get upgrade -y` in stage-ul de runtime aduce patch-urile distro la fiecare build; stratul primeste build-arg-ul `SECURITY_REFRESH_DATE` (data zilei, calculata in `container-scan.yml`), deci se reface zilnic chiar si cand restul imaginii vine din cache-ul GHA de pe `main`, iar un PR nu mai scaneaza pachete reparate deja in `bookworm-security`; (2) scanarea **Trivy blocanta** (CRITICAL/HIGH, `exit-code 1`) ruleaza la fiecare push relevant pe `main`, saptamanal si manual (`container-scan.yml`); (3) imaginea publicata pe GHCR e identificata prin tag-ul semver al release-ului. Daca scanarea saptamanala pica, remedierea e un rebuild sau PR-ul cu digest-ul nou.

**Optiuni de compilator:** `target` si `lib` sunt `ES2024`, sustinute complet de Node 24, singura versiune admisa de `engines`, CI si Docker. `noUnusedLocals` si `noUnusedParameters` sunt pornite. `skipLibCheck` ramane pornit: fara el pica numai doua declaratii din dependinte (`@sapphire/shapeshift`, care cere un tip lipsa din `node:util`, si `rss-parser`, care cere tipurile `xml2js`), nu codul repo-ului.

## Note arhitecturale

Arhitectura curenta foloseste granite explicite si verificabile la compilare:

- runtime-ul comenzilor este construit ca `CommandRuntimeDependencies`, impartit in `discord`, `mongo`, `sources` si `platform`; contractul grupat ramane forma publica si nu mai este reconstruit printr-un helper global de flattening;
- handler-ele sunt enumerate prin descriptori declarativi cu `id`, `domain`, `scope`, `access`, `help`, `autocomplete` si `build`, iar dispatcherul ruleaza in ordinea DECLARARII din lista (fostul camp `priority` era mereu egal cu indexul si sort-ul era identitate — ceremonie eliminata; `autocomplete` e declarat primul, `fallback` ultimul, iar suprapunerile de ownership sunt oricum fatale la boot prin `commandOwnership`);
- `GuildSettings` este compus din contracte pentru identitate, configuratie, securitate si stare operationala, iar `RuntimeEnv` din contracte pentru identitate, persistenta, retea, livrare, fiabilitate si cache; schemele Mongo primesc contractul mai mic `MongoModelEnv`;
- pipeline-ul comun `notificationFeedLoader` gestioneaza fetch, snapshot validat si fallback pentru update-uri si reduceri, iar serviciile pastreaza regulile specifice domeniului; politica implicita pentru itemi invalizi este `reject-snapshot` (un snapshot complet invalid nu devine feed gol), iar `drop-invalid` este disponibila doar pentru consumatori care accepta explicit rezultate partiale;
- task-urile periodice simple folosesc `ScheduledTaskRunner`, care impiedica suprapunerea, transmite abort si asteapta task-ul activ cu timeout la shutdown;
- modulele aplicatiei si scripturile folosesc ESM; nu mai exista boundary-uri CommonJS in codul sursa;
- operatiile administrative multi-document folosesc versiuni monotone per resursa, versiune de schema, heartbeat, limita de retry si starile terminale `done`/`superseded`/`failed`; recovery ruleaza la boot si periodic;
- outbox-ul trateaza `delivered-pending` ca stare de finalizare prioritara, exclusa din sweep-ul si TTL-ul joburilor nelivrate.

Compozitia runtime foloseste factory-uri cu dependinte explicite. Registrul surselor si runtime-ul Redis sunt construite in composition root-ul neutru `app/runtimeComposition.ts`, nu prin citiri din `mongoContext` in modulele de infrastructura.

Granitele tiparii — ce ramane intentionat mai lax (ca afirmatiile de mai sus sa fie verificabile, nu doar optimiste): (1) unele module se compun inca prin `buildFrom(context)`, nu printr-o functie `create…`; adaptoarele care modificau obiectul primit nu mai exista, iar **punga** de pe input a disparut: niciun target nu mai e `XDeps & Record<string, unknown>`, ci o interfata declarata; (2) `commandRegistry` se compune acum **imutabil** prin `createAppServices` (fiecare zona obtinuta prin spread in obiecte noi, fara mutatie in-place a unui `base` partajat), are un **contract de export inchis** (`RequiredCommandRegistry`) verificat de `tsc`, iar registrul public returnat e `Object.freeze`-uit; `sourceRegistry` (`createSourceRegistry(deps: SourceRuntimeDeps): SourceRegistryApi`) compune **explicit**: `createSourceRuntime(deps)` -> `attachHttpClient.buildFrom(runtime)` -> `createSteamSource({...})` -> `createUpdates({...})` -> `createDeals({...})`, fiecare fabrica primind un obiect literal cu dependintele enumerate, iar registrul returnat e un literal `Object.freeze`-uit cu tip de retur inchis (o dependinta lipsa e eroare de compilare, nu throw la boot); boundary-ul dinamic `installers: unknown[]` a fost eliminat din ambele; (3) **payload-urile dinamice** (raspunsuri de API extern, `Schema.Types.Mixed`, datele dintre handler-e si embed builders) sunt tipate `unknown` si ingustate la consum — `unknown` e alegerea sigura aici, nu o lipsa; (4) restul `Record<string, unknown>` din handler-e sunt obiecte de date construite local (embed-uri, optiuni), nu contracte de dependinte. Modelele Mongo din `mongoContext` au tipul dedus din schemele Mongoose (`infra/mongo/models.ts`, gard in `mongoContextTypedApi.test.ts`); in tot codul runtime nu mai exista `: any` (verificabil cu `grep -rn ": any" --include="*.ts"` pe directoarele runtime).

Starea curenta:

- codul fiecarei comenzi sta langa functia ei, in `src/features/<modul>/commands/`;
- routing-ul interactiunilor e o **lista tipata `InteractionRoute[]`** compusa in `commandRegistry`: fiecare handler expune `buildCommandHandler(ctx): CommandHandler<Port>` (`{ canHandle, handle }`), descriptorul il impacheteaza intr-o ruta care ingusteaza `Interaction` cu garzile discord.js, iar `dispatchCommand` itereaza lista si deleaga la primul `canHandle` adevarat (fallback-ul, mereu `canHandle: () => true`, e ultimul); comenzile admin (`start`/`stop`/`set`/`watchlist`/`snooze`/`unsnooze`/`backup`/`bot-log`/`server-log`/`outbox`/`health`/`config`/`reset-config`/`admin-alerts`/`price-alert`/`future-release`/`maintenance`/`youtube`/`sources`) trec intai printr-un pre-check `requireGuildAdmin`, apoi comenzile snoozed trec prin `commandSnoozeGuard` inainte de dispatcher; nu mai exista lantul de `attachX` care impacheteaza `handleInteraction`;
- `notifications` doar leaga modulele de notificari; logica sta in modulul fiecarei functii (`update-notifications`, `discount-notifications`, `price-alerts`, `daily-digest`, `dlc`, `future-release`, `youtube`);
- toate modulele expun factory-uri cu deps explicit tipate: handler-ele de comenzi, `commandCache.ts`, `commandPresentation.ts`, `mongoContext.ts`, sursele `steam`/`deals`/`updates` (`createSteamSource`/`createDeals`/`createUpdates`) si `notifications/index.ts` (`createNotificationRuntime`); dependintele se paseaza intregi, iar `buildFromServices` verifica la compilare ca nu lipseste niciuna;
- `domain/deals/filtersCore.ts`, `outboundChannel.ts` si `seenRepository.ts` sunt module tipate, usor de testat separat;
- `src/native/` contine Rust/N-API folosit pe calea de productie pentru hot-path-urile unde Rust e masurat mai rapid (vezi `BENCHMARKS.md`): hash-urile de dedupe (`dealHash`/`stableUpdateId`), curatarea de text si ordonarea articolelor dintr-o pagina de listing. Potrivirea titlurilor de jocuri, inclusiv la autocomplete, este o regula unica in TS (`shared/gameTitleMatching.ts`), fara varianta Rust. Corectarea greselilor de scriere (`findGameKeys`), filtrarea ofertelor (`dealPassesFilters`) si ordonarea lor sunt mai rapide in TS si exista doar acolo; o functie Rust pe care botul nu o cheama se sterge;
- TypeScript-ul strict e **global**: `src/tsconfig.json` are `strict: true` peste tot codul (migrarea incrementala prin `tsconfig.strict.json` s-a incheiat si fisierul a fost eliminat — `npm run typecheck` e sursa unica de adevar);
- Tipurile trebuie rezolvate local, nu prin extinderea globala a `Object`.
- codul runtime din `app`, `domain`, `features`, `infra`, `shared` si `sources` nu mai contine `: any` si nici abrevierea legacy de context; zonele `unknown`/`Record<string, unknown>` ramase sunt cele enumerate la "granitele tiparii" de mai sus (adaptoare de compatibilitate, bag-ul de wiring, payload-uri dinamice), nu contracte de factory.
- fisierele de cod sunt tinute fara comentarii explicative; contextul de arhitectura, operare si mentenanta sta in README, changelog si `docs/`.

Singurele `[key: string]: unknown` / `& Record<string, unknown>` ramase sunt **intentionate** si nu sunt contracte de input de factory: tipurile de date dinamice (definite per domeniu in `sources/sourceTypes.ts`, `features/guild-config/notificationSettingsTypes.ts`, `features/admin-records/adminRecordsTypes.ts`, `sources/youtube/youtubeTypes.ts`), schema Mongo (`infra/mongo/models.ts`) si adaptoarele de compatibilitate care citesc date dinamice si le ingusteaza local. `commandRegistry.ts` nu mai foloseste nici `LegacyInstallerTarget`, nici mecanismul de installers dinamici: compune explicit prin factory-uri reale tipate (`createCommandCache`, `createCommandPresentation`, `createNotificationRuntime`, `createSlashCommandDefinitions`) compuse **imutabil** intr-un `createAppServices` (fiecare zona prin spread in obiecte noi, fara `Object.assign(base, ...)` pe un singur obiect mutat; registrul public returnat e `Object.freeze`-uit), plus o **lista tipata `InteractionRoute[]`** (din `attachX.buildCommandHandler(ctx)`, impachetat de descriptor in ruta potrivita) rutata de `dispatchCommand` (loop `canHandle`/`handle`, fallback ultimul), cu pre-check-ul admin ca singur wrapper, si intoarce contractul inchis `RequiredCommandRegistry` (verificat de `tsc`, nu de un boundary `unknown[]`). Detalii si exceptii in `docs/architecture/CONTEXT_REPO_CLEAN.md`.

Registrele de wiring compun explicit factory-urile si valideaza fail-fast exporturile obligatorii. `sourceRegistryFactory` primeste `SourceRuntimeDeps`, iar `sourceRegistry` este fatada compatibila peste instanta construita in composition root.

## Documentatie suplimentara

- `docs/architecture/CONTEXT_REPO_CLEAN.md` - stare curenta, structura si zone ramase.
- `docs/architecture/FUNCTION_MAP_CLEAN.md` - harta pe module si responsabilitati.
- `docs/architecture/ci-timings.md` - cat dureaza fiecare pas din CI, cu run id si data, si de ce `check` nu se mai imparte (aritmetica + pragul la care decizia merita re-discutata).
- `docs/architecture/redis.md` - integrarea Redis (optionala): rol, limite, ce sta in Mongo vs Redis, ce nu e inca inclus.
- `docs/architecture/scaling-readiness.md` - ce pregatim vs. amanam intentionat (BullMQ/worker/dashboard/sharding/microservicii): ce e gata, praguri de declansare, boundaries.
- `CHANGELOG.md` - schimbari publice.
- `OPERATIONS.md` - runbook de operare (outbox: metrici, alerte, recovery-verify, setari recomandate).
- `BENCHMARKS.md` - masuratori de performanta + decizii (ce sta in Rust vs TypeScript); ruleaza cu `npm run benchmark:cpu` si `npm run benchmark:outbox`.
- `STAGING_SMOKE.md` - checklist manual de smoke pe un server de staging cu bot Discord real (boot, slash commands, notificari live, outbox, shutdown).
- `RELEASING.md` - gate-ul de release: ce trebuie sa treaca (CI, dependency review, staging smoke automat, manual Discord smoke) inainte de a lansa o versiune.
- `ROADMAP.md` - optimizari amanate cu praguri concrete de declansare (ex. batch-drain outbox).
- `monitoring/` - reguli de alertare Prometheus (`prometheus-alerts.yml`) si dashboard Grafana (`grafana-dashboard.json`) versionate, cu instructiuni in `monitoring/README.md`.
- `SECURITY.md` - raportare vulnerabilitati.

## Securitate

- Nu comita token-uri Discord, URI-uri MongoDB reale sau webhook-uri.
- Foloseste `src/.env.example` ca sablon, nu `src/.env` real.
- Verifica PR-urile Dependabot si lockfile-ul inainte de merge. `zxing-cpp` 0.5.6 este exclus din Dependabot: codul C++ al versiunii nu se compileaza cu GCC 12, compilatorul din imaginea `rust:*-bookworm`, deci imaginea Docker ar pica la build. Excluderea se scoate cand toolchain-ul trece pe o baza cu GCC 13 sau mai nou (de exemplu Debian trixie), iar gate-ul din `supplyChainConfig.test.ts` se dezactiveaza singur atunci.
- Ruleaza `npm audit` si testele inainte de release.
- Protectia bot-add identifica solicitantul din audit log, consuma atomic o aprobare one-time pentru perechea exacta bot + solicitant si elimina botii fara aprobare valida.
- Protectia continutului inspecteaza linkurile, redirecturile si atasamentele dupa MIME si semnaturi, si semnaleaza linkurile care imita Discord, Steam, Epic Games sau Roblox. Sterge numai amenintarile confirmate; continutul incert ramane disponibil pentru verificare manuala, iar alerta nu reproduce payload-ul periculos.
- Delegarile neautorizate ale permisiunilor sensibile sunt detectate din audit log si restaurate la starea anterioara; ownerul serverului ramane singura exceptie.
- Moderarea valideaza motivele si atasamentele, foloseste rollback intre Discord si persistenta, compenseaza warn-urile dupa identificatorul exact si curata inregistrarile expirate sau ramase dupa plecarea membrului.
- Imaginea Docker e scanata cu **Trivy** (vulnerabilitati CRITICAL/HIGH, `ignore-unfixed`) si genereaza un **SBOM CycloneDX** prin workflow-ul `container-scan.yml` (push pe `main` cand se schimba Dockerfile/dependintele, **pe fiecare `pull_request` catre `main`**, saptamanal si manual). Pe PR ruleaza un pas-poarta Trivy cu `exit-code: 1` care **blocheaza merge-ul** daca imaginea are o vulnerabilitate fixabila CRITICAL/HIGH (la fel ca `check`); rezultatele Trivy apar in tab-ul Security (cod scanning, pe push/schedule), iar SBOM-ul e artifact. Jobul face **doua** treceri de Trivy, nu trei: SARIF-ul si pasul-poarta cer exact acelasi set de vulnerabilitati si difera doar prin format, deci pornesc dintr-un singur raport JSON, redat local cu `trivy convert`. SBOM-ul ramane scanare separata dinadins, fiindca `trivy convert` accepta `--severity` dar nu are `--ignore-unfixed`: dintr-un raport deja filtrat, inventarul si-ar pierde vulnerabilitatile fara fix. Fiecare pornire de Trivy isi descarca din nou baza de vulnerabilitati, masurat 14-15s, de unde vine economia. Completeaza CodeQL + Dependency Review (analiza de cod + dependinte) cu scanarea imaginii (supply chain). La release, imaginea publicata pe GHCR trece prin acelasi gate Trivy blocant **pe imaginea exacta**: build local (fara push), scanare, apoi `docker tag` + `docker push` pe bytes-ii scanati — nu exista cale de publicare nescanata. Tot la release ruleaza si canary-ul live pe surse (fail-closed pe API-urile fiabile) pe codul exact al tag-ului, prin `npm run canary:sources:prebuilt`, adica pe `dist`-ul deja construit de `check:full`.

## Licenta

MIT. Vezi `LICENSE`.
