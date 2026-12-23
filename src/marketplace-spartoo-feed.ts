import { MAX_FEED_XML_CHARS, child, childrenOf, parseXml, textOf, type XmlNode } from "./marketplace-spartoo.js";

/**
 * Spartoo product feed generated straight from Shopify data (replacement for the Channable
 * "Spartoo" channel, step S8 of PIANO-SOSTITUZIONE-CHANNABLE.md). Pure functions only: no I/O,
 * nothing here writes to Shopify or Spartoo. The Shopify reader and the HTTP route live elsewhere.
 *
 * Contract with Spartoo (see ops/amazon/SPARTOO-STORICO-EMAIL.md): `reference_partenaire` is the Shopify
 * product id and `size_reference` the Shopify variant id. They must stay identical to the Channable feed,
 * otherwise Spartoo charges a new validation and re-validates every product.
 */

export const SPARTOO_FEED_LANGUAGES = ["IT", "FR", "DE", "ES"] as const;
/** Channable sends every photo (14 seen live), so the cap only guards against absurd galleries. */
export const SPARTOO_MAX_PHOTOS = 20;
const EXCLUDED_PRODUCT_IDS = new Set(["10452557627733"]); // K-Way Emee, duplicate EAN (Channable rule "Escludi NO STOCK")
const GENDER_OVERRIDE_IDS = new Map([["52554530750805", "F"]]); // G-Star, fixed Channable exception
const COLOR_FALLBACK = 534; // "Vari"
export const SPARTOO_COLOR_IDS: Readonly<Record<string, number>> = {
  bianco: 1, giallo: 4, arancione: 7, arancio: 7, rosso: 8, rosa: 13, viola: 15, blu: 19, verde: 25,
  marrone: 28, grigio: 35, nero: 38, oro: 41, argento: 46, vari: 534, multicolore: 594, multi: 594, beige: 6887,
};

export type SourceVariant = {
  id: string; title: string; barcode: string | null; price: string | null; compareAtPrice: string | null; quantity: number;
};
export type SourceProduct = {
  id: string; vendor: string; title: string; productType: string; descriptionHtml: string;
  psCategory1: string | null; psCategory2: string | null; modelName: string | null;
  color: string | null; marketplaceColor: string | null; season: string | null;
  images: string[]; translations: { fr?: string; de?: string; es?: string }; variants: SourceVariant[];
  variantsTruncated?: boolean;
};
export type FeedSize = { name: string; quantity: number; reference: string; ean: string };
export type FeedLanguage = { code: string; name: string; description: string; color: string; price: number; discount: number | null };
export type FeedItem = {
  reference: string; manufacturer: string; sex: string | null; styleCode: string | null; colorId: number; colorName: string;
  name: string | null; quantity: number | null; sizes: FeedSize[]; photos: string[]; languages: FeedLanguage[];
};
export type FeedOptions = {
  /** reference_partenaire -> Spartoo category code, taken from the Channable feed until our own table exists. */
  styleByReference?: ReadonlyMap<string, string>;
};
export type IssueSummary = { count: number; sample: string[]; examples?: string[] };
export type FeedBuild = {
  items: FeedItem[];
  excluded: Record<string, number>;
  issues: Record<string, IssueSummary>;
};

export const gidNumber = (gid: string): string => /(\d+)$/.exec(gid)?.[1] ?? gid;

/** Channable rule "Escludi NO STOCK": 11 digits -> "00"+, 12 -> "0"+, must end up with 13 digits and not end with 000. */
export function normalizeBarcode(raw: string | null | undefined): string | null {
  const digits = (raw ?? "").trim();
  if (!/^\d+$/.test(digits)) return null;
  const padded = digits.length === 11 ? `00${digits}` : digits.length === 12 ? `0${digits}` : digits;
  return padded.length === 13 && !padded.endsWith("000") ? padded : null;
}

