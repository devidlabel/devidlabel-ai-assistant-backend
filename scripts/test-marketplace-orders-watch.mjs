import assert from "node:assert/strict";
import {build} from "esbuild";
import {memoryD1} from "./lib/d1-memory.mjs";

// Synthetic orders only: no network, no customer, no secret.
const built = await build({stdin: {contents: `
  export * from './src/marketplace-orders-sync.ts'; export * from './src/marketplace-orders-watch.ts'; export * from './src/marketplace-working-time.ts';
  export {ensureEngineSchema, readState} from './src/marketplace-engine-store.ts'; export {SPARTOO_WS_HOSTS, parseSpartooReturns} from './src/marketplace-spartoo.ts';`, resolveDir: process.cwd(), loader: "ts"},
  bundle: true, format: "esm", platform: "neutral", write: false, logLevel: "silent"});
const m = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));
let checks = 0;
const equal = (actual, expected, message) => {assert.deepEqual(actual, expected, message); checks++;};
const check = (value, message) => {assert(value, message); checks++;};
const rejects = async (promise, pattern, message) => {await assert.rejects(promise, pattern, message); checks++;};
const at = iso => Date.parse(iso);

// ---- working time -------------------------------------------------------------------------------------
equal([m.isWorkingDay(at("2026-12-23T12:00:00+01:00")), m.isWorkingDay(at("2026-12-25T12:00:00+01:00")), m.isWorkingDay(at("2026-12-26T12:00:00+01:00")), m.isWorkingDay(at("2026-12-27T12:00:00+01:00")), m.isWorkingDay(at("2026-12-28T12:00:00+01:00"))], [true, false, false, false, true]);
equal(m.workingHours(at("2026-12-23T10:00:00+01:00"), at("2026-12-24T10:00:00+01:00")), 24);
equal(m.workingHours(at("2026-12-24T12:00:00+01:00"), at("2026-12-28T12:00:00+01:00")), 24, "Christmas and the weekend do not count");
equal(m.workingHours(at("2026-12-28T12:00:00+01:00"), at("2026-12-24T12:00:00+01:00")), 0);

// ---- Shopify order -> stored row -------------------------------------------------------------------------
const NOW = at("2026-12-23T15:00:00Z");
const node = (n, over = {}) => ({
  id: `gid://shopify/Order/${n}`, name: `#${n}`, createdAt: "2026-12-21T09:00:00Z", updatedAt: "2026-12-21T10:00:00Z", cancelledAt: null, sourceName: "amazon", tags: ["Amazon IT", "packlink_pending"],
  displayFinancialStatus: "PAID", displayFulfillmentStatus: "FULFILLED", customAttributes: [{key: "Amazon Order ID", value: `403-${n}`}], totalPriceSet: {shopMoney: {amount: "97.9"}},
  totalRefundedSet: {shopMoney: {amount: "0.0"}}, shippingAddress: {countryCodeV2: "IT"}, refunds: [], lineItems: {nodes: [{sku: "AB_1", quantity: 1, variant: {id: "gid://shopify/ProductVariant/1"}}]},
  fulfillments: [{status: "SUCCESS", createdAt: "2026-12-21T11:00:00Z", displayStatus: "IN_TRANSIT", inTransitAt: "2026-12-21T20:00:00Z", deliveredAt: null, trackingInfo: [{company: "brt", number: "179000"}]}], ...over,
});
const stored = m.shopOrderRow(node(1));
equal([stored.market, stored.channel_order_id, stored.carrier, stored.tracking, stored.parcel, stored.units, stored.unlinked_lines, stored.total], ["IT", "403-1", "brt", "179000", "IN_TRANSIT", 1, 0, 97.9]);
equal(m.shopOrderRow(node(2, {sourceName: "spartoo", tags: ["packlink_pending"], customAttributes: [{key: "Spartoo Order ID", value: "2000"}], shippingAddress: {countryCodeV2: "FR"}})).market, "FR", "Spartoo has no market tag: the country");
equal(m.shopOrderRow(node(3, {fulfillments: [{status: "CANCELLED", createdAt: "2026-12-22T00:00:00Z", displayStatus: "CANCELED", inTransitAt: null, deliveredAt: null, trackingInfo: [{company: "x", number: "1"}]}, ...node(3).fulfillments]})).tracking, "179000", "a cancelled parcel does not hide the good one");
equal(m.shopOrderRow(node(4, {fulfillments: [], lineItems: {nodes: [{sku: null, quantity: 1, variant: null}]}})).unlinked_lines, 1);
check(!/name|address|email|phone/i.test(Object.keys(stored).filter(k => k !== "name").join()), "no personal fields");

