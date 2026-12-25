import { getAmazonAccessToken, type AmazonCredentials } from "./amazon-auth.js";
import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces.js";
import { brandOf, type AmazonBrand } from "./marketplace-amazon-brands.js";
import { readAnswer } from "./marketplace-amazon-new-pages.js";
import { buildPage, type PageItem, type PageVariant } from "./marketplace-amazon-page.js";
import type { AmazonMarket } from "./marketplace-amazon-rules.js";
import { engineDb, type D1Like, type EngineStoreEnv } from "./marketplace-engine-store.js";

/**
 * The words on the pages of our own brand, put right in the country's own language and sizes. Most of these pages were
 * made in Italy only: abroad Amazon translated them by itself and turned men's trousers into women's sizes (an Italian 48
 * was sold as 42 in Germany, where it is 48), and plain garments were called "multicolour".
 *
 * Only what describes the article is sent: price, quantity, codes, family, pictures and safety contacts stay as they are.
 * It runs when a person asks for given articles; Amazon checks every page first, and only what it finds valid is written.
 */
const API = "https://sellingpartnerapi-eu.amazon.com/listings/2021-08-01/items", CALL_EVERY_MS = 260, TOO_FAST_MS = 1500;
export const OWN = "Devid Label";
const MAX_SKUS = 10;
const LEAVE = /image|purchasable_offer|fulfillment|list_price|gpsr|dsa_|condition_type|merchant_suggested|externally_assigned|exemption|parent|variation_theme|country_of_origin|supplier_declared|batteries|^brand$|^manufacturer$|item_package_quantity|number_of_items/;

type Row = { sku: string; size: string; product_id: string; node: string; kind: string | null; composition: string | null };
type Node = { title: string; vendor: string; productType: string; descriptionHtml: string | null; psc1?: { value?: string } | null; model?: { value?: string } | null; color?: { reference?: { field?: { value?: string } | null } | null } | null };
export type OwnWords = { items: PageItem[]; refused: Record<string, string> };

export async function ownPageWords(db: D1Like, market: AmazonMarket, skus: readonly string[]): Promise<OwnWords> {
  const rows = (await db.prepare(
    `SELECT v.sku, v.title AS size, v.product_id, p.node, (SELECT c.kind FROM amazon_page_check c WHERE c.sku = v.sku AND c.kind IS NOT NULL LIMIT 1) AS kind, (SELECT f.composition FROM product_facts f WHERE f.sku = v.sku) AS composition
     FROM variants v JOIN products p ON p.id = v.product_id WHERE p.vendor = ?2 AND v.sku IN (SELECT value FROM json_each(?1)) ORDER BY v.product_id, v.position`,
  ).bind(JSON.stringify(skus), OWN).all<Row>()).results ?? [];
  const refused: Record<string, string> = Object.fromEntries(skus.filter(s => !rows.some(r => r.sku === s)).map(s => [s, "not_ours_or_sold_out"])), items: PageItem[] = [];
  for (const id of new Set(rows.map(r => r.product_id))) {
    const mine = rows.filter(r => r.product_id === id), node = JSON.parse(mine[0].node) as Node, made = mine.find(r => r.composition)?.composition;
    const variants = mine.map((r): PageVariant => ({ sku: r.sku, size: r.size, barcode: null, qty: 1, price: { price: 1, min: 1, max: 1 }, list: 1, origin: "IT" })); // offer and origin are not sent
    const page = buildPage({ id, title: node.title, vendor: node.vendor, productType: node.productType, descriptionHtml: `${node.descriptionHtml ?? ""}${made ? `<p>Composizione: ${made}.</p>` : ""}`, gender: node.psc1?.value ?? null, model: node.model?.value ?? null, colour: node.color?.reference?.field?.value ?? null, images: ["https://devidlabel.com/"] },
      variants, brandOf(OWN) as AmazonBrand, market, { parentSku: "-" });
    if (!("items" in page)) { for (const r of mine) refused[r.sku] = String(page.refused); continue; }
    for (const r of page.refused) refused[r.sku] = r.reason;
    for (const item of page.items) {
      const kind = mine.find(r => r.sku === item.sku)?.kind, blazer = kind === "BLAZER" && item.productType === "COAT"; // the same facts, on a shelf of their own
      if (kind && kind !== item.productType && !blazer) { refused[item.sku] = `page_is_${kind}`; continue; }
      const attributes = Object.fromEntries(Object.entries(item.attributes).filter(([key]) => !LEAVE.test(key)));
      // Spain only takes a fabric with its percentages (90004200): when our text does not give them, what is there stays.
      if (market === "ES" && !/\d ?%/.test(JSON.stringify(attributes.fabric_type ?? ""))) delete attributes.fabric_type;
      items.push({ sku: item.sku, productType: blazer ? "BLAZER" : item.productType, attributes });
    }
  }
  return { items, refused };
}

