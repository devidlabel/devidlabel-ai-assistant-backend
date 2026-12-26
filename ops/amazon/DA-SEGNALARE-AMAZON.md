# Pagine Amazon da segnalare all'assistenza

Aggiornato il 26 dicembre 2026. Sono errori della pagina Amazon, non della nostra offerta: il nostro dato e' giusto e Amazon tiene il suo (errore 8541 o 101067). Si risolvono solo con una segnalazione da Seller Central, che apre Davide o Claude con il suo si'. Gli articoli la cui pagina vende un'altra taglia sono tenuti a zero dalla protezione dello stock (`BLOCKED_SKUS` in `src/marketplace-amazon-rules.ts`): quando Amazon corregge la pagina, si toglie il codice da quella lista.

## Testi pronti per i casi

Un caso per tipo di errore, da Seller Central Italia: Assistenza, poi problemi con una pagina prodotto. Si incolla il testo e sotto la tabella della sezione. Non si nomina mai un fornitore e non si dichiara nessun rapporto con il marchio. Si aprono solo con il si' di Davide, uno alla volta: il primo dice quanto ci mette Amazon e quali prove vuole.

**1. Taglia sbagliata (11 articoli tenuti a zero): il piu' urgente.** Prova da allegare: foto del cartellino con codice a barre e taglia, un articolo per riga.

> Buongiorno, negli ASIN elencati la taglia indicata nella pagina non corrisponde al prodotto con quel codice a barre. Il cliente ordina una taglia e ne riceve un'altra. Vi chiediamo di correggere l'attributo della taglia con il valore della colonna "Taglia vera". Per B0G13Q5FG6 la pagina riunisce due taglie diverse, M e L, con due codici a barre: vi chiediamo di separarle. Alleghiamo le foto dei cartellini. Grazie.

**2. Scarpe Flower Mountain: numero convertito male (6 articoli).** Prova: foto della scatola con codice a barre e numero.

> Buongiorno, negli ASIN elencati il numero di scarpa della pagina e' sbagliato: il 38 e' mostrato come 37,5, il 39 come 38,5 e il 40 come 39. I numeri sono europei (EU). Vi chiediamo di correggerli con il valore della colonna "Numero vero". Alleghiamo le foto delle scatole. Grazie.

**3. Tipo di prodotto sbagliato (17 articoli).** Di solito basta la foto principale della pagina.

> Buongiorno, gli ASIN elencati sono classificati con un tipo di prodotto che non e' il loro (per esempio dei jeans come PRETZEL e una gonna come SPORTING_GOODS). Per questo non ci e' possibile completare i dati e i clienti non li trovano nella categoria giusta. Vi chiediamo di cambiare il tipo di prodotto secondo la colonna "Prodotto vero". Grazie.

**4. Codice a barre occupato da un altro prodotto (12 articoli).** Prova: foto della scatola o del cartellino con il codice a barre leggibile.

> Buongiorno, i codici a barre dei nostri articoli risultano collegati ad ASIN di prodotti completamente diversi, creati anni fa e non presenti nei negozi di Italia, Germania, Francia e Spagna. Per questo non possiamo creare la pagina giusta. Vi chiediamo di scollegare i codici da quegli ASIN. Alleghiamo le foto con il codice a barre leggibile. Grazie.

**5. Pagine vuote o con un nome che non c'entra (9 articoli).** Titoli giusti: B0GPRTFYKK "Sprayground Spritz Black Carry-on Luggage", B0GPRKLH83 "Sprayground Jetstream Brown Carry-on Luggage", B0BGXRBRZR "Polo Ralph Lauren Classic Trunk 3 Pack Navy".

> Buongiorno, per gli ASIN elencati la pagina non ha contenuto oppure ha un titolo che non descrive il prodotto. Vi chiediamo di ripristinare le pagine vuote e di correggere i titoli indicati. Se una pagina e' un doppione, vi chiediamo di unirla a quella giusta con lo stesso codice a barre. Grazie.

**6. Colmar donna: numero italiano senza il sistema di taglie (16 articoli).** Il meno urgente.

> Buongiorno, negli ASIN elencati la taglia e' il numero italiano ma la pagina non lo dice: in Germania, Francia e Spagna i clienti la leggono come taglia del loro Paese. Vi chiediamo di indicare il sistema di taglie italiano (IT) oppure il numero giusto del Paese, come in tabella. Grazie.

## La pagina mostra un'altra taglia (offerte tenute a zero dal 25 dicembre)