// ---- incremental read ---------------------------------------------------------------------------------------
const db = memoryD1();
await m.ensureEngineSchema(db);
let shop = [node(10), node(11), node(12, {updatedAt: "2026-12-22T10:00:00Z"}), node(13, {sourceName: "web"})];
const asked = [];
const query = async (_document, variables) => {
  asked.push(variables.query);
  const from = variables.after ? Number(variables.after) : 0, page = shop.slice(from, from + 2);
  return {orders: {pageInfo: {hasNextPage: from + 2 < shop.length, endCursor: String(from + 2)}, nodes: page}};
};
equal(await m.syncShopOrders(db, query, () => NOW, NOW + 60_000), {read: 3, complete: true}, "web orders are ignored");
check(asked[0].includes("2026-11-08") && asked[0].includes("source_name:spartoo"), "first read: 45 days");
equal((await m.readState(db, "shop_orders")).updated_at, at("2026-12-22T10:00:00Z"));
shop = [node(12, {updatedAt: "2026-12-23T09:00:00Z", fulfillments: [{...node(12).fulfillments[0], displayStatus: "DELIVERED", deliveredAt: "2026-12-23T09:00:00Z"}]})];
await m.syncShopOrders(db, query, () => NOW, NOW + 60_000);
check(asked.at(-1).includes("2026-12-22T09:50:00.000Z"), "then only what changed, with ten minutes of overlap");
equal(db.raw.prepare("SELECT parcel, delivered_at FROM shop_orders WHERE name = '#12'").get().parcel, "DELIVERED");

// ---- the carrier page of each parcel ---------------------------------------------------------------------------
equal([
  m.parcelLink("https://www.dhl.com/it-it/home/tracking.html?tracking-id=JD0146000", "JD0146000"), m.parcelLink("https://carrier.example/t/ab123456", "AB123456"),
  m.parcelLink("https://services.brt.it/it/tracking?CD=%5Btracking%5D", "179283134389745"), m.parcelLink("http://carrier.example/t/AB123456", "AB123456"), m.parcelLink("javascript:alert(1)//AB123456", "AB123456"),
  m.parcelLink("https://carrier.example/t/AB123456 <x>", "AB123456"), m.parcelLink("https://carrier.example/t/1", "1"), m.parcelLink(null, "AB123456"), m.parcelLink("https://carrier.example/t/AB123456", null),
], ["https://www.dhl.com/it-it/home/tracking.html?tracking-id=JD0146000", "https://carrier.example/t/ab123456", null, null, null, null, null, null, null], "only a complete page about this very parcel");
const parcel = (company, number, url, over = {}) => ({...node(1).fulfillments[0], trackingInfo: [{company, number, url}], ...over});
const pageOf = n => db.raw.prepare("SELECT url FROM shop_parcel_links WHERE order_id = ?1").get(`gid://shopify/Order/${n}`)?.url ?? null;
shop = [
  node(20, {updatedAt: "2026-12-23T10:00:00Z", fulfillments: [parcel("Colissimo", "6A12345678901", "https://www.laposte.fr/outils/suivre-vos-envois?code=6A12345678901")]}),
  node(21, {updatedAt: "2026-12-23T10:00:00Z", fulfillments: [parcel("brt", "179000000000001", "https://services.brt.it/it/tracking?CD=%5Btracking%5D")]}),
  node(22, {updatedAt: "2026-12-23T10:00:00Z", fulfillments: [parcel("x", "OLD0000001", "https://carrier.example/OLD0000001", {status: "CANCELLED", createdAt: "2026-12-23T00:00:00Z"}), parcel("DPD", "NEW0000001", "https://carrier.example/NEW0000001")]}),
  node(23, {updatedAt: "2026-12-23T10:00:00Z", sourceName: "web", fulfillments: [parcel("DPD", "WEB0000001", "https://carrier.example/WEB0000001")]}),
];
await m.syncShopOrders(db, query, () => NOW, NOW + 60_000);
equal([pageOf(20), pageOf(21), pageOf(22), pageOf(23)], ["https://www.laposte.fr/outils/suivre-vos-envois?code=6A12345678901", null, "https://carrier.example/NEW0000001", null], "marketplace orders only, latest good parcel only, half-written pages left out");
shop = [node(20, {updatedAt: "2026-12-23T11:00:00Z", fulfillments: [parcel("DHL", "JD0146000009", "https://www.dhl.com/it-it/home/tracking.html?tracking-id=JD0146000009")]})];
await m.syncShopOrders(db, query, () => NOW, NOW + 60_000);
equal(pageOf(20), "https://www.dhl.com/it-it/home/tracking.html?tracking-id=JD0146000009", "a parcel sent again with another carrier");

