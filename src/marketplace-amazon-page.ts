import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces.js";
import type { AmazonBrand } from "./marketplace-amazon-brands.js";
import type { AmazonMarket, OfferPrice } from "./marketplace-amazon-rules.js";
import {
  BLEND, BUTTONS, CLASP, COLOURS, COLOUR_TAIL, DETAILS, DRAWSTRING, ELASTIC, GENDER, ITALIAN_WORDS, KINDS, KIND_RULES, LACES, LOCALES, MAGNET, MATERIALS, NOT_SAID, PLAIN_FABRIC, PULL_ON, SEE_IMAGES, SEE_LABEL, SHOP_COLOURS, SLIP_ON, TECHNICAL_FABRIC, TEXTS, TIES, VELCRO, WRAP, ZIP,
  colourSaid, colourStated, firstColour, isColourWord, ownKind, say, shadeOf, type ColourName, type Gender, type Kind, type KindName, type Words,
} from "./marketplace-amazon-page-words.js";

/**
 * Builds a complete Amazon page (one parent and its sizes, or a single item) from what the shop knows. Pure: no network,
 * no clock. When a fact Amazon asks for is not known (country of origin, a valid barcode, a size it understands) it says
 * so instead of guessing, and no page is made.
 */
export type PageProduct = {
  id: string; title: string; vendor: string; productType: string; descriptionHtml: string; gender: string | null; model: string | null; colour: string | null; images: readonly string[];
};
export type PageVariant = { sku: string; size: string; barcode: string | null; qty: number; price: OfferPrice; list: number; origin: string | null; /** Our page for this very item in another country. */ asin?: string | null };
export type PageItem = { sku: string; productType: string; attributes: Record<string, unknown> };
export type PageRefusal = "animal_fur" | "kind_unknown" | "colour_unknown" | "origin_unknown" | "size_unknown" | "no_image" | "measures_unknown" | "no_barcode";
export type Page = { kind: KindName; items: PageItem[]; refused: Array<{ sku: string; reason: PageRefusal }> };

