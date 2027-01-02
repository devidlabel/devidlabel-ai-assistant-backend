import assert from "node:assert/strict";
import {gzipSync} from "node:zlib";
import {build} from "esbuild";
import {memoryD1, memoryKv} from "./lib/d1-memory.mjs";

// Synthetic shop, synthetic Channable feed, synthetic Amazon reports. No network, no real data, no secrets.
const bundle = async contents => {
  const built = await build({stdin: {contents, resolveDir: process.cwd(), loader: "ts"}, bundle: true, format: "esm", platform: "neutral", write: false, logLevel: "silent",
    plugins: [{name: "no-index", setup(b) {
      b.onResolve({filter: /\/index\.js$/}, () => ({path: "index", namespace: "fixture"}));
      b.onLoad({filter: /.*/, namespace: "fixture"}, () => ({contents: "export async function getShopifyAdminAccessToken(){ return 'fixture-token'; }"}));
    }}]});
  return import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));
};
const m = await bundle(`
  export * from './src/marketplace-engine.ts'; export * from './src/marketplace-engine-store.ts'; export * from './src/marketplace-amazon-hidden.ts'; export * from './src/marketplace-catalog-sync.ts';
  export * from './src/marketplace-feed-publisher.ts'; export * from './src/marketplace-amazon-rules.ts'; export * from './src/marketplace-amazon-shadow.ts';
  export * from './src/marketplace-amazon-report.ts'; export {createEngineShopify} from './src/marketplace-engine-shopify.ts';
  export {parseSpartooFeedXml, buildSpartooFeed, renderSpartooFeedXml} from './src/marketplace-spartoo-feed.ts';`);

let checks = 0;
const equal = (actual, expected, message) => {assert.deepEqual(actual, expected, message); checks++;};
const check = (value, message) => {assert(value, message); checks++;};
const rejects = async (promise, pattern, message) => {await assert.rejects(promise, pattern, message); checks++;};

// ---- synthetic shop -------------------------------------------------------------------------------------------
const START = Date.parse("2026-12-23T15:00:00Z");
let clock = START;
const product = (n, over = {}) => ({
  id: `gid://shopify/Product/${n}`, title: `Uomo Giacca Modello${n} Nero`, vendor: "K-Way", productType: "Giacche", descriptionHtml: `<p>Descrizione ${n}</p>`, status: "ACTIVE",
  tags: ["COL:Uomo"], updatedAt: "2026-12-20T10:00:00Z", publishedAt: "2026-09-01T00:00:00Z", createdAt: "2026-08-01T00:00:00Z",
  psc1: {value: "Uomo"}, psc2: null, model: {value: `MODELLO ${n}`}, mcolor: null, color: {reference: {field: {value: "Nero"}}},
  season: {reference: {handle: "autunno-inverno-2026-2027", displayName: "Autunno / Inverno 2026-2027", name: {value: "Autunno / Inverno"}, year: {value: "2026"}}},
  trFr: [], trDe: [], trEs: [], media: {nodes: [{image: {url: `https://cdn.shopify.com/${n}-1.jpg`}}, {image: {url: `https://cdn.shopify.com/${n}-2.jpg`}}]}, ...over,
});
const ean = n => { const d = String(800000000000 + n); let t = 0; for (let i = 0; i < 12; i++) t += Number(d[i]) * (i % 2 ? 3 : 1); return d + ((10 - t % 10) % 10); };
const shop = {products: new Map(), variants: new Map()};
const add = (n, sizes = ["M", "L"], over = {}) => {
  shop.products.set(n, product(n, over));
  sizes.forEach((title, i) => shop.variants.set(n * 10 + i, {id: `gid://shopify/ProductVariant/${n * 10 + i}`, title, position: i + 1, sku: `KW_${n}_${title}`, barcode: ean(n * 10 + i), price: "180.00", compareAtPrice: "200.00", inventoryQuantity: 3, n}));
};
for (let n = 101; n <= 130; n++) add(n);
const calls = {sweep: 0, details: 0};
let throttleNext = 0, costLimit = 1000;
const shopify = body => {
  const {query, variables} = JSON.parse(body);
  const cost = {cost: {throttleStatus: {maximumAvailable: 4000, currentlyAvailable: 3900, restoreRate: 200}}};
  if (throttleNext > 0) { throttleNext--; return {errors: [{message: "Throttled", extensions: {code: "THROTTLED"}}], extensions: cost}; }
  if (query.includes("MarketplaceSweep")) {
    calls.sweep++;
    const all = [...shop.variants.values()].filter(v => v.inventoryQuantity > 0 && shop.products.get(v.n).status === "ACTIVE");
    const from = variables.after ? Number(variables.after) : 0, page = all.slice(from, from + 25);
    return {data: {productVariants: {pageInfo: {hasNextPage: from + 25 < all.length, endCursor: String(from + page.length)}, nodes: page.map(({n, ...v}) => ({...v, product: {id: `gid://shopify/Product/${n}`, updatedAt: shop.products.get(n).updatedAt, status: "ACTIVE"}}))}}, extensions: cost};
  }
  if (query.includes("MarketplaceDetails")) {
    if (variables.ids.length * 100 > costLimit) return {errors: [{message: "Query cost is 1200, which exceeds the single query max cost limit (1000).", extensions: {code: "MAX_COST_EXCEEDED"}}], extensions: cost};
    calls.details += variables.ids.length;
    return {data: {nodes: variables.ids.map(id => shop.products.get(Number(id.split("/").pop())) ?? null)}, extensions: cost};
  }
  if (query.includes("MarketplaceOrders")) return {data: {orders: {pageInfo: {hasNextPage: false, endCursor: null}, nodes: []}}, extensions: cost};
  throw new Error("unexpected query");
};

