/**
 * Spartoo reference tables (back office > Documentazione > Provisionning, read on 2026-12-23) and the rules that fill in
 * what Shopify does not say. Pure functions, no I/O.
 *
 * Why it exists: on 2026-12-23 Spartoo refused 67 products for an invalid gender ("Unisex", or no metafield at all),
 * 44 without a model name, 3 without a category and 7 socks for the size format ("41-46" instead of "41 / 46").
 * Repairs only ever fill a value Spartoo would refuse: a value that is valid today is never changed, and
 * `reference_partenaire` / `size_reference` are never touched (they are the contract with Spartoo).
 */
export type SpartooGenderCode = "H" | "F" | "M" | "K" | "G" | "B";

// code | allowed genders | group. Only the groups Devid Label can sell in (beauty and home are left out on purpose).
const TABLE = `
9845 10002 10003 10009 10010 10011 10012 10014 10015 10016 10018 10019 10020 10021 10022 10023 10024 10025 10026 10027 10028 10029 10031 10034 10036 10037 10038 10039 10040 10041 10042 10043 10044 10525 10570 10620 10924 11084 11424 11425 12308 12340 12341 12342 12344 12346|FHMKGB|shoes
10008|FKG|shoes
10013 10033 10035 10609 12343|FG|shoes
10017|KGB|shoes
10085 10090 10091 10093 10094 10095 10096 10098 10099 10498 10567 10596 10598 10608 10614 10624 10639 10650 10651 10657 10678 10755 12211 12395 12397|FHMKGB|bags
10600 10686|FHM|bags
10602 10611 10685|KGB|bags
10676|FMG|bags
10687|FG|bags
9987 9998 9999 10001 10004 10045 10048 10050 10051 10052 10053 10054 10056 10057 10059 10061 10063 10172 10173 10695 10697 10772 10773 10774 10775 10776 10778 10779 10781 10782 10786 10788 10789 10790 10792 10797 10798 10800 10994 10995 10998 11057 11061 11062 11063 11064 11065 11066 11081 11655 11805 11893 11894 11895 11896 12210 12266 12271 12377 12378 12379 12380 12381 12382 12383 12384 12385 12386 12387 12388 12389 12390 12391 12392 12393|FHMKGB|clothes
9992 9995 9996 10000 10047 10062 10065 10511 10512 10784 10996 10999|FG|clothes
9989|KGB|clothes
10088|FHMG|clothes
10770 10771|HKGB|clothes
9848 10101 10102 10104 10106 10495 10523 10561 10689 10691 10693|FHMKGB|jewels
10103|FHM|jewels
10105|H|jewels
10107 10108|FG|jewels
10007 10087 10100 10112 10113 10114 10952 11180 11473 11863 11864 12399 12400 12401|FHMKGB|small
10078 10080 10082 10109 10110 10111 10633 11468 11587|FHMKGB|accessories
10563|FG|accessories
11394 11395 11396 11397 11400 11404 11406 11408 11410 11414 11416 11418 11420|F|underwear
11402 11422|FG|underwear
11412|FKGB|underwear
11470 11471 11472 11475 11476 11477 11876 11877 11878|FHMKGB|underwear
11658|FHMKGB|home`;

export const SPARTOO_CATEGORIES: ReadonlyMap<string, { genders: string; group: string }> = new Map(
  TABLE.trim().split("\n").flatMap(line => {
    const [codes, genders, group] = line.split("|");
    return codes.split(" ").map(code => [code, { genders, group }] as const);
  }),
);

export function categoryAllows(code: string, sex: string | null): boolean {
  const entry = SPARTOO_CATEGORIES.get(code);
  // An unknown code (a table Spartoo extended later) is not ours to refuse: Spartoo already accepts it in the live feed.
  return !entry || sex === null || entry.genders.includes(sex);
}

// ---------------------------------------------------------------------------
// Gender
// ---------------------------------------------------------------------------
const hasTag = (tags: readonly string[], ...names: string[]) => tags.some(t => names.includes(t.trim().toLowerCase()));

