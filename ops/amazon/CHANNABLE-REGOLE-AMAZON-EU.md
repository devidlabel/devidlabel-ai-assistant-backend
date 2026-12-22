# Regole Channable dei canali Amazon DE, ES e FR

Estratto il 2026-12-22 in sola lettura dal progetto DL-Shopify (ID 328207) dopo l'autorizzazione di Davide. Canali: Amazon DE (api 148180), Amazon ES (148512), Amazon FR (148467). Le regole di Amazon IT sono in `CHANNABLE-USCITA.md`. Le regole del canale Spartoo sono in `CHANNABLE-REGOLE-SPARTOO.md`.

Le regole dei tre canali sono quasi uguali: sotto c'è l'elenco comune in ordine di esecuzione, poi le differenze. Le regole condivise MASTER ("Amazon - tipi identificatore") valgono per tutti i canali Amazon.

## 1. Regole in pausa (non si applicano)

Uguali nei tre canali, non vanno replicate:
- Escludi K-Way, Escludi Sprayground, Escludi Mc2 Saint Barth, Escludi Ralph Lauren: esclusioni legate a giorni e fasce orarie.
- "AMAZON – FW26 -7% da Compare At": prima regola di prezzo, sostituita da quella al punto 9.
- "Maggiorazione del prezzo (percentuale)": sostituita dalla copia attiva al punto 10.
- "AMAZON - Sprayground MC2 FW26 solo weekend": nota nella regola: "Solo AI 2026-2027: vendibile venerdì dalle 19:00 fino a lunedì 07:00, fuso progetto Europa. Quantità zero fuori finestra; stock Shopify invariato". Riguarda Sprayground, MC2 Saint Barth, Peuterey con il campo `meta_features_season_autunnoinverno20262027_title` valorizzato. Se la riattivassimo, il generatore dovrebbe calcolare la finestra con l'orologio di Roma.

## 2. Regole attive, in ordine

1. **Escludi esaurito**: si escludono gli articoli con stock minore di 1 e quelli con `published_at` vuoto. Solo DE: si esclude anche il vendor "P448".
2. **SKU oltre 39 caratteri**: lo SKU diventa l'EAN (`barcode`). Amazon non accetta SKU più lunghi di 40 caratteri.
3. **Nomi marca**: vendor "Back70" → "Back 70 streetwear"; vendor "Marcelo Burlon - County Of Milan" → "County of Milan".
4. **Flower Mountain**: DE, se `title_de` è vuoto si copia `title`. FR, se `title_fr` è vuoto si copia `title`; inoltre si imposta il referente GPSR del marchio (produttore "Falc Spa" e un indirizzo email GPSR del marchio) nei campi `amazon_falc_gpsr_*`. Il referente GPSR del marchio non è un contatto commerciale; l'uso che ne facciamo oggi su Amazon va confrontato con `ops/amazon/gpsr-fix/contacts.json`.
5. **Goorin, prezzo Business**: per i vendor Goorin, `amazon_goorin_business_price` = `amazon_price` (copiato dopo il calcolo del prezzo al punto 9).
6. **Rimuovi SKU duplicati**: per ogni SKU resta una riga sola, con il valore di stock più alto.
7. **SKU interamente numerici**: stock impostato a 0.
8. **Solo offerte con catalog matching**: `category` = PRODUCT per tutti.
9. **Prezzo** (regola "FW26 -1%, precedenti -20%, brand esclusi a listino"). Con `cmp` = compare_at_price e `price` = prezzo Shopify:
   - stagione che contiene "Primavera / Estate" o "Autunno / Inverno" → `amazon_price` = cmp × 0,90;
   - se `meta_features_season_autunnoinverno20262027_title` non è vuoto → cmp × 0,99 (la regola sovrascrive la precedente);
   - vendor Sprayground, MC2 Saint Barth, Ralph Lauren, Polo Ralph Lauren, Goorin → cmp (prezzo di listino pieno);
   - cmp minore di price, cmp vuoto o cmp uguale a 0 → price;
   - arrotondamento a 1 centesimo.
   Attenzione: il nome della regola dice "precedenti -20%" ma il coefficiente letto è 0,90. La regola in pausa corrispondente usava 0,80. Va confermato con Davide quale dei due vale prima di scrivere il generatore. Per ora si riproduce il valore effettivo (0,90).
10. **Maggiorazione**: se `amazon_price` è minore di 50 → × 1,08; poi arrotondamento a 1 centesimo.
11. **Sprayground e MC2 +10%**: vendor esattamente Sprayground o MC2 Saint Barth e cmp maggiore di 0 → `amazon_price` = 1,10 × cmp; poi arrotondamento.
12. **Limiti**: regola condivisa messa in fondo ("Dopo tutti i ricarichi", creata il 14/12/2026): `amazon_min_price` = `amazon_price` × 0,80 e `max_price_amazon` = `amazon_price` × 1,30, entrambi arrotondati; il prezzo Business Goorin segue `amazon_price`. Serve a evitare le disattivazioni Amazon per prezzo sotto il minimo o sopra il massimo.
    Le regole "massimo allineato al prezzo +10%" (Sprayground e MC2) e, solo FR, "19038 massimo pari al prezzo corrente 12 SKU" sono precedenti ai limiti e sembrano quindi sovrascritte dalla regola finale. Il feed reale dirà se è vero (parità da verificare).

## 3. Differenze tra i canali

| Regola | DE | ES | FR |
|---|---|---|---|
| Filtro "solo prodotti Shopify ACTIVE" (status diverso da ACTIVE → escluso) | sì | **no** | sì |
| Esclusione vendor P448 | sì | no | no |
| SKU SPR_SP15052 (collisione con prodotto sbagliato) | stock 0 | **escluso** | stock 0 |
| Flower Mountain titolo mancante | DE | no | FR |
| Flower Mountain GPSR Falc | no | no | sì |
| Massimo pari al prezzo corrente per 12 SKU (K-Way e MC2) | no | no | sì |

I 12 SKU della regola FR sono: KWAY_K6116MW_WMR, MC2_ALI0002_00013I, _02226I, _02349I, _02842I, _02846I, MC2_ALI0003_08395L, MC2_ALI0047_01270L, MC2_ALI0051_00553L, MC2_BCHARM01_00736I, MC2_CHARF01_01797I, _01800I.

## 4. Cosa serve per replicare in codice
- Il calcolo prezzi, i limiti min/max, le esclusioni e le regole per brand sono tutti deterministici su dati Shopify: sono pronti per diventare funzioni con test di parità sui prezzi attuali del feed.
- Le traduzioni (`title_de`, `title_fr`, `title_es`, descrizioni e punti elenco) arrivano da dati Shopify: il generatore deve usare gli stessi campi.
- Il cambio di proprietario di un canale Amazon (stock, prezzo) segue il piano per gradini: SHADOW, CANARY con pochi SKU, poi LIVE, partendo da ES. Vedi `PIANO-SOSTITUZIONE-CHANNABLE.md`.
