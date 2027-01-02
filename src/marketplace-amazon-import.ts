import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces.js";
import type { AmazonMarket } from "./marketplace-amazon-rules.js";
import type { ShopifyQuery } from "./marketplace-catalog-sync.js";
import { decideWrite, type CutoverEnv } from "./marketplace-cutover.js";
import type { D1Like } from "./marketplace-engine-store.js";
import { claimOrder, closeClaim, safeReason } from "./marketplace-order-claims.js";

/**
 * Amazon orders into Shopify, tracking back to Amazon and Amazon's cancellations into Shopify, with the permissions the
 * account already has: prices, totals and parcels, no buyer and no address. The order takes the stock down and keeps the accounts; the label is made by a
 * tool that has the address. On 39 real orders the total read this way was the same as the one Channable wrote.
 *
 * Nothing is written while the cutover registry says Channable owns the flow: every order is only counted.
 */
export type AmazonWriteDeps = {
  fetchImpl: typeof fetch; now: () => number; token: () => Promise<string>; query: ShopifyQuery;
  createOrder: (input: { order: Record<string, unknown>; options: Record<string, unknown> }) => Promise<{ id: string; name: string }>;
  findOrder: (orderId: string) => Promise<{ id: string; name: string } | null>;
  /** Cancels in Shopify, puts the pieces back and moves no money: Amazon has already given it back. */
  cancelOrder: (input: { orderId: string; note: string }) => Promise<void>;
};
type Money = { amount?: string | number; currencyCode?: string } | null | undefined;
type Breakdown = { type?: string | null; subtotal?: Money };
type FactItem = { id: string | null; sku: string | null; qty: number | null; price?: { unitPrice?: Money } | null; proceeds?: { breakdowns?: Breakdown[] | null } | null };
export type AmazonFacts = { proceeds?: { grandTotal?: Money; breakdowns?: Breakdown[] | null } | null; items?: FactItem[]; parcels?: Array<{ tracking: string | null }>; programs?: string[] };

const cents = (m: Money): number | null => { const n = Math.round(Number(m?.amount) * 100); return m && m.currencyCode === "EUR" && Number.isFinite(n) ? n : null; };
const euro = (n: number) => ({ shopMoney: { amount: (n / 100).toFixed(2), currencyCode: "EUR" } });
const part = (list: Breakdown[] | null | undefined, type: string): number => (list ?? []).filter(b => b.type === type).reduce((n, b) => n + (cents(b.subtotal) ?? 0), 0);

export type AmazonPlan = { ok: true; input: { order: Record<string, unknown>; options: Record<string, unknown> } } | { ok: false; reason: string };

/** One Amazon order -> the Shopify order, in the shape of the ones Channable creates. When the sums do not close, a person looks. */
export function planAmazonOrder(orderId: string, market: AmazonMarket, facts: AmazonFacts, variants: ReadonlyMap<string, string>): AmazonPlan {
  const items = (facts.items ?? []).filter(i => (i.qty ?? 0) > 0);
  if (items.length === 0) return { ok: false, reason: "no_lines" };
  // Anything but goods and carriage (a promotion, a gift wrap) has not been seen yet on this account: not guessed.
  if ((facts.proceeds?.breakdowns ?? []).some(b => b.type !== "ITEM" && b.type !== "SHIPPING")) return { ok: false, reason: "unusual_amounts" };
  const lines: Array<{ variant: string; qty: number; unit: number }> = [];
  for (const i of items) {
    const variant = i.sku ? variants.get(i.sku) : undefined, unit = cents(i.price?.unitPrice);
    if (!variant) return { ok: false, reason: "variant_unknown" };
    if (unit === null || unit <= 0) return { ok: false, reason: "line_price_invalid" };
    lines.push({ variant, qty: i.qty as number, unit });
  }
  const carriage = part(facts.proceeds?.breakdowns, "SHIPPING"), total = cents(facts.proceeds?.grandTotal);
  if (total === null || lines.reduce((n, l) => n + l.unit * l.qty, 0) + carriage !== total) return { ok: false, reason: "total_does_not_add_up" };
  return {
    ok: true,
    input: {
      order: {
        currency: "EUR", sourceName: "amazon", sourceIdentifier: orderId, taxesIncluded: true, financialStatus: "PAID",
        tags: [`Amazon ${market}`], customAttributes: [{ key: "Amazon Order ID", value: orderId }], note: `Amazon order id: ${orderId}`, buyerAcceptsMarketing: false,
        lineItems: lines.map(l => ({ variantId: l.variant, quantity: l.qty, priceSet: euro(l.unit), requiresShipping: true })),
        shippingLines: [{ title: "Standard - STANDARD", code: "Shipment Amazon", source: "amazon", priceSet: euro(carriage) }],
        transactions: [{ kind: "SALE", status: "SUCCESS", gateway: "amazon", amountSet: euro(total) }],
      },
      options: { inventoryBehaviour: "DECREMENT_OBEYING_POLICY", sendReceipt: false, sendFulfillmentReceipt: false },
    },
  };
}

