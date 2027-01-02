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

// ---------------------------------------------------------------------------
// What differs between the live offers and the shop, and whether it is too much to send unseen.
// ---------------------------------------------------------------------------
export type ListedOffer = { sku: string; status: string | null; channel: string | null; price: number | null; qty: number | null };
export type OfferChange = { sku: string; qty: { from: number; to: number } | null; price: { from: number | null; to: OfferPrice } | null };

export function offerChanges(listed: readonly ListedOffer[], offers: ReadonlyMap<string, WantedOffer>): OfferChange[] {
  const out: OfferChange[] = [];
  for (const l of listed) {
    if (l.qty === null || (l.channel && !/^DEFAULT$/i.test(l.channel))) continue; // not on Amazon yet, or stock held by Amazon
    const want = offers.get(l.sku), qty = want?.qty ?? 0;
    const price = want?.price && qty > 0 && (l.price === null || Math.abs(l.price - want.price.price) > 0.021) ? { from: l.price, to: want.price } : null;
    const change = l.qty !== qty ? { from: l.qty, to: qty } : null;
    if (change || price) out.push({ sku: l.sku, qty: change, price });
  }
  // Fewer pieces first: overselling costs more than a missed sale.
  return out.sort((a, b) => ((a.qty ? a.qty.to - a.qty.from : 0) - (b.qty ? b.qty.to - b.qty.from : 0)) || a.sku.localeCompare(b.sku));
}

/** A wrong rule or a wrong reading shows up as a wave of changes. Above this share of the live offers a person decides. */
const MAX_PRICE_SHARE = 0.25, MAX_ZERO_SHARE = 0.15;
export type BulkHold = "too_many_offers_to_zero" | "too_many_price_changes";
export function bulkHold(listed: readonly ListedOffer[], changes: readonly OfferChange[]): BulkHold | null {
  const live = listed.filter(l => (l.qty ?? 0) > 0).length;
  if (live < 40) return null;
  if (changes.filter(c => c.qty && c.qty.from > 0 && c.qty.to === 0).length > live * MAX_ZERO_SHARE) return "too_many_offers_to_zero";
  return changes.filter(c => c.price).length > live * MAX_PRICE_SHARE ? "too_many_price_changes" : null;
}

export type OffersPlan = {
  on_sale: number; messages: number;
  stock: { changes: number; fewer: number; more: number; to_zero: number; back_from_zero: number };
  price: { changes: number; up: number; down: number; over_20_percent: number };
  held: BulkHold | null;
};
const SAMPLES = 15;
/**
 * The dry run of the writer: what it would send if the market were ours. Nothing is sent from here. `plan` is numbers only;
 * `detail` names brands and SKUs and stays in the private report.
 */
export function offersPlan(listed: readonly ListedOffer[], offers: ReadonlyMap<string, WantedOffer>) {
  const changes = offerChanges(listed, offers);
  const stock = changes.flatMap(c => c.qty ? [{ sku: c.sku, ...c.qty }] : []);
  const price = changes.flatMap(c => c.price ? [{ sku: c.sku, from: c.price.from, to: c.price.to.price }] : []);
  const toZero = stock.filter(s => s.from > 0 && s.to === 0);
  const ratio = (p: { from: number | null; to: number }) => p.from ? (p.to - p.from) / p.from : 0;
  const plan: OffersPlan = {
    on_sale: listed.filter(l => (l.qty ?? 0) > 0).length, messages: changes.length,
    stock: {
      changes: stock.length, fewer: stock.filter(s => s.to < s.from).length, more: stock.filter(s => s.to > s.from).length,
      to_zero: toZero.length, back_from_zero: stock.filter(s => s.from === 0 && s.to > 0).length,
    },
    price: { changes: price.length, up: price.filter(p => ratio(p) > 0).length, down: price.filter(p => ratio(p) < 0).length, over_20_percent: price.filter(p => Math.abs(ratio(p)) > 0.2).length },
    held: bulkHold(listed, changes),
  };
  const vendorOf = (sku: string) => offers.get(sku)?.vendor ?? "not_on_shopify";
  const priceByVendor: Record<string, { up: number; down: number }> = {}, zeroByReason: Record<string, number> = {};
  for (const p of price) { const v = (priceByVendor[vendorOf(p.sku)] ??= { up: 0, down: 0 }); if (ratio(p) > 0) v.up++; else if (ratio(p) < 0) v.down++; }
  for (const z of toZero) { const reason = offers.get(z.sku)?.reason ?? "not_on_shopify"; zeroByReason[reason] = (zeroByReason[reason] ?? 0) + 1; }
  const detail = {
    price_by_vendor: priceByVendor, zero_by_reason: zeroByReason,
    largest_price_changes: [...price].sort((a, b) => Math.abs(ratio(b)) - Math.abs(ratio(a)) || a.sku.localeCompare(b.sku)).slice(0, SAMPLES).map(p => ({ ...p, vendor: vendorOf(p.sku) })),
    to_zero: toZero.slice(0, SAMPLES).map(z => ({ sku: z.sku, from: z.from, vendor: vendorOf(z.sku) })),
  };
  return { plan, detail };
}
