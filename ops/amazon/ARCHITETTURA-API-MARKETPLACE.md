# Architettura API Shopify ↔ Marketplace (uscita da Channable) — bozza 22/12/2026

Stato: progetto, nessuna modifica a Channable, Shopify o Amazon. Si appoggia su `ops/amazon/CHANNABLE-USCITA.md` (cosa fa oggi Channable e cosa manca) e sui moduli già presenti nel Worker. Obiettivo di Davide: sviluppo entro circa 10 giorni (~1/1) per provare il passaggio, gennaio 2027 ultimo mese di Channable per Amazon e Spartoo. TikTok Shop è già diretto con l'app Shopify.

## 1. Principi

1. **Shopify è l'unica fonte di verità** per catalogo, quantità, prezzi di partenza e ordini. I marketplace sono canali di uscita; non si scrive mai a mano su due posti.
2. **Ogni scrittura passa dal ledger** (Durable Object SQLite, già in `marketplace-core-ledger.ts`): comando con `command_id` e `payload_hash`, stato, evidenza. Stessa richiesta due volte = stesso effetto (idempotenza).
3. **Shadow prima, poi cutover per mercato**: ogni flusso gira prima in sola lettura confrontando con Channable, poi si accende la scrittura su un mercato alla volta. Channable resta proprietario finché il cutover non è documentato.
4. **Un interruttore (kill-switch) per flusso e per mercato** (stock, prezzi, ordini, tracking × IT/DE/FR/ES/Spartoo). Spento di default.
5. **Mai dati personali nei log, nel ledger o nelle risposte MCP**; indirizzi cliente solo in transito verso Shopify.
6. **Dati mancanti non si inventano** (origine, composizione, GPSR): solo fonti pubbliche, fatture, Shopify.
7. **Regole commerciali in un unico motore dichiarativo** (prezzi, esclusioni, brand speciali), versionato, con test di parità contro Channable.

## 2. Cosa c'è già e si riusa

| Pezzo | Dove | Stato |
|---|---|---|
| Creazione schede/offerte, PTD, GPSR, job PREVIEW→LIVE | `amazon-create-listing-handler.ts`, `scripts/amazon-listing-jobs.mjs`, coda `ops/amazon/jobs/queue.json` | in produzione |
| Copertura per mercato (report listing) | `amazon-listing-reports.ts`, workflow `amazon-eu-coverage.yml` | in produzione |
| Elenco SKU eleggibili da Shopify + prezzo regola Channable | `amazon-shopify-eligible-page.ts`, `amazonPrice` nel runner | in produzione |
| Ledger locale (eventi, riserve, comandi, riconciliazioni) | `marketplace-core-ledger.ts` | R1, solo locale |
| Osservazione ordini Amazon (Orders API 2026-01-01) | `marketplace-amazon-orders-readonly.ts`, `marketplace-order-shadow-intake.ts` | sola lettura, shadow 5 min |
| Adozione ordini creati da Channable in Shopify | `marketplace-shopify-channable-amazon-adoption.ts`, `…-reconcile.ts` | sola lettura |
| Anteprima conferma spedizione | `marketplace-amazon-shipment-confirmation-preview.ts`, `marketplace-shopify-channable-fulfillments.ts` | nessuna scrittura |
| Stock sync per offerte esistenti | `marketplace-amazon-eu-inventory-shadow.ts` + modulo prepare/execute/reconcile | non pianificato |

Quindi il lavoro nuovo è soprattutto **scrittura controllata** (stock, prezzi, orderCreate, conferma spedizione) e **adapter Spartoo**, non ripartire da zero.

## 3. Componenti

```
Shopify (Admin GraphQL + webhook)           Amazon SP-API (IT/DE/FR/ES)        Spartoo (WS XML o app)
        |                                            |                                  |
        v                                            v                                  v
 [Adapter Shopify]  <---->  [Cloudflare Worker: flow engines]  <---->  [Adapter Amazon] [Adapter Spartoo]
                                   |
                       [Durable Object: ledger SQLite]
                                   |
              [Policy engine: prezzi, esclusioni, stock guard, carrier map]
                                   |
              [Report giornaliero, copertura, alert, kill-switch]
```

- **Worker (già esistente)**: espone endpoint interni autenticati `/internal/marketplace/*`; cron trigger per polling e riconciliazioni.
- **Durable Object ledger**: un'istanza per tenant/pool, transazioni serializzate. Tabelle: `events`, `orders`, `order_lines`, `reservations`, `commands`, `cursors`, `policy_versions`, `reconciliations`.
- **Adapter**: confinano le chiamate al provider (rate limit, retry con backoff, RDT per i dati personali). Nessuna logica di business negli adapter.
- **Policy engine**: funzioni pure testabili (prezzo, quantità, esclusioni); le regole stanno in un file versionato, non nel codice dei flussi.
- **Job queue GitHub (esistente)**: resta per le operazioni di catalogo massive (creazione schede, GPSR, patch), non per i flussi continui.