// ---- Spartoo: four hosts ---------------------------------------------------------------------------------------
const PARTNER = "partner-fixture-1234";
const order = (id, status) => `<order><orders_id>${id}</orders_id><orders_status_id>${status}</orders_status_id><orders_status_name>stato</orders_status_name><date_purchased>2026-12-20 10:00:00</date_purchased><last_modified>2026-12-21 10:00:00</last_modified><order_total>99.5</order_total><customers><name>MAI</name></customers><delivery><delivery_name>MAI LEGGERE</delivery_name><delivery_country>FR</delivery_country></delivery><products><product><products_reference>101</products_reference><products_size_reference>1010</products_size_reference><products_size>M</products_size><products_qty>1</products_qty><products_price_unit>99.5</products_price_unit></product></products></order>`;
const calls = [];
let down = new Set(["sws.spartoo.es"]);
const fetchImpl = async (input, init) => {
  const url = new URL(String(input)), body = new URLSearchParams(String(init.body));
  calls.push({host: url.hostname, path: url.pathname, body: Object.fromEntries(body), redirect: init.redirect});
  if (down.has(url.hostname)) return new Response("no", {status: 500});
  const own = {"sws.spartoo.it": [["900", 3]], "sws.spartoo.com": [["901", 2], ["902", 3]], "sws.spartoo.de": []}[url.hostname];
  return new Response(`<?xml version="1.0"?><root><errors/><orders>${own.map(o => order(...o)).join("")}</orders></root>`);
};
const env = {SPARTOO_PARTNER_ID: PARTNER};
let result = await m.syncSpartooOrders(db, env, fetchImpl, () => NOW);
equal([result.IT.orders, result.FR.orders, result.DE.orders, result.ES.error], [1, 2, 0, "spartoo_orders_unparsed"].map((v, i) => i === 3 ? result.ES.error : v));
check(typeof result.ES.error === "string", "one country down does not hide the others");
equal(calls.map(c => c.host), ["sws.spartoo.it", "sws.spartoo.com", "sws.spartoo.es", "sws.spartoo.de"]);
equal([calls[0].body.partenaire, calls[0].body.partner], [PARTNER, undefined], "Italy: as verified live");
equal([calls[1].body.partenaire, calls[1].body.partner], [PARTNER, PARTNER], "abroad: both spellings");
check(calls.every(c => c.path === "/mp/xml_export_orders.php" && c.redirect === "manual"), "read service only");
const saved = db.raw.prepare("SELECT order_id, market, status, total, country, units, lines FROM channel_orders ORDER BY order_id").all().map(r => ({...r}));
equal(saved.map(r => [r.order_id, r.market, r.status]), [["900", "IT", "3"], ["901", "FR", "2"], ["902", "FR", "3"]]);
check(!JSON.stringify(saved).includes("MAI") && !JSON.stringify(db.raw.prepare("SELECT * FROM channel_orders").all()).includes(PARTNER), "no customer, no credential stored");
down = new Set(["sws.spartoo.it", "sws.spartoo.com", "sws.spartoo.es", "sws.spartoo.de"]);
await rejects(m.syncSpartooOrders(db, env, fetchImpl, () => NOW), /spartoo_orders_all_hosts_failed/);
await rejects(m.syncSpartooOrders(db, {}, fetchImpl, () => NOW), /spartoo_partner_id_missing/);

