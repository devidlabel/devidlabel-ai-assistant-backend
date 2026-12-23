import { isThrottledError, withThrottleRetry, type ShopifyFeedNode, type SourceProduct, mapShopifyNode } from "./marketplace-spartoo-feed.js";
import { readState, writeState, type D1Like } from "./marketplace-engine-store.js";

/**
 * Keeps a private copy of the sellable catalogue (active products, variants in stock) so that the feeds never depend on
 * one long Shopify read.
 *  - sweep: every sellable variant with stock and price, in a handful of cheap pages. It is applied only when complete.
 *  - details: texts, photos and metafields, read again only for products Shopify says have changed (an order changes the
 *    product too) and once a day for everything, because a renamed season or colour does not touch the product.
 * Read-only on Shopify.
 */
export type ShopifyQuery = <T>(query: string, variables: Record<string, unknown>) => Promise<T>;

const SWEEP_PAGE = 200;
const SWEEP_QUERY = `
  query MarketplaceSweep($first: Int!, $after: String) {
    productVariants(first: $first, after: $after, query: "product_status:active AND inventory_quantity:>0", sortKey: ID) {
      pageInfo { hasNextPage endCursor }
      nodes { id title position sku barcode price compareAtPrice inventoryQuantity product { id updatedAt status } }
    }
  }`;
const DETAILS_BATCH = 12;
/** D1 refuses a bound value over 2 MB: long texts are written in several statements. */
const JSON_PARAM_MAX = 1_200_000;
export function jsonChunks(rows: readonly unknown[], max = JSON_PARAM_MAX): string[] {
  const out: string[] = [];
  let part: string[] = [], size = 2;
  for (const row of rows) {
    const text = JSON.stringify(row), bytes = new TextEncoder().encode(text).byteLength + 1;
    if (part.length && size + bytes > max) { out.push(`[${part.join(",")}]`); part = []; size = 2; }
    part.push(text);
    size += bytes;
  }
  if (part.length) out.push(`[${part.join(",")}]`);
  return out;
}
const DETAILS_QUERY = `
  query MarketplaceDetails($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Product {
        id title vendor productType descriptionHtml status tags updatedAt publishedAt createdAt
        psc1: metafield(namespace: "custom", key: "ps_category_1") { value }
        psc2: metafield(namespace: "custom", key: "ps_category_2") { value }
        model: metafield(namespace: "custom", key: "marketplace_model_name") { value }
        mcolor: metafield(namespace: "marketplace", key: "color") { value }
        color: metafield(namespace: "features", key: "color") { reference { ... on Metaobject { field(key: "name") { value } } } }
        season: metafield(namespace: "features", key: "season") { reference { ... on Metaobject { handle displayName name: field(key: "name") { value } year: field(key: "year") { value } } } }
        trFr: translations(locale: "fr") { key value }
        trDe: translations(locale: "de") { key value }
        trEs: translations(locale: "es") { key value }
        media(first: 20) { nodes { ... on MediaImage { image { url } } } }
      }
    }
  }`;

export type SweepVariant = {
  id: string; product_id: string; title: string; sku: string | null; barcode: string | null; price: string | null; compare_at: string | null;
  qty: number; product_updated_at: string; position: number;
};
type SweepNode = {
  id: string; title: string; position: number | null; sku: string | null; barcode: string | null; price: string | null; compareAtPrice: string | null; inventoryQuantity: number | null;
  product: { id: string; updatedAt: string; status: string } | null;
};
type SweepPage = { productVariants: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: SweepNode[] } };
export type StoredNode = Omit<ShopifyFeedNode, "variants" | "season"> & {
  status?: string; updatedAt?: string;
  season: { reference?: { handle?: string | null; displayName?: string | null; name?: { value?: string | null } | null; year?: { value?: string | null } | null } | null } | null;
};

export type SyncDeps = { query: ShopifyQuery; now: () => number; sleep: (ms: number) => Promise<void>; deadline: number };
const retry = <T>(deps: SyncDeps, run: () => Promise<T>) => withThrottleRetry(run, { sleep: deps.sleep, now: deps.now, deadline: deps.deadline, waitMs: 3000, maxRetries: 20 });

