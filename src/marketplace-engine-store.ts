/**
 * Private store of the marketplace engine (Cloudflare D1, binding MARE_MARKETPLACE_DB).
 *
 * It holds the catalogue the feeds are built from, the parity/health reports and the open alerts. It never holds customer
 * data, credentials, the partner id or the feed links. It is the private place to read results from: nothing here goes
 * through the GitHub repository.
 */
export type D1Result<T = Record<string, unknown>> = { results?: T[]; success?: boolean; meta?: Record<string, unknown> };
export type D1Statement = {
  bind(...values: unknown[]): D1Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
};
export type D1Like = { prepare(sql: string): D1Statement; batch(statements: D1Statement[]): Promise<D1Result[]> };
export type EngineStoreEnv = { MARE_MARKETPLACE_DB?: D1Like };

export const ENGINE_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS engine_state (k TEXT PRIMARY KEY, v TEXT NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS variants (
     id TEXT PRIMARY KEY, product_id TEXT NOT NULL, title TEXT NOT NULL, sku TEXT, barcode TEXT, price TEXT, compare_at TEXT,
     qty INTEGER NOT NULL, product_updated_at TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, changed_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS variants_by_product ON variants (product_id)`,
  `CREATE INDEX IF NOT EXISTS variants_by_sku ON variants (sku)`,
  `CREATE TABLE IF NOT EXISTS products (
     id TEXT PRIMARY KEY, shop_updated_at TEXT NOT NULL, fetched_at INTEGER NOT NULL, node TEXT NOT NULL,
     title TEXT GENERATED ALWAYS AS (json_extract(node, '$.title')) STORED,
     vendor TEXT GENERATED ALWAYS AS (json_extract(node, '$.vendor')) STORED,
     product_type TEXT GENERATED ALWAYS AS (json_extract(node, '$.productType')) STORED,
     published_at TEXT GENERATED ALWAYS AS (json_extract(node, '$.publishedAt')) STORED,
     season_handle TEXT GENERATED ALWAYS AS (json_extract(node, '$.season.reference.handle')) STORED,
     season_name TEXT GENERATED ALWAYS AS (json_extract(node, '$.season.reference.displayName')) STORED)`,
  `CREATE TABLE IF NOT EXISTS spartoo_seeds (reference TEXT PRIMARY KEY, style TEXT, texts TEXT, seen_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS reports (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, created_at INTEGER NOT NULL, summary TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS reports_by_kind ON reports (kind, created_at)`,
  `CREATE TABLE IF NOT EXISTS amazon_listings (
     market TEXT NOT NULL, sku TEXT NOT NULL, asin TEXT, status TEXT, channel TEXT, price REAL, qty INTEGER, want_price REAL, want_qty INTEGER,
     reason TEXT, vendor TEXT, problem TEXT, problem_since INTEGER, seen_at INTEGER NOT NULL, PRIMARY KEY (market, sku))`,
  `CREATE TABLE IF NOT EXISTS amazon_writes (
     id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, market TEXT NOT NULL, sku TEXT NOT NULL, kind TEXT NOT NULL, from_qty INTEGER, to_qty INTEGER,
     from_price REAL, to_price REAL, status TEXT NOT NULL, submission_id TEXT)`,
  `CREATE TABLE IF NOT EXISTS amazon_diagnosis (
     market TEXT NOT NULL, sku TEXT NOT NULL, read_at INTEGER NOT NULL, statuses TEXT, codes TEXT, actions TEXT, issues TEXT, PRIMARY KEY (market, sku))`,
  `CREATE TABLE IF NOT EXISTS amazon_new_offers (
     market TEXT NOT NULL, sku TEXT NOT NULL, asin TEXT, state TEXT NOT NULL, reason TEXT, checked_at INTEGER NOT NULL, PRIMARY KEY (market, sku))`,
  `CREATE TABLE IF NOT EXISTS amazon_repairs (
     market TEXT NOT NULL, sku TEXT NOT NULL, state TEXT NOT NULL, fixes TEXT, detail TEXT, at INTEGER NOT NULL, PRIMARY KEY (market, sku))`,
  // Offers whose page Amazon keeps out of its search: on sale on paper, seen by nobody.
  `CREATE TABLE IF NOT EXISTS amazon_hidden (
     market TEXT NOT NULL, sku TEXT NOT NULL, asin TEXT, reason TEXT, issue TEXT, since INTEGER NOT NULL, PRIMARY KEY (market, sku))`,
  `CREATE TABLE IF NOT EXISTS amazon_shown (
     market TEXT NOT NULL, sku TEXT NOT NULL, state TEXT NOT NULL, fixes TEXT, detail TEXT, at INTEGER NOT NULL, PRIMARY KEY (market, sku))`,
  // The picture that shows the whole item on white, where it is not the first one of the shop: `main` is its file name.
  `CREATE TABLE IF NOT EXISTS product_pictures (product_id TEXT PRIMARY KEY, main TEXT NOT NULL, at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS amazon_contacts (
     market TEXT NOT NULL, sku TEXT NOT NULL, vendor TEXT, state TEXT NOT NULL, maker TEXT, person TEXT, read_at INTEGER NOT NULL, PRIMARY KEY (market, sku))`,
  `CREATE TABLE IF NOT EXISTS amazon_pages (
     market TEXT NOT NULL, sku TEXT NOT NULL, vendor TEXT NOT NULL, state TEXT NOT NULL, detail TEXT, asin TEXT, checked_at INTEGER NOT NULL, PRIMARY KEY (market, sku))`,
  // What the suppliers' own lists, the makers' sites or the pictures say about an item and the shop does not hold yet.
  // Private: `source` names the document. The colour in the shop's words ("Beige"), the measures in centimetres ("30 x 20 x 10").
  `CREATE TABLE IF NOT EXISTS product_facts (sku TEXT PRIMARY KEY, origin TEXT, composition TEXT, source TEXT NOT NULL, at INTEGER NOT NULL, colour TEXT, measures TEXT)`,
  `CREATE TABLE IF NOT EXISTS amazon_opened (
     market TEXT NOT NULL, sku TEXT NOT NULL, kind TEXT NOT NULL, sent_at INTEGER NOT NULL, state TEXT NOT NULL, detail TEXT, asin TEXT, looked_at INTEGER, PRIMARY KEY (market, sku))`,
  // What the page each offer stands on says, and whether it can be the article we would send.
  `CREATE TABLE IF NOT EXISTS amazon_page_check (
     asin TEXT NOT NULL, sku TEXT NOT NULL, market TEXT NOT NULL, vendor TEXT, brand TEXT, title TEXT, size TEXT, colour TEXT, shelf TEXT, kind TEXT, picture TEXT,
     verdict TEXT NOT NULL, detail TEXT, checked_at INTEGER NOT NULL, PRIMARY KEY (asin, sku))`,
  // The size each country shows for a garment with a number, and the one its buyers should read (`want`).
  `CREATE TABLE IF NOT EXISTS amazon_size_abroad (
     market TEXT NOT NULL, sku TEXT NOT NULL, asin TEXT NOT NULL, vendor TEXT, title TEXT, size TEXT, want REAL, verdict TEXT NOT NULL, checked_at INTEGER NOT NULL, PRIMARY KEY (market, sku))`,
  // The pages of our own brand. `shop` and `words` are digests: what the shop said of the article, and what we would write, when it was last dealt with.
  `CREATE TABLE IF NOT EXISTS amazon_own_brand (
     market TEXT NOT NULL, sku TEXT NOT NULL, state TEXT NOT NULL, shop TEXT NOT NULL, words TEXT NOT NULL, fixes TEXT, detail TEXT, at INTEGER NOT NULL, looked_at INTEGER NOT NULL, fetched_at INTEGER NOT NULL,
     PRIMARY KEY (market, sku))`,
  `CREATE TABLE IF NOT EXISTS amazon_order_facts (
     order_id TEXT PRIMARY KEY, market TEXT NOT NULL, status TEXT, created_at INTEGER, facts TEXT NOT NULL, read_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS shop_orders (
     id TEXT PRIMARY KEY, name TEXT NOT NULL, source TEXT NOT NULL, market TEXT, channel_order_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
     cancelled_at INTEGER, country TEXT, total REAL, refunded REAL, refunded_at INTEGER, financial TEXT, fulfillment TEXT, shipped_at INTEGER, carrier TEXT, tracking TEXT,
     parcel TEXT, in_transit_at INTEGER, delivered_at INTEGER, units INTEGER, unlinked_lines INTEGER NOT NULL DEFAULT 0, lines TEXT, read_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS shop_orders_by_channel ON shop_orders (channel_order_id)`,
  // The carrier page of the last parcel, as written on the Shopify shipment: used for the carriers we have no address for.
  `CREATE TABLE IF NOT EXISTS shop_parcel_links (order_id TEXT PRIMARY KEY, url TEXT NOT NULL, at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS channel_orders (
     provider TEXT NOT NULL, order_id TEXT NOT NULL, market TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER, modified_at INTEGER, total REAL, country TEXT,
     units INTEGER, lines TEXT, first_seen INTEGER NOT NULL, seen_at INTEGER NOT NULL, PRIMARY KEY (provider, order_id))`,
  // Returns as Spartoo sees them. `status_at` is when we first saw the present state.
  `CREATE TABLE IF NOT EXISTS spartoo_returns (
     return_id TEXT PRIMARY KEY, order_id TEXT NOT NULL, market TEXT NOT NULL, status INTEGER, status_name TEXT, reason TEXT, product TEXT, size TEXT, created_at INTEGER,
     status_at INTEGER NOT NULL, first_seen INTEGER NOT NULL, seen_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS order_imports (
     provider TEXT NOT NULL, order_id TEXT NOT NULL, state TEXT NOT NULL, attempts INTEGER NOT NULL, detail TEXT, shop_order_id TEXT, updated_at INTEGER NOT NULL,
     PRIMARY KEY (provider, order_id))`,
  `CREATE TABLE IF NOT EXISTS channel_writes (
     id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, provider TEXT NOT NULL, market TEXT, order_id TEXT, action TEXT NOT NULL, status TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS spartoo_stock (variant_id TEXT PRIMARY KEY, product_id TEXT NOT NULL, qty INTEGER NOT NULL, sent_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS alerts (
     key TEXT PRIMARY KEY, kind TEXT NOT NULL, severity TEXT NOT NULL, title TEXT NOT NULL, detail TEXT, first_seen INTEGER NOT NULL,
     last_seen INTEGER NOT NULL, resolved_at INTEGER)`,
] as const;

export function engineDb(env: EngineStoreEnv): D1Like {
  if (!env.MARE_MARKETPLACE_DB) throw new Error("engine_db_missing");
  return env.MARE_MARKETPLACE_DB;
}

export async function ensureEngineSchema(db: D1Like): Promise<void> {
  await db.batch(ENGINE_SCHEMA.map(sql => db.prepare(sql)));
}

export async function readState<T>(db: D1Like, key: string): Promise<T | null> {
  const row = await db.prepare("SELECT v FROM engine_state WHERE k = ?1").bind(key).first<{ v: string }>();
  if (!row) return null;
  try { return JSON.parse(row.v) as T; } catch { return null; }
}

export async function writeState(db: D1Like, key: string, value: unknown, now: number): Promise<void> {
  await db.prepare("INSERT INTO engine_state (k, v, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT (k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at")
    .bind(key, JSON.stringify(value), now).run();
}

/** One runner at a time: the row is taken only when free or expired, in a single statement. */
export async function acquireLease(db: D1Like, name: string, token: string, now: number, ttlMs: number): Promise<boolean> {
  const taken = await db.prepare(
    `INSERT INTO engine_state (k, v, updated_at) VALUES (?1, ?2, ?3)
     ON CONFLICT (k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at
     WHERE engine_state.v = '""' OR engine_state.updated_at < ?4 RETURNING v`,
  ).bind(`lease:${name}`, JSON.stringify(token), now + ttlMs, now).first<{ v: string }>();
  return taken?.v === JSON.stringify(token);
}
export async function releaseLease(db: D1Like, name: string, token: string): Promise<void> {
  await db.prepare(`UPDATE engine_state SET v = '""' WHERE k = ?1 AND v = ?2`).bind(`lease:${name}`, JSON.stringify(token)).run();
}

const KEEP_REPORTS = 60;
export async function saveReport(db: D1Like, kind: string, summary: unknown, now: number): Promise<void> {
  await db.batch([
    db.prepare("INSERT INTO reports (kind, created_at, summary) VALUES (?1, ?2, ?3)").bind(kind, now, JSON.stringify(summary)),
    db.prepare("DELETE FROM reports WHERE kind = ?1 AND id NOT IN (SELECT id FROM reports WHERE kind = ?1 ORDER BY id DESC LIMIT ?2)").bind(kind, KEEP_REPORTS),
  ]);
}
export async function lastReport<T>(db: D1Like, kind: string): Promise<{ created_at: number; summary: T } | null> {
  const row = await db.prepare("SELECT created_at, summary FROM reports WHERE kind = ?1 ORDER BY id DESC LIMIT 1").bind(kind).first<{ created_at: number; summary: string }>();
  return row ? { created_at: row.created_at, summary: JSON.parse(row.summary) as T } : null;
}

export type Alert = { key: string; kind: string; severity: "high" | "medium" | "low"; title: string; detail?: unknown };
/**
 * Replaces the open alerts of the given kinds: still present = last_seen moves, gone = resolved, back again = reopened.
 * Only kinds that were really checked are passed, so a failed check never closes its alerts.
 */
export async function syncAlerts(db: D1Like, kinds: readonly string[], alerts: readonly Alert[], now: number): Promise<{ open: number; opened: number }> {
  const before = new Set(((await db.prepare("SELECT key FROM alerts WHERE resolved_at IS NULL").all<{ key: string }>()).results ?? []).map(r => r.key));
  const rows = alerts.filter(a => kinds.includes(a.kind)).map(a => ({ ...a, detail: a.detail === undefined ? null : JSON.stringify(a.detail) }));
  await db.batch([
    db.prepare(
      `INSERT INTO alerts (key, kind, severity, title, detail, first_seen, last_seen, resolved_at)
       SELECT json_extract(value, '$.key'), json_extract(value, '$.kind'), json_extract(value, '$.severity'), json_extract(value, '$.title'),
              json_extract(value, '$.detail'), ?2, ?2, NULL FROM json_each(?1) WHERE true
       ON CONFLICT (key) DO UPDATE SET severity = excluded.severity, title = excluded.title, detail = excluded.detail, last_seen = excluded.last_seen,
         first_seen = CASE WHEN alerts.resolved_at IS NULL THEN alerts.first_seen ELSE excluded.first_seen END, resolved_at = NULL`,
    ).bind(JSON.stringify(rows), now),
    db.prepare("UPDATE alerts SET resolved_at = ?2 WHERE resolved_at IS NULL AND last_seen < ?2 AND kind IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(kinds), now),
    db.prepare("DELETE FROM alerts WHERE resolved_at IS NOT NULL AND resolved_at < ?1").bind(now - 60 * 86_400_000),
  ]);
  return { open: rows.length, opened: rows.filter(r => !before.has(r.key)).length };
}