## 4. Flussi

### 4.1 Stock Shopify → Amazon (IT/DE/FR/ES)
- **Trigger**: webhook Shopify `inventory_levels/update` (coalescing 60 s) + riconciliazione completa ogni 15–30 min e una al giorno su tutto il catalogo.
- **Quantità** = quantità Shopify disponibile, con le regole lette da Channable: escluso se < 1 o non pubblicato; SKU interamente numerici = 0; blocchi per SKU specifici (ASIN errato); vendor esclusi; **stock guard condiviso EU** (`mare-business-amazon-eu-shared-stock-guard.ts`): lo stesso pezzo non va offerto per intero su 4 mercati senza tetto, per evitare vendite doppie.
- **Scrittura**: PATCH Listings Items `fulfillment_availability` per variazioni piccole; `JSON_LISTINGS_FEED` per batch grandi. Esito registrato nel ledger; mancato riscontro = `RECONCILIATION_REQUIRED`.
- **Riconciliazione**: confronto con il report listing per mercato; differenze > soglia = alert, mai correzione silenziosa.

### 4.2 Prezzi
- Funzione pura `amazonPrice(variant, policy)` già implementata nel runner (compare-at, sconti stagione 0,90/0,99, listino pieno per Sprayground/MC2/Ralph Lauren/Goorin, +8% sotto 50 €); aggiungere **minimo 0,80× e massimo 1,30×** (`minimum/maximum_seller_allowed_price`) e le regole per vendor dal file di policy.
- **Scrittura**: PATCH `purchasable_offer` (`our_price` + limiti). Cambi < 0,5% ignorati per ridurre rumore.
- **Parità**: 14 giorni in shadow (prezzo calcolato vs prezzo Channable per ogni SKU); si accende la scrittura solo con scarto zero sulle regole replicate.
- **Esportare da Channable i parametri esatti** delle regole (oggi letti solo per nome/parametri a video).

