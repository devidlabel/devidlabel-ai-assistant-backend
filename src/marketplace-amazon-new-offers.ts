import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces.js";
import { isOwnBrand } from "./marketplace-amazon-brands.js";
import { AMAZON_MARKETS, wantedOffers, type AmazonMarket } from "./marketplace-amazon-rules.js";
import { loadOfferSources } from "./marketplace-amazon-shadow.js";
import { decideWrite, type CutoverEnv } from "./marketplace-cutover.js";
import type { D1Like } from "./marketplace-engine-store.js";
import { roomFor, stuckBrands } from "./marketplace-amazon-opened.js";
import { pagesMode } from "./marketplace-amazon-pages-mode.js";

/**
 * Products with stock that have no offer yet in a country. For each one it finds out what is needed: an offer on a page
 * Amazon already has (the same product sold by us in another country, or found by its barcode), an approval for the
 * brand, or a new page. The first kind can be opened without a person: when the registry gives us the "catalog" flow it
 * asks Amazon to check the offer and, only if there is no error, sends it with the right price and quantity.
 */
const HOST = "https://sellingpartnerapi-eu.amazon.com";
const RUN_MS = 70_000, EANS_PER_CALL = 20, CHECK_PER_RUN = 200, SEND_PER_RUN = 20, TOGETHER = 4, DAY = 86_400_000;
/** Davide's choices on where a brand is not opened. */
const NOT_OPENED: Partial<Record<AmazonMarket, RegExp>> = { IT: /^sprayground$/i };

export type NewOfferState = "ready" | "approval" | "not_allowed" | "no_page" | "several_pages" | "other_brand" | "no_barcode" | "not_opened_here" | "sent" | "refused";
type Row = { market: AmazonMarket; sku: string; vendor: string | null; barcode: string | null; sibling: string | null };
type Json = Record<string, unknown>;
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((x): x is Json => x !== null && typeof x === "object") : []);

/** A valid barcode in its 13 digits, or null. American codes have 12: the same with a zero in front. */
export function ean13(value: string | null): string | null {
  const code = /^\d{12}$/.test((value ?? "").trim()) ? `0${value!.trim()}` : (value ?? "").trim();
  if (!/^\d{13}$/.test(code) || code.endsWith("0000")) return null;
  const sum = [...code.slice(0, 12)].reduce((n, d, i) => n + Number(d) * (i % 2 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === Number(code[12]) ? code : null;
}
export const validEan13 = (value: string | null): boolean => ean13(value) !== null;

const words = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
/** A wrong barcode leads to somebody else's product: the brand of the page has to be recognisably the same. */
export function sameBrand(vendor: string, pageBrand: string): boolean {
  const a = words(vendor), b = words(pageBrand), ja = a.join(""), jb = b.join("");
  if (!ja || !jb) return false;
  if (ja === jb) return true;
  const [short, long, parts] = ja.length <= jb.length ? [ja, jb, b] : [jb, ja, a];
  if (short.length >= 5 && long.includes(short)) return true;
  // Short names ("Mou", "K-Way") only as whole words, or "Bob" would match "Bobux".
  for (let i = 0; i < parts.length; i++) for (let n = i + 1, joined = ""; n <= parts.length; n++) { joined += parts[n - 1]; if (joined === short) return true; if (joined.length >= short.length) break; }
  return a.some(w => w.length >= 5 && b.includes(w));
}

type Deps = { token: () => Promise<string>; fetchImpl: typeof fetch; now: () => number; sleep: (ms: number) => Promise<void>; deadline: number };
async function call(fetchImpl: typeof fetch, token: string, url: string, init: RequestInit = {}): Promise<{ status: number; body: Json }> {
  try {
    const response = await fetchImpl(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(25_000), headers: { "x-amz-access-token": token, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}) } });
    let body: Json = {};
    try { body = await response.json() as Json; } catch { /* the status says enough */ }
    return { status: response.status, body };
  } catch { return { status: 0, body: {} }; }
}

