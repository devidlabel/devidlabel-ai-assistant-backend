import type { AmazonCredentials } from "./amazon-auth.js";
import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces.js";
import { readAmazonOrdersPilot } from "./marketplace-amazon-orders-readonly.js";
import type { ShopifyQuery } from "./marketplace-catalog-sync.js";
import { jsonChunks } from "./marketplace-catalog-sync.js";
import { readState, writeState, type D1Like } from "./marketplace-engine-store.js";
import { SPARTOO_WS_HOSTS, readSpartooOrders, readSpartooReturns, spartooConfigured, type SpartooEnv, type SpartooMarket } from "./marketplace-spartoo.js";

/**
 * Two views of the same orders: what the marketplaces say and what Shopify has. Only order numbers, products, amounts,
 * dates and parcels are read: never names, addresses, emails or phone numbers. Read-only everywhere.
 */
const ORDERS_QUERY = `
  query MarketplaceOrders($first: Int!, $after: String, $query: String!) {
    orders(first: $first, after: $after, query: $query, sortKey: UPDATED_AT) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id name createdAt updatedAt cancelledAt sourceName tags displayFinancialStatus displayFulfillmentStatus
        customAttributes { key value }
        totalPriceSet { shopMoney { amount } } totalRefundedSet { shopMoney { amount } }
        shippingAddress { countryCodeV2 }
        refunds(first: 3) { createdAt }
        lineItems(first: 20) { nodes { sku quantity variant { id } } }
        fulfillments(first: 5) { status createdAt displayStatus inTransitAt deliveredAt trackingInfo { company number url } }
      }
    }
  }`;
const PAGE = 50, MAX_PAGES = 40;
const OVERLAP_MS = 10 * 60_000;
const FIRST_READ_DAYS = 45;

type Money = { shopMoney: { amount: string } } | null;
export type ShopOrderNode = {
  id: string; name: string; createdAt: string; updatedAt: string; cancelledAt: string | null; sourceName: string | null; tags: string[];
  displayFinancialStatus: string | null; displayFulfillmentStatus: string | null; customAttributes: Array<{ key: string; value: string | null }>;
  totalPriceSet: Money; totalRefundedSet: Money; shippingAddress: { countryCodeV2: string | null } | null; refunds: Array<{ createdAt: string | null }>;
  lineItems: { nodes: Array<{ sku: string | null; quantity: number; variant: { id: string } | null }> };
  fulfillments: Array<{ status: string; createdAt: string; displayStatus: string | null; inTransitAt: string | null; deliveredAt: string | null; trackingInfo: Array<{ company: string | null; number: string | null; url?: string | null }> }>;
};
export type ShopOrderRow = {
  id: string; name: string; source: string; market: string | null; channel_order_id: string | null; created_at: number; updated_at: number; cancelled_at: number | null;
  country: string | null; total: number | null; refunded: number | null; refunded_at: number | null; financial: string | null; fulfillment: string | null;
  shipped_at: number | null; carrier: string | null; tracking: string | null; parcel: string | null; in_transit_at: number | null; delivered_at: number | null;
  units: number; unlinked_lines: number; lines: string;
};

const ms = (iso: string | null | undefined): number | null => { const n = Date.parse(iso ?? ""); return Number.isFinite(n) ? n : null; };
const amount = (m: Money): number | null => { const n = Number(m?.shopMoney.amount); return Number.isFinite(n) ? n : null; };

/** The latest parcel that was not cancelled is the one that matters. */
const lastParcel = (node: ShopOrderNode) => node.fulfillments.filter(f => f.status !== "CANCELLED").sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0] ?? null;

/** A carrier page a customer can open: https, about this parcel, and not one of the addresses the apps leave half written. */
export function parcelLink(url: string | null | undefined, number: string | null | undefined): string | null {
  const link = String(url ?? "").trim(), n = String(number ?? "").trim();
  if (!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}\//i.test(link) || link.length > 400 || /[\s"<>\\]/.test(link)) return null;
  return n.length >= 6 && link.toLowerCase().includes(n.toLowerCase()) ? link : null;
}

