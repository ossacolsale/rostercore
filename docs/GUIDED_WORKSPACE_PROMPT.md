# RosterCore 0.8.0 — Guided Workspace, pianificazione autonoma e AI portabile

## Missione

Evolvi RosterCore da applicazione Desktop AI-first a prodotto personalizzabile dall'esperto per operatori completamente inesperti.

L'AI deve poter configurare non soltanto le regole di turnazione, ma anche le attività quotidiane disponibili, le impostazioni predefinite e le guide interattive che accompagnano l'utente durante il lavoro.

L'obiettivo finale è che una persona non tecnica possa avviare il programma ed eseguire le operazioni abituali senza formazione preventiva, senza conoscere la struttura del software e senza dover utilizzare direttamente un assistente AI, che resta disponibile come aiuto facoltativo.

Parti dall'attuale versione 0.7.0 su main del repository `https://github.com/ossacolsale/RosterCore`. Verifica il commit di partenza e lo stato del branch prima di procedere; lavora su `feature/guided-operator`, preservando eventuali modifiche non correlate.

La 0.8.0 deve integrare anche: estensione autonoma dei periodi, gestione ricorrente delle settimane escluse, uso automatico delle risorse CPU, ottimizzazione generale delle rotazioni e delle combinazioni, esportazione AI autosufficiente e stampa mensile A4 essenziale. Non specializzare il prodotto sul caso della farmacia: utilizzalo come test realistico di funzionalità generiche.

## 1. Direttive generali

Leggi AGENTS.md e soltanto i sorgenti pertinenti.

Assumi le competenze coordinate di un product designer, uno specialista di ergonomia cognitiva e accessibilità, un progettista UI desktop, un software architect e un senior frontend engineer.

Usa eventuali subagent realmente disponibili soltanto per revisioni circoscritte. Non produrre riunioni simulate, audit prolissi o documentazione speculativa.

Conserva il motore C++, OR-Tools CP-SAT, React, Electron, Node.js, SQLite e i contratti esistenti. Estendi i contratti matematici soltanto dove necessario per le nuove semantiche di rotazione e calendario; mantieni compatibilità, migrazioni esplicite e validazione indipendente.

Organizza il lavoro in incrementi verificabili: (1) calendario e ricerca, (2) stampa, (3) rotazione generale, (4) pacchetto AI e profilo operativo, (5) setup, host/client e collaudo integrato. Adatta l'ordine alle dipendenze reali. Non comprimere tutto in un singolo cambiamento monolitico; non dichiarare completate parti non testate. Se incontri un limite architetturale, implementa quanto è verificabile e documenta puntualmente il residuo senza simulare funzionalità.

Non ricreare una seconda applicazione semplificata. Personalizza e riutilizza quella esistente.

Non introdurre linguaggi di scripting, framework di workflow generici, integrazioni AI online o nuovi servizi esterni.

Procedi direttamente all'implementazione per incrementi funzionanti.

## 2. Distribuzione portabile preconfigurata

Implementa un meccanismo semplice di inizializzazione assistita da un file convenzionale `rostercore.setup.json`, individuabile nella directory dell'eseguibile portabile.

Il documento deve poter racchiudere uno scenario nativo già valido e un profilo operativo dichiarativo, mantenendoli come componenti distinte.

Riutilizza i formati di scenario esistenti. Non aggiungere proprietà UI allo schema matematico C++.

L'esperto deve poter esportare il file di consegna, importarlo su un'altra installazione e utilizzarlo per inizializzare un workspace vuoto.

Per Windows portable, usa la directory reale dell'eseguibile distribuito, tramite `PORTABLE_EXECUTABLE_DIR` quando disponibile, non la directory temporanea di estrazione Electron.

Su filesystem locale supportato, crea o riapri automaticamente il database `RosterCore.sqlite` accanto all'eseguibile quando è presente una configurazione di distribuzione portabile appropriata.

L'esperienza standard dell'installer e dei workspace esistenti deve restare compatibile.

Inizializza il database una sola volta, dopo validazione e conferma dell'esperto. La presenza del file di setup non deve mai causare la sovrascrittura di dati esistenti.

Gestisci in modo chiaro directory non scrivibili, file mancanti e configurazioni incompatibili. Non ripiegare silenziosamente su un altro database.

## 3. Distribuzione NAS e multipostazione

Supporta il caso realistico in cui l'eseguibile Windows portabile e il file di setup siano distribuiti attraverso una cartella condivisa NAS.

Non rimuovere i controlli esistenti che impediscono l'apertura diretta concorrente di SQLite tramite SMB/NFS.

Riutilizza l'attuale architettura HTTPS host/client.

Se la NAS supporta l'esecuzione di RosterCore Host, il database deve poter risiedere fisicamente sul filesystem locale della NAS, nella directory predisposta dall'esperto, eventualmente corrispondente alla cartella condivisa.

Predisponi un avvio headless documentato e distribuibile per un ambiente Linux effettivamente compatibile, riutilizzando backend, motore e dipendenze esistenti. Non promettere compatibilità universale con NAS, ARM o sistemi operativi proprietari.

Se la NAS funziona soltanto come file server, supporta il modello alternativo con host su un PC sempre acceso, database locale all'host e backup sulla NAS.

In modalità condivisa, l'eseguibile portable deve potersi collegare automaticamente all'host predisposto dall'esperto, senza mostrare schermate di configurazione all'operatore.

Prevedi parametri di connessione preconfigurabili, separati dal documento prodotto dall'AI. Mantieni credenziali e materiale TLS fuori dai pacchetti AI e dai file pubblici. Non disabilitare la verifica dei certificati.

