# Context repo curat

Documentul descrie starea curenta a repo-ului dupa migrarea treptata din fisiere mari legacy spre module organizate pe functionalitate.

## Snapshot arhitectural curent

- Contextul runtime al comenzilor este impartit in patru sectiuni explicite: Discord, Mongo, surse si platforma. Selectoarele au contracte `Pick` inchise.
- Registry-ul de comenzi este declarativ prin `commandHandlerDescriptors`: fiecare intrare are ID stabil, domeniu si factory, iar duplicatele opresc boot-ul sau testele.
- Configuratia nu mai circula ca doua obiecte monolitice: `GuildSettings` si `RuntimeEnv` sunt compuse din contracte pe responsabilitati, iar schemele Mongo primesc numai `MongoModelEnv`.
- Incarcarea feed-urilor de update-uri si reduceri foloseste acelasi pipeline pentru fetch, persistenta snapshot, validare si fallback. Transformarea payload-ului si regulile de notificare raman in serviciul domeniului. Snapshot-urile cu itemi invalizi sunt respinse implicit (`reject-snapshot`), iar un rezultat partial se obtine doar prin optiunea explicita `drop-invalid`; un snapshot complet invalid nu este tratat ca feed gol.
- Operatiile administrative multi-document folosesc jurnalul cu stari `pending`, `leased`, `done`, owner unic, expirare si compare-and-set pe versiunea lease-ului. Executorii sunt idempotenti, iar auditul foloseste ID-ul operatiei pentru deduplicare.
- Outbox-ul persista `deliveryAcceptedAt` imediat dupa acceptarea livrarii Discord. Daca procesul cade inainte de istoric, markerul de deduplicare sau finalizare, reluarea completeaza numai persistenta si nu retrimite mesajul.
- Housekeeping foloseste `ScheduledTaskRunner` pentru non-overlap, abort si stare operationala observabila.
- Codul sursa si scripturile sunt ESM; exceptiile CommonJS descrise in sectiunile istorice de mai jos nu mai sunt valabile.

## Starea curenta