/** The variant of each SKU, asked to Shopify: a product that has just sold out is no longer in our copy of the catalogue. */
export async function variantsBySku(query: ShopifyQuery, skus: readonly string[]): Promise<Map<string, string>> {
  const found = new Map<string, string[]>();
  for (let i = 0; i < skus.length; i += 20) {
    const filter = skus.slice(i, i + 20).map(s => `sku:'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`).join(" OR ");
    const data = await query<{ productVariants: { nodes: Array<{ id: string; sku: string | null }> } }>("query VariantsBySku($query: String!) { productVariants(first: 100, query: $query) { nodes { id sku } } }", { query: filter });
    for (const v of data.productVariants?.nodes ?? []) if (v.sku) found.set(v.sku, [...(found.get(v.sku) ?? []), v.id]);
  }
  // The same SKU on two variants is a doubt about which one to take down: left to a person.
  return new Map([...found].filter(([sku, ids]) => ids.length === 1 && skus.includes(sku)).map(([sku, ids]) => [sku, ids[0]]));
}

export type AmazonImportRun = { waiting: number; would_import: number; imported: string[]; adopted: string[]; refused: Record<string, string> };
const MAX_PER_RUN = 25, DAY = 86_400_000;
/** As long as Channable waits on this account: a label made again in the meantime never reaches Amazon. */
const TRACKING_AFTER_MS = 3 * 3_600_000;

export async function importAmazonOrders(db: D1Like, env: CutoverEnv, deps: AmazonWriteDeps): Promise<AmazonImportRun> {
  const run: AmazonImportRun = { waiting: 0, would_import: 0, imported: [], adopted: [], refused: {} };
  const waiting = (await db.prepare(
    `SELECT f.order_id, f.market, f.facts FROM amazon_order_facts f LEFT JOIN shop_orders s ON s.source = 'amazon' AND s.channel_order_id = f.order_id
     WHERE f.status IN ('UNSHIPPED', 'PARTIALLY_SHIPPED', 'SHIPPED') AND s.id IS NULL AND f.created_at > ?1 ORDER BY f.created_at LIMIT ?2`,
  ).bind(deps.now() - 6 * DAY, MAX_PER_RUN).all<{ order_id: string; market: AmazonMarket; facts: string }>()).results ?? [];
  run.waiting = waiting.length;
  const ours = waiting.filter(w => decideWrite(env, { provider: "amazon", market: w.market, flow: "order_import" }, w.order_id).allowed);
  run.would_import = waiting.length - ours.length;
  if (ours.length === 0) return run;
  const parsed = ours.map(w => ({ ...w, data: JSON.parse(w.facts) as AmazonFacts }));
  const variants = await variantsBySku(deps.query, [...new Set(parsed.flatMap(w => (w.data.items ?? []).map(i => i.sku).filter((s): s is string => !!s)))]);
  for (const w of parsed) {
    if (!await claimOrder(db, "amazon", w.order_id, deps.now())) { run.refused[w.order_id] = "already_claimed_or_given_up"; continue; }
    try {
      const before = await deps.findOrder(w.order_id);
      if (before) { await closeClaim(db, "amazon", w.order_id, "created", "adopted", before.id, deps.now()); run.adopted.push(before.name); continue; }
      const plan = planAmazonOrder(w.order_id, w.market, w.data, variants);
      if (!plan.ok) { run.refused[w.order_id] = plan.reason; await closeClaim(db, "amazon", w.order_id, "failed", plan.reason, null, deps.now()); continue; }
      const created = await deps.createOrder(plan.input);
      await closeClaim(db, "amazon", w.order_id, "created", null, created.id, deps.now());
      run.imported.push(created.name);
    } catch (error) {
      run.refused[w.order_id] = safeReason(error);
      await closeClaim(db, "amazon", w.order_id, "failed", run.refused[w.order_id], null, deps.now());
    }
  }
  return run;
}

