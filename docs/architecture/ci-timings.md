# Cat dureaza CI-ul, si cum este impartit

Documentul asta exista ca sa nu se re-decida din intuitie. Intrebarea „paralelizam CI-ul?" a
primit deja un raspuns bazat pe masuratori; aici sunt masuratorile, cu provenienta lor, ca
oricine sa poata re-masura si compara in loc sa reia discutia de la zero.

## Masuratoare

Run `30664418123` (workflow CI, PR verde, 2026-07-31), pe `ubuntu-latest`.

### Jobul `check` — 2m45s

| Pas | Durata |
|---|---|
| Pornirea containerului Mongo | 25,4s |
| Checkout + Setup Node | 2,1s |
| `apt-get install` (librariile C) | 13,1s |
| Setup Rust | 9,4s |
| Restaurarea cache-ului Rust | 7,3s |
| `npm ci` | 5,5s |
| `npm run check:native` (clippy + cargo test) | 30,7s |
| `npm run check` (build + gate-uri + ~2500 teste) | 51,1s |
| `npm run benchmark:guard:prebuilt` | 10,7s |
| `npm run test:e2e:prebuilt` | 0,4s |

**Cost fix pana la primul pas util: 62,8s. Munca propriu-zisa: 92,9s.**

### Jobul `gates` — 30s

Checkout 1,2s, Setup Node 3,9s, `npm ci` 7,4s, `npm run build:ts` 7,1s, gate-uri + lint 8s.
Ruleaza in paralel cu `check` si nu are nevoie nici de Rust, nici de Mongo.

### Jobul `ci` — 4s

Agregatorul pentru protectia de branch.

**Wall clock total: ~2m56s.**

## Decizia veche (inlocuita pe 2026-12-23): nu se mai imparte `check`

Aritmetica, cu numerele de mai sus. Daca `check` s-ar imparti in doua joburi — validarea Rust
separat de verificarile TypeScript — fiecare plateste din nou cei 62,8s de cost fix:

- job A (clippy + cargo test): 62,8 + 30,7 = **93,5s**
- job B (`npm run check` + benchmark + e2e): 62,8 + 62,2 = **125s**
- wall clock nou: **125s**, fata de 165s acum

Adica ~40s castigate (24%), platite cu ~63s in plus de timp de runner. Si castigul real e mai
mic decat atat, pentru un motiv care nu apare in tabel: `npm run check` ruleaza `build:rust`, iar
`check:native` ruleaza clippy si `cargo test` pe **acelasi** `target/<triplet>/release`. Sunt in
acelasi job tocmai ca al doilea sa refoloseasca ce a compilat primul. Separate pe runnere diferite,
munca aceea se face de doua ori.

Concluzia nu e „paralelizarea nu ajuta niciodata", ci „la 3 minute total si cu 38% cost fix,
nu se merita". Pragul la care merita re-discutat: cand `npm run check` singur trece de ~2 minute,
sau cand costul fix scade sub ~20% din job.

## Ce s-a impartit deja, si de ce acolo a meritat

Jobul `gates` e chiar despartirea care se plateste: da feedback in 30s pe cea mai frecventa clasa
de esec (gate-uri structurale, tipare, comentarii, straturi) si **nu plateste** costul fix mare,
fiindca nu are nevoie nici de toolchain-ul Rust, nici de librariile C, nici de Mongo. Asta e
criteriul: un job paralel merita cand poate sari peste costul fix, nu cand il duplica.

## Optimizari aplicate fara sacrificarea acoperirii (2026-12-18)

Pe baza run-ului `50354888236` (`check`: 3m17s, din care `npm run check`: 73s; `gates`: 30s, din care
`Structural gates + lint`: 17s) si a `npm run profile:tests:prebuilt` (468 fisiere, suma 213s):

1. **Eliminarea duplicarii `lint:prebuilt` in `gates`:** toate cele 4 scripturi din `lint:prebuilt`
   (`check-syntax`, `check-no-comments`, `check-no-nul-bytes`, `check-no-weakening-types`) sunt deja
   incluse si rulate in paralel in `run-gates.js` (`check:gates:prebuilt`).
2. **Eliminarea duplicarii `run-gates.js` in `check`:** `check` ruleaza `npm run test` (`build:ts` +
   `build:rust` in paralel + suita completa `node --test`), deoarece `gates` ruleaza deja toate cele
   13 gate-uri in paralel pe acelasi commit, iar agregatorul `ci` cere ambele joburi (`if: always()`).
   `npm run check` ramane neschimbat pentru rulari locale.