/** Same order as the Channable rules: Uomo -> H, then Donna -> F, then Accessori -> M (a later match wins). */
export function spartooGender(productId: string, variantIds: readonly string[], psCategory1: string | null): string | null {
  const fixed = GENDER_OVERRIDE_IDS.get(productId) ?? variantIds.map(id => GENDER_OVERRIDE_IDS.get(id)).find(Boolean);
  if (fixed) return fixed;
  const value = (psCategory1 ?? "").toLowerCase();
  let sex: string | null = null;
  if (value.includes("uomo")) sex = "H";
  if (value.includes("donna")) sex = "F";
  if (value.includes("accessori")) sex = "M";
  return sex;
}

export function spartooColor(color: string | null): { id: number; mapped: boolean } {
  const id = SPARTOO_COLOR_IDS[(color ?? "").trim().toLowerCase()];
  return id === undefined ? { id: COLOR_FALLBACK, mapped: false } : { id, mapped: true };
}

const JEANS_TYPES = /^(jeans|pantaloni|bermuda|gonne)$/i;
const LETTER_SIZE_TYPES = /^(cappelli e berretti|intimo)$/i;
// "TU" is deliberately NOT here: the live Channable feed sends "TU" as is (parity first, fix after the switch).
const UNIQUE_TITLES = new Set(["default title", "taglia unica", "un", "one", "unique", "u"]);

/** Size label as Spartoo wants it (rules of ops/amazon/CHANNABLE-REGOLE-SPARTOO.md §3.3; calibrated by the parity report). */
export function spartooSize(title: string, productType: string): string {
  let size = title.replace(/\s+/g, " ").trim();
  if (UNIQUE_TITLES.has(size.toLowerCase())) return "Unique";
  size = size.replace(/^(EU|IT|US)\s+/i, "").replace(/\s+(EU|IT)$/i, "");
  const letter: Record<string, string> = { "S/M": "S", "M/L": "M", "XS/S": "XS", XXXL: "3XL" };
  size = letter[size.toUpperCase()] ?? size;
  const numeric = /^\d+$/.test(size) ? Number(size) : null;
  if (numeric !== null && numeric >= 23 && numeric <= 40 && JEANS_TYPES.test(productType.trim())) return `US ${size}`;
  if (LETTER_SIZE_TYPES.test(productType.trim()) && /^(XXS|XS|S|M|L|XL|XXL|3XL)$/i.test(size)) return `EU ${size.toUpperCase()}`;
  return size;
}

