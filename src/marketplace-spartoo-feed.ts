import { MAX_FEED_XML_CHARS, child, childrenOf, parseXml, textOf, type XmlNode } from "./marketplace-spartoo.js";
import { categoryFromName, chooseCategory, colorNameIn, deriveModelName, deriveSpartooGender, inFrenchSales, repairSpartooSize, type CategoryModel } from "./marketplace-spartoo-rules.js";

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
  tags?: readonly string[];
  /** When the product went on sale in the shop (Shopify publishedAt, else createdAt): needed for the French sales flag. */
  onSaleSince?: string | null;
};
export type FeedSize = { name: string; quantity: number; reference: string; ean: string };
export type FeedLanguage = { code: string; name: string; description: string; color: string; price: number; discount: number | null; sales?: boolean };
export type FeedItem = {
  reference: string; manufacturer: string; sex: string | null; styleCode: string | null; colorId: number; colorName: string;
  name: string | null; quantity: number | null; sizes: FeedSize[]; photos: string[]; languages: FeedLanguage[];
};
/** Texts already published on Spartoo for one reference, per language code (FR, DE, ES). */
export type SeedTexts = Readonly<Record<string, string>>;
export type FeedOptions = {
  /** reference_partenaire -> Spartoo category code: first read from the Channable feed, then kept by the feed engine. */
  styleByReference?: ReadonlyMap<string, string>;
  /** Translated descriptions already live, used when Shopify has no translation of its own. */
  textsByReference?: ReadonlyMap<string, SeedTexts>;
  /** What the live catalogue does per product type and gender, for products without a code of their own. */
  categoryModel?: CategoryModel;
  /** Products already sent to Spartoo: whatever they show today stays as it is, improvements start with new products. */
  liveReferences?: ReadonlySet<string>;
  /** Fill the values Spartoo refuses today (gender, model name, size label, category). Off = exact parity with Channable. */
  repair?: boolean;
  /** Leave out products Spartoo would refuse anyway and list them in `rejected`. */
  excludeFatal?: boolean;
  /** Clock for the French sales flag; without it the flag is never sent. */
  now?: number;
  /** How many references each issue lists (the private report wants more than the public one). */
  sampleSize?: SampleSize;
};
export type IssueSummary = { count: number; sample: string[]; examples?: string[] };
export type RejectedProduct = { reference: string; reasons: string[] };
export type FeedBuild = {
  items: FeedItem[];
  excluded: Record<string, number>;
  issues: Record<string, IssueSummary>;
  /** What `repair` filled in, by kind. */
  repairs: Record<string, IssueSummary>;
  /** Products left out by `excludeFatal`, with what is missing in Shopify. */
  rejected: RejectedProduct[];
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
  tags?: string[]; publishedAt?: string | null; createdAt?: string | null;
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
    tags: node.tags ?? [], onSaleSince: node.publishedAt ?? node.createdAt ?? null,
  };
}

type SampleSize = { samples: number; examples: number };
const SMALL_SAMPLE: SampleSize = { samples: 8, examples: 6 };
function addIssue(issues: Record<string, IssueSummary>, name: string, reference: string, values?: [string, string], size: SampleSize = SMALL_SAMPLE) {
  const entry = issues[name] ?? (issues[name] = { count: 0, sample: [] });
  entry.count++;
  if (entry.sample.length < size.samples) entry.sample.push(reference);
  // Catalogue values only (prices, names, sizes): a few "ours vs reference" pairs make a mismatch diagnosable.
  if (values && (entry.examples ??= []).length < size.examples) entry.examples.push(`${reference}: ours=${values[0].slice(0, 60)} | reference=${values[1].slice(0, 60)}`);
}

export type FeedBuilder = { add(product: SourceProduct): FeedItem | null; summary(): Omit<FeedBuild, "items"> };