/** Every sellable variant, or an error: a partial list would look like products gone out of stock. */
export async function readSellableVariants(deps: SyncDeps): Promise<SweepVariant[]> {
  const rows = new Map<string, SweepVariant>();
  let after: string | null = null;
  for (let page = 0; page < 200; page++) {
    const data: SweepPage = await retry(deps, () => deps.query<SweepPage>(SWEEP_QUERY, { first: SWEEP_PAGE, after }));
    const connection: SweepPage["productVariants"] = data.productVariants;
    if (!connection || !Array.isArray(connection.nodes) || typeof connection.pageInfo?.hasNextPage !== "boolean") throw new Error("engine_sweep_page_invalid");
    for (const v of connection.nodes) {
      if (!v?.id || !v.product?.id || !v.product.updatedAt) throw new Error("engine_sweep_page_invalid");
      // The search index can lag behind: trust the values just read, not the filter.
      if (v.product.status !== "ACTIVE" || (v.inventoryQuantity ?? 0) <= 0) continue;
      rows.set(v.id, {
        id: v.id, product_id: v.product.id, title: v.title ?? "", sku: v.sku?.trim() || null, barcode: v.barcode ?? null, price: v.price ?? null,
        compare_at: v.compareAtPrice ?? null, qty: v.inventoryQuantity as number, product_updated_at: v.product.updatedAt, position: v.position ?? 0,
      });
    }
    if (!connection.pageInfo.hasNextPage) return [...rows.values()];
    const next: string | null = connection.pageInfo.endCursor;
    if (!next || next === after) throw new Error("engine_sweep_cursor_invalid");
    after = next;
  }
  throw new Error("engine_sweep_too_long");
}

const VARIANT_COLUMNS = "id, product_id, title, sku, barcode, price, compare_at, qty, product_updated_at, position";

export type SweepResult = { variants: number; products: number; changed: number; removed: number; qty_changed: number };

/** Writes only what changed; rows missing from a complete sweep are out of stock, unpublished or deleted. */
export async function applySweep(db: D1Like, rows: readonly SweepVariant[], now: number): Promise<SweepResult> {
  const known = new Map(((await db.prepare(`SELECT ${VARIANT_COLUMNS} FROM variants`).all<SweepVariant>()).results ?? []).map(r => [r.id, r]));
  const changed = rows.filter(r => {
    const k = known.get(r.id);
    return !k || k.qty !== r.qty || k.price !== r.price || k.compare_at !== r.compare_at || k.sku !== r.sku || k.barcode !== r.barcode ||
      k.title !== r.title || k.product_id !== r.product_id || k.position !== r.position || k.product_updated_at !== r.product_updated_at;
  });
  const qtyChanged = rows.filter(r => known.has(r.id) && known.get(r.id)!.qty !== r.qty).length;
  const present = new Set(rows.map(r => r.id));
  const gone = [...known.keys()].filter(id => !present.has(id));
  const statements = [];
  for (const chunk of jsonChunks(changed)) {
    statements.push(db.prepare(
      `INSERT INTO variants (id, product_id, title, sku, barcode, price, compare_at, qty, product_updated_at, position, changed_at)
       SELECT json_extract(value, '$.id'), json_extract(value, '$.product_id'), json_extract(value, '$.title'), json_extract(value, '$.sku'),
              json_extract(value, '$.barcode'), json_extract(value, '$.price'), json_extract(value, '$.compare_at'), json_extract(value, '$.qty'),
              json_extract(value, '$.product_updated_at'), json_extract(value, '$.position'), ?2 FROM json_each(?1) WHERE true
       ON CONFLICT (id) DO UPDATE SET product_id = excluded.product_id, title = excluded.title, sku = excluded.sku, barcode = excluded.barcode,
         price = excluded.price, compare_at = excluded.compare_at, qty = excluded.qty, product_updated_at = excluded.product_updated_at,
         position = excluded.position, changed_at = excluded.changed_at`,
    ).bind(chunk, now));
  }
  for (const chunk of jsonChunks(gone)) statements.push(db.prepare("DELETE FROM variants WHERE id IN (SELECT value FROM json_each(?1))").bind(chunk));
  if (statements.length) await db.batch(statements);
  return { variants: rows.length, products: new Set(rows.map(r => r.product_id)).size, changed: changed.length, removed: gone.length, qty_changed: qtyChanged };
}