/** Used only when the metafield rule gives nothing. Adults only: the shop sells no children's sizes. */
export function deriveSpartooGender(input: { psCategory1: string | null; tags: readonly string[]; title: string; productType: string }): SpartooGenderCode | null {
  const meta = (input.psCategory1 ?? "").toLowerCase();
  if (meta.includes("unisex")) return "M";
  const man = hasTag(input.tags, "col:uomo", "uomo"), woman = hasTag(input.tags, "col:donna", "donna");
  if (hasTag(input.tags, "col:unisex", "unisex") || (man && woman)) return "M";
  if (man) return "H";
  if (woman) return "F";
  const title = input.title.toLowerCase();
  if (/\bunisex\b/.test(title)) return "M";
  if (/\buomo\b/.test(title)) return "H";
  if (/\bdonna\b/.test(title)) return "F";
  return /^(zaini|valigie|borsoni e valigie|pochette e borselli|portachiavi|sciarpe e foulard|cappelli e berretti|calze)$/i.test(input.productType.trim()) ? "M" : null;
}

// ---------------------------------------------------------------------------
// Model name: "must not contain the category, the colour or the brand" (Spartoo flow documentation)
// ---------------------------------------------------------------------------
const TYPE_WORDS = /\b(piumin[oi]|giubbott[oi]|giacc(?:a|he|one)|cappott[oi]|trench|parka|bomber|pullover|gilet|smanicat[oi]|pantalon[ei]|pantaloncin[oi]|tuta|jeans|bermuda|shorts?|gonn[ae]|abit[oi]|vestit[oi]|felp[ae]|magli(?:a|e|one|oni|eria|etta)|cardigan|camici[ae]|blus[ae]|t-?shirt|polo|top|cappell(?:o|i|ino|ini)|berrett[oi]|beanie|cuffi[ae]|sciarp[ae]|foulard|guant[oi]|calz[ei]|calzin[oi]|cintur[ae]|bors[ae]|borson[ei]|borsell[oi]|zain[oi]|zainett[oi]|valigi[ae]|trolley|pochette|marsupi[oi]?|portafogli[oi]?|portachiavi|astucci[oi]?|sneakers?|scarp[ae]|stival(?:e|i|etto|etti)|sandal[oi]|ciabatt[ae]|pantofol[ae]|set regalo)\b/gi;
const GENDER_WORDS = /\b(uomo|donna|unisex)\b/gi;
const COLOR_WORDS = /\b(bianc[oaie]|ner[oaie]|gial+[oaie]|ross[oaie]|rosa|viola|blu|azzurr[oaie]|celeste|verd[ei]|marron[ei]?|grigi[oaie]?|beige|or[oa]\b|argento|arancion[ei]|arancio|bordeaux|kaki|khaki|cammello|panna|crema|ecru|navy|multicolor[ei]?|multicolou?r|antracite|tabacco|cuoio|sabbia|ottanio|petrolio|senape|fango|tortora|lilla|fucsia|corallo|turchese|nude|avorio|ghiaccio)\b/i;

