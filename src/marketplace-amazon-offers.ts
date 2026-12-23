import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces.js";
import type { AmazonMarket, OfferPrice, WantedOffer } from "./marketplace-amazon-rules.js";
import { wantedOffers } from "./marketplace-amazon-rules.js";
import { loadOfferSources } from "./marketplace-amazon-shadow.js";
import { decideWrite, type CutoverEnv } from "./marketplace-cutover.js";
import type { D1Like } from "./marketplace-engine-store.js";

/**
 * Prices and quantities of the Amazon offers, from Shopify straight to Amazon. Every ten minutes the stored picture of the
 * live offers is compared with the fresh catalogue and only the differences are sent, one market at a time.
 *
 * Nothing is sent while the cutover registry says Channable owns the flow: differences are only counted.
 */
const API = "https://sellingpartnerapi-eu.amazon.com";
type Listed = { sku: string; status: string | null; channel: string | null; price: number | null; qty: number | null };
export type OfferChange = { sku: string; qty: { from: number; to: number } | null; price: { from: number | null; to: OfferPrice } | null };

export function offerChanges(listed: readonly Listed[], offers: ReadonlyMap<string, WantedOffer>): OfferChange[] {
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

type Patch = { op: "replace"; path: string; value: unknown[] };
export function offerPatches(change: OfferChange, market: AmazonMarket, allow: { stock: boolean; price: boolean }): Patch[] {
  const patches: Patch[] = [], amount = (n: number) => [{ schedule: [{ value_with_tax: n }] }];
  if (change.qty && allow.stock) patches.push({ op: "replace", path: "/attributes/fulfillment_availability", value: [{ fulfillment_channel_code: "DEFAULT", quantity: change.qty.to }] });
  if (change.price && allow.price) patches.push({
    op: "replace", path: "/attributes/purchasable_offer",
    value: [{
      marketplace_id: AMAZON_EU_MARKETPLACES[market], currency: "EUR", audience: "ALL", our_price: amount(change.price.to.price),
      minimum_seller_allowed_price: amount(change.price.to.min), maximum_seller_allowed_price: amount(change.price.to.max),
    }],
  });
  return patches;
}

export type OffersRun = { market: AmazonMarket; differences: { qty: number; price: number }; would_send: number; feed: string | null; messages: number; stopped: string | null };
const MAX_MESSAGES = 5000;
/** A wrong rule or a wrong reading shows up as a wave of changes. Above this share of the live offers a person decides. */
const MAX_PRICE_SHARE = 0.25, MAX_ZERO_SHARE = 0.15;

async function send(token: string, seller: string, market: AmazonMarket, messages: unknown[], fetchImpl: typeof fetch): Promise<string> {
  const headers = { "x-amz-access-token": token, Accept: "application/json", "Content-Type": "application/json" };
  const call = async (path: string, body: unknown): Promise<Record<string, unknown>> => {
    const response = await fetchImpl(API + path, { method: "POST", headers, body: JSON.stringify(body), redirect: "manual", signal: AbortSignal.timeout(25_000) });
    if (!response.ok) throw new Error(`amazon_feed_http_${response.status}`);
    return await response.json() as Record<string, unknown>;
  };
  const contentType = "application/json; charset=UTF-8";
  const document = await call("/feeds/2021-06-30/documents", { contentType });
  const address = new URL(String(document.url ?? ""));
  if (address.protocol !== "https:" || !address.hostname.endsWith(".amazonaws.com")) throw new Error("amazon_feed_address_untrusted");
  const upload = await fetchImpl(address.toString(), { method: "PUT", redirect: "manual", headers: { "Content-Type": contentType }, body: JSON.stringify({ header: { sellerId: seller, version: "2.0", issueLocale: "it_IT" }, messages }), signal: AbortSignal.timeout(60_000) });
  if (!upload.ok) throw new Error(`amazon_feed_upload_http_${upload.status}`);
  const feed = await call("/feeds/2021-06-30/feeds", { feedType: "JSON_LISTINGS_FEED", marketplaceIds: [AMAZON_EU_MARKETPLACES[market]], inputFeedDocumentId: document.feedDocumentId });
  if (typeof feed.feedId !== "string") throw new Error("amazon_feed_not_created");
  return feed.feedId;
}

export async function syncAmazonOffers(
  db: D1Like, env: CutoverEnv & { AMAZON_SP_API_SELLER_ID?: string }, market: AmazonMarket,
  deps: { token: () => Promise<string>; fetchImpl: typeof fetch; now: () => number },
): Promise<OffersRun> {
  const run: OffersRun = { market, differences: { qty: 0, price: 0 }, would_send: 0, feed: null, messages: 0, stopped: null };
  const listed = (await db.prepare("SELECT sku, status, channel, price, qty FROM amazon_listings WHERE market = ?1 AND qty IS NOT NULL").bind(market).all<Listed>()).results ?? [];
  if (listed.length === 0) return { ...run, stopped: "no_picture_of_the_market" };
  const { offers } = wantedOffers(await loadOfferSources(db));
  if (offers.size === 0) return { ...run, stopped: "catalogue_empty" };
  const changes = offerChanges(listed, offers);
  run.differences = { qty: changes.filter(c => c.qty).length, price: changes.filter(c => c.price).length };
  const messages: unknown[] = [], sent: OfferChange[] = [];
  for (const change of changes) {
    const allow = { stock: decideWrite(env, { provider: "amazon", market, flow: "stock" }, change.sku).allowed, price: decideWrite(env, { provider: "amazon", market, flow: "price" }, change.sku).allowed };
    const patches = offerPatches(change, market, allow);
    if (patches.length === 0) { run.would_send++; continue; }
    if (messages.length >= MAX_MESSAGES) break;
    messages.push({ messageId: messages.length + 1, sku: change.sku, operationType: "PATCH", productType: "PRODUCT", patches });
    sent.push({ sku: change.sku, qty: allow.stock ? change.qty : null, price: allow.price ? change.price : null });
  }
  if (messages.length === 0) return run;
  const live = listed.filter(l => (l.qty ?? 0) > 0).length;
  const zeroes = sent.filter(c => c.qty && c.qty.from > 0 && c.qty.to === 0).length, prices = sent.filter(c => c.price).length;
  if (live >= 40 && (zeroes > live * MAX_ZERO_SHARE || prices > live * MAX_PRICE_SHARE) && env.MARKETPLACE_AMAZON_BULK_RELEASE !== market)
    return { ...run, stopped: zeroes > live * MAX_ZERO_SHARE ? "too_many_offers_to_zero" : "too_many_price_changes" };
  const seller = env.AMAZON_SP_API_SELLER_ID ?? "";
  if (!/^[A-Z0-9]{8,30}$/.test(seller)) throw new Error("amazon_seller_missing");
  run.feed = await send(await deps.token(), seller, market, messages, deps.fetchImpl);
  run.messages = messages.length;
  const at = deps.now();
  // The stored picture moves on at once, so the same change is not sent again; the next report from Amazon has the last word.
  const rows = sent.map(c => ({ sku: c.sku, fq: c.qty?.from ?? null, q: c.qty?.to ?? null, fp: c.price?.from ?? null, p: c.price?.to.price ?? null }));
  for (let i = 0; i < rows.length; i += 1000) {
    const part = JSON.stringify(rows.slice(i, i + 1000));
    await db.batch([
      db.prepare(`INSERT INTO amazon_writes (at, market, sku, kind, from_qty, to_qty, from_price, to_price, status, submission_id)
        SELECT ?2, ?3, json_extract(value, '$.sku'), 'offers', json_extract(value, '$.fq'), json_extract(value, '$.q'), json_extract(value, '$.fp'), json_extract(value, '$.p'), 'feed_sent', ?4 FROM json_each(?1) WHERE true`).bind(part, at, market, run.feed),
      db.prepare(`UPDATE amazon_listings SET
          qty = COALESCE((SELECT json_extract(value, '$.q') FROM json_each(?1) WHERE json_extract(value, '$.sku') = amazon_listings.sku), qty),
          price = COALESCE((SELECT json_extract(value, '$.p') FROM json_each(?1) WHERE json_extract(value, '$.sku') = amazon_listings.sku), price)
        WHERE market = ?2 AND sku IN (SELECT json_extract(value, '$.sku') FROM json_each(?1))`).bind(part, market),
    ]);
  }
  return run;
}
