import type { ShopifyFeedNode } from "./marketplace-spartoo-feed.js";

/**
 * Shopify Bulk Operation for the Spartoo feed: the whole catalogue (active products with stock) is exported by Shopify
 * as JSONL without query-cost limits, instead of ~5 products per throttled page. Pure helpers only: the query text and
 * the JSONL assembler. Reading only: a bulk query operation never changes store data.
 */
export const SPARTOO_BULK_INNER_QUERY = `{
  products(query: "status:active AND inventory_total:>0") {
    edges { node {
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
      media { edges { node { id ... on MediaImage { image { url } } } } }
      variants { edges { node { id title barcode price compareAtPrice inventoryQuantity } } }
    } }
  }
}`;

const MAX_LINES = 400_000;
const MAX_VARIANTS_PER_PRODUCT = 100;

type Line = Record<string, unknown> & { __parentId?: string; id?: string };

export type BulkAssembly = { nodes: ShopifyFeedNode[]; lines: number; orphans: number; variantsTruncatedProducts: number };

/** Rebuilds products with their media and variants from the flat JSONL a bulk query produces (children carry __parentId). */
export function assembleBulkProducts(jsonl: string): BulkAssembly {
  const products = new Map<string, Line>();
  const media = new Map<string, Array<{ image?: { url?: string } | null }>>();
  const variants = new Map<string, ShopifyFeedNode["variants"]["nodes"]>();
  let lines = 0, orphans = 0;
  for (const raw of jsonl.split("\n")) {
    if (raw.trim() === "") continue;
    if (++lines > MAX_LINES) throw new Error("spartoo_feed_bulk_too_large");
    let line: Line;
    try { line = JSON.parse(raw) as Line; } catch { throw new Error("spartoo_feed_bulk_invalid"); }
    if (!line || typeof line !== "object" || Array.isArray(line)) throw new Error("spartoo_feed_bulk_invalid");
    const parent = line.__parentId;
    if (typeof parent !== "string") {
      if (typeof line.id === "string" && /\/Product\/\d+$/.test(line.id)) products.set(line.id, line);
      else orphans++;
      continue;
    }
    const id = typeof line.id === "string" ? line.id : "";
    if (/\/ProductVariant\/\d+$/.test(id)) {
      (variants.get(parent) ?? variants.set(parent, []).get(parent)!).push(line as unknown as ShopifyFeedNode["variants"]["nodes"][number]);
    } else if (/\/(Media|MediaImage|ExternalVideo|Video|Model3d)\/\d+$/.test(id) || "image" in line) {
      (media.get(parent) ?? media.set(parent, []).get(parent)!).push({ image: (line.image as { url?: string } | null | undefined) ?? null });
    } else orphans++;
  }
  let variantsTruncatedProducts = 0;
  const nodes: ShopifyFeedNode[] = [];
  for (const [id, line] of products) {
    const all = variants.get(id) ?? [];
    const truncated = all.length > MAX_VARIANTS_PER_PRODUCT;
    if (truncated) variantsTruncatedProducts++;
    nodes.push({
      ...(line as unknown as ShopifyFeedNode),
      trFr: (line.trFr as ShopifyFeedNode["trFr"]) ?? [], trDe: (line.trDe as ShopifyFeedNode["trDe"]) ?? [], trEs: (line.trEs as ShopifyFeedNode["trEs"]) ?? [],
      media: { nodes: media.get(id) ?? [] },
      variants: { pageInfo: { hasNextPage: truncated }, nodes: truncated ? all.slice(0, MAX_VARIANTS_PER_PRODUCT) : all },
    });
  }
  for (const id of [...variants.keys(), ...media.keys()]) if (!products.has(id)) orphans++;
  return { nodes, lines, orphans, variantsTruncatedProducts };
}

/** Only Shopify's own export storage is trusted as the place the result file is downloaded from. */
export function isTrustedBulkResultUrl(raw: unknown): raw is string {
  if (typeof raw !== "string" || raw.length > 4000) return false;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && (url.hostname === "storage.googleapis.com" || /(^|\.)shopifycloud\.com$/.test(url.hostname) || /(^|\.)shopify\.com$/.test(url.hostname));
  } catch { return false; }
}
