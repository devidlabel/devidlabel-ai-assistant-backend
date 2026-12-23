# Spartoo: cosa risulta dalle email (casella devidlabelshop@gmail.com, etichetta SPARTOO)

Letto il 2026-12-23 in sola lettura, dal browser integrato di Davide gia' collegato alla casella. Nessun messaggio inviato, spostato o cancellato. Link del feed Channable, partner id e dati dei clienti NON sono riportati qui.

## Contatti Spartoo (lato Devid Label scrive Davide; Domenico Marmiroli e' il consulente che ha costruito il feed su Channable)
- Alice Boste, Account Manager Marketplace: contatto operativo quotidiano (feed, ordini, resi).
- Iman Essalhi, International Business Developer: referente commerciale (apertura altri paesi, Premium, contratto).
- Edona Kastrati (International Business Developer) e Sacha Margagliotta (integrazione/migrazione feed): hanno gestito il cambio feed di dicembre 2025.
- Casella condivisa: marketplaceitalia@spartoo.com.

## Regole di contratto e costi (la cosa che pesa di piu' per staccarsi da Channable)
- Il passaggio da un integratore a un altro costa 500 EUR + IVA "come da contratto", perche' i codici prodotto cambiano e Spartoo rifa' la validazione manuale di tutte le schede (Sacha, 11-12/12/2025; Alice, mar-mag 2026).
- Edona (12/12/2025): niente fatturazione se le referenze NON cambiano; i costi scattano solo se le referenze cambiano e i prodotti ripassano in validazione. Alice (mar 2026): "nessun costo aggiuntivo se gli SKU/le referenze partner non cambiano", ma cambiando integratore di solito cambiano.
- Nel passaggio PrestaShop -> Shopify/Channable le referenze sono cambiate: Alice ha annunciato 500 EUR + IVA da addebitare sulla fattura alla riapertura (apr-mag 2026). Alice (mag-giu 2026) ha ribadito: attenzione a non cambiare piu' le referenze, altrimenti altri 500 EUR + IVA.
- Account riattivato il 21/05/2026 dopo essere rimasto offline da meta' marzo (Davide aveva usato il tasto di disattivazione d'emergenza il 16/03). Alla riattivazione erano online circa 600 prodotti; la validazione si ferma quando trova 20-30 schede non conformi.
=> Regola per il feed diretto: stesso `reference_partenaire` (per colore) e stesso `size_reference` (per taglia) del feed Channable attuale, byte per byte. Va ottenuta conferma scritta di Spartoo che il solo cambio dell'URL del feed, a referenze identiche, non e' "cambio integratore" e non richiede nuova validazione ne' disattivazione dell'account.

## Come Spartoo riceve il feed
- Spartoo legge un file XML da un URL che gli comunichiamo; per cambiare fonte basta (da loro) sostituire l'URL (11/12/2025 Davide scrive ad Alice/team: "cambiatelo subito").
- Il back office ha "Log integrazioni": Spartoo rilegge il feed piu' volte al giorno e mostra prodotti inviati, OK, nuovi, errori. Ha anche catalogo -> errori prodotti e un export errori.
- Documentazione tracciato: https://www.spartoo.it/mp/documentation.php?page=flux (e Webservice nella sezione Documentazione del back office).
- Struttura: un `<product>` per colore con piu' `<product_quantity>`/taglie; campi: reference_partenaire, manufacturers_name, product_sex, color_id, product_color, product_style (categoria), languages/language (product_name, description...), size_list/size (size_name, size_quantity, size_reference...), prezzo e blocco `<sconto>` (startdate, stopdate, price_discount, rate, vendite).
- `size_reference` (id variante Shopify) DEVE esserci per ogni taglia: senza, gli ordini arrivano con il codice del padre e non si riesce a creare l'ordine (problema risolto con Channable il 15-20/07/2026; per un periodo c'era solo sulla prima taglia). Prodotti taglia unica con varianti colore: Spartoo manda il codice padre (Alice, giu 2026) -> da gestire nel parser ordini.
- Regole di validazione imparate: nome prodotto = solo nome modello (niente brand, tipo, colore, composizione; ora il feed attuale lo invia solo modello); taglie: scarpe senza "EU", jeans in taglia US specificando US, taglie adulte non ambigue con taglie bambino; per categoria solo taglie ammesse; colore id e nome obbligatori; la prima foto non deve ripetersi tra le aggiuntive e per l'abbigliamento deve essere frontale e (preferibilmente) senza manichino.
- Dicembre 2025: problemi URL immagini su K-Way; settembre 2026: calo da ~1300 a ~800-900 prodotti e bug `<size_name>title</size_name>` durante le correzioni.

