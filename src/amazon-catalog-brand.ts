import { getAmazonAccessToken, type AmazonCredentials } from "./amazon-auth";
import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces";

type Market = keyof typeof AMAZON_EU_MARKETPLACES;
const API = "https://sellingpartnerapi-eu.amazon.com/catalog/2022-04-01/items";
const MAX_PAGES = 3;

type Item = {
  asin?: string;
  summaries?: Array<{ marketplaceId?: string; brand?: string; itemName?: string; manufacturer?: string; modelNumber?: string; partNumber?: string; size?: string; color?: string; itemClassification?: string }>;
  identifiers?: Array<{ marketplaceId?: string; identifiers?: Array<{ identifier?: string; identifierType?: string }> }>;
};

async function page(url: URL, token: string): Promise<{ items: Item[]; next: string | null; total: number }> {
  for (let attempt = 0; attempt < 4; attempt++) {
    let r: Response;
    try { r = await fetch(url.toString(), { headers: { "x-amz-access-token": token, Accept: "application/json" } }); }
    catch { throw new Error("amazon_catalog_brand_network_error"); }
    if ((r.status === 429 || r.status === 503) && attempt < 3) { await new Promise(x => setTimeout(x, 1500 * (attempt + 1))); continue; }
    if (!r.ok) throw new Error("amazon_catalog_brand_http_" + r.status);
    const b = await r.json() as { items?: Item[]; numberOfResults?: number; pagination?: { nextToken?: string } };
    return { items: Array.isArray(b.items) ? b.items : [], next: b.pagination?.nextToken || null, total: b.numberOfResults || 0 };
  }
  throw new Error("amazon_catalog_brand_throttled");
}

/**
 * Read-only: which brand name(s) does the Amazon catalog hold for these EANs
 * (up to 20) or for a keyword search. Never writes to Amazon.
 * A search by style code also tells model, size and colour: that is how an article
 * whose barcode we do not know is matched to its page.
 */
export async function readAmazonCatalogBrands(
  env: AmazonCredentials, market: Market, input: { eans?: string[]; keywords?: string; /** Only pages of these brands, comma separated. */ brands?: string; pages?: number }
): Promise<unknown> {
  const marketplaceId = AMAZON_EU_MARKETPLACES[market];
  if (!marketplaceId) throw new Error("amazon_catalog_brand_invalid_marketplace");
  const eans = input.eans || [];
  const keywords = (input.keywords || "").trim();
  if ((eans.length === 0) === (keywords.length === 0)) throw new Error("amazon_catalog_brand_need_eans_or_keywords");
  if (eans.length > 20 || !eans.every(e => /^\d{13}$/.test(e))) throw new Error("amazon_catalog_brand_invalid_eans");
  if (keywords.length > 120) throw new Error("amazon_catalog_brand_invalid_keywords");
  const brands = (input.brands || "").trim(), pages = input.pages ?? MAX_PAGES;
  if (brands.length > 120 || (brands && eans.length)) throw new Error("amazon_catalog_brand_invalid_brands");
  if (!Number.isInteger(pages) || pages < 1 || pages > MAX_PAGES) throw new Error("amazon_catalog_brand_invalid_pages");
  const token = await getAmazonAccessToken(env);
  const url = new URL(API);
  url.searchParams.set("marketplaceIds", marketplaceId);
  if (eans.length) { url.searchParams.set("identifiers", eans.join(",")); url.searchParams.set("identifiersType", "EAN"); }
  else { url.searchParams.set("keywords", keywords); if (brands) url.searchParams.set("brandNames", brands); }
  url.searchParams.set("includedData", "summaries,identifiers");
  url.searchParams.set("pageSize", "20");
  const items: Array<{ asin: string; brand: string; manufacturer: string; title: string; eans: string[]; model?: string; part?: string; size?: string; color?: string; kind?: string }> = [];
  let total = 0;
  for (let p = 0; p < pages; p++) {
    const r = await page(url, token);
    total = r.total;
    for (const it of r.items) {
      if (typeof it.asin !== "string") continue;
      const s = (it.summaries || []).find(x => x.marketplaceId === marketplaceId) || {};
      const e = (it.identifiers || []).filter(g => g.marketplaceId === marketplaceId)
        .flatMap(g => g.identifiers || []).filter(i => (i.identifierType || "").toUpperCase() === "EAN" && i.identifier).map(i => i.identifier as string);
      items.push({ asin: it.asin, brand: s.brand || "", manufacturer: s.manufacturer || "", title: (s.itemName || "").slice(0, 160), eans: e.slice(0, 4),
        ...(s.modelNumber ? { model: s.modelNumber.slice(0, 60) } : {}), ...(s.partNumber ? { part: s.partNumber.slice(0, 60) } : {}), ...(s.size ? { size: s.size.slice(0, 40) } : {}),
        ...(s.color ? { color: s.color.slice(0, 60) } : {}), ...(s.itemClassification && s.itemClassification !== "BASE_PRODUCT" ? { kind: s.itemClassification } : {}) });
    }
    if (!r.next) break;
    url.searchParams.set("pageToken", r.next);
  }
  return { marketplace: market, read_only: true, total, returned: items.length, items };
}
