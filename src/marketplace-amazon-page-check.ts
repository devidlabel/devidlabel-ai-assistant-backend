import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces.js";
import { colourOf } from "./marketplace-amazon-page.js";
import type { ColourName } from "./marketplace-amazon-page-words.js";
import type { AmazonMarket } from "./marketplace-amazon-rules.js";
import { syncAlerts, type D1Like } from "./marketplace-engine-store.js";
import { coloursIn, near, sameBrand } from "./marketplace-amazon-words.js";

/**
 * Whether each offer stands on the page of the article we would send. A barcode mistyped years ago, by us or by whoever
 * made the page, sells another size or another product under our name: the buyer sends it back and the account pays for
 * it. Amazon is only read, twenty pages at a time; what looks wrong is written down for a person, never touched here.
 */
const API = "https://sellingpartnerapi-eu.amazon.com/catalog/2022-04-01/items";
const PER_CALL = 20, CALLS_PER_RUN = 12, CALL_EVERY_MS = 1000, TOO_FAST_MS = 3000, RUN_MS = 45_000, DAY = 86_400_000;
/** A page may be rewritten by others at any time. What looked wrong is looked at again sooner: it may have been put right. */
const AGAIN_AFTER = 30 * DAY, WRONG_AGAIN_AFTER = 2 * DAY;

type Json = Record<string, unknown>;
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((x): x is Json => x !== null && typeof x === "object") : []);
const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

// ---- sizes ----------------------------------------------------------------------------------------------------------
export type PageSize = { one: true } | { letters: string } | { number: number; to?: number };
const LETTERS = /^(?:(\d)?(X{0,4})(S|L)|M)$/;
const letters = (word: string): string | null => {
  const m = LETTERS.exec(word);
  if (!m) return null;
  if (!m[3]) return m[0] === "M" ? "M" : null;
  const xs = m[1] ? (m[2].length === 1 ? Number(m[1]) : -1) : m[2].length;
  return xs < 0 ? null : `${xs > 1 ? xs : ""}${xs ? "X" : ""}${m[3]}`;
};
/** The size as the shop or a page writes it: "38 EU", "EU 38", "2XL", "XXL", "S/M", "29W / 32L", "46", "Taglia unica". Null when it says something else (measures, a colour). */
export function readSize(value: string | null | undefined): PageSize | null {
  const s = (value ?? "").toUpperCase().replace(/\(.*?\)/g, " ").replace(/\b(?:TAGLIA|SIZE|TAILLE|TALLA|GRÖSSE|GRÖßE)\b/g, " ").replace(/\s+/g, " ").trim();
  if (/^(?:TAGLIA )?(?:UNICA|UNIQUE|ÚNICA|ONE|OS|TU|U|UNI|DEFAULT TITLE|EINHEITSGRÖSSE|EINHEITSGRÖßE)$/.test(s)) return { one: true };
  const bare = s.replace(/^(?:EU|IT|FR|DE|ES)\s+/, "").replace(/\s*(?:EU|IT|FR|DE|ES)$/, "");
  const range = /^([0-9]?X*[SML])\s*[/-]\s*([0-9]?X*[SML])$/.exec(bare);
  if (range) { const a = letters(range[1]), b = letters(range[2]); return a && b ? { letters: `${a}/${b}` } : null; }
  const word = letters(bare);
  if (word) return { letters: word };
  const waist = /^W?\s?(\d{2})\s*W?\s*(?:[/X×-]\s*)?L?\s?(\d{2})\s*L?$/.exec(bare) ?? /^W\s?(\d{2})$/.exec(bare) ?? /^(\d{2})\s?W$/.exec(bare);
  if (waist) { const from = Number(waist[1]), to = Number(waist[2]); return to > from && to - from <= 2 ? { number: from, to } : { number: from }; } // "43/44" on shoes, "29/30" on jeans: the caller knows which
  const number = /^(\d{1,2})(?:[.,](5))?$/.exec(bare);
  return number ? { number: Number(number[1]) + (number[2] ? 0.5 : 0) } : null;
}
/**
 * False when nothing can be said against it. What we sell in one size cannot arrive in another, whatever the page calls it
 * ("M" on a bag, "54" on a cap). Clothes carry another number abroad: four or six away is the same size.
 */