| ASIN | Nostro codice | Taglia vera | Taglia sulla pagina | Cosa chiedere |
| --- | --- | --- | --- | --- |
| B09RFD2ZC3 | RLU_714844759001_BLACK_XL | XL | M-L | Correggere la taglia della pagina, che corrisponde al nostro codice a barre |
| B0B8PF7P8Y | RLU_714844759003_GREY_S | S | XXL-3XL | Correggere la taglia della pagina, che corrisponde al nostro codice a barre |
| B0B8PH39T8 | RLU_714844759004_WHITE_S | S | XL-XXL | Correggere la taglia della pagina, che corrisponde al nostro codice a barre |
| B0HLQ65F4W | GML_FW2617008_CHOCOLAT_0 | 0 | 3XS | Correggere la taglia della pagina, che corrisponde al nostro codice a barre |
| B0HLQ5DJH4 | GML_FW2617008_CHOCOLAT_1 | 1 | XXS | Correggere la taglia della pagina, che corrisponde al nostro codice a barre |
| B0HLQCF7SK | GML_FW2617008_CHOCOLAT_2 | 2 | XS | Correggere la taglia della pagina, che corrisponde al nostro codice a barre |
| B0HLQ37FJX | GML_FW2617008_SABLE_0 | 0 | 3XS | Correggere la taglia della pagina, che corrisponde al nostro codice a barre |
| B0HLQ9FL3C | GML_FW2617021_MARINE_0 | 0 | 3XS | Correggere la taglia della pagina, che corrisponde al nostro codice a barre |
| B0HLPZKT6M | GML_FW2617021_MARINE_1 | 1 | XXS | Correggere la taglia della pagina, che corrisponde al nostro codice a barre |
| B0HLQ79P5B | GML_FW2617021_MARINE_2 | 2 | XS | Correggere la taglia della pagina, che corrisponde al nostro codice a barre |
| B0G13Q5FG6 | MC2_PEA0001_00446I_L | L | M | La pagina riunisce due taglie: separare la L dalla M |

## Scarpe Flower Mountain: numero convertito male

Il 38 e' mostrato come 37,5, il 39 come 38,5, il 40 come 39. Il 37 e' giusto. I due 40 sono tenuti a zero; 38 e 39 restano in vendita, il mezzo numero e' poca differenza.

| ASIN | Nostro codice | Numero vero | Numero sulla pagina |
| --- | --- | --- | --- |
| B0GRJZVSKT | FWM_2019510-03-1D26_38_EU | 38 EU | 37.5 EU |
| B0GRJT4SLR | FWM_2019510-03-1D26_39_EU | 39 EU | 38.5 EU |
| B0GRJWZX3Y | FWM_2019510-03-1D26_40_EU | 40 EU | 39 EU |
| B0H2FBXMYL | FWM_2020101-70-4D53_38_EU | 38 EU | 37.5 EU |
| B0H2FGYXHZ | FWM_2020101-70-4D53_39_EU | 39 EU | 38.5 EU |
| B0H2FC5J5B | FWM_2020101-70-4D53_40_EU | 40 EU | 39 EU |

## Colmar donna: la pagina mostra il numero italiano come se fosse quello del Paese

Pagine scritte da altri venditori, senza un sistema di taglie: in Germania, Francia e Spagna chi legge 40 pensa al proprio 40. Le offerte restano in vendita. Da chiedere: taglia della pagina con il sistema italiano (IT 40) oppure con il numero del Paese.

| ASIN | Nostro codice | Taglia italiana | Giusta in Germania | Giusta in Francia e Spagna |
| --- | --- | --- | --- | --- |
| B0HLLP7LNW | COL_20000014_1JX_636_40 | 40 | 34 | 36 |
| B0HLLN4HVF | COL_20000014_1JX_636_42 | 42 | 36 | 38 |
| B0HLLL5JG1 | COL_20000014_1JX_636_44 | 44 | 38 | 40 |
| B0GVSZ4R2F | COL_2172_9VX_99_38 | 38 | 32 | 34 |
| B0HLDNN7YX | COL_22000019E_2YO_99_40 | 40 | 34 | 36 |
| B0HLDQRX2X | COL_22000019E_2YO_99_42 | 42 | 36 | 38 |
| B0HLDQ66R3 | COL_22000019E_2YO_99_44 | 44 | 38 | 40 |
| B0HLDHXB8B | COL_22000022_3JQ_624_40 | 40 | 34 | 36 |
| B0HLDLX8KQ | COL_22000022_3JQ_624_42 | 42 | 36 | 38 |
| B0HLDFM8WZ | COL_22000022_3JQ_624_44 | 44 | 38 | 40 |
| B0HLDNTQN8 | COL_22000022_3JQ_624_46 | 46 | 40 | 42 |
| B0HLDKK2KB | COL_22000024_3JQ_636_40 | 40 | 34 | 36 |
| B0HLDKD26H | COL_22000024_3JQ_636_42 | 42 | 36 | 38 |
| B0HLDPXBCC | COL_22000024_3JQ_636_44 | 44 | 38 | 40 |
| B0HJDYRMCJ | COL_22000067E_4ZL_99_44 | 44 | 38 | 40 |
| B0G9G3226T | COL_2211_4ZO_99_44 | 44 | 38 | 40 |