Mantieni i dati temporanei e il profilo Electron locali a ciascuna postazione.

Non utilizzare la cartella condivisa come meccanismo di sincronizzazione dei database. Non introdurre lock distribuiti artigianali.

Preserva transazioni, controllo ottimistico delle revisioni e verifica del risultato rispetto allo snapshot utilizzato.

In caso di conflitto, disconnessione o host non raggiungibile, mostra un messaggio operativo comprensibile e non dichiarare salvate modifiche che non lo sono.

## 4. Nuovo profilo operativo dichiarativo

Introduci un formato versionato, ad esempio `rostercore.operator-profile`, appartenente al livello applicativo.

Il profilo deve consentire di definire:

- Nome del profilo.
- Vista iniziale.
- Azioni rapide ordinate.
- Etichette personalizzate ed eventuali icone da un catalogo predefinito.
- Parametri predefiniti per ciascuna azione.
- Opzioni secondarie da mostrare o nascondere.
- Guide contestuali.
- Preferenze di visualizzazione e stampa pertinenti.

Usa un piccolo catalogo di azioni tipizzate, validate e documentate.

Implementa almeno:

- Visualizzazione calendario.
- Stampa/esportazione calendario con impostazioni predefinite.
- Inserimento e modifica di ferie/assenze.
- Generazione di nuovi turni ed estensione della pianificazione con periodi selezionabili.
- Rigenerazione dei turni futuri.
- Consultazione dei calendari precedenti.
- Pubblicazione.
- Conferma del lavoro svolto.
- Backup, quando disponibile nella modalità corrente.
- Modifica delle regole con un LLM esterno, con una guida facoltativa.

L'AI deve poter personalizzare soltanto capacità realmente implementate.

Non accettare codice JavaScript, HTML arbitrario, URL eseguibili, comandi shell, selettori CSS arbitrari o chiamate API definite liberamente nel profilo.

Valida struttura, identificativi, parametri, compatibilità e riferimenti del profilo prima dell'applicazione.

## 5. Persistenza e aggiornamento del profilo

Associa il profilo operativo al workspace, non al singolo browser o PC.

Memorizzalo in SQLite attraverso una migrazione minima e retrocompatibile. Rendilo disponibile anche ai client collegati all'host.

Mantieni il profilo indipendente dallo scenario matematico e dalla sua revisione, pur rispettando la concorrenza del workspace.

L'aggiornamento della guida, delle etichette o delle preferenze UI non deve modificare gli hash della configurazione matematica, invalidare i calendari o alterare lo storico.

Assicura importazione, esportazione e recupero del profilo. I backup completi applicativi devono includerlo attraverso un formato compatibile e versionato, senza invalidare i backup nativi esistenti.

Riutilizza i meccanismi di stampa già presenti. I preset definiti dal profilo devono essere condivisi fra le postazioni e non dipendere esclusivamente dal localStorage.

## 6. Interfaccia operativa ultrasemplificata

Realizza un'interfaccia quotidiana centrata sulle attività, con un pannello rapido personalizzabile e sempre accessibile.

Preferisci una barra laterale compatta con pulsanti grandi, etichette leggibili e icone coerenti, adattabile alle finestre più piccole senza sottrarre inutilmente spazio al calendario.

Il contenuto principale deve mostrare esclusivamente ciò che serve per completare l'attività selezionata.

Esempi:

- Visualizza turni: apre direttamente il calendario con il periodo configurato.
- Stampa calendario: propone il periodo e utilizza il preset di stampa stabilito dall'esperto.
- Ferie e assenze: apre direttamente il modulo pertinente, senza passare attraverso l'anagrafica o un menu di operazioni.
- Calcola nuovi turni: presenta le date richieste e avvia il calcolo dopo la conferma necessaria.
- Calendari precedenti: presenta direttamente l'elenco dei calendari salvati.

Riutilizza `CalendarWorkspace`, `CalendarChanges`, `People`, `ExportDialog`, `ScheduleLibrary` e le operazioni backend già disponibili.

Estrai soltanto le parti necessarie per permettere l'accesso diretto alle singole attività. Non duplicare form, validatori o logica operativa.

Per ogni attività mostra i soli controlli indispensabili. Consenti all'esperto di scegliere quali opzioni secondarie rendere accessibili.

Mantieni un accesso discreto alla gestione completa dell'applicazione, denominato ad esempio Gestione esperto.

La modalità operativa è una personalizzazione ergonomica, non un sistema di autorizzazione. Non presentare l'occultamento dei controlli come una protezione di sicurezza.

Senza profilo operativo, RosterCore deve continuare a funzionare con l'interfaccia 0.7.0.

## 7. Guide interattive contestuali

Implementa un piccolo motore di accompagnamento riutilizzabile, non un framework generico di automazione UI.

Associa alle operazioni supportate identificativi semantici stabili dei controlli e degli stati rilevanti.

Esempi:

- `absence.person`
- `absence.start`
- `absence.end`
- `absence.review`
- `generation.start`
- `generation.end`
- `print.period`
- `print.preview`

Gli identificativi effettivi devono appartenere al catalogo delle capacità operative e non dipendere dalle traduzioni, dai nomi delle classi CSS o dalla disposizione accidentale del DOM.

Una guida deve poter specificare:

- Azione interessata.
- Sequenza dei passaggi supportati.
- Controllo o stato da evidenziare.
- Breve istruzione personalizzata.
- Condizione di completamento prevista dal catalogo.
- Eventuale passaggio alla schermata successiva.