export function deriveModelName(input: { title: string; vendor: string }): string | null {
  let title = input.title.replace(/\s+/g, " ").trim();
  const vendor = input.vendor.replace(/\.$/, "").trim();
  for (const brand of [input.vendor, vendor, ...vendor.split(/\s+-\s+/)]) {
    const escaped = brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (brand.length >= 3) title = title.replace(new RegExp(`(^|\\s)${escaped}\\.?(?=\\s|$)`, "ig"), " ");
  }
  const segments = title.split(/\s+[-–—|]\s+/);
  const parts = segments.map(part => {
    let p = part.replace(/\s+con\s+.*$/i, " ");           // "con cappuccio ..." describes, it does not name
    const color = COLOR_WORDS.exec(p);
    if (color && color.index > 0) p = p.slice(0, color.index);  // everything after the first colour is the colour name
    else if (color) p = p.replace(COLOR_WORDS, " ");
    return p.replace(TYPE_WORDS, " ").replace(GENDER_WORDS, " ").replace(/\s+/g, " ")
      .replace(/^[\s,.:;'"-]+|[\s,.:;'"-]+$/g, "").replace(/^(in|di|da)\s+/i, "").trim();
  }).filter(p => /[A-Za-zÀ-ÿ0-9]{2,}/.test(p));
  // "Double Stuffed - Bunny - Cappellino" and "Double Stuffed - Horsey - Cappellino" are two models: keep both words.
  const name = segments.length > 2 ? parts.join(" ") : parts[0] ?? "";
  return name.length >= 2 && name.length <= 60 ? name : null;
}

// ---------------------------------------------------------------------------
// Colour names in the four languages of the feed
// ---------------------------------------------------------------------------
const COLOR_NAMES: Readonly<Record<string, readonly [string, string, string]>> = { // French, German, Spanish
  bianco: ["Blanc", "Weiß", "Blanco"], giallo: ["Jaune", "Gelb", "Amarillo"], arancione: ["Orange", "Orange", "Naranja"], arancio: ["Orange", "Orange", "Naranja"],
  rosso: ["Rouge", "Rot", "Rojo"], rosa: ["Rose", "Rosa", "Rosa"], viola: ["Violet", "Violett", "Violeta"], blu: ["Bleu", "Blau", "Azul"], verde: ["Vert", "Grün", "Verde"],
  marrone: ["Marron", "Braun", "Marrón"], grigio: ["Gris", "Grau", "Gris"], nero: ["Noir", "Schwarz", "Negro"], oro: ["Doré", "Gold", "Dorado"], argento: ["Argenté", "Silber", "Plateado"],
  multicolore: ["Multicolore", "Mehrfarbig", "Multicolor"], multi: ["Multicolore", "Mehrfarbig", "Multicolor"], vari: ["Multicolore", "Mehrfarbig", "Multicolor"], beige: ["Beige", "Beige", "Beige"],
};
/** Name of a basic colour in the language of the shop window; empty when we do not know it (an Italian word would be wrong). */
export function colorNameIn(color: string | null, language: string): string {
  const name = (color ?? "").trim();
  if (language === "IT") return name;
  const row = COLOR_NAMES[name.toLowerCase()], index = ["FR", "DE", "ES"].indexOf(language);
  return row && index >= 0 ? row[index] : "";
}

// ---------------------------------------------------------------------------
// Sizes
// ---------------------------------------------------------------------------
/** Pairs Spartoo accepts for socks and shoes ("41 / 46"): its own table, read on 2026-12-23. */
const PAIR_SIZES = new Set(["34 / 35", "34 / 36", "34 / 38", "35 / 36", "35 / 38", "36 / 37", "36 / 38", "36 / 40", "36 / 41", "37 / 38", "37 / 39", "37 / 41", "38 / 39", "38 / 42", "39 / 40", "39 / 41", "39 / 42", "40 / 41", "40 / 42", "40 / 45", "41 / 42", "41 / 43", "41 / 46", "42 / 43", "42 / 44", "42 / 46", "43 / 44", "43 / 45", "43 / 46", "44 / 45", "45 / 46", "45 / 47", "46 / 47", "46 / 48", "46 / 50", "47 / 48", "48 / 49"]);
const CLOTHES_TYPES = /^(maglieria|camicie e bluse|camicie|giacche e cappotti|giacche|cappotti|pantaloni|gonne|vestiti e abiti|abiti|t-shirt e top|t-shirt e polo|t-shirt|felpe|gilet)$/i;

/**
 * Size label Spartoo refuses -> the label its table has for the same size. Null = nothing to repair.
 * - socks/shoes ranges "41-46" -> "41 / 46";
 * - French one-digit sizes of clothing (Grace & Mila "0", "1", "2") -> "T0", "T1", "T2"; a bare "2" would be read as a child size.
 */
export function repairSpartooSize(size: string, productType: string, vendor: string): string | null {
  const range = /^(\d{2})\s*[-/]\s*(\d{2})$/.exec(size.trim());
  if (range) {
    const label = `${range[1]} / ${range[2]}`;
    return label !== size && PAIR_SIZES.has(label) ? label : null;
  }
  if (/^[0-5]$/.test(size.trim()) && CLOTHES_TYPES.test(productType.trim()) && /^grace\s*&\s*mila$/i.test(vendor.trim())) return `T${size.trim()}`;
  return null;
}

// ---------------------------------------------------------------------------
// Category from our own product type and name
// ---------------------------------------------------------------------------
/**
 * On 2026-12-28 Spartoo tested our feed and asked to correct the categories inherited from Channable: caps and beanies all
 * under "Cappelli", weekend bags under "Zaini", clutches under "Borse a mano", women's shirts under "Top / Blusa". The same
 * source also had men's socks under "Slip" and nearly every jacket under "Cappotti". The shop's product type is reliable,
 * so it chooses the family; the name (then the description) chooses the sub-category, and the family's general code is used
 * when neither says it, as the Spartoo documentation asks.
 */
type NameCase = readonly [pattern: RegExp, code: string];
type Family = {
  types: RegExp;
  /** Matched on the title, in order; a code the gender does not allow is skipped. */
  title?: readonly NameCase[];
  /** Matched on "title ¦ description", when the title alone did not decide. */
  text?: readonly NameCase[];
  /** Tried before `title`, by gender ("women" also covers unisex). */
  women?: readonly NameCase[]; men?: readonly NameCase[];
  /** General code of the family; null = leave the choice to the live catalogue. */
  general: string | null; generalMen?: string;
};
const FAMILIES: readonly Family[] = [
  { types: /^(cappelli|berretti|cuffie|cappelli e (berretti|cuffie))$/i, general: "10111",
    title: [[/beanie|cuffi[ae]|passamontagna|balaclava|ski ?mask/i, "10109"], [/cappellino|baseball|trucker|snapback|\bdavis\b|\b50[47]\b/i, "10110"], [/berrett/i, "10109"], [/bucket|pescator|panama|fedora/i, "10111"]],
    text: [[/cappellino da baseball|trucker|snapback|con visiera/i, "10110"]] },
  { types: /^zaini$/i, general: "10091" },
  { types: /^(borsoni e valigie|valigie)$/i, general: "10096", title: [[/\bhard\b.*luggage|valigi\w* rigid/i, "10650"], [/luggage|trolley|valigi[ae]|baule/i, "10098"]] },
  { types: /^(portachiavi|charm)$/i, general: "10633" },
  { types: /^portafogli( e portacarte)?$/i, general: "10085" },
  { types: /^beauty case$/i, general: "10639" },
  { types: /^pochette( e borselli)?$/i, general: "10678",
    title: [[/astucci|pencil/i, "10567"], [/marsupi/i, "10094"], [/cosmetic|wash ?bag|toiletry/i, "10639"]],
    text: [[/(crossbody|sling)\b.*marsupi/i, "10094"], [/^[^¦]*(tracoll|crossbody|messenger|sling)/i, "10755"]] },
  { types: /^borse$/i, general: "10498",
    title: [[/\btote\b|shopper|shopping/i, "10676"], [/a spalla|shoulder|hobo/i, "10596"], [/tracoll|crossbody|camera bag/i, "10755"], [/paglia|raffia|straw/i, "12397"]] },
  { types: /^calze$/i, general: "10087", title: [[/collant/i, "11422"], [/salvapied|fantasmin|\blow\b/i, "11864"], [/\blung[ahe]+\b|\btall\b|\bhigh\b|gambalett/i, "11863"]] },
  { types: /^sciarpe( e foulard)?$/i, general: "10080" }, { types: /^cinture$/i, general: "10078" }, { types: /^guanti$/i, general: "10082" },
  { types: /^teli mare$/i, general: "11658" },
  { types: /^intimo$/i, general: null,
    women: [[/\bbody\b/i, "11412"], [/un-?padded|non imbottit/i, "11394"], [/padded|imbottit/i, "11396"], [/thong|perizoma/i, "11406"], [/brief|slip|culotte/i, "11402"]],
    men: [[/boxer|trunk/i, "11475"], [/brief|slip/i, "11477"]] },
  { types: /^costumi$/i, general: "9995", generalMen: "10778",
    women: [[/costume intero|one-?piece/i, "9996"], [/due pezzi/i, "9995"], [/\btop\b|\bslip\b|bralette|balconette/i, "9992"]] },
  { types: /^camicie( e bluse)?$/i, general: "10047", generalMen: "10771", title: [[/overshirt/i, "12210"]],
    women: [[/caftan|tunic/i, "10065"], [/\bblus[ae]\b|\btop\b/i, "10511"]], men: [[/bowling|hawai|manic(a|he) cort|mezze maniche/i, "10770"]],
    text: [[/manic(a|he) cort|mezze maniche/i, "10770"]] },
  { types: /^t-?shirt( e (polo|top))?$/i, general: "10001",
    title: [[/canott|smanicat|senza maniche/i, "10048"], [/\bpolo\b.*manic(a|he) lung/i, "10782"], [/\bpolo\b/i, "10052"], [/\btop\b/i, "10511"], [/manic(a|he) lung/i, "10697"]],
    text: [[/^[^¦]*(t-?shi?rt|\btee\b).*manic(a|he) lung/i, "10697"], [/^[^¦]*(t-?shi?rt|\btee\b|manic(a|he) cort)/i, "10056"]] },
  { types: /^felpe$/i, general: "10054", title: [[/cappuccio|hoodie|hooded/i, "10173"], [/\bpile\b|fleece/i, "10051"]] },
  { types: /^maglieria$/i, general: "10053", title: [[/cardigan/i, "10695"], [/^polo a manica lunga/i, "10782"]] },
  { types: /^pantaloni$/i, general: "10004", title: [[/\bda sci\b/i, "12386"], [/felpa|\btuta\b|jogger/i, "10776"], [/\bcargo\b/i, "10798"], [/\bchino\b/i, "10772"], [/palazzo|wide leg/i, "12385"]] },
  { types: /^jeans$/i, general: "9998",
    title: [[/skinny/i, "10994"], [/\bslim\b/i, "10775"], [/straight|dritt[oi]/i, "10059"], [/tapered/i, "11896"], [/bootcut/i, "10774"], [/\bflare|a zampa/i, "11894"], [/boy-?(fit|friend)/i, "10996"], [/wide|baggy|barrel|loose/i, "12387"]] },
  { types: /^(shorts|bermuda)$/i, general: "10063" },
  { types: /^gonne$/i, general: "10512", title: [[/\bmidi\b/i, "12392"], [/\bmini\b|\bcorta\b/i, "12390"], [/\blunga\b|\bmaxi\b/i, "12391"]] },
  { types: /^(vestiti e abiti|abiti)$/i, general: "10000", title: [[/abito (corto|mini)\b/i, "10062"], [/abito (lungo|maxi)\b/i, "10784"], [/\bmidi\b/i, "12393"]] },
  { types: /^(giacche e cappotti|giacche|cappotti|gilet)$/i, general: "9999",
    title: [[/overshirt/i, "12210"], [/trench/i, "10786"], [/\bparka\b/i, "10781"], [/piumin|\bpuff|in piuma/i, "10773"], [/cappott|peacoat|montgomery/i, "10050"], [/blazer|doppiopetto|in jersey/i, "10057"],
      [/\bdenim\b/i, "10790"], [/similpelle|ecopelle|\bin pelle\b/i, "10789"], [/\bda sci\b/i, "12382"]],
    text: [[/^[^¦]*(gilet|\bvest\b)[^¦]*¦.*imbottit/i, "10773"], [/¦ ?(piumino\b|.{0,60}\bè un piumino\b)/i, "10773"], [/¦.{0,40}(\bimpermeabile (unisex|uomo|donna)|\bk-way\b)/i, "10800"], [/^[^¦]*giacc[^¦]*¦.*(monopetto|(impostazione|linguaggio) sartorial)/i, "10057"],
      [/^[^¦]*(giubbott|bomber)/i, "10045"], [/¦.{0,120}\bbomber\b/i, "10045"]] },
  { types: /^stivaletti e stivali$/i, general: null, title: [[/antipioggia|wellington/i, "10012"]] },
];
/** Two baseball caps that neither the name nor the description calls caps (seen in the photos). */
const CATEGORY_OVERRIDE_IDS: ReadonlyMap<string, string> = new Map([["10452552483157", "10110"], ["10452552417621", "10110"]]);
/** The first lines of a description say what the product is; further down it is styling advice and other models. */
const DESCRIPTION_CHARS = 1200;

export type NamedProduct = { reference?: string; title: string; productType: string; /** Plain text, not HTML. */ description?: string; sex: string | null };
export function categoryFromName(input: NamedProduct): string | null {
  const type = input.productType.trim(), title = input.title.replace(/\s+/g, " ").trim();
  const fixed = input.reference ? CATEGORY_OVERRIDE_IDS.get(input.reference) : undefined;
  if (fixed) return fixed;
  const family = FAMILIES.find(f => f.types.test(type));
  if (!family) return null;
  const text = `${title} ¦ ${(input.description ?? "").replace(/\s+/g, " ").trim().slice(0, DESCRIPTION_CHARS)}`;
  const man = input.sex === "H";
  const pick = (cases: readonly NameCase[] | undefined, value: string) => cases?.find(([pattern, code]) => pattern.test(value) && categoryAllows(code, input.sex))?.[1];
  const code = pick(man ? family.men : family.women, title) ?? pick(family.title, title) ?? pick(family.text, text) ?? (man ? family.generalMen : undefined) ?? family.general;
  return code && categoryAllows(code, input.sex) ? code : null;
}

// ---------------------------------------------------------------------------
// Category choice: our own table first, then the code already live, then what the live catalogue does for the same type.
// ---------------------------------------------------------------------------
export type CategorySample = { productType: string; sex: string | null; code: string };
type Learned = { code: string; samples: number };
export type CategoryModel = { byTypeSex: Map<string, Learned>; byType: Map<string, Learned>; support: Record<string, Record<string, number>> };
/** One or two products are an accident of today's catalogue, not a rule: then our own table decides. */
const ENOUGH_SAMPLES = 3;
const norm = (s: string) => s.trim().toLowerCase();

export function learnCategories(samples: readonly CategorySample[]): CategoryModel {
  const count = (key: string, code: string, into: Map<string, Map<string, number>>) => {
    const codes = into.get(key) ?? into.set(key, new Map()).get(key)!;
    codes.set(code, (codes.get(code) ?? 0) + 1);
  };
  const bySex = new Map<string, Map<string, number>>(), byType = new Map<string, Map<string, number>>();
  for (const s of samples) {
    if (!s.code || s.code === "0" || !s.productType.trim()) continue;
    count(`${norm(s.productType)}|${s.sex ?? "?"}`, s.code, bySex);
    count(norm(s.productType), s.code, byType);
  }
  // Ties go to the lower code so that the result does not depend on the reading order.
  const winner = (codes: Map<string, number>): Learned => { const [code, samples] = [...codes].sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]))[0]; return { code, samples }; };
  const support: Record<string, Record<string, number>> = {};
  for (const [key, codes] of bySex) support[key] = Object.fromEntries([...codes].sort((a, b) => b[1] - a[1]));
  return {
    byTypeSex: new Map([...bySex].map(([k, v]) => [k, winner(v)])),
    byType: new Map([...byType].map(([k, v]) => [k, winner(v)])), support,
  };
}

