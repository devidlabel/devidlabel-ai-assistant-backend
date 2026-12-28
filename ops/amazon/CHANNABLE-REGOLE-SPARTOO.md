# Canale Spartoo in Channable: regole, mappatura e formato del feed

Estratto il 2026-12-22 in sola lettura dal progetto DL-Shopify (ID 328207), canale "Spartoo" (export 589047), dopo l'autorizzazione di Davide ("il file XML lo puoi estrapolare da channable, l'esportazione delle regole le puoi già prendere sempre da channable").

Non contiene l'URL del feed, token, né l'Id Partner Spartoo. Il feed è pubblicato da Channable 24 volte al giorno e Spartoo lo scarica ogni ora. È la base per il generatore diretto (gradino S8 di `PIANO-SOSTITUZIONE-CHANNABLE.md`). Il generatore deve produrre lo stesso risultato di Channable, verificato con un test di parità prima di cambiare il proprietario del flusso `spartoo:IT:catalog`.

## 1. Formato XML prodotto oggi (campione di 100 schede dall'anteprima)

```
<root><products><product>
  <color_id>            codice colore Spartoo (vedi §5)
  <product_name>        nome modello (campo spartoo_model_name)
  <product_quantity>    solo se esiste una sola taglia (somma stock)
  <product_sex>         H | F | M  (vedi §4)
  <product_style>       codice categoria Spartoo (numerico, es. 10498)
  <reference_partenaire> ID prodotto Shopify (item_group_id): una scheda per colore/prodotto
  <manufacturers_name>  CDATA, brand (vendor Shopify)
  <languages> x4        IT, FR, DE, ES
     <language><code/><product_name/><product_description/><product_color/><product_price/>
        <discount><startdate/><stopdate/><price_discount/><rate/></discount></language>
  <size_list><size><size_name/><size_quantity/><size_reference/><ean/></size></size_list>
  <photos><url1/>...<urlN/></photos>      fino a 13 foto
</product></products></root>
```

- `size_reference` = ID variante Shopify; `reference_partenaire` = ID prodotto Shopify. Sono le chiavi con cui Spartoo ci rimanda gli ordini, quindi nel generatore non cambiano.
- Il prezzo è lo stesso nelle 4 lingue (`spartoo_reference_price`).
- `<discount>` è presente solo quando c'è un prezzo promozionale; `startdate`, `stopdate` e `rate` restano vuoti. `price_discount` è il prezzo di vendita.
- Nel campione: 68 donna e 32 uomo, 20 codici categoria diversi, taglie "Unique" 47 su 149, numeriche 36 to 46, lettere XS to XXL, "US 28/30" per i jeans. Brand: MC2 Saint Barth 30, Devid Label 11, Puraai 9, ecc.
- Il campo `description` è la descrizione Shopify. FR, DE, ES arrivano dai campi `description_fr`, `description_de`, `description_es` (dati importati in Channable da Shopify). Il nome modello è il campo `title_spartoo_it`.

## 2. Mappatura campi Spartoo ← campi Channable

