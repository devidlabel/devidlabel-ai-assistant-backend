# Piano a gradini per sostituire Channable (Amazon + Spartoo)

Ultimo aggiornamento: 22/12/2026. Companion di `ARCHITETTURA-API-MARKETPLACE.md` (cosa costruire) e `CHANNABLE-USCITA.md` (cosa fa oggi Channable).

## Come si governa il passaggio

Per ogni **canale** = fornitore × mercato × flusso (`amazon:ES:stock`, `spartoo:IT:order_import`, …) c'è un solo proprietario alla volta. Il registro vive nel Worker (`src/marketplace-cutover.ts`) e si legge con:

```
GET /internal/marketplace/cutover        (Authorization: Bearer <MARE_BUSINESS_ACCESS_TOKEN>)
GET /internal/marketplace/spartoo        (stato; ?probe=orders&hours=48 = lettura ordini, solo conteggi)
```
Anche dal job-queue: `kind:"get"` con `path` `/internal/marketplace/cutover` o `/internal/marketplace/spartoo?probe=orders&hours=48`.

| Modo | Chi scrive sul marketplace | Cosa facciamo noi |
|---|---|---|
| `CHANNABLE` (default) | Channable | niente |
| `SHADOW` | Channable | leggiamo e calcoliamo cosa invieremmo, confronto, **nessuna scrittura** |
| `CANARY` | Channable, tranne gli elementi elencati in `MARKETPLACE_CANARY_KEYS` | scriviamo solo quegli SKU/ordini |
| `LIVE` | noi | Channable deve essere spento per il canale (attestato in `MARKETPLACE_CHANNABLE_DISABLED`) |

Regole a prova di errore (verificate dai test):
- Un modo non riconosciuto o un JSON rotto non allarga mai i permessi: resta `CHANNABLE` e l'errore compare in `config_errors`.
- `CANARY`/`LIVE` configurato ma senza writer nel codice → ridotto a `SHADOW` (`writer_not_implemented`). Oggi Spartoo non ha nessun writer e Amazon ha solo lo stock a piccoli lotti.
- `LIVE` senza attestazione "Channable spento" → ridotto a `SHADOW`: mai due scrittori sullo stesso canale.
- **Kill switch** `MARKETPLACE_KILL_SWITCH="true"`: riporta a `SHADOW` tutto ciò che scrive. Riattivare Channable resta un passo manuale (vedi rollback di ogni gradino).
- Ogni futuro writer deve chiamare `decideWrite()` subito prima di scrivere. Per Spartoo l'unica porta è `writeSpartoo()`, che lo fa già.

Le variabili (`MARKETPLACE_*`) sono in `wrangler.toml` ([vars], non segrete): ogni cambio passa da pull request e deploy, quindi è tracciato. Il kill switch si può anche alzare dalla dashboard Cloudflare (Variables) per emergenza.

## Secret Spartoo

`SPARTOO_PARTNER_ID` (valore: "Id Partner commerciale per webservices" in Spartoo → Informazioni) è un **secret** del Worker: dashboard Cloudflare → Workers & Pages → `devidlabel-ai-assistant-backend` → Settings → Variables and Secrets → Add → tipo *Secret*. Non va mai nel repo, nei log, in chat o nelle risposte degli endpoint (verificato dai test: né lo stato né il probe lo restituiscono). Dopo averlo inserito: `GET /internal/marketplace/spartoo` deve mostrare `partner_id_configured: true`.

## I gradini

| # | Gradino | Canali → modo | Uscita (da verificare a mano) | Rollback |
|---|---|---|---|---|
| S0 | Fondamenta: registro, interruttori, stato, adapter Spartoo in sola lettura | — | endpoint risponde, test CI verdi, zero scritture | nessuno |
| S1 | Spartoo ordini in shadow | `spartoo:IT:order_import` → SHADOW | 14 gg: 100% ordini Spartoo presenti in Shopify, mappatura SKU/taglia 100% | modo CHANNABLE |
| S2 | Amazon ordini in shadow (IT/DE/FR/ES) | `amazon:*:order_import` → SHADOW | 14 gg: 100% ordini FBM in Shopify, nessun duplicato | modo CHANNABLE |
| S3 | Stock e prezzi in shadow | `amazon:*:stock|price`, `spartoo:IT:stock|price` → SHADOW | 7 gg: divergenze stock < 0,5%, prezzi 100% coerenti con le regole Channable | modo CHANNABLE |
| S4 | Tracking in shadow | `amazon:*:tracking`, `spartoo:IT:tracking` → SHADOW | 14 gg: 100% tracking coincidenti (ordine e corriere) | modo CHANNABLE |
| S5 | Spartoo ordini + tracking in canary (6 ordini/mese: rischio minimo) | → CANARY | 3 ordini reali gestiti end-to-end | kill switch + import Channable |
| S6 | Amazon stock/prezzo in canary, ES per primo (10–20 SKU) | `amazon:ES:stock|price` → CANARY | 7 gg senza anomalie | kill switch + SKU di nuovo nel feed Channable |
| S7 | LIVE per mercato: ES, poi FR/DE, IT per ultimo | `amazon:<mercato>:*` → LIVE | 14 gg puliti per mercato | kill switch + riattivare il canale in Channable (stesso giorno) |
| S8 | Spartoo: catalogo da feed XML nostro (cambio URL flusso) | `spartoo:IT:catalog|stock|price` → LIVE | prodotti online invariati (±1%) dopo 48 h, nessun errore nuovo in `errors.php` | ripristinare l'URL Channable in Informazioni |
| S9 | Channable spento (Amazon e Spartoo) | tutto LIVE | nessuno scrittore Channable; disdetta inviata con il preavviso contrattuale | possibile fino alla scadenza |