export function shopOrderRow(node: ShopOrderNode): ShopOrderRow {
  const source = (node.sourceName ?? "").toLowerCase();
  const attribute = node.customAttributes.find(a => /^(amazon|spartoo) order id$/i.test(a.key))?.value ?? null;
  const country = node.shippingAddress?.countryCodeV2 ?? null;
  const parcel = lastParcel(node);
  return {
    id: node.id, name: node.name, source, market: /^Amazon ([A-Z]{2})$/.exec(node.tags.find(t => /^Amazon [A-Z]{2}$/.test(t)) ?? "")?.[1] ?? country,
    channel_order_id: attribute?.trim() || null, created_at: ms(node.createdAt) ?? 0, updated_at: ms(node.updatedAt) ?? 0, cancelled_at: ms(node.cancelledAt),
    country, total: amount(node.totalPriceSet), refunded: amount(node.totalRefundedSet), refunded_at: ms(node.refunds[0]?.createdAt),
    financial: node.displayFinancialStatus, fulfillment: node.displayFulfillmentStatus,
    shipped_at: ms(parcel?.createdAt), carrier: parcel?.trackingInfo[0]?.company ?? null, tracking: parcel?.trackingInfo[0]?.number ?? null,
    parcel: parcel?.displayStatus ?? null, in_transit_at: ms(parcel?.inTransitAt), delivered_at: ms(parcel?.deliveredAt),
    units: node.lineItems.nodes.reduce((n, l) => n + l.quantity, 0), unlinked_lines: node.lineItems.nodes.filter(l => !l.variant).length,
    lines: JSON.stringify(node.lineItems.nodes.map(l => ({ sku: l.sku, qty: l.quantity, variant: l.variant?.id ?? null }))),
  };
}

const SHOP_COLUMNS = ["id", "name", "source", "market", "channel_order_id", "created_at", "updated_at", "cancelled_at", "country", "total", "refunded", "refunded_at", "financial", "fulfillment",
  "shipped_at", "carrier", "tracking", "parcel", "in_transit_at", "delivered_at", "units", "unlinked_lines", "lines"] as const;
async function saveShopOrders(db: D1Like, rows: readonly ShopOrderRow[], now: number): Promise<void> {
  const statements = jsonChunks(rows).map(chunk => db.prepare(
    `INSERT INTO shop_orders (${SHOP_COLUMNS.join(", ")}, read_at) SELECT ${SHOP_COLUMNS.map(c => `json_extract(value, '$.${c}')`).join(", ")}, ?2 FROM json_each(?1) WHERE true
     ON CONFLICT (id) DO UPDATE SET ${SHOP_COLUMNS.slice(1).map(c => `${c} = excluded.${c}`).join(", ")}, read_at = excluded.read_at`,
  ).bind(chunk, now));
  if (statements.length) await db.batch(statements);
}

async function saveParcelLinks(db: D1Like, nodes: readonly ShopOrderNode[], now: number): Promise<void> {
  const links = nodes.flatMap(n => { const t = lastParcel(n)?.trackingInfo[0], url = parcelLink(t?.url, t?.number); return url ? [{ id: n.id, url }] : []; });
  const statements = jsonChunks(links).map(chunk => db.prepare(
    `INSERT INTO shop_parcel_links (order_id, url, at) SELECT json_extract(value, '$.id'), json_extract(value, '$.url'), ?2 FROM json_each(?1) WHERE true
     ON CONFLICT (order_id) DO UPDATE SET url = excluded.url, at = excluded.at`,
  ).bind(chunk, now));
  if (statements.length) await db.batch(statements);
}

/** Orders of the two marketplaces that changed since the last read (parcel events change the order too). */
export async function syncShopOrders(db: D1Like, query: ShopifyQuery, now: () => number, deadline: number): Promise<{ read: number; complete: boolean }> {
  const cursor = await readState<{ updated_at: number }>(db, "shop_orders");
  const since = cursor ? cursor.updated_at - OVERLAP_MS : now() - FIRST_READ_DAYS * 86_400_000;
  const filter = `(source_name:amazon OR source_name:spartoo) AND updated_at:>='${new Date(since).toISOString()}'`;
  let after: string | null = null, read = 0, last = cursor?.updated_at ?? since, complete = false;
  for (let page = 0; page < MAX_PAGES && now() < deadline; page++) {
    const data: { orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: ShopOrderNode[] } } = await query(ORDERS_QUERY, { first: PAGE, after, query: filter });
    if (!Array.isArray(data.orders?.nodes)) throw new Error("engine_orders_invalid");
    // The search could match other channels in the future: keep only what we asked for.
    const nodes = data.orders.nodes.filter(n => /^(amazon|spartoo)$/i.test(n.sourceName ?? "")), rows = nodes.map(shopOrderRow);
    await saveShopOrders(db, rows, now());
    await saveParcelLinks(db, nodes, now());
    read += rows.length;
    for (const n of data.orders.nodes) last = Math.max(last, ms(n.updatedAt) ?? 0);
    after = data.orders.pageInfo.endCursor;
    if (!data.orders.pageInfo.hasNextPage) { complete = true; break; }
  }
  if (read > 0) await writeState(db, "shop_orders", { updated_at: last }, now());
  return { read, complete };
}

