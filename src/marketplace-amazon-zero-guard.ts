import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces.js";
import type { AmazonMarket } from "./marketplace-amazon-rules.js";
import type { ShopifyQuery } from "./marketplace-catalog-sync.js";
import { syncAlerts, type D1Like } from "./marketplace-engine-store.js";
import { zeroGuardMode, type CutoverEnv } from "./marketplace-cutover.js";

/**
 * Safety net against selling what does not exist: takes to ZERO the quantity of live Amazon offers whose stock in
 * Shopify is zero. It can only do that. It never raises a quantity, never touches prices, texts or the listing itself.
 *
 * Why it exists: listings we created directly are unknown to the current stock writer, so when the product sells out
 * nobody tells Amazon. Every order on such an offer becomes a cancellation, and Amazon switches sellers off over 2.5%.
 *
 * Before each write the stock is read again from Shopify and the quantity from Amazon. When in doubt it does nothing.
 */
const API = "https://sellingpartnerapi-eu.amazon.com/listings/2021-08-01/items";
/** More than this in one round looks like a reading problem, not like products selling out: stop and ask a person. */
export const MAX_ZEROES_PER_RUN = 80;
const CATALOGUE_MAX_AGE_MS = 25 * 60_000;
const SKU_CHUNK = 25;

type Candidate = { market: AmazonMarket; sku: string; qty: number };
type StockNode = { sku: string | null; inventoryQuantity: number | null; product: { status: string; publishedAt: string | null } | null };
const STOCK_QUERY = `
  query ZeroGuardStock($first: Int!, $query: String!) {
    productVariants(first: $first, query: $query) { pageInfo { hasNextPage } nodes { sku inventoryQuantity product { status publishedAt } } }
  }`;

/** What Shopify says right now about each SKU: no stock, in stock, or not known at all. */
export async function readStockState(query: ShopifyQuery, skus: readonly string[]): Promise<Map<string, "empty" | "in_stock" | "unknown">> {
  const state = new Map<string, "empty" | "in_stock" | "unknown">(skus.map(s => [s, "unknown"]));
  for (let i = 0; i < skus.length; i += SKU_CHUNK) {
    const chunk = skus.slice(i, i + SKU_CHUNK);
    const filter = chunk.map(s => `sku:'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`).join(" OR ");
    const data = await query<{ productVariants: { pageInfo: { hasNextPage: boolean }; nodes: StockNode[] } }>(STOCK_QUERY, { first: 100, query: filter });
    if (!Array.isArray(data.productVariants?.nodes)) throw new Error("zero_guard_stock_invalid");
    if (data.productVariants.pageInfo.hasNextPage) continue; // too many matches to be sure: this group stays unknown
    for (const node of data.productVariants.nodes) {
      if (!node.sku || !state.has(node.sku)) continue; // the search also returns similar SKUs
      const available = (node.inventoryQuantity ?? 1) > 0 && node.product?.status === "ACTIVE";
      if (available) state.set(node.sku, "in_stock");
      else if (state.get(node.sku) === "unknown") state.set(node.sku, "empty");
    }
  }
  return state;
}

type Live = { quantity: number; productType: string } | null;
async function call(url: string, token: string, fetchImpl: typeof fetch, init: RequestInit = {}): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetchImpl(url, {
    ...init, redirect: "manual", signal: AbortSignal.timeout(20_000),
    headers: { "x-amz-access-token": token, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}) },
  });
  let body: Record<string, unknown> = {};
  try { body = await response.json() as Record<string, unknown>; } catch { /* status is enough */ }
  return { status: response.status, body };
}

async function readLive(seller: string, item: Candidate, token: string, fetchImpl: typeof fetch): Promise<Live> {
  const id = AMAZON_EU_MARKETPLACES[item.market];
  const { status, body } = await call(`${API}/${encodeURIComponent(seller)}/${encodeURIComponent(item.sku)}?marketplaceIds=${id}&includedData=summaries,fulfillmentAvailability`, token, fetchImpl);
  if (status !== 200) throw new Error(`amazon_listing_http_${status}`);
  const summary = (body.summaries as Array<{ marketplaceId?: string; productType?: string }> | undefined)?.find(s => s.marketplaceId === id);
  const own = (body.fulfillmentAvailability as Array<{ fulfillmentChannelCode?: string; quantity?: number }> | undefined)?.find(f => f.fulfillmentChannelCode === "DEFAULT");
  if (!summary?.productType || typeof own?.quantity !== "number") return null;
  return { quantity: own.quantity, productType: summary.productType };
}

export type ZeroGuardRun = { mode: "off" | "plan" | "on"; candidates: number; planned: number; zeroed: number; already_zero: number; restocked: number; unknown: string[]; failed: number; stopped: string | null };