/** One product in, one feed item out (or null when it is left out). Keeps only counters, so a caller can stream. */
export function createFeedBuilder(options: FeedOptions = {}): FeedBuilder {
  const excluded: Record<string, number> = {};
  const issues: Record<string, IssueSummary> = {};
  const repairs: Record<string, IssueSummary> = {};
  const rejected: RejectedProduct[] = [];
  const eans = new Map<string, string>();
  const repair = options.repair === true;
  const size = options.sampleSize ?? SMALL_SAMPLE;
  const issue = (into: Record<string, IssueSummary>, name: string, reference: string, values?: [string, string]) => addIssue(into, name, reference, values, size);
  const skip = (reason: string) => { excluded[reason] = (excluded[reason] ?? 0) + 1; };
  const add = (product: SourceProduct): FeedItem | null => {
    const reference = gidNumber(product.id);
    if (EXCLUDED_PRODUCT_IDS.has(reference)) { skip("fixed_exclusion"); return null; }
    let sizes: FeedSize[] = [];
    const seen = new Map<string, FeedSize>();
    let sizeRepaired: [string, string] | null = null;
    for (const variant of product.variants) {
      if (variant.quantity <= 0) { skip("variant_no_stock"); continue; }
      const ean = normalizeBarcode(variant.barcode);
      if (!ean) { skip("variant_barcode_invalid"); continue; }
      let name = spartooSize(variant.title, product.productType);
      const fixed = repair ? repairSpartooSize(name, product.productType, product.vendor) : null;
      if (fixed) { sizeRepaired = [fixed, name]; name = fixed; }
      const size: FeedSize = { name, quantity: variant.quantity, reference: gidNumber(variant.id), ean };
      const twin = seen.get(name);
      if (twin) {
        issue(issues, "size_duplicate", reference);
        // Spartoo refuses the whole product when a size appears twice: keep the variant with more stock.
        if (repair) {
          if (twin.quantity >= size.quantity) continue;
          sizes = sizes.filter(s => s !== twin);
        }
      }
      seen.set(name, size);
      sizes.push(size);
    }
    if (product.variantsTruncated) issue(issues, "variants_truncated", reference);
    if (sizes.length === 0) { skip("product_without_eligible_size"); return null; }
    const first = product.variants.find(v => sizes.some(s => s.reference === gidNumber(v.id))) ?? product.variants[0];
    const itText = htmlToText(product.descriptionHtml);
    let sex = spartooGender(reference, product.variants.map(v => gidNumber(v.id)), product.psCategory1);
    if (!sex) issue(issues, "gender_missing", reference);
    if (!sex && repair) {
      sex = deriveSpartooGender({ psCategory1: product.psCategory1, tags: product.tags ?? [], title: product.title, productType: product.productType });
      if (sex) issue(repairs, "gender", reference, [sex, product.psCategory1 ?? "none"]);
    }
    const color = spartooColor(product.color);
    const prices = spartooPrices(first?.price ?? null, first?.compareAtPrice ?? null, product.vendor, product.season);
    const liveCode = options.styleByReference?.get(reference) ?? null;
    let styleCode = liveCode;
    if (!liveCode || liveCode === "0") issue(issues, "style_missing", reference);
    if (repair) {
      const named = categoryFromName({ reference, title: product.title, productType: product.productType, description: itText, sex });
      const choice = chooseCategory({ liveCode, productType: product.productType, sex, model: options.categoryModel, named });
      styleCode = choice.code;
      if (choice.code && choice.code !== liveCode) issue(repairs, "category", reference, [choice.code, `${liveCode ?? "none"} ${choice.source}:${product.productType}`]);
    }
    let name = (product.modelName ?? "").trim() || null;
    if (!name) issue(issues, "name_missing", reference);
    if (!name && repair) {
      name = deriveModelName({ title: product.title, vendor: product.vendor });
      if (name) issue(repairs, "name", reference, [name, product.title]);
    }
    if (sizeRepaired) issue(repairs, "size", reference, sizeRepaired);
    const photos = [...new Set(product.images.filter(Boolean))].slice(0, SPARTOO_MAX_PHOTOS);
    if (!color.mapped) issue(issues, "color_unmapped", reference);
    if (!prices) issue(issues, "price_missing", reference);
    if (photos.length === 0) issue(issues, "photos_missing", reference);
    if (options.excludeFatal) {
      const reasons = [!sex && "gender", !styleCode && "category", !prices && "price", photos.length === 0 && "photos"].filter((r): r is string => typeof r === "string");
      if (reasons.length) { rejected.push({ reference, reasons }); skip("product_refused_by_spartoo_rules"); return null; }
    }
    for (const size of sizes) {
      const other = eans.get(size.ean);
      if (other !== undefined && other !== reference) issue(issues, "ean_on_two_products", reference, [size.ean, other]);
      else eans.set(size.ean, reference);
    }
    if (!itText) issue(issues, "description_missing", reference);
    // The live feed sends the colour text only when the marketplace metafield has one.
    const liveColor = (product.marketplaceColor ?? "").trim();
    const fillColor = repair && liveColor === "" && !options.liveReferences?.has(reference);
    const colorName = liveColor || (fillColor ? colorNameIn(product.color, "IT") : "");
    const seeds = options.textsByReference?.get(reference);
    const frenchSales = options.now !== undefined && prices?.discount != null && inFrenchSales(options.now, product.onSaleSince);
    const languages: FeedLanguage[] = SPARTOO_FEED_LANGUAGES.map(code => {
      const own = code === "IT" ? itText : htmlToText(product.translations[code.toLowerCase() as "fr" | "de" | "es"] ?? "");
      const translated = own || (code === "IT" ? "" : seeds?.[code] ?? "");
      if (code !== "IT" && !translated) issue(issues, `translation_missing_${code.toLowerCase()}`, reference);
      return {
        code, name: name ?? "", description: translated || itText, color: liveColor || (fillColor ? colorNameIn(product.color, code) : ""), price: prices?.list ?? 0, discount: prices?.discount ?? null,
        ...(code === "FR" && frenchSales ? { sales: true } : {}),
      };
    });
    return {
      reference, manufacturer: product.vendor, sex, styleCode, colorId: color.id, colorName, name,
      quantity: sizes.length === 1 ? sizes[0].quantity : null, sizes, photos, languages,
    };
  };
  return { add, summary: () => ({ excluded, issues, repairs, rejected }) };
}

