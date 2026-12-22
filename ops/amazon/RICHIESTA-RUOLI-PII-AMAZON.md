# Richiesta ruoli SP-API per dati personali degli ordini (bozza)

Stato verificato il 2026-12-22 (sola lettura, Solution Provider Portal, account Fashion Global e-commerce):

- App privata "MARE Marketplace OS", stato **Bozza**. Il refresh token funziona (token LWA ok) perche' un'app in bozza puo' essere autorizzata dal proprietario dell'account.
- Profilo sviluppatore SP-API **approvato il 17 ottobre 2026** (caso 22654812311) per i ruoli richiesti allora.
- Ruoli spuntati oggi sull'app: Informazioni sui partner di vendita, Comunicazione con gli acquirenti, Assegnazione del prezzo, Monitoraggio di ordini e inventario, Brand Analytics, Logistica di Amazon, Sollecitazione degli acquirenti, Offerte di prodotti, Amazon Logistics. Nessun ruolo per dati personali (PII).
- Amazon conferma: "Application does not have access to one or more requested data elements: [buyerInfo, shippingAddress]". Senza questi dati non possiamo creare gli ordini FBM in Shopify ne' confermare la spedizione con la stessa logica di Channable.

## Cosa serve
Il ruolo ristretto **"Spedizione diretta al consumatore"** (Direct-to-Consumer Shipping: genera etichette e spedisce gli ordini Amazon ai clienti, quindi indirizzo e dati acquirente). Si chiede nel **profilo sviluppatore** (Solution Provider Portal, "Visualizza il profilo", https://solutionproviderportal.amazon.com/developer/register, sezione "Ruoli con restrizioni"): si spunta il ruolo, si compila "Casi d'uso" (max 5000 caratteri), si riconfermano le domande sui controlli di sicurezza e si preme "Registrati". Poi si spunta lo stesso ruolo nell'app (oggi in Bozza) e la si ripresenta. Fatturazione delle imposte NON serve per ora. Il modulo e' in inglese e Amazon puo' impiegare diversi giorni lavorativi. Non va compilato senza che Davide rivedi le risposte: contiene impegni sulla protezione dei dati a nome di M.A.R.E. SRL.

## Bozza delle risposte (inglese, da rivedere)
**Use case.** Private (self-use) application for our own Seller Central account (Fashion Global e-commerce, M.A.R.E. SRL, Italy). We sell on Amazon IT/DE/FR/ES and fulfil orders ourselves (FBM). The app imports our own open orders, creates the matching order in our own Shopify store so that we can pick, pack and ship them, and confirms shipment (carrier and tracking) back to Amazon. It is not offered to third parties.

**Data needed.** Shipping address, buyer name and contact details strictly required to ship the parcel and to issue the shipping documents. No payment data. No use for marketing.

**Storage and retention.** Buyer data is written only to our Shopify store (order record) and is not copied into logs, analytics or any other database; our internal ledger stores order identifiers, status and totals only. [DA CONFERMARE DA DAVIDE: durata di conservazione in Shopify; indicare i termini di legge per fatture e resi.]

**Security.** Encryption in transit (TLS) and at rest (Shopify and Cloudflare); secrets held in Cloudflare Workers secrets, never in source code; access limited to the owner and one operator [DA CONFERMARE: elenco persone con accesso]; request logs do not contain buyer data; incidents notified to Amazon within 72 hours at [DA CONFERMARE: contatto sicurezza].

Nota: ogni frase sopra deve essere vera prima dell'invio. Le affermazioni su Shopify e Cloudflare sono quelle del nostro disegno attuale (il Worker non registra dati cliente, il ledger non li salva), ma vanno verificate sull'implementazione finale del flusso ordini (gradino S2) prima di dichiararle ad Amazon.

## Aggiornamento 2026-12-22 (sera): cosa chiede davvero il modulo
Spuntando "Spedizione diretta al consumatore" nel profilo (solo in locale, **mai salvato ne' inviato**) compaiono, oltre al "Casi d'uso" gia' presente e a una giustificazione del ruolo (max 500 caratteri), circa 40 domande di audit sui dati personali. Esempi: scansioni di vulnerabilita' ogni 30 giorni e penetration test annuali; correzione dei problemi critici in 7 giorni; revisione dei registri di accesso almeno ogni due settimane con conservazione di 12 mesi; politiche documentate su gestione e classificazione dei dati; piano incidenti con revisioni semestrali e notifica ad Amazon entro 24 ore; scadenza password a 365 giorni; monitoraggio di USB e dispositivi personali; backup cifrati in luoghi separati con RTO/RPO; analisi del codice prima di ogni release; gestione formale delle modifiche; periodo di conservazione dei dati personali (4 fasce); elenco di terze parti con cui si condividono i dati.
Sono dichiarazioni che impegnano M.A.R.E. SRL verso Amazon (Politica di protezione dei dati). Claude non le compila al posto di Davide: la maggior parte descrive pratiche che solo lui puo' confermare e che un'azienda con una sola persona potrebbe non avere; una risposta non vera mette a rischio l'account (stato gia' "A rischio") e la responsabilita' legale.

Percorsi possibili:
1. Davide risponde a una lista breve di domande vere sulla sua azienda; Claude prepara tutti i testi e compila il modulo con quelle risposte, e solo poi lo invia.
2. Si tiene Channable (o un'app Amazon gia' approvata, per esempio quella ufficiale di Shopify) solo per ordini e tracking Amazon, e si passano in diretta catalogo, stock e prezzi Amazon (non servono dati personali) e tutto Spartoo.
3. Si rimanda la richiesta fino a quando i controlli sono davvero in piedi.