// ---- Spartoo returns ------------------------------------------------------------------------------------------------
const returnXml = (id, orderId, status, date = "2026-12-05 21:48:00") => `<return><return_id>${id}</return_id><return_date>${date}</return_date><return_status_name><![CDATA[In attesa di ricevimento]]></return_status_name><return_status>${status}</return_status><return_reason><![CDATA[Troppo largo]]></return_reason><order>${orderId}</order><product><products_reference><![CDATA[115]]></products_reference><products_name><![CDATA[Zaino]]></products_name><products_spartoo>123</products_spartoo><products_size>M</products_size></product></return>`;
equal(m.parseSpartooReturns(`<root><returns>${returnXml("ABHDEJIH", "2000051--776994848", 2)}</returns><errors><error><id>1</id><description>ok</description></error></errors><statut><id>4</id><description>x</description></statut></root>`), {code: 1, returns: [{id: "ABHDEJIH", order_id: "2000051776994848", status_id: 2, status_name: "In attesa di ricevimento", created_at_iso: "2026-12-05T20:48:00.000Z", reason: "Troppo largo", reference: "115", name: "Zaino", size: "M"}]}, "the documented good answer: error 1 means no error, <statut> is the filter, the order number loses its dashes");
equal(m.parseSpartooReturns("<root><returns><return><return_id></return_id><errors><error><id>-3</id></error></errors></return></returns><statut><id>3</id></statut></root>"), {code: -3, returns: []}, "the documented bad answer: the error is inside an entry");
equal([m.parseSpartooReturns("<root><errors/><returns/></root>").code, m.parseSpartooReturns("<root><statut><id>-429</id></statut></root>").code, m.parseSpartooReturns("<root/>").code], [1, -429, null]);
const returnCalls = []; const listed = [["R1", "2000051--776994848", 2], ["R2", "901", 5], ["R3", "902", 2]]; let sites = {"sws.spartoo.it": listed, "sws.spartoo.com": listed, "sws.spartoo.es": listed, "sws.spartoo.de": listed}, refuseDates = false;
const returnsFetch = async (input, init) => {
  const url = new URL(String(input)), body = Object.fromEntries(new URLSearchParams(String(init.body)));
  returnCalls.push({host: url.hostname, path: url.pathname, date: body.date});
  if (!sites[url.hostname]) return new Response("no", {status: 500});
  if (refuseDates && !/^\d+$/.test(body.date)) return new Response("<root><errors><error><id>-3</id></error></errors></root>");
  return new Response(`<?xml version="1.0"?><root><errors/><returns>${sites[url.hostname].map(r => returnXml(...r)).join("")}</returns></root>`);
};
equal(await m.syncSpartooReturns(db, env, returnsFetch, () => NOW), {returns: 3, statuses: {"2 In attesa di ricevimento": 2, "5 In attesa di ricevimento": 1}, site: "IT", date_format: "date"});
equal(returnCalls, [{host: "sws.spartoo.it", path: "/mp/xml_export_returns.php", date: "2026-08-25:17:00:00"}], "one site has them all: one call, read service only, four months back");
const savedReturn = id => ({...db.raw.prepare("SELECT order_id, market, status, status_at, first_seen, seen_at FROM spartoo_returns WHERE return_id = ?1").get(id)});
equal(savedReturn("R1"), {order_id: "2000051776994848", market: "IT", status: 2, status_at: NOW, first_seen: NOW, seen_at: NOW});
sites = {...sites, "sws.spartoo.it": undefined, "sws.spartoo.com": [["R1", "2000051--776994848", 5], ["R2", "901", 5]]}; refuseDates = true; returnCalls.length = 0;
let read = await m.syncSpartooReturns(db, env, returnsFetch, () => NOW + 9000);
equal([read.site, read.returns, read.date_format, typeof read.refused.IT], ["FR", 2, "seconds", "string"], "the next site when one is down");
equal(returnCalls.map(c => [c.host, c.date]), [["sws.spartoo.it", "2026-08-25:17:00:09"], ["sws.spartoo.com", "2026-08-25:17:00:09"], ["sws.spartoo.com", String(Math.floor((NOW + 9000) / 1000) - 120 * 86_400)]], "the other date format is tried when the first is refused");
equal([savedReturn("R1").status_at, savedReturn("R2").status_at, savedReturn("R2").seen_at, savedReturn("R3").seen_at], [NOW + 9000, NOW, NOW + 9000, NOW], "the time of the state moves only with the state");
check(!JSON.stringify(db.raw.prepare("SELECT * FROM spartoo_returns").all()).includes(PARTNER));
sites = {};
await rejects(m.syncSpartooReturns(db, env, returnsFetch, () => NOW), /spartoo_returns_all_hosts_failed/);
await rejects(m.syncSpartooReturns(db, {}, returnsFetch, () => NOW), /spartoo_partner_id_missing/);

