import { saveReport, type D1Like } from "./marketplace-engine-store.js";
import { downloadListings, findListingReport, requestListingReport } from "./marketplace-amazon-report.js";
import { listingProblem, wantedOffers, type AmazonMarket, type ListingProblem, type ListingRow, type OfferSource, type WantedOffer, offersPlan, type OffersPlan } from "./marketplace-amazon-rules.js";
import { jsonChunks } from "./marketplace-catalog-sync.js";

/**
 * Compares every live Amazon offer of a market with what Shopify says it should be, and keeps the result in the private
 * database. Read-only: whoever writes on Amazon today keeps writing, this shows what is wrong and what we would send.
 */
type SourceRow = {
  id: string; sku: string | null; barcode: string | null; qty: number; price: string | null; compare_at: string | null;
  vendor: string | null; season_handle: string | null; season_name: string | null; published_at: string | null;
};
export async function loadOfferSources(db: D1Like): Promise<OfferSource[]> {
  const rows = (await db.prepare(
    `SELECT v.id, v.sku, v.barcode, v.qty, v.price, v.compare_at, p.vendor, p.season_handle, p.season_name, p.published_at
     FROM variants v JOIN products p ON p.id = v.product_id ORDER BY v.id`,
  ).all<SourceRow>()).results ?? [];
  return rows.map(r => ({
    variantId: r.id, sku: r.sku, barcode: r.barcode, qty: r.qty, price: r.price, compareAt: r.compare_at, vendor: r.vendor ?? "",
    seasonHandle: r.season_handle, seasonName: r.season_name, published: r.published_at !== null,
  }));
}

export type StoredListing = {
  sku: string; asin: string | null; status: string | null; channel: string | null; price: number | null; qty: number | null;
  want_price: number | null; want_qty: number; reason: string | null; vendor: string | null; problem: ListingProblem;
};
export function compareListings(listings: readonly ListingRow[], offers: ReadonlyMap<string, WantedOffer>): StoredListing[] {
  const out: StoredListing[] = [], seen = new Set<string>();
  for (const l of listings) {
    if (seen.has(l.sku)) continue;
    seen.add(l.sku);
    const want = offers.get(l.sku) ?? null;
    out.push({
      sku: l.sku, asin: l.asin || null, status: l.status || null, channel: l.channel || null, price: l.price, qty: l.qty,
      want_price: want?.price?.price ?? null, want_qty: want?.qty ?? 0, reason: want ? want.reason : "not_for_sale_on_shopify", vendor: want?.vendor ?? null,
      problem: listingProblem(l, want),
    });
  }
  for (const [sku, want] of offers) if (!seen.has(sku) && want.qty > 0)
    out.push({ sku, asin: null, status: null, channel: null, price: null, qty: null, want_price: want.price?.price ?? null, want_qty: want.qty, reason: null, vendor: want.vendor, problem: "missing" });
  return out;
}

/** Replaces the picture of a market. A difference keeps the time it was first seen until it changes or disappears. */
const LISTING_FIELDS = ["asin", "status", "channel", "price", "qty", "want_price", "want_qty", "reason", "vendor", "problem"] as const;
/** Only what changed is written: a market has up to 20,000 rows and almost all of them are the same an hour later. */
export async function storeListings(db: D1Like, market: AmazonMarket, rows: readonly StoredListing[], now: number): Promise<void> {
  const statements = jsonChunks(rows).map(chunk => db.prepare(
    `INSERT INTO amazon_listings (market, sku, ${LISTING_FIELDS.join(", ")}, problem_since, seen_at)
     SELECT ?2, json_extract(value, '$.sku'), ${LISTING_FIELDS.map(f => `json_extract(value, '$.${f}')`).join(", ")}, CASE WHEN json_extract(value, '$.problem') IS NULL THEN NULL ELSE ?3 END, ?3 FROM json_each(?1) WHERE true
     ON CONFLICT (market, sku) DO UPDATE SET ${LISTING_FIELDS.filter(f => f !== "problem").map(f => `${f} = excluded.${f}`).join(", ")}, seen_at = excluded.seen_at,
       problem_since = CASE WHEN excluded.problem IS NULL THEN NULL WHEN amazon_listings.problem = excluded.problem THEN amazon_listings.problem_since ELSE excluded.problem_since END,
       problem = excluded.problem
     WHERE ${LISTING_FIELDS.map(f => `amazon_listings.${f} IS NOT excluded.${f}`).join(" OR ")}`,
  ).bind(chunk, market, now));
  // Rows Amazon no longer lists and Shopify no longer wants.
  statements.push(db.prepare("DELETE FROM amazon_listings WHERE market = ?1 AND sku NOT IN (SELECT value FROM json_each(?2))").bind(market, JSON.stringify(rows.map(r => r.sku))));
  await db.batch(statements);
}

export type MarketRun = { market: AmazonMarket; report_created_at: number | null; listings: number; counts: Record<string, number>; note: string | null; plan?: OffersPlan };
const REPORT_MAX_AGE_MS = 3 * 3_600_000;

export async function checkAmazonMarket(db: D1Like, market: AmazonMarket, token: string, fetchImpl: typeof fetch, now: () => number): Promise<MarketRun> {
  const { latest, preparing } = await findListingReport(token, market, fetchImpl);
  let note: string | null = null;
  if (!latest || now() - latest.created_at > REPORT_MAX_AGE_MS) {
    // Channable asks for these reports today; once it stops, we have to ask ourselves.
    if (!preparing) await requestListingReport(token, market, fetchImpl);
    note = preparing ? "newer_report_in_preparation" : "newer_report_requested";
  }
  if (!latest) return { market, report_created_at: null, listings: 0, counts: {}, note };
  const listings = await downloadListings(token, latest.document_id, fetchImpl);
  if (listings.length === 0) throw new Error("amazon_report_without_listings");
  const { offers, duplicated, withoutSku } = wantedOffers(await loadOfferSources(db));
  if (offers.size === 0) throw new Error("engine_catalogue_empty");
  const rows = compareListings(listings, offers), at = now();
  await storeListings(db, market, rows, at);
  const counts: Record<string, number> = { ok: 0 }, byVendor: Record<string, Record<string, number>> = {};
  for (const r of rows) {
    const key = r.problem ?? "ok";
    counts[key] = (counts[key] ?? 0) + 1;
    if (r.problem) { const v = (byVendor[r.vendor ?? "not_on_shopify"] ??= {}); v[r.problem] = (v[r.problem] ?? 0) + 1; }
  }
  const dryRun = offersPlan(rows, offers);
  const run: MarketRun = { market, report_created_at: latest.created_at, listings: listings.length, counts, note, plan: dryRun.plan };
  await saveReport(db, `amazon_${market}`, {
    ...run, active: listings.filter(l => /^active$/i.test(l.status)).length, sellable_on_shopify: [...offers.values()].filter(o => o.qty > 0).length,
    duplicated_skus: [...new Set(duplicated)].slice(0, 100), variants_without_sku: withoutSku, by_vendor: byVendor, plan_detail: dryRun.detail,
  }, at);
  return run;
}
