import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces.js";
import { jsonChunks } from "./marketplace-catalog-sync.js";
import type { D1Like } from "./marketplace-engine-store.js";

/**
 * What Amazon tells us about an order WITHOUT the permission on personal data: prices, totals and parcels. It answers one
 * question, with real orders: can the order be created in Shopify from this alone (stock and accounts), leaving the label
 * to a tool that already has the address? Buyer and recipient are never requested, and only the fields below are kept.
 */
const URL_ORDERS = "https://sellingpartnerapi-eu.amazon.com/orders/2026-01-01/orders";
const MAX_PAGES = 5, MAX_BYTES = 6_000_000;
type Json = Record<string, unknown>;
const dict = (v: unknown): Json => (v !== null && typeof v === "object" && !Array.isArray(v) ? v as Json : {});
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.map(dict) : []);
const text = (v: unknown, max = 60): string | null => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);

/** Amounts only: keeps keys that carry money or name a kind of charge, whatever their nesting. */
function amounts(value: unknown, depth = 0): unknown {
  if (depth > 6) return null;
  if (Array.isArray(value)) return value.slice(0, 40).map(v => amounts(v, depth + 1));
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value as Json).slice(0, 30).map(([k, v]) => [k.slice(0, 40), amounts(v, depth + 1)]));
  if (typeof value === "number" || typeof value === "boolean") return value;
  // A type ("SHIPPING"), a currency or an amount written as text. Anything longer or with words is dropped.
  return typeof value === "string" && /^[A-Z_]{2,40}$|^-?\d{1,9}(\.\d{1,4})?$/.test(value) ? value : null;
}

export type OrderFacts = { order_id: string; market: string; status: string | null; created_at: number | null; facts: string };
export function orderFacts(raw: unknown): OrderFacts | null {
  const order = dict(raw), id = text(order.orderId, 40), marketId = text(dict(order.salesChannel).marketplaceId);
  const market = Object.entries(AMAZON_EU_MARKETPLACES).find(([, m]) => m === marketId)?.[0];
  if (!id || !market) return null;
  const created = Date.parse(String(order.createdTime ?? ""));
  return {
    order_id: id, market, status: text(dict(order.fulfillment).fulfillmentStatus), created_at: Number.isFinite(created) ? created : null,
    facts: JSON.stringify({
      proceeds: amounts(order.proceeds),
      items: list(order.orderItems).slice(0, 20).map(i => ({ id: text(i.orderItemId, 40), sku: text(dict(i.product).sellerSku, 120), qty: typeof i.quantityOrdered === "number" ? i.quantityOrdered : null, price: amounts(dict(i.product).price), proceeds: amounts(i.proceeds) })),
      parcels: list(order.packages).slice(0, 10).map(p => ({ carrier: text(p.carrier, 40), tracking: text(p.trackingNumber, 60), status: text(dict(p.packageStatus).status) ?? text(p.packageStatus), shipped: text(p.shipTime, 40) })),
      programs: (Array.isArray(order.programs) ? order.programs : []).map(p => text(p, 40)).filter(Boolean),
      // Which blocks Amazon sent, to know what the account may read.
      keys: Object.keys(order).sort().slice(0, 40),
    }),
  };
}

export async function syncAmazonOrderFacts(db: D1Like, deps: { token: () => Promise<string>; fetchImpl: typeof fetch; now: () => number }, days = 5): Promise<Record<string, unknown>> {
  const until = deps.now() - 4 * 60_000, url = new URL(URL_ORDERS);
  for (const [k, v] of Object.entries({
    lastUpdatedAfter: new Date(until - days * 86_400_000).toISOString(), lastUpdatedBefore: new Date(until).toISOString(), marketplaceIds: Object.values(AMAZON_EU_MARKETPLACES).join(","),
    fulfilledBy: "MERCHANT", includedData: "FULFILLMENT,PROCEEDS,PACKAGES", maxResultsPerPage: "100",
  })) url.searchParams.set(k, v);
  const token = await deps.token(), rows: OrderFacts[] = [], { fetchImpl } = deps;
  let complete = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const response = await fetchImpl(url.toString(), { headers: { "x-amz-access-token": token, Accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(25_000) });
    const body = await response.text();
    if (!response.ok) {
      const code = /"code"\s*:\s*"([A-Za-z]{3,40})"/.exec(body)?.[1] ?? "unknown";
      throw new Error(`amazon_order_facts_http_${response.status}_${code}`);
    }
    if (body.length > MAX_BYTES) throw new Error("amazon_order_facts_too_large");
    const parsed = dict(JSON.parse(body));
    for (const raw of Array.isArray(parsed.orders) ? parsed.orders : []) { const f = orderFacts(raw); if (f) rows.push(f); }
    const next = text(dict(parsed.pagination).nextToken, 8192);
    if (!next) { complete = true; break; }
    url.searchParams.set("paginationToken", next);
  }
  const statements = jsonChunks(rows).map(chunk => db.prepare(
    `INSERT INTO amazon_order_facts (order_id, market, status, created_at, facts, read_at)
     SELECT json_extract(value, '$.order_id'), json_extract(value, '$.market'), json_extract(value, '$.status'), json_extract(value, '$.created_at'), json_extract(value, '$.facts'), ?2 FROM json_each(?1) WHERE true
     ON CONFLICT (order_id) DO UPDATE SET status = excluded.status, facts = excluded.facts, read_at = excluded.read_at`,
  ).bind(chunk, deps.now()));
  if (statements.length) await db.batch(statements);
  return { orders: rows.length, complete, with_proceeds: rows.filter(r => !/"proceeds":null,"items"/.test(r.facts)).length, with_parcels: rows.filter(r => !/"parcels":\[\]/.test(r.facts)).length };
}