/** Pages Amazon has for each barcode in one country, with their brand. */
export async function pagesByEan(fetchImpl: typeof fetch, token: string, market: AmazonMarket, eans: readonly string[]): Promise<Map<string, Array<{ asin: string; brand: string }>> | null> {
  const id = AMAZON_EU_MARKETPLACES[market], found = new Map<string, Array<{ asin: string; brand: string }>>(eans.map(e => [e, []]));
  const url = new URL(`${HOST}/catalog/2022-04-01/items`);
  for (const [k, v] of Object.entries({ marketplaceIds: id, identifiers: eans.join(","), identifiersType: "EAN", includedData: "identifiers,summaries", pageSize: "20" })) url.searchParams.set(k, v);
  for (let page = 0; page < 5; page++) {
    const { status, body } = await call(fetchImpl, token, url.toString());
    if (status !== 200) return null;
    for (const item of list(body.items)) {
      const summary = list(item.summaries).find(s => s.marketplaceId === id), codes = list(list(item.identifiers).find(g => g.marketplaceId === id)?.identifiers);
      if (summary?.itemClassification === "VARIATION_PARENT") continue;
      for (const c of codes) { const at = found.get(ean13(String(c.identifier)) ?? ""); if (at && !at.some(p => p.asin === item.asin)) at.push({ asin: String(item.asin), brand: String(summary?.brand ?? "") }); }
    }
    const next = (body.pagination as Json | undefined)?.nextToken;
    if (typeof next !== "string" || !next) return found;
    url.searchParams.set("pageToken", next);
  }
  return found;
}

/** Which of these pages exist in one country too. A page made in Italy is not in Germany until somebody makes it there: an offer on it is accepted and then dropped. */
async function pagesHere(fetchImpl: typeof fetch, token: string, market: AmazonMarket, asins: readonly string[]): Promise<Set<string> | null> {
  const id = AMAZON_EU_MARKETPLACES[market], url = new URL(`${HOST}/catalog/2022-04-01/items`);
  for (const [k, v] of Object.entries({ marketplaceIds: id, identifiers: asins.join(","), identifiersType: "ASIN", includedData: "summaries", pageSize: "20" })) url.searchParams.set(k, v);
  const { status, body } = await call(fetchImpl, token, url.toString());
  return status === 200 ? new Set(list(body.items).filter(i => list(i.summaries).some(s => s.marketplaceId === id)).map(i => String(i.asin))) : null;
}

export type NewOffersRun = { waiting: number; checked: number; left: number; ready: number; would_open: number; sent: number; refused: number; stopped: string | null };

