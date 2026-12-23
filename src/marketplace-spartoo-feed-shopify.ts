import { shopifyGraphQL } from "./index.js";
import { isThrottledError, mapShopifyNode, withThrottleRetry, type ShopifyFeedNode, type SourceProduct } from "./marketplace-spartoo-feed.js";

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