export function sizesApart(ours: PageSize | null, theirs: PageSize | null, shoes: boolean): boolean {
  if (!ours || !theirs || "one" in ours) return false;
  if ("one" in theirs) return true;
  if ("letters" in ours && "letters" in theirs) return ours.letters !== theirs.letters && !ours.letters.split("/").includes(theirs.letters) && !theirs.letters.split("/").includes(ours.letters);
  if ("number" in ours && "number" in theirs && shoes && (ours.to || theirs.to)) return ours.number > (theirs.to ?? theirs.number) || theirs.number > (ours.to ?? ours.number);
  if ("number" in ours && "number" in theirs) { const apart = Math.abs(ours.number - theirs.number); return apart !== 0 && (shoes || (apart !== 4 && apart !== 6)); }
  // 46 against S, or 0 against 3XS: two scales. Only the usual pairs are the same, a man's or a woman's, and the 0-3 of the French makers.
  const [n, l] = "number" in ours ? [ours.number, (theirs as { letters: string }).letters] : [(theirs as { number: number }).number, (ours as { letters: string }).letters];
  return !l.split("/").some(x => (SAME_SIZE[n] ?? []).includes(x));
}
const SAME_SIZE: Readonly<Record<number, readonly string[]>> = {
  0: ["S"], 1: ["M"], 2: ["L"], 3: ["XL"], 38: ["2XS", "XS"], 40: ["XS", "S"], 42: ["S", "M", "2XS"], 44: ["M", "L", "XS"], 46: ["L", "XL", "S"], 48: ["2XL", "M"], 50: ["3XL", "L"], 52: ["XL"], 54: ["2XL"], 56: ["3XL"], 58: ["4XL"],
};

// ---- the page against the article -----------------------------------------------------------------------------------
export type Article = { vendor: string; title: string; size: string | null; category: string | null; colour: string | null; text?: string | null };
export type PageSeen = { brand: string | null; title: string | null; size: string | null; colour: string | null };
export type PageVerdict = "ok" | "no_page" | "other_brand" | "other_size" | "other_title" | "other_colour" | "shared";
/** What a person has to look at first: each of these can send the wrong goods to a buyer. */
export const WRONG: readonly PageVerdict[] = ["other_brand", "other_size", "other_title", "shared"];
/** Pages with a name of their own that a person has compared: same barcode, same measures, the maker calls the article differently abroad. */
const LOOKED_AT: ReadonlySet<string> = new Set(["B0F228J5XF", "B0BGXRBRZR"]);
const words = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 3);

export function judge(ours: Article & { asin?: string }, page: PageSeen | null): { verdict: PageVerdict; detail: string | null } {
  if (!page) return { verdict: "no_page", detail: null };
  if (page.brand && !sameBrand(ours.vendor, page.brand)) return { verdict: "other_brand", detail: `${ours.vendor} | ${page.brand}` };
  if (sizesApart(readSize(ours.size), readSize(page.size), /sneaker|scarp|stival|sandal|pantofol/i.test(ours.category ?? ""))) return { verdict: "other_size", detail: `${ours.size} | ${page.size}` };
  // A page that names neither the brand nor anything we call the article by.
  const known = new Set(words(`${ours.vendor} ${ours.title} ${ours.category ?? ""}`));
  if (page.title && !LOOKED_AT.has(ours.asin ?? "") && !words(page.title).some(w => known.has(w)) && !words(page.title).some(w => w.length >= 5 && [...known].some(k => k.length >= 5 && (k.startsWith(w.slice(0, 5)) || w.startsWith(k.slice(0, 5)))))) return { verdict: "other_title", detail: page.title };
  const named = coloursIn(ours.title), one = named.length ? null : colourOf({ title: ours.title, descriptionHtml: ours.text ?? "", colour: ours.colour }), mine: ColourName[] = named.length ? named : one ? [one] : [], theirs = coloursIn(page.colour ?? "");
  if (mine.length && theirs.length && !mine.some(a => theirs.some(b => near(a, b)))) return { verdict: "other_colour", detail: `${mine.join("+")} | ${page.colour}` };
  return { verdict: "ok", detail: null };
}