Il sistema deve evidenziare il controllo interessato, portarlo in vista se necessario e accompagnare l'utente attraverso la navigazione reale.

Non limitarti a mostrare una sequenza di tooltip senza relazione con l'operazione in corso.

Avanza automaticamente quando l'utente ha effettivamente completato un passaggio valido, oppure attraverso un pulsante Continua quando appropriato.

Prevedi sempre Indietro, Esci dalla guida e Aiutami.

La guida deve poter essere proposta automaticamente all'inizio di un'attività oppure attivata su richiesta, secondo il profilo.

Non obbligare chi ha imparato l'operazione a seguire ogni volta tutti i passaggi.

Non confermare automaticamente modifiche, pubblicazioni, consolidamenti o azioni irreversibili. Le conferme restano esplicite.

Se un controllo non è disponibile o una condizione non è soddisfatta, fornisci un percorso alternativo comprensibile. Evita guide bloccate o sovrapposizioni che impediscano l'interazione.

Usa pochi componenti grafici condivisi, leggibili e accessibili da tastiera.

## 8. Generazione dei turni per periodi scelti dall'operatore

Verifica attentamente la semantica attuale.

Oggi il solver opera sul periodo definito nello scenario, mentre la rigenerazione parte da una data e utilizza il contesto esistente.

Realizza un percorso operativo per scegliere data iniziale e finale di una nuova pianificazione senza modificare manualmente il JSON.

Riutilizza, quando semanticamente corretto, le operazioni tipizzate esistenti, incluso `SET_CALENDAR`, e le funzioni di generazione e rigenerazione.

Non confondere il filtro di visualizzazione del calendario con l'effettivo periodo di ottimizzazione.

Preserva lo storico consolidato, le assegnazioni protette, le configurazioni datate, i saldi di equità e i vincoli a cavallo dei periodi.

Non alterare silenziosamente le regole di apertura, ricorrenza o calendario.

Una modifica del periodo richiede la validazione nativa e le autorizzazioni già previste dal contratto.

Se un periodo non è compatibile con le regole o richiede una revisione del calendario ufficiale, mostra all'utente il percorso appropriato.

Non fingere di supportare la pianificazione parziale se il motore non può garantire le semantiche richieste.

Aggiungi nella vista Calendario un accesso diretto «Estendi pianificazione» e un percorso «Calcola nuovi turni» con periodo precompilato (ad esempio il mese successivo), modificabile prima della conferma. Non imporre all'operatore di esportare un pacchetto AI per cambiare le date o continuare con le stesse regole.

Gestisci distintamente ricalcolo di una bozza, rigenerazione futura di un piano pubblicato, estensione dell'orizzonte e consolidamento di lavoro effettivamente svolto. Non consolidare automaticamente periodi futuri o non confermati. Dopo la conferma di lavoro svolto, riutilizza i saldi di equità e i vincoli a cavallo dei periodi. In anteprima rendi evidente il nuovo intervallo e l'eventuale impatto sulle pubblicazioni.

### 8.1 Esclusioni ricorrenti dal calcolo

Rendi configurabile, in Gestione esperto e mediante AI, l'esclusione dalla pianificazione di uno o più profili settimanali o di ricorrenze esplicite, senza eliminare le settimane dal calendario visualizzato. Caso di test: ciclo quadrisettimanale con una settimana H24/DI_TURNO esclusa dal solver, mantenendo le altre tre regolari.

Non hardcodare nomi come DI_TURNO o intervalli di quattro settimane. Conserva le esclusioni manuali, i profili storici bloccati, le eccezioni/override e le festività/chiusure. Non confondere esclusione con riposo, assenza, chiusura o settimana non ancora configurata. Una settimana esclusa non deve maturare saldi di equità né produrre assegnazioni di default; rispetta la semantica nativa nei vincoli a cavallo di tali intervalli.

Valuta una regola nativa dichiarativa versionata oppure una materializzazione controllata e riproducibile delle esclusioni per ogni estensione; se scegli quest'ultima, gestisci provenienza, rimozioni, override, profili a frequenza non deterministica e duplicazioni. Non dedurre automaticamente che un profilo non debba essere pianificato solo dal suo nome. L'esperto imposta la regola una volta, l'operatore la riutilizza. Mostra le date escluse nell'anteprima di estensione.

## 9. Collaborazione con l'AI

Estendi il sistema AI-first esistente per consentire anche la creazione e modifica dei profili operativi.

Fornisci all'assistente esterno un pacchetto compatto contenente:

- Catalogo delle azioni operative disponibili.
- Identificativi dei controlli e dei passaggi guidati.
- Parametri supportati.
- Schema del profilo operativo.
- Esempio funzionante.
- Breve guida di authoring.
- Contesto dello scenario soltanto quando pertinente e autorizzato.

L'esperto deve poter descrivere in linguaggio naturale le esigenze degli operatori.

Ad esempio:

"Il personale deve soltanto consultare e stampare i turni, inserire ferie e assenze e calcolare quelli del mese successivo. Predisponi una guida elementare per ogni operazione, usa la stampa A4 orizzontale e non mostrare impostazioni tecniche."

L'AI deve poter restituire un profilo valido e direttamente importabile.

Mantieni il flusso prepara richiesta → copia/scarica → importa → valida → anteprima → conferma.

Consenti di modificare il profilo senza dover esportare e sostituire ogni volta l'intero scenario.

Non introdurre chiamate a provider AI durante l'utilizzo quotidiano.