export function buildSpartooFeed(products: readonly SourceProduct[], options: FeedOptions = {}): FeedBuild {
  const builder = createFeedBuilder(options);
  const items = products.map(builder.add).filter((item): item is FeedItem => item !== null);
  return { items, ...builder.summary() };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const cdata = (s: string) => `<![CDATA[${s.replace(/\]\]>/g, "]]]]><![CDATA[>")}]]>`;
const num = (n: number) => String(n);

export const SPARTOO_FEED_HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n<root><products>\n';
export const SPARTOO_FEED_TAIL = "</products></root>";

export function renderSpartooFeedItem(item: FeedItem): string {
  const out: string[] = ["<product>"];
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
    if (l.discount !== null) out.push(`<discount><startdate></startdate><stopdate></stopdate><price_discount>${l.discount.toFixed(2)}</price_discount><rate></rate>${l.sales ? "<sales>1</sales>" : ""}</discount>`);
    out.push("</language>");
  }
  out.push("</languages>", "<size_list>");
  for (const s of item.sizes) out.push(`<size><size_name>${esc(s.name)}</size_name><size_quantity>${num(s.quantity)}</size_quantity><size_reference>${esc(s.reference)}</size_reference><ean>${esc(s.ean)}</ean></size>`);
  out.push("</size_list>", "<photos>");
  item.photos.forEach((url, i) => out.push(`<url${i + 1}>${esc(url)}</url${i + 1}>`));
  out.push("</photos>", "</product>");
  return out.join("\n") + "\n";
}

export function renderSpartooFeedXml(items: readonly FeedItem[]): string {
  return SPARTOO_FEED_HEAD + items.map(renderSpartooFeedItem).join("") + SPARTOO_FEED_TAIL;
}

// ---------------------------------------------------------------------------
// Reading a feed (ours or Channable's) back into a comparable shape
// ---------------------------------------------------------------------------
/** Fingerprint of a description: enough to say "same text" without keeping megabytes of it in memory. */
export type TextPrint = { length: number; hash: number; head: string; html: boolean };
export type ParsedLanguage = { name: string; color: string; price: string; discount: string; description: TextPrint };
export type ParsedProduct = {
  reference: string; sex: string; style: string; colorId: string; name: string; manufacturer: string;
  sizes: Array<{ name: string; quantity: string; reference: string; ean: string }>;
  priceIt: string; discountIt: string; descriptionLengthIt: number; photos: number;
  photoUrls: string[]; languages: Record<string, ParsedLanguage>;
};

const flat = (s: string) => htmlToText(s).replace(/\s+/g, " ").trim();
export function textPrint(raw: string): TextPrint {
  const text = flat(raw);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return { length: text.length, hash, head: text.slice(0, 60), html: /<[a-z][^>]*>/i.test(raw) };
}