export async function runZeroGuard(
  db: D1Like, env: CutoverEnv & { AMAZON_SP_API_SELLER_ID?: string },
  deps: { query: ShopifyQuery; token: () => Promise<string>; fetchImpl: typeof fetch; now: () => number; sleep: (ms: number) => Promise<void>; deadline: number; sweptAt: number },
): Promise<ZeroGuardRun> {
  const mode = zeroGuardMode(env), started = deps.now();
  const run: ZeroGuardRun = { mode, candidates: 0, planned: 0, zeroed: 0, already_zero: 0, restocked: 0, unknown: [], failed: 0, stopped: null };
  if (mode === "off") return run;
  if (started - deps.sweptAt > CATALOGUE_MAX_AGE_MS) return { ...run, stopped: "catalogue_not_fresh" };
  // Only offers with nothing to sell in Shopify. SKUs set aside by a rule still have stock and are not this net's business.
  const candidates = ((await db.prepare(
    `SELECT market, sku, qty FROM amazon_listings WHERE problem = 'sells_without_stock' AND LOWER(status) = 'active' AND qty > 0 AND reason IN ('not_for_sale_on_shopify', 'no_stock') ORDER BY market, sku`,
  ).all<Candidate>()).results ?? []);
  run.candidates = candidates.length;
  if (candidates.length === 0) { await syncAlerts(db, ["zero_guard"], [], started); return run; }
  const state = await readStockState(deps.query, [...new Set(candidates.map(c => c.sku))]);
  run.unknown = [...new Set(candidates.filter(c => state.get(c.sku) === "unknown").map(c => c.sku))];
  run.restocked = candidates.filter(c => state.get(c.sku) === "in_stock").length;
  const todo = candidates.filter(c => state.get(c.sku) === "empty");
  run.planned = todo.length;
  if (todo.length > MAX_ZEROES_PER_RUN) run.stopped = "too_many_at_once";
  const seller = env.AMAZON_SP_API_SELLER_ID ?? "";
  if (!run.stopped && mode === "on") {
    if (!/^[A-Z0-9]{8,30}$/.test(seller)) throw new Error("amazon_seller_missing");
    const token = await deps.token();
    for (const item of todo) {
      if (deps.now() >= deps.deadline) { run.stopped = "time_over"; break; }
      let live: Live = null, status = "", submission: string | null = null;
      try {
        live = await readLive(seller, item, token, deps.fetchImpl);
        if (!live) status = "not_readable";
        else if (live.quantity <= 0) status = "already_zero";
        else {
          const result = await call(`${API}/${encodeURIComponent(seller)}/${encodeURIComponent(item.sku)}?marketplaceIds=${AMAZON_EU_MARKETPLACES[item.market]}`, token, deps.fetchImpl, {
            method: "PATCH", body: JSON.stringify({ productType: live.productType, patches: [{ op: "replace", path: "/attributes/fulfillment_availability", value: [{ fulfillment_channel_code: "DEFAULT", quantity: 0 }] }] }),
          });
          submission = typeof result.body.submissionId === "string" ? result.body.submissionId : null;
          status = result.status === 200 && result.body.status === "ACCEPTED" ? "accepted" : `refused_${result.status}_${String(result.body.status ?? "").slice(0, 20)}`;
        }
      } catch (error) { status = error instanceof Error ? error.message.slice(0, 60) : "failed"; }
      if (status === "accepted") run.zeroed++;
      else if (status === "already_zero") run.already_zero++;
      else run.failed++;
      const done = status === "accepted" || status === "already_zero";
      await db.batch([
        db.prepare("INSERT INTO amazon_writes (at, market, sku, kind, from_qty, to_qty, status, submission_id) VALUES (?1, ?2, ?3, 'zero_guard', ?4, 0, ?5, ?6)").bind(deps.now(), item.market, item.sku, live?.quantity ?? item.qty, status, submission),
        ...(done ? [db.prepare("UPDATE amazon_listings SET qty = 0, problem = NULL, problem_since = NULL WHERE market = ?1 AND sku = ?2").bind(item.market, item.sku)] : []),
      ]);
      if (run.failed >= 5 && run.zeroed === 0) { run.stopped = "amazon_refuses"; break; }
      await deps.sleep(250); // Amazon allows five requests a second
    }
  }
  const problem = run.stopped !== null && run.stopped !== "time_over";
  await syncAlerts(db, ["zero_guard"], problem || run.failed > 0 || run.unknown.length > 0 ? [{
    key: "zero_guard", kind: "zero_guard", severity: problem ? "high" : "medium",
    title: problem ? `Protezione Amazon ferma (${run.stopped}): ${run.planned} offerte senza stock ancora in vendita` : `Protezione Amazon: ${run.failed} offerte non azzerate, ${run.unknown.length} SKU sconosciuti a Shopify`,
    detail: { ...run },
  }] : [], deps.now());
  return run;
}