// Channable feed: same products, category codes, French texts for one product, one refused product without category
const channable = () => {
  const items = [...shop.products.keys()].map(n => {
    const v = [...shop.variants.values()].filter(x => x.n === n && x.inventoryQuantity > 0);
    if (!v.length) return "";
    const lang = code => `<language><code>${code}</code><product_name><![CDATA[MODELLO ${n}]]></product_name><product_description><![CDATA[${code === "FR" && n === 101 ? "Description française" : `Descrizione ${n}`}]]></product_description><product_color><![CDATA[]]></product_color><product_price>200.00</product_price><discount><startdate></startdate><stopdate></stopdate><price_discount>184.00</price_discount><rate></rate></discount></language>`;
    return `<product><color_id>38</color_id><product_name><![CDATA[MODELLO ${n}]]></product_name><product_sex>H</product_sex><product_style>9999</product_style><reference_partenaire>${n}</reference_partenaire><manufacturers_name><![CDATA[K-Way]]></manufacturers_name><languages>${["IT", "FR", "DE", "ES"].map(lang).join("")}</languages><size_list>${v.map(x => `<size><size_name>${x.title}</size_name><size_quantity>${x.inventoryQuantity}</size_quantity><size_reference>${x.id.split("/").pop()}</size_reference><ean>${x.barcode}</ean></size>`).join("")}</size_list><photos><url1>https://cdn.shopify.com/${n}-1.jpg</url1><url2>https://cdn.shopify.com/${n}-2.jpg</url2></photos></product>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<root><products>${items.join("\n")}</products></root>`;
};

// Amazon: a report per market
const amazon = {created: "2026-12-23T14:30:00Z", rows: {}, requested: [], preparing: false};
const listing = (sku, over = {}) => ({sku, asin: "B000000001", status: "Active", price: "198.00", qty: "3", channel: "DEFAULT", ...over});
const report = rows => ["item-name\titem-description\tlisting-id\tseller-sku\tprice\tquantity\topen-date\tasin1\tfulfillment-channel\tstatus", ...rows.map(r => ["Nome è", "testo", "1", r.sku, r.price, r.qty, "", r.asin, r.channel, r.status].join("\t"))].join("\r\n") + "\r\n";
const MARKET = {APJ6JRA9NG5V4: "IT", A1PA6795UKMFR9: "DE", A13V1IB3VIYZZH: "FR", A1RKKUPIHCS9HS: "ES"};

let feedStatus = 200, truncateFeed = false;
const seen = [];
const fetchImpl = async (input, init = {}) => {
  const url = new URL(String(input));
  seen.push(`${init.method ?? "GET"} ${url.hostname}${url.pathname}`);
  if (url.hostname === "fixture.myshopify.com") return Response.json(shopify(init.body));
  if (url.hostname === "files.channable.com") { const xml = channable(); return new Response(truncateFeed ? xml.slice(0, -40) : xml, {status: feedStatus}); }
  if (url.hostname === "sellingpartnerapi-eu.amazon.com" && url.pathname.endsWith("/reports")) {
    if (init.method === "POST") { amazon.requested.push(JSON.parse(init.body).marketplaceIds[0]); return Response.json({reportId: "1"}, {status: 202}); }
    const id = url.searchParams.get("marketplaceIds");
    return Response.json({reports: [
      {reportType: "GET_MERCHANT_LISTINGS_ALL_DATA", processingStatus: "DONE", reportDocumentId: "old-" + id, createdTime: "2026-12-20T00:00:00Z", marketplaceIds: [id]},
      {reportType: "GET_MERCHANT_LISTINGS_ALL_DATA", processingStatus: "DONE", reportDocumentId: "new-" + id, createdTime: amazon.created, marketplaceIds: [id]},
      ...(amazon.preparing ? [{reportType: "GET_MERCHANT_LISTINGS_ALL_DATA", processingStatus: "IN_PROGRESS", createdTime: "2026-12-23T15:00:00Z", marketplaceIds: [id]}] : []),
    ]});
  }
  if (url.hostname === "sellingpartnerapi-eu.amazon.com" && url.pathname.includes("/documents/")) return Response.json({url: "https://tortuga.s3.eu-west-1.amazonaws.com/" + url.pathname.split("/").pop() + "?sig=x", compressionAlgorithm: "GZIP"});
  if (url.hostname.endsWith("amazonaws.com")) {
    check(!(init.headers && "x-amz-access-token" in init.headers), "credentials never go to the download address");
    const id = url.pathname.slice(1).replace("new-", "");
    check(url.pathname.startsWith("/new-"), "the newest finished report is used");
    return new Response(gzipSync(Buffer.from(report(amazon.rows[MARKET[id]] ?? [listing("KW_101_M")]), "latin1")));
  }
  throw new Error("unexpected host " + url.hostname);
};
const env = {
  MARE_MARKETPLACE_ENGINE_ENABLED: "true", MARE_MARKETPLACE_DB: memoryD1(), SHOPIFY_TOKENS_KV: memoryKv(), SHOPIFY_SHOP_DOMAIN: "fixture.myshopify.com",
  CHANNABLE_SPARTOO_FEED_URL: "https://files.channable.com/secret-feed.xml", SPARTOO_FEED_TOKEN: "f".repeat(64), AMAZON_SP_API_REFRESH_TOKEN: "fixture-refresh",
  MARE_BUSINESS_ACCESS_TOKEN: "business-fixture", DAILY_PULSE_ACCESS_TOKEN: "pulse-fixture",
};
const log = [];
const deps = {fetchImpl, now: () => clock, sleep: async ms => {clock += ms;}, amazonToken: async () => "amz-fixture", log: e => log.push(e)};
const db = env.MARE_MARKETPLACE_DB;
const tick = async (minutes = 5) => { clock += minutes * 60_000; return m.runMarketplaceEngine(env, deps); };
const WATCHERS = new Set(["shop_orders", "spartoo_orders", "amazon_orders", "amazon_order_facts", "amazon_import", "amazon_cancel", "amazon_tracking", "amazon_diagnosis", "amazon_new_offers", "amazon_page_check", "amazon_size_abroad", "tracking_links", "watch_orders", "watch_engine"]);
const names = t => t.steps.filter(s => !WATCHERS.has(s.name)).map(s => s.name + (s.ok ? "" : "!"));
const watchers = t => t.steps.filter(s => WATCHERS.has(s.name)).map(s => s.name + (s.ok ? "" : "!"));
const row = (sql, ...v) => db.prepare(sql).bind(...v).first();

// ---- disabled / missing database --------------------------------------------------------------------------------
equal(await m.runMarketplaceEngine({...env, MARE_MARKETPLACE_ENGINE_ENABLED: "false"}, deps), {ran: false, reason: "disabled", steps: []});
await rejects(m.runMarketplaceEngine({...env, MARE_MARKETPLACE_DB: undefined}, deps), /engine_db_missing/);

// ---- first run: catalogue, then the live feed, then our own feed -------------------------------------------------
costLimit = 700; throttleNext = 1;
let t = await tick(0);
equal(names(t), ["catalog", "spartoo_live_feed", "amazon_IT", "amazon_DE", "amazon_FR", "amazon_ES", "amazon_hidden"], "one heavy step per tick: our feed waits for the next one");
equal(watchers(t), ["shop_orders", "watch_orders", "watch_engine", "amazon_page_check", "amazon_size_abroad"], "marketplace orders only with their credentials");
equal((await m.catalogCounts(db)), {products: 30, variants: 60, units: 180, without_details: 0});
equal(calls.details, 30, "every product read once, in smaller batches after the cost refusal");
equal((await row("SELECT vendor, season_handle, product_type FROM products WHERE id = ?1", "gid://shopify/Product/101")), {vendor: "K-Way", season_handle: "autunno-inverno-2026-2027", product_type: "Giacche"}, "generated columns");
let parity = await m.lastReport(db, "spartoo_parity");
equal([parity.summary.both, parity.summary.only_ours.count, parity.summary.only_reference.count, parity.summary.size_references_identical], [30, 0, 0, true]);
equal(parity.summary.mismatches, {}, "identical to the live feed, French text included (kept from the live feed)");
equal(parity.summary.reference_languages.FR, {same_as_italian: 29, different: 1, empty: 0});
equal((await row("SELECT style, texts FROM spartoo_seeds WHERE reference = '101'")), {style: "9999", texts: JSON.stringify({FR: "Description française"})});
check(!env.SHOPIFY_TOKENS_KV.store.has(m.FEED_KEY), "nothing published yet");

const token = "f".repeat(64), address = `https://worker/spartoo/feed/${token}.xml`;
equal((await m.handleSpartooFeedRequest(new Request(address), env)).status, 503, "asked too early: try later, not an empty catalogue");
t = await tick();
equal(names(t), ["catalog", "spartoo_feed"]);
let state = await m.readState(db, "spartoo_feed");
equal([state.current.products, state.current.sizes, state.current.units, state.hold], [30, 60, 180, null]);
equal([...env.SHOPIFY_TOKENS_KV.store.keys()], [m.FEED_KEY, m.FEED_DAY_PREFIX + "2026-12-23"], "current feed plus one copy for the day");

// ---- public address --------------------------------------------------------------------------------------------
const waits = [];
let response = await m.handleSpartooFeedRequest(new Request(address, {headers: {"User-Agent": "SpartooBot/1"}}), env, {waitUntil: p => waits.push(p)});
equal([response.status, response.headers.get("Content-Type"), response.headers.get("Cache-Control"), response.headers.get("X-Robots-Tag")], [200, "application/xml; charset=utf-8", "no-store", "noindex, nofollow"]);
const xml = await response.text();
equal(Buffer.byteLength(xml), state.current.bytes, "declared length is the real one");
const served = m.parseSpartooFeedXml(xml);
equal(served.size, 30);
equal(served.get("101").languages.FR.description.head, "Description française");
equal([served.get("102").priceIt, served.get("102").discountIt, served.get("102").sex, served.get("102").style], ["200.00", "184.00", "H", "9999"]);
await Promise.all(waits);
equal([(await m.readState(db, "spartoo_feed_reads")).total, (await m.readState(db, "spartoo_feed_reads")).agent], [1, "SpartooBot/1"]);
response = await m.handleSpartooFeedRequest(new Request(address, {method: "HEAD"}), env);
equal([response.status, response.headers.get("Content-Length"), await response.text()], [200, String(state.current.bytes), ""]);
for (const path of [`/spartoo/feed/${"e".repeat(64)}.xml`, `/spartoo/feed/${token}`, "/spartoo/feed/", `/spartoo/feed/${token}.xml/x`, "/spartoo/feed/short.xml"])
  equal((await m.handleSpartooFeedRequest(new Request("https://worker" + path), env)).status, 404, path);
equal((await m.handleSpartooFeedRequest(new Request(address, {method: "POST"}), env)).status, 405);
equal((await m.handleSpartooFeedRequest(new Request(address), {...env, SPARTOO_FEED_TOKEN: undefined})).status, 404, "closed until the secret exists");
equal((await m.handleSpartooFeedRequest(new Request("https://worker/spartoo/feed/short.xml"), {...env, SPARTOO_FEED_TOKEN: "short"})).status, 404, "a short secret is no secret");
equal(await m.handleSpartooFeedRequest(new Request("https://worker/other"), env), null);
check(!JSON.stringify([...db.raw.prepare("SELECT k, v FROM engine_state").all(), ...db.raw.prepare("SELECT summary FROM reports").all()]).match(/secret-feed|f{64}|fixture-token|amz-fixture/), "no address or secret in the database");

// ---- quiet shop: nothing is rebuilt; hourly rebuild finds the same content ---------------------------------------
t = await tick();
equal(names(t), ["catalog"], "no change, no rebuild");
const before = calls.details;
t = await tick(55);
equal(names(t), ["catalog", "spartoo_feed", "amazon_IT", "amazon_DE", "amazon_FR", "amazon_ES", "amazon_hidden"]);
equal([(await m.readState(db, "spartoo_feed")).current.built_at, calls.details], [state.current.built_at, before], "same content: not published again, details not read again");

// ---- a sale: stock and product change ----------------------------------------------------------------------------
shop.variants.get(1010).inventoryQuantity = 0; shop.variants.get(1011).inventoryQuantity = 1; shop.products.get(101).updatedAt = "2026-12-23T16:30:00Z";
t = await tick(10);
equal(names(t), ["catalog", "spartoo_feed"]);
equal(calls.details, before + 1, "only the product that changed is read again");
let now = m.parseSpartooFeedXml(await (await m.handleSpartooFeedRequest(new Request(address), env)).text());
equal(now.get("101").sizes, [{name: "L", quantity: "1", reference: "1011", ean: ean(1011)}]);

// ---- a new product without category code gets the one the live catalogue uses --------------------------------------
add(140, ["M"], {updatedAt: "2026-12-23T16:40:00Z", psc1: {value: "Unisex"}, tags: [], model: null, title: "K-Way Unisex Giacca Aurora Verde"});
t = await tick(10);
now = m.parseSpartooFeedXml(await (await m.handleSpartooFeedRequest(new Request(address), env)).text());
equal([now.size, now.get("140").sex, now.get("140").style, now.get("140").name], [31, "M", "9999", "Aurora"], "gender, model name and category filled in");
equal([now.get("140").languages.FR.color, now.get("102").languages.FR.color], ["Noir", ""], "the new product has its colour in French; the ones already online do not change");

// ---- shrinking catalogue -------------------------------------------------------------------------------------------
const hidden = [...shop.products.keys()].slice(0, 9);
for (const n of hidden) shop.products.get(n).status = "DRAFT";
t = await tick(10);
state = await m.readState(db, "spartoo_feed");
equal([state.current.products, state.hold.reason, state.hold.builds], [31, "drop_over_20_percent", 1], "a 29% drop waits");
await tick(10); await tick(10);
state = await m.readState(db, "spartoo_feed");
equal([state.current.products, state.hold.builds], [31, 3], "three sightings but not half an hour yet");
await tick(10);
state = await m.readState(db, "spartoo_feed");
equal([state.current.products, state.hold], [22, null], "confirmed: published");
for (const n of [...shop.products.keys()].slice(9, 24)) shop.products.get(n).status = "DRAFT";
for (let i = 0; i < 6; i++) await tick(10);
state = await m.readState(db, "spartoo_feed");
equal([state.current.products, state.hold.reason], [22, "drop_over_50_percent_needs_release"], "a 68% drop needs a person");
await m.writeState(db, "spartoo_feed", {...state, release: true}, clock);
await tick(10);
state = await m.readState(db, "spartoo_feed");
equal([state.current.products, state.hold, state.release], [7, null, undefined], "released once, the flag is consumed");
for (const p of shop.products.values()) p.status = "ACTIVE";
await tick(10); await tick(5);
equal((await m.readState(db, "spartoo_feed")).current.products, 31, "growth is never held");

// ---- failures -------------------------------------------------------------------------------------------------------
const good = (await m.readState(db, "spartoo_feed")).current.hash;
truncateFeed = true;
clock += 6 * 3_600_000;
t = await m.runMarketplaceEngine(env, deps);
check(t.steps.some(s => s.name === "spartoo_live_feed" && !s.ok && s.error === "spartoo_xml_invalid"), "a truncated live feed is refused");
equal((await row("SELECT COUNT(*) AS n FROM spartoo_seeds WHERE style = '9999'")).n, 30, "codes already learned stay");
check(log.some(e => e.step === "spartoo_live_feed" && e.error === "spartoo_xml_invalid") && !JSON.stringify(log).includes("secret-feed"));
truncateFeed = false;
const okShopify = env.SHOPIFY_SHOP_DOMAIN;
env.SHOPIFY_SHOP_DOMAIN = "bad domain";
t = await tick(30);
check(t.steps.some(s => s.name === "catalog" && !s.ok && s.error === "shopify_config_missing"));
equal((await m.handleSpartooFeedRequest(new Request(address), env)).status, 200, "the last good feed keeps being served");
env.SHOPIFY_SHOP_DOMAIN = okShopify;
t = await tick(5);
check(t.steps.some(s => s.name === "catalog" && s.ok), "and the catalogue comes back by itself");
equal((await m.readState(db, "step:catalog")).failures, 0);
check((await m.readState(db, "spartoo_feed")).current.hash === good || (await m.readState(db, "spartoo_feed")).current.products === 31);

// a step killed by the platform is counted, not repeated for ever
await m.writeState(db, "step:amazon_IT", {started_at: clock, ok_at: null, finished_at: null, failures: 0, error: null, next_at: 0, detail: null}, clock);
const broken = [{name: "amazon_IT", everyMs: 1000, heavy: false, run: async () => { throw new Error("https://files.channable.com/secret-feed.xml failed"); }}];
await m.runMarketplaceEngine(env, deps, broken);
const failed = await m.readState(db, "step:amazon_IT");
equal([failed.failures, failed.error], [2, "<url> failed"], "interruption plus failure, and no address in the error");
check(failed.next_at > clock + 5 * 60_000, "waits longer after each failure");
equal((await m.runMarketplaceEngine(env, deps, broken)).steps, [], "not before its time");

// two ticks at once: only one works
await db.prepare("INSERT INTO engine_state (k, v, updated_at) VALUES ('lease:engine', '\"other\"', ?1) ON CONFLICT (k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at").bind(clock + 600_000).run();
equal(await m.runMarketplaceEngine(env, deps), {ran: false, reason: "already_running", steps: []});
clock += 11 * 60_000;
check((await m.runMarketplaceEngine(env, deps)).ran, "an abandoned lease expires");

// ---- Amazon: rules ---------------------------------------------------------------------------------------------------
const price = (p, c, over = {}) => m.amazonPrice({price: p, compareAt: c, vendor: "K-Way", seasonHandle: null, seasonName: null, ...over});
const FW = {seasonHandle: "autunno-inverno-2026-2027", seasonName: "Autunno / Inverno 2026-2027"};
equal(price("180.00", "200.00", FW), {price: 198, min: 158.4, max: 257.4}, "current winter: list price -1%, limits 80% and 130%");
equal(price("120.00", "200.00", {seasonHandle: "primavera-estate-2026", seasonName: "Primavera / Estate 2026"}).price, 180, "older seasons: list price -10%");
equal(price("120.00", "200.00").price, 120, "no season: shop price");
equal(price("200.00", "200.00", FW).price, 198, "season reduction also when the shop sells at list price (live parity)");
equal(price("200.00", "200.00", {vendor: "Devid Label", ...FW}).price, 210, "own brand: list price +5%, no season reduction");
equal(price("139.00", "139.00", {vendor: "Devid Label"}).price, 145.95);
equal(price("100.00", "139.00", {vendor: "Devid Label", ...FW}).price, 145.95, "own brand on sale in the shop: Amazon stays above the list price");
equal(price("80.00", null, {vendor: "Devid Label"}).price, 84, "own brand without a list price: shop price +5%");
equal(price("49.90", "49.90", {vendor: "Devid Label"}).price, 53.89, "own brand under 50: +8%");
equal(price("200.00", "150.00", FW).price, 200, "a list price below the shop price is ignored");
equal(price("200.00", null, FW).price, 200);
equal(price("30.00", "40.00", FW).price, 42.77, "39.60 is under 50: +8%");
equal(price("29.90", null).price, 32.29);
equal(price("90.00", "100.00", {vendor: "Goorin Bros.", ...FW}).price, 100, "brands sold at list price");
equal(price("90.00", "100.00", {vendor: "Sprayground", ...FW}).price, 110, "Sprayground and Saint Barth: list price +10%");
equal(price("30.00", "40.00", {vendor: "MC2 Saint Barth"}).price, 44, "+10% replaces the +8%");
equal(price(null, null), null);
equal(price("0.00", "0.00"), null);
const source = (over = {}) => ({sku: "AB_1", barcode: "8051781535351", variantId: "gid://shopify/ProductVariant/1", qty: 4, price: "100.00", compareAt: null, vendor: "K-Way", seasonHandle: null, seasonName: null, published: true, ...over});
equal([source(), source({qty: 0}), source({published: false}), source({vendor: "P448"}), source({sku: "12345"}), source({sku: "SPR_SP15052"}), source({variantId: "gid://shopify/ProductVariant/52635763081557"})].map(m.amazonQuantity),
  [{qty: 4, reason: null}, {qty: 0, reason: "no_stock"}, {qty: 0, reason: "not_published"}, {qty: 0, reason: "vendor_excluded"}, {qty: 0, reason: "numeric_sku"}, {qty: 0, reason: "sku_blocked"}, {qty: 0, reason: "variant_blocked"}]);
equal([source({sku: "RLU_714844759001_BLACK_XL"}), source({sku: "RLU_714844759001_BLACK_XXL"})].map(m.amazonQuantity).map(q => q.reason), ["sku_blocked", null], "the page of the XL sells an M-L; the one of the XXL is right");
equal(m.amazonSellerSku("X".repeat(41), "8051781535351"), "8051781535351");
equal(m.amazonSellerSku("X".repeat(41), "abc"), null);
equal(m.amazonSellerSku("X".repeat(39), null), "X".repeat(39));
const wanted = m.wantedOffers([source(), source({qty: 9, variantId: "gid://shopify/ProductVariant/2"}), source({sku: null})]);
equal([wanted.offers.get("AB_1").qty, wanted.duplicated, wanted.withoutSku], [9, ["AB_1"], 1], "a repeated SKU keeps the larger stock");
const want = {sku: "A", qty: 2, reason: null, price: {price: 50, min: 40, max: 65}, vendor: "K-Way", variantId: "1"};
const live = over => ({sku: "A", asin: "B1", status: "Active", price: 50, qty: 2, channel: "DEFAULT", ...over});
equal([m.listingProblem(live(), want), m.listingProblem(live({qty: 5}), want), m.listingProblem(live({qty: 1}), want), m.listingProblem(live({price: 55}), want), m.listingProblem(live({status: "Inactive"}), want),
  m.listingProblem(live(), null), m.listingProblem(live({qty: 0}), null), m.listingProblem(null, want), m.listingProblem(null, {...want, qty: 0}), m.listingProblem(live({qty: 9, channel: "AMAZON_EU"}), want)],
[null, "too_many", "too_few", "price", "not_active", "sells_without_stock", null, "missing", null, null]);

// ---- Amazon: report and stored picture ----------------------------------------------------------------------------------
amazon.created = new Date(clock).toISOString();
amazon.rows.IT = [listing("KW_102_M"), listing("KW_102_L", {qty: "8"}), listing("KW_103_M", {price: "210.00"}), listing("GHOST_1", {qty: "2"}), listing("GHOST_0", {qty: "0"}), listing("KW_103_L", {status: "Inactive"})];
let run = await m.checkAmazonMarket(db, "IT", "amz-fixture", fetchImpl, () => clock);
equal([run.listings, run.note, run.counts.ok, run.counts.too_many, run.counts.price, run.counts.sells_without_stock, run.counts.not_active], [6, null, 2, 1, 1, 1, 1]);
// the dry run of the writer travels with the comparison: numbers in the step, brands and SKUs only in the private report
equal(run.plan, {on_sale: 5, messages: 3, stock: {changes: 2, fewer: 2, more: 0, to_zero: 1, back_from_zero: 0}, price: {changes: 1, up: 0, down: 1, over_20_percent: 0}, held: null});
check(!!JSON.parse(db.raw.prepare("SELECT summary FROM reports WHERE kind = 'amazon_IT' ORDER BY id DESC LIMIT 1").get().summary).plan_detail.price_by_vendor, "the report keeps the detail");
check(run.counts.missing > 40, "what is in stock and not on Amazon is listed as missing");
equal(await row("SELECT asin, status, qty, want_qty, want_price, reason, problem FROM amazon_listings WHERE market = 'IT' AND sku = 'GHOST_1'"), {asin: "B000000001", status: "Active", qty: 2, want_qty: 0, want_price: null, reason: "not_for_sale_on_shopify", problem: "sells_without_stock"});
const since = (await row("SELECT problem_since FROM amazon_listings WHERE sku = 'KW_102_L' AND market = 'IT'")).problem_since;
clock += 3_600_000;
amazon.rows.IT = [listing("KW_102_M"), listing("KW_102_L", {qty: "7"}), listing("KW_103_M")];
run = await m.checkAmazonMarket(db, "IT", "amz-fixture", fetchImpl, () => clock);
equal((await row("SELECT problem_since FROM amazon_listings WHERE sku = 'KW_102_L' AND market = 'IT'")).problem_since, since, "a difference keeps the time it was first seen");
equal(await row("SELECT problem, problem_since FROM amazon_listings WHERE sku = 'KW_103_M' AND market = 'IT'"), {problem: null, problem_since: null}, "fixed");
equal(await row("SELECT COUNT(*) AS n FROM amazon_listings WHERE sku LIKE 'GHOST%' AND market = 'IT'"), {n: 0}, "listings that left the report leave the table");
clock += 4 * 3_600_000; amazon.requested.length = 0;
run = await m.checkAmazonMarket(db, "ES", "amz-fixture", fetchImpl, () => clock);
equal([run.note, amazon.requested], ["newer_report_requested", ["A1RKKUPIHCS9HS"]], "an old report is replaced by asking for a new one");
amazon.preparing = true;
equal((await m.checkAmazonMarket(db, "ES", "amz-fixture", fetchImpl, () => clock)).note, "newer_report_in_preparation");
equal(amazon.requested.length, 1, "never two requests for the same report");
await rejects(m.readListings(new Blob(["a\tb\nc\td\n"]).stream()), /amazon_report_columns_missing/);
await rejects(m.readListings(new Blob([""]).stream()), /amazon_report_empty|amazon_report_columns_missing/);

// ---- on sale and out of the search ----------------------------------------------------------------------------------------
{
  const own = memoryD1(), H = 3_600_000;
  await m.ensureEngineSchema(own);
  for (const [sku, problem, want] of [["SEEN", null, 1], ["DARK", null, 2], ["PARENT", "price", 1], ["SOLD", null, 0], ["OFF", "not_active", 1]])
    await own.prepare("INSERT INTO amazon_listings (market, sku, status, qty, want_qty, vendor, problem, seen_at) VALUES ('IT', ?1, 'Active', 1, ?2, 'MC2 Saint Barth', ?3, 0)").bind(sku, want, problem).run();
  let at = 100 * H, reports = {IT: [], DE: [], FR: [], ES: []}, text = "Stato\tMotivo\tSKU\tASIN\tNome prodotto\tDescrizione del problema\r\nX\tImmagine\tDARK\tB0DARK\tMaglia\tFoto principale non bianca. Invia un'altra foto.\r\nX\tAltro\tSOLD\tB0SOLD\tMaglia\tAltro\r\nX\tImmagine\tPARENT\tB0PAR\tMaglia\tFoto principale non bianca. Ancora.\r\n", asked = [], opened = 0;
  const markets = {APJ6JRA9NG5V4: "IT", A1PA6795UKMFR9: "DE", A13V1IB3VIYZZH: "FR", A1RKKUPIHCS9HS: "ES"};
  const look = () => m.readHiddenOffers(own, "t", async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.hostname.endsWith(".amazonaws.com")) { opened++; equal(init.headers, undefined, "our credentials never travel to the file"); return new Response(gzipSync(text)); }
    if (url.pathname.includes("/documents/")) return Response.json({url: "https://x.s3.amazonaws.com/doc", compressionAlgorithm: "GZIP"});
    if (init.method === "POST") { const body = JSON.parse(init.body); equal(body.reportType, "GET_MERCHANTS_LISTINGS_FYP_REPORT"); asked.push(markets[body.marketplaceIds[0]]); return Response.json({reportId: "1"}); }
    equal(url.searchParams.get("reportTypes"), "GET_MERCHANTS_LISTINGS_FYP_REPORT");
    return Response.json({reports: reports[markets[url.searchParams.get("marketplaceIds")]]});
  }, () => at);
  const report = (status, when) => ({reportType: "GET_MERCHANTS_LISTINGS_FYP_REPORT", processingStatus: status, createdTime: new Date(when).toISOString(), ...(status === "DONE" ? {reportDocumentId: "d"} : {})});
  equal([await look(), asked.splice(0)], [Object.fromEntries(["IT", "DE", "FR", "ES"].map(k => [k, {report_created_at: null, with_stock: null, note: "requested"}])), ["IT", "DE", "FR", "ES"]], "asked for where there is none");
  reports = {IT: [report("DONE", at)], DE: [report("CANCELLED", at)], FR: [report("IN_QUEUE", at)], ES: [report("DONE", at - 8 * H), report("IN_PROGRESS", at)]};
  equal([(({IT, DE, FR, ES}) => [IT.with_stock, DE.with_stock, FR.note, ES.note])(await look()), asked.splice(0)], [[2, 0, "in_preparation", "in_preparation"], []], "a cancelled one means nothing is hidden; never asked for twice");
  equal(own.raw.prepare("SELECT market, sku, asin, reason, issue FROM amazon_hidden WHERE market = 'IT' ORDER BY sku").all().map(x => ({...x})), [{market: "IT", sku: "DARK", asin: "B0DARK", reason: "Immagine", issue: "Foto principale non bianca. Invia un'altra foto."}, {market: "IT", sku: "PARENT", asin: "B0PAR", reason: "Immagine", issue: "Foto principale non bianca. Ancora."}], "only what is on sale with stock");
  equal((await m.lastReport(own, "amazon_hidden_IT")).summary.reasons, {"Foto principale non bianca": 2});
  const before = opened;
  await look();
  equal(opened, before, "the same report is not read again");
  at += 7 * H; text += "X\tAltro\tDARK\tB0DARK\tMaglia\tManca il colore.\r\n"; reports.IT = [report("DONE", at)];
  await look();
  equal(own.raw.prepare("SELECT sku, issue, since FROM amazon_hidden ORDER BY sku").all().map(x => ({...x})), [{sku: "DARK", issue: "Foto principale non bianca. Invia un'altra foto. | Manca il colore.", since: 107 * H}, {sku: "PARENT", issue: "Foto principale non bianca. Ancora.", since: 100 * H}], "two reasons are kept together, and the date is the one from which Amazon says so");
  at += 7 * H; text = "Stato\tMotivo\tSKU\tASIN\tNome prodotto\tDescrizione del problema\n"; reports.IT = [report("DONE", at)];
  await look();
  equal(own.raw.prepare("SELECT COUNT(*) AS n FROM amazon_hidden WHERE market = 'IT'").get().n, 0, "put right: gone from the list");
  await rejects(m.readHidden(new Blob(["a\tb\n"]).stream()), /amazon_report_columns_missing/);
}

