import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces.js";
import type { AmazonMarket } from "./marketplace-amazon-rules.js";
import type { ShopifyQuery } from "./marketplace-catalog-sync.js";
import { syncAlerts, type D1Like } from "./marketplace-engine-store.js";
import { zeroGuardMode, type CutoverEnv } from "./marketplace-cutover.js";

/**
 * Safety net against selling what does not exist: takes live Amazon offers DOWN to the units Shopify has, which is zero
 * almost every time. It can only lower: it never raises a quantity, never touches prices, texts or the listing itself.
 *
 * Why it exists: listings we created directly are unknown to the current stock writer, and an update it loses is never
 * sent again. Every order for a piece that does not exist becomes a cancellation, and Amazon switches sellers off over 2.5%.
 *
 * Before each write the stock is read again from Shopify and the quantity from Amazon. When in doubt it does nothing.
 */
const API = "https://sellingpartnerapi-eu.amazon.com/listings/2021-08-01/items";
/** More than this in one round looks like a reading problem, not like products selling out: stop and ask a person. */
export const MAX_ZEROES_PER_RUN = 100;
const CATALOGUE_MAX_AGE_MS = 25 * 60_000;
/** A SKU that neither the catalogue nor the search knows is not ours to sell. One hour rules out a product just created. */
const UNKNOWN_AFTER_MS = 60 * 60_000;
const SKU_CHUNK = 25;

type Candidate = { market: AmazonMarket; sku: string; qty: number; reason: string | null; problem_since: number | null };
type Task = Candidate & { target: number; kind: "zero_guard" | "zero_unknown_sku" | "lower_guard" };
type StockNode = { sku: string | null; inventoryQuantity: number | null; product: { status: string; publishedAt: string | null } | null };
const STOCK_QUERY = `
  query ZeroGuardStock($first: Int!, $query: String!) {
    productVariants(first: $first, query: $query) { pageInfo { hasNextPage } nodes { sku inventoryQuantity product { status publishedAt } } }
  }`;

/** Units Shopify can sell right now (Infinity when it does not count them), or why there is no number to trust. */
export type StockAnswer = number | "unknown_sku" | "unsure";
export async function readStock(query: ShopifyQuery, skus: readonly string[]): Promise<Map<string, StockAnswer>> {
  const stock = new Map<string, StockAnswer>(skus.map(s => [s, "unknown_sku"]));
  for (let i = 0; i < skus.length; i += SKU_CHUNK) {
    const chunk = skus.slice(i, i + SKU_CHUNK);
    const filter = chunk.map(s => `sku:'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`).join(" OR ");
    const data = await query<{ productVariants: { pageInfo: { hasNextPage: boolean }; nodes: StockNode[] } }>(STOCK_QUERY, { first: 100, query: filter });
    if (!Array.isArray(data.productVariants?.nodes)) throw new Error("zero_guard_stock_invalid");
    if (data.productVariants.pageInfo.hasNextPage) { for (const sku of chunk) stock.set(sku, "unsure"); continue; } // an incomplete answer proves nothing
    for (const node of data.productVariants.nodes) {
      if (!node.sku || !stock.has(node.sku)) continue; // the search also returns similar SKUs
      const units = node.product?.status !== "ACTIVE" ? 0 : node.inventoryQuantity === null ? Infinity : Math.max(0, Math.floor(node.inventoryQuantity));
      const twin = stock.get(node.sku);
      stock.set(node.sku, typeof twin === "number" ? Math.max(twin, units) : units); // two variants with one SKU: the larger stock counts, as today
    }
  }
  return stock;
}

/** "gone": Amazon has no such offer any more. The current writer deletes sold out offers, and the hourly report shows them a while longer. */
type Live = { quantity: number; productType: string } | "gone" | null;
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
  if (status === 404) return "gone";
  if (status !== 200) throw new Error(`amazon_listing_http_${status}`);
  const summary = (body.summaries as Array<{ marketplaceId?: string; productType?: string }> | undefined)?.find(s => s.marketplaceId === id);
  const own = (body.fulfillmentAvailability as Array<{ fulfillmentChannelCode?: string; quantity?: number }> | undefined)?.find(f => f.fulfillmentChannelCode === "DEFAULT");
  if (!summary?.productType || typeof own?.quantity !== "number") return null;
  return { quantity: own.quantity, productType: summary.productType };
}

export type ZeroGuardRun = {
  mode: "off" | "plan" | "on"; candidates: number; to_zero: number; to_lower: number; zeroed: number; lowered: number;
  already_right: number; restocked: number; unknown: string[]; failed: number; stopped: string | null;
};