/** Last resort for a product type the live catalogue has never shown. */
const STATIC_CATEGORY: ReadonlyArray<readonly [RegExp, string, string?]> = [
  [/^sneakers$/i, "10002"], [/^stivaletti e stivali$/i, "10014"], [/^sandali$/i, "10041"], [/^pantofole$/i, "10016"],
  [/^borse$/i, "10498"], [/^zaini$/i, "10091"], [/^(valigie)$/i, "10098"], [/^borsoni e valigie$/i, "10096"], [/^beauty case$/i, "10099"],
  [/^pochette( e borselli)?$/i, "10678"], [/^portafogli/i, "10085"], [/^portachiavi$/i, "10633"], [/^occhiali da sole$/i, "9848"],
  [/^(cappelli e berretti)$/i, "10110"], [/^cappelli$/i, "10111"], [/^(berretti|cuffie|cappelli e cuffie)$/i, "10109"], [/^sciarpe/i, "10080"], [/^guanti$/i, "10082"],
  [/^cinture$/i, "10078"], [/^calze$/i, "10087"], [/^charm$/i, "10561"],
  [/^(giacche|giacche e cappotti|coats & jackets)$/i, "9999"], [/^cappotti$/i, "10050"], [/^gilet$/i, "10773"], [/^jeans$/i, "9998"], [/^pantaloni$/i, "10004"],
  [/^(shorts|bermuda)$/i, "10063"], [/^felpe$/i, "10054"], [/^maglieria$/i, "10053"], [/^t-shirt/i, "10001"], [/^completi e cravatte$/i, "11061"],
  [/^(vestiti e abiti|abiti)$/i, "10000"], [/^gonne$/i, "10512"], [/^costumi$/i, "9996", "F"], [/^costumi$/i, "10778"],
  [/^camicie( e bluse)?$/i, "10047", "F"], [/^camicie( e bluse)?$/i, "10771", "H"],
];