Distingui due percorsi: l'operatore svolge le attività ordinarie direttamente nell'applicazione e può usare l'AI quando necessario; l'esperto accede alla configurazione AI-first (scenario, profilo, guide, preset e predisposizione). Il profilo può essere preparato una sola volta e aggiornato quando cambiano le esigenze. Il prodotto resta utilizzabile anche senza AI, con l'interfaccia completa e l'importazione manuale.

### 9.0 — AI opzionale anche per l'operatore

La distinzione tra esperto e operatore quotidiano è ergonomica e funzionale, non costituisce una separazione rigida delle capacità né un sistema di autorizzazione.

L'esperto utilizza prevalentemente l'AI nella fase preliminare di configurazione dello scenario, del profilo operativo, delle guide interattive e delle impostazioni predefinite.

L'operatore quotidiano deve poter svolgere tutte le attività ordinarie senza AI, ma deve anche poter ricorrere occasionalmente a un LLM esterno per modificare vincoli, regole, preferenze, rotazioni e altri aspetti della pianificazione.

Prevedi pertanto:

- Un'azione operativa tipizzata, denominata ad esempio «Modifica le regole con l'AI», configurabile nel profilo operativo.
- Un percorso ultrasemplificato per descrivere la modifica desiderata in linguaggio naturale.
- L'esportazione di un pacchetto AI autosufficiente, senza necessità di selezionare opzioni tecniche, consultare GitHub o aggiungere manualmente istruzioni.
- L'importazione della risposta con validazione nativa, anteprima comprensibile, eventuale autorizzazione esplicita delle modifiche ai vincoli obbligatori e conferma.
- La possibilità di rigenerare successivamente il calendario interessato, preservando storico e assegnazioni protette.
- Una guida interattiva facoltativa anche per questo percorso.

Riutilizza il medesimo protocollo AI dell'esperto, senza duplicare componenti o introdurre integrazioni dirette con fornitori esterni.

Aggiungi un test di accettazione nel quale un operatore inesperto modifica autonomamente una regola di turnazione mediante un LLM esterno, senza accedere alla gestione esperto.

Il principio fondamentale è che l'AI non deve essere necessaria per l'operatività quotidiana, ma deve rimanere facilmente accessibile quando emergono nuove esigenze organizzative.

### 9.1 Pacchetto standard realmente autosufficiente

Rendi equivalenti «Copia pacchetto per l'AI» e «Scarica pacchetto AI»: entrambi devono esportare la medesima richiesta, nel medesimo formato e con la medesima informazione. L'utente deve poter scrivere la richiesta in RosterCore, esportarla, incollarla o allegarla a una nuova conversazione con un LLM adeguato, senza aggiungere altre istruzioni, e ricevere un risultato utilizzabile.

Il pacchetto standard deve essere comprensibile anche senza una conversazione precedente, senza accesso al repository e senza conoscere RosterCore. Verifica gli effettivi campi prodotti da `AIConfiguration`, dall'endpoint delle risorse e dall'azione nativa `context` anziché assumere che il catalogo o gli hash contengano l'intero scenario.

Includi, in un formato versionato e documentato:

- richiesta originale, lingua, scopo (creazione/modifica scenario, profilo o entrambi), data e ora di esportazione, data di riferimento esplicita nella timezone del workspace, periodo di pianificazione distinto da tale data;
- versione motore, versione schema, identificativo, revisione, hash di configurazione e hash delle entità necessari al change-set;
- contesto operativo sufficiente: turni e varianti, ruoli, attributi rilevanti, schemi lavorativi, profili settimanali, ricorrenze, festività, chiusure, esclusioni, coperture, vincoli e obiettivi attivi/inattivi, parametri ricerca, disponibilità e assenze pertinenti, informazioni sui periodi protetti e sullo storico rilevante; per operazioni di sostituzione includi le definizioni complete delle entità da modificare, non soltanto le etichette;
- corrispondenza univoca tra persone menzionate nella richiesta e ID nativi; non esportare nomi e dati sensibili indiscriminatamente;
- schema dei documenti di risposta, guida semantica concisa, esempi validi, catalogo delle funzionalità supportate e limiti della versione, comprese le nuove rotazioni e le convenzioni sulle date;
- istruzioni per la risposta e per l'importazione, con i nomi effettivi dei comandi nella lingua dell'interfaccia;
- riferimenti ufficiali alla versione/tag/commit installato, URL del repository, guide di authoring, aggiornamento e API; i riferimenti esterni sono opzionali per il LLM, non un requisito per risolvere una richiesta supportata.

La privacy deve essere visibile e comprensibile: anteprima dei dati condivisi, minimizzazione, pseudonimi stabili e risoluzione coerente dei riferimenti nella richiesta, consenso esplicito quando servono nominativi o dati personali integrali. Non inviare automaticamente nulla a servizi esterni; escludi credenziali, token, certificati, percorsi locali sensibili e informazioni non pertinenti. Se la minimizzazione rende ambigua la richiesta, chiedi all'utente di risolverla o autorizzare il contesto necessario prima dell'esportazione; non produrre pacchetti apparentemente completi ma inutilizzabili.

Non far dipendere la modalità standard da una funzione esclusiva di ChatGPT, Claude, Gemini o altro fornitore. Il pacchetto dev'essere ragionevolmente compatto; non riversare tutto il repository né duplicare schemi e guide inutilmente. Offri un'opzione avanzata per esportare ulteriori guide, esempi e scenario integrale, con avviso privacy. In Gestione esperto offri anche un percorso esplicito per copiare i link/versioni del repository e allegare manualmente materiali a un LLM o agente di codice se occorre analizzare aspetti avanzati non descritti dal pacchetto. Il percorso manuale è facoltativo e preliminare/straordinario, non una dipendenza del normale workflow né dell'operatore.