3. **`NODE_COMPILE_CACHE` (`/tmp/node-compile-cache`) pe joburile `gates` si `check` in `ci.yml`:** Node 24 partajeaza cache-ul V8 bytecode
   intre toate procesele copil pornite de `node --test` si `run-gates.js`, pastrand izolarea per proces.
   Masurat local pe cele 98 de fisiere din `test/gates`: 6.053 ms -> 3.947 ms (-34,8%).
4. **Injectarea `wait` in cele doua teste de 6s:** `protectedResourceAuditCorrelation.test.ts` (6.807 ms)
   si `antiRaidSanctionLadder.test.ts` (6.798 ms) asteptau `setTimeout`-uri reale de retry audit
   (`1000 + 2000 ms` x 2). Cu `wait` fara asteptare, ambele ruleaza impreuna in **691 ms** (~19,7x mai rapid).
5. **Memoizare AST & migrare `typeEvidenceAnalysis` pe `@typescript/native` (`typescript@7.1.2`, Go):** `sourceStructureQueries.ts` cache-uieste modulele parsate
   in `loadModule`; `typeEvidenceAnalysis.ts` foloseste API-ul sincron nativ `@typescript/native/sync`
   (`tsgo` 7.1.2) cu batching `getTypeAtLocation(nodes)` per fisier, scazand `check-type-evidence.js`
   de la ~8,6–9,0s la ~6,4s local (cu 0 drift pe cele 1.113 fisiere si plafon `predicates` redus `45 -> 44`).

## Optimizari locale si de pregatire (2026-12-23)

Masurat pe Windows, 16 fire, mai multe rulari alternate:

| Ce | Inainte | Dupa |
|---|---|---|
| `check-type-evidence.js` | 6,8 s | 4,2 s |
| Suita `node --test` | 14,3 s | 13,2 s |

- **Unde se duce timpul suitei:** testele insele insumeaza ~21 s de calcul, impartit pe nuclee. 485 de fisiere goale
  dureaza 2,7 s; restul e incarcare de module. De aceea conteaza ca un test sa importe modulul verificat, nu tot botul.
- **`NODE_COMPILE_CACHE` nu se foloseste local:** pe Windows a facut suita mai lenta in 5 rulari din 5 (14,4 s -> 18,3 s).
- **`--test-isolation=none` nu se foloseste:** procesul comun a iesit cu codul 0 fara raport, deci ar ascunde teste.
- **Constantele Discord raman importate din `discord.js`:** importul direct din `discord-api-types` castiga ~0,7 s, dar
  cere o dependinta in plus, tinuta la aceeasi versiune.
- **Cache-ul apt este legat de imagine:** `apt-<versiune Ubuntu>-<ImageVersion>-<lista de pachete>`. Prima rulare de pe `main`
  dupa o imagine noua descarca pachetele si le salveaza; urmatoarele le instaleaza local. Duratele jobului `check` variaza cu
  runner-ul (157-179 s in patru rulari consecutive de pe `main`), deci un singur PR nu dovedeste un castig.

## Validarea Rust in jobul ei (2026-12-23)

Decizia de mai sus presupunea ca ambele joburi platesc costul fix. Nu mai e adevarat: addon-ul compilat se pastreaza in
cache cu cheia data de sursele lui, deci jobul cu teste nu mai are nevoie de apt, de Rust sau de `target/`.

Run `51431193361`, inainte: `check` 2m21s, din care apt 13 s, toolchain 7 s, cache Rust 8 s, clippy si teste Rust 26 s.

Run `51433125570`, dupa: 2m07s cu cache-ul gol, 1m46s cu addon-ul din cache (cate o rulare din fiecare).

- **`native`** ruleaza clippy si testele Rust, compileaza addon-ul si il salveaza.
- **`check`** il restaureaza si ruleaza suita, benchmark-ul si e2e. Daca sursele native s-au schimbat, il compileaza singur.
- **Ce apara corectitudinea:** cheia exacta, fara `restore-keys`; `ldd` verifica bibliotecile de sistem ale addon-ului din cache si, daca
  lipseste ceva, se instaleaza pachetele; addon-ul trebuie sa se incarce inainte de teste;
  `ci` cere `gates`, `native` si `check`.

**Push-urile dese costa mai mult decat orice pas.** Un push nou anuleaza rularea veche, dar asteapta sa se inchida: 28-33 s
masurat pe trei push-uri consecutive. Comiturile se aduna local si se trimit impreuna.
