# Uscita da Channable (Amazon + Spartoo): cosa manca — 21/12/2026

Stato: analisi in sola lettura. Nessuna modifica a Channable, Shopify o Amazon. Channable resta proprietario di ordini, tracking, prezzi e quantità fino a cutover documentato.

## 1. Cosa fa oggi Channable (osservato)

Progetto **DL-Shopify** (ID 328207), 17 canali:
- Amazon IT, DE, FR, ES, più varianti "Nuove schede", IT PARENT/CHILD/NO CHILD, Ecoalf, Rains, FR nuove schede in bozza.
- Custom (CSV), OptiFeed_FULL, Spartoo.

**Connessioni ordini** (Configura > Connessioni ordini), tutte verso Shopify:
- Amazon DE, ES, FR, IT.
- Spartoo, Spartoo DE, ES, FR.
- TikTok, TikTok EI, ES, DE, FR: connessioni presenti in Channable, ma **TikTok Shop oggi e gia diretto con l'app Shopify/TikTok** (conferma di Davide, 22/12): le connessioni Channable sono residue, da verificare con controllo approfondito del canale dentro TikTok Shop.

**Forma degli ordini creati in Shopify** (campione 21/12, senza dati personali):
- `sourceName` amazon o spartoo, app Channable, tag "Amazon IT"/"Amazon DE" (solo i recenti), nota "Amazon order id: …", attributo `Amazon Order ID` o `Spartoo Order ID`.
- `taxesIncluded=true` senza righe tasse, riga spedizione "Shipment Amazon" a 0 € o "Shipment Spartoo" (es. BRT 5,00 €), transazione CAPTURE con gateway `amazon`/`spartoo`, location "Shop location".
- Fulfillment con corriere `brt`. Tag `packlink_pending`/`packlink_shipped` aggiunti da Packlink (etichette), non da Channable.

**Corrieri**: mappatura unica "codice di tracciamento inizia con 179 → BRT Bartolini", corriere predefinito vuoto.

**Dati prodotto**: sorgente Shopify con OptiFeed (titoli e descrizioni localizzati), regola di fallback sui dati nativi Shopify.

**Regole del canale Amazon IT** (≈25, lette per nome; i parametri non sono stati esportati):
- Prezzo da compare-at; sconti FW26 −1%, precedenti −20%, FW26 −7% da compare-at; maggiorazione percentuale; limiti finali Business min 80% max 130%.
- Esclusioni: K-Way, Sprayground, MC2, Ralph Lauren, esaurito, duplicato K-Way Emee.
- SKU oltre 39 caratteri → EAN; SKU interamente numerici stock zero; solo catalog matching; ASIN errato SPR_SP15052 stock zero; nome marca Back 70 e County of Milan; GPSR produttore per marchio; GOORIN prezzo business; Flower Mountain GPSR.
- In pausa: Sprayground/MC2 "solo weekend" e "copia compare-at in price".
- Esiste anche una scheda Repricer (non verificato se attiva).

**Volumi**: Amazon 584 ordini in 51 giorni (≈11/giorno, tutti i mercati); Spartoo oltre 100 ordini dal 5/11 (≈2/giorno).

## 2. Cosa abbiamo già nel backend (repo)

- Creazione schede/offerte via SP-API (Listings Items, Product Type Definitions) con PREVIEW poi LIVE, via workflow GitHub.
- Lettura ordini Amazon (Orders 2026-01-01), solo lettura. Shadow ogni 5 minuti, audit identità ordini, adozione degli ordini creati da Channable.
- Anteprima conferma spedizione Amazon (nessuna scrittura).
- Modulo stock sync per offerte esistenti (prepare/execute/reconcile), non pianificato.
- Invio prezzi una tantum (987 prezzi DL da Shopify) e PATCH di azzeramento quantità, manuali.
- Lettura fulfillment e tracking Shopify. Scope `write_orders` previsto in configurazione, concessione effettiva da verificare.

## 3. Cosa manca, per dominio