### 9.2 Contratto della risposta AI

Sostituisci l'attuale istruzione «Return only ...» con istruzioni non ambigue per restituire:

1. Un file JSON nativo importabile per ciascun documento necessario, se l'interfaccia del LLM consente allegati; altrimenti il JSON completo in un blocco di codice separato e istruzioni per salvarlo o incollarlo. Non contaminare il JSON con commenti o prosa. Per modifiche dello scenario preferisci `rostercore.scenario-change-set` tipizzato, con revisione/hash reali, ID stabili, autorizzazioni e aggiornamenti atomici; per profili usa il relativo formato. Per richieste con entrambi i documenti definisci ordine di applicazione, compatibilità e, se introdotta, un'anteprima atomica a livello applicativo; non promettere atomicità dove non esiste.
2. Sintesi in linguaggio naturale delle modifiche, ipotesi e vincoli conservati, istruzioni esatte di importazione, revisione, conferma e generazione. Distingui la validità dello schema dalla fattibilità e dall'ottimalità matematica: non dichiarare verifiche mai eseguite.
3. Se la richiesta è ambigua, incompleta o non rappresentabile, indica il punto preciso, fai una domanda indispensabile oppure proponi una parte eseguibile esplicitamente separata. Non inventare operazioni, hash, campi, capacità, assenze o dati storici e non usare artifici che alterano il significato della richiesta.

Il motore nativo e il backend, non il testo del LLM, restano l'autorità per validazione e fattibilità. L'importazione deve mantenere anteprima, controllo revisioni, conferma e protezione dello storico. Non eseguire istruzioni arbitrarie al di fuori dei formati dichiarativi consentiti. Valuta il rischio di istruzioni inserite nelle etichette e nei dati dello scenario: distingui contenuto descrittivo e comandi ammessi.

### 9.3 Correzione e collaudo indipendente dal provider

Estendi la funzione di esportazione dei diagnostici: conserva la richiesta originale, la risposta rifiutata, la versione/schema, i diagnostici effettivi, il contesto aggiornato e le eventuali modifiche concorrenti; usa la medesima minimizzazione e anteprima privacy. Permetti di reinviare il pacchetto a un altro LLM senza spiegazioni aggiuntive, sempre mantenendo la validazione nativa.

Verifica con fixture e un percorso a conversazione vuota che i pacchetti standard consentano almeno modifica di una persona nominata, assenza relativa alla data di riferimento, estensione calendario, modifica di una regola complessa e creazione/aggiornamento profilo, senza consultazione obbligatoria di GitHub. Non promettere risultati validi da qualsiasi modello o con qualunque finestra di contesto. Se non hai accesso a LLM esterni, usa fixture di risposte e dichiara il limite del collaudo.

## 10. Ricerca parallela automatica e prestazioni

RosterCore usa già `search.workers`, `search.deterministic`, `search.maxTimeSeconds` e `search.seed`, e il solver passa il numero di worker a CP-SAT. Verifica l'implementazione e i limiti effettivi della versione di OR-Tools incorporata; non introdurre un secondo motore.

Nell'interfaccia ordinaria inserisci un'unica opzione, selezionata per impostazione predefinita: «Usa tutte le risorse disponibili per velocizzare il calcolo». Nessuna richiesta del numero di core, nessun gergo tecnico. Se deselezionata, usa una modalità prudente e riproducibile con un worker, secondo semantica documentata. Mantieni eventuali configurazioni manuali di worker, seed, determinismo e budget in Gestione esperto, senza appesantire l'operatore.

Rileva automaticamente la disponibilità sul processo/macchina che esegue il solver, non sul client. Considera CPU logiche, affinità, quote/container quando rilevabili e limiti effettivi del backend; usa un'API robusta come `os.availableParallelism()` quando pertinente oppure una rilevazione nativa equivalente. Se la rilevazione fallisce, fallback sicuro e visibile. Non confondere core fisici, CPU logiche e worker; non promettere saturazione costante né accelerazioni lineari. Se il limite dello schema corrente (32 worker) impedisce di sfruttare risorse legittimamente disponibili, valuta un'estensione compatibile e testata o dichiara il limite; non superare limiti del solver o della macchina.

La modalità automatica implica ricerca non deterministica quando usa più worker, coerentemente con l'attuale validatore. Non modificare in modo silenzioso configurazioni precedentemente impostate in modalità deterministica: presenta la nuova opzione preselezionata al primo nuovo calcolo, con spiegazione concisa e conferma effettiva; rispetta le preferenze esplicite già espresse. Nessuna modifica retroattiva di archivi/hash. Distingui preferenza applicativa persistente e parametri effettivi di ogni esecuzione: l'input verificato, l'hash, lo snapshot archiviato, la provenienza e la riproducibilità devono rimanere coerenti. I parametri effettivi devono essere registrati per ogni risultato.

In modalità host/client, autorilevazione sull'host, coordinamento dei job e protezione dalle richieste concorrenti che saturerebbero lo stesso host. Riutilizza i controlli esistenti; non introdurre accodamenti o parallelismi di livello superiore incontrollati. Mantieni il budget globale, la gerarchia lessicografica degli obiettivi, la verifica indipendente e la protezione dai risultati obsoleti. Le fasi prioritarie restano sequenziali per semantica; la ricerca interna di ogni fase può sfruttare più worker. Distingui OPTIMAL da FEASIBLE e da mancato calcolo. Consenti l'impostazione del tempo massimo nell'area esperto; non cambiare arbitrariamente i limiti.