### 4.3 Ordini Amazon → Shopify (il pezzo più delicato)
1. **Discovery**: `searchOrders` (Orders API 2026-01-01) con `LastUpdatedAfter` ogni 2–5 min, finestra con sovrapposizione; in seguito, notifica `ORDER_CHANGE` via Notifications API (SQS) per ridurre latenza. Cursor nel ledger.
2. **Dedupe**: chiave = Amazon Order ID (attributo `Amazon Order ID` sull'ordine Shopify). Un ordine non adottato (`marketplace-shopify-channable-amazon-adoption`) e non trovato *non è* prova che si possa creare: si crea solo quando Channable è spento per quel mercato.
3. **Dati cliente**: Restricted Data Token (Tokens API) per indirizzo/buyer; ruolo SP-API con PII; i dati passano a Shopify e non restano nel ledger.
4. **Creazione**: `orderCreate` con la forma attuale degli ordini Channable: `sourceName` amazon, tag "Amazon IT/DE/FR/ES", attributo `Amazon Order ID`, nota "Amazon order id: …", tasse incluse, riga spedizione "Shipment Amazon" 0 €, transazione CAPTURE gateway `amazon`, location "Shop location", scalare stock rispettando la policy (`decrement_obeying_policy`).
5. **Stati ledger**: `DISCOVERED → RESERVED → SHOPIFY_CREATED → FULFILLED → TRACKING_SENT → CLOSED`, con `REVIEW_REQUIRED` per anomalie (SKU non mappato, stock negativo, indirizzo incompleto). Anomalie = coda manuale, mai ordine parziale.
6. **Requisiti**: scope `write_orders` (e `read_customers` se serve) all'app M.A.R.E.; ruolo PII SP-API.

### 4.4 Tracking Shopify → Amazon
- Trigger: webhook `fulfillments/create|update` sugli ordini con `Amazon Order ID`; attesa **180 min** come oggi (replica l'impostazione Channable) per dare tempo a Packlink/BRT.
- Mappa corrieri: tracking che inizia con `179` → BRT Bartolini; altri via Packlink; multi-collo supportato.
- Scrittura: conferma spedizione Amazon (modulo di anteprima già pronto); dopo l'invio, lettura di verifica. Nessun invio senza tracking valido.

### 4.5 Annullamenti, resi, rimborsi
- Amazon annulla (stato `Canceled`) → annulla l'ordine Shopify se non spedito e rimette a stock; se già spedito, coda manuale.
- Resi: import come oggi (Channable ha l'import resi attivo, accettazione automatica disabilitata): registrare il reso in Shopify **senza rimborso** finché non c'è esito certo di A-to-z / SAFE-T (regola di Davide). Nessun rimborso automatico.

### 4.6 Spartoo — verificato nel back office il 22/12/2026 (sola lettura)
**Stato reale dell'account** (https://www.spartoo.it/mp/, venditore Devid Label, conto "In linea"): 1.073 prodotti online (1.177 integrati, 2.252 taglie, circa 1.106 prodotti validi), paesi attivi FR/ES/DE/IT, 6 ordini spediti negli ultimi 30 giorni, cancellazioni 0%, ordini in tempo 100%, fatturato circa 15.000 € in 8 settimane. Ci sono altri 16 paesi attivabili: non toccati.

**Come funziona oggi.** Integratore = Channable, modalità overwrite attiva. Il catalogo arriva con un **file XML ospitato da Channable** che il robot Spartoo scarica circa ogni ora (cronologia integrazioni: una al giorno ogni ~1 h). `reference_partenaire` = ID prodotto Shopify (un prodotto = modello+colore, "Parent"), le taglie sono i "Child" con `size_reference`. Corrieri: BRT (spedisce il venditore) e UPS (etichetta Spartoo). I prodotti hanno commenti di errore sulle foto (sfondo non bianco, foto non coerenti): vanno lette in `errors.php`.

**Web service** (host `sws.spartoo.it/mp/`, HTTP POST, risposta XML con codice 1 = ok, negativi = errore, -429 = troppe chiamate, -428 = conto non attivo; l'identificativo partner sta nel back office → Informazioni e NON va nel repo, solo nei secret del Worker):
| Servizio | Uso |
|---|---|
| `xml_export_orders.php` (partenaire, date o oID, statut) | ordini con cliente, consegna (anche punto di ritiro), prodotti (`products_reference`, taglia, quantità, prezzi) |
| `xml_maj_orders.php` (oID, statut, tracking_number o xml multicollo) | 2 = accettato (solo da 11, poi indirizzo/corriere bloccati), 3 = spedito con tracking (solo da 2; invia mail al cliente), 41 = annullato, 45/47 = perso/non consegnato |
| `xml_export_bl.php` | bolla di consegna PDF da mettere nel pacco |
| `xml_export_returns.php` / `xml_maj_returns.php` | resi (1 prodotto per reso); stato 3 rifiuta, 4 accetta; etichetta di reso via link o file |
| `xml_maj_stock_batch.php` | stock per taglia + prezzo per lingua + sconti, in blocco, senza limite di prodotti per chiamata; stock 0 = prodotto offline |
| `xml_import_products.php` / `_async.php` | creazione/modifica catalogo (mono o multi paese, ZIP ammesso), richiede codici di categoria, colore, composizione, stile |
| `xml_check_status_products.php`, `xml_export_products.php` | stato online e motivo se non online; esportazione catalogo |
| `xml_provisionning.php` / `csv_provisionning.php` | tabelle codici (generi, colori, composizioni, categorie, taglie, stati ordini/resi, lingue, valute, paesi) |

**Limiti di chiamata (ora mobile)**: import+stock batch = prodotti/100 (min 10) → con 1.177 prodotti circa 10/ora; export+stato prodotti = prodotti×2; stock unitario = taglie/10 (1.000–20.000); ordini+resi = ordini ultimo mese ×10 (min 100). Le chiamate di gestione prodotto vanno solo all'host del paese d'origine (IT), altrimenti errore -32. Regola Spartoo: raggruppare stock/prezzi in `xml_maj_stock_batch`.

**Scelta (Davide, 22/12): API nostra, app Common-Services solo se impeccabile (e oggi non lo sembra).** Disegno consigliato, in due pezzi che sostituiscono Channable uno a uno:
1. **Catalogo + stock + prezzi = nostro feed XML** generato dal Worker da Shopify (il formato non è imposto da Spartoo, deve avere i campi obbligatori e i codici di provisioning), servito su un URL nostro e letto dal robot ogni ora, più `xml_maj_stock_batch` per le variazioni di stock tra un polling e l'altro (anti-sovravendita). Si mantengono gli stessi `reference_partenaire` per non creare duplicati. **Un solo scrittore alla volta**: con modalità overwrite, il giorno del cutover si cambia l'URL del flusso in Informazioni (da Channable al nostro) e si spegne il lato catalogo di Channable.
2. **Ordini e tracking = web service**: `xml_export_orders` ogni 5–10 min (stato 11), creazione ordine Shopify (tag "Spartoo", attributo `Spartoo Order ID`, riga "Shipment Spartoo"), `xml_maj_orders` 2 appena importato e 3 con tracking dopo la spedizione (multicollo con parametro xml), 41 per annullamenti; resi in sola registrazione; bolla di consegna scaricabile.

**Dati personali**: l'export ordini contiene nome, indirizzo, email, telefono: stesse regole del ledger (transito verso Shopify, mai nei log).
**Da non toccare nel back office**: i pulsanti "Disattivare il conto" e la modalità vacanze.
**Non ancora verificato**: formato esatto del file XML che oggi genera Channable (l'indirizzo è nel back office ma il browser non ha potuto aprirlo: serve che lo alleghi tu, oppure lo ricostruiamo dalla documentazione), tabella `errors.php`, tabelle di provisioning per mappare categorie/colori/composizioni dei 1.177 prodotti.

### 4.7 Nuove schede per mercato (lezione del 22/12)
Un ASIN creato su IT **non esiste automaticamente** nei cataloghi DE/FR/ES (campione 60 EAN: DE 0, FR 32, ES 14 presenti). Offrire sull'ASIN italiano restituisce 13013/8058. Quindi il catalogo è **per mercato**: match per EAN nel catalogo locale; se assente, creazione scheda completa con testi localizzati (fonte: traduzioni Shopify, non da Channable/OptiFeed). Il generatore di schede deve essere parametrico per mercato/lingua.

## 5. Endpoint interni proposti (Worker, tutti autenticati, PREVIEW di default)

| Endpoint | Funzione |
|---|---|
| `POST /internal/marketplace/stock/plan` · `/execute` · `/reconcile` | calcola, invia, verifica quantità per mercato |
| `POST /internal/marketplace/price/plan` · `/execute` | calcola e invia prezzi con min/max |
| `GET  /internal/marketplace/orders/discover` | discovery ordini (shadow) |
| `POST /internal/marketplace/orders/import` | `orderCreate` per un ordine (idempotente, per mercato abilitato) |
| `POST /internal/marketplace/shipments/confirm` | conferma spedizione con tracking |
| `POST /internal/marketplace/orders/cancel` | annullamento coerente |
| `GET  /internal/marketplace/status` | stato flussi, kill-switch, ultimi errori (esiste già `/internal/marketplace/status`) |
| `POST /internal/marketplace/killswitch` | accende/spegne flusso×mercato |

Ogni `execute` richiede `command_id`, `dry_run=true` di default, e scrive l'esito nel ledger.

## 6. Sicurezza e permessi
- Shopify (verificato il 22/12 con `/internal/shopify/scopes`): l'app M.A.R.E. ha già `write_orders`, `write_inventory`, `read_orders`, `read_all_orders`, `read_customers`, `read_returns`, `write_products`. Mancano `write_returns` (serve solo per registrare resi in Shopify) e gli scope dei fulfillment order (non servono finché il tracking lo crea Packlink/BRT in Shopify e noi lo leggiamo). Token nel Worker.
- SP-API: ruoli per ordini, PII (RDT), listing/feeds, notifications; credenziali LWA nei secret del Worker; nessun token nei log.
- Account Amazon "A rischio": nessuna azione che aumenti reclami; ogni cutover ha rollback (riaccendere l'importazione Channable per quel mercato).
- Nessun accesso a Channable in scrittura; tutto ciò che si legge da lì è per replicare regole.

## 7. Piano fino al 1° gennaio e cutover

| Quando | Cosa | Uscita |
|---|---|---|
| 22–26/12 | Export parametri regole Channable; verifica ruoli SP-API (PII); lettura web service Spartoo dal back office | credenziali + specifiche |
| 23–28/12 | Stock e prezzi in shadow su Devid Label IT (poi DE/FR/ES e terzi): piano giornaliero confrontato con Channable | report scarti |
| 26–31/12 | Ordini e tracking in shadow (osservazione + creazione simulata in ledger, nessun orderCreate) | tasso di match 100% su ordini reali |
| 1–10/1 | Cutover **ES** (ordini+tracking+stock+prezzi), 7 giorni senza errori | go/no-go |
| 10–20/1 | Cutover **FR/DE**, poi **IT** per ultimo; Spartoo con adapter nostro | per mercato |
| fine gennaio | Spegnimento Channable solo con 14 giorni senza errori su ordini+tracking, Spartoo e feed Custom/OptiFeed chiariti, rollback documentato | chiusura contratto (decide Davide) |

Criterio di fermata: qualunque ordine non riconciliato, stock negativo o tracking rifiutato sospende il flusso su quel mercato.

## 8. Rischi e decisioni
1. **Ordini = rischio massimo** (soldi, PII, reclami). Solo dopo shadow pulito, un mercato alla volta.
2. Parametri regole Channable non ancora esportati → possibile scarto prezzi.
3. Stock condiviso su 4 mercati → serve il guard prima di accendere la scrittura.
4. Feed "Custom (CSV)" e "OptiFeed_FULL": chi li legge? Spegnere Channable li ferma.
5. Testi DE/FR/ES per nuove schede: fonte traduzioni Shopify da definire.
6. Decisioni per Davide: Spartoo = API nostra (deciso); `write_orders` già concesso (verificato); accesso al back office Spartoo da autenticare; a cosa servono Custom/OptiFeed.