- Codul principal este in `src/`.
- `src/package.json`, `src/package-lock.json`, `src/.env.example` si `src/tsconfig.json` sunt fisierele active pentru build/test/runtime Node.
- Fisierele active sunt grupate pe functionalitati, nu duplicate la radacina.
- `src/features/command-router/` nu mai reprezinta arhitectura curenta.
- Codul fiecarei comenzi sta langa functia ei, in `src/features/<modul>/commands/` (de exemplu `anti-raid/commands/`, `youtube/commands/`), impreuna cu mesajele folosite doar de ea. `command-registry` este singurul care le aduna. Un modul nu importa niciodata din folderele `commands`: ce foloseste si functia, si comanda sta in modul. Regulile sunt verificate de `featureModuleDependencies.test.ts`, care cauta si cercuri separat pentru module si pentru comenzi.
- `fallbackInteractionHandler.ts` este doar fallback de final pentru interactiuni necunoscute sau ramase neacoperite.
- Invalidarea cache-ului setarilor guild este garantata la limita Mongo: middleware-ul `guildSchema` publica `GuildSettingsChanged` dupa scrierile reusite pe un guild, iar `guildSettings.ts` consuma evenimentul si elimina intrarea respectiva. Handler-ele nu mai au NICIO invalidare manuala (review nou, Mediu #16): singura cale de invalidare e evenimentul `GuildSettingsChanged` emis de middleware-ul post-query DUPA scrierea comisa (`publishChangedGuild`, exportat si testat unitar in `guildSettingsCache.test.ts`); ultimele apeluri manuale (securityInteractionHandler) au fost eliminate, iar `invalidateGuildCache` nu mai e expus stratului de comenzi prin `commandRuntimeDependencies` (ramane API intern infra, abonat la event bus). Scrierile runtime pe Guild trec exclusiv prin `updateOne`/`findOneAndUpdate`/`deleteOne` (acoperite de hook-uri); migratiile de boot folosesc colectia bruta inainte ca vreun cache sa fie populat.
- **Niciun modul din `src/features` nu ajunge inapoi la el insusi prin importuri**, nici direct, nici prin alte module (`featureModuleDependencies.test.ts`). Setarile stocate ale serverului sunt descrise in `guild-config`, iar trimiterea pe canal sta in `notification-delivery`; amandoua sunt module de baza. Un modul care leaga alte doua, ca resetarea sau jurnalul de operatii, are folderul lui.
- `notifications/index.ts` este wiring pentru job-uri; fiecare functie are modulul ei (`update-notifications`, `discount-notifications`, `price-alerts`, `daily-digest`, `dead-letters`, `notification-outbox`, `seen-items`, `subscriptions`), iar `featureModuleDependencies.test.ts` pica daca in `notifications` apare altceva decat legatura dintre ele. Wiring-ul central traieste in **module-factory pe domenii**: `outboxRuntimeFactory.ts` (`createOutboxServices`: outbox + history + dead-letter replay + `resolveOutboundChannel` + delivery + drain, plus `outboxSubscriptionFilter`/`createIsStillSubscribed`), `seenRuntimeFactory.ts` (`createSeenServices`), `updateNotificationRuntime.ts` (`createUpdateNotificationRuntime`), `discountNotificationRuntime.ts` (`createDiscountNotificationRuntime`), `priceAlertRuntime.ts` (alertele de pret, date reducerilor ca functie) si `youtubeNotificationRuntime.ts` (`createYouTubeNotificationRuntime`: source + repository + service). `NotificationsRuntimeDeps` (`notificationRuntimeContracts.ts`) aduna ce cere fiecare modul. `index.ts` e orchestrator subtire: `createNotificationDispatchServices` compune runtime-urile modulelor, iar `createNotificationRuntime` compune outbox + seen -> dispatch in ordinea dependentelor si intoarce acelasi API plat; installer-ul si exporturile statice raman neschimbate. Gardat de `registryClosedContracts.test.ts`.
- Rust/N-API este folosit doar pentru hot-path-uri pure, cu fallback TypeScript in `src/native/nativeCalls.ts`.
- Registrele de compunere (`commandRegistry`, `sourceRegistry`) folosesc importuri statice pentru module si contracte inchise la iesire (`RequiredCommandRegistry` fara index signature, `SourceRegistryApi` value-tipat); compozitia nu mai foloseste `as never`, `as unknown as` sau `LegacyInstallerTarget`. `commandRegistry` nu mai are mecanism de installers dinamici: compune explicit si **imutabil** prin factory-uri reale tipate (`createCommandCache`, `createCommandPresentation`, `createNotificationRuntime`, `createSlashCommandDefinitions`) intr-un `createAppServices` (fiecare zona prin **spread in obiecte noi**, fara `Object.assign(base, ...)` pe un singur obiect mutat; registrul public returnat e **`Object.freeze`-uit**), plus o **lista tipata `InteractionRoute[]`** (din `attachX.buildCommandHandler(ctx)`, impachetat de descriptor in ruta potrivita) rutata de `dispatchCommand` (loop `canHandle`/`handle`), cu guard-urile compuse ca **pipeline explicit de functii** in registry (admin guard exterior -> snooze guard -> `dispatchCommand`, aceeasi ordine ca inainte), construite prin `createAdminCommandGuard`/`createCommandSnoozeGuard` — fara instalare prin mutarea contextului (registrul NU mai scrie nimic inapoi in context dupa compunere: `handleInteraction`/`buildHelpEmbed` sunt functii locale intoarse direct in obiectul inghetat, fara garda `requireInstalled`); `commandSnoozeGuard` si `adminCommandRouterGuard` sunt factory-only (obiecte inghetate de functii, installer-ul legacy apelabil a fost sters). Registry-ul intoarce contractul inchis `RequiredCommandRegistry` verificat de `tsc`; `sourceRegistry` (`createSourceRegistry(deps: SourceRuntimeDeps): SourceRegistryApi`) nu mai are `SourceInstaller[]`/`defaultInstallers`/bucla dinamica si nici context progresiv — compune **explicit**: `createSourceRuntime(deps)` -> `attachHttpClient.buildFrom(runtime)` -> `createSteamSource({...})` -> `createUpdates({...})` -> `createDeals({...})`, fiecare fabrica primind un obiect literal cu dependintele enumerate, iar registrul returnat e un literal `Object.freeze`-uit cu tip de retur inchis. Boot-ul (`main.ts`/`bootstrap.ts`) si `commandRuntimeContext` folosesc importuri ESM statice (migrarea ESM completa — Faza A: sintaxa; Faza B: emit ESM real cu `module: "NodeNext"` + `type: "module"` + extensii `.js` pe importurile relative; require-urile lenese ramase merg prin `createRequire(import.meta.url)` si functioneaza pe Node >=22.12 prin require(esm)), deci `satisfies AppRuntimeDeps` verifica wiring-ul real; completitudinea registrului de surse e dovedita la compilare de tipul de retur inchis, deci `requireSourceValue` si `assertNoUndefinedExports` (garzile de runtime pe chei) nu mai exista. La fel, `mongoContext` compune acum prin **factory-return imutabil, complet ca `sourceRegistry`**: fiecare modul de strat (cele 4 din `shared/` + cele 9 din `infra/mongo/`) expune un `buildFrom(context)` care **intoarce** contributia, iar `attachX(target)` deleaga la el (`Object.assign(target, buildXFrom(target))`). `createMongoContext` porneste de la o **copie proaspata** (`{ ...baseContext }`) si compune prin **spread in obiecte noi** (`{ ...prev, ...attachX.buildFrom(prev) }`) in ordinea dependentelor (`logging -> ... -> fetchSnapshots`), fara mutatie pe un context partajat in timpul compunerii; exportul singleton e `Object.freeze`-uit. Ordinea garanteaza ca niciun `buildFrom` nu citeste un camp adaugat ulterior (fara forward-reference). Modulele Mongo/shared isi **pastreaza** adaptorul `attachX(target)` ca thin-wrapper fiindca e folosit si direct de scripturi/teste de integrare (`acquireDbLock`, `guildSettingsCache`); exceptie `models.ts`, trecut complet pe factory-only (`export = { buildFrom }`, R5 #3) — consumatorii lui directi (`check-db-indexes`, `outboxLoadBenchmark`, testele de integrare outbox/seen) apeleaza `buildFrom` si isi fac singuri `Object.assign` pe contextul propriu. Ce a disparut nu e adaptorul, ci **punga** de pe input-ul lui: target-ul fiecarui adaptor e o interfata declarata, nu `Deps & Record<string, unknown>`.
- TypeScript strict e activ **global** prin `strict: true` in `src/tsconfig.json` (migrarea incrementala s-a incheiat; fostul `tsconfig.strict.json` — un subset cu aceleasi flag-uri — a fost eliminat ca redundant, dubla doar timpul de typecheck).
- Tipurile dinamice trebuie modelate local.
- Documentatia istorica versionata a fost scoasa din cod; fisierele curente de documentatie raman sursa de adevar.
- Referinta completa de comenzi (`docs/Referinta Comenzi.md`) este **generata**, nu scrisa de mana: `renderCommandReferenceDoc` (`features/command-catalog/commandReferenceDoc.ts`) o produce din `COMMAND_CATALOG_HELP` — aceeasi sursa unica din care deriva `COMMAND_HELP_ENTRIES` folosit de `/help` — deci referinta din docs si ajutorul din Discord nu pot diverge. Regenerare: `npm run docs:commands`. Anti-drift: `npm run check:docs-commands` (`scripts/generate-command-reference.ts --check`, inclus in agregatul `npm run check` si in CI) regenereaza in memorie si esueaza daca fisierul comis nu mai corespunde catalogului (comparatie normalizata la CRLF); dublat de `commandReferenceDoc.test.ts` in suita. `docs/Comenzi Functionalitate.md` ramane explicatia narativa grupata pe functionalitate si linkuieste referinta generata.
- Fiecare propozitie din `COMMAND_CATALOG_HELP` este legata de testele care o dovedesc in `test/gates/commandClaimEvidence.ts`. Cand adaugi sau schimbi o descriere, adauga testul si trece titlul lui acolo; `commandClaimsHaveTests.test.ts` pica pana atunci. Gate-ul verifica existenta testului, nu si daca testul chiar dovedeste textul: asta ramane de verificat la review.
- Comentariile explicative din fisierele de cod au fost eliminate complet (zero exceptii). Daca un rationale trebuie pastrat, el sta in documentatie dupa subiect, nu langa implementare. Regula este aplicata automat de `scripts/check-no-comments.ts` (parte din `npm run check`, deci si in CI): scaneaza `.ts`/`.js`/`.rs` (parser TypeScript pentru TS/JS ca sa nu existe fals pozitive pe regex/URL; scanner cu ignorare de string-uri pentru Rust) si esueaza la orice comentariu; allowlist-ul de exceptii este gol.
  - **Scope: doar cod sursa runtime/test** (`.ts`/`.js`/`.rs`). Fisierele care nu sunt cod — workflow-uri GitHub Actions (`.yml`), `Dockerfile`, `Markdown`, `JSON` de config — NU intra sub regula si pot purta comentarii explicative (ex. comentariile care documenteaza gate-urile din `release.yml`/`ci.yml`). `checkedExtensions` din scanner enumera exact extensiile acoperite (`.ts`/`.js`/`.rs`), deci restul fisierelor nici nu sunt citite.
- Codul sursa nu foloseste constructii care slabesc tiparea (regula 2), aplicata automat de `scripts/check-no-weakening-types.ts` (parte din `npm run check`, deci si in CI): scaneaza `.ts`/`.js`, inclusiv `src/test`, pe **AST** si esueaza la `any`, `as never` sau dubla asertiune `as unknown as`. `unknown` nu e interzis. Exceptia regulii 2 pentru teste este reprezentata de un allowlist explicit de fisiere bug-catching, in prezent doar `src/test/gates/checkNoWeakeningTypes.test.ts`; restul testelor sunt scanate normal. Root-ul de scanare e calculat explicit din locatia scriptului (`path.resolve(__dirname, "..", "..")` = `src/`), nu din `process.cwd()`, iar matching-ul de allowlist/ignore accepta atat `test/...` cat si `src/test/...`, deci gate-ul da acelasi rezultat indiferent din ce director e rulat.
- **`any`-ul ascuns e zero, iar conversiile nedovedite pot doar sa scada** (`scripts/check-type-evidence.ts`, motorul in `scripts/typeEvidenceAnalysis.ts`). Verificarea pe AST vede doar ce e scris; un `any` intors de `JSON.parse`, de motivul unui `.catch` sau de `Object.entries` pe o interfata trece prin ea. Garda foloseste tipurile calculate de compilator si urmareste valoarea pana la locul unde e folosita. `shared/strictLibraryTypes.d.ts` schimba semnaturile bibliotecii standard ca acele functii sa dea `unknown`, deci eroarea apare deja la `tsc`. Pentru date din afara se folosesc cititorii din `shared/unknownValues.ts` (`isRecord`, `recordsIn`, `textOf`, `dateOrNull`, `memberOf`) sau un decodor propriu, de exemplu `raidSnapshotDecoder.ts`. `type-evidence-baseline.json` tine plafonul pe fisier pentru ce a ramas: garda pica si cand numarul creste, si cand plafonul a ramas mai sus decat codul.
- **Ce poate lipsi se vede in tip** (`src/tsconfig.json`). Peste tot codul, inclusiv in teste, `lista[i]` si `record[cheie]` au si varianta `undefined` (`noUncheckedIndexedAccess`), iar un camp `x?: T` nu primeste `undefined` decat daca tipul o spune (`exactOptionalPropertyTypes`). O lista se parcurge cu `for (const [index, item] of lista.entries())`, iar textul dinaintea unui separator se ia cu `firstPart` din `shared/firstPart.ts`. In teste, un element se ia cu `itemAt(lista, 0)`, iar un camp dintr-o tabela cu `entryAt(tabela, "nume")` (`test/itemAt.ts`): daca lipseste, testul pica spunand cate elemente sau ce campuri exista. Tot acolo sunt pornite `noImplicitReturns`, `noFallthroughCasesInSwitch` si `noImplicitOverride`. Garda de conversii respinge si un `object` sau `Record<string, unknown>` dat drept tip cu toate campurile optionale, precum si scrierile prin nume de camp calculat (`{ ...stare, [camp]: valoare }`, `Object.assign(tinta, { [camp]: valoare })`), pe care compilatorul le accepta fara sa le verifice.
- **O valoare nu se transforma direct in text sau numar cand poate lipsi ori nu i se stie forma** (`scripts/hiddenValueChecks.ts`, parte din `scripts/check-type-evidence.ts`, fara plafon). `String(x)`, `Number(x)`, `${x}`, `text + x` si `lista.map(String)` pica daca tipul contine `undefined`, `null`, `unknown` sau un obiect fara text propriu. In loc se folosesc cititorii din `shared/plainValues.ts`: `textFrom` da text gol cand lipseste, `numberFrom` da `NaN`, nu zero, iar `describeValue` spune in jurnal ce s-a primit. Pentru erori exista `errorMessage`. Testele folosesc `requiredText` si `requiredNumber` (`test/requiredValues.ts`), care pica atunci cand valoarea lipseste.
- **O operatie neasteptata isi trateaza eroarea.** Aceeasi garda pica la o promisiune pornita fara `await` si fara `.catch`, chiar scrisa cu `void`, la o functie async data unde raspunsul este ignorat si la un ascultator async fara `.catch`: o eroare neprinsa opreste tot botul. De obicei se scrie `.catch(failures.instead("operatie", undefined))`. Garda pica si cand se ignora un raspuns `unknown`, fiindca acela poate fi o promisiune: contractul spune `void` cand raspunsul nu conteaza, altfel raspunsul se asteapta. In teste, `callNow` (`test/callNow.ts`) apeleaza o metoda dupa nume si pica daca raspunde mai tarziu.
- **Cererile catre Mongo isi verifica numele de campuri.** Porturile folosesc `CollectionFilter`, `CollectionUpdate`, `CollectionDocument` si `CollectionProjection` (`shared/collectionQueries.ts`), pe baza listei din `shared/collectionFields.ts`; setarile serverului au tipurile lor in `guildDocumentWrites.ts`. Un camp nou se adauga in schema si in lista. Un drum calculat se scrie cu `storedField` (`shared/storedField.ts`). `collectionFieldsAreKnown.test.ts` compara lista cu schemele si pica la un port fara aceste tipuri, iar simularile de comenzi ruleaza Mongoose cu `strict: "throw"`.
- **Un document citit din baza are forma din schema.** Mongoose accepta orice tip i se cere de la `lean()`, deci tipul declarat in port este comparat cu schema in `test/mongo/storedDocuments.ts`: un camp inventat sau unul care poate fi gol si nu o spune nu compileaza. `storedDocumentsMatchSchemas.test.ts` pica la un tip nou care nu este in lista. Un camp `Mixed` ramane `unknown` si se decodeaza la citire.
- **Un obiect necunoscut se decodeaza inainte de a primi o forma.** TypeScript accepta un `Record<string, unknown>` acolo unde toate campurile sunt optionale, deci o valoare gresita trece nevazuta. Scrierile care intorc documentul serverului (`GuildReadWriteModel`) dau campuri necunoscute, citite cu `recordsIn`, `listOf`, `entriesOf`. `scripts/hiddenShapeChecks.ts` cauta forma aceasta si in adancime, iar plafonul este 0.
- **Doua id-uri necunoscute nu sunt egale.** Un id care poate lipsi se compara cu `sameKnownId` (`shared/knownIds.ts`); aceeasi pozitie a doua stari (`before.parentId` cu `after.parentId`) se compara direct. Verificarea este in `check:types-evidence`.
- **Un tabel scris in cod spune ce chei are.** `Record<string, X>` cu o valoare de rezerva ascunde o cheie uitata; foloseste `Record<ListaDeValori, X>`. Un tip nou de alerta se adauga in `shared/adminAlertKinds.ts` si primeste explicatia in `adminAlertContent.ts`; jocul sau membrul la care se refera merge in `subject`, nu in tip.
- **O operatie optionala nu se pierde pe drum.** Daca destinatarul stie sa foloseasca `reply?` sau `editReply?`, tipul valorii trimise trebuie sa spuna ca le are; altfel nepotrivirile dintre contracte raman ascunse. Verificarea este categoria „camp optional care se pierde pe drum” din `check:types-evidence` (`scripts/lostOptionChecks.ts`), care prinde si numele aproape identice.
- **Un id care lipseste ramane vizibil.** Un camp de tip id nu se inlocuieste cu text gol: `idIfKnown` il lasa `undefined`, iar `requiredId` opreste operatia spunand ce lipseste (`shared/knownIds.ts`). `missingIdsStayVisible.test.ts` pica la orice loc nou; cele ramase au motivul scris in test.
- **Contractele isi declara functiile ca proprietati**: `save: (id: string) => void`, nu `save(id: string): void`. TypeScript compara parametrii strict doar pentru prima forma; a doua accepta si o functie care cere mai mult decat primeste. Cand o functie are mai multe forme, proprietatea are un tip cu mai multe semnaturi. Gardat de `methodSignaturesAreStrict.test.ts`.
- **Nu exista un fisier de tipuri comun.** Fiecare tip se declara in modulul care il detine si se importa de acolo: configuratia in `config/configTypes.ts`, metricile in `app/health/metricsTypes.ts`, rate-limiterul in `app/health/rateLimitTypes.ts`, cron-ul in `app/scheduler/schedulerTypes.ts`, moneda si preturile in `shared/currencyTypes.ts`, `LoggerFunction`/`LogLevel` in `shared/logging.ts`, `ParseEnvNumber` in `shared/envNumberTypes.ts`, rolul procesului in `shared/botRole.ts`, rezultatul unei scrieri Mongo (`WriteCounts`) in `shared/persistenceOutcome.ts`, lacatele in `infra/mongo/locks.ts`. `domainTypesLocality.test.ts` pica daca un tip din lista are doi proprietari sau daca reapare la radacina un fisier comun de tipuri.
- Doua puncte de concurenta subtile din `scheduleRunner.ts` si `lockHeartbeat.ts`: (1) heartbeat-ul se re-armeaza doar cat timp token-ul lui este cel activ, altfel un tick aflat in zbor ar reinnoi un lock deja eliberat, care intre timp poate fi al altei instante. (2) `heartbeat.stop()` se apeleaza **inainte** de `releaseDbLock`. Orice refactor trebuie sa pastreze ordinea.
- CI (`ci.yml`) valideaza si MongoDB real (serviciu `mongo:7`, folosit de testul de integrare `outboxMongoIndex.integration.test.ts` care verifica indexul unic sparse pe `notificationOutbox.dedupeKey`) si Rust (`cargo clippy --workspace --all-targets -- -D warnings` + `cargo test -p discord_patch_bot_logic` pe crate-ul pur, pe langa compilarea prin `napi build`).
- **Pachetele apt native se cache-uiesc ca arhive `.deb`.** Cele 14 pachete (cmake, clang, libclang-dev si headerele de compresie) insumeaza ~48 MB, iar mirror-ul Azure e inegal: masurat pe acelasi job, instalarea a durat 23s cand a mers bine, dar `cmake` a luat 89s si `libclang-dev` a blocat 3,5 minute intr-o rulare care a **expirat la timeout-ul de 6 minute si a picat CI-ul** — nu din cauza codului. Arhivele descarcate se pastreaza intr-un cache cu cheia derivata din `native-apt-packages.txt`, iar la hit `apt-get install` le gaseste in `/var/cache/apt/archives` si nu mai descarca nimic. Lista de pachete traieste in acel fisier, nu inline in fiecare workflow, ca `ci.yml` si `native-sanitizers.yml` sa nu divearga de cheia de cache. Salvarea foloseste `actions/cache/restore` plus un `actions/cache/save` conditionat pe main — `actions/cache` salveaza automat la finalul jobului, deci pe un PR fiecare branch si-ar fi scris propria copie, exact scurgerea de mai jos. Timeout-ul a crescut la 10 minute ca plasa pentru cazul in care cache-ul lipseste si mirror-ul e lent. Doua capcane, amandoua platite in CI si acum gardate: (1) **lista se citeste cu o cale ancorata la radacina repo** (`"$GITHUB_WORKSPACE/.github/workflows/native-apt-packages.txt"`), fiindca joburile au `defaults.run.working-directory: src` — `hashFiles()` si `path:` se rezolva din radacina, dar comenzile de shell mostenesc directorul jobului, deci forma relativa a picat cu `No such file or directory`, verificat de `workflowRootPathAnchoring.test.ts` pentru orice director care exista doar in radacina; (2) **instalarea trece `-o APT::Keep-Downloaded-Packages=true`**, fiindca apt sterge implicit arhivele dupa instalare — fara optiune, pasul care copiaza in `~/apt-archives` ar fi salvat un cache gol si fiecare rulare ar fi descarcat din nou tot, fara niciun semnal ca ceva e in neregula; pasul afiseaza acum si cate arhive au ramas, iar `cacheQuotaPolicy` cere optiunea in orice workflow care cache-uieste pachete apt.

- **Pe `main`, fiecare commit isi termina rularea de CI.** Grupul de concurenta al `ci.yml`, `codeql.yml` si `windows-native.yml` e `github.sha` pe push si `github.ref` pe PR (`windows-native.yml` nu ruleaza pe PR, deci are direct `github.sha`). Cu grupul pe ramura, GitHub tinea o singura rulare in asteptare: la trei merge-uri la rand, rularile din mijloc erau anulate, iar badge-ul CI din README (care arata ultima rulare incheiata pe `main`) aparea "failing" desi niciun test nu picase. Pe PR-uri, un push nou anuleaza in continuare rularea veche. Ramura `github.ref` nu e niciodata sir gol, deci capcana `&& '' ||` de mai jos nu se aplica. Gardat de `workflowMainConcurrency.test.ts`.
- **Cache-urile de CI scriu doar de pe `main`, ca sa nu manance cota repo-ului.** Cota Actions e 10 GB, iar peste ea GitHub evacueaza LRU — adica exact layerele Docker si `target/`-ul cargo de care are nevoie rularea urmatoare. Doua scurgeri au dus repo-ul la 11,4 GB si au facut build-ul de container sa dureze 6 minute in loc de ~1: `docker/build-push-action` cu `cache-to: type=gha,mode=max` salveaza fiecare layer intermediar ca intrare separata, iar **fiecare PR isi scria propriul scope** (`refs/pull/N/merge`), o copie integrala a aceluiasi set (678 de intrari, 6,8 GB); iar `Swatinem/rust-cache` salva de pe orice branch o intrare de ~400 MB (14 copii, 4,2 GB). Acum `cache-to` din `container-scan.yml` e activ doar pe evenimente non-PR, iar `rust-cache` are `save-if: main`. **Citirea ramane deschisa tuturor branch-urilor**, iar `main` reimprospateaza intrarile: `ci.yml` la fiecare push pe main, `container-scan.yml` la fiecare push care atinge `Dockerfile`, lock-ul de dependinte sau `src/native/**` — adica fix intrarile care invalideaza cache-ul. Complementar, `cache-cleanup.yml` sterge intrarile unui PR cand acesta se inchide, ca sa nu se mai adune (masurat inainte de fix: 624 de intrari ramase de la PR-uri deja inchise = 5,3 GB, jumatate din cota). **Conditia de `cache-to` se scrie cu negatia pe prima pozitie.** Forma `este_PR && '' || valoare` pare sa opreasca exportul din PR-uri, dar in expresiile GitHub sirul gol e falsy, deci `||` cade mereu pe ramura de export: masurat, PR-urile scriau in continuare cache (3,03 GB, 31% din cota, si build-uri de 7-8 minute in loc de ~1m45s). Gate-ul `cacheQuotaPolicy` **evalueaza** acum expresia in loc sa caute un sir in ea — cele doua forme contin aceeasi comparatie si se comporta invers, deci o verificare textuala nu le distinge. **Curatarea la inchidere mai pierde o cursa**: evenimentul `closed` porneste imediat, dar o rulare de `container-scan` inca in derulare exporta cache dupa ce stergerea a terminat (masurat pe PR #971: inchis la 17:35:08, 24 de intrari buildkit aparute la 17:36:22). Trecerea saptamanala `sweep` din acelasi workflow sterge ramasitele PR-urilor deja inchise, indiferent cine a castigat cursa.
- Codul runtime nu mai foloseste abrevierea legacy pentru context; modulele de compatibilitate folosesc `target` pentru atasare si `deps` pentru factory-uri. Migrarea factory-urilor este incheiata: logica modulelor este expusa prin `createX(deps: XDeps): XApi` cu dependinte explicite, iar acolo unde mai exista, `attachX(target)` e doar adaptor subtire (`Object.assign(target, createX(...))`) cu target tipat printr-o interfata declarata, nu printr-o punga de chei. Tiparul factory este aplicat la `sources/steam`, `sources/deals`, `sources/updates`, `command-presentation` si `infra/http/client.ts`; **trei module au trecut complet pe factory-only, fara nicio forma de atasare pe target** (review R5 #3): `features/notifications/index` (exporta `{ createNotificationRuntime, createIsStillSubscribed, outboxSubscriptionFilter }`), `features/command-cache/commandCache` (exporta `{ createCommandCache, computeMissingChannelPerms, formatMissingChannelPerms }`) si `infra/mongo/models` (exporta `{ buildFrom }`); consumatorii lor (commandRegistry, mongoContext, testele e2e, `check-db-indexes`, testele de integrare Mongo) compun explicit prin factory/`buildFrom`, gardat de `commandInstallerTargetContracts.test.ts`; contractele de boot din `appRuntime` folosesc tipuri explicite (`CommandRuntime`, `ScraperRuntime`, `ActiveLocks`), iar factory-urile centrale din boot wiring (`createCronController`, `createOutboxWorker`, `createHttpServer`, `createHousekeeping`, `registerDiscordEvents`/`registerMongoEvents`, `createShutdownController`) primesc tipurile reale de deps exportate de modulele lor, cu `env` complet `RuntimeEnv` (gard compile-time in `appRuntimeTypedDeps.test.ts`). `SourceRegistryApi` si `MongoContext` sunt value-tipate, iar `sources/sourceApis.ts` expune tipurile reale ale API-urilor de surse. Coalescing-ul inflight (`createSharedRequests`) traieste in closure-ul fiecarei instante de factory, deci instantele cu deps diferite nu impart promisiuni. La nivel de modul raman doar valori derivate si starea addon-ului nativ, declarate cu motiv in `moduleStateIsDeclared.test.ts`; testul pica la orice alta lista scrisa in timpul rularii. Singurele `[key: string]: unknown` ramase sunt intentionate si tin de **date**, nu de wiring: tipuri de payload dinamic, schema Mongo si documentele `lean()` (`GuildSettings & Record<string, unknown>` in `infra/mongo/guildSettings.ts`, unde campurile vechi trebuie sa treaca prin cod fara sa fie declarate). Niciun target de installer nu mai e `Deps & Record<string, unknown>`: adaptoarele ramase primesc interfete declarate. Ambele registre (`commandRegistry`, `sourceRegistry`) intorc contracte inchise compuse explicit (`RequiredCommandRegistry`, `SourceRegistryApi`), nu bag-uri de wiring.
- Testele din `src/test` nu mai folosesc abrevieri legacy de context sau tipuri wildcard nesigure; mock-urile Discord/Mongo/HTTP folosesc shape-uri locale si `unknown` pentru cazuri intentionat invalide. Testele sunt organizate pe domenii (review impact-mare #12): subfoldere (`commands/`, `app/`, `sources/`, `notifications/`, `outbox/`, `gates/`, `mongo/`, `youtube/`, `security/`, `native/`, `game-info/`, `moderation/`), kiturile partajate (`*TestKit.ts`) si `fixtures/` la radacina, iar putinele teste cross-cutting raman flat; scripturile npm folosesc globuri recursive in ghilimele (`"dist/test/**/*.test.js"`). Apelurile inregistrate de fake-uri (filtre, update-uri, payload-uri) se citesc prin `valueAt(valoare, ...cale)` din `test/recordedValuePath.ts`, care merge prin `unknown` cu verificare, nu prin conversii `as`; literalele din pipeline-urile Mongo se decodeaza cu `appendedLiteral`, `futureReleaseEntryOf` si `priceAlertRuleOf` din `test/pipelineLiteralTestKit.ts`. Singura conversie permisa in teste e granita numita din `test/moduleContextStub.ts`: `moduleContext<T>()` pentru un context partial si `everyKeyContext<T>(valueFor)` pentru contextele in care orice cheie trebuie sa existe (singurul `Proxy` din teste). Restul fake-urilor se construiesc pe contractele reale: `mongoModelsTestKit.ts` (modelele Mongoose reale, cu override-uri de env), `slashDefinitionsTestKit.ts` (definitiile slash construite cu discord.js real), `outboxJobTestKit.ts` (decodor de job outbox care valideaza `kind`), `httpClientTestKit.ts`, `configBackupTestKit.ts`, `packageJsonTestKit.ts` (`scripts` din `package.json` decodate), `runtimeEnvTestKit.ts`, `lifecycleClientTestKit.ts`, `notificationRuntimeTestKit.ts`, `inMemoryGuildStoreTestKit.ts`, iar in `typedTestBuilders.ts` `idleInteractionMessage`, `modalCustomIdOf` si `unusedCircuitBreakerStore`. Exporturile din scripturile `.js` incarcate dinamic se citesc cu `stringPredicateExport` din `test/dynamicImport.ts`, iar `process.exit` se inlocuieste cu `mock.method`.
- `src/test/commandSimulation/` ruleaza toate comenzile cu discord.js si MongoDB reale. `simulatedDiscordApi.ts` raspunde la cererile REST si verifica limitele Discord, `simulatedGuild.ts` tine starea serverului, `recordedStores.integration.test.ts` da intrebarile din `liveAnswers.ts` pe raspunsurile adevarate ale magazinelor, inregistrate cu `npm run record:stores`, `simulatedSources.ts` inlocuieste sursele externe, iar `optionValues.ts` alege valorile optiunilor. O comanda noua este rulata automat; daca are nevoie de o valoare anume, se adauga in `optionValues.ts`. O cerere Discord care nu este simulata pica testul, deci ruta ei se adauga in `simulatedDiscordApi.ts`. Protectiile ruleaza tot acolo: `simulatedStructure.ts` este singurul loc care schimba roluri, canale, membri si webhook-uri, cu autor, Audit Log si evenimente; imita si ce face Discord singur (renumerotarea vecinilor, rolul unui bot). `simulatedProtections.ts` porneste protectiile reale cu timpul accelerat, iar `randomStructureChanges.ts` face schimbarile la intamplare si verifica cine a fost sanctionat si ce a ramas. O schimbare noua se adauga in lista `changes`.
- `randomRaids.ts` (din acelasi folder) simuleaza raiduri intregi: atacatori cu rol de administrator, spam, schimbari facute de owner si de oameni nevinovati, reporniri si opriri ale botului in mijlocul restaurarii. Dupa fiecare raid compara serverul cu cel de dinainte. `RANDOM_RAIDS_SEED` si `RANDOM_RAIDS_COUNT` aleg samanta si numarul de raiduri.
- `stoppedCommands.integration.test.ts` (din acelasi folder) opreste brusc botul in mijlocul comenzilor: `/lock-channel` si `/unlock-channel` dupa fiecare pas, restul la intamplare. Dupa repornire, Discord si baza de date trebuie sa spuna acelasi lucru, iar comanda sa mearga din nou. `randomSanctions.ts` face la fel pentru sanctiuni. `STOPPED_COMMANDS_SEED` alege samanta.
- `randomSanctions.ts` (din acelasi folder) da sanctiuni, le contesta, le lasa sa expire si aduce membrii inapoi, la intamplare. Dupa fiecare actiune compara Discord, listele si ban-urile cu un model propriu; a doua rulare intrerupe baza de date sau Discord la mijlocul comenzii si cere starea veche sau cea noua, nu una pe jumatate. `RANDOM_SANCTIONS_SEED` si `RANDOM_SANCTIONS_ACTIONS` aleg samanta si numarul de actiuni.
- **De ce nu exista un fisier comun de tipuri la radacina.** Nu ar costa nimic la rulare, dar ar ascunde dependinte: un modul care ia `DealInfo` din el nu mai arata ca depinde de `sources`, iar `check-layer-imports` nu avea ce sa vada. Ultima incalcare ascunsa era `domain/deals/filtersCore.ts`, un strat pur care folosea contracte din `features` si `sources`. Acum filtrul cere doar campurile pe care le citeste (`DealFilterFields`, `DealFilterRules` din `domain/deals/dealFilterTypes.ts`), iar normalizarea cozilor de notificari sta langa notificari, in `features/notification-cycle/pendingQueueNormalization.ts`.
- **CI ruleaza doua joburi in paralel, cu un singur check agregat** (review nou, P2 #15). Jobul `gates` e rapid si **fara Rust**: checkout, Node, `npm ci`, `build:ts`, gate-uri structurale + lint. Jobul `check` ramane cel complet (Rust, MongoDB, teste, benchmark, e2e). `ci` depinde de ambele, are `if: always()` si iese cu 1 daca oricare a picat — fara `always()`, un dependinte esuat ar face agregatorul `skipped`, iar protectia de branch ar vedea o stare care nu e nici succes, nici esec. Impartirea NU e o taiere in doua a jobului existent, si masuratoarea explica de ce: pe un run reusit, pasii scumpi sunt restaurarea cache-ului Rust (96s) si `apt-get` pentru librariile C (34s), nu verificarile in sine (37s `check` + 28s clippy). Doua joburi care ar avea amandoua nevoie de Rust ar plati de doua ori acele 130s ca sa castige cateva zeci de secunde. Jobul `gates` castiga tocmai fiindca nu are nevoie de ele — verificat ca gate-urile trec cu addon-ul nativ mutat din arbore. Gardat de `ciJobTopology.test.ts`.
- **Fiecare job isi declara `timeout-minutes`, iar instalarea de pachete nu mai poate astepta la infinit.** Un `apt-get` a ramas blocat 12 minute pe pasul de librarii C (normal ~15s): asteapta implicit la nesfarsit dupa lock-ul dpkg tinut de `unattended-upgrades`, iar fara timeout de job limita reala era cea implicita de 6 ore — PR-ul ramanea agatat in loc sa pice si sa poata fi reluat. Toate joburile din cele 12 workflow-uri au acum un plafon (5-45 de minute, dupa durata masurata), iar pasul de apt are timeout propriu de 6 minute, opreste `apt-daily`/`unattended-upgrades`, foloseste `-o DPkg::Lock::Timeout=120` si reia de trei ori. Gardat de `workflowJobTimeouts.test.ts`. Tot acolo se verifica si ca niciun workflow declansat de `pull_request` nu filtreaza dupa branch-ul tinta: `branches: [main]` sub `pull_request:` insemna ca un PR stivuit peste alt PR primea 3 check-uri in loc de 9, fara niciun semn ca lipseste ceva.
- Helper-ele de test si variabilele de wiring trebuie numite explicit, de exemplu `makeContext`, `runtimeContext` si `validationContext`.

## Structura logica

```text
src/
  app/
    main.ts
    appRuntime.ts
    runtime/
      bootSequence.ts
      runtimeSchedulers.ts
      runtimeServices.ts
    health/
      metrics.ts
      metricsTypes.ts
      rateLimit.ts
      rateLimitTypes.ts
    lifecycle/
      events.ts
      gatewayEvents/
    scheduler/
      cron.ts
      schedulerTypes.ts
  config/
    configLoader.ts
    configValidator.ts
    configTypes.ts
  domain/
    deals/
      filtersCore.ts
      priceAlertMatching.ts
  features/
    admin-records/
      adminRecordsTypes.ts
    command-cache/
      commandCache.ts
      runtimeLimits.ts
      commandCaches.ts
      cachedDeals.ts
      userCooldowns.ts
      channelPermissionChecks.ts
      userErrorFormatting.ts
    command-definitions/
      slashCommandDefinitions.ts
      slashDefinitionTools.ts
      coreCommandDefinitions.ts
      adminCommandDefinitions.ts
      notificationCommandDefinitions.ts
      dealsCommandDefinitions.ts
      gameInfoCommandDefinitions.ts
      youtubeCommandDefinitions.ts
    <modul>/commands/        # comenzile modulului, langa functia lor
    command-catalog/
      commandCatalog.ts
      commandCatalogTypes.ts
      coreCatalog.ts
      gameInfoCatalog.ts
      notificationsCatalog.ts
      youtubeCatalog.ts
      adminCatalog.ts
      commandReferenceDoc.ts
    command-presentation/
      commandPresentation.ts
      presentationContracts.ts
      interactionReplyHelpers.ts
      notificationEmbeds.ts
      paginationControls.ts
      gameLookupCache.ts
      gameStatusEmbeds.ts
    command-registry/
    command-routing/
      commandHandler.ts
      buttonIds.ts
      commandMatch.ts
    config-backup/
    config-reset/
    dlc/
      dlcNotificationService.ts
    future-release/
    operation-journal/
    notification-delivery/
      announcements.ts
      channelLoss.ts
      interruptedActivations.ts
      outboundChannel.ts
      outboxTypes.ts
    command-runtime/
    command-snooze/
    admin-alerts/
    admin-access/
    account-security/
    ad-protection/
    anti-raid/
    approval-requests/
    channel-lock/
    mass-moderation/
    moderation-guard/
    permission-delegation/
    protected-resources/
    protection-settings/
    security-alerts/
    security-overview/
    server-structure/
    threat-inspection/
    webhook-guard/
    dead-letters/
      deadLetter.ts
      deadLetterRepository.ts
      notificationFailurePolicy.ts
    notification-outbox/
      notificationOutbox.ts
      outboxDedupe.ts
      outboxDeliveryFinalizer.ts
      outboxRepository.ts
      outboxRuntimeFactory.ts
      outboxStateMachine.ts
    subscriptions/
      subscriptionChannelLoss.ts
      subscriptionService.ts
      subscriptionStateRepository.ts
    seen-items/
      seenRepository.ts
      seenRuntimeFactory.ts
    notification-cycle/
      notificationBatchExecutor.ts
      notificationCycle.ts
      notificationCycleRepository.ts
    notification-templates/
    update-notifications/
    discount-notifications/
    price-alerts/
    daily-digest/
    notifications/
      index.ts
      notificationPeriodicChecks.ts
      notificationRuntimeContracts.ts
    youtube/
      youtubeDeliveryPolicy.ts
      youtubeNotificationService.ts
      youtubeRepository.ts
      youtubeVideoFilters.ts
  infra/
    http/
    mongo/
      models.ts
      guildNotificationSchemas.ts
      guildYoutubeSchemas.ts
      guildAdminRecordSchemas.ts
      auditLogSchemas.ts
      configBackupSchemas.ts
      suggestedCommandSchemas.ts
      youtubeErrorLogSchemas.ts
      operationalSchemas.ts
      seenSchemas.ts
      outboxSchemas.ts
      migrations.ts
      migrations/
        migrationTypes.ts
        registry.ts
        m1_addEnabledStores.ts … m26_finishMovingSettingsOutOfGuilds.ts
  native/
    nativeCalls.ts
    nativeAddon.ts
    typescriptFallbacks.ts
    nativeFallbackMetrics.ts
    src/lib.rs
    core/src/
      lib.rs
      text.rs
      hashing.rs
      updates.rs
      listing_rank.rs
  shared/
  sources/
    deals/
      index.ts
      dealHelpers.ts
      steamDeals.ts
      epicDeals.ts
      dealEnrichment.ts
    steam/
    updates/
      index.ts
      updatesContracts.ts
      updatesSourceDispatch.ts
      updatesCircuitBreaker.ts
      updatesFetchOrchestrator.ts
      updateHelpers.ts
      steamUpdates.ts
      listingUpdates.ts
      driverUpdates.ts
      platformUpdates.ts
    sourceRegistry.ts
    sourceTypes.ts
  test/
```

## Comenzi si interactiuni

Routing-ul interactiunilor e compus de `commandRegistry` ca o **lista tipata `InteractionRoute[]`**: fiecare handler expune `buildCommandHandler(ctx): CommandHandler<Port>` (`{ canHandle, handle }`, unde `canHandle(unknown): boolean` doar decide cine raspunde), iar descriptorul il impacheteaza intr-o ruta (`chatInputRoute` / `chatInputOrButtonRoute` / `autocompleteRoute` / `anyInteractionRoute` din `commandHandler.ts`) care ingusteaza `Interaction` din discord.js cu garzile bibliotecii (`isChatInputCommand()`, `isButton()`, `isAutocomplete()`). Ruta cere un `CommandHandler<ChatInputCommandInteraction>` (etc.), iar `handle` e proprietate, deci contravarianta stricta: `tsc` dovedeste ca portul fiecarui handler accepta obiectul real, fara niciun predicat `x is T` scris de mana. `dispatchCommand` itereaza lista si deleaga la primul `canHandle` adevarat (fallback-ul, mereu `canHandle: () => true`, e ultimul). Comenzile admin (`start`/`stop`/`set`/`watchlist`/`snooze`/`unsnooze`/`backup`/`bot-log`/`server-log`/`outbox`/`health`/`config`/`reset-config`/`admin-alerts`/`price-alert`/`future-release`/`maintenance`/`sources`/`youtube`/`admin-command-access`/`delete`) trec intai printr-un pre-check `requireGuildAdmin`, care accepta implicit `Administrator`, apoi regula dedicata comenzii din `adminCommandAccessByCommand`, apoi fallback-ul global `adminCommandAccess` configurat de owner, apoi codul global de acces introdus prin modal ephemeral si scrie rezultatul in colectia `guildAuditLogs`; comenzile sensibile pot cere si user ID in `BOT_SENSITIVE_USER_IDS`. Scope-ul dedicat pentru perechile `start`/`stop` este comun pe modul, deci `/start player-count` si `/stop player-count` citesc aceeasi regula. Apoi `commandSnoozeGuard` blocheaza comenzile puse temporar pe pauza inainte de `dispatchCommand`. `handleInteraction`-ul exportat de registru (= pre-check admin + snooze guard + `dispatchCommand`) e punctul de intrare folosit de `app/lifecycle/events.ts`. Nu mai exista un lant de `attachX` care impacheteaza `handleInteraction`. Logica concreta sta in handler-e dedicate:

- `simpleCommandsHandler.ts` - comenzi simple precum ping/games;
- `helpInteractionHandler.ts` - paginare si continut pentru help;
- `subscriptionNotificationHandlers.ts` - start/stop pentru update-uri, reduceri, player-count si configurarea canalului DLC;
- `gameFilterHandlers.ts` - filtre si validari pentru jocuri, inclusiv `/set games` si `/watchlist`;
- `rolePingHandlers.ts` - roluri pentru ping-uri;
- `setInteractionHandler.ts` - subcomenzile directe ramase din `/set`; construirea planului de update per subcomanda e delegata modulului pur `setUpdatePlan.ts`;
- `setUpdatePlan.ts` - functie pura `buildSetUpdatePlan` care valideaza si mapeaza fiecare subcomanda `/set` la un `SetUpdatePlan` (`preferences`/`discountFilters`/`confirmMsg`/`refused`), fara acces la Mongo/Discord;
- `configInteractionHandler.ts` - `/config`, sumarul setarilor curente ale serverului intr-un embed ephemeral pentru admini; construirea embed-ului e delegata modulului pur `configView.ts`;
- `configView.ts` - functie pura `buildConfigEmbed` care compune embed-ul `/config` (+ helpere + tipul `ConfigEmbed`), fara acces la Mongo/Discord;
- `guildConfigurationAdminHandler.ts` - `/reset-config` si `/admin-alerts`, cu confirmare explicita la reset si verificarea permisiunilor canalului administrativ;
- `adminCommandAccessHandler.ts` - `/set admin-command-access`, `/admin-command-access list` si `/delete admin-command-access`, owner-only, pentru rol exact sau rol egal/mai-mare care poate folosi comenzi admin global sau doar pe o comanda/pachet, pe langa `Administrator` si codul global de acces; perechile `start`/`stop` pentru acelasi modul se normalizeaza la acelasi scope; formatarea mesajelor si normalizarea modului sunt delegate modulului pur `adminCommandAccessViews.ts`;
- `adminCommandAccessViews.ts` - functii pure de prezentare/normalizare pentru accesul admin (`formatCurrentAccess`/`formatAccessList`/`formatScopedAccess` — inclusiv avertismentul de reguli in conflict si fallback-ul global — plus `labelMode`/`normalizeMode` si tipurile `AdminAccessMode`/`GuildAdminAccessDoc`), fara acces la Mongo/Discord;
- `priceAlertInteractionHandler.ts` - `/add price-alert`, `/remove price-alert` si `/price-alert list`, persistenta regulilor joc+prag+valuta si autocomplete pentru joc;
- `backupInteractionHandler.ts` - `/add backup` si `/backup list/preview/load/delete`, backup-uri ale configuratiei botului pentru server, stocate in colectia dedicata `guildConfigBackups` (un backup per nume per guild, cap de 20 cu evictia celor mai vechi), confirmare la load/delete si audit server la schimbari; randarea textelor e delegata modulului pur `backupViews.ts`;
- `backupViews.ts` - functii pure de randare pentru `/backup` (`renderBackupList`/`renderBackupPreview`), fara acces la Mongo/Discord;
- `auditLogInteractionHandler.ts` - `/bot-log recent/older` si `/server-log recent/older`, citire audit admin (`kind: "bot"`) si audit server (`kind: "server"`) din colectia dedicata `guildAuditLogs`;
- `priceCheckInteractionHandler.ts` - `/price-check`, compara pretul Steam cu sursele externe de reduceri deja folosite de bot; comparatia de titluri si construirea embed-ului sunt delegate modulului pur `priceCheckComparison.ts`;
- `priceCheckComparison.ts` - functii pure pentru `/price-check` (`findComparableDeals`/`buildPriceCheckEmbed` + helpere + tipul `SteamPriceData`), fara acces la retea/DI;
- `dealScoreInteractionHandler.ts` - `/deal-score`, scor 1-10 pentru oferte active pe baza reducerii, pretului, semnalelor de calitate/popularitate si magazinului;
- `suggestCommandInteractionHandler.ts` - `/add suggestion` si `/suggest-command list/delete`, propuneri publice de comenzi stocate in colectia dedicata `guildSuggestedCommands` (o sugestie per nume per guild, cap de 100 cu evictia celor mai vechi) si administrare runtime;
- `watchlistGameSuggestionHandler.ts` - `/watchlist-game add/list/delete`, propuneri publice de jocuri pentru watchlist si stergere admin runtime;
- `futureReleaseInteractionHandler.ts` - `/future-release add/list/delete/start/stop`, lista de maxim 20 jocuri viitoare si canalul pentru notificari future-release;
- `maintenanceInteractionHandler.ts` - `/maintenance`, sumar operational pentru surse, outbox, dead-letter, backup-uri, canale si module active;
- `snoozeInteractionHandler.ts` - `/snooze` si `/unsnooze`, cu comanda tinta validata prin catalogul `/help command`;
- `latestInteractionHandler.ts` - `/latest`;
- `dlcInteractionHandler.ts` - `/dlc`; parsarea paginii de magazin Steam e delegata modulului pur `sources/steam/steamDlcPage.ts`;
- `sources/steam/steamDlcPage.ts` - functii pure de parsare a paginii Steam (`dlcPageHasAgeGate`/`parseDlcRows`/`dlcPageLooksLikeStorePage`) pe baza unui `CheerioAPI`, fara retea/DI;
- `statusInteractionHandler.ts` - `/status game` si `/status watchlist`, cu stari explicite, izolare per sursa si paginare;
- `sourcesStatusHandler.ts` - `/sources status`, sumarul ultimelor snapshot-uri persistate pentru sursele externe; construirea embed-ului e delegata modulului pur `sourcesStatusView.ts`;
- `sourcesStatusView.ts` - functii pure care transforma snapshot-urile, ultimul raspuns al fiecarei surse (`sources/sourceActivity.ts`) + sumarul de sanatate al surselor in embed-ul de status (`buildSourcesStatusEmbed` + helpere + tipuri), fara acces la Mongo/Discord;
- `youtubeInteractionHandler.ts` - comenzile `/youtube` ramase: abonare, canal principal, rute, filtre, status si curatarea erorilor;
- `reportInteractionHandler.ts` - formularele separate pentru bug-uri si reclamatii, plus listare/stergere admin pe colectii distincte;
- `gameOverviewInteractionHandler.ts` - agregarea best-effort pentru `/game overview`;
- `playerCountAnalyticsHandler.ts` - trend, milestone, gainers si peak-time din istoricul player-count;
- `templateAndNotificationPreviewHandler.ts` - administrarea unificata a template-urilor si preview fara efecte secundare;
- `watchlistCoverageAndAliasHandler.ts` - acoperirea surselor din watchlist si aliasurile locale serverului;
- `autocompleteInteractionHandler.ts` - autocomplete pentru optiuni (rutare + scoring de referinta + predicatul `acceptsGameOption`); construirea pool-urilor de alegeri care citesc setarile guild-ului e delegata factory-ului `autocompleteChoiceBuilders.ts`;
- `autocompleteChoiceBuilders.ts` - factory `createAutocompleteChoiceBuilders({ logger, getGuildSettings })` cu cele cinci constructoare de alegeri dependente de setarile guild-ului (set-games remove pool, price-alert remove pool, canale/rute/cuvinte-titlu YouTube), best-effort cu fallback la eroare;
- `fallbackInteractionHandler.ts` - fallback de final.

Fiecare handler primeste dependinte explicite si tipate (factory `createX(deps)`) si expune `buildCommandHandler(ctx): CommandHandler<Port>`; `commandRegistry` le aseaza, impachetate in rute, intr-o **lista tipata `InteractionRoute[]`** rutata de `dispatchCommand` — primul handler cu `canHandle` adevarat trateaza comanda, fallback-ul (mereu `canHandle: () => true`) e ultimul. `canHandle` compara numele comenzii prin `isCommand(interaction, "cale")`, cu calea verificata la compilare fata de catalog; intoarce `boolean`, nu e predicat de tip.

## Notificari

Zona de notificari este impartita astfel:

- `index.ts` instaleaza job-urile si conecteaza serviciile la runtime;
- `updateNotificationService.ts` construieste si trimite notificarile pentru update-uri;
- `discountNotificationService.ts` construieste si trimite notificarile pentru reduceri;
- `priceAlertService.ts` evalueaza regulile de pret peste aceleasi seturi de oferte grupate pe valuta, revendica atomic trecerea sub prag, trimite embed-ul pe canalul de reduceri si rearmeaza regula dupa revenirea pretului peste prag;
- `sources/youtube/youtubeSource.ts` rezolva link/handle/channel ID, citeste feed-ul Atom oficial si extrage metadatele necesare filtrelor Shorts/live/premiere/durata;
- `features/youtube/youtubeRepository.ts` gestioneaza baseline-ul mai vechi de o luna, claim/rollback atomic in `guildSeenYoutube`, starea ultimei verificari si rutele invalide; jurnalul de erori YouTube traieste in colectia dedicata `guildYoutubeErrors` prin `youtubeErrorsRepository.ts` (cap 20 per guild cu evictia celor mai vechi, listare/numarare descrescatoare, golire la `clear-errors` si `/reset-config`);
- `features/youtube/youtubeDeliveryPolicy.ts` centralizeaza fereastra recenta, sablonul, filtrul de titlu, rutele si loturile de livrare;
- `features/youtube/youtubeNotificationService.ts` grupeaza abonamentele dupa channel ID, face un singur fetch per canal pe ciclu si livreaza automat sau manual prin aceleasi filtre si rute;
- `outboundChannel.ts` rezolva canalul Discord de trimitere;
- `seenRepository.ts` gestioneaza deduplicarea (`canAnnounce*` / `seedSeen*`) pentru update-uri si reduceri. YouTube foloseste acelasi model operational prin `youtubeRepository.ts`. Marcajul se scrie dupa ce noutatea a ajuns in coada (vezi `announcements.ts`). Oprirea unui modul al carui canal a disparut trece prin `channelLoss.ts`. Starea `seen` traieste exclusiv in colectii dedicate: `guildSeenDiscounts` (index unic `{ guildId, dealHash }`), `guildSeenUpdates` (index unic `{ guildId, gameKey, updateId }`) si `guildSeenYoutube` (index unic `{ guildId, channelId, videoId }`). Campurile vechi `seen` / `seenDiscounts` de pe documentul guild au fost eliminate complet din schema. Marcajul nu scrie pe documentul guild-ului: abonamentul doar se citeste, iar singura scriere este upsert-ul in colectia dedicata. La `/start` se seed-uieste baseline-ul complet; la `/youtube subscribe` se seed-uieste numai continutul mai vechi de o luna, iar continutul recent ramane eligibil pana la prima activare. Cron-ul de reduceri pre-filtreaza prin `loadSeenDiscountHashes`, iar update-urile si YouTube citesc la fel ce au vazut deja. Cozile `pending` (`pendingUpdates` / `pendingDiscounts`) raman pe documentul guild-ului si sunt reconstruite integral in `$set`-ul final al serviciului dupa fiecare ciclu. Hash-urile de dedup (`dealHash`, `stableUpdateId`) folosesc SHA-256, versionat prin `HASH_VERSION` din `native/nativeCalls.ts`; YouTube foloseste identitatea stabila nativa a videoclipului (`videoId`);
- `deadLetter.ts` defineste forma intrarii dead-letter si plafonul cozii; `deadLetterRepository.ts` detine colectia dedicata `guildDeadLetters` (`recordDeadLetters` cu evictia celor mai vechi intrari peste capul de 50 per guild, `clearDeadLetters` la `/reset-config`);
- `dailyDigestService.ts` trimite update-urile si reducerile stranse intr-un singur mesaj pe zi pentru serverele cu `digestEnabled`;
- `notificationOutbox.ts` este singurul drum de trimitere al notificarilor, inclusiv al alertelor personale (`kind: personal-price-alert`, cu `itemKey` in cheia de deduplicare). `outboundChannel.ts` intoarce un canal al carui `send` pune mesajul ca job in colectia `notificationOutbox` (dupa claim-ul `seen`, deci fara duplicate), iar logica `drainOutbox` il trimite cu rate limit, reincearca cu backoff cat timp Discord sau Mongo nu raspund (pana la varsta maxima) si il trece in dead-letter la 5 refuzuri ale Discordului sau la o eroare permanenta. Decupleaza sendul de detectie si supravietuieste caderii Discord (joburile sunt persistente). Drenarea este facuta de un worker dedicat (`app/scheduler/outboxWorker.ts`, `createOutboxWorker`) care ruleaza pe propriul interval (`NOTIFICATION_OUTBOX_DRAIN_INTERVAL_MS`, implicit 15s), nu legat de cadenta cron-ului, sub un lock Mongo dedicat (`outbox_drain`) pentru a evita trimiterile duble intre instante; porneste in handler-ul `ready` si se opreste la shutdown. TTL-ul lock-ului se auto-dimensioneaza din `NOTIFICATION_OUTBOX_DRAIN_LIMIT` (configurabil) si bugetul de trimitere Discord, ca un drain mare sa nu expire lock-ul (override prin `NOTIFICATION_OUTBOX_LOCK_TTL_MS`). Drenarea revendica fiecare job printr-un lease atomic (`findOneAndUpdate` care seteaza `lockedUntil` / `lockedBy`) inainte de livrare, deci doua drenari suprapuse nu pot trimite acelasi job de doua ori, independent de TTL-ul lock-ului. In plus, fiecare job are un `dedupeKey` stabil (SHA-256 peste un payload normalizat cu chei sortate) si exista un istoric scurt de livrari (`notificationOutboxSent`, unic pe `dedupeKey`, TTL configurabil prin `NOTIFICATION_OUTBOX_SENT_TTL_HOURS`, implicit 24h): `enqueueOutbox` sare daca acel `dedupeKey` a fost deja livrat recent (idempotent), iar la drenare un job cu `dedupeKey` deja in istoric este sters fara re-trimitere (recovery dupa crash intre send si delete). In plus, colectia `notificationOutbox` are un index unic *sparse* pe `dedupeKey`, iar `enqueueOutbox` prinde eroarea `E11000` si nu creeaza un al doilea job pending cu acelasi continut (dedupe la nivel de coada, nu doar pe livrarile deja facute); alte erori se propaga. Drenarea prinde fiecare livrare individual (`try/catch` in jurul lui `deliver`): o exceptie la un job e tratata ca esec tranzitoriu (retry/dead-letter) fara sa opreasca restul ciclului; timpul e proaspat per job (backoff/vechime corecte la drenari lungi); backoff-ul de reincercare are jitter + plafon (`min(backoffMs*attempts, 30min)` x `0.5..1.5`). Lease-ul de claim (`lockedUntil`) deriva din `now`-ul injectat in `drainOutbox` (`now.getTime() + leaseMs`), nu din `Date.now()`, ca sa fie consistent cu ceasul de test/abort. Stergerea job-urilor dupa procesare trece prin `finalizeJob`, care prinde erorile de `deleteOne` si le numara in `deleteFailures` in loc sa abandoneze tot ciclul: un Mongo cazut la stergere nu mai face `drainOutbox` sa arunce (worker-ul tot inregistreaza rezultatul partial al ciclului), job-ul ramane in coada si e dedus/reluat la urmatorul ciclu, iar worker-ul ridica admin alert-ul `outbox:delete`. Si sweep-ul TTL (stergerea job-urilor prea vechi, care foloseste un filtru suplimentar `leaseFree`) numara la fel esecurile de stergere in `deleteFailures` printr-un `try/catch` dedicat, deci o cadere Mongo in sweep nu mai e inghitita silentios (`deletedCount: 0`), ci alimenteaza acelasi contor/alerta. Sweep-ul scrie audit-ul dead-letter (`expired-near-ttl`) **inainte** de `deleteOne` (la fel ca bucla principala), nu dupa: daca stergerea esueaza dupa o scriere reusita de audit, jobul ramane in coada si e reluat, dar auditul nu se mai pierde (`expired++` ramane gated pe `deletedCount > 0`). In plus, **stergerea unui job ne-livrat se face doar daca scrierea auditului a reusit, pe toate caile terminale**: cele doua cai de expirare (bucla principala + sweep) **si** esecul terminal de livrare (`permanent` / `max-attempts`) trec prin helper-ul `recordDeadLetterOrKeep(job, reason)`, iar daca `recordDeadLetter` arunca, jobul **NU** mai e sters (ramane in coada, reluat la urmatorul ciclu; la `permanent`/`max-attempts` ramane terminal, deci re-revendicarea doar reincearca auditul, nu produce livrari noi), esecul e numarat in `deadLetterFailures`, iar worker-ul ridica admin alert-ul `outbox:deadletter-write` — asa un esec de scriere a auditului nu mai poate duce la pierderea jobului fara urma. Singura cale ramasa intentionat pe stergere neconditionata e `delivered-marksent-failed`: mesajul a fost deja trimis, deci pastrarea jobului ar produce un duplicat. Pe aceasta cale, esecul scrierii auditului **nu mai e silentios**: trece prin helper-ul `recordDeadLetterBeforeDelete`, care incrementeaza `deadLetterFailures` (ridicand `outbox:deadletter-write`) si logheaza un WARN dedicat, dar **tot sterge** jobul — asa operatorul afla de cazul riscant de dedupe-degradat (coreleaza cu `bot_outbox_mark_sent_failures`), fara sa rastorne garantia anti-duplicat. Marcarea „trimis" ruleaza prin `withMongoRetry` si intoarce un boolean; daca tot esueaza dupa o livrare reusita, jobul deja livrat este sters, se scrie audit dead-letter cu motivul `delivered-marksent-failed`, se incrementeaza `bot_outbox_mark_sent_failures`, iar drain-ul curent se opreste dupa acel job ca sa nu continue trimiteri noi cat timp istoricul de dedupe este degradat. Optional (`NOTIFICATION_OUTBOX_RECOVERY_VERIFY=true`, implicit oprit, configurabil doar global), embed-urile primesc un marker `dedupeKey` in footer, iar un job re-revendicat (`deliveries > 1`) verifica ultimele mesaje din canal pentru acel marker inainte de a re-trimite — folosind Discord ca sursa de adevar pentru fereastra `send` -> `markSent`. Optional, `NOTIFICATION_OUTBOX_RECOVERY_STRICT=true` (implicit oprit) schimba comportamentul cand fetch-ul de istoric esueaza: in loc de fail-open (trimite oricum), face fail-closed — nu trimite, reprogrameaza jobul cu backoff si numara `recoveryFailures` (care declanseaza admin alert-ul), pentru servere unde duplicatele sunt foarte grave. Logica de livrare (inclusiv verificarea pe istoric) sta in `outboxDelivery.ts` (`createOutboxDelivery`), testabila izolat, iar rezultatele alimenteaza metrici la `/metrics` (`bot_outbox_recovery_duplicates_prevented` / `bot_outbox_recovery_history_fetches` / `bot_outbox_recovery_verify_failures` / `bot_outbox_recovery_marker_missing`). Campul `recoveryVerify` este declarat in schema outbox (altfel strict mode l-ar sterge), iar numarul de mesaje scanate la verificare este configurabil prin `NOTIFICATION_OUTBOX_RECOVERY_HISTORY_LIMIT` (implicit 25). Discord nu permite exact-once real, dar lease-ul + istoricul reduc fereastra de duplicare la intervalul dintre trimiterea pe Discord si scrierea in istoric. Worker-ul alimenteaza metrici Prometheus la `/metrics` din rezultatul fiecarui drain: `bot_outbox_sent` / `bot_outbox_retried` / `bot_outbox_dead_lettered` / `bot_outbox_drains` / `bot_outbox_lock_acquire_failures` (countere), `bot_outbox_delivery_ms_total` (latenta cumulata) si `bot_outbox_queue_depth` / `bot_outbox_oldest_job_age_seconds` (gauge-uri pentru backlog), plus `bot_outbox_mark_sent_failures` (livrari care nu au putut fi inregistrate in istoricul de dedupe). Cand un drain raporteaza esecuri, worker-ul trimite si un admin alert cu cooldown per-tip: `outbox:recovery-read` cand `recoveryFailures > 0` (lipseste permisiunea Read Message History), `outbox:mark-sent` cand `markSentFailures > 0` (risc de duplicare la recovery), `outbox:delete` cand `deleteFailures > 0` (job-uri procesate care nu s-au putut sterge din coada) si `outbox:deadletter-write` cand `deadLetterFailures > 0` (auditul dead-letter la expirare a esuat, deci job-urile nu au fost sterse), ca operatorul sa afle proactiv, nu doar din metrici.
- La drain, verificarea abonarii pe guild/canal este fail-closed la eroare Mongo: daca `isStillSubscribed` nu poate confirma abonarea, jobul se reprogrameaza cu backoff si nu se livreaza, ca sa nu trimita intr-un canal dezabonat sau reconfigurat.

Aceasta impartire reduce riscul de copy-paste in cron jobs si permite teste functionale mai clare.

Trimiterea catre Discord se face grupat: serviciile claim-uiesc itemii (`seen`) intr-o faza, apoi trimit pana la 10 embed-uri per mesaj (limita Discord), in pachete de pana la `MAX_UPDATES_PER_CYCLE` / `MAX_DEALS_PER_CYCLE`; YouTube foloseste maximum 5 videoclipuri per mesaj si asteapta 10 minute intre loturile suplimentare. Asta scade numarul de request-uri Discord si presiunea pe rate limit. Daca un mesaj esueaza, pachetul lui se face rollback si re-coadeaza (sau dead-letter la epuizare), iar ping-ul de rol apare doar pe primul mesaj.

Cand o livrare (update sau reducere) epuizeaza toate reincercarile (`PENDING_UPDATE_MAX_ATTEMPTS` / `PENDING_DISCOUNT_MAX_ATTEMPTS`), item-ul nu mai este aruncat silentios: este persistat ca document in colectia dedicata `guildDeadLetters` (prin `deadLetterRepository.recordDeadLetters`), impreuna cu motivul, numarul de incercari si momentul esecului; scrierea de audit se face DUPA scrierea principala pe guild si doar daca aceasta a gasit documentul (pastrand vechea conditie in care `$push`-ul combinat se aplica doar la match). Coada este plafonata la ultimele `NOTIFICATION_DEAD_LETTER_LIMIT` intrari per guild prin evictia celor mai vechi documente, astfel incat colectia nu creste nelimitat. Scopul este vizibilitate asupra livrarilor esuate definitiv si pastrarea informatiei la restart.

Faza de fetch are un event store: dupa fiecare ciclu cron reusit, rezultatele normalizate se persista in DB prin `infra/mongo/fetchSnapshots.ts` (`saveFetchSnapshot`) — cheia `updates` pentru lista completa de update-uri si `deals:<MONEDA>` pentru reduceri. Scrierile sunt best-effort (nu blocheaza cron-ul) si documentele au TTL. La pornire, `app/main.ts` hidrateaza cache-urile in-memory din aceste snapshot-uri (`loadFetchSnapshot` / `loadDealsFetchSnapshots`, expuse setter-ele `setUpdatesCache` / `setDealsCache` prin `commandRegistry`) cand sunt suficient de proaspete, deci comenzile servesc imediat ultimele date dupa restart. Acest store este si baza peste care un dispatcher separat va putea citi evenimentele, decupland fetch-ul de trimitere.

Ca prim pas de decuplare, faza de dispatch foloseste deja event store-ul ca rezerva: daca fetch-ul live esueaza in ciclul cron (`getLatestForAllGames` pentru update-uri sau `fetchDeals` pentru reduceri), dispatch-ul citeste ultimul snapshot persistat (`loadFetchSnapshot`) si continua trimiterile de pe ultimele date bune in loc sa abandoneze ciclul. Snapshot-ul de rezerva este folosit doar daca este proaspat: `fetchedAt` trebuie sa fie sub `SNAPSHOT_FALLBACK_MAX_AGE_MS` (60 de minute); altfel snapshot-ul invechit este ignorat (ciclul de update-uri se opreste, guild-ul de reduceri se sare), ca sa nu se trimita date vechi. Deduplicarea `seen` previne re-trimiterea, iar daca nu exista snapshot proaspat comportamentul ramane cel vechi (abandon/skip).

## Native Rust/N-API

`native/` e un workspace Cargo: logica traieste in crate-ul pur `discord_patch_bot_logic` (`src/native/core/src/lib.rs`, rlib fara napi, cu toate testele unitare — `cargo test -p discord_patch_bot_logic` ruleaza fara build-ul N-API), iar `src/native/src/lib.rs` e doar wrapper-ul cdylib `#[napi]` care deleaga la core. Functiile raman deterministe, fara Discord, Mongo sau HTTP:

- normalizare text si titluri;
- `stableUpdateId` si `dealHash`;
- curatarea si ordonarea articolelor dintr-o pagina de listing (`extractAndRankListingCandidates`).

Functiile de mai sus sunt chemate de bot; o functie Rust fara apelant se sterge.

`src/native/nativeCalls.ts` ramane adapterul TypeScript cu fallback. Daca addon-ul `.node` nu se incarca, botul continua pe fallback si logheaza explicit problema. Fallback-urile trebuie sa pastreze acelasi comportament observabil ca implementarea Rust; de exemplu data unui articol: ambele scaneaza tot URL-ul dupa prima data `YYYY-MM-DD` valida (nu se opreste la prima potrivire de tipar daca aceasta are valori in afara intervalului), pentru ca sortarea candidatilor `listing_based` dupa data sa fie identica indiferent de calea folosita.

## TypeScript strict

Strict-ul e activ **global** prin `strict: true` in `src/tsconfig.json` — `npm run typecheck` verifica tot proiectul. Migrarea incrementala (fostul `tsconfig.strict.json`, un subset cu aceleasi flag-uri) s-a incheiat si fisierul a fost eliminat ca redundant.

Zone deja potrivite pentru strict:

- filtre pure din `src/domain/deals/`;
- repository-ul de seen items;
- serviciile de notificari;
- handler-ele de comenzi extrase;
- utilitarele de health/metrics si config;
- adapterul `src/native/nativeCalls.ts`;
- sursele `src/sources/steam`, `src/sources/deals` si `src/sources/updates`;
- testele functionale/E2E si testele directe de shape drift pentru scrapers.

Zone care inca trebuie urmarite:

- dependintele se paseaza intregi catre factory, nu copiate camp cu camp: `buildFromServices` verifica la compilare ca exista toate, iar tipul factory-ului limiteaza ce poate folosi. `sharedMechanismsAreReused.test.ts` opreste copiile;
- toate handler-ele de comenzi plus agregatorul `latest` primesc acum un `deps` explicit, restrans, in loc de toata punga `target`; la `latest`, tipul `deps` este intersectia explicita a celor patru sub-handlere (`latestUpdates`, `latestDeals`, `latestSingle`, `priceSearch`), fara index signature, asa incat TypeScript impune lista completa de dependinte;
- stratul de wiring nu mai vehiculeaza un singleton mutabil netipat: `commandRuntimeDependencies.ts` expune o factory tipata `createCommandRuntimeDependencies()` (cu interfata explicita `DiscordRuntimeBindings` pentru constructorii discord.js), iar `commandRegistry.ts` construieste un context proaspat la fiecare apel `createCommandRegistry` in loc sa mute un singleton global comun; asta elimina si riscul de dublare a lantului `handleInteraction` la o eventuala re-rulare;
- mock-urile de test trebuie mentinute pe shape-uri locale mici cand apar fluxuri noi pentru Discord, Mongo sau HTTP.

## Securitate si runtime

- Comenzile administrative trebuie sa aiba atat permisiuni declarate in slash command, cat si verificari runtime in handler.
- Aprobarea bot-add este one-time si atomica, legata de botul si solicitantul exact identificat din audit log. Un bot fara aprobare valida este eliminat si incidentul este auditat.
- Inspectia de continut separa explicit `safe`, `uncertain` si `confirmed`: numai continutul confirmat este sters, iar alertele nu reproduc payload-ul analizat.
- Delegarea permisiunilor Discord sensibile prin modificarea rolurilor sau atribuirea lor membrilor este monitorizata prin audit log; modificarile facute de altcineva decat owner sunt restaurate la starea anterioara.
- Moderarea trateaza Discord si Mongo ca doua sisteme cu rollback si reconciliere explicite, curata starea expirata si nu persista motivele sensibile ale avertismentelor.
- Linkurile externe si proxy-urile trebuie validate prin config, iar request-urile HTTP trec prin validare URL si DNS/IP ca protectie SSRF.
- Modulul HTTP din `infra/http` este descompus pe responsabilitati: `client.ts` ramane wiring-ul (agenti keep-alive cu lookup DNS sigur, instanta axios, proxy-uri, helperele native/cheerio si buclele `httpReq`/`fetchWithProxy`), iar logica pura sta in module dedicate, testabile independent — `ssrfGuard.ts` (guard SSRF + DNS-rebinding), `retryPolicy.ts` (clasificarea esecurilor + backoff cu jitter/plafon, `random` injectabil), `proxyTemplates.ts` (rezolvarea/validarea template-elor de proxy), `conditionalCache.ts` (`createConditionalGet` cu cache ETag/Last-Modified LRU si `httpReq` injectat) si `httpMetrics.ts` (counter-ele initiale). Orice logica HTTP pura noua ar trebui adaugata in modulul corespunzator, nu inghesuita in `client.ts`.
- Clientul HTTP expune `conditionalGet(url, parse)`: pentru sursele de update-uri cu un singur fetch direct (Steam, Minecraft, Roblox, Nvidia) tine minte `etag` / `last-modified` per URL si trimite `If-None-Match` / `If-Modified-Since`; pe `304 Not Modified` reuseaza rezultatul parsat anterior, fara redescarcare/reparsare. Surse noi cu fetch unic ar trebui sa foloseasca acelasi helper. Sursele prin proxy nu pot face conditional GET fiindca proxy-ul nu pastreaza header-ele de raspuns.
- `getLatestForAllGames` grupeaza jocurile dupa sursa (`sourceConcurrencyGroup`: steam / epic / listing / driver / other) si ruleaza fiecare grup in paralel cu propria concurrency (`FETCH_CONCURRENCY_STEAM` / `_EPIC` / `_LISTING` / `_DRIVER`, restul pe `FETCH_CONCURRENCY`), ca o sursa lenta sa nu blocheze tot ciclul; rezultatele raman aliniate la ordinea de intrare.
- `/metrics` trebuie protejat cu token cand este expus in afara mediului local.
- Token-urile Discord, URI-urile Mongo si webhook-urile nu trebuie comise.
- Docker trebuie sa ruleze procesul ca user non-root.
- Prezentarea reducerilor trebuie sa fie robusta la date corupte: `decodePendingDiscountSnapshot` (`sources/fetchSnapshotDecoding.ts`) reconstruieste snapshot-urile persistate ca `ValidatedDealInfo` doar din campuri verificate (cu `title`, `store`, `link`, preturi si `savings` obligatorii), iar `buildDealEmbed` limiteaza procentul afisat la intervalul `[0, 100]`, astfel incat un snapshot `pendingDiscounts` reluat sau alterat sa nu poata produce procente imposibile in embed-uri.

## Teste importante

Ruleaza din `src/`:

```bash
npm test
npm run test:functional
npm run test:e2e
npm run typecheck
npm run build
npm run benchmark
```

`npm run benchmark` (`scripts/notificationBenchmark.ts`) ruleaza un ciclu de update-uri si unul de reduceri pentru 100/500/1000 de guild-uri (sau `BENCHMARK_GUILDS`) cu dependinte care numara I/O-ul, si raporteaza durata, trimiterile Discord, write-urile Mongo si fetch-urile per dimensiune; util pentru a vedea cum scaleaza un ciclu cron.

Teste relevante pentru structura actuala:

- `simpleCommandsHandler.functional.test.ts`;
- `latestInteractionHandler.functional.test.ts`;
- `dlcInteractionHandler.functional.test.ts`;
- `statusInteractionHandler.functional.test.ts`;
- `autocompleteInteractionHandler.functional.test.ts`;
- `updateNotificationService.functional.test.ts` si `discountNotificationService.functional.test.ts` (helpers partajate in `notificationServiceTestKit.ts`);
- `seenRepository.functional.test.ts`;
- `dealFiltersCore.functional.test.ts`;
- `nativeTextParity.test.ts`;
- `sourceScraperShapeDrift.test.ts`;
- testele E2E pentru update-uri si reduceri.

### Gate-uri structurale: proprietate pe AST, nu potrivire de text

Regulile de arhitectura se verificau pana acum citind fisierul sursa ca text si potrivind sabloane: `assert.match(text, /function createAppServices/)`, `text.includes("Object.assign(base")`, `new RegExp("^export interface " + name)`. Problema nu e ca metoda nu prinde nimic, ci **ce** prinde: sirul de caractere, nu proprietatea. Un gate scris asa pica la reformatare, la mutarea unei linii, la redenumirea unei variabile locale sau la spargerea unui apel pe doua randuri, si trece daca acelasi sablon apare intr-un string sau intr-un nume de test. Invers, cand codul se schimba corect, gate-ul cere sa fie rescris — ceea ce inseamna ca **el pinuia forma criticata**, nu regula.

`src/test/gates/sourceStructureQueries.ts` e biblioteca de interogari care rezolva asta: parseaza modulul cu compilatorul TypeScript (`ts.createSourceFile`) si expune interogari peste noduri — `functions`/`findFunction` (nume, `async`, parametri cu tip/optional/valoare implicita, tip de retur), `membersOf`/`allMembers` (membri de contract, inclusiv din intersectii si literale imbricate), `imports` (modul, `type`-only, alias real vs. legat), `requireSpecifiers`, `assertions` (`as never`, dubla asertiune), `calls`/`callsWithin`/`callBoundLocals`, `mutatedPropertyPaths` (scrieri `=`/`+=`/`++` pe un camp), `exportedTypeNames`/`exportedFunctionNames`, `namedObjectProperties`, `defaultExportName`. Este singurul modul care mai citeste sursa ca text, si o face pe un singur rand, chiar inainte de `createSourceFile`.

Gate-uri migrate, in ordinea in care au fost mutate: `registryClosedContracts.test.ts` (cel mai afectat — avea peste 100 de asertari textuale, inclusiv linii de compunere din `mongoContext` fixate caracter cu caracter), `metricRecorderBoundaries.test.ts`, `commandInstallerTargetContracts.test.ts`, `mongoPorts.test.ts`, `roleCompositionRoots.test.ts`, `guildDocumentSplit.test.ts`, `securityHandlerLayering.test.ts`, `portsHaveProductionConsumers.test.ts`, `guildSettingsBusOwnership.test.ts`, `notificationCycleReuse.test.ts`, `metricsOnlyThroughRecorders.test.ts`, `runConcurrentSingleContract.test.ts`, `mongoSchemaDomains.test.ts`, `gameCatalogSeparation.test.ts`, `notificationKindRegistry.test.ts`, `raidIncidentReservedPath.test.ts`, `failedAdminCommandsAreAudited.test.ts`. Lista din text nu se poate desincroniza de cod: `docsClaimsMatchCode.test.ts` compara enumerarea de aici cu `MIGRATED_GATES` din gate-ul care pazeste migrarea. Diferenta se vede la compunerea `mongoContext`: in loc de linia exacta `attachModelsModule.buildFrom(withUtilities)`, gate-ul verifica acum **proprietatea** — fiecare strat are exact un `buildFrom`, extinde strict stratul anterior si primeste ca argument un strat deja construit, niciodata unul viitor. Un strat nou trece fara sa atinga testul; o compunere care sare peste un strat sau citeste in avans pica.

`structuralGatesUseAst.test.ts` pazeste migrarea: gate-urile declarate migrate nu au voie sa mai foloseasca `readFileSync`, `assert.match` sau `new RegExp`; biblioteca de interogari nu are voie sa contina asertari; un test de reformatare demonstreaza ca acelasi cod scris dens si scris spatiat da exact aceleasi straturi de compunere; iar numarul de gate-uri care inca citesc text are un plafon care poate doar sa scada (11 in prezent). Gate-urile functionale — cele care ruleaza cod si verifica comportament — rezolva o alta problema si rezolva bine; ele rămân cum sunt.

## Zone ramase de curatat

Lista de mai jos e scrisa ca sa fie verificabila, nu incurajatoare: fiecare punct spune ce s-a facut SI ce a ramas masurabil.

- **Documentul `Guild` e inca un god-object de persistenta.** Patru domenii au colectia lor: moderarea (`guildModeration`), securitatea (`guildSecurity`), YouTube (`guildYoutubeState`) si future-release (`guildFutureReleaseState`). Au ramas pe documentul `Guild`: configurarea generala, notificarile pentru update-uri, reduceri, DLC si player-count si inregistrarile admin. Motorul de tranzitie e comun (`shared/guildDomainSliceStore.ts`), deci urmatorul domeniu inseamna o lista de campuri plus o colectie, nu logica noua.
- **Migrarea securitatii e pe jumatate, prin proiectare.** Colectia dedicata primeste scrierile, dar sursa de citire ramane `Guild` fiindca acele cai citesc prin cache-ul de setari, nu prin model. Pasul care lipseste e mutarea citirilor pe colectia dedicata, cu un backfill explicit; pana atunci colectia noua e o replica, nu o sursa.
- **Gate-urile structurale sunt migrate pe AST doar partial.** Gate-urile structurale migrate interogheaza AST-ul; restul citesc inca textul sursei, cu un plafon descrescator (13) impus de `structuralGatesUseAst.test.ts`.
- **Incarcarea modulelor in teste nu e integral ESM.** 1 de fisiere din `src/test` folosesc `createRequire`, cu plafon descrescator. Codul de productie nu are exceptii.
- **Routerele de comenzi nu sunt toate impartite.** Routerul de securitate a fost spart in use-case-uri, prezentare si adaptoare (461 -> 251 de linii, zero `try`/`catch`). Handler-ul de moderare (343 de linii) urmeaza acelasi tipar si nu a fost inca refacut.
- Contextul comun din runtime si registry a fost restrans: factory-urile si handler-ele primesc `deps` explicit, iar `createCommandRuntimeDependencies` este o factory tipata consumata de `commandRegistry` cu context proaspat per apel. Daca apar module noi de comenzi, ele trebuie sa pastreze acelasi model.
- Mentinerea testelor fara tipuri wildcard nesigure sau abrevieri legacy de context cand se adauga mock-uri noi.
- Mentinerea documentatiei sincronizate la fiecare schimbare de cod — cifrele din acest fisier sunt verificate automat de `docsClaimsMatchCode.test.ts`, ca sa nu ramana in urma tacut.
- Invarianti intariti in lotul 1 de audit: `isPrivateIPv6` parseaza cei 8 hexteti canonici, `guildSettingsCache` foloseste `guildCacheGeneration` impotriva cursei read-invalidate-write, `lockHeartbeat`/`locks` verifica token-ul activ dupa `await` si la `releaseDbLock`, `outboxStateMachine` trateaza erorile `alreadySent` fail-closed (`dedupe-check-failed`), `youtubeDeliveryPolicy` tolereaza skew de 5 minute si sare clipurile viitoare fara sa le marcheze, iar `permissionRequestInteractionHandler` confirma aprobarile cu modal prin `submission`.
- Invarianti intariti in lotul 2 de audit: `nativeInspectorProcess` limiteaza buffer-ul stdout la 16 MB, asculta erorile `stdin`, impune `maxRestarts` si rezolva apelurile in asteptare la `stop()`; `antiRaidIntervention` mentine incidentul in `recovery` cand deblocarea unui canal esueaza; `/report list` pagineaza dupa buget de 3800 caractere; `activeDeliveries` sterge livrarile finalizate normal; `EXPIRABLE_STATUS_FILTER` exclude job-urile cu `deliveryAcceptedAt`; toate cele 4 scheme slice invalideaza cache-ul si la `deleteOne`; `numericPrice` respinge sirurile goale.
- Invarianti intariti in nucleul nativ Rust (lot 3): `find_url_hosts` si `scan_visual_codes` respecta granitele UTF-8; `inspect_zip` si `inspect_native_container` taxeaza directoarele si marcheaza intrarile trunchiate ca `uncertain`; `pdf_structure` respinge filtre inlantuite (cu `stop_reason` pentru analiza incompleta) si opreste inainte de `on_stream` peste `max_decoded_bytes`; `url_identity` decodeaza Punycode la Unicode inainte de comparatia cu brandurile si pastreaza domeniile lor oficiale; `pdf_vector` aplica `max_rectangles` cumulat + plafon de pixeli; `mspack_container` opreste decompresia la overflow (`-1`) si numara toate intrarile incercate.
- Invarianti intariti in lotul 4 de audit: `shutdown` seteaza `process.exitCode` la erori fatale; `createRuntimeServices` foloseste rolul explicit `deps.role` pentru intents; `moderationGuardGate` / `protectedResourceRuntime` / `webhookGuardRuntime` fac fail-closed (`guard-unavailable`) la eroare de citire setari fara a suprascrie snapshot-urile; `decideAdminAccess` nu mai permite `discord-admin`/`configured-role` pe `ownerOnlyCommand` fara cod global; `recordOutboxDeadLetter` propaga eroarea scrierii in dead-letter, ca jobul sa ramana in coada; `youtubeSource` restrange parsarea metadatelor la `ytInitialPlayerResponse`.
