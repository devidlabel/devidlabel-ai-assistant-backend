import { findListingReport, HIDDEN_TYPE, openReport, readHidden, requestListingReport, type HiddenRow } from "./marketplace-amazon-report.js";
import { AMAZON_MARKETS, type AmazonMarket } from "./marketplace-amazon-rules.js";
import { jsonChunks } from "./marketplace-catalog-sync.js";
import { lastReport, saveReport, type D1Like } from "./marketplace-engine-store.js";

/**
 * Offers that are on sale and that nobody sees: Amazon leaves their page out of the search until something on it is put
 * right, most often the main picture. Its listings report calls them active all the same, so this one is asked for apart.
 * Read-only: it asks for the report, keeps the offers with stock, the reason Amazon gives for each and since when it is
 * that one: once the picture is there, Amazon may come up with the colour.
 */
const ASK_AGAIN_MS = 6 * 3_600_000;
type Kept = { report_created_at: number; hidden: number; with_stock: number; reasons: Record<string, number> };
export type HiddenRun = Record<string, { report_created_at: number | null; with_stock: number | null; note: string | null }>;

/** The reason in a few words: Amazon's sentence up to the first full stop. */
const inShort = (r: HiddenRow): string => (r.issue || r.reason || "?").split(/[.:](?:\s|$)/)[0].slice(0, 90);

export async function readHiddenOffers(db: D1Like, token: string, fetchImpl: typeof fetch, now: () => number): Promise<HiddenRun> {
  const run: HiddenRun = {};
  for (const market of AMAZON_MARKETS) run[market] = await one(db, market, token, fetchImpl, now);
  return run;
}

async function one(db: D1Like, market: AmazonMarket, token: string, fetchImpl: typeof fetch, now: () => number): Promise<HiddenRun[string]> {
  const kind = `amazon_hidden_${market}`, before = (await lastReport<Kept>(db, kind))?.summary ?? null;
  const { latest, preparing, cancelled_at } = await findListingReport(token, market, fetchImpl, HIDDEN_TYPE);
  // Amazon cancels the report when there is nothing to put in it.
  const none = cancelled_at !== null && cancelled_at > (latest?.created_at ?? 0), newest = none ? cancelled_at : latest?.created_at ?? null;
  let note: string | null = null;
  if (newest === null || now() - newest > ASK_AGAIN_MS) {
    if (!preparing) await requestListingReport(token, market, fetchImpl, HIDDEN_TYPE);
    note = preparing ? "in_preparation" : "requested";
  }
  if (newest === null || newest === before?.report_created_at) return { report_created_at: newest, with_stock: before?.with_stock ?? null, note };
  const all = none ? [] : await readHidden(await openReport(token, latest!.document_id, fetchImpl)), at = now();
  const wanted = new Set(((await db.prepare("SELECT sku FROM amazon_listings WHERE market = ?1 AND want_qty > 0 AND COALESCE(problem, '') NOT IN ('missing', 'not_active')").bind(market).all<{ sku: string }>()).results ?? []).map(r => r.sku));
  // An offer can be on the list more than once, for a reason each time: they are kept together.
  const mine = all.filter(r => wanted.has(r.sku)), bySku = new Map<string, HiddenRow>();
  for (const r of mine) { const kept = bySku.get(r.sku); bySku.set(r.sku, !kept ? r : kept.issue.includes(r.issue) ? kept : { ...kept, issue: `${kept.issue} | ${r.issue}`.slice(0, 900) }); }
  const rows = [...bySku.values()];
  await db.batch([
    db.prepare("DELETE FROM amazon_hidden WHERE market = ?1 AND sku NOT IN (SELECT value FROM json_each(?2))").bind(market, JSON.stringify(rows.map(r => r.sku))),
    ...jsonChunks(rows).map(chunk => db.prepare(
      `INSERT INTO amazon_hidden (market, sku, asin, reason, issue, since) SELECT ?2, json_extract(value, '$.sku'), json_extract(value, '$.asin'), json_extract(value, '$.reason'), json_extract(value, '$.issue'), ?3 FROM json_each(?1) WHERE true
       ON CONFLICT (market, sku) DO UPDATE SET asin = excluded.asin, reason = excluded.reason, issue = excluded.issue, since = CASE WHEN amazon_hidden.issue IS NOT excluded.issue THEN excluded.since ELSE amazon_hidden.since END`).bind(chunk, market, at)),
  ]);
  const reasons: Record<string, number> = {};
  for (const r of mine) reasons[inShort(r)] = (reasons[inShort(r)] ?? 0) + 1;
  await saveReport(db, kind, { report_created_at: newest, hidden: all.length, with_stock: rows.length, reasons } satisfies Kept, at);
  return { report_created_at: newest, with_stock: rows.length, note };
}