export async function openNewOffers(db: D1Like, env: CutoverEnv & { AMAZON_SP_API_SELLER_ID?: string; MARKETPLACE_AMAZON_PAGES?: string }, deps: Deps): Promise<NewOffersRun> {
  const run: NewOffersRun = { waiting: 0, checked: 0, left: 0, ready: 0, would_open: 0, sent: 0, refused: 0, stopped: null }, started = deps.now(), until = Math.min(deps.deadline, started + RUN_MS);
  const seller = env.AMAZON_SP_API_SELLER_ID ?? "";
  if (!/^[A-Z0-9]{8,30}$/.test(seller)) throw new Error("amazon_seller_missing");
  const { fetchImpl } = deps;
  const MISSING = "l.problem = 'missing' AND l.want_qty > 0";
  await db.prepare(`DELETE FROM amazon_new_offers WHERE NOT EXISTS (SELECT 1 FROM amazon_listings l WHERE l.market = amazon_new_offers.market AND l.sku = amazon_new_offers.sku AND ${MISSING})`).run();
  run.waiting = (await db.prepare(`SELECT COUNT(*) AS n FROM amazon_listings l WHERE ${MISSING}`).first<{ n: number }>())?.n ?? 0;
  // What is already known is asked again after two weeks; what looked ready, after three days; a product without a barcode,
  // as soon as the shop changes it. Naming the four countries lets
  // the database use its key: without them every product would read the whole table.
  const due = (await db.prepare(
    `SELECT l.market, l.sku, l.vendor, (SELECT v.barcode FROM variants v WHERE v.sku = l.sku ORDER BY v.qty DESC LIMIT 1) AS barcode,
            (SELECT o.asin FROM amazon_listings o WHERE o.market IN ('IT', 'DE', 'FR', 'ES') AND o.sku = l.sku AND o.market <> l.market AND o.asin IS NOT NULL AND LOWER(o.status) = 'active' LIMIT 1) AS sibling
     FROM amazon_listings l LEFT JOIN amazon_new_offers n ON n.market = l.market AND n.sku = l.sku
     WHERE ${MISSING} AND (n.checked_at IS NULL OR n.checked_at < ?1 OR (n.state = 'ready' AND n.checked_at < ?2)
       OR (n.state = 'no_barcode' AND EXISTS (SELECT 1 FROM variants b WHERE b.sku = l.sku AND b.barcode <> '' AND b.changed_at > n.checked_at))) ORDER BY n.checked_at IS NOT NULL, l.want_qty * l.want_price DESC, l.market, l.sku`,
  ).bind(started - 14 * DAY, started - 3 * DAY).all<Row>()).results ?? [];
  run.left = due.length;
  const save = async (row: { market: string; sku: string }, state: NewOfferState, asin: string | null, reason: string | null) => {
    await db.prepare(`INSERT INTO amazon_new_offers (market, sku, asin, state, reason, checked_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
      ON CONFLICT (market, sku) DO UPDATE SET asin = excluded.asin, state = excluded.state, reason = excluded.reason, checked_at = excluded.checked_at`).bind(row.market, row.sku, asin, state, reason, deps.now()).run();
  };
  let token: string | null = null;
  const auth = async () => (token ??= await deps.token());

  for (const market of AMAZON_MARKETS) {
    const mine = due.filter(r => r.market === market).slice(0, CHECK_PER_RUN);
    const pages = new Map<string, { asin: string } | { state: NewOfferState; from?: string; why?: string }>();
    for (const r of mine) if (r.sibling && isOwnBrand(r.vendor)) pages.set(r.sku, { state: "no_page", from: r.sibling, why: "own_page" });
    const known = mine.filter(r => r.sibling && !isOwnBrand(r.vendor) && !NOT_OPENED[market]?.test(r.vendor ?? ""));
    for (let i = 0; i < known.length; i += EANS_PER_CALL) {
      if (deps.now() >= until) break;
      const at = deps.now(), group = known.slice(i, i + EANS_PER_CALL), here = await pagesHere(fetchImpl, await auth(), market, [...new Set(group.map(r => r.sibling as string))]);
      if (!here) { run.stopped = "catalogue_not_readable"; break; }
      for (const r of group) pages.set(r.sku, here.has(r.sibling as string) ? { asin: r.sibling as string } : { state: "no_page", from: r.sibling as string, why: "not_in_this_country" });
      await deps.sleep(Math.max(0, 600 - (deps.now() - at)));
    }
    const byEan = mine.filter(r => !r.sibling && !NOT_OPENED[market]?.test(r.vendor ?? "") && validEan13(r.barcode));
    for (let i = 0; i < byEan.length; i += EANS_PER_CALL) {
      if (deps.now() >= until) break;
      const at = deps.now(), group = byEan.slice(i, i + EANS_PER_CALL), found = await pagesByEan(fetchImpl, await auth(), market, [...new Set(group.map(r => ean13(r.barcode) as string))]);
      if (!found) { run.stopped = "catalogue_not_readable"; break; }
      for (const r of group) {
        const all = found.get(ean13(r.barcode) as string) ?? [], own = all.filter(p => sameBrand(r.vendor ?? "", p.brand));
        pages.set(r.sku, own.length === 1 ? { asin: own[0].asin } : { state: own.length > 1 ? "several_pages" : all.length > 0 ? "other_brand" : "no_page" });
      }
      await deps.sleep(Math.max(0, 600 - (deps.now() - at))); // two searches a second are allowed
    }
    for (let i = 0; i < mine.length; i += TOGETHER) {
      const at = deps.now();
      if (at >= until) { run.stopped ??= "time_over"; break; }
      let asked = 0;
      await Promise.all(mine.slice(i, i + TOGETHER).map(async r => {
        const page = pages.get(r.sku);
        if (NOT_OPENED[market]?.test(r.vendor ?? "")) { await save(r, "not_opened_here", null, null); }
        else if (!page && !r.sibling && !validEan13(r.barcode)) { await save(r, "no_barcode", null, null); }
        else if (!page) return; // its search has not been made in this round
        else if ("state" in page) { await save(r, page.state, page.from ?? null, page.why ?? null); }
        else {
          asked++;
          const { status, body } = await call(fetchImpl, await auth(), `${HOST}/listings/2021-08-01/restrictions?${new URLSearchParams({ asin: page.asin, sellerId: seller, marketplaceIds: AMAZON_EU_MARKETPLACES[market], conditionType: "new_new" })}`);
          if (status !== 200 || !Array.isArray(body.restrictions)) return;
          const codes = [...new Set(list(body.restrictions).flatMap(x => list(x.reasons).map(y => String(y.reasonCode ?? "UNKNOWN"))))];
          await save(r, codes.length === 0 ? "ready" : codes.includes("APPROVAL_REQUIRED") ? "approval" : "not_allowed", page.asin, codes.join(",").slice(0, 80) || null);
        }
        run.checked++; run.left--;
      }));
      if (asked) await deps.sleep(Math.max(0, 1000 - (deps.now() - at)));
    }
  }

  const stuck = await stuckBrands(db, started);
  const ready = ((await db.prepare(`SELECT n.market, n.sku, n.asin, l.vendor FROM amazon_new_offers n JOIN amazon_listings l ON l.market = n.market AND l.sku = n.sku WHERE n.state = 'ready' AND ${MISSING} ORDER BY l.want_qty * l.want_price DESC`).all<{ market: AmazonMarket; sku: string; asin: string; vendor: string | null }>()).results ?? []).filter(r => !stuck.has(`${r.market}|${r.vendor}`));
  run.ready = ready.length;
  // Opening an offer where there is none does not step on the current writer: it takes the new offer over like the others.
  const ours = ready.filter(r => pagesMode(env) === "on" || decideWrite(env, { provider: "amazon", market: r.market, flow: "catalog" }, r.sku).allowed);
  run.would_open = ready.length - ours.length;
  if (ours.length === 0) return run;
  const { offers } = wantedOffers(await loadOfferSources(db));
  const { room } = await roomFor(db, "new_offer", started);
  for (const r of ours.slice(0, Math.min(SEND_PER_RUN, room))) {
    if (deps.now() >= until) { run.stopped ??= "time_over"; break; }
    const want = offers.get(r.sku);
    if (!want?.price || want.qty <= 0) continue; // sold in the meantime
    const id = AMAZON_EU_MARKETPLACES[r.market], amount = (n: number) => [{ schedule: [{ value_with_tax: n }] }];
    const url = `${HOST}/listings/2021-08-01/items/${encodeURIComponent(seller)}/${encodeURIComponent(r.sku)}?marketplaceIds=${id}&issueLocale=it_IT`;
    const body = JSON.stringify({ productType: "PRODUCT", requirements: "LISTING_OFFER_ONLY", attributes: {
      merchant_suggested_asin: [{ value: r.asin, marketplace_id: id }], condition_type: [{ value: "new_new", marketplace_id: id }],
      fulfillment_availability: [{ fulfillment_channel_code: "DEFAULT", quantity: want.qty, marketplace_id: id }],
      purchasable_offer: [{ marketplace_id: id, currency: "EUR", audience: "ALL", our_price: amount(want.price.price), minimum_seller_allowed_price: amount(want.price.min), maximum_seller_allowed_price: amount(want.price.max) }],
    } });
    const preview = await call(fetchImpl, await auth(), `${url}&mode=VALIDATION_PREVIEW`, { method: "PUT", body });
    const errors = [...new Set(list(preview.body.issues).filter(i => i.severity === "ERROR").map(i => String(i.code)))];
    if (preview.status !== 200 || preview.body.status !== "VALID" || errors.length > 0) {
      if (preview.status === 0 || preview.status === 429 || preview.status >= 500) { run.stopped = `amazon_http_${preview.status}`; break; }
      run.refused++; await save(r, "refused", r.asin, (errors.join(",") || `http_${preview.status}`).slice(0, 80)); continue;
    }
    const sent = await call(fetchImpl, await auth(), url, { method: "PUT", body }), accepted = sent.status === 200 && sent.body.status === "ACCEPTED";
    await db.prepare("INSERT INTO amazon_writes (at, market, sku, kind, from_qty, to_qty, from_price, to_price, status, submission_id) VALUES (?1, ?2, ?3, 'new_offer', NULL, ?4, NULL, ?5, ?6, ?7)")
      .bind(deps.now(), r.market, r.sku, want.qty, want.price.price, accepted ? "accepted" : `refused_${sent.status}`, typeof sent.body.submissionId === "string" ? sent.body.submissionId : null).run();
    await save(r, accepted ? "sent" : "refused", r.asin, accepted ? null : `http_${sent.status}`);
    if (accepted) run.sent++; else run.refused++;
    await deps.sleep(250);
  }
  return run;
}
