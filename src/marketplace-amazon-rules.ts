/**
 * What an Amazon offer should say, from Shopify data only: price, limits and quantity. Pure functions.
 * They reproduce the rules read from the Channable channels on 2026-12-22 (CHANNABLE-REGOLE-AMAZON-EU.md, points 1-12),
 * checked on 2026-12-23 against all live offers: every offer Channable manages has exactly this price.
 */
export const AMAZON_MARKETS = ["IT", "DE", "FR", "ES"] as const;
export type AmazonMarket = typeof AMAZON_MARKETS[number];

export type OfferSource = {
  sku: string | null; barcode: string | null; variantId: string; qty: number; price: string | null; compareAt: string | null;
  vendor: string; seasonHandle: string | null; seasonName: string | null; published: boolean;
};
export type OfferPrice = { price: number; min: number; max: number };

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const amount = (v: string | null): number => {
  const n = v === null || v.trim() === "" ? NaN : Number(v.replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const CURRENT_SEASON = "autunno-inverno-2026-2027";
const LIST_PRICE_VENDORS = /sprayground|mc2 saint barth|ralph lauren|goorin/i;
const PLUS_TEN_VENDORS = /^(sprayground|mc2 saint barth)$/i;
/** Own products have no season reduction, and Amazon is never below the list price plus 5% (Davide, 28 Dec 2026). */
const OWN_BRAND = /^devid label$/i;

export function amazonPrice(source: Pick<OfferSource, "price" | "compareAt" | "vendor" | "seasonHandle" | "seasonName">): OfferPrice | null {
  const price = amount(source.price), list = amount(source.compareAt);
  if (price === 0 && list === 0) return null;
  let value = price;
  if (/(Primavera \/ Estate|Autunno \/ Inverno)/.test(source.seasonName ?? "")) value = list * 0.9;
  if (source.seasonHandle === CURRENT_SEASON) value = list * 0.99;
  if (LIST_PRICE_VENDORS.test(source.vendor)) value = list;
  if (price > 0 && (list < price || (list === price && OWN_BRAND.test(source.vendor.trim())))) value = price;
  if (!(value > 0)) value = price || list;
  value = round2(value);
  if (value < 50) value = round2(value * 1.08);
  if (PLUS_TEN_VENDORS.test(source.vendor.trim()) && list > 0) value = round2(list * 1.1);
  if (OWN_BRAND.test(source.vendor.trim())) value = Math.max(value, round2((list || price) * 1.05));
  return { price: value, min: round2(value * 0.8), max: round2(value * 1.3) };
}

/** Never offered: the Amazon page sells something else than what we would send. What Amazon has to put right first is in ops/amazon/DA-SEGNALARE-AMAZON.md; then the SKU leaves this list. */
export const BLOCKED_SKUS: ReadonlySet<string> = new Set([
  "SPR_SP15052", // another product
  // Another size: "3XS" for a French 0, "M-L" for an XL, 39 for a 40. Who orders what the page says gets one that does not fit.
  "MC2_PEA0001_00446I_L", "RLU_714844759001_BLACK_XL", "RLU_714844759003_GREY_S", "RLU_714844759004_WHITE_S", "FWM_2019510-03-1D26_40_EU", "FWM_2020101-70-4D53_40_EU",
  "GML_FW2617008_CHOCOLAT_0", "GML_FW2617008_CHOCOLAT_1", "GML_FW2617008_CHOCOLAT_2", "GML_FW2617008_SABLE_0", "GML_FW2617021_MARINE_0", "GML_FW2617021_MARINE_1", "GML_FW2617021_MARINE_2",
]);
const BLOCKED_VARIANTS = new Set(["52635763081557"]); // K-Way Emee, duplicated barcode

/** The seller SKU on Amazon. Amazon refuses SKUs over 40 characters: those products use their barcode, as today. */
export function amazonSellerSku(sku: string | null, barcode: string | null): string | null {
  const own = (sku ?? "").trim();
  if (own.length > 39) return /^\d{8,14}$/.test((barcode ?? "").trim()) ? (barcode as string).trim() : null;
  return own || null;
}

/** Units to offer, and why it is zero when it is. */
export function amazonQuantity(source: OfferSource): { qty: number; reason: string | null } {
  const sku = (source.sku ?? "").trim();
  if (source.qty <= 0) return { qty: 0, reason: "no_stock" };
  if (!source.published) return { qty: 0, reason: "not_published" };
  if (/^p448$/i.test(source.vendor.trim())) return { qty: 0, reason: "vendor_excluded" };
  if (/^\d+$/.test(sku)) return { qty: 0, reason: "numeric_sku" };
  if (BLOCKED_SKUS.has(sku)) return { qty: 0, reason: "sku_blocked" };
  if (BLOCKED_VARIANTS.has(/(\d+)$/.exec(source.variantId)?.[1] ?? "")) return { qty: 0, reason: "variant_blocked" };
  return { qty: Math.floor(source.qty), reason: null };
}

export type WantedOffer = { sku: string; qty: number; reason: string | null; price: OfferPrice | null; vendor: string; variantId: string };
/** One wanted offer per seller SKU; when two variants share a SKU the one with more stock wins, as today. */
export function wantedOffers(sources: Iterable<OfferSource>): { offers: Map<string, WantedOffer>; duplicated: string[]; withoutSku: number } {
  const offers = new Map<string, WantedOffer>(), duplicated: string[] = [];
  let withoutSku = 0;
  for (const source of sources) {
    const sku = amazonSellerSku(source.sku, source.barcode);
    if (!sku) { withoutSku++; continue; }
    const { qty, reason } = amazonQuantity(source);
    const offer: WantedOffer = { sku, qty, reason, price: amazonPrice(source), vendor: source.vendor, variantId: source.variantId };
    const twin = offers.get(sku);
    if (twin) {
      duplicated.push(sku);
      if (twin.qty >= offer.qty) continue;
    }
    offers.set(sku, offer);
  }
  return { offers, duplicated, withoutSku };
}

export type ListingRow = { sku: string; asin: string; status: string; price: number | null; qty: number; channel: string };
export type ListingProblem = "sells_without_stock" | "too_many" | "too_few" | "price" | "not_active" | "missing" | null;

/** The most serious difference between one live listing and what it should be. Overselling always comes first. */
export function listingProblem(listing: ListingRow | null, wanted: WantedOffer | null): ListingProblem {
  const want = wanted?.qty ?? 0;
  if (!listing) return want > 0 ? "missing" : null;
  if (!/^DEFAULT$/i.test(listing.channel || "DEFAULT")) return null; // stock held by Amazon is not ours to set
  if (listing.qty > 0 && want === 0) return "sells_without_stock";
  if (listing.qty > want) return "too_many";
  if (want > 0 && !/^active$/i.test(listing.status)) return "not_active";
  if (listing.qty < want) return "too_few";
  if (want > 0 && wanted?.price && listing.price !== null && Math.abs(listing.price - wanted.price.price) > 0.021) return "price";
  return null;
}