const money = (v: string | null): number | null => {
  const n = v === null || v.trim() === "" ? NaN : Number(v.replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
};
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** A/I 2026-2027 seasons: the only season with a coefficient in the live Channable feed. */
const FW26 = /(A\/I\s*2026[-/ ]?(20)?27|A\/I\s*26|AW\s*26[-/ ]?27|FW\s*26|Autunno\s*\/?\s*Inverno\s*2026)/i;

/**
 * Net effect of the Channable price rules (CHANNABLE-REGOLE-SPARTOO.md §3.4), calibrated on the live Channable feed
 * (1,173 products compared): the sale price is the Shopify price, except A/I 2026-2027 (compare-at x0.92: 736 for 800,
 * 48.76 for 53 even when compare-at equals the price) and Sprayground / Saint Barth (compare-at x1.10). A higher
 * compare-at price becomes the list price and the sale price the discount. P/E 2026 and older seasons use the shop price.
 * Open: one American Needle S/S 2024 hat (price 27.93, compare-at 39.90) is sent by Channable without discount.
 */
export function spartooPrices(priceRaw: string | null, compareAtRaw: string | null, vendor: string, season: string | null): { list: number; discount: number | null } | null {
  const price = money(priceRaw), cmp = money(compareAtRaw), s = season ?? "";
  if (price === null && cmp === null) return null;
  let sale: number;
  if (cmp === null) sale = price as number;
  else {
    sale = price ?? cmp;
    if (FW26.test(s)) sale = cmp * 0.92;
    if (/sprayground/i.test(vendor) || /saint barth/i.test(vendor)) sale = cmp * 1.1;
    if (price !== null && cmp < price) sale = price;
  }
  sale = round2(sale);
  return cmp !== null && cmp > sale ? { list: round2(cmp), discount: sale } : { list: sale, discount: null };
}

export function htmlToText(html: string): string {
  return html
    .replace(/<\s*(br|\/p|\/li|\/div|\/h[1-6])\s*\/?>/gi, "\n").replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
}

// ---------------------------------------------------------------------------
// Shape of one product node returned by the read-only Shopify query (see marketplace-spartoo-feed-shopify.ts)
// ---------------------------------------------------------------------------
type Meta = { value?: string | null } | null;
type Translation = { key: string; value: string };
export type ShopifyFeedNode = {
  id: string; title: string; vendor: string; productType: string; descriptionHtml: string;
  psc1: Meta; psc2: Meta; model: Meta; mcolor: Meta;
  color: { reference?: { field?: { value?: string | null } | null } | null } | null;
  season: { reference?: { name?: { value?: string | null } | null; year?: { value?: string | null } | null } | null } | null;
  trFr: Translation[]; trDe: Translation[]; trEs: Translation[];
  media: { nodes: Array<{ image?: { url?: string } | null }> };
  variants: { pageInfo: { hasNextPage: boolean }; nodes: Array<{ id: string; title: string; barcode: string | null; price: string | null; compareAtPrice: string | null; inventoryQuantity: number | null }> };
};

const body = (list: Translation[]) => list.find(t => t.key === "body_html")?.value;

export function mapShopifyNode(node: ShopifyFeedNode): SourceProduct {
  const seasonRef = node.season?.reference;
  const season = [seasonRef?.name?.value, seasonRef?.year?.value].filter(Boolean).join(" ") || null;
  const variants: SourceVariant[] = node.variants.nodes.map(v => ({
    id: v.id, title: v.title, barcode: v.barcode, price: v.price, compareAtPrice: v.compareAtPrice, quantity: v.inventoryQuantity ?? 0,
  }));
  return {
    id: node.id, vendor: node.vendor, title: node.title, productType: node.productType, descriptionHtml: node.descriptionHtml ?? "",
    psCategory1: node.psc1?.value ?? null, psCategory2: node.psc2?.value ?? null, modelName: node.model?.value ?? null,
    color: node.color?.reference?.field?.value ?? null, marketplaceColor: node.mcolor?.value ?? null, season,
    images: node.media.nodes.map(m => m.image?.url ?? "").filter(Boolean),
    translations: { fr: body(node.trFr), de: body(node.trDe), es: body(node.trEs) },
    variants, variantsTruncated: node.variants.pageInfo.hasNextPage,
  };
}


function addIssue(issues: Record<string, IssueSummary>, name: string, reference: string, values?: [string, string]) {
  const entry = issues[name] ?? (issues[name] = { count: 0, sample: [] });
  entry.count++;
  if (entry.sample.length < 8) entry.sample.push(reference);
  // Catalogue values only (prices, names, sizes): a few "ours vs reference" pairs make a mismatch diagnosable.
  if (values && (entry.examples ??= []).length < 6) entry.examples.push(`${reference}: ours=${values[0].slice(0, 60)} | reference=${values[1].slice(0, 60)}`);
}

export function buildSpartooFeed(products: readonly SourceProduct[], options: FeedOptions = {}): FeedBuild {
  const items: FeedItem[] = [];
  const excluded: Record<string, number> = {};
  const issues: Record<string, IssueSummary> = {};
  const skip = (reason: string) => { excluded[reason] = (excluded[reason] ?? 0) + 1; };
  for (const product of products) {
    const reference = gidNumber(product.id);
    if (EXCLUDED_PRODUCT_IDS.has(reference)) { skip("fixed_exclusion"); continue; }
    const sizes: FeedSize[] = [];
    const seen = new Set<string>();
    for (const variant of product.variants) {
      if (variant.quantity <= 0) { skip("variant_no_stock"); continue; }
      const ean = normalizeBarcode(variant.barcode);
      if (!ean) { skip("variant_barcode_invalid"); continue; }
      const name = spartooSize(variant.title, product.productType);
      if (seen.has(name)) addIssue(issues, "size_duplicate", reference);
      seen.add(name);
      sizes.push({ name, quantity: variant.quantity, reference: gidNumber(variant.id), ean });
    }
    if (product.variantsTruncated) addIssue(issues, "variants_truncated", reference);
    if (sizes.length === 0) { skip("product_without_eligible_size"); continue; }
    const first = product.variants.find(v => sizes.some(s => s.reference === gidNumber(v.id))) ?? product.variants[0];
    const sex = spartooGender(reference, product.variants.map(v => gidNumber(v.id)), product.psCategory1);
    const color = spartooColor(product.color);
    const prices = spartooPrices(first?.price ?? null, first?.compareAtPrice ?? null, product.vendor, product.season);
    const styleCode = options.styleByReference?.get(reference) ?? null;
    const name = (product.modelName ?? "").trim() || null;
    const photos = [...new Set(product.images.filter(Boolean))].slice(0, SPARTOO_MAX_PHOTOS);
    if (!name) addIssue(issues, "name_missing", reference);
    if (!sex) addIssue(issues, "gender_missing", reference);
    if (!styleCode) addIssue(issues, "style_missing", reference);
    if (!color.mapped) addIssue(issues, "color_unmapped", reference);
    if (!prices) addIssue(issues, "price_missing", reference);
    if (photos.length === 0) addIssue(issues, "photos_missing", reference);
    const itText = htmlToText(product.descriptionHtml);
    if (!itText) addIssue(issues, "description_missing", reference);
    const colorName = (product.marketplaceColor ?? product.color ?? "").trim();
    const languages: FeedLanguage[] = SPARTOO_FEED_LANGUAGES.map(code => {
      const translated = code === "IT" ? itText : htmlToText(product.translations[code.toLowerCase() as "fr" | "de" | "es"] ?? "");
      if (code !== "IT" && !translated) addIssue(issues, `translation_missing_${code.toLowerCase()}`, reference);
      return { code, name: name ?? "", description: translated || itText, color: colorName, price: prices?.list ?? 0, discount: prices?.discount ?? null };
    });
    items.push({
      reference, manufacturer: product.vendor, sex, styleCode, colorId: color.id, colorName, name,
      quantity: sizes.length === 1 ? sizes[0].quantity : null, sizes, photos, languages,
    });
  }
  return { items, excluded, issues };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const cdata = (s: string) => `<![CDATA[${s.replace(/\]\]>/g, "]]]]><![CDATA[>")}]]>`;
const num = (n: number) => String(n);

export function renderSpartooFeedXml(items: readonly FeedItem[]): string {
  const out: string[] = ['<?xml version="1.0" encoding="UTF-8"?>', "<root><products>"];
  for (const item of items) {
    out.push("<product>");
    out.push(`<color_id>${item.colorId}</color_id>`);
    if (item.name) out.push(`<product_name>${cdata(item.name)}</product_name>`);
    if (item.quantity !== null) out.push(`<product_quantity>${num(item.quantity)}</product_quantity>`);
    if (item.sex) out.push(`<product_sex>${item.sex}</product_sex>`);
    if (item.styleCode) out.push(`<product_style>${esc(item.styleCode)}</product_style>`);
    out.push(`<reference_partenaire>${esc(item.reference)}</reference_partenaire>`);
    out.push(`<manufacturers_name>${cdata(item.manufacturer)}</manufacturers_name>`);
    out.push("<languages>");
    for (const l of item.languages) {
      out.push("<language>", `<code>${l.code}</code>`, `<product_name>${cdata(l.name)}</product_name>`,
        `<product_description>${cdata(l.description)}</product_description>`, `<product_color>${cdata(l.color)}</product_color>`,
        `<product_price>${l.price.toFixed(2)}</product_price>`);
      if (l.discount !== null) out.push(`<discount><startdate></startdate><stopdate></stopdate><price_discount>${l.discount.toFixed(2)}</price_discount><rate></rate></discount>`);
      out.push("</language>");
    }
    out.push("</languages>", "<size_list>");
    for (const s of item.sizes) out.push(`<size><size_name>${esc(s.name)}</size_name><size_quantity>${num(s.quantity)}</size_quantity><size_reference>${esc(s.reference)}</size_reference><ean>${esc(s.ean)}</ean></size>`);
    out.push("</size_list>", "<photos>");
    item.photos.forEach((url, i) => out.push(`<url${i + 1}>${esc(url)}</url${i + 1}>`));
    out.push("</photos>", "</product>");
  }
  out.push("</products></root>");
  return out.join("\n");
}

// ---------------------------------------------------------------------------
// Reading a feed (ours or Channable's) back into a comparable shape
// ---------------------------------------------------------------------------
export type ParsedProduct = {
  reference: string; sex: string; style: string; colorId: string; name: string; manufacturer: string;
  sizes: Array<{ name: string; quantity: string; reference: string; ean: string }>;
  priceIt: string; discountIt: string; descriptionLengthIt: number; photos: number;
};

function parseProduct(node: XmlNode): ParsedProduct {
  const languages = childrenOf(child(node, "languages"), "language");
  const it = languages.find(l => textOf(l, "code").trim().toUpperCase() === "IT") ?? languages[0];
  const sizes = childrenOf(child(node, "size_list"), "size").map(s => ({
    name: textOf(s, "size_name").trim(), quantity: textOf(s, "size_quantity").trim(),
    reference: textOf(s, "size_reference").trim(), ean: textOf(s, "ean").trim(),
  }));
  return {
    reference: textOf(node, "reference_partenaire").trim(), sex: textOf(node, "product_sex").trim(),
    style: textOf(node, "product_style").trim(), colorId: textOf(node, "color_id").trim(),
    name: (textOf(node, "product_name") || textOf(it, "product_name")).trim(), manufacturer: textOf(node, "manufacturers_name").trim(),
    sizes, priceIt: textOf(it, "product_price").trim(), discountIt: textOf(child(it, "discount"), "price_discount").trim(),
    descriptionLengthIt: textOf(it, "product_description").trim().length, photos: child(node, "photos")?.children.length ?? 0,
  };
}

export function parseSpartooFeedXml(xml: string): Map<string, ParsedProduct> {
  const root = parseXml(xml, MAX_FEED_XML_CHARS);
  const out = new Map<string, ParsedProduct>();
  for (const node of childrenOf(child(root, "products"), "product")) {
    const parsed = parseProduct(node);
    if (parsed.reference) out.set(parsed.reference, parsed);
  }
  return out;
}

export function parsedFromItems(items: readonly FeedItem[]): Map<string, ParsedProduct> {
  return parseSpartooFeedXml(renderSpartooFeedXml(items));
}

/** Spartoo category code per reference, read from the Channable feed (our own table comes later). */
export function styleMapFromParsed(parsed: ReadonlyMap<string, ParsedProduct>): Map<string, string> {
  const map = new Map<string, string>();
  for (const [reference, p] of parsed) if (p.style) map.set(reference, p.style);
  return map;
}

export type FeedComparison = {
  ours: number; reference_feed: number; both: number;
  only_ours: IssueSummary; only_reference: IssueSummary;
  references_identical: boolean; size_references_identical: boolean;
  mismatches: Record<string, IssueSummary>;
  /** Products carrying a promotional price on each side. */
  discounted: { ours: number; reference: number };
};

const sameNum = (a: string, b: string) => a === b || (a !== "" && b !== "" && Number(a) === Number(b));

/** Shopify answers "Throttled" when the query-cost bucket is empty; waiting a moment refills it. */
export function isThrottledError(error: unknown): boolean {
  return /throttled/i.test(error instanceof Error ? error.message : "");
}

export async function withThrottleRetry<T>(
  run: () => Promise<T>,
  options: { sleep: (ms: number) => Promise<void>; now: () => number; deadline: number; waitMs?: number; maxRetries?: number },
): Promise<T> {
  const waitMs = options.waitMs ?? 2500, maxRetries = options.maxRetries ?? 8;
  for (let attempt = 0; ; attempt++) {
    try { return await run(); }
    catch (error) {
      if (!isThrottledError(error) || attempt >= maxRetries || options.now() + waitMs >= options.deadline) throw error;
      await options.sleep(waitMs);
    }
  }
}

/** A partial Shopify read covers a contiguous range of product ids; only the reference products in that range are comparable. */
export function referenceInIdRange(reference: ReadonlyMap<string, ParsedProduct>, minId: number, maxId: number): Map<string, ParsedProduct> {
  const out = new Map<string, ParsedProduct>();
  for (const [key, value] of reference) {
    const id = /^\d{1,16}$/.test(key) ? Number(key) : NaN;
    if (Number.isSafeInteger(id) && id >= minId && id <= maxId) out.set(key, value);
  }
  return out;
}

/** `reference` is the live Channable feed. Product ids only are listed as samples. */
export function compareSpartooFeeds(ours: ReadonlyMap<string, ParsedProduct>, reference: ReadonlyMap<string, ParsedProduct>): FeedComparison {
  const onlyOurs: string[] = [], onlyRef: string[] = [];
  const mismatches: Record<string, IssueSummary> = {};
  let both = 0, sizeRefsIdentical = true;
  const miss = (field: string, ref: string, values?: [string, string]) => addIssue(mismatches, field, ref, values);
  let discountedOurs = 0, discountedRef = 0;
  for (const [ref, mine] of ours) {
    const theirs = reference.get(ref);
    if (!theirs) { onlyOurs.push(ref); continue; }
    both++;
    if (mine.discountIt !== "") discountedOurs++;
    if (theirs.discountIt !== "") discountedRef++;
    if (mine.sex !== theirs.sex) miss("sex", ref, [String(mine.sex), String(theirs.sex)]);
    if (mine.style !== theirs.style) miss("style", ref, [String(mine.style), String(theirs.style)]);
    if (mine.colorId !== theirs.colorId) miss("color_id", ref, [String(mine.colorId), String(theirs.colorId)]);
    if (mine.name !== theirs.name) miss("name", ref, [String(mine.name), String(theirs.name)]);
    if (mine.manufacturer !== theirs.manufacturer) miss("manufacturer", ref, [mine.manufacturer, theirs.manufacturer]);
    if (!sameNum(mine.priceIt, theirs.priceIt)) miss("price_list", ref, [mine.priceIt, theirs.priceIt]);
    if (!sameNum(mine.discountIt, theirs.discountIt)) miss("price_discount", ref, [mine.discountIt || "none", theirs.discountIt || "none"]);
    if (mine.photos !== theirs.photos) miss("photo_count", ref, [String(mine.photos), String(theirs.photos)]);
    const mineSizes = new Map(mine.sizes.map(s => [s.reference, s])), theirSizes = new Map(theirs.sizes.map(s => [s.reference, s]));
    const sameRefs = mineSizes.size === theirSizes.size && [...mineSizes.keys()].every(k => theirSizes.has(k));
    if (!sameRefs) { miss("size_references", ref); sizeRefsIdentical = false; }
    else for (const [k, s] of mineSizes) {
      const t = theirSizes.get(k)!;
      if (s.name !== t.name) miss("size_name", ref, [s.name, t.name]);
      if (!sameNum(s.quantity, t.quantity)) miss("size_quantity", ref, [s.quantity, t.quantity]);
      if (s.ean !== t.ean) miss("size_ean", ref, [s.ean, t.ean]);
    }
  }
  for (const ref of reference.keys()) if (!ours.has(ref)) onlyRef.push(ref);
  const summary = (list: string[]): IssueSummary => ({ count: list.length, sample: list.slice(0, 8) });
  return {
    ours: ours.size, reference_feed: reference.size, both,
    only_ours: summary(onlyOurs), only_reference: summary(onlyRef),
    references_identical: onlyOurs.length === 0 && onlyRef.length === 0,
    size_references_identical: sizeRefsIdentical && onlyOurs.length === 0 && onlyRef.length === 0,
    mismatches, discounted: { ours: discountedOurs, reference: discountedRef },
  };
}