// ---------------------------------------------------------------------------
// Cancellations: an order cancelled on Amazon is cancelled in Shopify, as long as nothing has left
// ---------------------------------------------------------------------------
const SHOP_ORDER_STATE = "query MarketplaceOrderState($id: ID!) { order(id: $id) { cancelledAt displayFulfillmentStatus fulfillments { status } } }";
type ShopOrderState = { order: { cancelledAt: string | null; displayFulfillmentStatus: string; fulfillments: Array<{ status: string }> } | null };
const HOUR = 3_600_000, CANCEL_TRIES = 3;

export type AmazonCancelRun = { waiting: number; would_cancel: number; cancelled: string[]; left_to_a_person: string[]; failed: string[] };

export async function cancelAmazonOrders(db: D1Like, env: CutoverEnv, deps: AmazonWriteDeps): Promise<AmazonCancelRun> {
  const run: AmazonCancelRun = { waiting: 0, would_cancel: 0, cancelled: [], left_to_a_person: [], failed: [] };
  const rows = (await db.prepare(
    `SELECT c.order_id, c.market, s.id, s.name, s.shipped_at FROM channel_orders c JOIN shop_orders s ON s.source = 'amazon' AND s.channel_order_id = c.order_id
     WHERE c.provider = 'amazon' AND c.status = 'CANCELLED' AND s.cancelled_at IS NULL AND c.created_at > ?1 ORDER BY c.created_at LIMIT ?2`,
  ).bind(deps.now() - 45 * DAY, MAX_PER_RUN).all<{ order_id: string; market: AmazonMarket; id: string; name: string; shipped_at: number | null }>()).results ?? [];
  run.waiting = rows.length;
  for (const r of rows) {
    if (!decideWrite(env, { provider: "amazon", market: r.market, flow: "cancellation_return" }, r.order_id).allowed) { run.would_cancel++; continue; }
    if (r.shipped_at !== null) { run.left_to_a_person.push(r.name); continue; }
    const tried = await db.prepare("SELECT COUNT(*) AS n, MAX(status = 'ok') AS done, MAX(at) AS last FROM channel_writes WHERE provider = 'amazon' AND order_id = ?1 AND action = 'cancel'")
      .bind(r.order_id).first<{ n: number; done: number | null; last: number | null }>();
    // Done already (our copy of the order is a few minutes behind), asked an hour ago, or refused too often.
    if (tried?.done || (tried?.last ?? 0) > deps.now() - HOUR || (tried?.n ?? 0) >= CANCEL_TRIES) continue;
    let status = "ok";
    try {
      // Shopify is asked again just before: a parcel may have left since the last copy. Anything shipped stays with a person.
      const now = (await deps.query<ShopOrderState>(SHOP_ORDER_STATE, { id: r.id })).order;
      if (!now || now.cancelledAt) continue;
      if (now.displayFulfillmentStatus !== "UNFULFILLED" || now.fulfillments.some(f => f.status !== "CANCELLED")) { run.left_to_a_person.push(r.name); continue; }
      await deps.cancelOrder({ orderId: r.id, note: `Annullato su Amazon (ordine ${r.order_id})` });
    } catch (error) { status = safeReason(error); }
    await db.prepare("INSERT INTO channel_writes (at, provider, market, order_id, action, status) VALUES (?1, 'amazon', ?2, ?3, 'cancel', ?4)").bind(deps.now(), r.market, r.order_id, status).run();
    (status === "ok" ? run.cancelled : run.failed).push(r.name);
  }
  return run;
}