export async function runZeroGuard(
  db: D1Like, env: CutoverEnv & { AMAZON_SP_API_SELLER_ID?: string },
  deps: { query: ShopifyQuery; token: () => Promise<string>; fetchImpl: typeof fetch; now: () => number; sleep: (ms: number) => Promise<void>; deadline: number; sweptAt: number },
): Promise<ZeroGuardRun> {
  const mode = zeroGuardMode(env), started = deps.now(), fetchImpl = deps.fetchImpl;
  const run: ZeroGuardRun = { mode, candidates: 0, to_zero: 0, to_lower: 0, zeroed: 0, lowered: 0, already_right: 0, restocked: 0, unknown: [], failed: 0, stopped: null };
  if (mode === "off") return run;
  if (started - deps.sweptAt > CATALOGUE_MAX_AGE_MS) return { ...run, stopped: "catalogue_not_fresh" };
  // SKUs set aside by a rule still have stock and are not this net's business, except the one sold as another product.
  const candidates = ((await db.prepare(
    `SELECT market, sku, qty, reason, problem_since FROM amazon_listings WHERE LOWER(status) = 'active' AND qty > 0
     AND (problem = 'too_many' OR (problem = 'sells_without_stock' AND reason IN ('not_for_sale_on_shopify', 'no_stock', 'sku_blocked'))) ORDER BY problem, market, sku`,
  ).all<Candidate>()).results ?? []);
  run.candidates = candidates.length;
  if (candidates.length === 0) { await syncAlerts(db, ["zero_guard"], [], started); return run; }
  const stock = await readStock(deps.query, [...new Set(candidates.map(c => c.sku))]);
  const todo: Task[] = [], unknown = new Set<string>();
  for (const c of candidates) {
    const units = stock.get(c.sku);
    if (c.reason === "sku_blocked") todo.push({ ...c, target: 0, kind: "zero_guard" });
    else if (typeof units === "number") {
      if (units >= c.qty) run.restocked++;
      else todo.push({ ...c, target: units, kind: units === 0 ? "zero_guard" : "lower_guard" });
    } else if (units === "unknown_sku" && c.reason === "not_for_sale_on_shopify" && c.problem_since !== null && started - c.problem_since >= UNKNOWN_AFTER_MS) todo.push({ ...c, target: 0, kind: "zero_unknown_sku" });
    else unknown.add(c.sku);
  }
  run.unknown = [...unknown];
  run.to_zero = todo.filter(t => t.target === 0).length;
  run.to_lower = todo.length - run.to_zero;
  if (run.to_zero > MAX_ZEROES_PER_RUN || run.to_lower > MAX_ZEROES_PER_RUN) run.stopped = "too_many_at_once";
  const seller = env.AMAZON_SP_API_SELLER_ID ?? "";
  if (!run.stopped && mode === "on") {
    if (!/^[A-Z0-9]{8,30}$/.test(seller)) throw new Error("amazon_seller_missing");
    const token = await deps.token();
    for (const item of todo) {
      if (deps.now() >= deps.deadline) { run.stopped = "time_over"; break; }
      let live: Live = null, status = "", submission: string | null = null;
      try {
        live = await readLive(seller, item, token, fetchImpl);
        if (!live) status = "not_readable";
        else if (live === "gone") status = "gone";
        else if (live.quantity <= item.target) status = "already_right"; // never a write that raises
        else {
          const result = await call(`${API}/${encodeURIComponent(seller)}/${encodeURIComponent(item.sku)}?marketplaceIds=${AMAZON_EU_MARKETPLACES[item.market]}`, token, fetchImpl, {
            method: "PATCH", body: JSON.stringify({ productType: live.productType, patches: [{ op: "replace", path: "/attributes/fulfillment_availability", value: [{ fulfillment_channel_code: "DEFAULT", quantity: item.target }] }] }),
          });
          submission = typeof result.body.submissionId === "string" ? result.body.submissionId : null;
          status = result.status === 200 && result.body.status === "ACCEPTED" ? "accepted" : `refused_${result.status}_${String(result.body.status ?? "").slice(0, 20)}`;
        }
      } catch (error) { status = error instanceof Error ? error.message.slice(0, 60) : "failed"; }
      if (status === "accepted") { if (item.target === 0) run.zeroed++; else run.lowered++; }
      else if (status === "already_right" || status === "gone") run.already_right++;
      else run.failed++;
      const done = status === "accepted" || status === "already_right" || status === "gone", had = live === "gone" ? 0 : live?.quantity ?? null;
      await db.batch([
        db.prepare("INSERT INTO amazon_writes (at, market, sku, kind, from_qty, to_qty, status, submission_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)").bind(deps.now(), item.market, item.sku, item.kind, had ?? item.qty, item.target, status, submission),
        ...(done ? [db.prepare("UPDATE amazon_listings SET qty = ?3, problem = NULL, problem_since = NULL WHERE market = ?1 AND sku = ?2").bind(item.market, item.sku, Math.min(item.target, had ?? item.target))] : []),
      ]);
      if (run.failed >= 5 && run.zeroed + run.lowered === 0) { run.stopped = "amazon_refuses"; break; }
      await deps.sleep(250); // Amazon allows five requests a second
    }
  }
  const problem = run.stopped !== null && run.stopped !== "time_over";
  await syncAlerts(db, ["zero_guard"], problem || run.failed > 0 ? [{
    key: "zero_guard", kind: "zero_guard", severity: problem ? "high" : "medium",
    title: problem ? `Protezione Amazon ferma (${run.stopped}): ${run.to_zero} offerte senza stock ancora in vendita` : `Protezione Amazon: ${run.failed} offerte non corrette`,
    detail: { ...run },
  }] : [], deps.now());
  return run;
}