export function parseFeedProduct(node: XmlNode): ParsedProduct {
  const nodes = childrenOf(child(node, "languages"), "language");
  const languages: Record<string, ParsedLanguage> = {};
  for (const l of nodes) {
    languages[textOf(l, "code").trim().toUpperCase() || "?"] = {
      name: textOf(l, "product_name").trim(), color: textOf(l, "product_color").trim(), price: textOf(l, "product_price").trim(),
      discount: textOf(child(l, "discount"), "price_discount").trim(), description: textPrint(textOf(l, "product_description")),
    };
  }
  const it = languages.IT ?? Object.values(languages)[0];
  const sizes = childrenOf(child(node, "size_list"), "size").map(s => ({
    name: textOf(s, "size_name").trim(), quantity: textOf(s, "size_quantity").trim(),
    reference: textOf(s, "size_reference").trim(), ean: textOf(s, "ean").trim(),
  }));
  const photoUrls = (child(node, "photos")?.children ?? []).map(p => p.text.trim());
  return {
    reference: textOf(node, "reference_partenaire").trim(), sex: textOf(node, "product_sex").trim(),
    style: textOf(node, "product_style").trim(), colorId: textOf(node, "color_id").trim(),
    name: textOf(node, "product_name").trim() || (it?.name ?? ""), manufacturer: textOf(node, "manufacturers_name").trim(),
    sizes, priceIt: it?.price ?? "", discountIt: it?.discount ?? "",
    descriptionLengthIt: it?.description.length ?? 0, photos: photoUrls.length, photoUrls, languages,
  };
}

/**
 * Reads a feed one <product> at a time from chunks of text. The whole file is tens of MB and each product is
 * independent, so only one product is in memory at any moment. The envelope is still checked: a truncated download
 * must not look complete.
 */
export function createFeedReader(visit: (node: XmlNode) => void): { push(chunk: string): void; end(): number } {
  const OPEN = "<product>", CLOSE = "</product>";
  let buffer = "", head = "", tail = "", total = 0, count = 0;
  const drain = () => {
    let pos = 0;
    for (;;) {
      const start = buffer.indexOf(OPEN, pos);
      if (start < 0) { pos = Math.max(pos, buffer.length - OPEN.length); break; }
      let end = buffer.indexOf(CLOSE, start);
      while (end >= 0) {
        const segment = buffer.slice(start, end);
        if (segment.lastIndexOf("<![CDATA[") <= segment.lastIndexOf("]]>")) break; // the closing tag is markup, not text inside CDATA
        end = buffer.indexOf(CLOSE, end + CLOSE.length);
      }
      if (end < 0) { pos = start; break; }
      visit(parseXml(buffer.slice(start, end + CLOSE.length), MAX_FEED_XML_CHARS));
      count++;
      pos = end + CLOSE.length;
    }
    buffer = buffer.slice(pos);
  };
  return {
    push(chunk) {
      total += chunk.length;
      if (total > MAX_FEED_XML_CHARS) throw new Error("spartoo_xml_invalid");
      if (head.length < 2000) head += chunk.slice(0, 2000 - head.length);
      tail = (tail + chunk).slice(-200);
      buffer += chunk;
      drain();
    },
    end() {
      if (!/<root[\s>]/.test(head) || !tail.trimEnd().endsWith("</root>") || buffer.includes(OPEN)) throw new Error("spartoo_xml_invalid");
      if (count === 0) parseXml(head.length === total ? head : "", MAX_FEED_XML_CHARS); // an empty catalogue must still be well formed
      return count;
    },
  };
}

export function forEachFeedProduct(xml: string, visit: (node: XmlNode) => void): number {
  if (typeof xml !== "string" || xml.length === 0) throw new Error("spartoo_xml_invalid");
  const reader = createFeedReader(visit);
  reader.push(xml);
  return reader.end();
}

export function parseSpartooFeedXml(xml: string): Map<string, ParsedProduct> {
  const out = new Map<string, ParsedProduct>();
  forEachFeedProduct(xml, node => {
    const parsed = parseFeedProduct(node);
    if (parsed.reference) out.set(parsed.reference, parsed);
  });
  return out;
}

export type FeedSeed = { reference: string; style: string; texts: Record<string, string> };
/** Category code and the translated descriptions that differ from the Italian one: what the live feed knows and Shopify does not. */
export function seedFromProduct(node: XmlNode): FeedSeed | null {
  const reference = textOf(node, "reference_partenaire").trim();
  if (!reference) return null;
  const raw: Record<string, string> = {};
  for (const l of childrenOf(child(node, "languages"), "language")) raw[textOf(l, "code").trim().toUpperCase()] = htmlToText(textOf(l, "product_description"));
  const italian = flat(raw.IT ?? "");
  const texts: Record<string, string> = {};
  for (const code of SPARTOO_FEED_LANGUAGES) if (code !== "IT" && raw[code] && flat(raw[code]) !== italian) texts[code] = raw[code];
  return { reference, style: textOf(node, "product_style").trim(), texts };
}