export type CategoryChoice = { code: string | null; source: "name" | "live" | "learned" | "static" | null };
export function chooseCategory(input: { liveCode: string | null | undefined; productType: string; sex: string | null; model?: CategoryModel; named?: string | null }): CategoryChoice {
  if (input.named) return { code: input.named, source: "name" };
  const live = (input.liveCode ?? "").trim();
  if (live && live !== "0") return { code: live, source: "live" };
  const type = norm(input.productType);
  const learned = [input.model?.byTypeSex.get(`${type}|${input.sex ?? "?"}`), input.model?.byType.get(type)].filter((l): l is Learned => !!l && categoryAllows(l.code, input.sex));
  const solid = learned.find(l => l.samples >= ENOUGH_SAMPLES);
  if (solid) return { code: solid.code, source: "learned" };
  for (const [pattern, code, sex] of STATIC_CATEGORY)
    if (pattern.test(input.productType.trim()) && (!sex || sex === input.sex) && categoryAllows(code, input.sex)) return { code, source: "static" };
  return learned.length ? { code: learned[0].code, source: "learned" } : { code: null, source: null };
}

// ---------------------------------------------------------------------------
// French sales ("soldes"): Spartoo wants <sales>1</sales> for France, only on real sales dates.
// ---------------------------------------------------------------------------
export type SalesWindow = { from: string; to: string };
/**
 * Mainland France, from the arrêté of 27 May 2019: winter 2027 from Wednesday 6 January 8:00 to Tuesday 9 February
 * (five weeks instead of four, arrêté of 22 December 2026); summer 2027 from Wednesday 23 June 8:00 to Tuesday 20 July. The flag goes up at 05:00 Paris time because Spartoo asks
 * for the sales to be in the feed before 07:00 and reads it about once an hour.
 */
export const FRENCH_SALES: readonly SalesWindow[] = [
  { from: "2027-01-06T05:00:00+01:00", to: "2027-02-09T23:59:59+01:00" },
  { from: "2027-06-23T05:00:00+02:00", to: "2027-07-20T23:59:59+02:00" },
];
const MONTH_MS = 30 * 86_400_000;

/** French law: only goods already on sale for at least a month when the sales start can be sold as "soldes". */
export function inFrenchSales(now: number, onSaleSince: string | null | undefined, windows: readonly SalesWindow[] = FRENCH_SALES): boolean {
  const window = windows.find(w => now >= Date.parse(w.from) && now <= Date.parse(w.to));
  const since = Date.parse(onSaleSince ?? "");
  return !!window && Number.isFinite(since) && since <= Date.parse(window.from) - MONTH_MS;
}
