# Coordinamento Amazon (Claude + Codex)

Regola: un workflow Amazon alla volta (gruppo di concorrenza condiviso). Registra qui ogni blocco LIVE.

## Divisione
- Claude: GPSR 100632 IT (Seller Central), diagnosi quotidiane, azzeramento stock vecchi, Channable, autorizzazioni marchio, ordini.
- Codex: IT 13013, 8541/8560/8572, Devid Label (immagini, duplicati, schede mancanti), FR 18749, ES 18299.

## Registro (data, chi, mercato, cosa)
- 2026-12-17, Claude, IT/DE/FR/ES: quantità a zero su SKU vecchi (ops/amazon/stock/zero-*.json); regola Channable "solo weekend" messa in pausa.
- 2026-12-17 19:52 CET, Codex, IT/FR/ES, multibrand (elenco eu/inspect-codex-20261217.json). IT 13013 verificati su Shopify 267 senza blocchi marchio identificati, 46 EAN validi formalmente (5 MC2, 8 County Of Milan, 21 Manila Grace, 9 Palm Angels, 2 Montereggi, 1 Disclaimer), 208 senza barcode, 13 fuori stock o inattivi. Preparati INSPECT IT 46, FR 18749 Distretto 12 56, ES 18299 111. Nessun lancio, accesso Actions in attesa.
- 2026-12-17 19:59 CET, Codex, IT/FR/ES. INSPECT #12 IT 40, #13 FR 40, #14 ES 40 (jobs 1, 3, 5 in eu/inspect-codex-20261217.json). PREVIEW #329 IT PATCH solo EAN MC2, 5 INVALID 13013+8541, zero LIVE. Conflitti con ASIN indicati da Amazon, valori attesi troncati, verificare prima di correggere.
  - MC2_REGE008_00023I_S / B0FX9QPXX6 / manufacturer
  - MC2_REGE008_00023I_L / B0FX9RWNY6 / color
  - MC2_REGE008_00031I_L / B0FX37M1CC / manufacturer
  - MC2_HER0024_03447I_M / B0FX38FKLP / color
  - MC2_COL0047_00462M / B0HM3X3MFT / color

## Segnalazioni
- 2026-12-17 19:59 CET Codex per Claude, autorizzazioni marchio. FR 18749 Distretto 12 verificati 40/56, ES 18299 multibrand 40/111. Tutti gli 80 verificati riportano “You need approval to list in this brand.” Vedi gruppi 3 e 5 del manifest. Nessuna richiesta aperta da Codex.