/** Reads our own item back through the same parser as the reference feed: what is compared is what is really sent. */
export function parsedFromItem(item: FeedItem): ParsedProduct {
  return parseFeedProduct(parseXml(renderSpartooFeedItem(item).trim(), MAX_FEED_XML_CHARS));
}

export function parsedFromItems(items: readonly FeedItem[]): Map<string, ParsedProduct> {
  return new Map(items.map(item => [item.reference, parsedFromItem(item)]));
}

/** Spartoo category code per reference, read from the Channable feed (our own table comes later). */
export function styleMapFromParsed(parsed: ReadonlyMap<string, ParsedProduct>): Map<string, string> {
  const map = new Map<string, string>();
  for (const [reference, p] of parsed) if (p.style && p.style !== "0") map.set(reference, p.style);
  return map;
}

export type FeedComparison = {
  ours: number; reference_feed: number; both: number;
  only_ours: IssueSummary; only_reference: IssueSummary;
  references_identical: boolean; size_references_identical: boolean;
  mismatches: Record<string, IssueSummary>;
  /** Products carrying a promotional price on each side. */
  discounted: { ours: number; reference: number };
  /** Is the reference feed really translated? Counts per language, against its own Italian text. */
  reference_languages: Record<string, { same_as_italian: number; different: number; empty: number }>;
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
export function compareSpartooFeeds(ours: ReadonlyMap<string, ParsedProduct>, reference: ReadonlyMap<string, ParsedProduct>, size: SampleSize = SMALL_SAMPLE): FeedComparison {
  const onlyOurs: string[] = [], onlyRef: string[] = [];
  const mismatches: Record<string, IssueSummary> = {};
  let both = 0, sizeRefsIdentical = true;
  const miss = (field: string, ref: string, values?: [string, string]) => addIssue(mismatches, field, ref, values, size);
  let discountedOurs = 0, discountedRef = 0;
  const referenceLanguages: FeedComparison["reference_languages"] = {};
  const plainUrl = (u: string) => u.split("?")[0];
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
    if (plainUrl(mine.photoUrls[0] ?? "") !== plainUrl(theirs.photoUrls[0] ?? "")) miss("photo_first", ref, [mine.photoUrls[0]?.slice(-58) ?? "", theirs.photoUrls[0]?.slice(-58) ?? ""]);
    else if (mine.photoUrls.map(plainUrl).join() !== theirs.photoUrls.map(plainUrl).join()) miss("photo_order", ref);
    const italian = theirs.languages.IT?.description;
    for (const [code, t] of Object.entries(theirs.languages)) {
      const m = mine.languages[code];
      if (!m) { miss(`language_${code}`, ref); continue; }
      if (code !== "IT") {
        const stats = referenceLanguages[code] ?? (referenceLanguages[code] = { same_as_italian: 0, different: 0, empty: 0 });
        if (t.description.length === 0) stats.empty++;
        else if (italian && t.description.hash === italian.hash) stats.same_as_italian++;
        else stats.different++;
        if (m.name !== t.name) miss(`name_${code}`, ref, [m.name, t.name]);
        if (!sameNum(m.price, t.price)) miss(`price_list_${code}`, ref, [m.price, t.price]);
        if (!sameNum(m.discount, t.discount)) miss(`price_discount_${code}`, ref, [m.discount || "none", t.discount || "none"]);
      }
      if (m.color !== t.color) miss(`color_name_${code}`, ref, [m.color, t.color]);
      if (m.description.hash !== t.description.hash) miss(`description_${code}`, ref, [`${m.description.length}:${m.description.head}`, `${t.description.length}:${t.description.head}`]);
    }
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
  const summary = (list: string[]): IssueSummary => ({ count: list.length, sample: list.slice(0, size.samples) });
  return {
    ours: ours.size, reference_feed: reference.size, both,
    only_ours: summary(onlyOurs), only_reference: summary(onlyRef),
    references_identical: onlyOurs.length === 0 && onlyRef.length === 0,
    size_references_identical: sizeRefsIdentical && onlyOurs.length === 0 && onlyRef.length === 0,
    mismatches, discounted: { ours: discountedOurs, reference: discountedRef }, reference_languages: referenceLanguages,
  };
}