Lo stato di ogni gradino (`REACHED` = modo raggiunto, `READY` = si può iniziare, `BLOCKED` = manca un prerequisito, con l'elenco) è nel campo `steps` dell'endpoint `cutover`. `REACHED` non vuol dire "uscita verificata": i criteri di uscita li controlla una persona.

### Ordine consigliato e perché
1. **Ordini Spartoo per primi in LIVE** (S1→S5): ~6 ordini al mese, errori visibili subito, nessun impatto su Amazon.
2. **Amazon stock/prezzo da ES** (S3→S6→S7): è il mercato col meno rischio; IT per ultimo perché pesa di più.
3. **Catalogo Spartoo** (S8) ultimo: modalità overwrite, un solo scrittore, formato feed da copiare da quello Channable.

## Cosa c'è già nel codice (22/12/2026)

- `marketplace-cutover.ts`: registro, kill switch, `decideWrite`, piano a gradini.
- `marketplace-spartoo.ts`: client web service (sola lettura ordini), parser XML senza dati personali, mappatura verso il ledger, pianificatore delle transizioni di stato ordine (11→2→3, 41, 45/47), generatore XML per tracking multicollo e per stock/prezzi in blocco, limiti di chiamata. Nessun writer attivo.
- `marketplace-cutover-routes.ts`: endpoint `cutover` e `spartoo` (autenticati, sola lettura).
- `marketplace-spartoo-feed.ts` + `marketplace-spartoo-feed-shopify.ts` (23/12/2026): generatore del feed XML Spartoo dai dati Shopify (solo lettura), con `reference_partenaire` = id prodotto e `size_reference` = id variante, come Channable. Endpoint `GET /internal/marketplace/spartoo-feed[?limit=1..2000&compare=1&format=xml]`: rapporto con problemi per tipo (nome mancante, genere, categoria, colore, traduzioni, foto) e, con `compare=1`, confronto con il feed Channable vivo (stessi prodotti? stesse referenze taglia? differenze per campo). Nessuna scrittura su Shopify, Spartoo o Channable. Test: `npm run test:marketplace-spartoo-feed` (117 controlli).
- Test: `npm run test:marketplace-cutover` (109 controlli), `npm run test:marketplace-spartoo` (147), inclusi nel `test:marketplace-runtime` della CI.

## Cosa manca per il gradino successivo

- **S1** (subito dopo il secret): eseguire il probe ordini, confermare formato date/fuso e forma dei riferimenti (`products_reference`, `products_size_reference`), costruire la mappatura SKU Shopify ↔ riferimenti Spartoo, schedulare il confronto con gli ordini Shopify creati da Channable.
- **S2**: ruolo SP-API per dati personali (RDT) e parametri di import di Channable esportati.
- **S3**: regole prezzo Channable in codice (Amazon `amazonPrice`, min 0,80× / max 1,30×) e lettura di cosa c'è online per il confronto.
- **S8**: (a) Davide inserisce nel Worker il secret `CHANNABLE_SPARTOO_FEED_URL` (il link del feed Channable, da Channable > Canali > Spartoo > Anteprima ed esportazione > "Copia il collegamento del feed"; Cloudflare > Variables and Secrets > Secret): serve solo a leggere il feed vivo e confrontarlo col nostro, non viene mai restituito; (b) eseguire `spartoo-feed?limit=2000&compare=1` e correggere le differenze finche' `references_identical` e `size_references_identical` sono true e gli altri campi tornano; (c) la categoria `product_style` oggi viene dall'IA di Channable: finche' non c'e' una tabella nostra, il confronto usa i codici del feed Channable; per lo switch vanno salvati in un metafield Shopify (scrittura da approvare); (d) traduzioni FR/DE/ES: in Shopify non esistono (0 su 16 prodotti campionati), il generatore ripiega sull'italiano e lo segnala; (e) conferma scritta di Spartoo su costi e disattivazione (mail inviata il 23/12/2026).
- Non verificato finché non si prova su un ordine reale: formato di risposta di `xml_maj_orders` (la documentazione non lo riporta) e fuso orario delle date Spartoo (assunto Europe/Rome).