| Campo Spartoo | Campo Channable |
|---|---|
| image | image_link |
| additional_images | additional_image_link (la rimozione di image_link dall'elenco è fatta da una regola) |
| language1/2/3/4_code | IT / FR / DE / ES |
| languageN_product_price | spartoo_reference_price |
| languageN_pricediscount | spartoo_discount_price |
| languageN_product_name | spartoo_model_name |
| languageN_product_color e product_color | spartoo_color_name |
| language1 / 2 / 3 / 4_product_description | description / description_fr / description_de / description_es |
| manufacturers_name | vendor |
| product_quantity e stock | stock |
| product_sex | spartoo_gender |
| product_style | category (codice categoria Spartoo, assegnato dall'IA di Channable) |
| reference_partenaire | item_group_id |
| size | size_spartoo |
| size_reference | id (variante) |
| color_id | spartoo_color_id |
| ean | barcode |

Il raggruppamento (regola "raggruppa per item group id") unisce le righe-variante in una scheda per `item_group_id` e raccoglie in elenco barcode, size_spartoo, stock e id.

## 3. Regole del canale, nell'ordine di esecuzione

Quattro regole sono disattivate (in grigio): "Prezzo K-Way -20%", "Pricing generale Compare At", "Ralph Lauren prezzo pieno", "Normalizza UPC in EAN13". Non vanno replicate.

### 3.1 Genere
Si guarda `meta_custom_ps_category_1` (metafield Shopify): contiene "Uomo" → H, "Donna" → F, "Accessori" → M. Eccezione fissa: il prodotto Shopify 52554530750805 (G-Star) vale F. Se nessuna condizione scatta, il genere resta vuoto: sono verosimilmente i 68 errori "invalid gender" del report Spartoo (da verificare nel confronto).

### 3.2 Esclusioni (regola "Escludi NO STOCK")
Si escludono: stock minore o uguale a 0; barcode vuoto; barcode che dopo la normalizzazione non è di 13 cifre; barcode che finisce con "000". Normalizzazione: 11 cifre → prefisso "00"; 12 cifre → prefisso "0". Esclusione fissa: item_group_id 10452557627733 (duplicato EAN K-Way Emee).

### 3.3 Taglie (`size_spartoo`)
1. Si parte da `variant_title`.
2. "Default Title", "Taglia unica", "UN" → `Unique`. Esistono anche regole condivise MASTER per "Unique", "ONE" e "Taglia unica".
3. S/M → S, M/L → M, XS/S → XS, XXXL → 3XL (anche con prefisso EU).
4. Prefissi: numeri con "EU" in coda → "US " per i jeans (prodotti Jeans, Pantaloni, Bermuda, Gonne con numeri 23 to 40); "EU " per lettere (XXS to 3XL) su Cappelli e berretti, Intimo. Le regole condivise MASTER aggiungono "EU "/"IT "/"US " alle taglie di abbigliamento in base alla categoria (`meta_custom_ps_category_2` non contiene "scarpe") e alla soglia numerica 38; per le scarpe resta il numero nudo.
5. Normalizzazione finale (esatta): EU S/M → EU S, EU M/L → EU M, EU XS/S → EU XS, EU XXXL → EU 3XL, unique → Unique.
Nel campione di 100 schede le taglie sono nude (S, M, XL, 40, 38.5, Unique) più "US 28" e "US 30" per i jeans; nessun prefisso "EU" o "IT". Le regole condivise MASTER e quelle del canale non spiegano da sole questo risultato (l'ordine di applicazione tra regole condivise e regole del canale non è visibile). Il generatore deve quindi riprodurre l'output reale, non il testo delle regole: il confronto riga per riga col feed attuale decide, specie per Cappelli e berretti e Intimo, assenti dal campione.

### 3.4 Prezzo (`spartoo_price`): ordine reale e effetto netto
Ordine delle regole attive, dove `cmp` = compare_at_price Shopify e `price` = prezzo Shopify:
1. sp = cmp.
2. Fallback Goorin: se sp è vuoto e price > 0, sp = price.
3. K-Way FW26: K-Way con stagione A/I 2026-2027 → price × 0.95; stagione continuativa o stagione vuota → price; Sprayground → price. Questa regola viene però riscritta subito dopo dalla regola 4.
4. "EMERGENZA prezzo vendita Shopify": per tutti sp = cmp (riscrive la 3).
5. Se cmp è vuoto → sp = price.
6. Stagione FW26 (regex A/I 2026-2027, AW26-27, FW26, Autunno/Inverno 2026-2027) → cmp × 0.92.
7. Se `meta_features_season_springsummer2026_title` non è vuoto → cmp × 0.80 (stagioni precedenti).
8. Stagione assente o non riconosciuta (regex: FW26, P/E 2026, S/S 2026, 2025, 2024, 2023, 2022, 2021, 2019, Continuous) → price.
9. Sprayground (vendor contiene) → cmp × 1.10.
10. MC2 Saint Barth (vendor contiene "Saint Barth") → cmp × 1.10.
11. cmp non valido (non numero positivo) → price.
12. cmp < price → price.
13. Arrotondamento a 2 decimali.
14. Prezzo di listino e promozione: `spartoo_reference_price` = sp. Se cmp > sp: `spartoo_reference_price` = cmp e `spartoo_discount_price` = sp.

Effetto netto: prezzo = cmp × coefficiente (FW26 0.92; stagione precedente 0.80; Sprayground e MC2 1.10; altrimenti cmp); price se cmp manca, non è valido, è minore del prezzo o la stagione è ignota (le regole 9 e 10 vincono comunque sulla 8). Nel feed: `product_price` = prezzo di listino, `price_discount` = prezzo di vendita quando c'è un listino più alto. Questa deduzione va provata su un campione con i dati Shopify reali prima di essere implementata: l'ordine delle regole è insolito (la 3 è annullata dalla 4).

### 3.5 Categoria
Il codice `product_style` è assegnato dall'IA di Channable (7766 articoli del progetto, 99,8% categorizzati) e non è in una regola leggibile. Regola esplicita unica: vendor contiene "Back70" → categoria Spartoo v2 "Scarpe > Sneakers". Per il generatore va esportata la tabella categoria Shopify → codice Spartoo (20 codici nel campione, da 9998 a 11477) e confrontata con la tabella `provisioning` di Spartoo.

**Dal 28 dicembre 2026 il nostro feed non copia più questi codici.** Spartoo ha chiesto di correggerli: cappellini e berretti erano tutti sotto "Cappelli", borse da viaggio sotto "Zaini", pochette sotto "Borse a mano", camicie donna sotto "Top / Blusa". Nella stessa fonte c'erano anche calze sotto "Slip" e quasi tutte le giacche sotto "Cappotti". Ora il tipo di prodotto Shopify decide la famiglia, il titolo (poi la descrizione) la sottocategoria, e senza indizi si usa il codice generico della famiglia. Regole e prove: `src/marketplace-spartoo-rules.ts` (`categoryFromName`) e `scripts/test-marketplace-spartoo-rules.mjs`. I codici di Channable restano solo per i tipi che la tabella non copre (sneakers, sandali, stivali).

### 3.6 Colore
`spartoo_color_id` parte da `meta_features_color` (metafield) e viene convertito con la tabella ufficiale, oppure 534 ("Vari") se vuoto o non riconosciuto. Il nome colore (`spartoo_color_name`) viene dal secondo termine di `spartoo_color` separato da virgola. Nel campione `product_color` è spesso vuoto.

### 3.7 Immagini
`additional_image_link` perde l'immagine principale. Fino a 13 foto nel feed (`url1`…`url13`).

## 4. Genere: codici ammessi da Spartoo
H (uomo), F (donna), M (adulti unisex), B (ragazzi), G (ragazze), K (bambini). Le regole usano solo H, F e M.

## 5. Tabella colori Spartoo usata

| Colore | Codice | Colore | Codice |
|---|---|---|---|
| Bianco | 1 | Marrone | 28 |
| Giallo | 4 | Grigio | 35 |
| Arancione / Arancio | 7 | Nero | 38 |
| Rosso | 8 | Oro | 41 |
| Rosa | 13 | Argento | 46 |
| Viola | 15 | Vari | 534 |
| Blu | 19 | Multicolore / Multi | 594 |
| Verde | 25 | Beige | 6887 |

## 6. Campi Shopify da cui parte tutto

`vendor`, `variant_title`, `barcode`, `stock` (giacenza della variante), `price`, `compare_at_price`, `id` (variante), `item_group_id` (prodotto), `image_link`, `additional_image_link`, `description`, `description_fr`, `description_de`, `description_es`, `title_spartoo_it`, `product_type`, metafield `meta_custom_ps_category_1` e `_2`, `meta_features_color`, `meta_features_season`, `meta_features_season_continuous_title`, `meta_features_season_springsummer2026_title`.

## 7. Cose da fare prima dello switch del catalogo
1. Test di parità: generare il feed dai dati Shopify e confrontarlo con il feed Channable (stesse schede, stessi prezzi, stessi stock, stesse taglie).
2. Correggere alla fonte i 283 errori che Spartoo riporta oggi su `errors.php`: 176 nome prodotto mancante (`title_spartoo_it` vuoto), 68 genere non valido, 36 taglia inesistente, 3 categoria inesistente.
3. Confrontare l'elenco delle 1073 schede online su Spartoo con quello che il nuovo generatore produce: nessuna scheda deve sparire e nessuna deve comparire senza che lo decidiamo.
4. Scrittura dello stock in tempo reale col servizio `xml_maj_stock_batch.php` solo dopo lo switch, con un solo scrittore alla volta (Channable in sovrascrittura).

## 8. Aggiornamento 23/12/2026: generatore nostro e cose emerse

- Il generatore (`src/marketplace-spartoo-feed.ts`) applica queste regole; la parita' col feed vivo si misura con l'endpoint `spartoo-feed?compare=1`. Calibrazioni attese dal confronto: prezzi per stagione (coefficienti 0.92/0.80/1.10), taglie dei Cappelli/Intimo, genere con valori misti.
- Dati Shopify reali (campione di 16 prodotti MC2 Saint Barth e Devid Label): `custom.marketplace_model_name` esiste ed e' il nome modello senza colore (candidato a `title_spartoo_it`); colore da `features.color` (metaobject, campo `name`), stagione da `features.season` (campi `name` + `year`, es. "Autunno / Inverno 2026"); i prodotti Devid Label spesso non hanno `features.color` (colore 534 "Vari"); traduzioni FR/DE/ES assenti in Shopify.
- Attenzione allo sconto: Alice (Spartoo) il 27/11/2026 non vedeva `price_discount` nel feed. Dopo quella data Davide ha rivisto le regole di prezzo; il campione di dicembre prevede il blocco `<discount>` quando c'e' un prezzo promozionale. Da riverificare nel confronto prima di dire a Spartoo che manca.
