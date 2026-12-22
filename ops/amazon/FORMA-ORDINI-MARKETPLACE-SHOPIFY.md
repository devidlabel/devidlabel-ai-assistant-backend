# Forma degli ordini marketplace creati in Shopify da Channable (letta il 2026-12-22, sola lettura, nessun dato cliente)

Fonte: ultimi 100 ordini del negozio (devid-label-shop). Servira' per riprodurla quando gli ordini Spartoo (e poi Amazon) saranno creati dal nostro Worker o da un'app, cosi' le automazioni a valle (Packlink, evasione, report) continuano a funzionare.

| Campo Shopify | Ordine Spartoo | Ordine Amazon |
|---|---|---|
| App di origine | Channable | Channable |
| sourceName | `spartoo` | `amazon` |
| Gateway di pagamento | `spartoo` | `amazon` |
| Stato pagamento | PAID | PAID |
| Riga spedizione: titolo / codice / source | `Fedex` / `Shipment Spartoo` / `spartoo` | `Standard - STANDARD` / `Shipment Amazon` / `amazon` |
| customAttributes (chiave) | `Spartoo Order ID` | `Amazon Order ID` |
| Tag | `packlink_pending` | `Amazon IT` (o altro marketplace) + `packlink_pending` |
| Righe | prodotto = id Shopify del prodotto, variante = id Shopify della variante (riferimenti Spartoo = id Shopify) | SKU Amazon -> variante |

Note:
- `packlink_pending` serve alla spedizione con Packlink: va replicato, altrimenti gli ordini non entrano nel flusso di spedizione.
- Gli ordini creati nel nostro modo avranno come app l'app API del Worker, non "Channable": se qualche report filtra per app o canale "Channable" va aggiornato.
- L'ordine Spartoo risulta gia' FULFILLED in quelle righe d'esempio (evaso e tracciato).
- Prima di creare ordini veri in modalita' ombra (S1) confrontare un ordine reale Channable con quello che produrrebbe il Worker, campo per campo, senza dati personali.