## Prezzi, saldi, visibilita' (27/11/2026)
- Il feed attuale NON invia `<sconto>`/`price_discount`: Spartoo non vede nessuno sconto (nemmeno a Black Friday). Il feed diretto deve inviarlo (compare-at price) prima dei saldi di gennaio.
- Ordine di visualizzazione: prima venduto da Spartoo, poi dai brand, poi rivenditori marketplace. Spartoo propone un servizio Premium (video AI, foto indossate, priorita' nelle pagine brand, traduzione).
- Spartoo aperto solo in 4 paesi su ~20; Iman ha inviato un'offerta per l'apertura internazionale (valutazione a fine Q3/Q4 2026 secondo Davide).

## Ordini, tracking, corrieri
- Il tracking con elenco corrieri standard (la prima vendita FR: BRT inserito a mano ma il corriere restava FedEx). Soluzione indicata da Alice: modalita' "consegna a domicilio" = qualsiasi corriere ma serve l'URL di tracciamento completo, non solo il codice. Da verificare se e' stata attivata (nel thread non c'e' conferma di Davide).
- Spartoo manda avvisi automatici e solleciti per ordini non aggiornati entro 48 ore (ottobre-dicembre 2026), con rischio di sospensione.

## App Shopify di Spartoo (alternativa al feed/API diretti)
- Alice (23/10/2026) ha proposto l'app https://apps.shopify.com/spartoo?locale=it: serve la chiave API data da lei, creare il catalogo (mapping taglie/colori) e configurare l'automazione ordini; "non molto costosa"; nessun costo di transizione se le referenze partner restano invariate. Davide preferiva le API dirette.
- Alice (stessa data): la documentazione per le integrazioni via API/web service e' nella sezione Documentazione del back office.

## Cosa cambia nel piano
1. Il feed diretto deve riprodurre identici reference_partenaire e size_reference (test di parita' sul feed Channable attuale prima di qualsiasi cambio URL).
2. Prima di chiedere il cambio URL: conferma scritta di Spartoo su costi (500 EUR + IVA) e su nessuna nuova validazione/disattivazione.
3. Inviare `<sconto>` (price_discount) nel feed diretto: vantaggio immediato per i saldi.
4. Parser ordini: gestire taglia unica con varianti colore (codice padre) e ordini con size_reference.
5. Tracking: verificare modalita' corrieri/URL completo.

## Risposta scritta di Alice Boste (Spartoo), 23/12/2026 ore 13:58 (thread "Ordine in ritardo - Devid Label")
Risposta alla mail informativa di Davide (nessun dato cliente, nessun link/partner id):
1. **Costi e validazione**: confermato 0 EUR e nessuna nuova validazione manuale dei prodotti, perche' le referenze restano esattamente le stesse; non lo considerano un cambio di integratore.
2. **Disattivazione**: non necessaria; la sostituzione del feed avviene senza interrompere le vendite.
3. **Procedura**: inviare in anticipo il NUOVO URL del feed (lo verificano loro); poi importazione diretta con un primo caricamento in modalita' sovrascrittura; circa 5 minuti; senza nuova validazione.
4. **Web service (ordini, tracking, stock)**: documentazione nel back office e assistente virtuale; per i test propongono di partire con i primi ordini reali, con aggiornamenti manuali come ripiego temporaneo (chiedono se Davide e' d'accordo).
5. **Saldi**: indicazioni nel back office; per la FRANCIA serve un campo aggiuntivo `sales` con valore 1 sui prodotti in saldo.
6. **Corrieri**: la modalita' con URL di tracking completo NON e' attiva sul conto; chiede se c'e' un problema concreto, perche' dai loro controlli i link trasmessi oggi funzionano.
Conseguenze per il piano: (a) prerequisito "conferma scritta" soddisfatto; (b) serve un URL pubblico per il nostro feed, con token nel percorso (secret nel Worker), da inviare ad Alice prima dello switch; (c) per la Francia aggiungere `sales=1` quando il prodotto e' scontato (da leggere nella documentazione del flusso prima di implementarlo: posizione del campo nel XML); (d) risposta di Davide su punti 4 e 6 ancora da dare.