// ---- big values never reach the D1 limit ---------------------------------------------------------------------------------
const chunks = m.jsonChunks(Array.from({length: 9}, (_, i) => ({i, text: "è".repeat(200_000)})));
check(chunks.length > 1 && chunks.every(c => Buffer.byteLength(c) < 2_000_000) && chunks.flatMap(c => JSON.parse(c)).length === 9);
equal(m.jsonChunks([]), []);

// ---- guard function --------------------------------------------------------------------------------------------------------
const size = (products, sizes = products * 2) => ({products, sizes, units: sizes});
equal(m.decidePublish(null, size(0), null, 0).publish, false, "an empty feed is never published");
equal(m.decidePublish(size(100), size(0), null, 0, true).publish, false, "not even when released");
equal(m.decidePublish(size(100), size(81), null, 0).publish, true);
equal(m.decidePublish(size(100), size(100, 150), null, 0).hold.reason, "drop_over_20_percent", "sizes count too");

// ---- alerts ------------------------------------------------------------------------------------------------------------------
const alert = key => ({key, kind: "test", severity: "high", title: key});
equal(await m.syncAlerts(db, ["test"], [alert("a"), alert("b")], 1000), {open: 2, opened: 2});
equal(await m.syncAlerts(db, ["test"], [alert("b")], 2000), {open: 1, opened: 0});
equal((await row("SELECT resolved_at FROM alerts WHERE key = 'a'")).resolved_at, 2000);
equal(await m.syncAlerts(db, ["other"], [], 3000), {open: 0, opened: 0});
equal((await row("SELECT resolved_at FROM alerts WHERE key = 'b'")).resolved_at, null, "a check that did not run closes nothing");
equal(await m.syncAlerts(db, ["test"], [alert("a"), alert("b")], 4000), {open: 2, opened: 1});
equal((await row("SELECT first_seen, resolved_at FROM alerts WHERE key = 'a'")), {first_seen: 4000, resolved_at: null}, "back again: counted from now");

