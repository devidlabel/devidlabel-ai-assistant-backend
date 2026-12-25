# Pagine Amazon da segnalare all'assistenza

Aggiornato il 25 dicembre 2026. Sono errori della pagina Amazon, non della nostra offerta: il nostro dato e' giusto e Amazon tiene il suo (errore 8541 o 101067). Si risolvono solo con una segnalazione da Seller Central, che apre Davide o Claude con il suo si'. Gli articoli la cui pagina vende un'altra taglia sono tenuti a zero dalla protezione dello stock (`BLOCKED_SKUS` in `src/marketplace-amazon-rules.ts`): quando Amazon corregge la pagina, si toglie il codice da quella lista.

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
| - | BK70_108051-000001 / 000007 / 000016, BK70_108055-000004 (11 taglie; Amazon riconosce il codice a barre ma non dice l'ASIN) | Sneaker | RUG |
| - | SPR_SP15059 (FR, ES; ASIN non indicato) | Cappellino | HOME_FURNITURE |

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