// ---------------------------------------------------------------------------
// Tracking: allowed by the "orders and stock" role, no personal data involved
// ---------------------------------------------------------------------------
/** Carrier codes as Amazon shows them on the orders of this account; anything else goes as "Other" with its name. */
export function amazonCarrier(carrier: string | null, tracking: string): { carrierCode: string; carrierName?: string } {
  const c = carrier ?? "";
  if (/brt|bartolini/i.test(c) || /^179\d{12}$/.test(tracking)) return { carrierCode: "BRT" };
  if (/fedex/i.test(c)) return { carrierCode: "FedEx" };
  if (/ups/i.test(c) || /^1Z[0-9A-Z]{16}$/i.test(tracking)) return { carrierCode: "UPS" };
  if (/dhl/i.test(c)) return { carrierCode: "DHL" };
  if (/gls/i.test(c)) return { carrierCode: "GLS" };
  return { carrierCode: "Other", carrierName: c.replace(/[^A-Za-z0-9 .-]/g, "").slice(0, 40) || "Corriere" };
}

export type AmazonTrackingRun = { waiting: number; would_send: number; sent: string[]; failed: string[] };
export async function sendAmazonTracking(db: D1Like, env: CutoverEnv, deps: AmazonWriteDeps): Promise<AmazonTrackingRun> {
  const run: AmazonTrackingRun = { waiting: 0, would_send: 0, sent: [], failed: [] };
  const rows = (await db.prepare(
    `SELECT f.order_id, f.market, f.facts, s.name, s.tracking, s.carrier, s.shipped_at FROM amazon_order_facts f JOIN shop_orders s ON s.source = 'amazon' AND s.channel_order_id = f.order_id
     WHERE f.status = 'UNSHIPPED' AND s.cancelled_at IS NULL AND s.shipped_at IS NOT NULL AND s.shipped_at <= ?1 AND s.tracking IS NOT NULL ORDER BY s.shipped_at LIMIT ?2`,
  ).bind(deps.now() - TRACKING_AFTER_MS, MAX_PER_RUN).all<{ order_id: string; market: AmazonMarket; facts: string; name: string; tracking: string; carrier: string | null; shipped_at: number }>()).results ?? [];
  run.waiting = rows.length;
  let token: string | null = null;
  const { fetchImpl } = deps;
  for (const r of rows) {
    if (!decideWrite(env, { provider: "amazon", market: r.market, flow: "tracking" }, r.order_id).allowed) { run.would_send++; continue; }
    const items = ((JSON.parse(r.facts) as AmazonFacts).items ?? []).filter(i => i.id && (i.qty ?? 0) > 0);
    let status = "no_lines";
    if (items.length > 0) {
      token ??= await deps.token();
      try {
        const response = await fetchImpl(`https://sellingpartnerapi-eu.amazon.com/orders/v0/orders/${encodeURIComponent(r.order_id)}/shipmentConfirmation`, {
          method: "POST", redirect: "manual", signal: AbortSignal.timeout(20_000), headers: { "x-amz-access-token": token, "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ marketplaceId: AMAZON_EU_MARKETPLACES[r.market], packageDetail: {
            packageReferenceId: "1", ...amazonCarrier(r.carrier, r.tracking), trackingNumber: r.tracking, shipDate: new Date(r.shipped_at).toISOString(),
            orderItems: items.map(i => ({ orderItemId: i.id, quantity: i.qty })),
          } }),
        });
        status = response.status === 204 || response.status === 200 ? "ok" : `http_${response.status}`;
      } catch { status = "no_answer"; }
    }
    await db.prepare("INSERT INTO channel_writes (at, provider, market, order_id, action, status) VALUES (?1, 'amazon', ?2, ?3, 'tracking', ?4)").bind(deps.now(), r.market, r.order_id, status).run();
    if (status === "ok") {
      run.sent.push(r.name);
      await db.prepare("UPDATE amazon_order_facts SET status = 'SHIPPED' WHERE order_id = ?1").bind(r.order_id).run();
    } else run.failed.push(r.name);
  }
  return run;
}