/** One page, checked by Amazon or written. `wait` comes before every call; `turn` counts how often Amazon said it was too fast. */
export type PageCall = { seller: string; token: string; fetchImpl: typeof fetch; wait: (turn: number) => Promise<void> };
export async function sendPage(call: PageCall, market: AmazonMarket, item: PageItem, live: boolean): Promise<ReturnType<typeof readAnswer> & { submission: string | null }> {
  const url = `${API}/${encodeURIComponent(call.seller)}/${encodeURIComponent(item.sku)}?marketplaceIds=${AMAZON_EU_MARKETPLACES[market]}&issueLocale=en_GB${live ? "" : "&mode=VALIDATION_PREVIEW"}`;
  const body = JSON.stringify({ productType: item.productType, patches: Object.entries(item.attributes).map(([key, value]) => ({ op: "replace", path: `/attributes/${key}`, value })) });
  for (let turn = 0; ; turn++) {
    await call.wait(turn);
    let status = 0, json: Record<string, unknown> = {};
    try {
      const response = await call.fetchImpl(url, { method: "PATCH", redirect: "manual", signal: AbortSignal.timeout(28_000), headers: { "x-amz-access-token": call.token, Accept: "application/json", "Content-Type": "application/json" }, body });
      status = response.status;
      json = await response.json() as Record<string, unknown>;
    } catch { /* the status says enough */ }
    if (status !== 429 || turn === 3) return { ...readAnswer(status, json, market), submission: typeof json.submissionId === "string" ? json.submissionId : null }; // 429: nothing was taken in
  }
}
export const recordPageWrite = (db: D1Like, at: number, market: AmazonMarket, sku: string, sent: { ok: boolean; status: number; submission: string | null }) =>
  db.prepare("INSERT INTO amazon_writes (at, market, sku, kind, status, submission_id) VALUES (?1, ?2, ?3, 'own_page', ?4, ?5)").bind(at, market, sku, sent.ok ? "accepted" : `refused_${sent.status}`, sent.submission).run();

export type OwnPagesRun = { sum: Record<string, number>; res: Array<{ sku: string; st: string; detail?: string; title?: string }> };
export async function writeOwnPages(db: D1Like, input: { market: AmazonMarket; skus: readonly string[]; live: boolean }, deps: { token: () => Promise<string>; seller: string; fetchImpl: typeof fetch; now: () => number; sleep: (ms: number) => Promise<void> }): Promise<OwnPagesRun> {
  const { items, refused } = await ownPageWords(db, input.market, input.skus), run: OwnPagesRun = { sum: {}, res: [] };
  const note = (sku: string, st: string, detail?: string, title?: string) => { run.res.push({ sku, st, ...(detail ? { detail } : {}), ...(title ? { title } : {}) }); run.sum[st] = (run.sum[st] ?? 0) + 1; };
  for (const [sku, why] of Object.entries(refused)) note(sku, "skipped", why);
  if (items.length === 0) return run;
  const call: PageCall = { seller: deps.seller, token: await deps.token(), fetchImpl: deps.fetchImpl, wait: turn => deps.sleep(turn ? TOO_FAST_MS * turn : CALL_EVERY_MS) };
  for (const item of items) {
    const title = String((item.attributes.item_name as Array<{ value: string }>)[0]?.value ?? ""), checked = await sendPage(call, input.market, item, false);
    if (!checked.ok) { note(item.sku, "invalid", checked.detail, title); continue; }
    if (!input.live) { note(item.sku, "valid", undefined, title); continue; }
    const sent = await sendPage(call, input.market, item, true);
    await recordPageWrite(db, deps.now(), input.market, item.sku, sent);
    note(item.sku, sent.ok ? "accepted" : "refused", sent.ok ? undefined : sent.detail, title);
  }
  return run;
}

type Env = AmazonCredentials & EngineStoreEnv & { DAILY_PULSE_ACCESS_TOKEN?: string; AMAZON_SP_API_SELLER_ID?: string };
const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const same = (a: string, b: string) => { let d = a.length ^ b.length; for (let i = 0; i < Math.min(a.length, b.length); i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return a.length > 0 && d === 0; };
/** POST /internal/amazon/own-pages { marketplace, skus (10 at most), mode: "PREVIEW" | "LIVE", confirm: "INVIA" for LIVE } */
export async function handleAmazonOwnPagesRequest(request: Request, env: Env): Promise<Response | null> {
  if (new URL(request.url).pathname !== "/internal/amazon/own-pages") return null;
  if (request.method !== "POST") return respond({ ok: false, error: "method_not_allowed" }, 405);
  if (!same((request.headers.get("Authorization") ?? "").replace(/^Bearer /, "").trim(), env.DAILY_PULSE_ACCESS_TOKEN ?? "")) return respond({ ok: false, error: "unauthorized" }, 401);
  let input: { marketplace?: unknown; skus?: unknown; mode?: unknown; confirm?: unknown };
  try { input = await request.json() as typeof input; } catch { return respond({ ok: false, error: "invalid_json" }, 400); }
  const market = String(input.marketplace) as AmazonMarket, skus = Array.isArray(input.skus) ? [...new Set(input.skus.filter((s): s is string => typeof s === "string" && /^DL_.{1,76}$/.test(s)))] : [], live = input.mode === "LIVE";
  if (!["IT", "DE", "FR", "ES"].includes(market)) return respond({ ok: false, error: "invalid_marketplace" }, 400);
  if (skus.length === 0 || skus.length > MAX_SKUS) return respond({ ok: false, error: "invalid_sku_count", max: MAX_SKUS }, 400);
  if (live ? input.confirm !== "INVIA" : input.mode !== "PREVIEW") return respond({ ok: false, error: "invalid_mode" }, 400);
  const seller = env.AMAZON_SP_API_SELLER_ID ?? "";
  if (!/^[A-Z0-9]{8,30}$/.test(seller)) return respond({ ok: false, error: "seller_id_missing" }, 500);
  try {
    return respond({ ok: true, result: await writeOwnPages(engineDb(env), { market, skus, live }, { token: () => getAmazonAccessToken(env), seller, fetchImpl: (i, o) => fetch(i, o), now: Date.now, sleep: ms => new Promise(r => setTimeout(r, ms)) }) });
  } catch (error) { return respond({ ok: false, error: error instanceof Error ? error.message.slice(0, 120) : "failed" }, 502); }
}