export type ChannelOrderRow = {
  provider: "amazon" | "spartoo"; market: string; order_id: string; status: string; created_at: number | null; modified_at: number | null; total: number | null; country: string | null;
  units: number; lines: string;
};
async function saveChannelOrders(db: D1Like, rows: readonly ChannelOrderRow[], now: number): Promise<void> {
  const columns = ["provider", "market", "order_id", "status", "created_at", "modified_at", "total", "country", "units", "lines"];
  const statements = jsonChunks(rows).map(chunk => db.prepare(
    `INSERT INTO channel_orders (${columns.join(", ")}, first_seen, seen_at) SELECT ${columns.map(c => `json_extract(value, '$.${c}')`).join(", ")}, ?2, ?2 FROM json_each(?1) WHERE true
     ON CONFLICT (provider, order_id) DO UPDATE SET market = excluded.market, status = excluded.status, created_at = COALESCE(excluded.created_at, channel_orders.created_at),
       modified_at = excluded.modified_at, total = COALESCE(excluded.total, channel_orders.total), country = COALESCE(excluded.country, channel_orders.country),
       units = excluded.units, lines = excluded.lines, seen_at = excluded.seen_at`,
  ).bind(chunk, now));
  if (statements.length) await db.batch(statements);
}

/** One call per country: every Spartoo host lists only its own orders. */
export async function syncSpartooOrders(db: D1Like, env: SpartooEnv, fetchImpl: typeof fetch, now: () => number, days = 30): Promise<Record<string, unknown>> {
  if (!spartooConfigured(env)) throw new Error("spartoo_partner_id_missing");
  const out: Record<string, unknown> = {};
  let failed = 0;
  for (const market of Object.keys(SPARTOO_WS_HOSTS) as SpartooMarket[]) {
    try {
      const result = await readSpartooOrders(env, { sinceMs: now() - days * 86_400_000, market }, { fetchImpl });
      if (result.code !== 1) throw new Error(`spartoo_orders_${result.code_text}`);
      const rows: ChannelOrderRow[] = result.orders.filter(o => o.id !== "").map(o => ({
        provider: "spartoo", market, order_id: o.id, status: `${o.status_id ?? "?"}`, created_at: ms(o.purchased_at_iso), modified_at: ms(o.modified_at_iso), total: o.order_total,
        country: o.delivery_country || null, units: o.lines.reduce((n, l) => n + l.quantity, 0),
        lines: JSON.stringify(o.lines.map(l => ({ product: l.reference, variant: l.size_reference, size: l.size, qty: l.quantity, price: l.unit_price }))),
      }));
      await saveChannelOrders(db, rows, now());
      const statuses: Record<string, number> = {};
      for (const o of result.orders) { const k = `${o.status_id ?? "?"} ${o.status_name}`.trim(); statuses[k] = (statuses[k] ?? 0) + 1; }
      out[market] = { orders: rows.length, statuses };
    } catch (error) {
      failed++;
      const message = error instanceof Error ? error.message : "";
      out[market] = { error: /^spartoo_[a-z_0-9-]+$/.test(message) ? message : "spartoo_orders_failed" };
    }
  }
  if (failed === Object.keys(SPARTOO_WS_HOSTS).length) throw new Error(`spartoo_orders_all_hosts_failed:${JSON.stringify(out).slice(0, 160)}`);
  return out;
}

/**
 * All the returns of the account. Every Spartoo site answers with the same full list, whatever the date asked for (seen live
 * on 2026-12-28): one site is enough, the others are only a spare. `market` is the site that answered, not the customer's.
 */
