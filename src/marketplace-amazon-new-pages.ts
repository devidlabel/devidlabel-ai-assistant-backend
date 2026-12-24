import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces.js";
import { brandOf, type AmazonBrand } from "./marketplace-amazon-brands.js";
import { sameBrand } from "./marketplace-amazon-new-offers.js";
import { roomFor, stuckBrands } from "./marketplace-amazon-opened.js";
import { buildPage, type PageItem, type PageVariant } from "./marketplace-amazon-page.js";
import { COLOURS, firstColour, LOCALES, say } from "./marketplace-amazon-page-words.js";
import { amazonSellerSku, wantedOffers, type AmazonMarket, type WantedOffer } from "./marketplace-amazon-rules.js";
import { loadOfferSources } from "./marketplace-amazon-shadow.js";
import { pagesMode, type PagesMode } from "./marketplace-amazon-pages-mode.js";
import type { ShopifyQuery } from "./marketplace-catalog-sync.js";
import type { D1Like } from "./marketplace-engine-store.js";
import { fewAtATime, turnstile } from "./marketplace-parallel.js";

export { pagesMode };

/**
 * Products with stock that Amazon has no page for. Builds the page from the shop's data, asks Amazon to check it and keeps
 * the answer; when switched on, a page Amazon finds correct is created, with the right price and quantity.
 *
 * MARKETPLACE_AMAZON_PAGES: off | plan (Amazon only checks, nothing is created) | on. When on, the first pages go out ten at
 * a time and the others as Amazon puts the first ones on sale (see marketplace-amazon-opened.ts).
 *
 * When Amazon knows the item already and describes it in other words ("White" for "Weiß"), its words are taken over and it
 * is asked again. It stops at whatever a person has to decide: a brand Amazon does not let us open pages for is left alone
 * for two weeks, a product with a trademark complaint anywhere is never opened.
 */
const HOST = "https://sellingpartnerapi-eu.amazon.com", API = `${HOST}/listings/2021-08-01/items`;
/** Amazon takes five calls a second for each of reading and writing pages: four products at a time, one call every quarter of a second. */
const RUN_MS = 110_000, PRODUCTS_PER_RUN = 120, WORKERS = 4, CALL_EVERY_MS = 250, DAY = 86_400_000;
/** Answers that concern the brand in that country, not the product: a person has to ask Amazon. */
const BRAND_CODES = new Set(["5461", "5665", "100550", "18299", "18304", "18570", "18749"]);
const TRADEMARK = "('18516', '18146')";
/** Not opened: Sprayground in Italy (Davide's choice); County Of Milan abroad until the current writer, which sends a brand name Amazon refuses, is gone. */
const NOT_OPENED: Partial<Record<AmazonMarket, RegExp>> = { IT: /^sprayground$/i, DE: /^marcelo burlon/i, FR: /^marcelo burlon/i, ES: /^marcelo burlon/i };

type Json = Record<string, unknown>;
type Work = { market: AmazonMarket; product_id: string; vendor: string; node: string; /** Some of its sizes were found correct already and only wait to be created. */ ready: number };
type VariantRow = { id: string; sku: string | null; title: string; barcode: string | null; price: string | null; compare_at: string | null; asin: string | null; wanted: number };
type Node = { title: string; vendor: string; productType: string; descriptionHtml: string; psc1?: { value?: string } | null; model?: { value?: string } | null; color?: { reference?: { field?: { value?: string } | null } | null } | null; media?: { nodes?: Array<{ image?: { url?: string } | null }> } };
export type PagesRun = { mode: PagesMode; waiting: number; products: number; checked: number; valid: number; created: number; exists: number; refused: number; brand_closed: number; missing_facts: number; stopped: string | null };
export type PageState = "valid" | "sent" | "exists" | "brand_closed" | "missing_fact" | "refused";