| # | Dominio | Manca | Blocco esterno | Sforzo |
|---|---|---|---|---|
| 1 | Stock Shopify→Amazon (IT/DE/FR/ES) | Sync continuo (webhook o cron), stock guard condiviso, regole: SKU numerici a zero, esclusi esauriti, riconciliazione giornaliera | nessuno | medio |
| 2 | Prezzi Amazon | Motore regole (compare-at, sconti FW26, maggiorazioni, limiti 80–130%, prezzi min/max), parità con Channable per 2 settimane | export dei parametri delle regole Channable | medio |
| 3 | Ordini Amazon→Shopify | Writer `orderCreate` con la stessa forma degli ordini attuali, dedupe per Amazon Order ID, dati cliente (ruolo SP-API per dati personali + token ristretto), riserva stock, parallel run | scope `write_orders` da concedere; ruoli SP-API PII | alto |
| 4 | Tracking→Amazon | Writer conferma spedizione, mappa corrieri (BRT 179…, altri via Packlink), multi-collo | ruolo SP-API; test su ordini reali | medio |
| 5 | Annullamenti, resi, rimborsi | Oggi gestiti a mano (Seller Central + Shopify). Channable ha "Restituzioni di prodotti": verificare se lo usi | nessuno | basso |
| 6 | Spartoo | Nessun adapter. Servono: codice partner e host dei web service (back office, Documentazione > Webservices), import prodotti con mappatura categorie/taglie, stock per taglia, ordini (esporta/aggiorna con tracking), resi, 4 paesi | credenziali e documentazione Spartoo | alto, o alternativa (punto 7) |
| 7 | Alternativa Spartoo | Esiste un'app Shopify Spartoo (importa ordini, stock e tracking) e connettori terzi (Koongo, ChannelEngine): da valutare costo e copertura rispetto a un adapter nostro, visto il volume (~2 ordini/giorno) | decisione tua | basso |
| 8 | TikTok Shop | Gia diretto con l'app Shopify/TikTok. Da fare: check approfondito del canale (accesso TikTok Shop di Davide) e verifica che le 5 connessioni Channable siano inattive | accesso TikTok Shop | basso |
| 9 | Feed "Custom (CSV)" e "OptiFeed_FULL" | Capire chi li legge (Google, Meta, Miinto?). Spegnere Channable li ferma | da chiarire con te | da stimare |
| 10 | Testi localizzati DE/FR/ES | Oggi da OptiFeed via Channable; serve fonte (traduzioni Shopify) per le nuove schede | nessuno | medio |
| 11 | Packlink | Etichette e tag lavorano sugli ordini Shopify, non su Channable; da confermare che il tracking scritto da Packlink arrivi su Amazon dal nostro writer | test | basso |

## 4. Piano proposto (nessuno spegnimento prima del punto D)

- **A. Fino al 31/12, raccolta**: export dei parametri delle regole Channable; verifica scope `write_orders` e ruoli SP-API; credenziali e documentazione Spartoo; risposta alle domande sotto.
- **B. Gennaio, settimane 1–2**: stock e prezzi diretti in shadow (confronto giornaliero con Channable) su Devid Label IT, poi DE/FR/ES e marchi terzi.
- **C. Gennaio, settimane 2–4**: ordini e tracking Amazon in shadow, poi cutover per mercato (prima ES, poi FR/DE, IT per ultimo) spegnendo l'importazione Channable solo su quel mercato; Spartoo secondo la scelta del punto 6/7.
- **D. Spegnimento Channable** solo con: ordini+tracking Amazon attivi da 2 settimane senza errori, Spartoo e TikTok sostituiti, feed Custom/OptiFeed chiariti, rollback documentato.

**Obiettivo fissato da Davide (22/12)**: sviluppo entro circa 10 giorni (entro ~1/1) per provare il passaggio; gennaio 2027 sara l'ultimo mese di Channable sia per Amazon sia per Spartoo. Il contratto non scade a gennaio: lo chiude lui. Quindi le tappe B e C partono subito, con shadow gia a fine dicembre.

## 5. Decisioni richieste a Davide

1. Spartoo: adapter nostro oppure app/connettore esistente?
2. A cosa servono Custom (CSV) e OptiFeed_FULL?
3. Credenziali Spartoo (codice partner) e ok a concedere `write_orders` all'app M.A.R.E.
(TikTok e contratto: chiariti da Davide il 22/12.)