export async function syncSpartooReturns(db: D1Like, env: SpartooEnv, fetchImpl: typeof fetch, now: () => number, days = 120): Promise<Record<string, unknown>> {
  if (!spartooConfigured(env)) throw new Error("spartoo_partner_id_missing");
  const refused: Record<string, string> = {};
  for (const market of Object.keys(SPARTOO_WS_HOSTS) as SpartooMarket[]) {
    try {
      const result = await readSpartooReturns(env, { sinceMs: now() - days * 86_400_000, market }, { fetchImpl });
      if (result.code !== 1) throw new Error(`spartoo_returns_${result.code_text}`);
      const rows = result.returns.map(r => ({ return_id: r.id, order_id: r.order_id, market, status: r.status_id, status_name: r.status_name, reason: r.reason, product: r.name, size: r.size, created_at: ms(r.created_at_iso) }));
      const columns = ["return_id", "order_id", "market", "status", "status_name", "reason", "product", "size", "created_at"];
      const statements = jsonChunks(rows).map(chunk => db.prepare(
        `INSERT INTO spartoo_returns (${columns.join(", ")}, status_at, first_seen, seen_at) SELECT ${columns.map(c => `json_extract(value, '$.${c}')`).join(", ")}, ?2, ?2, ?2 FROM json_each(?1) WHERE true
         ON CONFLICT (return_id) DO UPDATE SET status_at = CASE WHEN spartoo_returns.status IS excluded.status THEN spartoo_returns.status_at ELSE excluded.status_at END,
           market = excluded.market, status = excluded.status, status_name = excluded.status_name, reason = excluded.reason, product = excluded.product, size = excluded.size,
           created_at = COALESCE(excluded.created_at, spartoo_returns.created_at), seen_at = excluded.seen_at`,
      ).bind(chunk, now()));
      if (statements.length) await db.batch(statements);
      const statuses: Record<string, number> = {};
      for (const r of result.returns) { const k = `${r.status_id ?? "?"} ${r.status_name}`.trim(); statuses[k] = (statuses[k] ?? 0) + 1; }
      return { returns: rows.length, statuses, site: market, date_format: result.date_format, ...(Object.keys(refused).length ? { refused } : {}) };
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      refused[market] = /^spartoo_[a-z_0-9-]+$/.test(message) ? message : "spartoo_returns_failed";
    }
  }
  throw new Error(`spartoo_returns_all_hosts_failed:${JSON.stringify(refused).slice(0, 160)}`);
}

const MARKET_BY_ID = new Map(Object.entries(AMAZON_EU_MARKETPLACES).map(([market, id]) => [id as string, market]));
/** Amazon orders shipped by us that changed in the last days, without any buyer data. */
export async function syncAmazonOrders(db: D1Like, env: AmazonCredentials & { AMAZON_SP_API_SELLER_ID?: string }, now: () => number, days = 5, read: typeof readAmazonOrdersPilot = readAmazonOrdersPilot): Promise<Record<string, unknown>> {
  const until = now() - 4 * 60_000;
  const result = await read({ marketplaces: ["IT", "DE", "FR", "ES"], last_updated_after: new Date(until - days * 86_400_000).toISOString(), last_updated_before: new Date(until).toISOString() }, env, now);
  type Item = { seller_sku: string | null; asin: string | null; quantity_ordered: number };
  const orders = result.orders as Array<{ order_id: string; marketplace_id: string; created_at: string; last_updated_at: string; fulfillment_status: string | null; items: Item[] }>;
  const rows: ChannelOrderRow[] = orders.map(o => ({
    provider: "amazon", market: MARKET_BY_ID.get(o.marketplace_id) ?? "?", order_id: o.order_id, status: o.fulfillment_status ?? "?", created_at: ms(o.created_at), modified_at: ms(o.last_updated_at),
    total: null, country: null, units: o.items.reduce((n, i) => n + i.quantity_ordered, 0), lines: JSON.stringify(o.items.map(i => ({ sku: i.seller_sku, asin: i.asin, qty: i.quantity_ordered }))),
  }));
  await saveChannelOrders(db, rows, now());
  const statuses: Record<string, number> = {};
  for (const r of rows) { const k = `${r.market} ${r.status}`; statuses[k] = (statuses[k] ?? 0) + 1; }
  return { orders: rows.length, statuses };
}
