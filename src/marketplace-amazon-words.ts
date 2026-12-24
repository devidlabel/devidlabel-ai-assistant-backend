import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces.js";
import { colourOf } from "./marketplace-amazon-page.js";
import { COLOUR_WORDS, COLOURS, firstColour, LOCALES, say, type ColourName } from "./marketplace-amazon-page-words.js";
import { AMAZON_MARKETS, type AmazonMarket } from "./marketplace-amazon-rules.js";
import type { D1Like } from "./marketplace-engine-store.js";

/**
 * When our data contradict the page an offer stands on (error 8541), Amazon drops everything we send with it, the safety
 * contacts too. Its message names what clashes and in which language ours is written. Each language is one of our offers:
 * a German offer is held up by the colour on the Italian one. This module reads the message, looks for signs that the page
 * is about another item (then nothing is touched: a person looks), and puts the page's words on our offers elsewhere.
 */
type Json = Record<string, unknown>;
export const CLASH = "8541";
const DAY = 86_400_000, HOUR = 3_600_000;

const wordsOf = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
/** Brands the shop calls by one name and the maker's own pages by another: Red Sox Appeal is made by Rede. */
const ALSO_CALLED: Readonly<Record<string, readonly string[]>> = { redsox: ["redetime", "rede", "red"] };
/** A wrong barcode leads to somebody else's product: the brand of the page has to be recognisably the same. */
export function sameBrand(vendor: string, pageBrand: string): boolean {
  const a = wordsOf(vendor), b = wordsOf(pageBrand), ja = a.join(""), jb = b.join("");
  if (!ja || !jb) return false;
  if (ja === jb || ALSO_CALLED[ja]?.includes(jb)) return true;
  const [short, long, parts] = ja.length <= jb.length ? [ja, jb, b] : [jb, ja, a];
  if (short.length >= 5 && long.includes(short)) return true;
  // Short names ("Mou", "K-Way") only as whole words, or "Bob" would match "Bobux".
  for (let i = 0; i < parts.length; i++) for (let n = i + 1, joined = ""; n <= parts.length; n++) { joined += parts[n - 1]; if (joined === short) return true; if (joined.length >= short.length) break; }
  return a.some(w => w.length >= 5 && b.includes(w));
}

export type Said = { value: string; /** For colours: the plain colour it belongs to. */ standard: string | null };
/** One attribute both sides give, by language ("it_IT"): what our offers say and what the page says. */
export type Clash = { ours: Record<string, string[]>; theirs: Record<string, Said> };
const SIDES = /[„«“"'‘]\s*\{?([a-z_]{3,40})(?:\.[a-z_]+)?[^()[\]]*\([^()[\]]{2,24}\[([^\]]*)\]\s*\/\s*Amazon\s*:?\s*\[([^\]]*)\]/g;
function sideOf(text: string): Array<{ locale: string } & { value: string | null; standard: string | null }> {
  const all: Array<{ locale: string; value: string | null; standard: string | null }> = [];
  for (const m of text.replace(/alternate_representations\s+"(?:\{[^}]*\}|undefined)"\s*,?\s*/g, "").matchAll(/(?:([a-z]{2}_[A-Z]{2})\s*:\s*)?(?:([a-z_]+)\s+)?"([^"]*)"/g)) {
    if (m[1] || all.length === 0) all.push({ locale: m[1] ?? "", value: null, standard: null });
    const at = all[all.length - 1], said = m[3] && m[3] !== "undefined" ? m[3] : null;
    if (m[2] === "standardized_values") at.standard ??= said; else if (!m[2] || m[2] === "value") at.value ??= said;
  }
  return all;
}
/**
 * color (Merchant [it_IT: value "Bianco", de_DE: value "Weiß"] / Amazon [it_IT: value "Grigio Chiaro", en_GB: value "Bright
 * Grey"]). The word for "merchant" and the quotes change with the language of the message.
 */
export function clashesIn(message: string): Record<string, Clash> {
  const all: Record<string, Clash> = {};
  for (const m of message.matchAll(SIDES)) {
    const at = (all[m[1]] ??= { ours: {}, theirs: {} });
    for (const s of sideOf(m[2])) if (s.value) (at.ours[s.locale] ??= []).push(s.value);
    for (const s of sideOf(m[3])) if (s.value) at.theirs[s.locale] ??= { value: s.value, standard: s.standard };
  }
  return all;
}

