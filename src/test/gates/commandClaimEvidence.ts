type ClaimEvidence = readonly [claim: string, ...testTitles: string[]];

export const COMMAND_CLAIM_EVIDENCE: Readonly<Record<string, readonly ClaimEvidence[]>> = {
  "/ping": [
    ["Verifica rapid daca botul raspunde la Discord.",
      "/ping replies with `Pong!` without trailing whitespace"]
  ],
  "/games": [
    ["Listeaza jocurile cunoscute de bot si cheile/poreclele pe care le poti folosi in comenzile cu joc.",
      "/games replies with formatted game list when short"]
  ],
  "/help": [
    ["Afiseaza meniul general de ajutor.",
      "help handler real listeaza suita noua si nu mai afiseaza comenzile eliminate"],
    ["Daca alegi o comanda in optiunea command, primesti explicatia detaliata pentru comanda aceea.",
      "help handler replies ephemeral with command-specific details"]
  ],
  "/config": [
    ["Afiseaza intr-un singur loc setarile curente ale serverului: mode, filtre de reduceri, valuta, store-uri, jocuri active, roluri si canale.",
      "buildConfigEmbed afiseaza setarile importante ale serverului"]
  ],
  "/add backup": [
    ["Salveaza configuratia curenta a botului pentru server intr-un backup numit.",
      "/add backup (verb in fata) ruteaza la handleAdd si scrie in colectia guildConfigBackups"],
    ["Backup-ul include canale, roluri, filtre, watchlist, snooze-uri, alerte de pret si configurarea YouTube.",
      "backup-ul include canale, roluri, filtre, watchlist, snooze-uri, alerte de pret si YouTube"]
  ],
  "/add price-alert": [
    ["Adauga sau actualizeaza o alerta care se declanseaza cand jocul ajunge la sau sub pragul ales, in valuta aleasa.",
      "/add price-alert salveaza regula tipata si pastreaza o singura regula per joc+valuta",
      "price alert service trimite o singura alerta sub prag"],
    ["Alerta foloseste canalul configurat prin /start reduceri si se rearmeaza dupa ce pretul urca din nou peste prag.",
      "/price-alert list marcheaza livrarea activa cand reducerile au canal (audit #6)",
      "price alert service rearmeaza alerta dupa ce pretul urca peste prag"]
  ],
  "/personal-price-alert add": [
    ["Te anunta in privat cand un joc ajunge la pretul ales de tine sau sub el.",
      "/personal-price-alert add salveaza jocul din catalog sau de pe Steam, doar pentru cel care a cerut",
      "alerta personala vine in privat o singura data, cand pretul ajunge la prag, si apoi se incheie"],
    ["Mesajul vine o singura data, apoi alerta se incheie; poti avea cel mult 25.",
      "alerta personala vine in privat o singura data, cand pretul ajunge la prag, si apoi se incheie",
      "adaugarea aceluiasi joc schimba pretul, iar dupa 25 de jocuri diferite se opreste"],
    ["Merge si din mesajele private cu botul, si din butonul de sub notificarile de reduceri.",
      "fara valuta, alerta personala foloseste valuta serverului, iar in privat pe cea implicita",
      "butonul de sub o reducere cere un pret mai mic decat cel actual"],
    ["Fara valuta, foloseste valuta serverului.",
      "fara valuta, alerta personala foloseste valuta serverului, iar in privat pe cea implicita"]
  ],
  "/personal-price-alert remove": [
    ["Sterge alerta ta personala pentru jocul ales.",
      "/personal-price-alert remove sterge doar alerta proprie, dupa cheie sau nume",
      "/personal-price-alert remove sugereaza doar alertele celui care scrie"]
  ],
  "/personal-price-alert list": [
    ["Afiseaza alertele tale personale de pret si care sunt oprite fiindca nu ti-am putut scrie in privat.",
      "/personal-price-alert list arata doar alertele proprii si pe cele oprite",
      "cine are mesajele private inchise isi pastreaza alertele oprite, iar o alerta noua le reporneste"]
  ],
  "/remove price-alert": [
    ["Sterge toate alertele de pret configurate pentru jocul ales.",
      "/remove price-alert sterge toate valutele jocului"]
  ],
  "/add suggestion": [
    ["Permite unui user sa propuna o comanda noua, cu numele si descrierea functionalitatii dorite.",
      "/add suggestion (verb in fata) ruteaza la handleAdd si salveaza propunerea in colectie"]
  ],
  "/suggest-command": [
    ["Permite unui user sa propuna direct o comanda noua, cu numele si descrierea functionalitatii dorite.",
      "/suggest-command salveaza numele normalizat si descrierea in colectia guildSuggestedCommands"]
  ],
  "/list suggest-command": [
    ["Listeaza comenzile propuse de useri pe server, cu numele propus si ce ar trebui sa faca.",
      "/list suggest-command cere admin runtime si afiseaza propunerile din colectie"]
  ],
  "/add watchlist-game": [
    ["Propune un joc nou pentru lista botului; este aliasul clar al rutei /watchlist-game add.",
      "/add watchlist-game si /watchlist-game add salveaza aceeasi propunere"]
  ],
  "/snooze": [
    ["Pune temporar pe pauza o comanda existenta a botului pentru server.",
      "/snooze salveaza comanda si durata in commandSnoozes"],
    ["Comanda aleasa vine din autocomplete, iar durata accepta valori precum 30m, 2h sau 1d.",
      "autocomplete suggests bot commands for /snooze command fara comenzile de control",
      "/snooze accepta 30m, 2h si 1d si pune exact durata ceruta"],
    ["Nu poate opri /snooze sau /unsnooze, ca adminii sa poata gestiona mereu pauzele.",
      "/snooze respinge comenzi inexistente sau comenzi de control"]
  ],
  "/unsnooze": [
    ["Scoate pauza temporara de pe o comanda pusa anterior in snooze.",
      "/unsnooze sterge pauza pentru comanda aleasa"]
  ],
  "/add watchlist": [
    ["Adauga un joc deja cunoscut de bot in watchlist-ul serverului.",
      "/add watchlist (verb in fata) adauga jocul prin handleWatchlistInteraction"]
  ],
  "/remove watchlist": [
    ["Scoate un joc din watchlist-ul serverului.",
      "/remove watchlist (verb in fata) scoate jocul"]
  ],
  "/status game": [
    ["Afiseaza daca jocul este online, in mentenanta, degradat sau cu stare necunoscuta.",
      "starea serverelor Epic este online, in mentenanta, degradata sau necunoscuta"]
  ],
  "/status watchlist": [
    ["Verifica independent starea serverelor pentru jocurile compatibile din watchlist si pagineaza rezultatele.",
      "status watchlist izoleaza esecul unui joc si pastreaza lista publica",
      "/status watchlist pagineaza cand sunt mai mult de 10 jocuri compatibile"]
  ],
  "/report bug": [
    ["Deschide un formular pentru descrierea obligatorie a unui bug si evita duplicatele pentru acelasi tip, joc si text.",
      "/report bug foloseste formularul si returneaza ID-ul raportului duplicat fara salvare noua",
      "repository-ul deduplica bugurile si izoleaza colectiile la listare si stergere"]
  ],
  "/report complaint": [
    ["Deschide un formular pentru reclamarea unui membru; nu permite auto-raportarea sau raportarea botilor.",
      "/report complaint respinge auto-raportarea si nu deschide formular",
      "/report complaint refuza reclamarea unui bot fara sa deschida formularul"]
  ],
  "/report list bugs": [
    ["Listeaza exclusiv rapoartele de bug, cu paginare si ID-uri de stergere.",
      "/report list bugs citeste numai lista de buguri",
      "/report list citeste numai lista ceruta, pagineaza si arata ID-ul folosit la stergere"]
  ],
  "/report list users": [
    ["Listeaza exclusiv reclamatiile impotriva membrilor, cu paginare.",
      "/report list citeste numai lista ceruta, pagineaza si arata ID-ul folosit la stergere"]
  ],
  "/report remove bug": [
    ["Sterge un ID numai din lista rapoartelor de bug.",
      "/report remove bug si remove user sterg numai din lista lor",
      "repository-ul deduplica bugurile si izoleaza colectiile la listare si stergere"]
  ],
  "/report remove user": [
    ["Sterge un ID numai din lista reclamatiilor impotriva membrilor.",
      "/report remove bug si remove user sterg numai din lista lor",
      "repository-ul deduplica bugurile si izoleaza colectiile la listare si stergere"]
  ],
  "/health": [
    ["Afiseaza starea tehnica a botului: conexiune Discord, MongoDB, uptime si cache.",
      "buildHealthEmbed: tot OK => verde, arata ping si cache",
      "buildHealthEmbed: Mongo deconectat => degradat portocaliu"]
  ],
  "/price-check": [
    ["Cauta pretul jocului pe Steam si il compara cu ofertele comparabile din sursele externe de reduceri folosite de bot.",
      "/price-check compara Steam cu sursele externe si ignora Steam/entry-uri fara titlu"],
    ["Cand exista oferte pentru acelasi joc (acelasi appId sau titlu identic), editiile si DLC-urile nu mai apar.",
      "price-check pastreaza doar acelasi joc cand exista potrivire sigura si ordoneaza dupa apropiere",
      "/price-check compara Steam cu sursele externe si ignora Steam/entry-uri fara titlu"],
    ["Pretul Steam este afisat in embed verde.",
      "/price-check compara Steam cu sursele externe si ignora Steam/entry-uri fara titlu"]
  ],
  "/deal-score": [
    ["Calculeaza un scor 1-10 pentru oferta activa a unui joc pe baza reducerii, pretului curent, semnalelor de calitate/popularitate si magazinului.",
      "scoreDeal acorda scor mare reducerilor puternice cu semnale bune",
      "scoreDeal diferentiaza doua reduceri egale prin pozitia fata de istoricul real",
      "/deal-score foloseste ofertele din cache si afiseaza scorul potrivit"],
    ["Alege titlul cel mai apropiat de cautare (exact inaintea editiilor si DLC-urilor), apoi cea mai buna oferta dintre magazinele acelui titlu.",
      "deal-score si game overview puncteaza jocul cautat, nu DLC-ul mai ieftin cu reducere mai mare"]
  ],
  "/best deals under": [
    ["Cauta cele mai bune reduceri sub bugetul ales in toate sursele de deals active, nu doar in watchlist-ul serverului.",
      "/best deals under cauta in toate sursele, nu doar in watchlist-ul serverului"]
  ],
  "/ending deals": [
    ["Afiseaza ofertele inca active care au termen de expirare detectat si le sorteaza dupa cat de aproape este expirarea; ofertele deja expirate nu apar.",
      "ending deals exclude ofertele expirate, trateaza data fara ora ca sfarsitul zilei si nu se opreste la primele 30 de oferte"]
  ],
  "/review-trend game": [
    ["Afiseaza semnalul curent al review-urilor Steam pentru joc: procent pozitiv, numar de review-uri si interpretare operationala.",
      "/review-trend arata procentul pozitiv, numarul de review-uri si interpretarea"]
  ],
  "/game crossplay": [
    ["Verifica metadatele Steam pentru semnale de crossplay si cross-save.",
      "comparisonEmbeds: crossplay detectat, co-op enumera modurile, platforms listeaza platformele Steam"],
    ["Daca sursa nu confirma, raspunsul spune explicit ca nu este detectat.",
      "/game crossplay spune explicit cand sursa nu confirma crossplay sau cross-save"]
  ],
  "/game platforms": [
    ["Afiseaza platformele Steam detectate si magazinele externe gasite in sursele de reduceri pentru jocul cautat.",
      "comparisonEmbeds: crossplay detectat, co-op enumera modurile, platforms listeaza platformele Steam",
      "platforms listeaza magazinele aceluiasi joc pe cuvinte intregi, nu pe subsiruri de caractere"]
  ],
  "/game co-op": [
    ["Afiseaza modurile detectate in Steam pentru joc: single-player, co-op (online, LAN, local/split-screen sau neprecizat), PvP, MMO ori multiplayer.",
      "co-op numeste si modurile pe care Steam le da generic sau doar in LAN",
      "comparisonEmbeds: crossplay detectat, co-op enumera modurile, platforms listeaza platformele Steam"]
  ],
  "/system requirements game": [
    ["Afiseaza cerintele minime si recomandate returnate de Steam pentru joc.",
      "/system requirements arata cerintele minime si recomandate din Steam"]
  ],
  "/game size": [
    ["Extrage dimensiunea aproximativa de instalare din cerintele de sistem Steam, cand informatia este disponibila.",
      "steamMetadataEmbeds: game-size extrage dimensiunea din cerinte, altfel mesaj de indisponibilitate"]
  ],
  "/player-count game": [
    ["Afiseaza numarul curent de jucatori activi pe Steam cautand jocul global pe Steam. (Cerinta de Steam appId configurat se aplica la trend, milestone, peak-time, gainers si /top active games.)",
      "/player-count game afiseaza numarul curent de jucatori Steam"]
  ],
  "/player-count trend": [
    ["Afiseaza evolutia player-count, minimul, maximul, media, valoarea recenta si un grafic compact pentru 24h, 7d sau 30d.",
      "/player-count trend arata minimul, varful, media, valoarea recenta si graficul pentru fiecare perioada"]
  ],
  "/player-count milestone": [
    ["Afiseaza recordul istoric, data recordului, valoarea curenta si diferenta fata de record.",
      "/player-count milestone arata recordul, data lui, valoarea curenta si diferenta"]
  ],
  "/player-count gainers": [
    ["Ordoneaza jocurile dupa cea mai mare crestere numerica de player-count in perioada selectata.",
      "gainers citeste doar capetele intervalului si ordoneaza dupa cresterea numerica"]
  ],
  "/player-count peak-time": [
    ["Calculeaza zilele si intervalele orare cu cea mai mare medie de jucatori, in fusul orar ales la /start daily-digest (implicit UTC).",
      "/player-count peak-time alege ziua si ora cu cea mai mare medie, in UTC"]
  ],
  "/game overview": [
    ["Combina ultimul update, oferta, deal score, player-count, server status, DLC-uri recente si prezenta in watchlist, fara ca esecul unei surse sa ascunda restul.",
      "game overview pastreaza rezultatele utile cand sursele independente esueaza"]
  ],
  "/top active games": [
    ["Afiseaza topul global al jocurilor cunoscute de bot care au Steam appId, sortat dupa player-count Steam.",
      "/top active games calculeaza global din jocurile botului, nu din watchlist-ul serverului"],
    ["Nu este limitat de watchlist-ul sau filtrul de jocuri al serverului.",
      "/top active games calculeaza global din jocurile botului, nu din watchlist-ul serverului"]
  ],
  "/dlc": [
    ["Cauta DLC-uri pentru un joc.",
      "fetchGameDlcs: pagina cu DLC-uri => ok cu dlcKey stabil (audit, #12)"]
  ],
  "/set new-account-alert-channel": [
    ["Alege canalul pentru alertele de conturi noi.",
      "fiecare comanda /set de canal de securitate salveaza campul ei"]
  ],
  "/start new-account-alerts": [
    ["Porneste alertele pentru conturi create in ultimele trei luni si verifica imediat membrii existenti.",
      "politica de cont nou foloseste exact trei luni calendaristice",
      "/start new-account-alerts: un membru deja alertat (claim esueaza) NU e re-alertat la scanare (audit 154 #4)",
      "alerta pentru conturile noi deja prezente ajunge in canal"]
  ],
  "/stop new-account-alerts": [
    ["Opreste alertele pentru conturi noi.",
      "/stop new-account-alerts si /stop threat-protection opresc exact protectia lor"]
  ],
  "/set threat-alert-channel": [
    ["Alege canalul pentru alertele de amenintari.",
      "fiecare comanda /set de canal de securitate salveaza campul ei"]
  ],
  "/start threat-protection": [
    ["Inspecteaza linkurile si atasamentele din mesajele noi, redirectionate sau editate de membri.",
      "threat protection inspecteaza mesajele boturilor si fara bot-add protection, o singura data (audit conformitate, #27)",
      "inspectia detecteaza executabilele prin continut ca tip riscant, NU ca malware confirmat",
      "un mesaj redirectionat este verificat ca unul scris direct, de reclame, amenintari si anti-raid"],
    ["Sterge automat DOAR amenintarile confirmate de motorul extern de reputatie; fisierele executabile/script, incalcarile de politica (@everyone, invitatii) si resursele incerte doar alerteaza, fara stergere.",
      "stergerea prin threat protection se produce EXCLUSIV la verdict confirmed, nu la risky-file/policy-violation/uncertain (audit, #24)"],
    ["Linkurile care imita Discord, Steam, Epic Games sau Roblox sunt semnalate pentru verificare, fara stergere.",
      "mesajul cu un link care imita un brand cere verificare, fara sa fie declarat confirmat"]
  ],
  "/stop threat-protection": [
    ["Opreste protectia la amenintari.",
      "/stop new-account-alerts si /stop threat-protection opresc exact protectia lor"]
  ],
  "/set permission-request-channel": [
    ["Alege canalul unic pentru toate cererile de aprobare de securitate si deciziile ownerului.",
      "fiecare comanda /set de canal de securitate salveaza campul ei"]
  ],
  "/set anti-raid-alert-channel": [
    ["Seteaza canalul anti-raid in care botul publica alertele, interventiile, participantii si erorile incidentului.",
      "fiecare comanda /set de canal de securitate salveaza campul ei"]
  ],
  "/set anti-raid-thresholds": [
    ["Modifica pragurile anti-raid.",
      "/set anti-raid-thresholds persista valorile valide si pastreaza restul (F-26)"],
    ["Optiunile nedate raman la valoarea curenta, iar o valoare in afara limitelor e refuzata cu motiv, fara sa piarda celelalte valori valide.",
      "o valoare in afara limitelor e refuzata cu motiv, fara sa piarda valorile valide (F-26)"],
    ["Implicit: 3 mesaje identice in 8s, minimum 4 mentiuni in 10s, minimum 3 mesaje cu invitatii in 20s, minimum 4 mesaje cu linkuri in 12s, minimum 2 participanti coordonati in 15s, minimum 3 canale sau roluri in 20s.",
      "pragurile implicite sunt exact cele scrise in specificatie"],
    ["Implicit: perioada de siguranta 30m, mute 24h, timeout 24h, lockdown maxim 45m.",
      "pragurile implicite sunt exact cele scrise in specificatie"],
    ["Duratele se scriu cu s, m, h, d sau w, de exemplu 8s, 30m, 24h; merg si cuvintele, ca 30 min sau 2 ore.",
      "duratele se parseaza si se reafiseaza fara pierdere"]
  ],
  "/start anti-raid-dry-run": [
    ["Porneste modul de testare anti-raid: botul arata ce ar detecta si ce ar executa, fara sa blocheze canale, fara sa sanctioneze si fara sa publice anunturi de raid.",
      "in dry-run nu se blocheaza si nu se sanctioneaza nimic, doar se raporteaza",
      "modul de testare dry-run tine detectorul activ chiar fara /start anti-raid"]
  ],
  "/stop anti-raid-dry-run": [
    ["Opreste modul de testare anti-raid si pastreaza rezultatele in istoricul incidentelor.",
      "/stop anti-raid-dry-run inchide simularea si elibereaza activeKey (F-28)",
      "simularea inchisa ramane in istoric, deci apare in /security-log (F-28)"]
  ],
  "/set ad-alert-channel": [
    ["Alege canalul pentru cererile de aprobare a reclamelor, reclamele sterse, tentativele detectate si warn-urile automate.",
      "fiecare comanda /set de canal de securitate salveaza campul ei"]
  ],
  "/start ad-protection": [
    ["Porneste protectia impotriva reclamelor neaprobate de owner, inclusiv reclamele fara link: promovarea altor servere, comunitati, servicii, produse, pagini sau conturi.",
      "promovarea fara link e detectata, asa cum cere specificatia",
      "o invitatie catre alt server e reclama, chiar fara text de promovare",
      "o reclama diferita de cea aprobata e stearsa"],
    ["Verifica mesajele noi, cele redirectionate si pe cele editate ulterior.",
      "un mesaj nevinovat editat intr-o reclama trece din nou prin ambele protectii",
      "un mesaj redirectionat este verificat ca unul scris direct, de reclame, amenintari si anti-raid"]
  ],
  "/stop ad-protection": [
    ["Opreste protectia si transforma toate cererile si aprobarile active neexpirate in cancelled.",
      "/stop ad-protection anuleaza cererile si aprobarile active, pastrand istoricul"],
    ["Istoricul tentativelor, warn-urile si canalul configurat raman salvate.",
      "/stop ad-protection anuleaza cererile si aprobarile active, pastrand istoricul"]
  ],
  "/set warn-channel": [
    ["Alege canalul dedicat in care sunt publicate warn-urile si dovezile directe.",
      "fiecare comanda /set de canal de securitate salveaza campul ei"]
  ],
  "/start anti-raid": [
    ["Porneste protectia anti-raid.",
      "/start anti-raid porneste cand botul are tot ce ii trebuie (F-24)"],
    ["Refuza activarea daca botul nu poate sanctiona sau bloca canale.",
      "/start anti-raid refuza activarea cand botul nu poate sanctiona sau bloca canale (F-24)"],
    ["Necesita View Audit Log, Moderate Members, Mute Members, Ban Members, Manage Channels, Manage Roles, Manage Messages, Read Message History si un rol deasupra @everyone.",
      "/start anti-raid refuza activarea cand botul nu poate sanctiona sau bloca canale (F-24)"],
    ["Fara activare explicita detectorul nu acumuleaza semnale.",
      "fara activare explicita, detectorul nu acumuleaza nimic (audit, F-24)"],
    ["La pornire se salveaza un baseline al structurii serverului, folosit de recovery ca referinta curata; el se reimprospateaza la 5 minute dupa ultima schimbare a structurii sau, altfel, la 6 ore, si se ingheata cand se deschide un incident.",
      "baseline-ul inghetat inainte de raid e cel folosit de recovery, nu starea de la confirmare (N-02)",
      "starea de referinta se reimprospateaza dupa cinci minute fara schimbari",
      "/start anti-raid cere baseline-ul structurii, iar alta protectie nu"]
  ],
  "/start moderation-guard": [
    ["Porneste unitar protectiile administrative bazate pe aprobare: bot-add, permission-grant, moderation-mass, webhook, server-structure si protected-resource-change.",
      "moderation-guard acopera exact cele sase tipuri din specificatie",
      "/start moderation-guard porneste cand botul are toate permisiunile si pozitia (audit, F-02)"],
    ["La fiecare rulare recaptureaza baseline-ul webhook al canalelor.",
      "doar /start moderation-guard recaptureaza baseline-ul si spune daca nu a reusit"]
  ],
  "/stop anti-raid": [
    ["Opreste modulul anti-raid; owner-only, cu confirmare obligatorie si doar cand exista un incident intr-o etapa de interventie.",
      "/stop anti-raid este owner-only (F-25)",
      "/stop anti-raid cere confirm:true (F-25)",
      "/stop anti-raid trece cand incidentul e intr-o etapa de interventie (F-25)"],
    ["Este alta operatiune decat /anti-raid force-stop, care doar incheie un incident in curs.",
      "force-stop trece incidentul in restaurare si spune ca sanctiunile raman"],
    ["Etapele care permit oprirea sunt confirmed, containment, cleanup si recovery; fara raid tratat comanda refuza si spune de ce.",
      "/stop anti-raid refuza cand nu exista niciun incident (F-25)",
      "/stop anti-raid refuza cand incidentul e doar suspectat (F-25)",
      "/stop anti-raid trece cand incidentul e intr-o etapa de interventie (F-25)"],
    ["Dupa oprire serverul ramane fara detectie de raid.",
      "fara activare explicita, detectorul nu acumuleaza nimic (audit, F-24)"]
  ],
  "/stop moderation-guard": [
    ["Opreste protectiile administrative si anuleaza cererile si aprobarile nefolosite pentru cele sase tipuri; istoricul si canalul raman salvate.",
      "/stop moderation-guard anuleaza aprobarile ramase inainte sa stinga poarta"]
  ],
  "/set admin-command-access": [
    ["Seteaza rolul care poate folosi comenzile admin pe langa Administrator si codul global de acces.",
      "/set admin-command-access salveaza rolul si modul configurat de owner"],
    ["Fara command seteaza fallback-ul global; cu command seteaza regula doar pentru acea comanda sau acel pachet, de exemplu /start updates.",
      "/set admin-command-access salveaza rolul si modul configurat de owner",
      "/set admin-command-access cu command salveaza regula doar pentru acea comanda admin"],
    ["Perechile start/stop pentru acelasi modul folosesc aceeasi regula.",
      "admin command guard foloseste regula dedicata start/stop pe pachet inaintea fallback-ului global"],
    ["Mode `role` accepta doar rolul ales, iar `role-or-higher` accepta rolul ales sau unul mai mare.",
      "admin guard accepts configured role-or-higher by Discord role position",
      "admin guard accepts configured exact admin role without Discord Administrator"],
    ["O regula pentru `/start player-count` se aplica automat si la `/stop player-count`.",
      "admin command guard foloseste regula dedicata start/stop pe pachet inaintea fallback-ului global"],
    ["Pana ownerul seteaza o regula de rol, rolurile nu dau acces admin; raman Administrator si codul global corect introdus prin modal ephemeral.",
      "admin guard nu mai accepta BOT_ADMIN_ROLE_IDS ca regula implicita",
      "admin command guard delegates protected commands dupa codul global corect introdus in modal"]
  ],
  "/price-alert list": [
    ["Listeaza alertele de pret, pragurile, valutele si starea armata sau declansata.",
      "/price-alert list afiseaza pragul si starea fiecarei alerte"]
  ],
  "/watchlist-game add": [
    ["Permite unui user sa propuna un joc nou pentru lista botului.",
      "/watchlist-game add salveaza jocul propus normalizat"],
    ["Propunerea nu activeaza jocul automat.",
      "/watchlist-game add salveaza jocul propus normalizat"]
  ],
  "/watchlist-game list": [
    ["Afiseaza jocurile propuse de useri pentru a fi adaugate in lista botului.",
      "/watchlist-game list afiseaza propunerile fara mentiuni active"]
  ],
  "/watchlist-game delete": [
    ["Sterge un joc din lista de propuneri watchlist-game.",
      "/watchlist-game delete cere admin runtime si sterge propunerea"]
  ],
  "/future-release add": [
    ["Adauga un joc care urmeaza sa apara in lista future-release a serverului.",
      "/future-release add salveaza jocul cu data si pretul de preorder"],
    ["Lista are maxim 20 de jocuri.",
      "/future-release add refuza al 21-lea joc nou"],
    ["Raspunsul spune ce joc a gasit pe Steam.",
      "/future-release add spune ce joc a gasit pe Steam si il urmareste pe acela"]
  ],
  "/future-release list": [
    ["Afiseaza public jocurile future-release urmarite, data lansarii si pretul de preorder daca sunt salvate.",
      "future-release list este public, iar mutatiile raman admin",
      "/future-release list afiseaza canalul cand modulul e activ",
      "/future-release list arata data lansarii si pretul de preorder salvate"]
  ],
  "/future-release delete": [
    ["Sterge un joc din lista future-release.",
      "listFutureReleaseGames sorteaza alfabetic; deleteFutureReleaseGame normalizeaza si face $pull"]
  ],
  "/future-release start": [
    ["Configureaza canalul curent pentru notificarile future-release si marcheaza modulul activ pentru server.",
      "/future-release start salveaza canalul curent si activarea"]
  ],
  "/future-release stop": [
    ["Opreste notificarile future-release si sterge canalul salvat pentru acest modul.",
      "/future-release stop opreste modulul si curata activarea"]
  ],
  "/setup": [
    ["Deschide un panou cu starea notificarilor, din care alegi ce pornesti sau opresti, in ce canal si ce rol este notificat, fara sa scrii pe rand comenzile /start.",
      "/setup porneste modulul ales in canalul ales, cu rolul lui"],
    ["Porneste update-uri, reduceri, DLC, player-count si rezumatul zilnic; protectiile raman pe comenzile lor.",
      "/setup porneste toate cele cinci module si arata protectiile fara sa le schimbe"],
    ["Un modul deja pornit in canalul ales nu este repornit.",
      "/setup nu reporneste un modul deja pornit in acelasi canal, dar il poate opri"],
    ["Panoul raspunde doar celui care l-a deschis.",
      "/setup refuza alt utilizator si un canal fara permisiuni"]
  ],
  "/start daily-digest": [
    ["Aduna update-urile si reducerile noi si le trimite intr-un singur mesaj pe zi, pe canalul curent, in loc sa vina pe rand.",
      "rezumatul zilnic: update-uri si reduceri intr-un singur mesaj, cu ambele roluri si reducerile mari primele",
      "cu rezumatul pornit, verificarile de update-uri si reduceri doar strang, nu trimit"],
    ["Ora implicita este 9:00, ora Romaniei.",
      "/start daily-digest: ora trecuta porneste de maine, cu ora Romaniei implicita"],
    ["Lucreaza peste /start updates si /start reduceri, care hotarasc ce se urmareste; canalele lor raman salvate.",
      "rezumatul zilnic: un modul oprit sau un joc scos din watchlist nu apare"],
    ["Alertele de pret, DLC, YouTube, player-count si future-release vin in continuare imediat.",
      "rezumatul zilnic amana doar update-urile si reducerile"],
    ["Ce nu incape intr-un mesaj ramane pentru ziua urmatoare.",
      "rezumatul zilnic: ce nu incape ramane nemarcat pentru a doua zi, iar mesajul respecta limita Discord"],
    ["O zi fara noutati nu trimite nimic.",
      "rezumatul zilnic: o zi fara noutati marcheaza ziua si nu trimite nimic"],
    ["Daca ora aleasa a trecut deja, primul rezumat vine a doua zi.",
      "/start daily-digest: ora trecuta porneste de maine, cu ora Romaniei implicita"]
  ],
  "/stop daily-digest": [
    ["Opreste rezumatul zilnic.",
      "/stop daily-digest revine la livrarea imediata"],
    ["Update-urile si reducerile vin din nou imediat, in canalele lor, inclusiv cele stranse pana atunci.",
      "dupa oprirea rezumatului, ce s-a strans pleaca imediat in canalele obisnuite",
      "un update vechi de peste 24 de ore, strans de rezumat, pleaca dupa oprirea lui"]
  ],
  "/start updates": [
    ["Porneste notificarile automate de update-uri pe canalul curent si face baseline, ca botul sa nu trimita retroactiv toate update-urile vechi.",
      "/start updates baseline plus cron sends only the next unseen update"]
  ],
  "/start reduceri": [
    ["Porneste alertele automate de reduceri pe canalul curent si face baseline, ca botul sa trimita doar reducerile noi gasite dupa activare.",
      "/start reduceri baseline plus cron sends only the next unseen deal"]
  ],
  "/start dlc": [
    ["Activeaza notificarile DLC automate pe canalul curent pentru jocurile active ale serverului.",
      "/start dlc activeaza modulul DLC prin ciclul de activare (activare + finalize cu activation-id) (audit, #12)",
      "processGuildDlcs filtreaza DLC-urile dupa enabledGames ale serverului"]
  ],
  "/start player-count": [
    ["Porneste urmarirea player-count pentru intregul watchlist eligibil (jocuri cu Steam appId) si salveaza canalul curent.",
      "/start player-count activeaza intregul watchlist si salveaza baseline-ul eligibil"]
  ],
  "/stop updates": [
    ["Opreste notificarile automate de update-uri pentru server.",
      "stopUpdates/stopDiscounts: o singura scriere care goleste pending si scoate activation-id"]
  ],
  "/stop reduceri": [
    ["Opreste alertele automate de reduceri pentru server.",
      "stopUpdates/stopDiscounts: o singura scriere care goleste pending si scoate activation-id"]
  ],
  "/stop dlc": [
    ["Opreste notificarile DLC si sterge canalul salvat pentru acest modul.",
      "/stop dlc opreste modulul si curata activarea"]
  ],
  "/stop player-count": [
    ["Opreste urmarirea player-count pentru intregul watchlist al serverului si curata starea pending.",
      "/stop player-count opreste intregul watchlist si invalideaza activarea veche"]
  ],
  "/set language": [
    ["Alege limba in care botul raspunde la comenzi si trimite notificarile pe acest server: romana sau engleza.",
      "/set language salveaza limba si confirma direct in limba aleasa",
      "dupa /set language value:en comenzile raspund in engleza, iar celelalte servere raman in romana",
      "rezumatul zilnic pleaca in limba aleasa de server"],
    ["Numele comenzilor raman aceleasi.",
      "numele comenzilor sunt aceleasi in ambele limbi, doar descrierile se traduc"]
  ],
  "/set mode": [
    ["Alege formatul embed-urilor pentru update-uri si reduceri (/latest updates, /latest update si /latest reduceri): compact pentru mesaje scurte sau detailed pentru mai multe detalii.",
      "handles /set mode and writes notificationMode + confirms",
      "buildUpdateEmbed compact trimite doar indicatia de titlu, detailed include excerpt, imagine si timestamp"]
  ],
  "/set mindiscount": [
    ["Seteaza procentul minim de reducere acceptat pentru alertele de reduceri.",
      "handles /set mindiscount with valid 50 and rejects out-of-range",
      "deal filter core applies store, price, discount and free/paid rules directly"]
  ],
  "/set maxprice": [
    ["Seteaza pretul maxim acceptat pentru ofertele platite.",
      "deal filter core applies store, price, discount and free/paid rules directly"],
    ["Valoarea 0 dezactiveaza limita.",
      "maxprice: 0 dezactiveaza, valoare seteaza, out-of-range respins"]
  ],
  "/set free": [
    ["Porneste sau opreste afisarea jocurilor gratuite in alertele de reduceri.",
      "free / paid: on/off -> boolean, filter change; alt input respins",
      "deal filter core applies store, price, discount and free/paid rules directly"]
  ],
  "/set paid": [
    ["Porneste sau opreste afisarea ofertelor platite in alertele de reduceri.",
      "free / paid: on/off -> boolean, filter change; alt input respins",
      "deal filter core applies store, price, discount and free/paid rules directly"]
  ],
  "/set currency": [
    ["Alege valuta folosita pentru preturi si alerte de reduceri.",
      "handles /set currency with USD and rejects unknown codes"]
  ],
  "/set stores": [
    ["Filtreaza reducerile dupa magazine, de exemplu Steam, Epic si GOG, sau reseteaza filtrul.",
      "handles /set stores with steam,epic + rejects unknown store",
      "stores: reset/gol -> lista goala; tokens mapati; token necunoscut respins"]
  ],
  "/set add games": [
    ["Adauga un joc deja cunoscut de bot in lista explicita de jocuri active pentru server.",
      "/set add games (structura noua: verb-grup) ruteaza la add"],
    ["Nu adauga un joc nou in codul botului; doar activeaza pentru server un joc existent in configuratie.",
      "/set games add still rejects keys not in the current config"]
  ],
  "/set remove games": [
    ["Scoate un joc din lista explicita de jocuri active pentru server.",
      "/set remove games (structura noua) ruteaza la remove"]
  ],
  "/set games reset": [
    ["Reseteaza filtrul per-joc.",
      "/set games reset (verbul ramane subcomanda) inca merge"],
    ["Dupa reset, serverul foloseste toate jocurile cunoscute de bot.",
      "fara guild-uri abonate returneaza lista completa",
      "daca un guild are filtru gol, toate jocurile raman incluse"]
  ],
  "/watchlist show": [
    ["Afiseaza jocurile urmarite explicit pe server.",
      "watchlist show afiseaza jocurile active explicit"],
    ["Daca lista este goala, serverul foloseste toate jocurile configurate.",
      "/watchlist show pe lista goala spune ca toate jocurile sunt active, iar reset goleste lista"]
  ],
  "/watchlist reset": [
    ["Reseteaza watchlist-ul.",
      "/watchlist show pe lista goala spune ca toate jocurile sunt active, iar reset goleste lista"],
    ["Dupa reset, toate jocurile configurate sunt active.",
      "/watchlist show pe lista goala spune ca toate jocurile sunt active, iar reset goleste lista"]
  ],
  "/watchlist coverage": [
    ["Afiseaza pentru fiecare joc urmarit disponibilitatea update-urilor, reducerilor, server status, player-count, DLC, Steam appId si sursele configurate.",
      "/watchlist coverage arata pentru fiecare joc urmarit ce functii si surse are"]
  ],
  "/set role updates": [
    ["Seteaza rolul pingat la notificarile de update-uri.",
      "role ping factory writes /set role updates through explicit deps"],
    ["Daca nu alegi rol, ping-ul se opreste.",
      "/set role opreste ping-ul fara rol si il seteaza cu rol, separat pentru updates si reduceri"]
  ],
  "/set role discounts": [
    ["Seteaza rolul pingat la alertele de reduceri.",
      "role ping factory clears /set role discounts when role is omitted",
      "/set role opreste ping-ul fara rol si il seteaza cu rol, separat pentru updates si reduceri"],
    ["Daca nu alegi rol, ping-ul se opreste.",
      "/set role opreste ping-ul fara rol si il seteaza cu rol, separat pentru updates si reduceri"]
  ],
  "/latest updates": [
    ["Afiseaza cele mai recente update-uri pentru jocurile active ale serverului.",
      "/latest updates arata doar jocurile active pe server"],
    ["Foloseste cache si poate folosi snapshot-ul persistat daca fetch-ul live esueaza.",
      "/latest updates: fetch live picat + snapshot proaspat -> update-urile vin din snapshot, cu banner vizibil (review #449 #1)"]
  ],
  "/latest reduceri": [
    ["Afiseaza cele mai bune reduceri curente care trec filtrele serverului.",
      "/latest reduceri loads + paginates",
      "/latest reduceri returns no_data when dealPassesFilters drops everything"]
  ],
  "/latest update": [
    ["Cauta ultimul update pentru un joc anume.",
      "/latest update <joc> calls executeFetchWithCircuitBreaker when cache empty"]
  ],
  "/latest pret": [
    ["Cauta pretul curent al unui joc pe Steam.",
      "/latest pret <joc> calls findSteamGame + buildSteamPriceEmbed"]
  ],
  "/sources status": [
    ["Afiseaza starea ultimelor snapshot-uri pentru reducerile Steam/Epic/GOG si feed-urile de update, cu vechimea ultimului fetch.",
      "buildSourcesStatusEmbed afiseaza store-uri, feed-uri si vechimea ultimului fetch"],
    ["Arata si cand au raspuns ultima data YouTube, DLC-urile, recenziile si jucatorii Steam, cursul valutar si paginile de stare ale serverelor Epic si Roblox.",
      "/sources status arata ultimul raspuns de la YouTube, DLC-uri, recenzii, jucatori si cursul valutar",
      "/sources status arata si daca paginile de stare ale serverelor raspund"]
  ],
  "/youtube subscribe": [
    ["Adauga un canal YouTube in lista urmarita folosind un link, un handle @nume sau un channel ID.",
      "YouTube source rezolva @handle si normalizeaza identitatea canalului"],
    ["Videoclipurile mai vechi de o luna sunt ignorate, iar cele recente pot fi livrate la prima activare.",
      "politica YouTube limiteaza continutul la ultima luna",
      "/youtube subscribe pastreaza nevazute videoclipurile recente si salveaza abonarea"]
  ],
  "/youtube unsubscribe": [
    ["Scoate un canal YouTube din lista urmarita.",
      "/youtube unsubscribe foloseste channel ID-ul din autocomplete si curata deduplicarea"],
    ["Autocomplete afiseaza numai canalele salvate pe server.",
      "buildYouTubeChannelChoices: filtreaza pe input si adauga optiunea 'toate' cand includeAll"]
  ],
  "/youtube list": [
    ["Listeaza canalele YouTube urmarite, ultima verificare si ultima eroare cunoscuta pentru fiecare.",
      "/youtube list si /youtube status arata verificarea, erorile si filtrele"]
  ],
  "/youtube notify channel": [
    ["Seteaza canalul Discord unde botul posteaza videoclipurile noi si verifica permisiunile View Channel, Send Messages si Embed Links.",
      "/youtube notify channel valideaza permisiunile si /youtube notify on cere configuratie completa"]
  ],
  "/youtube notify on": [
    ["Porneste postarile automate pentru canalele YouTube urmarite, folosind canalul Discord configurat.",
      "/youtube notify channel valideaza permisiunile si /youtube notify on cere configuratie completa"]
  ],
  "/youtube notify off": [
    ["Opreste postarile automate fara sa stearga lista canalelor YouTube urmarite.",
      "/youtube notify off opreste postarile fara sa atinga lista de canale"]
  ],
  "/youtube notify status": [
    ["Afiseaza starea notificarilor, canalul Discord, numarul de canale urmarite, filtrele si erorile recente.",
      "/youtube list si /youtube status arata verificarea, erorile si filtrele"]
  ],
  "/youtube filter shorts": [
    ["Activeaza sau dezactiveaza filtrul care evita videoclipurile YouTube Shorts si clipurile de cel mult 60 de secunde.",
      "/youtube filter actualizeaza filtrele si status afiseaza configuratia",
      "Filtrele YouTube aplica Shorts, live, premiere si durata minima"]
  ],
  "/youtube filter lives": [
    ["Activeaza sau dezactiveaza filtrul care evita continutul marcat de YouTube ca livestream.",
      "Filtrele YouTube aplica Shorts, live, premiere si durata minima"]
  ],
  "/youtube filter premieres": [
    ["Activeaza sau dezactiveaza filtrul care evita premierele programate.",
      "Filtrele YouTube aplica Shorts, live, premiere si durata minima"]
  ],
  "/youtube filter min-duration": [
    ["Seteaza durata minima acceptata pentru un videoclip.",
      "/youtube filter actualizeaza filtrele si status afiseaza configuratia",
      "Filtrele YouTube aplica Shorts, live, premiere si durata minima"],
    ["Valoarea 0 dezactiveaza limita.",
      "durata minima YouTube 0 nu respinge niciun videoclip"],
    ["Un livestream in desfasurare nu are inca durata, deci limita nu i se aplica.",
      "un livestream permis si aflat in desfasurare trece de durata minima, iar inregistrarea lui nu"]
  ],
  "/youtube filter status": [
    ["Afiseaza filtrele YouTube active si durata minima configurata.",
      "/youtube filter actualizeaza filtrele si status afiseaza configuratia"]
  ],
  "/youtube add channel-route": [
    ["Adauga un canal Discord special pentru un canal YouTube urmarit.",
      "/youtube channel-route gestioneaza rute multiple si revenirea la canalul principal"],
    ["Cand exista rute speciale, canalul principal nu mai primeste videoclipurile acelui canal YouTube.",
      "YouTube cron foloseste exclusiv rutele speciale si sablonul personalizat"]
  ],
  "/youtube remove channel-route": [
    ["Sterge o ruta Discord sau toate rutele speciale ale canalului YouTube ales.",
      "/youtube channel-route gestioneaza rute multiple si revenirea la canalul principal"],
    ["Dupa eliminarea tuturor se foloseste din nou canalul principal.",
      "politica YouTube prefera rutele speciale si valideaza referintele Discord",
      "/youtube channel-route gestioneaza rute multiple si revenirea la canalul principal"]
  ],
  "/youtube channel-route list": [
    ["Listeaza toate rutele speciale dintre canalele YouTube si canalele Discord.",
      "/youtube channel-route list arata toate rutele speciale"]
  ],
  "/youtube add title-filter": [
    ["Adauga un cuvant sau o expresie in filtrul inclusiv.",
      "/youtube title-filter gestioneaza lista inclusiva fara duplicate"],
    ["Cand lista nu este goala, un titlu trece daca include cel putin una dintre valori.",
      "politica YouTube aplica filtrul inclusiv fara sensibilitate la litere"]
  ],
  "/youtube remove title-filter": [
    ["Elimina o valoare din filtrul inclusiv de titlu.",
      "/youtube title-filter remove elimina o valoare, iar clear goleste lista"]
  ],
  "/youtube title-filter list": [
    ["Listeaza cuvintele si expresiile acceptate de filtrul inclusiv de titlu.",
      "/youtube title-filter gestioneaza lista inclusiva fara duplicate"]
  ],
  "/youtube title-filter clear": [
    ["Goleste filtrul inclusiv, astfel incat titlul sa nu mai fie restrictionat.",
      "/youtube title-filter remove elimina o valoare, iar clear goleste lista"]
  ],
  "/youtube status": [
    ["Afiseaza starea completa a modulului YouTube: notificari, canal Discord, canale urmarite, ultima verificare, erori si filtre.",
      "/youtube list si /youtube status arata verificarea, erorile si filtrele"]
  ],
  "/youtube clear-errors": [
    ["Curata istoricul local al erorilor YouTube dupa ce problema a fost investigata sau rezolvata.",
      "/youtube clear-errors curata jurnalul operational"]
  ],
  "/backup list": [
    ["Afiseaza backup-urile salvate pentru server si cine le-a creat.",
      "renderBackupList: enumera numele, autorul si data fiecarui backup"]
  ],
  "/backup add": [
    ["Salveaza configuratia curenta a botului intr-un backup numit; foloseste aceeasi logica precum aliasul /add backup.",
      "/backup add salveaza backup-ul in colectia guildConfigBackups si auditul serverului",
      "/add backup (verb in fata) ruteaza la handleAdd si scrie in colectia guildConfigBackups"],
    ["Un server poate avea cel mult 20 de backup-uri; la limita comanda refuza si nu sterge niciunul.",
      "/backup add refuza al 21-lea backup in loc sa il stearga pe cel mai vechi, dar accepta suprascrierea"],
    ["Setarile protectiilor, limita de warn-uri si regulile de acces admin nu intra in backup.",
      "/backup add lasa in afara protectiile, limita de warn-uri si accesul admin, si o spune"]
  ],
  "/backup preview": [
    ["Arata ce setari, canale si roluri vor fi restaurate daca incarci backup-ul ales.",
      "/backup preview arata setarile schimbate si resursele Discord restaurate"]
  ],
  "/backup load": [
    ["Incarca un backup salvat si restaureaza configuratia botului pentru server.",
      "/backup load cu confirmare restaureaza snapshot-ul pe guild si scrie server-log in colectia guildAuditLogs (R5 #7 + #6 audit split)"],
    ["Cere confirmare explicita.",
      "/backup load cere confirmare si nu scrie in Mongo fara confirm:true"]
  ],
  "/backup delete": [
    ["Sterge un backup salvat.",
      "/backup delete sterge documentul din colectia guildConfigBackups si scrie server-log (R5 #7 + #6 audit split)"],
    ["Cere confirmare explicita ca sa nu fie sters accidental.",
      "/backup delete cere confirmarea si nu sterge nimic fara ea"]
  ],
  "/bot-log recent": [
    ["Afiseaza cele mai recente comenzi admin executate pe server, cu user, comanda, data si rezultat.",
      "/bot-log render arata rezultatul in limba serverului si nu creeaza mentiuni invalide pentru user lipsa"]
  ],
  "/bot-log older": [
    ["Afiseaza comenzi admin dintr-o zi, o saptamana sau o luna anume.",
      "/bot-log older filtreaza pe luna si finalizeaza imediat un lot exact de 25"],
    ["Pentru luna foloseste start in format YYYY-MM; pentru zi si saptamana foloseste YYYY-MM-DD.",
      "intervalele acceptate sunt exact zi, saptamana si luna, validate ca date reale"]
  ],
  "/server-log recent": [
    ["Afiseaza cele mai recente schimbari importante salvate pentru server.",
      "/server-log render afiseaza actiunea si detaliile auditului server"]
  ],
  "/server-log older": [
    ["Afiseaza schimbari server dintr-o zi, o saptamana sau o luna anume.",
      "/server-log older foloseste aceeasi livrare automata in loturi"],
    ["Pentru luna foloseste start in format YYYY-MM; pentru zi si saptamana foloseste YYYY-MM-DD.",
      "intervalele acceptate sunt exact zi, saptamana si luna, validate ca date reale"]
  ],
  "/reset-config": [
    ["Reseteaza toate setarile botului pentru server la valorile implicite.",
      "/reset-config confirm:true reseteaza toate suprafetele de configurare"],
    ["Cererile de aprobare active sunt anulate.",
      "/reset-config anuleaza aprobarile active, ca sa nu reinvie cand protectiile sunt repornite"],
    ["Istoricul rapoartelor ramane pastrat, la fel timeout-urile, mute-urile si canalele blocate active, ca sa poata fi ridicate dupa reset cu /timeout remove, /mute remove si /unlock-channel.",
      "reset-config nu sterge starea canalelor blocate, deci /unlock-channel le poate restaura exact"],
    ["Avertismentele membrilor raman si ele in /warn list, dar canalul lor si limita din /warn ban-limit se reseteaza, deci banul automat ramane oprit pana setezi din nou o limita.",
      "/reset-config pastreaza avertismentele membrilor si reseteaza doar canalul si limita lor"],
    ["Resetarea ruleaza numai cand confirm este true.",
      "/reset-config refuza operatia fara confirm:true (nu sterge lista dead-letter)"]
  ],
  "/admin-alerts set": [
    ["Seteaza canalul in care botul trimite alerte administrative despre erori operationale, dead-letter, permisiuni si rapoarte noi.",
      "/admin-alerts set verifica permisiunile si salveaza canalul",
      "adminAlert trimite in canalul Discord configurat pentru guild-ul cerut"]
  ],
  "/admin-alerts off": [
    ["Opreste livrarea alertelor administrative in Discord pentru server.",
      "/admin-alerts off scoate canalul de alerte administrative"]
  ],
  "/admin-command-access list": [
    ["Afiseaza regula globala si regulile dedicate pe comenzi admin.",
      "formatAccessList: linia globala implicita + o regula scoped"],
    ["Cu command afiseaza regula exacta pentru comanda aleasa sau fallback-ul global folosit.",
      "/admin-command-access list pentru command arata regula dedicata sau fallback global"]
  ],
  "/delete admin-command-access": [
    ["Sterge regula de rol globala sau regula dedicata unei comenzi admin si revine la fallback-ul ramas: regula globala, Administrator sau cod global de acces.",
      "/delete admin-command-access sterge regula configurata",
      "/delete admin-command-access cu command sterge doar regula dedicata"]
  ],
  "/delete suggest-command": [
    ["Sterge o comanda sugerata din lista serverului impreuna cu descrierea ei.",
      "/delete suggest-command cere admin runtime si sterge sugestia normalizata din colectie"]
  ],
  "/delete watchlist-game": [
    ["Sterge un joc din lista propunerilor pentru watchlist; foloseste aceeasi logica precum /watchlist-game delete.",
      "/delete watchlist-game sterge propunerea la fel ca /watchlist-game delete"]
  ],
  "/maintenance": [
    ["Afiseaza zonele operationale care trebuie verificate: surse cu erori, outbox, dead-letter, backup vechi, canale lipsa sau devenite inaccesibile (inclusiv pentru anti-raid, moderation-guard si reclame) si notificari oprite.",
      "buildMaintenanceReport semnaleaza outbox, dead-letter, backup vechi si canal lipsa",
      "buildMaintenanceReport enumera toate modulele cu canal lipsa",
      "/maintenance semnaleaza cand toate notificarile sunt oprite"]
  ],
  "/template set": [
    ["Seteaza template-ul unei comenzi si valideaza placeholder-ele acceptate.",
      "template set respinge placeholderul necunoscut fara scriere"],
    ["Limita este de 500 caractere pentru updates/reduceri si 1000 pentru YouTube.",
      "/template set refuza peste 500 de caractere pentru updates si reduceri si peste 1000 pentru YouTube"]
  ],
  "/template reset": [
    ["Sterge template-ul personalizat si revine la valoarea implicita.",
      "/template reset revine la valoarea implicita, iar status arata activul, implicitul si placeholderele"]
  ],
  "/template status": [
    ["Afiseaza template-ul activ, valoarea implicita si placeholder-ele disponibile.",
      "/template reset revine la valoarea implicita, iar status arata activul, implicitul si placeholderele"]
  ],
  "/game-alias add": [
    ["Adauga un nume alternativ unic pentru un joc pe server.",
      "game-alias add sub limita foloseste pipeline atomic pe cheia jocului, nu tot obiectul (audit 154b #2)",
      "aliasOwner detecteaza conflictele cu chei, nume, aliasuri globale si locale"]
  ],
  "/game-alias remove": [
    ["Sterge un alias personalizat al jocului.",
      "game-alias remove foloseste $pull pe cheia jocului (fara clobber) si raporteaza inexistenta (audit 154b #2)"]
  ],
  "/game-alias list": [
    ["Listeaza aliasurile personalizate salvate pentru joc.",
      "/game-alias list arata doar aliasurile jocului cerut"]
  ],
  "/notification preview": [
    ["Previzualizeaza continutul si embed-ul unei notificari cu template-ul activ, fara livrare sau modificarea starii.",
      "notification preview foloseste template-ul activ fara scriere sau side effects"]
  ],
  "/lock-channel": [
    ["Blocheaza mesajele membrilor, salveaza starea exacta allow/deny/inherit si accepta motiv text fara linkuri sau atasament direct.",
      "lock: blocarea fara motiv si fara atasament e refuzata, cu atasament trece",
      "readLockedChannelPermissionState citeste exact allow/deny/inherit din overwrite",
      "/lock-channel trimite anuntul de blocare cu send legat de canal, nu detasat (audit #4)"]
  ],
  "/unlock-channel": [
    ["Restaureaza exact permisiunea Send Messages existenta inainte de blocare.",
      "/unlock-channel pune la loc exact permisiunea Send Messages salvata la blocare"]
  ],
  "/purge": [
    ["Sterge pana la 50 de mesaje recente si explica limita Discord de 14 zile si mesajele omise.",
      "purge explica limita Discord de 14 zile si cate mesaje au fost omise"]
  ],
  "/purge-amount": [
    ["Sterge pana la numarul indicat de mesaje recente si raporteaza mesajele omise.",
      "/purge-amount cere exact numarul indicat si spune cate mesaje au fost omise"]
  ],
  "/timeout add": [
    ["Aplica timeout atomic fata de persistenta; motivul poate fi text fara linkuri sau atasament direct.",
      "timeout: daca persistenta cade, sanctiunea aplicata pe Discord e ridicata inainte de a arunca",
      "motivul invalid nu ajunge niciodata la Discord"],
    ["Membrul afla in privat motivul, termenul si cum poate contesta.",
      "mesajul privat spune ce sanctiune, de ce si pana cand, in limba serverului"]
  ],
  "/timeout remove": [
    ["Elimina timeout-ul unui membru.",
      "remove-timeout: persistenta cazuta readuce sanctiunea cu timpul ramas",
      "/timeout remove si /mute remove ridica sanctiunea si o scot din starea salvata"]
  ],
  "/timeout list": [
    ["Afiseaza timeout-urile active din starea persistata a botului (nu reconciliaza live cu Discord).",
      "/timeout list si /mute list arata sanctiunile salvate, fara sa intrebe Discord"]
  ],
  "/mute add": [
    ["Aplica mute atomic fata de persistenta; motivul poate fi text fara linkuri sau atasament direct.",
      "/mute add retrage mute-ul daca salvarea esueaza",
      "motivul invalid nu ajunge niciodata la Discord"],
    ["Membrul afla in privat motivul, termenul si cum poate contesta.",
      "mesajul privat spune ce sanctiune, de ce si pana cand, in limba serverului"]
  ],
  "/mute remove": [
    ["Elimina mute-ul unui membru.",
      "/timeout remove si /mute remove ridica sanctiunea si o scot din starea salvata"]
  ],
  "/mute list": [
    ["Afiseaza mute-urile active din starea persistata a botului (nu reconciliaza live cu Discord).",
      "/timeout list si /mute list arata sanctiunile salvate, fara sa intrebe Discord"]
  ],
  "/kick": [
    ["Elimina un membru de pe server.",
      "/kick si /ban aplica doar actiunea ceruta pe membrul ales"],
    ["Membrul afla in privat motivul si cum poate contesta.",
      "mesajul privat spune ce sanctiune, de ce si pana cand, in limba serverului",
      "mesajele private inchise nu opresc sanctiunea, iar moderatorul afla"],
    ["In motivul din Audit Log apare moderatorul care a rulat comanda; moderation-guard il numara pe el, nu botul.",
      "/kick si /ban scriu moderatorul in motivul din Audit Log",
      "ban-urile date prin /ban se atribuie moderatorului care a rulat comanda, nu botului"]
  ],
  "/ban": [
    ["Baneaza un membru; cu durata (pana la 365 de zile), botul il debaneaza singur in cel mult cateva minute dupa termen.",
      "/kick si /ban aplica doar actiunea ceruta pe membrul ales",
      "/ban fara durata ramane permanent, iar cu durata anunta cand expira",
      "/ban cu durata gresita nu devine ban permanent",
      "ban-ul temporar expirat este ridicat o singura data"],
    ["Membrul afla in privat motivul, termenul si cum poate contesta.",
      "mesajul privat spune ce sanctiune, de ce si pana cand, in limba serverului",
      "la ban, inregistrarea si mesajul privat vin inainte de actiune"],
    ["In motivul din Audit Log apare moderatorul care a rulat comanda; moderation-guard il numara pe el, nu botul.",
      "/kick si /ban scriu moderatorul in motivul din Audit Log",
      "ban-urile date prin /ban se atribuie moderatorului care a rulat comanda, nu botului"]
  ],
  "/unban": [
    ["Debaneaza utilizatorul prin API-ul guild.bans.remove.",
      "unban foloseste API-ul de bans al guild-ului fara a cere membrul prezent"],
    ["In motivul din Audit Log apare moderatorul care a rulat comanda.",
      "unban scrie moderatorul in motivul din Audit Log"]
  ],
  "/warn add": [
    ["Publica dovada intr-un canal dedicat si poate declansa auto-ban.",
      "warn livreaza mesajul cu this legat de canal, nu printr-un send detasat (audit #3)",
      "warn: la atingerea limitei se aplica ban automat, iar esecul lui nu anuleaza avertismentul"],
    ["Botul pastreaza motivul 180 de zile, pentru contestatie.",
      "sanctiunile, motivul lor si contestatiile se pastreaza 180 de zile in baza de date reala"],
    ["Membrul afla in privat motivul si cum poate contesta.",
      "mesajul privat spune ce sanctiune, de ce si pana cand, in limba serverului",
      "mesajele private inchise nu opresc sanctiunea, iar moderatorul afla"]
  ],
  "/contest": [
    ["Contesta o sanctiune primita prin bot: alegi serverul si scrii de ce crezi ca este pe nedrept.",
      "/contest trimite contestatia doar adminilor serverului unde a fost data sanctiunea",
      "autocomplete-ul pentru server arata doar sanctiunile inca necontestate ale membrului"],
    ["Contestatia ajunge doar la moderatorii acelui server, o singura data pentru fiecare sanctiune, iar raspunsul vine in privat.",
      "/contest trimite contestatia doar adminilor serverului unde a fost data sanctiunea",
      "/contest refuza un server unde membrul nu are sanctiuni si o a doua contestatie",
      "contestatia respinsa lasa sanctiunea si anunta membrul"]
  ],
  "/contest-list": [
    ["Afiseaza contestatiile facute pe acest server: cine contesta, ce sanctiune, motivul ei si ce spune membrul.",
      "contestatia ramane in /contest-list si cand canalul moderatorilor nu merge",
      "/contest-list arata cine a decis contestatiile vechi, dupa starea ceruta"],
    ["Cele in asteptare au butoane de acceptare si respingere; acceptarea ridica sanctiunea.",
      "contestatia acceptata ridica ban-ul si anunta membrul",
      "acceptarea ridica doar sanctiunea contestata, nu una mai noua"]
  ],
  "/warn remove": [
    ["Elimina cel mai recent avertisment.",
      "remove-warn elimina un singur avertisment si raporteaza numarul ramas"]
  ],
  "/warn list": [
    ["Afiseaza sumarul avertismentelor grupat pe utilizator: totalul de warn-uri active, sortat descrescator, cu data ultimului warn.",
      "/warn list grupeaza dupa utilizator: total activ per user, sortat descrescator, o singura intrare (raport post-#699, #5)"]
  ],
  "/warn ban-limit": [
    ["Seteaza limita de avertismente pentru ban automat.",
      "warn-ban-limit afiseaza valoarea anterioara si valoarea noua",
      "warn: la atingerea limitei se aplica ban automat, iar esecul lui nu anuleaza avertismentul"]
  ],
  "/security-log": [
    ["Afiseaza paginat cronologia incidentelor tuturor protectiilor, cu date periculoase redactate.",
      "cronologia unificata e ordonata descrescator peste toate modulele (F-44)",
      "token-urile, linkurile si ID-urile sunt redactate (F-42)",
      "paginarea respecta dimensiunea si numara paginile corect (F-42)"]
  ],
  "/security-status": [
    ["Arata pornit/oprit/incomplet/degradat pentru fiecare protectie si pentru cele sase subprotectii moderation-guard.",
      "toate cele sase subprotectii moderation-guard apar in raport (F-43)",
      "o protectie oprita este raportata ca oprita, nu ca degradata (F-43)",
      "o protectie pornita fara canal este incompleta, nu pornita (F-43)",
      "o protectie pornita cu lipsuri de permisiuni este degradata si le enumera (F-43)"]
  ],
  "/permission-request": [
    ["Cere aprobarea ownerului pentru o operatiune de securitate: bot-add, permission-grant, moderation-mass, webhook, server-structure sau protected-resource-change.",
      "/permission-request salveaza cererea si o trimite in canalul configurat",
      "fiecare subprotectie moderation-guard are o schema de validare (F-05)"]
  ],
  "/permission-requests list": [
    ["Listeaza cererile de aprobare de securitate, cu filtre optionale dupa status si tip; cele active apar inaintea istoricului.",
      "/permission-requests list filtreaza dupa status si tip si pune cererile active primele"]
  ],
  "/ad request": [
    ["Cere aprobarea proprietarului inainte sa publici o reclama.",
      "cu protectia oprita, cererea e refuzata cu explicatie in loc sa fie salvata",
      "cererea salveaza reclama exacta si ajunge in canal cu butoane"],
    ["Cererea salveaza utilizatorul, textul exact, linkul, invitatia si atasamentul; aprobarea e legata de reclama si utilizatorul exacte, acopera cel mult un atasament, se foloseste o singura data si expira.",
      "cererea salveaza reclama exacta si ajunge in canal cu butoane",
      "o aprobare exacta se consuma o singura data",
      "aprobarea nu acopera alta reclama si nici alt utilizator",
      "o aprobare expirata nu mai trece"],
    ["Decizia iti este trimisa in privat, iar o reclama aprobata poate fi publicata timp de o ora.",
      "decizia pastreaza textul reclamei in canal si anunta solicitantul cat timp mai poate publica"]
  ],
  "/ad permissions": [
    ["Afiseaza cererile si aprobarile pentru reclame, cu ID, utilizator, rezumatul reclamei, status, data solicitarii, decizia ownerului, expirarea si folosirea.",
      "/ad permissions arata toate campurile promise pentru o cerere"],
    ["Cererile active apar inaintea istoricului.",
      "lista de cereri pune activele inaintea istoricului"]
  ],
  "/ad attempts": [
    ["Afiseaza tentativele active 0/3, 1/3 sau 2/3 ale unui membru, totalul reclamelor sterse, warn-urile automate, ultima tentativa, canalul si istoricul grupurilor de trei tentative.",
      "/ad attempts arata contorul si istoricul, iar un membru curat primeste 0/3",
      "raportul de tentative spune cate warn-uri au fost emise, nu doar contorul curent"]
  ],
  "/anti-raid status": [
    ["Arata incidentul anti-raid activ sau ultimul: ID, etapa, canalele blocate acum, participantii opriti si cei ramasi, durata lockdown-ului, timpul ramas din perioada de siguranta, progresul restaurarii, operatiunile ramase si erorile.",
      "statusul arata etapa, canalele blocate, participantii si erorile",
      "/anti-raid status arata si durata lockdown-ului, si timpul ramas din perioada de siguranta"]
  ],
  "/anti-raid participant-list": [
    ["Listeaza participantii incidentului activ, ai ultimului raid sau ai incidentului indicat, cu sanctiunile aplicate, cele esuate si ultima eroare.",
      "lista participantilor arata sanctiunile aplicate, cele esuate si eroarea",
      "participant-list nu arata incidentul altui server"]
  ],
  "/anti-raid force-start": [
    ["Confirma manual un raid, genereaza un ID de incident si porneste interventia.",
      "force-start confirma manual un raid si il marcheaza ca pornit manual",
      "force-start porneste interventia, nu doar salveaza incidentul"],
    ["Owner-only.",
      "subcomenzile owner-only sunt refuzate unui admin obisnuit"]
  ],
  "/anti-raid force-stop": [
    ["Incheie manual interventia si porneste restaurarea controlata.",
      "force-stop porneste restaurarea, nu doar schimba etapa"],
    ["Se poate folosi numai dupa un raid confirmat si nu anuleaza sanctiunile aplicate.",
      "force-stop se poate folosi numai dupa un raid confirmat",
      "force-stop trece incidentul in restaurare si spune ca sanctiunile raman"],
    ["Owner-only.",
      "subcomenzile owner-only sunt refuzate unui admin obisnuit"]
  ],
  "/anti-raid participant-add": [
    ["Adauga manual un participant omis si il introduce in fluxul Mute 24h -> Timeout 24h -> Ban.",
      "participant-add introduce membrul in fluxul de sanctiuni",
      "scara de sanctiuni pentru oameni e mute, apoi timeout, apoi ban"],
    ["Owner-only.",
      "subcomenzile owner-only sunt refuzate unui admin obisnuit"]
  ],
  "/anti-raid participant-remove": [
    ["Elimina din incident un participant identificat gresit.",
      "participant-remove scoate membrul, dar spune raspicat ca sanctiunile raman"],
    ["NU anuleaza automat sanctiunile deja aplicate.",
      "participant-remove scoate membrul, dar spune raspicat ca sanctiunile raman"],
    ["Owner-only.",
      "subcomenzile owner-only sunt refuzate unui admin obisnuit"]
  ],
  "/anti-raid trusted-bot-add": [
    ["Adauga un bot pe lista de incredere: anti-raid nu ii mai urmareste actiunile si nu il mai baneaza automat.",
      "trusted-bot-add salveaza botul, trusted-bot-list il arata, iar trusted-bot-remove il scoate",
      "un bot de incredere nu deschide incident si nu este banat, iar unul obisnuit este"],
    ["Accepta doar boti, cel mult 25.",
      "trusted-bot-add refuza membrii obisnuiti, botul propriu si al 26-lea bot"],
    ["Daca botul este deja intr-un incident activ, il scoate din incident, fara sa anuleze sanctiunile aplicate.",
      "trusted-bot-add scoate botul din incidentul activ si spune ca sanctiunile raman"],
    ["Owner-only.",
      "subcomenzile owner-only sunt refuzate unui admin obisnuit"]
  ],
  "/anti-raid trusted-bot-remove": [
    ["Scoate un bot de pe lista de incredere, iar anti-raid il urmareste din nou.",
      "trusted-bot-add salveaza botul, trusted-bot-list il arata, iar trusted-bot-remove il scoate",
      "un bot de incredere nu deschide incident si nu este banat, iar unul obisnuit este"],
    ["Owner-only.",
      "subcomenzile owner-only sunt refuzate unui admin obisnuit"]
  ],
  "/anti-raid trusted-bot-list": [
    ["Arata botii de pe lista de incredere.",
      "trusted-bot-add salveaza botul, trusted-bot-list il arata, iar trusted-bot-remove il scoate"]
  ],
  "/protected-resource": [
    ["Marcheaza canale, categorii si roluri ca resurse critice. add salveaza snapshot-ul si evalueaza daca prevenirea poate fi garantata, remove scoate resursa din protectie fara sa o stearga si restaureaza accesul restrictionat preventiv, numind tintele la care nu a reusit, list arata resursele, starea snapshot-ului si cauzele exacte pentru cele degraded.",
      "tipurile acceptate sunt exact cele trei din specificatie",
      "adaugarea salveaza snapshot-ul, iar a doua adaugare nu il suprascrie",
      "un canal fara roluri privilegiate primeste protectie completa",
      "un rol cu Administrator face canalul degraded, cu cauza numita",
      "scoaterea din protectie nu sterge resursa si e idempotenta",
      "/protected-resource remove numeste tintele al caror acces nu a putut fi restaurat",
      "lista arata intai resursele degraded, cu numarul lor in antet"],
    ["Aplicarea porneste doar cand /start moderation-guard este activ.",
      "cu moderation-guard oprit nu se sanctioneaza, dar snapshot-ul urmareste realitatea"],
    ["O resursa e marcata degraded cand prevenirea nu poate fi garantata, de exemplu roluri cu Administrator care ignora overwrite-urile canalului sau un rol protejat mai sus decat rolul botului.",
      "un rol cu Administrator face canalul degraded, cu cauza numita",
      "un rol deasupra rolului botului nu poate fi restaurat si o spune explicit"]
  ]
};