Esegui almeno un benchmark ripetibile con 1, 2, 4 e numero di worker autorilevato (oppure configurazioni consentite dalla macchina di test), stesso scenario, stesso budget, più ripetizioni ove ragionevole. Riporta stati, tempi, fasi completate e qualità obiettivi, non solo il tempo totale. La ricerca concorrente non garantisce identici calendari; tutte le soluzioni devono superare la medesima verifica dei vincoli.

## 11. Esportazione PDF: stampa mensile A4 realmente compatta

Preserva la ricchezza delle esportazioni, filtri, preset e profili di stampa della 0.7.0. Migliora il motore di layout e la configurazione, senza rendere la stampa mensile l'unico formato disponibile. Evita di introdurre un secondo sistema di stampa.

### 11.1 Modalità «Un mese per pagina A4»

Offri una modalità chiara, selezionabile come preset dall'esperto e utilizzabile direttamente dall'operatore. Ogni mese selezionato deve essere contenuto in una singola pagina A4, verticale od orizzontale, quando le informazioni filtrate lo consentono senza perdere leggibilità. Intervallo e filtri determinano il contenuto effettivo, non l'intera anagrafica. Non imporre dimensioni di font illeggibili, tagli, overflow, omissioni silenziose o impaginazione arbitraria: se non entra rispettando soglie leggibili, mostra in anteprima un avviso e alternative (riduci campi, cambia orientamento/layout, oppure accetta più pagine). L'utente deve sapere prima dell'esportazione se l'obiettivo di una pagina è raggiungibile.

Mantieni la matrice persone×giorni, ottimizzandone margini, colonne, densità, legenda e ritorni a capo. Introduci anche un vero layout a griglia di calendario mensile (lunedì–domenica, 5/6 righe quando necessarie), particolarmente adatto a pochi addetti o pochi turni filtrati: ogni cella contiene data, nomi/etichette brevi e sigle dei turni o incarichi inclusi. Legenda compatta a piè di pagina, associazione non ambigua tra sigle, persone e turni, distinguibilità senza affidarsi soltanto al colore. Rispetta festività, giorni di chiusura, esclusioni, giorni fuori intervallo, celle vuote e settimane a cavallo del mese; una settimana esclusa non deve sembrare una settimana lavorativa senza turni. Non aggiungere informazioni non selezionate. Tratta nomi lunghi, caratteri accentati, molti incarichi, stampa monocromatica e assenza di dati. Se offri scelta automatica del layout, rendi la decisione visibile e modificabile in anteprima; non cambiare la rappresentazione a sorpresa.

Nelle stampe mensili compatte prevedi l’opzione «Orari di lavoro in legenda». Mostra le fasce effettive dei turni filtrati e assegna sigle distinte alle loro varianti orarie.

### 11.2 Intestazione essenziale

Offri una modalità di intestazione compatta, preferibile per i preset operativi. Una sola riga, quando possibile, con identificativo/nome breve dell'attività, mese/periodo effettivo e stato essenziale (bozza, pubblicato, ecc.). Le informazioni obbligatorie per evitare ambiguità devono rimanere riconoscibili, soprattutto lo stato di bozza. Sposta altri metadati in un piè di pagina discreto oppure rendili opzionali: timestamp di generazione, fuso orario quando non rilevante, titolo ridondante, etichetta tecnica dello scenario, duplicazioni dell'intervallo, messaggi di ottimizzazione. Mantieni i metadati completi quando richiesti nel preset dettagliato; non alterare il contenuto del calendario né nascondere avvisi che incidono sulla validità. Un risultato FEASIBLE è utilizzabile se verificato, ma non deve essere presentato come ottimo: l'informazione può restare nella UI o in una nota breve opzionale, secondo il significato del documento. Un risultato non valido non deve diventare stampabile come calendario ufficiale.

Esempio indicativo: «Farmacia principale · Gennaio 2027 · BOZZA». Il nome breve di stampa deve essere indipendente dall'ID, dal nome tecnico dello scenario e dagli hash, evitando titoli obsoleti come «novembre-dicembre 2026» su un calendario di gennaio. Rendi configurabili i metadati non essenziali, i titoli brevi e il layout nel preset condiviso, senza cambiare lo scenario matematico.

Riutilizza i componenti e i contratti esistenti per anteprima/esportazione. Verifica PDF effettivamente prodotti e renderizzati, non soltanto CSS o snapshot DOM. Testa almeno un mese con 31 giorni, un mese con sei righe di calendario, un intervallo parziale, più mesi, un filtro minimo e un dataset troppo denso: controlla formato fisico A4, numero di pagine, leggibilità, correttezza di date, sigle e legenda, assenza di clipping e corrispondenza dei filtri. Testa entrambe le rappresentazioni e la persistenza dei preset. Non dichiarare garantita una pagina A4 per dataset arbitrariamente grandi.

## 12. Rotazioni generali e varietà delle combinazioni

Non introdurre una regola specializzata per le coppie di chiusura. Estendi il motore con una capacità generica e dichiarativa, configurabile in linguaggio naturale tramite AI, per favorire rotazione, alternanza, varietà ed equità delle combinazioni di persone, ruoli, turni o incarichi. Il caso di due addetti assegnati alla stessa chiusura è il caso minimo; supporta gruppi di dimensione superiore e combinazioni con ruoli/turni diversi, ove rappresentabili in modo preciso. Non confondere `FORBIDDEN_PAIR` delle regole temporali individuali con le coassegnazioni fra persone.

### 12.1 Semantica e contratto