/** Names are the same in every language; the rest is only taken over in the language of the country. */
const NAMES = /^(?:brand|manufacturer|model_name|model_number|part_number)$/;
/** What the page says, as we would write it in one country. `anyLanguage`: a text in another language is better than a clash. */
export function wordFor(key: string, clash: Clash, market: AmazonMarket, anyLanguage = false): { value: string; standardized_values?: string[] } | null {
  const here = clash.theirs[LOCALES[market]], any = here ?? clash.theirs.en_GB ?? Object.values(clash.theirs)[0];
  if (!any) return null;
  if (key !== "color") return here || anyLanguage || NAMES.test(key) ? { value: any.value } : null;
  const colour = firstColour(any.value) ?? firstColour(any.standard ?? ""), group = colour ? say(COLOURS[colour].group, market) : null;
  if (!here) return colour ? { value: say(COLOURS[colour].name, market), standardized_values: [group as string] } : null;
  // The page's own plain colour only when it is one of the usual ones: it also gives "Rojo 1" or "Farbe: schwarz".
  const usual = Object.values(COLOURS).some(c => say(c.group, market) === here.standard);
  return { value: here.value, standardized_values: [usual ? here.standard as string : group ?? here.value] };
}
/** The attributes of one of our offers that change when the page's words take the place of ours; null when none does, or the page is another brand's. */
export function takeWords(attributes: Json, vendor: string, market: AmazonMarket, clashes: Readonly<Record<string, Clash>>, anyLanguage = false): Record<string, unknown> | null {
  const next: Record<string, unknown> = {};
  for (const [key, clash] of Object.entries(clashes)) {
    const now = attributes[key], one = Array.isArray(now) ? now[0] as Json | undefined : undefined;
    if (!one) continue; // not something we send there
    const word = wordFor(key, clash, market, anyLanguage);
    if (key === "brand" && Object.values(clash.theirs).some(s => !sameBrand(vendor, s.value))) return null;
    if (!word || typeof one.value !== "string" || word.value === one.value) continue;
    next[key] = [{ ...one, ...word }];
  }
  return Object.keys(next).length ? next : null;
}

// ---- is the page about our item? ------------------------------------------------------------------------------------
/** Colours two people may name differently for the same thing. */
const NEAR: ReadonlyArray<readonly ColourName[]> = [["white", "beige", "grey", "silver"], ["beige", "brown", "gold", "orange"], ["grey", "black", "blue"], ["red", "burgundy", "pink", "orange"], ["burgundy", "purple", "pink", "brown"], ["blue", "light_blue", "turquoise", "purple"], ["turquoise", "green"], ["green", "beige", "yellow"], ["yellow", "gold", "orange"]];
export const near = (a: ColourName, b: ColourName) => a === b || a === "multi" || b === "multi" || NEAR.some(f => f.includes(a) && f.includes(b));
export const coloursIn = (text: string): ColourName[] => [...new Set(COLOUR_WORDS.filter(([re]) => re.test(text)).map(([, name]) => name))];
/** "38 EU", "M", "Pantalon W000H.000 24", "Doudoune pour homme, bleu, L": the size at the end, if there is one. */
export function lastSize(text: string): string | null {
  const m = /(?:^|[\s,(/-])(XXS|XS|S|M|L|XL|XXL|XXXL|[2-4]XL|\d{2}(?:[.,]5)?)\)?(?:\s*(?:EU|IT|FR|DE|ES))?\)?\s*$/.exec(text.trim());
  return m ? m[1].replace(",", ".").replace(/^2XL$/, "XXL").replace(/^3XL$/, "XXXL") : null;
}
export type Ours = { colours: ColourName[]; size: string | null };
/** Signs that the page is about something else than what we have in the shop. */
export function otherItem(clashes: Readonly<Record<string, Clash>>, vendor: string, ours: Ours): "other_brand" | "other_colour" | "other_size" | null {
  const { brand, color, item_name: title, size } = clashes;
  if (brand && Object.values(brand.theirs).some(s => !sameBrand(vendor, s.value))) return "other_brand";
  if (color) {
    const theirs = [...new Set(Object.values(color.theirs).flatMap(s => coloursIn(`${s.value} ${s.standard ?? ""}`)))];
    if (ours.colours.length && theirs.length && !ours.colours.some(a => theirs.some(b => near(a, b)))) return "other_colour";
  }
  for (const s of [...Object.values(title?.theirs ?? {}), ...Object.values(size?.theirs ?? {})]) {
    const theirs = lastSize(s.value), number = /^\d/;
    if (!theirs || !ours.size || theirs === ours.size || number.test(theirs) !== number.test(ours.size)) continue;
    const apart = Math.abs(Number(theirs) - Number(ours.size)); // clothes carry another number abroad: 4 or 6 away
    if (!(apart === 4 || apart === 6)) return "other_size";
  }
  return null;
}
export async function oursFrom(db: D1Like, sku: string): Promise<Ours> {
  const row = await db.prepare(
    `SELECT v.title AS size, json_extract(p.node, '$.title') AS title, json_extract(p.node, '$.descriptionHtml') AS html, json_extract(p.node, '$.color.reference.field.value') AS colour
     FROM variants v JOIN products p ON p.id = v.product_id WHERE v.sku = ?1 LIMIT 1`,
  ).bind(sku).first<{ size: string | null; title: string | null; html: string | null; colour: string | null }>();
  if (!row) return { colours: [], size: null };
  // The title is the surest place; the shop's own colour field is often only a default.
  const named = coloursIn(row.title ?? ""), other = named.length ? null : colourOf({ title: row.title ?? "", descriptionHtml: row.html ?? "", colour: row.colour });
  return { colours: named.length ? named : other ? [other] : [], size: lastSize(row.size ?? "") };
}