// ---- Amazon -------------------------------------------------------------------------------------------------------
let asked2;
const amazonRead = async input => { asked2 = input; return {orders: [{order_id: "403-10", marketplace_id: "APJ6JRA9NG5V4", created_at: "2026-12-21T09:00:00Z", last_updated_at: "2026-12-21T12:00:00Z", fulfillment_status: "SHIPPED", items: [{seller_sku: "AB_1", asin: "B0", quantity_ordered: 1}]}, {order_id: "403-99", marketplace_id: "A13V1IB3VIYZZH", created_at: "2026-12-22T09:00:00Z", last_updated_at: "2026-12-22T09:00:00Z", fulfillment_status: "UNSHIPPED", items: []}]}; };
result = await m.syncAmazonOrders(db, {}, () => NOW, 5, amazonRead);
equal(result, {orders: 2, statuses: {"IT SHIPPED": 1, "FR UNSHIPPED": 1}});
equal([asked2.last_updated_after, asked2.last_updated_before], ["2026-12-18T14:56:00.000Z", "2026-12-23T14:56:00.000Z"]);

// ---- rules ----------------------------------------------------------------------------------------------------------
const row = (n, over = {}) => ({...m.shopOrderRow(node(n)), ...over});
const kinds = (shopRows, channelRows = [], now = NOW) => m.orderAlerts(shopRows, channelRows, now).map(a => `${a.kind}/${a.severity}`);
equal(kinds([row(1)]), [], "a normal order is silent");
equal(kinds([row(1, {shipped_at: null, created_at: at("2026-12-22T09:00:00Z")})]), ["order_not_shipped/medium"]);
equal(kinds([row(1, {shipped_at: null, created_at: at("2026-12-21T09:00:00Z")})]), ["order_not_shipped/high"]);
equal(kinds([row(1, {shipped_at: null, created_at: at("2026-12-21T09:00:00Z"), cancelled_at: 1})]).filter(k => !k.startsWith("cancellations")), []);
equal(kinds([row(1, {shipped_at: null, created_at: NOW - 3_600_000, unlinked_lines: 1})]), ["order_not_linked/high"], "sold on Amazon without a Shopify product: at once");
equal(kinds([row(1, {parcel: "READY_FOR_PICKUP", in_transit_at: null, shipped_at: at("2026-12-18T11:00:00Z")})]), ["parcel_never_taken/high"]);
equal(kinds([row(1, {parcel: "READY_FOR_PICKUP", in_transit_at: null, shipped_at: at("2026-12-22T17:00:00Z")})]), [], "yesterday's label is normal");
equal(kinds([row(1, {parcel: "FULFILLED", in_transit_at: null, shipped_at: at("2026-12-10T11:00:00Z")})]), [], "a carrier Shopify does not follow is not an alarm");
equal(kinds([row(1, {in_transit_at: at("2026-12-15T20:00:00Z")})]), ["parcel_late/medium"]);
equal(kinds([row(1, {in_transit_at: at("2026-12-15T20:00:00Z"), country: "FR"})]), [], "abroad takes longer");
equal(kinds([row(1, {in_transit_at: at("2026-12-01T20:00:00Z"), country: "FR"})]), ["parcel_late/high"]);
equal(kinds([row(1, {in_transit_at: at("2026-12-01T20:00:00Z"), refunded: 97.9, refunded_at: at("2026-12-20T00:00:00Z")})]), [], "already refunded: nothing to chase");
equal(kinds([row(1, {parcel: "NOT_DELIVERED"})]), ["parcel_problem/medium"]);
const twice = m.orderAlerts([row(1, {parcel: "NOT_DELIVERED", delivered_at: at("2026-12-09T10:57:00Z"), in_transit_at: at("2026-12-07T13:56:00Z")})], [], NOW);
equal(twice.map(a => a.kind), ["parcel_problem"], "marked as delivered, then impossible to deliver: still a problem, and not also late");
check(twice[0].title.includes("dopo averla segnata come consegnata"));
equal(kinds([row(1, {parcel: "DELIVERED", delivered_at: at("2026-12-22T14:32:00Z"), refunded: 50, refunded_at: at("2026-12-22T10:29:00Z")})]), ["refunded_then_delivered/medium"]);
equal(kinds([row(1, {parcel: "DELIVERED", delivered_at: at("2026-12-20T14:32:00Z"), refunded: 50, refunded_at: at("2026-12-22T10:29:00Z")})]), [], "refund after delivery is a return");
const chan = (over = {}) => ({provider: "amazon", market: "IT", order_id: "403-1", status: "SHIPPED", created_at: at("2026-12-21T09:00:00Z"), total: null, first_seen: 0, ...over});
equal(kinds([row(1)], [chan()]), []);
equal(kinds([], [chan()]), ["order_not_in_shopify/high"]);
equal(kinds([], [chan({status: "PENDING"}), chan({status: "CANCELLED"}), chan({created_at: NOW - 3_600_000}), chan({provider: "spartoo", status: "41"})]), [], "not paid yet, cancelled or just born");
equal(kinds([row(1, {shipped_at: null, in_transit_at: null, delivered_at: null})], [chan({status: "CANCELLED"})]).filter(k => k.startsWith("cancelled")), ["cancelled_still_open/high"]);
equal(m.orderAlerts([row(1, {shipped_at: null, in_transit_at: null, delivered_at: null})], [chan({status: "CANCELLED"})], NOW).find(a => a.kind === "cancelled_still_open").title, "#1: annullato su Amazon ma ancora aperto in Shopify, non spedirlo");
equal(kinds([row(1, {cancelled_at: NOW})], [chan({status: "CANCELLED"})]).filter(k => k.startsWith("cancelled_")), [], "cancelled on both sides");
equal(kinds([row(1)], [chan({status: "UNSHIPPED"})]), ["tracking_not_on_channel/high"]);
equal(kinds([row(1, {shipped_at: NOW - 3 * 3_600_000, in_transit_at: null})], [chan({status: "UNSHIPPED"})]), [], "the writer sends tracking after some hours");
equal(kinds([row(1, {source: "spartoo", channel_order_id: "901"})], [chan({provider: "spartoo", order_id: "901", status: "2", market: "FR"})]), ["tracking_not_on_channel/high"]);
const spartoo901 = () => chan({provider: "spartoo", order_id: "901", market: "FR", status: "3"});
equal(kinds([row(1, {source: "spartoo", channel_order_id: "901"}), row(2, {source: "spartoo", channel_order_id: "901"})], [spartoo901()]).filter(k => k.startsWith("order_")), ["order_duplicated/high"], "the same marketplace order twice in the shop");
equal(kinds([row(1, {source: "spartoo", channel_order_id: "901"}), row(2, {source: "spartoo", channel_order_id: "901", cancelled_at: 1})], [spartoo901()]).filter(k => k === "order_duplicated/high"), [], "the extra one already cancelled");
const spartooRow = (over = {}) => row(1, {source: "spartoo", channel_order_id: "901", ...over}), spartooState = (status, over = {}) => chan({provider: "spartoo", order_id: "901", market: "FR", status, ...over});
for (const status of ["45", "47", "48"]) equal(kinds([spartooRow()], [spartooState(status)]), ["refund_not_in_shopify/high"], "Spartoo has paid the customer back for a parcel lost or not delivered");
equal([kinds([spartooRow({refunded: 97.9, refunded_at: NOW})], [spartooState("48")]), kinds([spartooRow({cancelled_at: 1})], [spartooState("45")]), kinds([spartooRow()], [spartooState("3")])], [[], [], []], "registered, cancelled or simply shipped");
const back = (over = {}) => ({return_id: "ABC", order_id: "901", market: "FR", status: 2, status_name: "x", product: "Zaino", size: "M", created_at: at("2026-12-10T10:00:00Z"), status_at: at("2026-12-10T10:00:00Z"), ...over});
const returnKinds = (r, shopRow = spartooRow()) => m.returnAlerts([back(r)], [shopRow], NOW).map(a => `${a.kind}/${a.severity}`);
equal(returnKinds({}), [], "two weeks on the road are normal");
equal([returnKinds({created_at: at("2026-11-28T10:00:00Z")}), returnKinds({created_at: at("2026-11-01T10:00:00Z")})], [["return_not_arrived/medium"], ["return_not_arrived/high"]]);
for (const status of [4, 5, 7]) equal(returnKinds({status}), ["return_not_refunded/high"]);
equal([returnKinds({status: 5}, spartooRow({refunded: 92.9})), returnKinds({status: 5, status_at: NOW - 3_600_000}), returnKinds({status: 3}), returnKinds({status: 14}), returnKinds({status: 5}, spartooRow({cancelled_at: 1})), returnKinds({status: 5}, spartooRow({channel_order_id: "other"}))], [[], [], [], [], [], []], "registered, closed today, refused, waiting for the label, cancelled, or an order we do not hold");
const week = Array.from({length: 30}, (_, i) => row(100 + i));
equal(kinds([...week, row(200, {cancelled_at: 1})]), ["cancellations_high/high"], "1 of 31 is over 2.5%");
equal(kinds(week), []);