Progetta un contratto tipizzato generico, versionato, compatibile con le attuali politiche e change-set. Prima di scegliere i nomi dei campi, verifica l'architettura nativa, le unità di scoping, le categorie di equità e i meccanismi di storico. Documenta in modo non ambiguo:

- l'evento su cui si valuta la rotazione (stesso giorno, turno, incarico o insieme di turni/incarichi, con scope per profilo, giorni, periodo, eventuali ruoli);
- le persone o i gruppi eleggibili, attraverso i selettori nativi, e la dimensione delle combinazioni (due, tre, quattro o più entro limiti dichiarati);
- la distinzione tra combinazioni non ordinate, sottogruppi di un gruppo più grande e combinazioni con posizioni/ruoli distinguibili; nessun doppio conteggio di permutazioni equivalenti; definisci se conta un insieme esatto o un sottogruppo di dimensione k e come si contano eventi multipli;
- l'obiettivo di varietà (ad esempio minimizzare ripetizioni, favorire combinazioni distinte e/o bilanciare frequenze tra combinazioni effettivamente possibili), eventuali finestre temporali e distanziamento delle ripetizioni; non equiparare tutte queste metriche perché possono produrre risultati differenti;
- priorità, carattere preferenziale oppure tassativo quando tale vincolo è esplicitamente supportato, interazione con coperture, riposi, vincoli di ruolo, sostituzioni ed equità individuale; per default la varietà è una preferenza subordinata ai vincoli hard, alla minimizzazione delle sostituzioni e all'equità individuale salvo scelta esplicita dell'esperto;
- il significato di eleggibilità e disponibilità in presenza di ferie, part-time, cambi ruolo, profili settimanali, settimane escluse, turni sospesi e composizione variabile del personale. Non penalizzare combinazioni impossibili né generare debiti artificiosi su persone non eleggibili.

Esempi da supportare con un'unica famiglia coerente di regole, non con eccezioni hardcoded: «due persone in chiusura, cambia gli abbinamenti il più possibile»; «tre persone in squadra, evita di ritrovare sempre gli stessi terzetti»; «quando quattro persone compongono una squadra, favorisci la varietà dei sottogruppi di due»; «ruota gli abbinamenti tra addetti che coprono incarichi diversi nello stesso giorno». Rendi esplicite nel catalogo le varianti effettivamente implementate; non far apparire disponibile un'espressione non supportata e non inventare un linguaggio di programmazione generico. Le alternanze individuali già esprimibili con le regole esistenti devono continuare a usarle.

### 12.2 Motore, storico e prestazioni

Implementa la semantica sia nel compilatore CP-SAT sia nel verificatore indipendente, con diagnostici e risultati interpretabili. Mantieni l'ottimizzazione lessicografica e il budget globale. Non introdurre pesi arbitrari che possano scavalcare priorità superiori. La configurazione nuova deve essere disattivata/assente per scenari precedenti e non alterare risultati, hash o saldi storici senza una modifica esplicita.

Gestisci la crescita combinatoria (n scelti k, prodotti di domini per ruoli distinti): genera solo candidati pertinenti ed eleggibili, usa variabili ausiliarie o formulazioni efficienti, stima dimensione e costo prima del solve, imposta limiti motivati e diagnostici chiari. Non degradare silenziosamente un obiettivo di terzetti a coppie né troncare le combinazioni senza avviso. Definisci cosa succede quando la varietà richiesta non è raggiungibile; una preferenza non deve rendere il problema infeasible. Un vincolo hard incompatibile deve essere diagnosticato, non rilassato automaticamente.

Assicura continuità fra mesi e ricalcoli usando le effettive coassegnazioni consolidate, con identificativi stabili e contesto datato originale; nessun conteggio di bozze come lavoro effettivamente svolto. Se il nuovo obiettivo è introdotto dopo che esiste già storico, ricostruisci solo da informazioni documentate e verificabili oppure esplicita la decorrenza e il limite storico; non inventare dati e non azzerare le politiche di equità esistenti. Mantieni le assegnazioni pubblicate protette, le revisioni e l'immutabilità degli archivi. Aggiorna schemi, capacità AI, esempi, guida semantica, anteprima dei change-set, riepiloghi e diagnostici.

### 12.3 Semplicità di configurazione e test

L'esperto deve poter descrivere le rotazioni in italiano/inglese senza scrivere JSON e ricevere il change-set nativo tramite il normale pacchetto AI. L'operatore non deve configurare formule, cardinalità o metriche per ogni calcolo. In anteprima mostra in linguaggio comune quali combinazioni si intendono variare, in quale ambito, con quale priorità e se la regola è obbligatoria o preferenziale. Nel risultato rendi consultabili indicatori utili (numero di combinazioni distinte, frequenza, ripetizioni o metrica scelta, eventuali limiti di fattibilità/ottimalità); non trasformare la vista operativa in una dashboard tecnica.

Aggiungi test mirati: parità dell'equità individuale con diversa varietà di coppie; terzetti e sottogruppi; incarichi distinti e ordine significativo/non significativo; indisponibilità e insieme eleggibile variabile; ripetizioni inevitabili; preferenza non in conflitto con vincoli hard; priorità rispetto all'equità; continuità e ricalcolo fra mesi con storico consolidato e pubblicazioni; verifica indipendente di conteggi e obiettivi; budget e limite combinatorio; importazione AI e retrocompatibilità degli scenari precedenti. Esegui i test matematici esistenti poiché il motore viene modificato.

## 13. Standard UX/UI

Preserva e valorizza il redesign della versione 0.7.0.

Progetta per persone anziane, inesperte o con limitata familiarità informatica.