const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((x): x is Json => x !== null && typeof x === "object") : []);
type Answer = { status: number; ok: boolean; codes: string[]; detail: string; /** The item Amazon says this is, and what its page says where we say something else. */ page: { asin: string; says: Record<string, string> } | null };
/**
 * What Amazon's page says, out of its message: color (Merchant [it_IT: value "Bianco", de_DE: value "Weiß"] / Amazon
 * [it_IT: value "Grigio Chiaro", en_GB: value "Bright Grey"]). The word for "merchant" and the quotes change with the language.
 */
export function pageSays(message: string, locale: string): Record<string, string> {
  const says: Record<string, string> = {};
  for (const m of message.matchAll(/[„«“"'‘]\s*\{?([a-z_]{3,40})(?:\.[a-z_]+)?[^()[\]]*\([^()[\]]{2,24}\[([^\]]*)\]\s*\/\s*Amazon\s*:?\s*\[([^\]]*)\]/g)) {
    const values = [...m[3].matchAll(/(?:([a-z]{2}_[A-Z]{2})\s*:\s*)?(?:([a-z_]+)\s+)?"([^"]*)"/g)].reduce<Array<{ locale: string; key: string; value: string }>>((all, v) => { all.push({ locale: v[1] ?? all.at(-1)?.locale ?? "", key: v[2] ?? "value", value: v[3] }); return all; }, []).filter(v => v.key === "value" && v.value && v.value !== "undefined");
    const value = (values.find(v => v.locale === locale) ?? values.find(v => v.locale === "en_GB") ?? values[0])?.value;
    if (value) says[m[1]] = value;
  }
  return says;
}
/** What Amazon says about a page: fine, or which codes and attributes are wrong, or that the page exists already. */
export function readAnswer(status: number, body: Json, locale = "it_IT"): Answer {
  const errors = list(body.issues).filter(i => i.severity === "ERROR"), codes = [...new Set(errors.map(i => String(i.code)))];
  const text = errors.filter(i => String(i.code) === "8541").map(i => String(i.message ?? "")).join("\n"), asin = /\b(B0[A-Z0-9]{8})\b/.exec(text)?.[1], says = pageSays(text, locale);
  const attributes = [...new Set(errors.flatMap(i => (Array.isArray(i.attributeNames) ? i.attributeNames.map(String) : [])))];
  const detail = `${codes.join(",") || `http_${status}`}${attributes.length ? `:${attributes.slice(0, 6).join(",")}` : ""}${Object.keys(says).length ? ` ${JSON.stringify(says)}` : errors.length && !asin ? ` | ${String(errors[0].message ?? "").slice(0, 200)}` : ""}`;
  return { status, ok: status === 200 && errors.length === 0 && (body.status === "VALID" || body.status === "ACCEPTED"), codes, detail: detail.slice(0, 400), page: asin ? { asin, says } : null };
}
/**
 * The same item in the words Amazon's page uses. Null when nothing can be taken over: another brand is another product,
 * and when we say the same already, what differs is our own page in another country.
 */
export function inAmazonsWords(item: PageItem, vendor: string, market: AmazonMarket, says: Readonly<Record<string, string>>): PageItem | null {
  const attributes = { ...item.attributes };
  let changed = false;
  for (const [key, value] of Object.entries(says)) {
    const now = attributes[key], one = Array.isArray(now) ? now[0] as Json | undefined : undefined;
    if (!one) continue; // not something we send
    if (typeof one.value !== "string" || (key === "brand" && !sameBrand(vendor, value))) return null;
    const colour = key === "color" ? firstColour(value) : null, next = colour ? { value: say(COLOURS[colour].name, market), standardized_values: [say(COLOURS[colour].group, market)] } : { value };
    if (next.value === one.value) continue;
    attributes[key] = [{ ...one, ...next }];
    changed = true;
  }
  return changed ? { ...item, attributes } : null;
}

export async function createNewPages(
  db: D1Like, env: { AMAZON_SP_API_SELLER_ID?: string; MARKETPLACE_AMAZON_PAGES?: string; MARKETPLACE_KILL_SWITCH?: string },
  deps: { query: ShopifyQuery; token: () => Promise<string>; fetchImpl: typeof fetch; now: () => number; sleep: (ms: number) => Promise<void>; deadline: number; workers?: number },
): Promise<PagesRun> {
  const mode = pagesMode(env), started = deps.now(), { fetchImpl } = deps;
  const run: PagesRun = { mode, waiting: 0, products: 0, checked: 0, valid: 0, created: 0, exists: 0, refused: 0, brand_closed: 0, missing_facts: 0, stopped: null };
  if (mode === "off") return run;
  const disputed = new Set(((await db.prepare(`SELECT DISTINCT v.product_id FROM amazon_diagnosis d JOIN variants v ON v.sku = d.sku WHERE EXISTS (SELECT 1 FROM json_each('["' || REPLACE(d.codes, ',', '","') || '"]') c WHERE c.value IN ${TRADEMARK})`).all<{ product_id: string }>()).results ?? []).map(r => r.product_id));
  await db.prepare("DELETE FROM amazon_pages WHERE NOT EXISTS (SELECT 1 FROM amazon_new_offers n WHERE n.market = amazon_pages.market AND n.sku = amazon_pages.sku)").run();
  // Two products refused because of their brand are enough: the others of the brand are not asked, unless Amazon may know them from another country.
  await db.prepare(
    `INSERT INTO amazon_pages (market, sku, vendor, state, detail, asin, checked_at)
     SELECT n.market, n.sku, p.vendor, 'brand_closed', 'like_the_others', NULL, ?1
     FROM (SELECT a.market, a.vendor FROM amazon_pages a JOIN variants x ON x.sku = a.sku WHERE a.state = 'brand_closed' AND a.detail <> 'like_the_others' AND a.checked_at > ?2 GROUP BY a.market, a.vendor HAVING COUNT(DISTINCT x.product_id) >= 2) closed
       JOIN amazon_new_offers n ON n.market = closed.market JOIN variants v ON v.sku = n.sku JOIN products p ON p.id = v.product_id AND p.vendor = closed.vendor
     WHERE n.asin IS NULL AND n.state = 'no_page' AND NOT EXISTS (SELECT 1 FROM amazon_pages k WHERE k.market = n.market AND k.sku = n.sku AND k.checked_at > ?2)
     GROUP BY n.market, n.sku ON CONFLICT (market, sku) DO UPDATE SET state = excluded.state, detail = excluded.detail, checked_at = excluded.checked_at`,
  ).bind(started, started - 14 * DAY).run();
  // In "on" a page already found correct is due at once; otherwise each answer is good for two weeks. A missing fact is
  // looked for again every day, a refused page as soon as the shop changes the product.
  const due = (await db.prepare(
    `SELECT n.market, v.product_id, p.vendor, p.node, SUM(l.want_qty * l.want_price) AS value, MAX(COALESCE(a.state = 'valid', 0)) AS ready
     FROM amazon_new_offers n JOIN amazon_listings l ON l.market = n.market AND l.sku = n.sku JOIN variants v ON v.sku = n.sku JOIN products p ON p.id = v.product_id
       LEFT JOIN amazon_pages a ON a.market = n.market AND a.sku = n.sku
     WHERE l.problem = 'missing' AND l.want_qty > 0 AND (n.state = 'no_page' OR n.reason = 'ASIN_NOT_FOUND' OR (n.state = 'no_barcode' AND LOWER(p.vendor) = 'devid label'))
       AND (a.checked_at IS NULL OR a.checked_at < ?1 OR (a.state = 'valid' AND ?2 = 'on') OR (a.state = 'missing_fact' AND a.checked_at < ?3)
         OR (a.state = 'refused' AND p.shop_updated_at > strftime('%Y-%m-%dT%H:%M:%SZ', a.checked_at / 1000, 'unixepoch')))
     GROUP BY n.market, v.product_id ORDER BY value DESC`,
  ).bind(started - 14 * DAY, mode, started - DAY).all<Work>()).results ?? [];
  let { room } = mode === "on" ? await roomFor(db, "new_page", started) : { room: 0 };
  const stuck = await stuckBrands(db, started);
  const open = due.filter(w => !disputed.has(w.product_id) && !NOT_OPENED[w.market]?.test(w.vendor) && !stuck.has(`${w.market}|${w.vendor}`) && brandOf(w.vendor) && (!w.ready || room > 0));
  run.waiting = open.length;
  if (open.length === 0) return run;
  const seller = env.AMAZON_SP_API_SELLER_ID ?? "";
  if (!/^[A-Z0-9]{8,30}$/.test(seller)) throw new Error("amazon_seller_missing");
  const token = await deps.token(), until = Math.min(deps.deadline, started + RUN_MS), { offers } = wantedOffers(await loadOfferSources(db));

  const turn = turnstile(CALL_EVERY_MS, deps.now, deps.sleep), catalogTurn = turnstile(600, deps.now, deps.sleep);
  const call = async (market: AmazonMarket, sku: string, extra: string, body?: unknown): Promise<{ status: number; body: Json }> => {
    await turn();
    const url = `${API}/${encodeURIComponent(seller)}/${encodeURIComponent(sku)}?marketplaceIds=${AMAZON_EU_MARKETPLACES[market]}${extra}`;
    try {
      const response = await fetchImpl(url, { method: body ? "PUT" : "GET", redirect: "manual", signal: AbortSignal.timeout(28_000), headers: { "x-amz-access-token": token, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      let json: Json = {};
      try { json = await response.json() as Json; } catch { /* the status says enough */ }
      return { status: response.status, body: json };
    } catch { return { status: 0, body: {} }; }
  };
  /** The size Amazon shows on a page, when it is a number ("50", "44 ES"). */
  const shownSize = async (market: AmazonMarket, asin: string): Promise<number | null> => {
    await catalogTurn();
    try {
      const response = await fetchImpl(`${HOST}/catalog/2022-04-01/items/${encodeURIComponent(asin)}?marketplaceIds=${AMAZON_EU_MARKETPLACES[market]}&includedData=summaries`, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(20_000), headers: { "x-amz-access-token": token, Accept: "application/json" } });
      const size = list((await response.json() as Json).summaries).map(x => x.size).find(x => typeof x === "string");
      return Number(/\b(\d{2})\b/.exec(String(size ?? ""))?.[1]) || null;
    } catch { return null; }
  };
  const save = async (w: Work, sku: string, state: PageState, detail: string | null, asin: string | null = null) => {
    await db.prepare(`INSERT INTO amazon_pages (market, sku, vendor, state, detail, asin, checked_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
      ON CONFLICT (market, sku) DO UPDATE SET vendor = excluded.vendor, state = excluded.state, detail = excluded.detail, asin = excluded.asin, checked_at = excluded.checked_at`).bind(w.market, sku, w.vendor, state, detail, asin, deps.now()).run();
  };
  const send = (market: AmazonMarket, item: PageItem, live: boolean) => call(market, item.sku, `&issueLocale=en_GB${live ? "" : "&mode=VALIDATION_PREVIEW"}`, { productType: item.productType, requirements: "LISTING", attributes: item.attributes });

  let lost = 0;
  await fewAtATime(open.slice(0, PRODUCTS_PER_RUN), deps.workers ?? WORKERS, async w => {
    if (deps.now() >= until) { run.stopped ??= "time_over"; return false; }
    if (w.ready && room <= 0) return; // correct already, and its turn has not come
    const node = JSON.parse(w.node) as Node, brand = brandOf(w.vendor) as AmazonBrand;
    const rows = (await db.prepare(
      `SELECT v.id, v.sku, v.title, v.barcode, v.price, v.compare_at, n.asin, CASE WHEN l.problem = 'missing' AND l.want_qty > 0 AND n.sku IS NOT NULL THEN 1 ELSE 0 END AS wanted
       FROM variants v LEFT JOIN amazon_listings l ON l.market = ?2 AND l.sku = v.sku LEFT JOIN amazon_new_offers n ON n.market = ?2 AND n.sku = v.sku WHERE v.product_id = ?1 ORDER BY v.position`,
    ).bind(w.product_id, w.market).all<VariantRow>()).results ?? [];
    const wanted = rows.filter(r => r.wanted === 1 && r.sku);
    if (wanted.length === 0) return;
    run.products++;
    const known = await deps.query<{ nodes: Array<{ id: string; inventoryItem?: { countryCodeOfOrigin: string | null } } | null> }>("query PageOrigins($ids: [ID!]!) { nodes(ids: $ids) { ... on ProductVariant { id inventoryItem { countryCodeOfOrigin } } } }", { ids: wanted.map(r => r.id) });
    const origins = new Map((known.nodes ?? []).filter(n => n !== null).map(n => [n.id, n.inventoryItem?.countryCodeOfOrigin ?? null]));
    const facts = new Map(((await db.prepare("SELECT f.sku, f.origin, f.composition FROM product_facts f JOIN variants v ON v.sku = f.sku WHERE v.product_id = ?1").bind(w.product_id).all<{ sku: string; origin: string | null; composition: string | null }>()).results ?? []).map(f => [f.sku, f]));
    const variants = wanted.flatMap((r): PageVariant[] => {
      const sku = amazonSellerSku(r.sku, r.barcode), offer: WantedOffer | undefined = sku ? offers.get(sku) : undefined;
      return sku && offer?.price && offer.qty > 0 ? [{ sku, size: r.title, barcode: r.barcode, qty: offer.qty, price: offer.price, list: Number(r.compare_at) || Number(r.price) || offer.price.price, origin: origins.get(r.id) ?? facts.get(r.sku as string)?.origin ?? null, asin: r.asin }] : [];
    });
    if (variants.length === 0) return; // sold in the meantime
    // New sizes join the family of the sizes already on sale, when there is one, and number themselves the way it does.
    const sibling = await db.prepare("SELECT l.sku, l.asin, v.title AS size FROM variants v JOIN amazon_listings l ON l.market = ?2 AND l.sku = v.sku WHERE v.product_id = ?1 AND l.status IS NOT NULL AND l.problem IS NOT 'missing' ORDER BY l.asin IS NULL LIMIT 1").bind(w.product_id, w.market).first<{ sku: string; asin: string | null; size: string }>();
    let parentSku: string | null = null, sizeShift: number | null = null;
    if (sibling) {
      const family = list((await call(w.market, sibling.sku, "&includedData=relationships")).body.relationships).flatMap(r => list(r.relationships)).find(r => Array.isArray(r.parentSkus) && r.parentSkus.length > 0 && /^SIZE$/i.test(String((r.variationTheme as Json | undefined)?.theme ?? "")));
      parentSku = family ? String((family.parentSkus as unknown[])[0]) : null;
      const label = /^\d{2}$/.exec(sibling.size.trim())?.[0];
      if (w.market !== "IT" && label && sibling.asin) {
        const shown = await shownSize(w.market, sibling.asin);
        if (shown !== null) sizeShift = shown - Number(label);
      }
    }
    // The shop's text comes first: the supplier's composition only counts where the text gives none.
    const made = [...facts.values()].find(f => f.composition)?.composition, descriptionHtml = `${node.descriptionHtml ?? ""}${made ? `<p>Composizione: ${made}.</p>` : ""}`;
    const page = buildPage({ id: w.product_id, title: node.title, vendor: node.vendor, productType: node.productType, descriptionHtml, gender: node.psc1?.value ?? null, model: node.model?.value ?? null, colour: node.color?.reference?.field?.value ?? null, images: (node.media?.nodes ?? []).map(n => n.image?.url ?? "").filter(Boolean) },
      variants, brand, w.market, { parentSku, sizeShift });
    if ("refused" in page && !("items" in page)) { for (const x of variants) await save(w, x.sku, "missing_fact", String(page.refused)); run.missing_facts += variants.length; return; }
    const built = page as Exclude<typeof page, { refused: string }>;
    for (const r of built.refused) { await save(w, r.sku, "missing_fact", r.reason); run.missing_facts++; }

    const answers = new Map<string, Answer>(), items = new Map(built.items.map(i => [i.sku, i]));
    const ask = (skus: string[]) => fewAtATime(skus, 3, async sku => { const { status, body } = await send(w.market, items.get(sku) as PageItem, false); answers.set(sku, readAnswer(status, body, LOCALES[w.market])); });
    await ask([...items.keys()]);
    const inTheirWords = [...answers].flatMap(([sku, answer]) => { const other = answer.page ? inAmazonsWords(items.get(sku) as PageItem, w.vendor, w.market, answer.page.says) : null; return other ? [other] : []; });
    for (const item of inTheirWords) items.set(item.sku, item);
    await ask(inTheirWords.map(i => i.sku));
    const busy = [...answers.values()].find(a => a.status === 0 || a.status === 429 || a.status >= 500);
    // One lost answer is chance: the product is taken up again next time. Three, or Amazon asking to slow down, stop the round.
    if (busy) { if (busy.status !== 429 && ++lost < 3) return; run.stopped = `amazon_http_${busy.status}`; return false; }
    const sizes = [...items.values()].filter(i => variants.some(x => x.sku === i.sku)), parent = [...items.values()].find(i => !variants.some(x => x.sku === i.sku));
    run.checked += sizes.length;
    const parentAnswer = parent ? answers.get(parent.sku) : undefined, good: PageItem[] = [];
    for (const item of sizes) {
      const answer = answers.get(item.sku) as Answer, brandCode = answer.codes.find(c => BRAND_CODES.has(c));
      if (answer.ok && (!parentAnswer || parentAnswer.ok)) { good.push(item); continue; }
      if (answer.page && !variants.some(x => x.sku === item.sku && x.asin) && (!answer.page.says.brand || sameBrand(w.vendor, answer.page.says.brand))) {
        // Found by its barcode, but not on our terms: an offer on that page needs none of this.
        await save(w, item.sku, "exists", answer.detail, answer.page.asin); run.exists++;
        await db.prepare("UPDATE amazon_new_offers SET state = 'ready', asin = ?3, reason = 'found_by_barcode', checked_at = ?4 WHERE market = ?1 AND sku = ?2").bind(w.market, item.sku, answer.page.asin, deps.now()).run();
      } else if (brandCode) { await save(w, item.sku, "brand_closed", answer.detail); run.brand_closed++; }
      else { await save(w, item.sku, "refused", answer.ok ? `parent ${parentAnswer?.detail}` : answer.detail, answer.page?.asin ?? null); run.refused++; }
    }
    const go = mode === "on" && good.length > 0 && room > 0;
    if (go) room -= good.length; // taken before anything is sent: the others at work must not count on it
    if (!go) { for (const item of good) await save(w, item.sku, "valid", null); run.valid += good.length; return; }
    // The parent first: without it Amazon would leave each size on its own.
    if (parent) {
      const { status, body } = await send(w.market, parent, true), sent = readAnswer(status, body);
      if (!sent.ok) { for (const item of good) await save(w, item.sku, "refused", `parent ${sent.detail}`); run.refused += good.length; return; }
    }
    for (const item of good) {
      const x = variants.find(y => y.sku === item.sku) as PageVariant, { status, body } = await send(w.market, item, true), answer = readAnswer(status, body);
      await db.prepare("INSERT INTO amazon_writes (at, market, sku, kind, to_qty, to_price, status, submission_id) VALUES (?1, ?2, ?3, 'new_page', ?4, ?5, ?6, ?7)").bind(deps.now(), w.market, item.sku, x.qty, x.price.price, answer.ok ? "accepted" : `refused_${status}`, typeof body.submissionId === "string" ? body.submissionId : null).run();
      await save(w, item.sku, answer.ok ? "sent" : "refused", answer.ok ? null : answer.detail);
      if (answer.ok) run.created++; else run.refused++;
    }
  });
  return run;
}