// ---- alerts raised by the engine itself -----------------------------------------------------------------------
db.raw.exec("DELETE FROM alerts; DELETE FROM amazon_listings WHERE market = 'IT'; DELETE FROM engine_state WHERE k = 'step:watch_engine'");
await db.prepare("INSERT INTO amazon_listings (market, sku, asin, status, price, qty, want_qty, problem, problem_since, seen_at) VALUES ('IT', 'OLD_1', 'B1', 'Active', 39, 4, 0, 'sells_without_stock', ?1, ?2), ('IT', 'OLD_2', 'B2', 'Active', 39, 4, 0, 'sells_without_stock', ?2, ?2), ('IT', 'OLD_3', 'B3', 'Inactive', 39, 4, 0, 'sells_without_stock', ?1, ?2)").bind(clock - 5 * 3_600_000, clock).run();
await m.writeState(db, "step:amazon_IT", {started_at: clock, ok_at: clock, finished_at: clock, failures: 0, error: null, next_at: clock + 3_600_000, detail: null}, clock);
await m.writeState(db, "step:amazon_DE", {started_at: clock, ok_at: clock - 9 * 3_600_000, finished_at: clock, failures: 4, error: "amazon_report_list_http_403", next_at: clock + 3_600_000, detail: null}, clock);
await m.writeState(db, "spartoo_feed_reads", {last_at: clock - 20 * 3_600_000, total: 40, agent: "x"}, clock);
// A step that starts late inside a heartbeat still runs at its own rhythm, even when the heartbeat comes a little early.
{
  const runs = {five: 0, ten: 0}, own = {db: memoryD1(), at: Date.parse("2026-12-23T18:00:30Z")};
  const slow = name => ({name, everyMs: name === "five" ? 300_000 : 600_000, heavy: false, run: async () => { own.at += 40_000; runs[name]++; }});
  for (let beat = 0; beat < 6; beat++) {
    own.at = Date.parse("2026-12-23T18:00:30Z") + beat * 300_000 - (beat % 2) * 9_000;
    await m.runMarketplaceEngine({...env, MARE_MARKETPLACE_DB: own.db}, {...deps, now: () => own.at}, [slow("five"), slow("ten")]);
  }
  equal(runs, {five: 6, ten: 3}, "every heartbeat, and every other heartbeat");
}
await m.runMarketplaceEngine(env, deps, m.ENGINE_STEPS.filter(s => s.name === "watch_engine"));
equal(db.raw.prepare("SELECT kind, severity FROM alerts WHERE resolved_at IS NULL ORDER BY kind").all().map(r => ({...r})), [
  {kind: "amazon_sells_without_stock_IT", severity: "high"}, {kind: "engine_step_failing", severity: "medium"}, {kind: "feed_not_read", severity: "high"}]);