const DETAILS_MAX_AGE_MS = 24 * 3_600_000;
/** Products whose texts must be read (again): new, changed since the last read, or older than a day. Oldest first. */
export async function staleProducts(db: D1Like, now: number, limit: number): Promise<{ ids: string[]; missing: number }> {
  const rows = (await db.prepare(
    `SELECT v.product_id AS id, MAX(v.product_updated_at) AS updated, p.shop_updated_at AS had, p.fetched_at AS fetched
     FROM variants v LEFT JOIN products p ON p.id = v.product_id
     GROUP BY v.product_id
     HAVING p.id IS NULL OR MAX(v.product_updated_at) > p.shop_updated_at OR p.fetched_at < ?1
     ORDER BY p.id IS NOT NULL, p.fetched_at LIMIT ?2`,
  ).bind(now - DETAILS_MAX_AGE_MS, limit).all<{ id: string }>()).results ?? [];
  const missing = (await db.prepare("SELECT COUNT(DISTINCT v.product_id) AS n FROM variants v LEFT JOIN products p ON p.id = v.product_id WHERE p.id IS NULL").first<{ n: number }>())?.n ?? 0;
  return { ids: rows.map(r => r.id), missing };
}

export type DetailsRun = { read: number; missing: number; pending: number };
/** Reads details in small batches until the list or the time is over; every batch is saved, so progress is never lost. */
export async function refreshDetails(db: D1Like, deps: SyncDeps): Promise<DetailsRun> {
  let read = 0, batchSize = DETAILS_BATCH;
  const rest = async (): Promise<DetailsRun> => { const s = await staleProducts(db, deps.now(), 5000); return { read, missing: s.missing, pending: s.ids.length }; };
  for (;;) {
    const { ids, missing } = await staleProducts(db, deps.now(), 300);
    if (ids.length === 0) return { read, missing, pending: 0 };
    for (let i = 0; i < ids.length;) {
      if (deps.now() >= deps.deadline) return rest();
      const batch = ids.slice(i, i + batchSize);
      let nodes: Array<StoredNode | null>;
      try { nodes = (await retry(deps, () => deps.query<{ nodes: Array<StoredNode | null> }>(DETAILS_QUERY, { ids: batch }))).nodes; }
      catch (error) {
        if (error instanceof Error && error.message === "shopify_cost_exceeded" && batchSize > 1) { batchSize = Math.floor(batchSize / 2); continue; }
        if (isThrottledError(error) && read > 0) return rest();
        throw error;
      }
      if (!Array.isArray(nodes)) throw new Error("engine_details_invalid");
      const found = nodes.filter((n): n is StoredNode => !!n && typeof n.id === "string" && typeof n.updatedAt === "string");
      const lost = batch.filter(id => !found.some(n => n.id === id)); // deleted between the sweep and now
      const statements = jsonChunks(found.map(n => ({ id: n.id, updated_at: n.updatedAt, node: JSON.stringify(n) }))).map(chunk => db.prepare(
        `INSERT INTO products (id, shop_updated_at, fetched_at, node)
         SELECT json_extract(value, '$.id'), json_extract(value, '$.updated_at'), ?2, json_extract(value, '$.node') FROM json_each(?1) WHERE true
         ON CONFLICT (id) DO UPDATE SET shop_updated_at = excluded.shop_updated_at, fetched_at = excluded.fetched_at, node = excluded.node`,
      ).bind(chunk, deps.now()));
      if (lost.length) statements.push(db.prepare("DELETE FROM variants WHERE product_id IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(lost)));
      if (statements.length) await db.batch(statements);
      read += found.length;
      i += batch.length;
    }
  }
}

export type CatalogProduct = SourceProduct & {
  status: string; seasonHandle: string | null; seasonName: string | null; publishedAt: string | null;
  stock: ReadonlyArray<{ variantId: string; sku: string | null; title: string; qty: number; price: string | null; compareAt: string | null; barcode: string | null }>;
};

export function catalogProduct(node: StoredNode, own: readonly SweepVariant[]): CatalogProduct {
  const source = mapShopifyNode({
    ...node, trFr: node.trFr ?? [], trDe: node.trDe ?? [], trEs: node.trEs ?? [], media: node.media ?? { nodes: [] },
    variants: { pageInfo: { hasNextPage: false }, nodes: own.map(v => ({ id: v.id, title: v.title, barcode: v.barcode, price: v.price, compareAtPrice: v.compare_at, inventoryQuantity: v.qty })) },
  });
  return {
    ...source, status: node.status ?? "ACTIVE", seasonHandle: node.season?.reference?.handle ?? null, seasonName: node.season?.reference?.displayName ?? source.season,
    publishedAt: node.publishedAt ?? null,
    stock: own.map(v => ({ variantId: v.id, sku: v.sku, title: v.title, qty: v.qty, price: v.price, compareAt: v.compare_at, barcode: v.barcode })),
  };
}

/** Product ids are "gid://shopify/Product/123": the feed lists them in numeric order, like the shop does. */
const ID_NUMBER = "CAST(substr(id, 23) AS INTEGER)";

/** Walks the stored catalogue a page at a time (texts of the whole catalogue do not fit comfortably in memory). */
export async function* iterateCatalog(db: D1Like, page = 100): AsyncGenerator<CatalogProduct> {
  let last = 0;
  for (;;) {
    const products = (await db.prepare(
      `SELECT id, ${ID_NUMBER} AS n, node FROM products WHERE ${ID_NUMBER} > ?1 AND id IN (SELECT product_id FROM variants) ORDER BY n LIMIT ?2`,
    ).bind(last, page).all<{ id: string; n: number; node: string }>()).results ?? [];
    if (products.length === 0) return;
    const rows = (await db.prepare(
      `SELECT ${VARIANT_COLUMNS} FROM variants WHERE product_id IN (SELECT value FROM json_each(?1)) ORDER BY position, id`,
    ).bind(JSON.stringify(products.map(p => p.id))).all<SweepVariant>()).results ?? [];
    const byProduct = new Map<string, SweepVariant[]>();
    for (const v of rows) (byProduct.get(v.product_id) ?? byProduct.set(v.product_id, []).get(v.product_id)!).push(v);
    for (const p of products) yield catalogProduct(JSON.parse(p.node) as StoredNode, byProduct.get(p.id) ?? []);
    last = products[products.length - 1].n;
  }
}

export async function catalogCounts(db: D1Like): Promise<{ products: number; variants: number; units: number; without_details: number }> {
  const row = await db.prepare(
    `SELECT COUNT(DISTINCT v.product_id) AS products, COUNT(*) AS variants, SUM(v.qty) AS units,
            COUNT(DISTINCT CASE WHEN p.id IS NULL THEN v.product_id END) AS without_details
     FROM variants v LEFT JOIN products p ON p.id = v.product_id`,
  ).first<{ products: number; variants: number; units: number | null; without_details: number }>();
  return { products: row?.products ?? 0, variants: row?.variants ?? 0, units: row?.units ?? 0, without_details: row?.without_details ?? 0 };
}

export type SyncState = { swept_at: number; changed_at: number; result: SweepResult; details_read: number; missing: number; pending: number };
export async function syncCatalog(db: D1Like, deps: SyncDeps, sweepEveryMs: number): Promise<SyncState> {
  const previous = await readState<SyncState>(db, "catalog");
  let state: SyncState = previous ?? { swept_at: 0, changed_at: 0, result: { variants: 0, products: 0, changed: 0, removed: 0, qty_changed: 0 }, details_read: 0, missing: 0, pending: 0 };
  if (deps.now() - state.swept_at >= sweepEveryMs) {
    const at = deps.now(), rows = await readSellableVariants(deps);
    if (rows.length === 0) throw new Error("engine_sweep_empty");
    const result = await applySweep(db, rows, at);
    state = { ...state, swept_at: at, changed_at: result.changed + result.removed > 0 ? deps.now() : state.changed_at, result, pending: -1 };
    await writeState(db, "catalog", state, deps.now());
  }
  const details = await refreshDetails(db, deps);
  state = { ...state, changed_at: details.read > 0 ? deps.now() : state.changed_at, details_read: details.read, missing: details.missing, pending: details.pending };
  await writeState(db, "catalog", state, deps.now());
  return state;
}