const ENTITIES: Record<string, string | undefined> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: "\"", "#39": "'", rsquo: "'", lsquo: "'", egrave: "è", agrave: "à", ograve: "ò", ugrave: "ù", igrave: "ì", eacute: "é", deg: "°" };
const decode = (s: string) => s.replace(/&(#?\w{2,6});/g, (_, e: string) => ENTITIES[e] ?? " ");
export const plain = (html: string) => decode(html.replace(/<br\s*\/?>|<\/(?:p|li|h\d|div)>/gi, "\n").replace(/<[^>]+>/g, " ")).replace(/[\u2700-\u27BF\u{1F000}-\u{1FAFF}\uFE0F]/gu, "").replace(/[ \t\u00a0]+/g, " ").replace(/ ?\n[\n ]*/g, "\n").trim();
const cut = (s: string, max: number) => (s.length <= max ? s : s.slice(0, max).replace(/\s+\S*$/, ""));

/** Sentences that speak of our shop (sizes left, cart, shipping, discounts, links) are not about the product: Amazon does not want them, and sizes change. */
const SHOP_TALK = /disponibil\w*\s+(?:nell[ae]|solo)|taglie disponibili|carrello|selezione devid|opportunit\S+ di acquistare|spedizion|\bscont[oi]\b|\bsaldi\b|€|https?:|www\.|\S@\S/i;
export const withoutShopTalk = (text: string): string => text.split("\n").map(line => line.split(/(?<=[.!?])\s+/).filter(sentence => !SHOP_TALK.test(sentence)).join(" ")).filter(Boolean).join("\n");

export function kindOf(product: Pick<PageProduct, "title" | "productType" | "descriptionHtml">): KindName | null {
  const first = plain(product.descriptionHtml).slice(0, 220);
  for (const text of [product.title, `${product.title} ${first}`]) for (const [category, words, kind] of KIND_RULES) if (words && category.test(product.productType) && words.test(text)) return kind;
  return KIND_RULES.find(([category, words]) => !words && category.test(product.productType))?.[2] ?? null;
}

/** Title first, then "Colore: ..." in the description, then the colour its first lines give it, then the shop's own field: for many products that one is only a default. */
export function colourOf(product: Pick<PageProduct, "title" | "descriptionHtml" | "colour">): ColourName | null {
  const text = plain(product.descriptionHtml);
  const shop = SHOP_COLOURS[(product.colour ?? "").trim().toLowerCase()] as ColourName | undefined;
  return firstColour(product.title) ?? colourStated(text) ?? colourSaid(text.slice(0, 340)) ?? shop ?? (/jeans|denim/i.test(product.title) ? "blue" : null);
}

export type Composition = Array<{ percent: number; material: Words }>;
const PART = "foder|imbottitur|intern|retina|cappucci|collett|colletto|polsin|suol|sottopied"; // what follows is about a part, not about the product
/** Percentages of the first complete list (outer fabric), written "95% cotone" or "cotton 95%": stops at 100. Feathers are the filling, never the fabric. */
export function compositionOf(text: string): Composition {
  const read = (parts: Array<{ at: number; percent: number; words: string }>): Composition => {
    const found: Composition = [];
    let total = 0;
    for (const { at, percent, words } of parts) {
      const material = MATERIALS.find(([re]) => re.test(words.trim().split(/\s+/).slice(0, 2).join(" ")))?.[1];
      if (!material || material[0] === "Piuma" || percent < 1 || percent > 100 || total + percent > 100) continue;
      const label = text.slice(Math.max(0, at - 40), at).split(/[.,;%\n]/).pop() ?? "";
      if (total === 0 && new RegExp(PART, "i").test(label) && !/(?:estern[oa]|guscio|tomaia)\s+e\s/i.test(label)) continue; // "Esterno e fodera: 100% nylon" is the outside too
      found.push({ percent, material });
      if ((total += percent) === 100) return found.sort((a, b) => b.percent - a.percent); // Amazon wants the largest first
    }
    return []; // an incomplete list would be a wrong statement
  };
  const before = read([...text.matchAll(/(\d{1,3})(?:[.,]\d+)?\s*%\s*(?:di\s+)?([a-zàèéìòù' ]{3,40})/gi)].map(m => ({ at: m.index, percent: Number(m[1]), words: m[2] })));
  return before.length ? before : read([...text.matchAll(/([a-zàèéìòù']{3,20}(?: [a-zàèéìòù']{3,20})?)\s*:?\s*(\d{1,3})(?:[.,]\d+)?\s*%/gi)].map(m => ({ at: m.index + m[1].length, percent: Number(m[2]), words: m[1] })));
}
const TRIM = new RegExp(`(?:${PART}|manic[oi]|bord[oi]|dettagli|insert[oi]|tracolla|finitur|profil[oi]|etichett|patch|toppa|\\blogo\\b|\\bzip\\b|ricam|abbina|indoss|\\bcon (?:pantalon|jeans|gonn|camici|short|stival|sandal|top)|effetto|sensazione)[^.\\n]{0,28}$`, "i");
const materialIn = (words: string): Words | null => {
  let best: { at: number; name: Words } | null = null;
  for (const [known, name] of MATERIALS) { const at = words.search(known); if (at >= 0 && name[0] !== "Elastan" && name[0] !== "Piuma" && (!best || at < best.at)) best = { at, name }; }
  return best?.name ?? null;
};
/**
 * The materials the text (title on the first line) says the product is made of, all those of the same phrase ("lana e
 * viscosa"). A bare mention does not count ("da abbinare al denim", "morbido sulla pelle"), nor does what a part is made
 * of ("manici in vera pelle").
 */
export function materialsOf(text: string): { materials: Words[]; blend: boolean } | null {
  const outside = /(?:materiale\s*:|composizione\s*:|(?:guscio|esterno)(?:\s+esterno)?\s+in|tomaia\s*(?:in|:))\s*/gi, made = /(?:realizzat[oaie]\s+(?:in|con)|confezionat[oaie]\s+in|tessuto\s+(?:in|di))\s+/gi;
  const opening = /\b(?:in\s+|(?=mist[oa]\b))/gi; // "Borsa in pelle": only at the beginning, later it is what to wear it with
  const read = (re: RegExp, where: string, guarded: boolean): { materials: Words[]; blend: boolean } | null => {
    for (const m of where.matchAll(re)) {
      if (guarded && TRIM.test(where.slice(Math.max(0, m.index - 60), m.index))) continue;
      const phrase = text.slice(m.index + m[0].length, m.index + m[0].length + 90).split(/[.;:()\n]|\b(?:che|con|per|quest[oaie]|offr\w+|ideal\w*|dona\w*|unisc\w+|garanti\w+)\b/i)[0], materials: Words[] = [];
      for (const [i, part] of phrase.split(/,|\/|\s+ed?\s+/i).entries()) {
        const found = materialIn(part.replace(/\d+\s*%/g, "").trim().split(/\s+/).slice(0, i === 0 ? 5 : 3).join(" "));
        if (!found || TRIM.test(part)) break;
        if (!materials.includes(found)) materials.push(found);
      }
      if (materials.length) return { materials: materials.slice(0, 4), blend: /\bmist[oa]\b/i.test(phrase.slice(0, 30)) };
    }
    return null;
  };
  const title = materialIn(text.split("\n")[0]);
  return read(outside, text, false) ?? read(made, text, true) ?? (title ? { materials: [title], blend: false } : read(opening, text.slice(0, 260), true));
}

/**
 * How it closes: as the text says ("chiusura con zip e patta", "a portafoglio"), or what goes without saying for that kind
 * of product (a sneaker has laces). Where neither helps the page points to the pictures. A pocket with a zip is not the closure.
 */
export function closuresOf(kind: Kind, text: string): Words[] {
  const type = kind.type, bag = /HANDBAG|WALLET|BACKPACK|DUFFEL_BAG/.test(type), read = (words: string): Words[] => {
    const found: Words[] = [];
    for (const [re, name] of [[/magnetic|calamit/i, MAGNET], [/\bzip\b|cernier|lampo/i, ZIP], [/botton|automatic/i, BUTTONS], [/coulisse/i, DRAWSTRING], [/elastic/i, ELASTIC], [/velcro|strappo/i, VELCRO], [/moschetton/i, CLASP], [/lacc(?:i|io|etti|etto)\b/i, type === "SHOES" ? LACES : TIES]] as const) if (re.test(words)) found.push(name);
    return found.slice(0, 2);
  };
  if (/SKIRT|DRESS/.test(type) && /\ba portafoglio\b/i.test(text)) return [WRAP];
  if (type === "SWIMWEAR" && /laccett|da annodare/i.test(text)) return [TIES];
  for (const m of text.matchAll(/\b(?:chiusur[ae]|apertura principale|abbottonatura|si chiude)\b([^.;\n]{0,48})/gi)) {
    if (/(?:\btasc\w*|scompart\w*|taschin\w*)[^.;\n]{0,44}$/i.test(text.slice(Math.max(0, m.index - 60), m.index))) continue;
    const said = /^abbottonatura/i.test(m[0]) ? [BUTTONS] : read(m[1]);
    if (said.length) return said;
  }
  if (bag && /patta magnetica|bottone magnetico/i.test(text)) return [MAGNET];
  if (/COAT|SWEATER|SWEATSHIRT/.test(type) && /\b(?:full zip|zip (?:integrale|frontale|centrale|a doppio cursore|intera))\b/i.test(text)) return [ZIP];
  if (/SHOES|SANDAL/.test(type)) return /slip.?on/i.test(text) ? [SLIP_ON] : /strappo|velcro/i.test(text) ? [VELCRO] : [...kind.closure ?? [SEE_IMAGES]];
  if (/PANTS|SHORTS|SKIRT/.test(type) && type !== "UNDERPANTS" && /(?:vita|fascia|cintura)(?: \w+)? (?:elastic|elasticizz)/i.test(text)) return [ELASTIC];
  return [...kind.closure ?? [SEE_IMAGES]];
}
/** Real fur is a matter for a person: marketplaces have rules of their own on it, and the label has to say it. */
export const ANIMAL_FUR = /pellicci\w* (?:naturale|vera|animale)\b(?<!non [^.]{0,20})|vera pelliccia|pelo naturale|\bvulpes\b|murmasky|(?<!effetto |tipo |finta |eco[- ]?|sintetica )pelliccia (?:di|in) (?:volpe|coniglio|visone|procione|marmotta|castoro|lapin)/i;

/** Width, height and depth in centimetres, when the description gives them. */
export function measuresOf(text: string): number[] | null {
  const flat = text.replace(/,(\d)/g, ".$1").replace(/[×✕]/g, "x");
  const m = /(?:cm\s*)?(?:[LHPWD]\s*:?\s*)?(\d{1,3}(?:\.\d)?)\s*(?:cm)?\s*(?:\([LHP]\)\s*)?x\s*(?:cm\s*)?(?:[LHPWD]\s*:?\s*)?(\d{1,3}(?:\.\d)?)\s*(?:cm)?\s*(?:\([LHP]\)\s*)?(?:x\s*(?:cm\s*)?(?:[LHPWD]\s*:?\s*)?(\d{1,3}(?:\.\d)?)\s*(?:cm)?)?/i.exec(flat);
  if (!m) return null;
  const all = [m[1], m[2], m[3]].filter(Boolean).map(Number);
  return all.every(n => n > 0 && n <= 200) ? all : null;
}

const ALPHA: Record<string, string> = { xxs: "xx_s", xs: "x_s", s: "s", m: "m", l: "l", xl: "x_l", xxl: "xx_l", "2xl": "xx_l", xxxl: "3x_l", "3xl": "3x_l", xxxxl: "4x_l", "4xl": "4x_l" };
export type Size = { one: true } | { alpha: string; to?: string } | { numeric: number } | { shoe: number };
export function sizeOf(value: string, type: string): Size | null {
  const s = value.trim().toLowerCase().replace(/^tagli[ae]\s+/, "");
  if (/^(unica|default title|one size|tu|u|uni)$/.test(s)) return { one: true };
  const range = /^(\w+)\s*[/-]\s*(\w+)$/.exec(s);
  if (range && ALPHA[range[1]] && ALPHA[range[2]]) return { alpha: ALPHA[range[1]], to: ALPHA[range[2]] };
  if (ALPHA[s]) return { alpha: ALPHA[s] };
  const n = /^(\d{2}(?:[.,]5)?)(?:\s*(?:eu|it))?$/.exec(s);
  if (!n) return null;
  const number = Number(n[1].replace(",", "."));
  if (/SHOES|BOOT|SANDAL/.test(type)) return number >= 34 && number <= 50 ? { shoe: number } : null;
  return Number.isInteger(number) && number >= 22 && number <= 62 ? { numeric: number } : null;
}
const SIZE_ATTRIBUTE: Record<string, string> = { SHIRT: "shirt_size", PANTS: "bottoms_size", SHORTS: "bottoms_size", SKIRT: "skirt_size", SWIMWEAR: "shapewear_size", BRA: "shapewear_size", HAT: "headwear_size", COAT: "apparel_size", SWEATSHIRT: "apparel_size", SWEATER: "apparel_size", DRESS: "apparel_size", UNDERPANTS: "apparel_size", SOCKS: "apparel_size" };
const TROUSERS = /PANTS|SHORTS/;
/** Jeans carry the waist in inches: the same number everywhere. */
export const inInches = (type: string, gender: Gender, number: number): boolean => /PANTS|SHORTS|SKIRT/.test(type) && type !== "UNDERPANTS" && number < (gender === "female" ? 36 : 42);
/**
 * An Italian clothing number in the country's own numbers. Women: IT 42 is DE 36, FR and ES 38 (the brands' own charts:
 * Peuterey, Herno, Patrizia Pepe). Men: coats and tops carry the same number in all four countries (half the chest);
 * trousers do in Germany, while France and Spain go by half the waist, six less (IT 48, FR 42).
 */
export function localSize(market: AmazonMarket, type: string, gender: Gender, italian: number): number | null {
  if (market === "IT" || inInches(type, gender, italian)) return italian;
  if (gender === "female") return italian - (market === "DE" ? 6 : 4);
  if (gender !== "male") return null;
  return TROUSERS.test(type) && type !== "UNDERPANTS" && market !== "DE" ? italian - 6 : italian;
}
/** Size systems of the four countries. */
const SYSTEM: Record<AmazonMarket, string> = { IT: "as6", DE: "as3", FR: "as4", ES: "as4" };

export const genderOf = (gender: string | null, text: string): Gender => (/unisex/i.test(gender ?? "") || /\bunisex\b/i.test(text) ? "unisex" : /donna/i.test(gender ?? "") ? "female" : /uomo/i.test(gender ?? "") ? "male" : /\bda donna\b/i.test(text) ? "female" : /\bda uomo\b/i.test(text) ? "male" : "unisex");
/** Germany and France have no "unisex" among the shoe sizes (90244): there the shop's own department says which scale, and failing that the size. */
export const shoeGender = (market: AmazonMarket, gender: Gender, department: string | null, size: number): "women" | "men" | "unisex" =>
  gender === "female" ? "women" : gender === "male" ? "men" : market === "IT" || market === "ES" ? "unisex" : /donna/i.test(department ?? "") ? "women" : /uomo/i.test(department ?? "") || size > 40 ? "men" : "women";

/** The name of the model without what the title already says: kind of product, gender, colour, brand. */
export function modelName(product: PageProduct, brand: AmazonBrand, kind: Kind, market: AmazonMarket): string {
  const brandWords = new Set(`${product.vendor} ${brand.name}`.toLowerCase().split(/[^a-z0-9]+/));
  const kindWords = new Set(`${say(kind.name, "IT")} ${kind.type === "KEYCHAIN" ? "bag" : ""}`.toLowerCase().split(/\s+/));
  const clean = (source: string, isTitle: boolean): string => {
    const kept = source.replace(/®|™/g, "").replace(/\s+[–-]\s+verb to do$/i, "").replace(/\ble vrai\b/i, "Le_Vrai").split(/\s+/).filter(w => {
      const bare = w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
      if (!bare || brandWords.has(bare) || bare === "dsq" || // too close to another maker's name
         /^(uomo|donna|unisex)$/.test(bare) || kindWords.has(bare) || /^(?:gonna|pantalone|giacca|maglia|felpa|sneakers?|costume|borsa)$/.test(bare)) return false;
      if (isTitle ? COLOUR_TAIL.test(bare) || isColourWord(w) : /^(?:multicolore|ner[oa]|bianc[oa]|blu|grigi[oa]|ross[oa]|verde|marrone|rosa)$/.test(bare)) return false;
      return market === "IT" ? true : !ITALIAN_WORDS.test(bare);
    });
    // A name left with only small words ("con", "in") says nothing.
    const name = kept.join(" ").replace("Le_Vrai", "Le Vrai").replace(/^(?:(?:con|in|a|e|da|di|per)\s+)+/i, "").replace(/(?:\s+(?:con|in|a|e|da|di|per))+$/i, "").trim();
    return /\p{L}{2}/u.test(name) || /\p{L}?\d{3}/u.test(name) ? cut(name, 70) : "";
  };
  // Our own titles read "Name - what it is - style": name and style are the model.
  const parts = OWN_BRAND.test(product.vendor) ? product.title.split(/\s+-\s+/) : [], own = parts.length > 1 ? clean((parts.length > 2 ? `${parts[0]} ${parts.at(-1)}` : parts[0]).split(" ").filter(x => !MATERIALS.some(([re]) => re.test(x))).join(" "), false) : ""; // "Cashmere" in a title says more than 5% of it
  // "Bristol Button Down" is a collar, not feathers; "100%" and "Misto" are what is left of a composition.
  if (parts.length > 1) return own.replace(/\s+(?:100%|misto(?: e)?|e)$/i, "").replace(/\bButton$/i, "Button Down");
  const model = product.model && !brand.namedByTitle && !/^[A-Z]{0,3}\d{3,}$/.test(product.model) ? clean(product.model, false) : "";
  return model || clean(product.title, true);
}

const OWN_BRAND = /^devid label$/i; // our own goods have no GS1 codes: Amazon exempted them
const styleCode = (sku: string) => sku.replace(/^[A-Z0-9]{2,5}_/, "").replace(/[_-](?:X{0,4}[SL]|M|\d{2}(?:_EU)?|TAGLIA UNICA|UNICA|UN|TU)$/i, "").slice(0, 40);

/**
 * `parentSku`: the family the other sizes are in already. `sizeShift`: how much its pages move the Italian number (0: "50"
 * is shown as 50); not followed on our own pages, where Amazon had turned men's sizes into women's (found on 2026-12-24).
 */
export type PageOptions = { parentSku?: string | null; sizeShift?: number | null };
export function buildPage(product: PageProduct, variants: readonly PageVariant[], brand: AmazonBrand, market: AmazonMarket, options: PageOptions = {}): Page | { refused: PageRefusal } {
  const name = kindOf(product);
  if (!name) return { refused: "kind_unknown" };
  // Our own SKUs carry the colour in words ("..._SABBIA_44"): surer than a text that also speaks of linings and prints.
  const inSku = firstColour((variants[0]?.sku ?? "").replace(/[_-]/g, " ")), kind: Kind = KINDS[name], own = OWN_BRAND.test(product.vendor), shoes = kind.type === "SHOES", shade = own && !shoes ? shadeOf(variants[0]?.sku ?? "") : null;
  // On our sneakers the SKU names the heel tab ("..._LILLA_37" is a white shoe): there the shop's field comes first.
  const colour = shade?.colour ?? (own && shoes ? SHOP_COLOURS[(product.colour ?? "").trim().toLowerCase()] : null) ?? (own ? firstColour(product.title) ?? inSku ?? colourOf(product) : colourOf(product) ?? inSku);
  if (!colour) return { refused: "colour_unknown" };
  if (product.images.length === 0) return { refused: "no_image" };
  if (ANIMAL_FUR.test(plain(product.descriptionHtml))) return { refused: "animal_fur" };
  const id = AMAZON_EU_MARKETPLACES[market], language = LOCALES[market], type = kind.type;
  const text = plain(product.descriptionHtml), all = `${product.title}\n${text}`, w = (words: Words) => say(words, market);
  const t = (value: string) => [{ value, language_tag: language, marketplace_id: id }], v = (value: unknown) => [{ value, marketplace_id: id }], nested = (key: string, words: readonly Words[]) => [{ [key]: words.map(x => ({ value: w(x), language_tag: language })), marketplace_id: id }];

  const gender = genderOf(product.gender, all), people = w(GENDER[gender]), model = modelName(product, brand, kind, market), colourName = w(shade?.name ?? COLOURS[colour].name);
  const composition = compositionOf(all), stated = materialsOf(all);
  // Clothes are of fabric whatever it is; shoes and bags may not be. "Technical" only when our text says so.
  const unknown = composition.length === 0 && stated === null, technical = /tessuto tecnico|ripstop|softshell|gore-?tex|impermeabil|idrorepellent/i.test(all);
  const materials = composition.length ? composition.slice(0, 3).map(c => c.material) : stated?.materials ?? [technical ? TECHNICAL_FABRIC : /SHOES|BOOT|SANDAL|HANDBAG|BACKPACK|DUFFEL_BAG|WALLET|KEYCHAIN/.test(type) ? SEE_LABEL : PLAIN_FABRIC], main = materials[0];
  const fabric = composition.length ? composition.map(c => `${c.percent}% ${w(c.material)}`).join(", ") : stated?.blend ? w(BLEND).replace("{x}", market === "DE" ? materials.map(w).join(", ") : materials.map(w).join(", ").toLowerCase()) : unknown && !technical ? w(SEE_LABEL) : materials.map(w).join(", ");
  /** What a part (lining, sole) is made of, if the text says so. */
  const partOf = (stem: string): Words => materialIn(new RegExp(`${stem}\\w*\\s*:?\\s*([^.;\\n]{0,45})`, "i").exec(text)?.[1] ?? "") ?? SEE_LABEL;
  const measures = measuresOf(text), details = DETAILS.filter(d => (!d.types || d.types.test(type)) && d.test.test(all) && !d.not?.test(all)).map(d => w(d.text));
  const names = [...new Set(details)].slice(0, 6), fill = (words: Words, values: Record<string, string>) => w(words).replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? "");
  const pack = Number(/\b([23456])[- ]?pack\b/i.exec(product.title)?.[1] ?? (/\btri-?pack\b/i.test(product.title) ? 3 : /\bbi-?pack\b/i.test(product.title) ? 2 : 1));
  const kindName = w((own ? ownKind(product.title, type) : null) ?? kind.name), sized = variants.some(x => !("one" in (sizeOf(x.size, type) ?? { one: true })));
  const larger = /\bveste (?:circa )?una taglia in pi[uù]/i.test(text) ? w(TEXTS.fits_large) : "";

  const bullets = [
    fill(TEXTS.intro, { brand: brand.name, kind: market === "DE" ? kindName : kindName.toLowerCase(), gender: market !== "DE" ? people.toLowerCase() : gender === "unisex" ? "Damen und Herren" : people, model: model ? ` ${model}` : "", colour: market === "DE" ? colourName : colourName.toLowerCase() }),
    ...(unknown && !technical ? [] : [fill(composition.length ? TEXTS.made_of : TEXTS.material, { value: fabric })]),
    ...(names.length ? [fill(TEXTS.details, { value: names.join(", ") })] : []),
    ...(measures && !sized ? [fill(TEXTS.measures, { value: `${measures.join(" x ").replace(/\./g, ",")} cm` })] : []),
    !sized ? w(TEXTS.one_size) : w(TEXTS.size) + larger,
    fill(TEXTS.original, { brand: brand.name }),
  ].slice(0, 5);
  // At home the page carries the shop's own text; abroad it is made of the same facts, in the buyer's language.
  const paragraphs = market === "IT" ? cut(withoutShopTalk(text).replace(/\n/g, "</p><p>"), 1800).split("</p><p>") : bullets;
  const description = `<p>${paragraphs.map(p => p.trim()).filter(Boolean).join("</p><p>")}</p>`;
  const closure = /BACKPACK|BRA|COAT|DRESS|HANDBAG|PANTS|SHOES|SANDAL|SHORTS|SKIRT|SWIMWEAR|WALLET|DUFFEL_BAG/.test(type) || kind.closure ? closuresOf(kind, all) : [];
  const waterproof = /impermeabil|\ble vrai\b/i.test(all) ? "waterproof" : /idrorepellent|water.?repell/i.test(all) ? "water_repellent" : "not_water_resistant";

  const common: Record<string, unknown> = {
    brand: t(brand.name), manufacturer: t(brand.name), model_name: t(model || kindName), model_number: t(styleCode(variants[0]?.sku ?? "")), part_number: t(styleCode(variants[0]?.sku ?? "")),
    fabric_type: t(fabric), material: (/SHOES|BOOT|SANDAL|HANDBAG|BACKPACK|DUFFEL_BAG|WALLET/.test(type) ? [main] : materials).map(m => ({ value: w(m), language_tag: language, marketplace_id: id })), // shoes and bags take one
    bullet_point: bullets.map(value => ({ value, language_tag: language, marketplace_id: id })), product_description: t(description),
    generic_keyword: t(cut([kindName, people, w(COLOURS[colour].name), ...(unknown && !technical ? [] : [w(main)])].join(" ").toLowerCase(), 180)),
    target_gender: v(gender), department: t(people), age_range_description: t(w(TEXTS.adult)), special_size_type: t(w(TEXTS.standard)),
    item_type_name: t(kindName), style: t(kindName), care_instructions: t(w(TEXTS.care)),
    outer: nested("material", [main]), number_of_items: v(pack), item_package_quantity: v(1), ...(pack > 1 ? { unit_count: [{ value: pack, type: { value: w(["unità", "stück", "unité", "unidad"]), language_tag: language }, marketplace_id: id }] } : {}), batteries_required: v(false), supplier_declared_dg_hz_regulation: v("not_applicable"),
    gpsr_manufacturer_reference: [{ gpsr_manufacturer_email_address: brand.maker, marketplace_id: id }], dsa_responsible_party_address: v(brand.person), gpsr_safety_attestation: v(true),
  };
  if (kind.weave) common.weave_type = t(w(kind.weave));
  if (closure.length) common.closure = nested("type", closure);
  // From here on only what our text says or what the kind of product implies. Amazon insists on a few (tried on 2026-12-23
  // with one page per type): for those the page points to the pictures or gives the ordinary value, the others are left out.
  if (waterproof !== "not_water_resistant" || /^(?:BACKPACK|COAT|DRESS|PANTS|SCARF|SHIRT|SHOES|SANDAL|SWEATER|SWIMWEAR)$/.test(type)) common.water_resistance_level = v(waterproof);
  const fit = /slim fit|vestibilità slim/i.test(all) ? "Slim" : /oversize|fit (?:leggermente )?over\b/i.test(all) ? "Oversize" : /^(?:SHIRT|PANTS)$/.test(type) || /vestibilità regolar[ei]?|regular fit/i.test(all) ? w(TEXTS.regular) : null;
  if (fit && /COAT|SWEATSHIRT|SWEATER|SHIRT|PANTS|SHORTS|SKIRT|DRESS/.test(type)) common.fit_type = t(fit);
  if (/PANTS|SHORTS|SKIRT/.test(type) && type !== "UNDERPANTS") common.rise = nested("style", [/vita alta/i.test(all) ? ["Vita alta", "Hoher Bund", "Taille haute", "Talle alto"] : ["Vita media", "Mittlere Bundhöhe", "Taille normale", "Talle medio"]]);
  const HIGH: Words = ["Collo alto", "Stehkragen", "Col montant", "Cuello alto"], CREW: Words = ["Girocollo", "Rundhals", "Col rond", "Cuello redondo"];
  const neck: Words | null = name === "shirt" ? ["Colletto", "Kragen", "Col classique", "Cuello clásico"] : name === "polo" ? ["Polo", "Polokragen", "Col polo", "Cuello polo"] : name === "hoodie" ? ["Cappuccio", "Kapuze", "Capuche", "Capucha"] : name === "turtleneck" || /collo alto|lupetto/i.test(all) ? HIGH
    : /scollo a v\b/i.test(all) ? ["Scollo a V", "V-Ausschnitt", "Col en V", "Cuello en pico"] : name === "tee" || /girocollo|paricollo|(?:collo|scollo) (?:tond|roton)/i.test(all) ? CREW : null;
  if (neck && /SHIRT|SWEATER/.test(type)) common.neck = nested("neck_style", [neck]);
  if (type === "SHIRT") common.collar_style = t(w(neck ?? SEE_IMAGES));
  const sleeve: Words | null = !/SHIRT|SWEATER/.test(type) ? null : /smanicat|senza maniche|canott/i.test(all) ? ["Senza maniche", "Ärmellos", "Sans manches", "Sin mangas"] : /maniche corte/i.test(all) || (name === "tee" && !/maniche lunghe/i.test(all)) ? ["Maniche corte", "Kurzarm", "Manches courtes", "Manga corta"]
    : /maniche lunghe/i.test(all) || type !== "SHIRT" ? ["Maniche lunghe", "Langarm", "Manches longues", "Manga larga"] : null;
  if (sleeve) common.sleeve = nested("type", [sleeve]);
  if (/SKIRT|DRESS/.test(type)) common.inner = nested("material", [main]);
  if (type === "DRESS") common.item_length_description = t(w(/\blung[oa]\b|\bmaxi\b/i.test(all) ? ["Lungo", "Lang", "Long", "Largo"] : /\bcort[oa]\b|\bmini\b/i.test(all) ? ["Corto", "Kurz", "Court", "Corto"] : /\bmidi\b/i.test(all) ? ["Midi", "Midi", "Midi", "Midi"] : SEE_IMAGES));
  if (type === "BRA") Object.assign(common, { closure: nested("type", [/bralette|brassi[eè]re|\btop\b/i.test(all) ? PULL_ON : /gancett/i.test(all) ? ["Gancetti", "Haken und Ösen", "Agrafes", "Corchetes"] : SEE_IMAGES]), item_styling: t(kindName), strap_type: t(w(["Spalline", "Träger", "Bretelles", "Tirantes"])), underwire_type: t(w(/con ferretto|underwire/i.test(all) ? ["Con ferretto", "Mit Bügel", "Avec armature", "Con aro"] : /senza ferretto|bralette|wireless/i.test(all) ? ["Senza ferretto", "Bügellos", "Sans armature", "Sin aro"] : NOT_SAID)) });
  if (type === "SWIMWEAR") common.number_of_pieces = v(1);
  if (type === "PANTS" && /jeans|denim/i.test(`${product.productType} ${product.title}`)) common.fabric_wash = t(w(/super light|light blue|chiaro|bleach|celeste/i.test(product.title) || /lavaggio chiaro/i.test(all) ? ["Chiaro", "Hell", "Clair", "Claro"] : /dark|deep|scuro|black|nero|blue-black|rinse/i.test(product.title) || /lavaggio scuro/i.test(all) ? ["Scuro", "Dunkel", "Foncé", "Oscuro"] : /medium|lavaggio medio/i.test(all) ? ["Medio", "Mittel", "Moyen", "Medio"] : SEE_IMAGES));
  const leg: Words | null = type !== "PANTS" ? null : /skinny|gamba (?:stretta|aderente)/i.test(all) ? ["Skinny", "Skinny", "Skinny", "Pitillo"] : /wide leg|palazzo|gamba (?:larga|ampia)/i.test(all) ? ["Ampia", "Weites Bein", "Jambe large", "Pierna ancha"] : /jogger|polsin|elastic[oa] (?:al fondo|alla caviglia)|affusolat/i.test(all) ? ["Affusolata", "Schmal zulaufend", "Jambe fuselée", "Pierna cónica"] : /\bdritt[aoi]\b|straight/i.test(all) ? ["Dritta", "Gerades Bein", "Coupe droite", "Pierna recta"] : SEE_IMAGES;
  if (leg) common.leg = nested("style", [leg]);
  if (type === "UNDERPANTS") common.bottom_style = t(kindName);
  if (type === "BOOT") return { refused: "measures_unknown" }; // Amazon wants the shaft measured: the shop does not have it
  if (/SHOES|BOOT|SANDAL/.test(type)) {
    const leather = materials.find(m => /Pelle|Camoscio/.test(m[0])), high = /\b(?:mid|high|hi|alt[ae])\b/i.test(product.title) || /alla caviglia|caviglia alta|high.?top/i.test(text);
    const height: Words = high ? ["Alla caviglia", "Knöchelhoch", "Hauteur cheville", "Hasta el tobillo"] : ["Sotto la caviglia", "Unter dem Knöchel", "Sous la cheville", "Por debajo del tobillo"];
    Object.assign(common, {
      inner: nested("material", [partOf("foder")]), sole_material: t(w(partOf("suol"))),
      leather_type: t(leather ? w(leather) : w(composition.length || stated ? ["Senza pelle", "Ohne Leder", "Sans cuir", "Sin piel"] : NOT_SAID)), lifestyle: t(w(TEXTS.casual)),
      strap_type: t(w(["Nessuno", "Ohne", "Sans", "Sin correa"])), ...(/punta (?:affusolata|sfilata)/i.test(all) ? { toe_style: t(w(["Punta affusolata", "Spitze Kappe", "Bout pointu", "Punta fina"])) } : {}),
      height_map: t(w(height)), shaft: [{ height: [{ value: w(height), language_tag: language }], marketplace_id: id }], lining_description: t(w(partOf("foder"))),
    });
  }
  if (/HANDBAG|BACKPACK|DUFFEL_BAG|WALLET|KEYCHAIN/.test(type)) {
    if (!measures && type !== "KEYCHAIN") return { refused: "measures_unknown" };
    const [width, height, depth] = [measures?.[0] ?? 1, measures?.[1] ?? 1, measures?.[2] ?? 1], cm = (value: number) => ({ value, unit: "centimeters" }), shown = `${(measures ?? []).join(" x ").replace(/\./g, ",")} cm`;
    Object.assign(common, {
      inner: nested("material", [partOf("foder")]), lining_description: t(w(partOf("foder"))), size: t(w(TEXTS.one)), number_of_compartments: v(1), number_of_pockets: v(/tasc/i.test(all) ? 2 : 1),
      strap_type: t(w(/tracolla/i.test(all) ? ["Tracolla", "Schulterriemen", "Bandoulière", "Bandolera"] : type === "BACKPACK" ? ["Spallacci", "Schultergurte", "Bretelles", "Tirantes"] : ["Manico", "Griff", "Poignée", "Asa"])),
      ...(type === "HANDBAG" ? { item_dimensions: [{ length: cm(width), width: cm(depth), height: cm(height), marketplace_id: id }], capacity: [{ value: Math.round(width * height * depth), unit: "cubic_centimeters", marketplace_id: id }], size_info: [{ display_name: t(shown), marketplace_id: id }] }
        : { ...(type === "DUFFEL_BAG" ? { item_length_width_height: [{ length: cm(width), width: cm(depth), height: cm(height), marketplace_id: id }], compartment: nested("description", [["Scomparto principale", "Hauptfach", "Compartiment principal", "Compartimento principal"]]) } : { item_depth_width_height: [{ depth: cm(depth), width: cm(width), height: cm(height), marketplace_id: id }] }), ...(type === "WALLET" ? { wallet_compartment_type: v(name === "card_holder" ? "credit_card" : "paper_money") } : { storage_volume: [{ value: Math.max(1, Math.round(width * height * depth / 1000)), unit: "liters", marketplace_id: id }] }) }),
    });
  }
  if (type === "KEYCHAIN") common.weave_type = t(w(["Non applicabile", "Nicht zutreffend", "Sans objet", "No aplicable"]));
  if (type === "SCARF" || type === "TOWEL") {
    if (type === "TOWEL") common.unit_count = [{ value: 1, type: { value: w(["unità", "stück", "unité", "unidad"]), language_tag: language }, marketplace_id: id }];
    common.size = t(measures ? `${measures.slice(0, 2).join(" x ").replace(/\./g, ",")} cm` : w(TEXTS.one));
    if (measures) common.item_length_width = [{ length: { value: Math.max(measures[0], measures[1]), unit: "centimeters" }, width: { value: Math.min(measures[0], measures[1]), unit: "centimeters" }, marketplace_id: id }];
  }

  const title = [brand.name, kindName, people, model].filter(Boolean).join(" "), images: Record<string, unknown> = { main_product_image_locator: [{ media_location: product.images[0], marketplace_id: id }] };
  product.images.slice(1, 8).forEach((url, i) => { images[`other_product_image_locator_${i + 1}`] = [{ media_location: url, marketplace_id: id }]; });
  const items: PageItem[] = [], refused: Page["refused"] = [];
  for (const x of variants) {
    const size = sizeOf(x.size, type), origin = x.origin ?? brand.origin ?? null, code = (x.barcode ?? "").trim();
    if (!origin) { refused.push({ sku: x.sku, reason: "origin_unknown" }); continue; }
    // Italian clothing numbers mean another garment abroad: the page gives the country's own number and the text says both.
    const italian = size !== null && "numeric" in size && market !== "IT" && !inInches(type, gender, size.numeric) ? size.numeric : null, local = italian === null ? null : localSize(market, type, gender, italian);
    if (!size || (italian !== null && local === null) || (!("one" in size) && !SIZE_ATTRIBUTE[type] && !("shoe" in size))) { refused.push({ sku: x.sku, reason: "size_unknown" }); continue; }
    const hasCode = /^\d{12,13}$/.test(code), inches = size !== null && "numeric" in size && inInches(type, gender, size.numeric) ? size.numeric : null;
    // The length is on the label ("L32"): the shop writes it in the SKU or in the text.
    const length = inches === null ? null : /[_ -]L(\d{2})$/i.exec(x.sku)?.[1] ?? /lunghezza\s*:?\s*(\d{2})\b/i.exec(all)?.[1] ?? null;
    if (!hasCode && !x.asin && !OWN_BRAND.test(product.vendor)) { refused.push({ sku: x.sku, reason: "no_barcode" }); continue; }
    const a: Record<string, unknown> = { ...common, ...images }, amount = (n: number) => [{ schedule: [{ value_with_tax: n }] }], attribute = SIZE_ATTRIBUTE[type];
    if ("shoe" in size) a.footwear_size = [{ size_system: "eu_footwear_size_system", size_class: "numeric", size: `numeric_${String(size.shoe).replace(".", "_point_")}`, age_group: "adult", width: "medium", gender: shoeGender(market, gender, product.gender, size.shoe), marketplace_id: id }];
    // The waist alone wants build and height beside it, waist and length refuse them (Amazon's check, 2026-12-24).
    else if (attribute && inches) a[attribute] = [{ size_system: SYSTEM[market], ...(length ? { size_class: "waist_inseam", waist_size: `numeric_${inches}`, inseam_size: `numeric_${length}` } : { size_class: "waist", waist_size: `numeric_${inches}`, body_type: "regular", height_type: "regular" }), marketplace_id: id }];
    else if (attribute) {
      const body = attribute === "headwear_size" ? {} : { body_type: "regular", height_type: "regular" };
      const value = "one" in size ? { size_class: "alpha", size: "one_size" } : "alpha" in size ? { size_class: "alpha", size: size.alpha, ...(size.to ? { size_to: size.to } : {}) } : { size_class: "numeric", size: `numeric_${italian === null ? size.numeric : own || options.sizeShift === null || options.sizeShift === undefined ? local : italian + options.sizeShift}` };
      a[attribute] = [{ size_system: SYSTEM[market], ...value, ...body, marketplace_id: id }];
    }
    if (italian !== null) {
      const both = bullets.map(b => (b.startsWith(w(TEXTS.size)) ? fill(TEXTS.italian_to_local, { it: String(italian), local: String(local) }) + larger : b));
      Object.assign(a, { bullet_point: both.map(value => ({ value, language_tag: language, marketplace_id: id })), product_description: t(`<p>${both.join("</p><p>")}</p>`) });
    }
    Object.assign(a, {
      item_name: t(cut([title, colourName, "one" in size ? "" : `${italian !== null ? "IT " : inches !== null ? "W" : ""}${x.size.replace(/\s*EU$/i, "")}${length ? ` L${length}` : ""}`].filter(Boolean).join(", "), 190)), country_of_origin: v(origin),
      color: [{ value: colourName, standardized_values: [w(COLOURS[colour].group)], language_tag: language, marketplace_id: id }],
      ...(x.asin ? { merchant_suggested_asin: v(x.asin) } : {}),
      ...(hasCode ? { externally_assigned_product_identifier: [{ type: code.length === 12 ? "upc" : "ean", value: code, marketplace_id: id }] } : { supplier_declared_has_product_identifier_exemption: v(true) }), condition_type: v("new_new"),
      list_price: [{ currency: "EUR", value_with_tax: Math.max(x.list, x.price.price), marketplace_id: id }],
      purchasable_offer: [{ marketplace_id: id, currency: "EUR", audience: "ALL", our_price: amount(x.price.price), minimum_seller_allowed_price: amount(x.price.min), maximum_seller_allowed_price: amount(x.price.max) }],
      fulfillment_availability: [{ fulfillment_channel_code: "DEFAULT", quantity: x.qty, marketplace_id: id }],
    });
    items.push({ sku: x.sku, productType: type, attributes: a });
  }
  // Sizes hang from one parent. A product with a single size to offer has none, unless its family already exists.
  const family = options.parentSku ?? (sized && items.length > 1 ? `P-${/(\d+)$/.exec(product.id)?.[1] ?? styleCode(items[0].sku)}` : null);
  if (family && items.length) {
    for (const item of items) Object.assign(item.attributes, { parentage_level: v("child"), variation_theme: [{ name: "SIZE" }], child_parent_sku_relationship: [{ child_relationship_type: "variation", parent_sku: family, marketplace_id: id }] });
    if (!options.parentSku) {
      items.unshift({ sku: family, productType: type, attributes: { ...common, ...images, item_name: t(cut(`${title}, ${colourName}`, 190)), country_of_origin: (items[0].attributes as { country_of_origin: unknown }).country_of_origin, parentage_level: v("parent"), variation_theme: [{ name: "SIZE" }] } });
    }
  }
  return { kind: name, items, refused };
}