## Tipo di prodotto sbagliato

| ASIN | Nostro codice | Prodotto vero | Come lo classifica Amazon |
| --- | --- | --- | --- |
| B0G43W9T3R | MBU_F5CAMASW010_110_XL | Felpa | ACCESSORY |
| B07D8YQ3QF | DL_PC5_BL | Pochette | CARRIER_BAG_CASE |
| B0HWKR7BK4 | MC2_STDW001_03608I_M | Felpa | HANDBAG |
| B0HWKWV4DK | MC2_STDW001_03608I_XS | Felpa | HANDBAG |
| B07D914KXP | DL_PC1_OR | Pochette | LABEL |
| B0HTVSP1K9 | D12_CPUPA1585T0154DD320003_44 | Pantaloni | NECKTIE |
| B0DJD26SR3 | RPY_MA972_000_886_0C1_007_29_L32 | Jeans | PRETZEL |
| B0DJD1KKLZ | RPY_MA972_000_886_0C2_009_30_L32 | Jeans | PRETZEL |
| B0DWTDWCKQ | RNS_21490_BLACK_M | Giacca | SHORTS |
| B0HXKKGC3J | GML_FW2613024_NOIR_L | Gonna | SPORTING_GOODS |
| B0HXKLNJ69 | GML_FW2613024_NOIR_M | Gonna | SPORTING_GOODS |
| B0HXKGQ2NM | GML_FW2613024_NOIR_S | Gonna | SPORTING_GOODS |
| B0HTX1T8RH | GML_FW2617056_IVOIRE_L | T-shirt | SPORTING_GOODS |
| B0HTWSYRZN | GML_FW2617056_IVOIRE_M | T-shirt | SPORTING_GOODS |
| B0HTX2W4R2 | GML_FW2617056_IVOIRE_XS | T-shirt | SPORTING_GOODS |
| B0BR1XZWDM | KWAY_K3112XW_WMR | Pochette | SPORTING_GOODS |
| B0FNKR45TQ | RNS_14040_MARSH | Borsa | VEHICLE_BAG |

## Codici a barre gia' occupati da un altro prodotto

Amazon collega il nostro codice a barre a un articolo diverso, creato anni fa (per le Back70 e' un tappeto, per il cappellino un complemento d'arredo). Finche' il codice non viene liberato la scheda non si puo' creare. Le pagine non esistono in Italia, Germania, Francia e Spagna.

| ASIN che occupa il codice | Nostro codice | Prodotto vero |
| --- | --- | --- |
| B08QZ3X38C | BK70_108051-000016_37_EU | Sneaker Back70 |
| B08QZ5YHT5 | BK70_108051-000016_38_EU | Sneaker Back70 |
| B08QYZTFVW | BK70_108051-000016_40_EU | Sneaker Back70 |
| B08QYTXZ9B | BK70_108055-000004_37_EU | Sneaker Back70 |
| B08QYWW6LC | BK70_108055-000004_38_EU | Sneaker Back70 |
| B08QZDWYXB | BK70_108055-000004_40_EU | Sneaker Back70 |
| B08QZF6MCC | BK70_108051-000001_37_EU | Sneaker Back70 |
| B08QYPZF21 | BK70_108051-000001_38_EU | Sneaker Back70 |
| B08QZBCCVX | BK70_108051-000007_37_EU | Sneaker Back70 |
| B08QZ2N3VV | BK70_108051-000007_38_EU | Sneaker Back70 |
| B08QZFFFGY | BK70_108051-000007_39_EU | Sneaker Back70 |
| B07W885GTP | SPR_SP15059 | Cappellino Sprayground |

## Pagine vuote o con un nome che non c'entra

| ASIN | Nostro codice | Problema |
| --- | --- | --- |
| B001RR3COQ | BST_BCCAL 0012 0510 888_36 EU | La pagina non ha contenuto |
| B0FX9RWNY6 | MC2_REGE008_00023I_L | La pagina non ha contenuto |
| B0FX9QPXX6 | MC2_REGE008_00023I_S | La pagina non ha contenuto |
| B0FX37M1CC | MC2_REGE008_00031I_L | La pagina non ha contenuto |
| B0HMPBHVHH | PUI_101_101_VINTAGE_BAILEYS_42_EU | La pagina non ha contenuto |
| B0HMPKDWWH | PUI_101_101_VINTAGE_BAILEYS_44_EU | La pagina non ha contenuto |
| B0GPRTFYKK | SPR_910CL288NSZ | Titolo "SHABBAT": la foto e' quella giusta, il nome no |
| B0GPRKLH83 | SPR_910CL290NSZ | Titolo "SHABBAT": la foto e' quella giusta, il nome no |
| B0BGXRBRZR | RLU_714830299057_NAVY_L | Titolo "3 varianti" |