Usa testi brevi, caratteri leggibili, pulsanti ben dimensionati, contrasti adeguati, raggruppamenti intuitivi e gerarchie evidenti.

Non aggiungere dashboard ornamentali, testi permanenti ridondanti, menu annidati o schermate di configurazione per l'operatore.

Ogni attività deve essere raggiungibile direttamente, preferibilmente con un clic.

Riduci le decisioni richieste all'utente tramite parametri predefiniti appropriati, senza nascondere informazioni necessarie per una scelta consapevole.

La guida deve essere un aiuto contestuale, non un manuale visualizzato continuamente sullo schermo.

Mantieni italiano e inglese. I testi personalizzati del profilo devono poter essere forniti nella lingua degli operatori.

## 14. Verifica concreta

Usa un esempio realistico, privo di dati personali effettivi, che includa dipendenti, turni, regole di copertura, assenze e un profilo operativo personalizzato.

Dimostra almeno questi percorsi:

1. L'esperto crea ed esporta scenario e profilo.
2. Una nuova installazione importa il setup e inizializza il database.
3. Il riavvio conserva tutti i dati e apre direttamente la vista operativa.
4. L'operatore consulta e stampa un calendario.
5. Registra un'assenza attraverso una guida funzionante.
6. Genera o rigenera un periodo consentito senza perdere lo storico.
7. Due client utilizzano lo stesso workspace attraverso l'host.
8. L'esperto aggiorna il profilo senza alterare la pianificazione.
9. Il backup e il ripristino conservano il profilo operativo.
10. L'operatore estende il calendario al mese successivo senza AI, preserva storico e pubblicazioni, e le settimane ricorrenti escluse rimangono escluse (incluse eccezioni e override).
11. Il calcolo usa automaticamente le risorse del vero host, con opzione preattivata, modalità a singolo worker e parametri effettivi verificabili; verifica anche le richieste concorrenti.
12. La stampa mensile filtrata entra effettivamente in una pagina A4 leggibile, con intestazione essenziale; un caso troppo denso presenta alternative prima della stampa.
13. Una nuova conversazione AI può usare il solo pacchetto standard per ottenere una modifica importabile e istruzioni; verifica anche il percorso di correzione, la privacy e il riferimento alla versione.
14. Le rotazioni generiche di coppie, terzetti, sottogruppi e abbinamenti fra incarichi diversi producono metriche verificabili e continuità storica, preservando vincoli hard ed equità prioritaria.
15. Un operatore modifica una regola con un LLM esterno dalla vista operativa, rivede il change-set nativo e può rigenerare dopo la conferma.

Verifica il comportamento portabile, l'avvio da percorsi differenti e la gestione delle unità di rete non supportate.

Avvia realmente la UI, osserva screenshot delle schermate più significative e correggi i problemi riscontrati.

Riutilizza i test esistenti. Aggiungi soltanto pochi test di integrazione mirati alle nuove funzionalità, alla migrazione e ai rischi di perdita di dati.

Per le parti esclusivamente UI riutilizza i test esistenti senza duplicazioni; per le nuove semantiche matematiche di rotazione e calendario esegui le regressioni native, i test di verifica indipendente e i benchmark pertinenti. Esegui anche i test di compatibilità con archivi e database precedenti. Non dichiarare un test superato senza averlo effettivamente eseguito.

Dichiara esplicitamente se non è disponibile una NAS fisica per le verifiche.

## 15. Consegna

Realizza un incremento completo, funzionante e compatibile con i database della 0.7.0.

Correggi anche le descrizioni ormai obsolete della persistenza e dell'interfaccia presenti nella documentazione, senza riscrivere tutti i documenti.

Fornisci:

- Schema del profilo operativo.
- Catalogo delle capacità AI.
- Un esempio di setup completo per una farmacia.
- Un esempio funzionante di guida interattiva.
- Istruzioni sintetiche di predisposizione locale e NAS/host.
- Istruzioni minime per l'esperto, incluse esportazione AI standard/avanzata, privacy e scelta indipendente del LLM.
- Contratti, esempi e test delle rotazioni generali e delle esclusioni ricorrenti.
- Esempi di PDF A4 effettivi, con entrambi i layout e preset essenziale.
- Resoconto sintetico dei benchmark e dei parametri effettivi di ricerca parallela.
- Evidenze dei percorsi di accettazione e limitazioni residue, con indicazione puntuale di ciò che non è stato verificato su hardware reale o su provider AI esterni.

Mantieni la retention degli artefatti temporanei a un giorno.

Predisponi la versione 0.8.0 e produci pacchetti di prova quando necessario, senza pubblicare automaticamente una nuova release stabile prima dell'accettazione dell'utente.

Esegui commit logici e push sul branch dedicato. Non effettuare merge automatico su main.

Concludi con un resoconto sintetico delle funzionalità effettivamente implementate, dei controlli eseguiti e delle limitazioni residue.

## Principio guida

La complessità deve essere affrontata una sola volta dall'esperto, con l'aiuto dell'AI.

L'operatore deve trovare soltanto ciò che gli serve, nel momento in cui gli serve, accompagnato da istruzioni semplici e contestuali.

Non progettare un secondo gestionale, né una piattaforma per generare software.

Realizza un unico RosterCore, configurabile sia nel comportamento matematico sia nell'esperienza operativa. Preferisci l'autonomia dell'operatore all'uso superfluo di AI e la portabilità del protocollo alla dipendenza da un modello specifico. Una scelta di impostazioni appropriata deve risparmiare spazio, tempo e decisioni, senza ridurre correttezza, tracciabilità e controllo.

Inizia direttamente a implementare.