// ---- our offers in the other countries ------------------------------------------------------------------------------
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((x): x is Json => x !== null && typeof x === "object") : []);
export const errorsOf = (body: Json): string[] => [...new Set(list(body.issues).filter(i => i.severity === "ERROR").map(i => String(i.code)))];
export const clashText = (body: Json): string => list(body.issues).filter(i => i.severity === "ERROR" && String(i.code) === CLASH).map(i => String(i.message ?? "")).join("\n");
export const asPatches = (next: Record<string, unknown>) => Object.entries(next).map(([key, value]) => ({ op: "replace" as const, path: `/attributes/${key}`, value }));

export type AskListing = (market: AmazonMarket, sku: string, query: string, body?: unknown) => Promise<{ status: number; body: Json }>;
export type Aligned = { /** Countries where our offer now says what the page says. */ markets: AmazonMarket[]; /** What could not be put right. */ stuck: string | null; busy: number | null };
/**
 * Puts the page's words on our offers in the other countries the message points to. Amazon needs some minutes to take note:
 * the offer that was held up is tried again later. Three times a week at most, in case somebody keeps writing the old words.
 */
export async function alignElsewhere(db: D1Like, ask: AskListing, at: { sku: string; vendor: string; market: AmazonMarket; message: string; now: () => number; live: boolean }): Promise<Aligned> {
  const done: Aligned = { markets: [], stuck: null, busy: null }, todo = new Map<AmazonMarket, Record<string, Clash>>();
  for (const [key, clash] of Object.entries(clashesIn(at.message))) for (const locale of Object.keys(clash.ours)) {
    const market = AMAZON_MARKETS.find(m => LOCALES[m] === locale);
    if (market === at.market || locale === "") continue;
    if (!market) { done.stuck ??= `${key} ${locale}`; continue; } // an offer of ours in a country we do not write to
    todo.set(market, { ...todo.get(market), [key]: clash });
  }
  for (const [market, clashes] of todo) {
    const before = await db.prepare("SELECT COUNT(*) AS n, MAX(at) AS last FROM amazon_writes WHERE market = ?1 AND sku = ?2 AND kind = 'words_there' AND at > ?3").bind(market, at.sku, at.now() - 7 * DAY).first<{ n: number; last: number | null }>();
    if ((before?.last ?? 0) > at.now() - 2 * HOUR) { done.markets.push(market); continue; } // just written: Amazon has not taken note yet
    const keys = Object.keys(clashes).join("+");
    if ((before?.n ?? 0) >= 3) { done.stuck ??= `${keys} ${market} again`; continue; }
    const live = await ask(market, at.sku, "&includedData=summaries,attributes,issues&issueLocale=en_GB");
    if (live.status === 404) continue;
    if (live.status !== 200) { done.busy = live.status; return done; }
    const productType = list(live.body.summaries).find(s => s.marketplaceId === AMAZON_EU_MARKETPLACES[market])?.productType, has = (live.body.attributes ?? {}) as Json;
    let next = takeWords(has, at.vendor, market, clashes);
    if (typeof productType !== "string" || !next) { done.stuck ??= `${keys} ${market}`; continue; }
    const check = () => ask(market, at.sku, "&issueLocale=en_GB&mode=VALIDATION_PREVIEW", { productType, patches: asPatches(next as Record<string, unknown>) });
    let preview = await check();
    const more = takeWords({ ...has, ...next }, at.vendor, market, clashesIn(clashText(preview.body)));
    if (more) { next = { ...next, ...more }; preview = await check(); }
    if (preview.status === 0 || preview.status === 429 || preview.status >= 500) { done.busy = preview.status; return done; }
    const known = new Set([CLASH, ...errorsOf(live.body)]), fresh = preview.status === 200 ? errorsOf(preview.body).filter(code => !known.has(code)) : [`http_${preview.status}`];
    if (fresh.length) { done.stuck ??= `${keys} ${market} ${fresh.join("+")}`; continue; }
    if (!at.live) { done.markets.push(market); continue; }
    const sent = await ask(market, at.sku, "&issueLocale=en_GB", { productType, patches: asPatches(next) }), accepted = sent.status === 200 && sent.body.status === "ACCEPTED";
    await db.prepare("INSERT INTO amazon_writes (at, market, sku, kind, status, submission_id) VALUES (?1, ?2, ?3, 'words_there', ?4, ?5)").bind(at.now(), market, at.sku, accepted ? "accepted" : `refused_${sent.status}`, typeof sent.body.submissionId === "string" ? sent.body.submissionId : null).run();
    if (accepted) done.markets.push(market); else done.stuck ??= `${keys} ${market} http_${sent.status}`;
  }
  return done;
}