export type PageDeps = { token: () => Promise<string>; fetchImpl: typeof fetch; now: () => number; sleep: (ms: number) => Promise<void>; deadline: number };
/** Twenty pages of one country, as its buyers see them. Other searches of ours share the same allowance: told to slow down, it waits and asks again. */
export async function askPages(deps: PageDeps, token: string, market: AmazonMarket, asins: readonly string[], until: number): Promise<{ status: number; items: Json[] | null }> {
  const url = new URL(API);
  for (const [k, v] of Object.entries({ marketplaceIds: AMAZON_EU_MARKETPLACES[market], identifiers: [...new Set(asins)].join(","), identifiersType: "ASIN", includedData: "summaries,productTypes,images", pageSize: "20" })) url.searchParams.set(k, v);
  let status = 0, body: Json = {};
  for (let turn = 0; turn < 3; turn++) {
    if (turn) await deps.sleep(TOO_FAST_MS * turn);
    status = 0; body = {};
    try {
      const response = await deps.fetchImpl(url.toString(), { headers: { "x-amz-access-token": token, Accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(20_000) });
      status = response.status;
      body = await response.json() as Json;
    } catch { /* the status says enough */ }
    if (status !== 429 || deps.now() >= until) break;
  }
  return { status, items: status === 200 && Array.isArray(body.items) ? list(body.items) : null };
}

type Due = Article & { sku: string; asin: string; market: AmazonMarket };
export type PageCheckRun = { waiting: number; read: number; wrong: number; colours: number; without_page: number; stopped: string | null };

export async function checkPages(db: D1Like, deps: PageDeps): Promise<PageCheckRun> {
  const run: PageCheckRun = { waiting: 0, read: 0, wrong: 0, colours: 0, without_page: 0, stopped: null }, started = deps.now(), until = Math.min(deps.deadline, started + RUN_MS);
  // One page is the same in every country: it is read once, in Italian where the offer is there. Naming the countries lets the database use its key.
  const WAITING = `FROM variants v JOIN products p ON p.id = v.product_id JOIN amazon_listings l ON l.market IN ('IT', 'DE', 'FR', 'ES') AND l.sku = v.sku
     LEFT JOIN amazon_page_check c ON c.asin = l.asin AND c.sku = v.sku
     WHERE v.qty > 0 AND l.asin IS NOT NULL AND l.want_qty > 0 AND (c.checked_at IS NULL OR c.checked_at < CASE WHEN c.verdict IN (SELECT value FROM json_each(?3)) THEN ?2 ELSE ?1 END)`, since = [started - AGAIN_AFTER, started - WRONG_AGAIN_AFTER, JSON.stringify([...WRONG, "no_page"])] as const;
  run.waiting = (await db.prepare(`SELECT COUNT(DISTINCT v.sku || ' ' || l.asin) AS n ${WAITING}`).bind(...since).first<{ n: number }>())?.n ?? 0;
  const due = run.waiting === 0 ? [] : (await db.prepare(
    `SELECT v.sku, l.asin, SUBSTR(MIN(CASE l.market WHEN 'IT' THEN '1IT' WHEN 'ES' THEN '2ES' WHEN 'DE' THEN '3DE' ELSE '4FR' END), 2) AS market, v.title AS size, p.title, p.vendor, p.product_type AS category, json_extract(p.node, '$.color.reference.field.value') AS colour, json_extract(p.node, '$.descriptionHtml') AS text
     ${WAITING} GROUP BY v.sku, l.asin ORDER BY MAX(c.checked_at IS NOT NULL), market, v.sku LIMIT ${CALLS_PER_RUN * PER_CALL}`,
  ).bind(...since).all<Due>()).results ?? [];
  if (due.length > 0) {
    const token = await deps.token();
    let calls = 0;
    for (const market of ["IT", "ES", "DE", "FR"] as const) {
      const mine = due.filter(r => r.market === market), id = AMAZON_EU_MARKETPLACES[market];
      for (let i = 0; i < mine.length && !run.stopped; i += PER_CALL) {
        if (calls >= CALLS_PER_RUN || deps.now() >= until) { run.stopped = "time_over"; break; }
        const at = deps.now(), group = mine.slice(i, i + PER_CALL), { status, items } = await askPages(deps, token, market, group.map(r => r.asin), until);
        calls++;
        if (!items) { run.stopped = `amazon_http_${status}`; break; }
        const pages = new Map(items.map(item => {
          const s = list(item.summaries).find(x => x.marketplaceId === id), pictures = list(list(item.images).find(x => x.marketplaceId === id)?.images);
          return [String(item.asin), s ? { brand: text(s.brand, 80), title: text(s.itemName, 300), size: text(s.size, 60), colour: text(s.color, 80), shelf: text(s.websiteDisplayGroupName, 60) ?? text(s.websiteDisplayGroup, 60),
            kind: text(list(item.productTypes).find(x => x.marketplaceId === id)?.productType, 60), picture: text(pictures.filter(x => x.variant === "MAIN").sort((a, b) => Number(b.width) - Number(a.width))[0]?.link, 200) } : null] as const;
        }));
        const rows = group.map(r => { const page = pages.get(r.asin) ?? null; return { asin: r.asin, sku: r.sku, market, vendor: r.vendor, ...page, ...judge(r, page) }; });
        await db.prepare(
          `INSERT INTO amazon_page_check (asin, sku, market, vendor, brand, title, size, colour, shelf, kind, picture, verdict, detail, checked_at)
           SELECT json_extract(value, '$.asin'), json_extract(value, '$.sku'), json_extract(value, '$.market'), json_extract(value, '$.vendor'), json_extract(value, '$.brand'), json_extract(value, '$.title'), json_extract(value, '$.size'),
                  json_extract(value, '$.colour'), json_extract(value, '$.shelf'), json_extract(value, '$.kind'), json_extract(value, '$.picture'), json_extract(value, '$.verdict'), json_extract(value, '$.detail'), ?2 FROM json_each(?1) WHERE true
           ON CONFLICT (asin, sku) DO UPDATE SET market = excluded.market, vendor = excluded.vendor, brand = excluded.brand, title = excluded.title, size = excluded.size, colour = excluded.colour, shelf = excluded.shelf, kind = excluded.kind,
             picture = excluded.picture, verdict = excluded.verdict, detail = excluded.detail, checked_at = excluded.checked_at`,
        ).bind(JSON.stringify(rows), deps.now()).run();
        run.read += rows.length; run.waiting -= rows.length;
        await deps.sleep(Math.max(0, CALL_EVERY_MS - (deps.now() - at))); // a steady pace, well under what Amazon allows
      }
      if (run.stopped) break;
    }
    if (!run.stopped && run.waiting > 0) run.stopped = "next_round";
  }
  // What is no longer offered there is forgotten; two of our articles on one page cannot both be right.
  const STILL = "EXISTS (SELECT 1 FROM amazon_listings l JOIN variants v ON v.sku = l.sku WHERE l.market IN ('IT', 'DE', 'FR', 'ES') AND l.sku = amazon_page_check.sku AND l.asin = amazon_page_check.asin AND l.want_qty > 0 AND v.qty > 0)";
  await db.batch([
    db.prepare(`DELETE FROM amazon_page_check WHERE checked_at < ?1 AND NOT ${STILL}`).bind(started - DAY),
    db.prepare(`UPDATE amazon_page_check SET verdict = 'shared', detail = (SELECT GROUP_CONCAT(o.sku, ' | ') FROM amazon_page_check o WHERE o.asin = amazon_page_check.asin)
      WHERE verdict IN ('ok', 'other_colour') AND ${STILL} AND asin IN (SELECT asin FROM amazon_page_check WHERE ${STILL} GROUP BY asin HAVING COUNT(DISTINCT sku) > 1)`),
  ]);
  const counts = (await db.prepare("SELECT verdict, COUNT(*) AS n FROM amazon_page_check GROUP BY verdict").all<{ verdict: PageVerdict; n: number }>()).results ?? [], of = (v: PageVerdict) => counts.find(c => c.verdict === v)?.n ?? 0;
  Object.assign(run, { wrong: WRONG.reduce((n, v) => n + of(v), 0), colours: of("other_colour"), without_page: of("no_page") });
  const wrong = run.wrong ? (await db.prepare(`SELECT sku, asin, verdict, detail, title FROM amazon_page_check WHERE verdict IN (SELECT value FROM json_each(?1)) ORDER BY verdict, sku LIMIT 200`).bind(JSON.stringify(WRONG)).all()).results ?? [] : [];
  await syncAlerts(db, ["amazon_wrong_page"], wrong.length ? [{ key: "amazon_wrong_page", kind: "amazon_wrong_page", severity: "medium", title: `Amazon: ${run.wrong} articoli forse su una pagina sbagliata (marca, taglia o nome)`, detail: wrong }] : [], started);
  return run;
}