equal(JSON.parse(db.raw.prepare("SELECT detail FROM alerts WHERE kind LIKE 'amazon%'").get().detail).map(r => r.sku), ["OLD_1"], "active, and for more than two hours");

// ---- status -------------------------------------------------------------------------------------------------------------------
const statusUrl = "https://worker/internal/marketplace/engine";
equal((await m.handleEngineStatusRequest(new Request(statusUrl), env)).status, 401);
equal((await m.handleEngineStatusRequest(new Request(statusUrl, {headers: {Authorization: "Bearer wrong"}}), env)).status, 401);
equal((await m.handleEngineStatusRequest(new Request(statusUrl, {method: "POST", headers: {Authorization: "Bearer business-fixture"}}), env)).status, 405);
const status = await (await m.handleEngineStatusRequest(new Request(statusUrl, {headers: {Authorization: "Bearer business-fixture"}}), env)).json();
equal([status.ok, status.provider_writes, status.catalogue.products, status.spartoo_feed.published.products, status.spartoo_feed.token_configured], [true, 0, 31, 31, true]);
check(!JSON.stringify(status).match(/K-Way|secret-feed|f{64}|SpartooBot/), "status shows counts, not names, addresses or secrets");
equal(await m.handleEngineStatusRequest(new Request("https://worker/x"), env), null);
equal((await m.readEngineStatus({...env, MARE_MARKETPLACE_DB: undefined})).error, "engine_db_missing");

// ---- the reader cannot write ----------------------------------------------------------------------------------------------------
await rejects(m.createEngineShopify(env, deps).query("mutation X { a }"), /engine_shopify_read_only/);
check(seen.every(s => !/^(PUT|PATCH|DELETE)/.test(s)) && seen.filter(s => s.startsWith("POST")).every(s => /myshopify\.com\/admin\/api|\/reports$/.test(s)), "only Shopify queries and report requests are ever sent");

console.log(`marketplace engine: ${checks} checks passed`);