// ---- saved, reopened, closed ----------------------------------------------------------------------------------------------
db.raw.exec("DELETE FROM shop_orders; DELETE FROM channel_orders");
shop = [node(20, {fulfillments: [{...node(20).fulfillments[0], displayStatus: "READY_FOR_PICKUP", inTransitAt: null, createdAt: "2026-12-17T10:00:00Z"}]})];
db.raw.exec("DELETE FROM engine_state");
await m.syncShopOrders(db, query, () => NOW, NOW + 60_000);
result = await m.watchOrders(db, NOW, {amazon: true, spartoo: true});
equal([result.alerts, result.open, result.opened], [{parcel_never_taken: 1}, 1, 1]);
const alert = {...db.raw.prepare("SELECT kind, severity, title, detail FROM alerts").get()};
equal([alert.kind, alert.severity, JSON.parse(alert.detail).order, JSON.parse(alert.detail).tracking], ["parcel_never_taken", "high", "#20", "179000"]);
shop = [node(20, {updatedAt: "2026-12-23T14:00:00Z"})];
await m.syncShopOrders(db, query, () => NOW, NOW + 60_000);
await m.watchOrders(db, NOW + 1000, {amazon: true, spartoo: true});
equal(db.raw.prepare("SELECT COUNT(*) AS n FROM alerts WHERE resolved_at IS NULL").get().n, 0, "closed by itself when the parcel moves");
await m.syncAmazonOrders(db, {}, () => NOW, 5, amazonRead);
equal((await m.watchOrders(db, NOW + 2000, {amazon: false, spartoo: true})).alerts, {}, "without a fresh list from Amazon nothing is said about Amazon");
equal((await m.watchOrders(db, NOW + 3000, {amazon: true, spartoo: true})).alerts, {order_not_in_shopify: 2});

console.log(`marketplace orders watch: ${checks} checks passed`);
