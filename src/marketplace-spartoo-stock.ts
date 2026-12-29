import { decideWrite } from "./marketplace-cutover.js";
import { jsonChunks } from "./marketplace-catalog-sync.js";
import { writeState, type D1Like } from "./marketplace-engine-store.js";
import type { FeedItem } from "./marketplace-spartoo-feed.js";
import { buildStockBatchXml, chunkStockBatch, parseStockBatchResponse, writeSpartoo, type SpartooEnv, type SpartooStockProduct } from "./marketplace-spartoo.js";

/**
 * Stock changes sent to Spartoo between two readings of the feed. Spartoo reads the feed about once an hour by day and
 * not at all for a few hours at night: without this, what sells elsewhere stays on sale there.
 */
export type SentRow = { variant_id: string; product_id: string; qty: number };

/** Remembers which sizes the published feed contains and with how many pieces. New sizes enter with the feed's own number. */
export async function rememberFeedSizes(db: D1Like, items: Iterable<Pick<FeedItem, "reference" | "sizes">>, now: number): Promise<void> {
  const rows: SentRow[] = [];
  for (const item of items) for (const size of item.sizes) rows.push({ variant_id: size.reference, product_id: item.reference, qty: size.quantity });
  const statements = jsonChunks(rows).map(chunk => db.prepare(
    `INSERT INTO spartoo_stock (variant_id, product_id, qty, sent_at)
     SELECT json_extract(value, '$.variant_id'), json_extract(value, '$.product_id'), json_extract(value, '$.qty'), ?2 FROM json_each(?1) WHERE true
     ON CONFLICT (variant_id) DO NOTHING`,
  ).bind(chunk, now));
  if (statements.length) await db.batch(statements);
}

/** Sizes whose stock in the shop is no longer the one Spartoo was last told. A size that left the catalogue has zero. */
export async function stockChanges(db: D1Like): Promise<SentRow[]> {
  return (await db.prepare(
    `SELECT s.variant_id, s.product_id, COALESCE(v.qty, 0) AS qty FROM spartoo_stock s LEFT JOIN variants v ON v.id = 'gid://shopify/ProductVariant/' || s.variant_id
     WHERE COALESCE(v.qty, 0) <> s.qty ORDER BY s.product_id, s.variant_id`,
  ).all<SentRow>()).results ?? [];
}

export type StockRun = { changes: number; would_send: number; sent: number; refused: Record<string, number>; calls: number };
const MAX_CALLS = 2; // Spartoo allows about eleven an hour for our catalogue; the engine runs six times an hour

/** The start of a reply, without the partner id or anything that looks like a key. */
function replyExcerpt(body: string, secret: string | undefined): string {
  const key = (secret ?? "").trim();
  const clean = key ? body.split(key).join("<partner>") : body;
  return clean.replace(/\s+/g, " ").trim().replace(/[A-Za-z0-9_-]{20,}/g, "<id>").slice(0, 180) || "empty";
}

export async function pushSpartooStock(db: D1Like, env: SpartooEnv, fetchImpl: typeof fetch, now: () => number): Promise<StockRun> {
  const changes = await stockChanges(db), run: StockRun = { changes: changes.length, would_send: 0, sent: 0, refused: {}, calls: 0 };
  const allowed = changes.filter(c => decideWrite(env, { provider: "spartoo", market: "IT", flow: "stock" }, c.variant_id).allowed);
  run.would_send = changes.length - allowed.length;
  if (allowed.length === 0) return run;
  const products = new Map<string, SpartooStockProduct & { sizes: Array<{ size_reference: string; quantity: number }> }>();
  for (const c of allowed) {
    const product = products.get(c.product_id) ?? products.set(c.product_id, { reference_partenaire: c.product_id, sizes: [] }).get(c.product_id)!;
    product.sizes.push({ size_reference: c.variant_id, quantity: c.qty });
  }
  for (const chunk of chunkStockBatch([...products.values()]).slice(0, MAX_CALLS)) {
    run.calls++;
    const raw = await writeSpartoo(env, "maj_stock_batch", { xml: buildStockBatchXml(chunk) }, { flow: "stock", item: chunk[0].sizes[0].size_reference }, { fetchImpl });
    if (raw.http !== 200) throw new Error(`spartoo_stock_http_${raw.http}`);
    let reply: ReturnType<typeof parseStockBatchResponse>;
    // A reply in an unknown shape marks nothing as sent: its beginning is kept with the error, to read what Spartoo said.
    try { reply = parseStockBatchResponse(raw.body); }
    catch { throw new Error(`spartoo_stock_reply_unreadable ${replyExcerpt(raw.body, env.SPARTOO_PARTNER_ID)}`); }
    if (reply.top_code !== null && reply.top_code !== 1) throw new Error(`spartoo_stock_code_${reply.top_code}`);
    for (const [code, n] of Object.entries(reply.by_code)) if (code !== "ok" && code !== "stock_identical") run.refused[code] = (run.refused[code] ?? 0) + n;
    if (reply.unread) await writeState(db, "spartoo_stock_unread", { sample: reply.unread, sizes: reply.by_code.unparsed ?? 0 }, now());
    // Told once: a size Spartoo does not know (not validated yet) is not repeated at every round, the feed carries it.
    const rows = chunk.flatMap(p => p.sizes.map(s => ({ variant_id: s.size_reference, qty: s.quantity })));
    await db.batch(jsonChunks(rows).map(part => db.prepare(
      `UPDATE spartoo_stock SET qty = (SELECT json_extract(value, '$.qty') FROM json_each(?1) WHERE json_extract(value, '$.variant_id') = spartoo_stock.variant_id), sent_at = ?2
       WHERE variant_id IN (SELECT json_extract(value, '$.variant_id') FROM json_each(?1))`,
    ).bind(part, now())));
    run.sent += rows.length;
  }
  return run;
}
