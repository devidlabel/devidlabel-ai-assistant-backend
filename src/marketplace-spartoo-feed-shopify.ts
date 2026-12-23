import { shopifyGraphQL } from "./index.js";
import { isThrottledError, mapShopifyNode, withThrottleRetry, type ShopifyFeedNode, type SourceProduct } from "./marketplace-spartoo-feed.js";
import { SPARTOO_BULK_INNER_QUERY, assembleBulkProducts, isTrustedBulkResultUrl } from "./marketplace-spartoo-feed-bulk.js";

/**
 * Read-only Shopify reader for the Spartoo feed generator: active products that have stock, with the
 * metafields the Channable rules use. It never writes to Shopify.
 */
type FeedPage = { products: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: ShopifyFeedNode[] } };
const PAGE_SIZE = 5;
const QUERY = `
  query SpartooFeedProducts($first: Int!, $after: String, $query: String) {
    products(first: $first, after: $after, query: $query, sortKey: ID) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id title vendor productType descriptionHtml
        psc1: metafield(namespace: "custom", key: "ps_category_1") { value }
        psc2: metafield(namespace: "custom", key: "ps_category_2") { value }
        model: metafield(namespace: "custom", key: "marketplace_model_name") { value }
        mcolor: metafield(namespace: "marketplace", key: "color") { value }
        color: metafield(namespace: "features", key: "color") { reference { ... on Metaobject { field(key: "name") { value } } } }
        season: metafield(namespace: "features", key: "season") { reference { ... on Metaobject { name: field(key: "name") { value } year: field(key: "year") { value } } } }
        trFr: translations(locale: "fr") { key value }
        trDe: translations(locale: "de") { key value }
        trEs: translations(locale: "es") { key value }
        media(first: 13) { nodes { ... on MediaImage { image { url } } } }
        variants(first: 40) { pageInfo { hasNextPage } nodes { id title barcode price compareAtPrice inventoryQuantity } }
      }
    }
  }`;

export type ReadOptions = { limit: number; after: string | null; budgetMs: number };
export type ReadResult = { products: SourceProduct[]; pages: number; truncated: boolean; nextCursor: string | null };

export async function readSpartooFeedProducts(env: unknown, options: ReadOptions): Promise<ReadResult> {
  const started = Date.now();
  const products: SourceProduct[] = [];
  let after = options.after, pages = 0, hasNext = true;
  const deadline = started + options.budgetMs;
  const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
  while (hasNext && products.length < options.limit && Date.now() < deadline) {
    let data: FeedPage;
    try {
      data = await withThrottleRetry(() => shopifyGraphQL<FeedPage>(env as never, QUERY, {
        first: Math.min(PAGE_SIZE, options.limit - products.length), after, query: "status:active AND inventory_total:>0",
      }), { sleep, now: Date.now, deadline });
    } catch (error) {
      // Keep what was read so far: the caller reports a partial read with a cursor to continue from.
      if (isThrottledError(error) && products.length > 0) break;
      throw error;
    }
    const connection = data.products;
    if (!connection || !Array.isArray(connection.nodes) || typeof connection.pageInfo?.hasNextPage !== "boolean") throw new Error("spartoo_feed_page_incomplete");
    pages++;
    products.push(...connection.nodes.map(mapShopifyNode));
    const previous = after;
    hasNext = connection.pageInfo.hasNextPage;
    after = connection.pageInfo.endCursor;
    if (hasNext && (!after || after === previous)) throw new Error("spartoo_feed_cursor_invalid");
  }
  return { products, pages, truncated: hasNext, nextCursor: hasNext ? after : null };
}

// ---------------------------------------------------------------------------------------------
// Bulk Operation reader (whole catalogue, no query-cost limits). A bulk QUERY operation only exports data.
// ---------------------------------------------------------------------------------------------
const BULK_START = `mutation SpartooFeedBulk($query: String!) {
  bulkOperationRunQuery(query: $query) { bulkOperation { id status } userErrors { field message } }
}`;
const BULK_STATUS = `query SpartooFeedBulkStatus {
  currentBulkOperation(type: QUERY) { id status errorCode createdAt completedAt objectCount fileSize url }
}`;

export type SpartooBulkStatus = {
  id: string; status: string; errorCode: string | null; createdAt: string | null; completedAt: string | null;
  objectCount: string | null; fileSize: string | null; url: string | null;
} | null;

export async function startSpartooBulk(env: unknown): Promise<{ id: string | null; status: string | null }> {
  const data = await shopifyGraphQL<{ bulkOperationRunQuery: { bulkOperation: { id: string; status: string } | null; userErrors: Array<{ message?: string }> } }>(
    env as never, BULK_START, { query: SPARTOO_BULK_INNER_QUERY });
  const result = data.bulkOperationRunQuery;
  if (result.userErrors?.length) {
    const detail = result.userErrors.map(e => e.message ?? "error").join(" | ").replace(/[^A-Za-z0-9 _=;:.,'()\[\]-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
    throw Object.assign(new Error("spartoo_feed_bulk_start_rejected"), { detail });
  }
  return { id: result.bulkOperation?.id ?? null, status: result.bulkOperation?.status ?? null };
}

export async function readSpartooBulkStatus(env: unknown): Promise<SpartooBulkStatus> {
  const data = await shopifyGraphQL<{ currentBulkOperation: SpartooBulkStatus }>(env as never, BULK_STATUS, {});
  return data.currentBulkOperation ?? null;
}

export async function readSpartooBulkProducts(env: unknown, fetchImpl: typeof fetch): Promise<{ products: SourceProduct[]; bulk: Omit<NonNullable<SpartooBulkStatus>, "url">; assembly: { lines: number; orphans: number; variantsTruncatedProducts: number } }> {
  const status = await readSpartooBulkStatus(env);
  if (!status) throw new Error("spartoo_feed_bulk_not_started");
  if (status.status !== "COMPLETED") throw new Error("spartoo_feed_bulk_" + (status.status === "RUNNING" || status.status === "CREATED" ? "running" : "not_completed"));
  if (!isTrustedBulkResultUrl(status.url)) throw new Error(status.url ? "spartoo_feed_bulk_url_untrusted" : "spartoo_feed_bulk_empty");
  const response = await fetchImpl(status.url);
  if (!response.ok) throw new Error("spartoo_feed_bulk_download_" + response.status);
  const text = await response.text();
  const assembly = assembleBulkProducts(text);
  const { url: _url, ...bulk } = status;
  return { products: assembly.nodes.map(mapShopifyNode), bulk, assembly: { lines: assembly.lines, orphans: assembly.orphans, variantsTruncatedProducts: assembly.variantsTruncatedProducts } };
}
