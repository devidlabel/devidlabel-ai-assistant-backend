import assert from "node:assert/strict";
import {build} from "esbuild";
import {memoryD1} from "./lib/d1-memory.mjs";

// Writers of the marketplace engine: closed by default, and exact when open. Synthetic orders and customers, no network.
const built = await build({stdin: {contents: `
  export * from './src/marketplace-spartoo-import.ts'; export * from './src/marketplace-spartoo-stock.ts'; export * from './src/marketplace-amazon-offers.ts'; export {offersPlan} from './src/marketplace-amazon-rules.ts'; export * from './src/marketplace-amazon-diagnosis.ts'; export * from './src/marketplace-amazon-order-facts.ts'; export * from './src/marketplace-amazon-import.ts'; export * from './src/marketplace-amazon-new-offers.ts'; export {storeListings} from './src/marketplace-amazon-shadow.ts'; export {businessInvoiceAlerts} from './src/marketplace-orders-watch.ts'; export * from './src/marketplace-tracking-links.ts';
  export {ensureEngineSchema} from './src/marketplace-engine-store.ts'; export {createShopifyOrder, cancelShopifyOrder, updateShopifyTracking, marketplaceOrderFinder} from './src/marketplace-engine-shopify.ts';`, resolveDir: process.cwd(), loader: "ts"},
  bundle: true, format: "esm", platform: "neutral", write: false, logLevel: "silent",
  plugins: [{name: "no-index", setup(b) { b.onResolve({filter: /\/index\.js$/}, () => ({path: "index", namespace: "fixture"})); b.onLoad({filter: /.*/, namespace: "fixture"}, () => ({contents: "export async function getShopifyAdminAccessToken(){ return 'fixture-token'; }"})); }}]});
const m = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));
let checks = 0;
const equal = (actual, expected, message) => {assert.deepEqual(actual, expected, message); checks++;};
const check = (value, message) => {assert(value, message); checks++;};
const NOW = Date.parse("2026-12-23T15:00:00Z");
// Cloudflare refuses fetch when it is called as a property of another object: every network double checks it.
const strict = f => function (...args) { if (this !== undefined) throw new TypeError("Illegal invocation"); return f(...args); };
const newDb = async () => { const db = memoryD1(); await m.ensureEngineSchema(db); return db; };
const flows = (modes, off = [], canary = {}) => ({SPARTOO_PARTNER_ID: "partner-fixture-1234", AMAZON_SP_API_SELLER_ID: "A1SELLERFIXTURE", MARKETPLACE_CUTOVER_MODES: JSON.stringify(modes), MARKETPLACE_CHANNABLE_DISABLED: JSON.stringify(off), MARKETPLACE_CANARY_KEYS: JSON.stringify(canary)});

// ======== The order already in the shop, whoever created it ===========================================================
const shopAsked = [];
const shopQuery = pages => async (document, variables) => {
  shopAsked.push([document.match(/query (\w+)/)[1], variables.query, variables.after ?? null]);
  if (document.includes("FindMarketplaceOrder")) return {orders: {nodes: variables.query === "source_identifier:'OURS1'" ? [{id: "o1", name: "#1"}] : []}};
  const page = pages(variables.after);
  return {orders: {pageInfo: {hasNextPage: !!page.next, endCursor: page.next ?? null}, nodes: page.nodes}};
};
const channableNode = (n, key, value) => ({id: "gid://shopify/Order/" + n, name: "#" + n, customAttributes: [{key, value}]});
let find = m.marketplaceOrderFinder(shopQuery(after => after ? {nodes: [channableNode(7, "Amazon Order ID", "408-7")]} : {nodes: [channableNode(5, "Spartoo Order ID", " 2000X "), channableNode(6, "Note", "408-9")], next: "p2"}), () => NOW);
equal(await find("OURS1"), {id: "o1", name: "#1"});
equal(shopAsked.length, 1, "our own order is found by its source identifier, nothing else is read");
equal(await find("2000X"), {id: "gid://shopify/Order/5", name: "#5"}, "an order Channable created carries the id only as an attribute");
equal(await find("408-7"), {id: "gid://shopify/Order/7", name: "#7"});
equal(await find("408-9"), null);
equal(shopAsked.filter(a => a[0] === "RecentMarketplaceOrders").map(a => a[2]), [null, "p2"], "the recent orders are read once, page by page");
equal(shopAsked.find(a => a[0] === "RecentMarketplaceOrders")[1], "(source_name:amazon OR source_name:spartoo) AND created_at:>='2026-12-03T15:00:00.000Z'");
find = m.marketplaceOrderFinder(shopQuery(() => ({nodes: [], next: "more"})), () => NOW);
await assert.rejects(find("2000Z"), /shopify_recent_orders_incomplete/); checks++;

// ======== Spartoo orders ============================================================================================
const order = (id, over = {}) => {
  const o = {status: 11, total: "104.90", shipping: "5.00", price: "99.90", variant: "54794701930837", qty: 1, country: "France", state: "", relay: "", ...over};
  return `<order><orders_id>${id}</orders_id><customers><customers_firstname><![CDATA[Zoé]]></customers_firstname><customers_lastname>PERSONA</customers_lastname><customers_street_address>1 rue Finta</customers_street_address><customers_city>Lyon</customers_city><customers_postcode>69001</customers_postcode><customers_country>${o.country}</customers_country><customers_email_address>zoe@example.test</customers_email_address><customers_telephone>+33600000000</customers_telephone></customers>
  <delivery><delivery_firstname>Zoé</delivery_firstname><delivery_lastname>PERSONA</delivery_lastname>${o.relay || `<delivery_suburb>2e étage</delivery_suburb><delivery_street_address>1 rue Finta</delivery_street_address><delivery_city>Lyon</delivery_city><delivery_postcode>69001</delivery_postcode><delivery_state>${o.state}</delivery_state><delivery_country>${o.country}</delivery_country>`}</delivery>
  <shipping_price>${o.shipping}</shipping_price><shipping_name>Fedex</shipping_name><order_total>${o.total}</order_total><orders_status_name>x</orders_status_name><orders_status_id>${o.status}</orders_status_id><date_purchased>2026-12-23 12:00:00</date_purchased><last_modified>2026-12-23 12:00:00</last_modified>
  <products><product><products_reference>11549353476437</products_reference><products_name>M</products_name><products_qty>${o.qty}</products_qty><products_size>L</products_size><products_size_reference>${o.variant}</products_size_reference><products_price_unit>120.00</products_price_unit><products_price_unit_with_reduce>${o.price}</products_price_unit_with_reduce></product></products></order>`;
};
const answer = orders => `<?xml version="1.0"?><root><errors/><orders>${orders.join("")}</orders></root>`;
const known = new Set(["54794701930837"]);

// ---- the order we would create ------------------------------------------------------------------------------------
let plan = m.planShopifyOrder(answer([order("2000A")]), "2000A", known);
check(plan.ok);
equal(plan.input.options, {inventoryBehaviour: "DECREMENT_OBEYING_POLICY", sendReceipt: false, sendFulfillmentReceipt: false}, "takes the stock down and writes to nobody");
const {shippingAddress, billingAddress, customer, email, ...rest} = plan.input.order;
equal(rest, {
  currency: "EUR", sourceName: "spartoo", sourceIdentifier: "2000A", taxesIncluded: true, financialStatus: "PAID", tags: ["packlink_pending"], buyerAcceptsMarketing: false,
  customAttributes: [{key: "Spartoo Order ID", value: "2000A"}], note: "Spartoo order id: 2000A",
  lineItems: [{variantId: "gid://shopify/ProductVariant/54794701930837", quantity: 1, priceSet: {shopMoney: {amount: "99.90", currencyCode: "EUR"}}, requiresShipping: true}],
  shippingLines: [{title: "Fedex", code: "Shipment Spartoo", source: "spartoo", priceSet: {shopMoney: {amount: "5.00", currencyCode: "EUR"}}}],
  transactions: [{kind: "SALE", status: "SUCCESS", gateway: "spartoo", amountSet: {shopMoney: {amount: "104.90", currencyCode: "EUR"}}}],
}, "same shape as the orders Channable creates today");
equal(shippingAddress, {firstName: "Zoé", lastName: "PERSONA", phone: "+33600000000", company: undefined, address1: "1 rue Finta", address2: "2e étage", city: "Lyon", zip: "69001", countryCode: "FR"});
equal([billingAddress.countryCode, email, customer.toUpsert.email], ["FR", "zoe@example.test", "zoe@example.test"]);
const refused = (over, id = "X") => m.planShopifyOrder(answer([order(id, over)]), id, known).reason;
equal(refused({total: "200.00"}), "total_does_not_add_up");
equal(refused({variant: "999999999"}), "variant_unknown");
equal(refused({variant: ""}), "variant_unknown", "a parent code instead of the size is left to a person");
equal(refused({price: "0"}), "line_price_invalid");
equal(refused({country: "Atlantide"}), "delivery_address_incomplete");
equal(m.planShopifyOrder(answer([order("X")]), "Y", known).reason, "order_not_returned");
equal(m.planShopifyOrder(answer([order("X", {country: "Italia", state: "MO"})]), "X", known).input.order.shippingAddress.provinceCode, "MO");
equal(m.planShopifyOrder(answer([order("X", {country: "Italia", state: "Modena"})]), "X", known).input.order.shippingAddress.provinceCode, undefined, "a province in words is not guessed");
const relay = m.planShopifyOrder(answer([order("X", {relay: "<relay_info><relay_id>15</relay_id><relay_name>LE PAPYRUS</relay_name><relay_address>Bd Gambetta</relay_address><relay_city>Grenoble</relay_city><relay_postcode>38000</relay_postcode><relay_country_iso>FR</relay_country_iso></relay_info>"})]), "X", known).input.order.shippingAddress;
equal([relay.company, relay.address1, relay.city, relay.zip, relay.countryCode], ["LE PAPYRUS", "Bd Gambetta", "Grenoble", "38000", "FR"]);
equal(["France", "Italia", "España", "Deutschland", "Österreich", "Pays-Bas", "Belgique", "FR", "Nowhere", ""].map(m.countryCode), ["FR", "IT", "ES", "DE", "AT", "NL", "BE", "FR", null, null]);

// ---- importing: closed, then open -------------------------------------------------------------------------------------
const seed = async (db, orders) => {
  await db.prepare("INSERT INTO variants (id, product_id, title, qty, product_updated_at, changed_at) VALUES ('gid://shopify/ProductVariant/54794701930837', 'gid://shopify/Product/11549353476437', 'L', 2, '', 0)").run();
  for (const [id, market, status] of orders) await db.prepare("INSERT INTO channel_orders (provider, order_id, market, status, created_at, first_seen, seen_at) VALUES ('spartoo', ?1, ?2, ?3, ?4, ?4, ?4)").bind(id, market, status, NOW - 3_600_000).run();
};
let calls, created, existing, failCreate, orders;
const spartoo = async (input, init) => {
  const url = new URL(String(input)), body = Object.fromEntries(new URLSearchParams(String(init.body)));
  calls.push({host: url.hostname, service: url.pathname.split("/").pop(), ...body, partner: undefined, partenaire: undefined});
  if (url.pathname.endsWith("xml_export_orders.php")) return new Response(answer(orders.filter(o => o[0] === body.oID).map(o => order(o[0], o[1]))));
  return new Response("<root><statut><id>1</id><description>ok</description></statut></root>");
};
const deps = {fetchImpl: strict(spartoo), now: () => NOW, createOrder: async input => { if (failCreate) throw new Error(failCreate); created.push(input); return {id: "gid://shopify/Order/" + created.length, name: "#" + (97000 + created.length)}; }, findOrder: async id => existing[id] ?? null};
const reset = () => { calls = []; created = []; existing = {}; failCreate = null; };
reset(); orders = [["2000A", {}], ["2000B", {status: 2}]];
let db = await newDb(); await seed(db, [["2000A", "FR", "11"], ["2000B", "IT", "2"], ["2000C", "FR", "3"]]);
let run = await m.importSpartooOrders(db, flows({}), deps);
equal([run.waiting, run.would_import, run.imported, calls, created], [2, 2, [], [], []], "Channable owns the flow: nothing read, nothing written");
run = await m.importSpartooOrders(db, flows({"spartoo:IT:order_import": "LIVE"}), deps);
equal([run.would_import, calls.length], [2, 0], "LIVE without the declaration that Channable is off is still closed");
run = await m.importSpartooOrders(db, flows({"spartoo:IT:order_import": "CANARY"}, [], {"spartoo:IT:order_import": ["2000A"]}), deps);
equal([run.would_import, run.imported, run.accepted, created.length], [1, ["#97001"], 1, 1], "one chosen order");
equal(calls.map(c => [c.host, c.service, c.oID, c.statut]), [["sws.spartoo.com", "xml_export_orders.php", "2000A", undefined], ["sws.spartoo.com", "xml_maj_orders.php", "2000A", "2"]], "on the site of its country, then accepted");
equal({...db.raw.prepare("SELECT state, attempts, shop_order_id FROM order_imports WHERE order_id = '2000A'").get()}, {state: "created", attempts: 1, shop_order_id: "gid://shopify/Order/1"});
check(!JSON.stringify([...db.raw.prepare("SELECT * FROM order_imports").all(), ...db.raw.prepare("SELECT * FROM channel_writes").all(), ...db.raw.prepare("SELECT * FROM channel_orders").all()]).match(/PERSONA|example\.test|rue Finta|\+33/), "no customer data stays in our database");

// The result may also come as <errors>1</errors>, the shape the live stock service was seen using.
const plain = strict(async (input, init) => { const reply = await spartoo(input, init); return String(input).endsWith("xml_maj_orders.php") ? new Response("<root><errors>1</errors></root>") : reply; });
const other = await newDb(); await seed(other, [["2000A", "FR", "11"]]); reset(); orders = [["2000A", {}], ["2000B", {status: 2}]];
const accepted = await m.importSpartooOrders(other, flows({"spartoo:IT:order_import": "LIVE"}, ["spartoo:IT:order_import"]), {...deps, fetchImpl: plain});
equal([accepted.imported.length, accepted.accepted], [1, 1]);

// ---- never twice ----------------------------------------------------------------------------------------------------------
const open = flows({"spartoo:IT:order_import": "LIVE", "spartoo:IT:tracking": "LIVE", "spartoo:IT:stock": "LIVE"}, ["spartoo:IT:order_import", "spartoo:IT:tracking", "spartoo:IT:stock"]);
reset();
run = await m.importSpartooOrders(db, open, deps);
equal([run.imported, run.refused, created.length], [["#97001"], {"2000A": "already_claimed_or_given_up"}, 1], "the first one is not created again even before Shopify's list is refreshed");
equal(calls.filter(c => c.service === "xml_maj_orders.php"), [], "2000B was already accepted");
db = await newDb(); await seed(db, [["2000A", "FR", "2"]]); reset(); failCreate = "shopify_status_502";
run = await m.importSpartooOrders(db, open, deps);
equal(run.refused, {"2000A": "shopify_status_502"});
failCreate = null; existing = {"2000A": {id: "gid://shopify/Order/77", name: "#96999"}};
run = await m.importSpartooOrders(db, open, deps);
equal([run.adopted, created.length], [["#96999"], 0], "the interrupted attempt had created it: adopted, not duplicated");
db = await newDb(); await seed(db, [["2000A", "FR", "2"]]); reset();
await db.prepare("INSERT INTO order_imports (provider, order_id, state, attempts, updated_at) VALUES ('spartoo', '2000A', 'creating', 1, ?1)").bind(NOW - 60_000).run();
equal((await m.importSpartooOrders(db, open, deps)).refused, {"2000A": "already_claimed_or_given_up"}, "another run is working on it");
db = await newDb(); await seed(db, [["2000A", "FR", "2"]]); reset(); failCreate = "Zoé PERSONA lives at 1 rue Finta";
for (let i = 0; i < 6; i++) run = await m.importSpartooOrders(db, open, deps);
equal({...db.raw.prepare("SELECT state, attempts, detail FROM order_imports").get()}, {state: "failed", attempts: 4, detail: "order_import_failed"}, "gives up after four attempts, and a message with personal data is not kept");
db = await newDb(); await seed(db, [["2000A", "FR", "2"]]); reset();
await db.prepare("INSERT INTO shop_orders (id, name, source, channel_order_id, created_at, updated_at, read_at) VALUES ('o1', '#1', 'spartoo', '2000A', 1, 1, 1)").run();
equal((await m.importSpartooOrders(db, open, deps)).waiting, 0, "already in Shopify, whoever created it");

// ---- creating in Shopify ---------------------------------------------------------------------------------------------------
let shopifyAnswer; const shopifyCalls = [];
const shop = {fetchImpl: strict(async (url, init) => { shopifyCalls.push([String(url), JSON.parse(init.body)]); return Response.json(shopifyAnswer); }), token: async () => "t"};
shopifyAnswer = {data: {orderCreate: {order: {id: "gid://shopify/Order/9", name: "#9"}, userErrors: []}}};
equal(await m.createShopifyOrder({SHOPIFY_SHOP_DOMAIN: "fixture.myshopify.com"}, plan.input, shop), {id: "gid://shopify/Order/9", name: "#9"});
check(shopifyCalls[0][1].query.includes("orderCreate(") && !/(orderUpdate|Delete|Cancel)/.test(shopifyCalls[0][1].query));
shopifyAnswer = {data: {orderCreate: {order: null, userErrors: [{field: ["order", "shippingAddress", "zip"], message: "69001 rue Finta is invalid"}]}}};
await assert.rejects(m.createShopifyOrder({SHOPIFY_SHOP_DOMAIN: "fixture.myshopify.com"}, plan.input, shop), e => e.message === "shopify_order_field:order_shippingaddress_zip"); checks++;
const orderSends = [];
const noCustomers = {token: async () => "t", fetchImpl: strict(async (url, init) => { const {variables} = JSON.parse(init.body); orderSends.push(variables.order);
  return Response.json(variables.order.customer ? {data: {orderCreate: null}, errors: [{message: "Access denied for orderCreate field. Required access: `write_customers`", extensions: {code: "ACCESS_DENIED"}}]} : {data: {orderCreate: {order: {id: "gid://shopify/Order/10", name: "#10"}, userErrors: []}}}); })};
equal(await m.createShopifyOrder({SHOPIFY_SHOP_DOMAIN: "fixture.myshopify.com"}, plan.input, noCustomers), {id: "gid://shopify/Order/10", name: "#10"}, "without write_customers the order still goes in");
equal([orderSends.length, "customer" in orderSends[1], orderSends[1].email], [2, false, plan.input.order.email]);
const denied = {token: async () => "t", fetchImpl: strict(async () => { orderSends.push(null); return Response.json({errors: [{message: "Access denied", extensions: {code: "ACCESS_DENIED"}}]}); })};
orderSends.length = 0;
await assert.rejects(m.createShopifyOrder({SHOPIFY_SHOP_DOMAIN: "fixture.myshopify.com"}, plan.input, denied), e => e.message === "shopify_order_refused:permission_missing"); checks++;
equal(orderSends.length, 2, "one retry, not more");

// ======== Spartoo tracking =====================================================================================================
db = await newDb(); await seed(db, [["T1", "FR", "2"], ["T2", "DE", "11"], ["T3", "FR", "3"], ["T4", "ES", "2"]]);
const ship = (id, name, extra = {}) => db.prepare("INSERT INTO shop_orders (id, name, source, channel_order_id, created_at, updated_at, shipped_at, tracking, carrier, cancelled_at, read_at) VALUES (?1, ?2, 'spartoo', ?1, 1, 1, ?3, ?4, ?5, ?6, 1)").bind(id, name, extra.shipped === undefined ? NOW : extra.shipped, extra.tracking ?? "179283134389745", extra.carrier ?? "brt", extra.cancelled ?? null).run();
await ship("T1", "#1"); await ship("T2", "#2", {tracking: "1Z2AVALI0012345678", carrier: "UPS"}); await ship("T3", "#3"); await ship("T4", "#4", {cancelled: 5});
reset();
let sent = await m.sendSpartooTracking(db, flows({}), deps);
equal([sent.waiting, sent.would_send, calls], [2, 2, []]);
sent = await m.sendSpartooTracking(db, open, deps);
equal([sent.sent.sort(), calls.map(c => [c.host, c.oID, c.statut, c.tracking_number])], [["#1", "#2"], [["sws.spartoo.com", "T1", "3", "179283134389745"], ["sws.spartoo.de", "T2", "2", undefined], ["sws.spartoo.de", "T2", "3", "1Z2AVALI0012345678"]]], "accepted first when needed; shipped or cancelled orders untouched");
equal((await m.sendSpartooTracking(db, open, deps)).waiting, 0);
equal([m.trackingLink("brt", "179283134389745"), m.trackingLink("FedExv2", "386262738331"), m.trackingLink("Altro", "179042134710473"), m.trackingLink("Poste", "X1")], ["https://services.brt.it/it/tracking?CD=179283134389745", "https://www.fedex.com/fedextrack/?trknbr=386262738331", "https://services.brt.it/it/tracking?CD=179042134710473", null]);
db.raw.exec("UPDATE channel_orders SET status = '2' WHERE order_id = 'T1'"); reset();
await m.sendSpartooTracking(db, {...open, SPARTOO_TRACKING_MODE: "url"}, deps);
equal(calls.at(-1).tracking_number, "https://services.brt.it/it/tracking?CD=179283134389745", "full address when the account works that way");
// Each order goes with the page of the carrier it was sent with, whatever the carrier set on the Spartoo account.
db = await newDb(); await seed(db, [["C1", "FR", "2"], ["C2", "DE", "2"], ["C3", "ES", "2"], ["C4", "FR", "2"], ["C5", "IT", "2"], ["C6", "FR", "2"], ["C7", "IT", "2"], ["C8", "IT", "2"], ["C9", "FR", "2"]]);
const page = (id, url) => db.prepare("INSERT INTO shop_parcel_links (order_id, url, at) VALUES (?1, ?2, 1)").bind(id, url).run();
await ship("C1", "#C1"); await ship("C2", "#C2", {tracking: "386262738331", carrier: "FedExv2"}); await ship("C3", "#C3", {tracking: "JD0146000009", carrier: "DHL Express"});
await ship("C4", "#C4", {tracking: "1Z2AVALI0012345678", carrier: "UPS"}); await ship("C5", "#C5", {tracking: "AB123456789", carrier: "GLS"});
await ship("C6", "#C6", {tracking: "6A12345678901", carrier: "Colissimo"}); await page("C6", "https://www.laposte.fr/outils/suivre-vos-envois?code=6A12345678901");
await ship("C7", "#C7", {tracking: "ZZ00000001", carrier: "Corriere nuovo"}); await page("C7", "https://carrier.example/another-parcel");
await ship("C8", "#C8", {tracking: "3UW1YZT146116", carrier: "Poste Italiane"}); await page("C8", "https://www.poste.it/cerca/index.html#/risultati-spedizioni/3UW1YZT146116");
await ship("C9", "#C9", {tracking: "LONG00000001", carrier: "Corriere nuovo"}); await page("C9", "https://carrier.example/LONG00000001?x=" + "a".repeat(200));
reset();
sent = await m.sendSpartooTracking(db, {...open, SPARTOO_TRACKING_MODE: "url"}, deps);
equal(Object.fromEntries(calls.filter(c => c.statut === "3").map(c => [c.oID, c.tracking_number])), {
  C1: "https://services.brt.it/it/tracking?CD=179283134389745", C2: "https://www.fedex.com/fedextrack/?trknbr=386262738331", C3: "https://www.dhl.com/it-it/home/tracking.html?tracking-id=JD0146000009",
  C4: "https://www.ups.com/track?tracknum=1Z2AVALI0012345678", C5: "https://gls-group.com/IT/it/servizi-online/ricerca-spedizioni?match=AB123456789",
  C6: "https://www.laposte.fr/outils/suivre-vos-envois?code=6A12345678901", C7: "ZZ00000001",
  C8: "https://www.poste.it/cerca/index.html#/risultati-spedizioni/3UW1YZT146116", C9: "LONG00000001",
}, "one carrier per order; an unlisted carrier uses the page on the Shopify shipment, never another parcel's");
equal([sent.sent.length, sent.no_link.sort(), sent.failed], [9, ["#C7", "#C9"], []], "the orders without a page are named, and still go out with the number");

// ======== Spartoo stock ===========================================================================================================
db = await newDb();
for (const [id, qty] of [["11", 3], ["12", 0], ["13", 5]]) if (qty) await db.prepare("INSERT INTO variants (id, product_id, title, qty, product_updated_at, changed_at) VALUES (?1, 'gid://shopify/Product/1', 'M', ?2, '', 0)").bind("gid://shopify/ProductVariant/" + id, qty).run();
await m.rememberFeedSizes(db, [{reference: "1", sizes: [{reference: "11", quantity: 3, name: "S", ean: ""}, {reference: "12", quantity: 2, name: "M", ean: ""}, {reference: "13", quantity: 1, name: "L", ean: ""}]}], NOW);
equal((await m.stockChanges(db)).map(c => ({...c})), [{variant_id: "12", product_id: "1", qty: 0}, {variant_id: "13", product_id: "1", qty: 5}], "sold out and restocked; the unchanged one is not sent");
const stockCalls = [];
let stockReply = code => `<catalogue><products><product><reference_partenaire>1</reference_partenaire><size_list><size><size_reference>12</size_reference><errors>${code}</errors></size><size><size_reference>13</size_reference><errors>-31</errors></size></size_list></product></products></catalogue>`;
const stockFetch = strict(async (input, init) => { stockCalls.push([String(input), new URLSearchParams(String(init.body)).get("xml")]); return new Response(stockReply(1)); });
let pushed = await m.pushSpartooStock(db, flows({}), stockFetch, () => NOW);
equal([pushed.changes, pushed.would_send, stockCalls.length], [2, 2, 0]);
pushed = await m.pushSpartooStock(db, open, stockFetch, () => NOW);
equal([pushed.sent, pushed.calls, pushed.refused], [2, 1, {size_reference_unknown: 1}]);
equal(stockCalls[0], ["https://sws.spartoo.it/mp/xml_maj_stock_batch.php", "<catalogue><products><product><reference_partenaire>1</reference_partenaire><size_list><size><size_reference>12</size_reference><size_quantity>0</size_quantity></size><size><size_reference>13</size_reference><size_quantity>5</size_quantity></size></size_list></product></products></catalogue>"]);
equal((await m.pushSpartooStock(db, open, stockFetch, () => NOW)).changes, 0, "told once");

// A reply the engine cannot read marks nothing as sent and says what came back, never the partner id.
await db.prepare("UPDATE variants SET qty = 4 WHERE id = 'gid://shopify/ProductVariant/13'").run();
let unreadable = null;
try { await m.pushSpartooStock(db, open, strict(async () => new Response("<root>\n  <errors>partner-fixture-1234 refused</errors></root>")), () => NOW); } catch (e) { unreadable = e.message; }
equal(unreadable, "spartoo_stock_reply_unreadable <root> <errors><partner> refused</errors></root>");
equal((await m.stockChanges(db)).length, 1, "still to be told");

// The shape the live service answered on 2026-12-29 is read like the documented one.
const live = `<?xml version="1.0" encoding="UTF-8"?><root> <errors>1</errors> <catalogue> <products> <product> <reference_partenaire>1</reference_partenaire> <errors>1</errors> <size_list> <size> <size_reference>13</size_reference> <errors>1</errors> </size> </size_list> </product> </products> </catalogue></root>`;
pushed = await m.pushSpartooStock(db, open, strict(async () => new Response(live)), () => NOW);
equal([pushed.sent, pushed.calls, pushed.refused], [1, 1, {}]);
equal((await m.stockChanges(db)).length, 0);
await db.prepare("UPDATE variants SET qty = 6 WHERE id = 'gid://shopify/ProductVariant/13'").run();
let limited = null;
try { await m.pushSpartooStock(db, open, strict(async () => new Response("<root><errors>-429</errors></root>")), () => NOW); } catch (e) { limited = e.message; }
equal(limited, "spartoo_stock_code_-429", "a refused call marks nothing");
equal((await m.stockChanges(db)).length, 1);

// A size answered without a code is counted, and what it looked like is kept to be read.
await db.prepare("UPDATE variants SET qty = 9 WHERE id = 'gid://shopify/ProductVariant/13'").run();
const bare = "<root><errors>1</errors><catalogue><products><product><reference_partenaire>1</reference_partenaire><errors>-31</errors><size_list><size><size_reference>13</size_reference></size></size_list></product></products></catalogue></root>";
pushed = await m.pushSpartooStock(db, open, strict(async () => new Response(bare)), () => NOW);
equal([pushed.sent, pushed.refused], [1, {unparsed: 1}]);
equal(JSON.parse(db.raw.prepare("SELECT v FROM engine_state WHERE k = 'spartoo_stock_unread'").get().v), {sample: "product_errors=-31 size=size_reference:13", sizes: 1});

// ======== Amazon offers =============================================================================================================
db = await newDb();
const variant = (sku, qty, price, compare, vendor = "K-Way") => db.batch([
  db.prepare("INSERT INTO variants (id, product_id, title, sku, qty, price, compare_at, product_updated_at, changed_at) VALUES (?1, ?2, 'M', ?3, ?4, ?5, ?6, '', 0)").bind("gid://shopify/ProductVariant/" + sku, "gid://shopify/Product/" + sku, sku, qty, price, compare),
  db.prepare("INSERT INTO products (id, shop_updated_at, fetched_at, node) VALUES (?1, '', 0, ?2)").bind("gid://shopify/Product/" + sku, JSON.stringify({vendor, publishedAt: "2026-01-01", season: null}))]);
const listed = (sku, qty, price, over = {}) => db.prepare("INSERT INTO amazon_listings (market, sku, status, channel, qty, price, seen_at) VALUES (?1, ?2, 'Active', ?3, ?4, ?5, 0)").bind(over.market ?? "ES", sku, over.channel ?? "DEFAULT", qty, price).run();
await variant("A", 2, "100.00", null); await variant("B", 5, "80.00", "100.00"); await variant("C", 1, "60.00", null); await variant("D", 4, "70.00", null);
await listed("A", 2, 100); await listed("B", 5, 85); await listed("C", 3, 60); await listed("GONE", 2, 50); await listed("ZERO", 0, 50); await listed("D", 9, 70, {channel: "AMAZON_EU"});
const amazonCalls = [];
const amazonFetch = async (input, init = {}) => {
  const url = new URL(String(input)); amazonCalls.push([init.method, url.hostname + url.pathname, init.body ? JSON.parse(init.body) : null, init.headers]);
  if (url.pathname.endsWith("/documents")) return Response.json({feedDocumentId: "doc-1", url: "https://tortuga.s3.eu-west-1.amazonaws.com/up?sig=1"});
  if (url.hostname.endsWith("amazonaws.com")) return new Response("");
  return Response.json({feedId: "feed-1"}, {status: 202});
};
const adeps = {token: async () => "amz-token", fetchImpl: strict(amazonFetch), now: () => NOW};
let offers = await m.syncAmazonOffers(db, flows({}), "ES", adeps);
equal([offers.differences, offers.would_send, offers.feed, amazonCalls.length], [{qty: 2, price: 1}, 3, null, 0], "closed: differences counted, nothing sent");
offers = await m.syncAmazonOffers(db, flows({"amazon:ES:stock": "CANARY"}, [], {"amazon:ES:stock": ["C"]}), "ES", adeps);
equal([offers.messages, offers.would_send], [1, 2]);
let message = amazonCalls[1][2].messages[0];
equal(message, {messageId: 1, sku: "C", operationType: "PATCH", productType: "PRODUCT", patches: [{op: "replace", path: "/attributes/fulfillment_availability", value: [{fulfillment_channel_code: "DEFAULT", quantity: 1}]}]}, "one chosen SKU, quantity only");
check(!("x-amz-access-token" in amazonCalls[1][3]), "our credentials never go to the upload address");
equal(amazonCalls[2][2], {feedType: "JSON_LISTINGS_FEED", marketplaceIds: ["A1RKKUPIHCS9HS"], inputFeedDocumentId: "doc-1"});
amazonCalls.length = 0;
const amazonOpen = flows({"amazon:ES:stock": "LIVE", "amazon:ES:price": "LIVE"}, ["amazon:ES:stock", "amazon:ES:price"]);
offers = await m.syncAmazonOffers(db, amazonOpen, "ES", adeps);
equal(amazonCalls[1][2].messages.map(x => [x.sku, x.patches.map(p => p.path)]), [["GONE", ["/attributes/fulfillment_availability"]], ["B", ["/attributes/purchasable_offer"]]], "what is left, sold-out first; stock held by Amazon is not touched");
equal(amazonCalls[1][2].messages[1].patches[0].value, [{marketplace_id: "A1RKKUPIHCS9HS", currency: "EUR", audience: "ALL", our_price: [{schedule: [{value_with_tax: 80}]}], minimum_seller_allowed_price: [{schedule: [{value_with_tax: 64}]}], maximum_seller_allowed_price: [{schedule: [{value_with_tax: 104}]}]}], "price with its limits");
equal((await m.syncAmazonOffers(db, amazonOpen, "ES", adeps)).messages, 0, "not sent twice");
equal(db.raw.prepare("SELECT sku, from_qty, to_qty, from_price, to_price, status, submission_id FROM amazon_writes ORDER BY id").all().map(r => ({...r})), [
  {sku: "C", from_qty: 3, to_qty: 1, from_price: null, to_price: null, status: "feed_sent", submission_id: "feed-1"},
  {sku: "GONE", from_qty: 2, to_qty: 0, from_price: null, to_price: null, status: "feed_sent", submission_id: "feed-1"},
  {sku: "B", from_qty: null, to_qty: null, from_price: 85, to_price: 80, status: "feed_sent", submission_id: "feed-1"}]);
equal((await m.syncAmazonOffers(db, amazonOpen, "FR", adeps)).stopped, "no_picture_of_the_market");
// a wave of changes stops
db = await newDb();
for (let i = 0; i < 50; i++) { await variant("W" + i, 2, "100.00", null); await listed("W" + i, 2, i < 20 ? 50 : 100); }
amazonCalls.length = 0;
offers = await m.syncAmazonOffers(db, amazonOpen, "ES", adeps);
equal([offers.stopped, offers.messages, amazonCalls.length], ["too_many_price_changes", 0, 0], "40% of the prices at once: a person decides");
equal((await m.syncAmazonOffers(db, {...amazonOpen, MARKETPLACE_AMAZON_BULK_RELEASE: "ES"}, "ES", adeps)).messages, 20, "released for that market");
db.raw.exec("DELETE FROM variants WHERE CAST(substr(sku, 2) AS INTEGER) < 10");
equal((await m.syncAmazonOffers(db, amazonOpen, "ES", adeps)).stopped, "too_many_offers_to_zero");

// the whole wave is judged, not only the part that fits in one file: 5,000 reductions first must not let 1,800 price changes pass later
db = await newDb(); amazonCalls.length = 0;
const series = "WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 6799) ";
db.raw.exec(series + "INSERT INTO variants (id, product_id, title, sku, qty, price, compare_at, product_updated_at, changed_at) SELECT 'gid://shopify/ProductVariant/B' || i, 'gid://shopify/Product/B' || i, 'M', 'B' || i, 1, '100.00', NULL, '', 0 FROM n");
db.raw.exec(series + "INSERT INTO products (id, shop_updated_at, fetched_at, node) SELECT 'gid://shopify/Product/B' || i, '', 0, '" + JSON.stringify({vendor: "K-Way", publishedAt: "2026-01-01", season: null}) + "' FROM n");
db.raw.exec(series + "INSERT INTO amazon_listings (market, sku, status, channel, qty, price, seen_at) SELECT 'ES', 'B' || i, 'Active', 'DEFAULT', CASE WHEN i < 5000 THEN 2 ELSE 1 END, CASE WHEN i < 5000 THEN 100 ELSE 50 END, 0 FROM n");
offers = await m.syncAmazonOffers(db, amazonOpen, "ES", adeps);
equal([offers.stopped, offers.messages, amazonCalls.length], ["too_many_price_changes", 0, 0]);

// ---- the dry run: what the writer would send, without sending ----
const wantOf = (qty, price) => ({sku: "", qty, reason: qty ? null : "no_stock", price: {price, min: price * 0.8, max: price * 1.3}, vendor: "K-Way", variantId: "v"});
const dryRow = (sku, qty, price, over = {}) => ({sku, status: "Active", channel: "DEFAULT", qty, price, ...over});
const dry = m.offersPlan([dryRow("UP", 2, 50), dryRow("DOWN", 5, 100), dryRow("OUT", 3, 40), dryRow("BACK", 0, 40), dryRow("GONE", 1, 20), dryRow("SAME", 2, 10), dryRow("FBA", 9, 10, {channel: "AMAZON_EU"})],
  new Map([["UP", wantOf(2, 70)], ["DOWN", wantOf(4, 90)], ["OUT", wantOf(0, 40)], ["BACK", wantOf(3, 40)], ["SAME", wantOf(2, 10)]]));
equal(dry.plan, {on_sale: 6, messages: 5, stock: {changes: 4, fewer: 3, more: 1, to_zero: 2, back_from_zero: 1}, price: {changes: 2, up: 1, down: 1, over_20_percent: 1}, held: null});
equal([dry.detail.zero_by_reason, dry.detail.price_by_vendor], [{no_stock: 1, not_on_shopify: 1}, {"K-Way": {up: 1, down: 1}}]);
equal(dry.detail.largest_price_changes.map(p => [p.sku, p.from, p.to]), [["UP", 50, 70], ["DOWN", 100, 90]]);

// ======== Why an offer is not on sale (read-only) ======================================================================================
db = await newDb();
const blocked = (sku, qty, price, over = {}) => db.prepare("INSERT INTO amazon_listings (market, sku, status, channel, qty, want_qty, want_price, problem, seen_at) VALUES (?1, ?2, 'Inactive', 'DEFAULT', 1, ?3, ?4, ?5, 0)").bind(over.market ?? "DE", sku, qty, price, "problem" in over ? over.problem : "not_active").run();
await blocked("CHEAP", 1, 10); await blocked("DEAR", 2, 300); await blocked("GOOD", 1, 50, {problem: null}); await blocked("LOST", 1, 40);
const issue = {code: "18181", severity: "ERROR", message: "Informazioni  sul produttore\nmancanti", attributeNames: ["gpsr_manufacturer_reference"], categories: ["MISSING_ATTRIBUTE"], enforcements: {actions: [{action: "LISTING_SUPPRESSED"}], exemption: {status: "NOT_EXEMPT"}}};
const reads = []; let answerStatus = 200;
const issueFetch = async (url, init) => {
  reads.push([init?.method ?? "GET", new URL(url).pathname.split("/").pop(), new URL(url).searchParams.get("marketplaceIds"), new URL(url).searchParams.get("includedData")]);
  if (answerStatus !== 200) return Response.json({errors: []}, {status: answerStatus});
  if (url.includes("LOST")) return Response.json({errors: []}, {status: 404});
  return Response.json({summaries: [{marketplaceId: "A1PA6795UKMFR9", status: ["DISCOVERABLE"]}], issues: [{code: "1", severity: "WARNING", message: "poco importante"}, issue]});
};
const ddeps = {token: async () => "t", fetchImpl: strict(issueFetch), now: () => NOW, sleep: async () => {}, deadline: NOW + 1e6};
equal(await m.diagnoseAmazonOffers(db, flows({}), ddeps), {read: 3, left: 0, failed: 0, stopped: null});
equal(reads.map(r => r[1]), ["DEAR", "LOST", "CHEAP"], "the most valuable goods first, only blocked offers");
check(reads.every(r => r[0] === "GET" && r[2] === "A1PA6795UKMFR9" && r[3] === "summaries,issues"));
equal({...db.raw.prepare("SELECT statuses, codes, actions, issues FROM amazon_diagnosis WHERE sku = 'DEAR'").get()}, {statuses: "DISCOVERABLE", codes: "18181", actions: "LISTING_SUPPRESSED", issues: JSON.stringify([{code: "18181", severity: "ERROR", message: "Informazioni sul produttore mancanti", attributes: ["gpsr_manufacturer_reference"], categories: ["MISSING_ATTRIBUTE"], actions: ["LISTING_SUPPRESSED"]}])}, "a warning without consequences is left out");
equal(db.raw.prepare("SELECT statuses FROM amazon_diagnosis WHERE sku = 'LOST'").get().statuses, "NOT_FOUND");
reads.length = 0;
equal([await m.diagnoseAmazonOffers(db, flows({}), ddeps), reads.length], [{read: 0, left: 0, failed: 0, stopped: null}, 0], "not asked again for three days");
db.raw.exec("UPDATE amazon_listings SET problem = NULL WHERE sku = 'DEAR'");
await m.diagnoseAmazonOffers(db, flows({}), ddeps);
equal(db.raw.prepare("SELECT COUNT(*) AS n FROM amazon_diagnosis").get().n, 2, "back on sale: forgotten");
db.raw.exec("DELETE FROM amazon_diagnosis"); answerStatus = 429;
equal(await m.diagnoseAmazonOffers(db, flows({}), ddeps), {read: 0, left: 2, failed: 0, stopped: "amazon_busy"});
answerStatus = 200;
for (let i = 0; i < 10; i++) await blocked("MANY" + i, 1, 5);
let together = 0, most = 0; const pauses = [];
const paced = {...ddeps, fetchImpl: strict(async (url, init) => { together++; most = Math.max(most, together); await new Promise(r => setImmediate(r)); together--; return issueFetch(url, init); }), sleep: async ms => { pauses.push(ms); }};
equal([(await m.diagnoseAmazonOffers(db, flows({}), paced)).read, most, pauses], [12, 4, [1000, 1000, 1000]], "four at a time, at most four a second");

// ======== Carrier address on the shipments of site orders ===============================================================================
const shipment = (id, over = {}) => ({id: "gid://shopify/Fulfillment/" + id, status: "SUCCESS", createdAt: "2026-12-23T10:00:00Z", deliveredAt: null, trackingInfo: [{company: "brt", number: "179283134389745", url: "https://services.brt.it/it/tracking?CD=%5Btracking%5D"}], ...over});
const siteOrders = [
  {name: "#1", sourceName: "web", cancelledAt: null, fulfillments: [shipment(1)]},
  {name: "#2", sourceName: "amazon", cancelledAt: null, fulfillments: [shipment(2)]},
  {name: "#3", sourceName: "web", cancelledAt: null, fulfillments: [shipment(3, {trackingInfo: [{company: "BRT", number: "1", url: "https://www.shippypro.com/tracking.html?tracking=1"}]})]},
  {name: "#4", sourceName: "web", cancelledAt: null, fulfillments: [shipment(4, {createdAt: "2026-12-18T10:00:00Z"})]},
  {name: "#5", sourceName: "web", cancelledAt: "2026-12-20T10:00:00Z", fulfillments: [shipment(5)]},
  {name: "#6", sourceName: "web", cancelledAt: null, fulfillments: [shipment(6, {status: "CANCELLED"}), shipment(7, {trackingInfo: [{company: "Poste", number: "AB12345678", url: "https://x.example/[tracking]"}]})]},
];
const updates = [], linkDeps = {query: async (document, variables) => { check(/^\s*query/.test(document) && variables.query.includes("source_name:web")); return {orders: {pageInfo: {hasNextPage: false, endCursor: null}, nodes: siteOrders}}; }, update: async fix => { updates.push(fix); }, now: () => NOW, sinceMs: NOW - 86_400_000, deadline: NOW + 1e6};
equal(await m.repairTrackingLinks({}, linkDeps), {mode: "off", broken: 0, fixed: 0, emailed: 0, failed: 0, error: null});
equal([await m.repairTrackingLinks({MARKETPLACE_TRACKING_LINKS: "plan"}, linkDeps), updates.length], [{mode: "plan", broken: 2, fixed: 0, emailed: 0, failed: 0, error: null}, 0], "only counts");
equal((await m.repairTrackingLinks({MARKETPLACE_TRACKING_LINKS: "links", MARKETPLACE_KILL_SWITCH: "true"}, linkDeps)).mode, "plan", "the general switch stops this too");
equal([await m.repairTrackingLinks({MARKETPLACE_TRACKING_LINKS: "links"}, linkDeps), updates.map(u => [u.order, u.company, u.url, u.email])], [{mode: "links", broken: 2, fixed: 2, emailed: 0, failed: 0, error: null}, [["#1", "BRT", "https://services.brt.it/it/tracking?CD=179283134389745", false], ["#4", "BRT", "https://services.brt.it/it/tracking?CD=179283134389745", false]]], "site orders only, and nobody is written to");
updates.length = 0;
equal([(await m.repairTrackingLinks({MARKETPLACE_TRACKING_LINKS: "links_and_email"}, linkDeps)).emailed, updates.map(u => u.email)], [1, [true, false]], "email only for a parcel that has just left");
equal((await m.repairTrackingLinks({MARKETPLACE_TRACKING_LINKS: "links"}, {...linkDeps, update: async () => { throw new Error("shopify_tracking_refused:permission_missing"); }})).error, "shopify_tracking_refused:permission_missing");
shopifyCalls.length = 0; shopifyAnswer = {data: {fulfillmentTrackingInfoUpdate: {fulfillment: {id: "x"}, userErrors: []}}};
await m.updateShopifyTracking({SHOPIFY_SHOP_DOMAIN: "fixture.myshopify.com"}, {fulfillmentId: "gid://shopify/Fulfillment/1", company: "BRT", number: "179283134389745", url: "https://services.brt.it/it/tracking?CD=179283134389745", email: false}, shop);
equal(shopifyCalls[0][1].variables, {fulfillmentId: "gid://shopify/Fulfillment/1", trackingInfoInput: {company: "BRT", number: "179283134389745", url: "https://services.brt.it/it/tracking?CD=179283134389745"}, notifyCustomer: false});
shopifyAnswer = {data: null, errors: [{message: "Access denied for fulfillmentTrackingInfoUpdate field.", extensions: {code: "ACCESS_DENIED"}}]};
await assert.rejects(m.updateShopifyTracking({SHOPIFY_SHOP_DOMAIN: "fixture.myshopify.com"}, {fulfillmentId: "1", company: "BRT", number: "1", url: "https://x", email: false}, shop), /shopify_tracking_refused:permission_missing/); checks++;

// ======== Amazon orders without personal data ============================================================================================
const amazonOrder = {orderId: "408-1", createdTime: "2026-12-22T10:00:00Z", salesChannel: {marketplaceId: "APJ6JRA9NG5V4", channelName: "AMAZON"}, fulfillment: {fulfillmentStatus: "SHIPPED"},
  buyer: {buyerName: "Zoé PERSONA", buyerEmail: "zoe@example.test"}, recipient: {deliveryAddress: {name: "Zoé PERSONA", addressLine1: "1 rue Finta", postalCode: "69001"}},
  proceeds: {grandTotal: {amount: "97.90", currencyCode: "EUR"}, note: "Zoé PERSONA"}, packages: [{carrier: "BRT", trackingNumber: "179283134389745", packageStatus: {status: "IN_TRANSIT"}, shipTime: "2026-12-22T15:00:00Z"}],
  orderItems: [{orderItemId: "1", quantityOrdered: 1, product: {sellerSku: "SPR_1", title: "Zaino", price: {unitPrice: {amount: "97.90", currencyCode: "EUR"}}}, proceeds: {breakdowns: [{type: "SHIPPING", subtotal: {amount: 0, currencyCode: "EUR"}}]}}]};
const facts = m.orderFacts(amazonOrder);
equal([facts.order_id, facts.market, facts.status], ["408-1", "IT", "SHIPPED"]);
check(!/PERSONA|example\.test|Finta|69001/.test(facts.facts), "buyer and address are left out even if Amazon sent them");
equal(JSON.parse(facts.facts).proceeds, {grandTotal: {amount: "97.90", currencyCode: "EUR"}, note: null});
equal(JSON.parse(facts.facts).items, [{id: "1", sku: "SPR_1", qty: 1, price: {unitPrice: {amount: "97.90", currencyCode: "EUR"}}, proceeds: {breakdowns: [{type: "SHIPPING", subtotal: {amount: 0, currencyCode: "EUR"}}]}}]);
equal(JSON.parse(facts.facts).parcels, [{carrier: "BRT", tracking: "179283134389745", status: "IN_TRANSIT", shipped: "2026-12-22T15:00:00Z"}]);
db = await newDb();
const asked = []; let ordersStatus = 200;
const ordersFetch = async url => { asked.push(new URL(url).searchParams); return ordersStatus === 200 ? Response.json({orders: [amazonOrder], pagination: asked.length === 1 ? {nextToken: "n1"} : {}}) : Response.json({errors: [{code: "Unauthorized", message: "Zoé"}]}, {status: ordersStatus}); };
const fdeps = {token: async () => "t", fetchImpl: strict(ordersFetch), now: () => NOW};
equal(await m.syncAmazonOrderFacts(db, fdeps), {orders: 2, complete: true, with_proceeds: 2, with_parcels: 2});
equal([asked[0].get("includedData"), asked[1].get("paginationToken"), db.raw.prepare("SELECT COUNT(*) AS n FROM amazon_order_facts").get().n], ["FULFILLMENT,PROCEEDS,PACKAGES", "n1", 1], "buyer and recipient are never asked for");
ordersStatus = 403;
await assert.rejects(m.syncAmazonOrderFacts(db, fdeps), /amazon_order_facts_http_403_Unauthorized$/); checks++;

// ======== Amazon orders into Shopify, without an address ================================================================================
const eur = amount => ({amount, currencyCode: "EUR"});
const afacts = (over = {}) => ({proceeds: {grandTotal: eur("105.4"), breakdowns: [{type: "ITEM", subtotal: eur("97.9")}, {type: "SHIPPING", subtotal: eur("7.5")}]},
  items: [{id: "72933670561122", sku: "SPR_1", qty: 1, price: {unitPrice: eur("97.9")}, proceeds: null}], parcels: [], programs: [], ...over});
const bySku = new Map([["SPR_1", "gid://shopify/ProductVariant/1"], ["MBU_2", "gid://shopify/ProductVariant/2"]]);
let aplan = m.planAmazonOrder("408-1", "IT", afacts(), bySku);
equal(aplan, {ok: true, input: {order: {
  currency: "EUR", sourceName: "amazon", sourceIdentifier: "408-1", taxesIncluded: true, financialStatus: "PAID", tags: ["Amazon IT"], customAttributes: [{key: "Amazon Order ID", value: "408-1"}],
  note: "Amazon order id: 408-1", buyerAcceptsMarketing: false, lineItems: [{variantId: "gid://shopify/ProductVariant/1", quantity: 1, priceSet: {shopMoney: {amount: "97.90", currencyCode: "EUR"}}, requiresShipping: true}],
  shippingLines: [{title: "Standard - STANDARD", code: "Shipment Amazon", source: "amazon", priceSet: {shopMoney: {amount: "7.50", currencyCode: "EUR"}}}],
  transactions: [{kind: "SALE", status: "SUCCESS", gateway: "amazon", amountSet: {shopMoney: {amount: "105.40", currencyCode: "EUR"}}}]}, options: {inventoryBehaviour: "DECREMENT_OBEYING_POLICY", sendReceipt: false, sendFulfillmentReceipt: false}}});
const two = m.planAmazonOrder("402-1", "IT", afacts({proceeds: {grandTotal: eur("207.01"), breakdowns: [{type: "ITEM", subtotal: eur("207.01")}]}, items: [{id: "1", sku: "SPR_1", qty: 1, price: {unitPrice: eur("78.21")}}, {id: "2", sku: "MBU_2", qty: 2, price: {unitPrice: eur("64.4")}}, {id: "3", sku: "MBU_2", qty: 0, price: {unitPrice: eur("9")}}]}), bySku);
equal([two.ok, two.input?.order.lineItems.length], [true, 2], "a line cancelled by the customer is not sold");
const why = over => m.planAmazonOrder("X", "IT", afacts(over), bySku).reason;
equal([why({proceeds: {grandTotal: eur("99"), breakdowns: []}}), why({items: []}), why({items: [{id: "1", sku: "GHOST", qty: 1, price: {unitPrice: eur("1")}}]}), why({items: [{id: "1", sku: "SPR_1", qty: 1, price: null}]}), why({proceeds: {grandTotal: eur("100"), breakdowns: [{type: "DISCOUNT", subtotal: eur("-5")}]}}), why({proceeds: null})],
  ["total_does_not_add_up", "no_lines", "variant_unknown", "line_price_invalid", "unusual_amounts", "total_does_not_add_up"], "in doubt a person looks");
equal([...(await m.variantsBySku(async (document, v) => { check(v.query === "sku:'A' OR sku:'B' OR sku:'C'"); return {productVariants: {nodes: [{id: "1", sku: "A"}, {id: "2", sku: "B"}, {id: "3", sku: "B"}, {id: "4", sku: "A-LONG"}]}}; }, ["A", "B", "C"]))], [["A", "1"]], "a SKU on two variants is not chosen");

const afact = (id, status, over = {}) => db.prepare("INSERT INTO amazon_order_facts (order_id, market, status, created_at, facts, read_at) VALUES (?1, ?2, ?3, ?4, ?5, 0)").bind(id, over.market ?? "IT", status, over.created ?? NOW - 3_600_000, JSON.stringify(afacts(over))).run();
db = await newDb(); await afact("408-1", "UNSHIPPED"); await afact("408-2", "PENDING"); await afact("408-3", "CANCELLED"); await afact("408-4", "UNSHIPPED", {market: "FR"}); await afact("408-5", "SHIPPED", {created: NOW - 9 * 86_400_000});
const posts = []; let confirmStatus = 204;
const wdeps = {fetchImpl: strict(async (url, init) => { posts.push([init.method, new URL(url).pathname, JSON.parse(init.body)]); return new Response(null, {status: confirmStatus}); }), now: () => NOW, token: async () => "t",
  query: async () => ({productVariants: {nodes: [{id: "gid://shopify/ProductVariant/1", sku: "SPR_1"}]}}), createOrder: async input => { created.push(input); return {id: "gid://shopify/Order/" + created.length, name: "#A" + created.length}; }, findOrder: async id => existing[id] ?? null};
reset();
equal(await m.importAmazonOrders(db, flows({}), wdeps), {waiting: 2, would_import: 2, imported: [], adopted: [], refused: {}}, "closed: paid orders only, just counted");
const amazonIt = flows({"amazon:IT:order_import": "LIVE", "amazon:IT:tracking": "LIVE"}, ["amazon:IT:order_import", "amazon:IT:tracking"]);
let arun = await m.importAmazonOrders(db, amazonIt, wdeps);
equal([arun.imported, arun.would_import, created.length], [["#A1"], 1, 1], "one country at a time");
equal((await m.importAmazonOrders(db, amazonIt, wdeps)).refused, {"408-1": "already_claimed_or_given_up"}, "never twice");
db.raw.exec("DELETE FROM order_imports"); existing = {"408-1": {id: "gid://shopify/Order/9", name: "#9"}};
equal([(await m.importAmazonOrders(db, amazonIt, wdeps)).adopted, created.length], [["#9"], 1]);

// ---- tracking back to Amazon ----
await db.prepare("INSERT INTO shop_orders (id, name, source, channel_order_id, created_at, updated_at, shipped_at, tracking, carrier, read_at) VALUES ('s1', '#S1', 'amazon', '408-1', 1, 1, ?1, '179283134389745', 'brt', 1)").bind(NOW - 2 * 3_600_000).run();
equal((await m.sendAmazonTracking(db, amazonIt, wdeps)).waiting, 0, "a label two hours old can still be made again");
await db.prepare("UPDATE shop_orders SET shipped_at = ?1 WHERE id = 's1'").bind(NOW - 4 * 3_600_000).run();
equal([await m.sendAmazonTracking(db, flows({}), wdeps), posts.length], [{waiting: 1, would_send: 1, sent: [], failed: []}, 0]);
equal((await m.sendAmazonTracking(db, amazonIt, wdeps)).sent, ["#S1"]);
equal(posts[0], ["POST", "/orders/v0/orders/408-1/shipmentConfirmation", {marketplaceId: "APJ6JRA9NG5V4", packageDetail: {packageReferenceId: "1", carrierCode: "BRT", trackingNumber: "179283134389745", shipDate: new Date(NOW - 4 * 3_600_000).toISOString(), orderItems: [{orderItemId: "72933670561122", quantity: 1}]}}], "the time the parcel left");
equal((await m.sendAmazonTracking(db, amazonIt, wdeps)).waiting, 0, "told once");
db.raw.exec("UPDATE amazon_order_facts SET status = 'UNSHIPPED' WHERE order_id = '408-1'"); confirmStatus = 400;
equal([(await m.sendAmazonTracking(db, amazonIt, wdeps)).failed, db.raw.prepare("SELECT status FROM channel_writes ORDER BY id DESC LIMIT 1").get().status], [["#S1"], "http_400"]);
// ---- Amazon cancellations into Shopify ----
db = await newDb();
const gone = async (id, name, extra = {}) => {
  await db.prepare("INSERT INTO channel_orders (provider, market, order_id, status, created_at, first_seen, seen_at) VALUES ('amazon', 'IT', ?1, ?2, ?3, 0, 0)").bind(id, extra.status ?? "CANCELLED", NOW - 86_400_000).run();
  await db.prepare("INSERT INTO shop_orders (id, name, source, channel_order_id, created_at, updated_at, shipped_at, cancelled_at, read_at) VALUES (?1, ?2, 'amazon', ?3, 1, 1, ?4, ?5, 1)").bind(`gid://shopify/Order/${id}`, name, id, extra.shipped ?? null, extra.cancelled ?? null).run();
};
await gone("171-1", "#C1"); await gone("171-2", "#C2", {shipped: 5}); await gone("171-3", "#C3", {cancelled: 5}); await gone("171-4", "#C4", {status: "UNSHIPPED"}); await gone("171-5", "#C5");
const cancels = []; let refuseCancel = false, clockC = NOW;
const shopState = {"gid://shopify/Order/171-5": {cancelledAt: null, displayFulfillmentStatus: "FULFILLED", fulfillments: [{status: "SUCCESS"}]}};
const cdeps = {...wdeps, now: () => clockC, query: async (document, v) => ({order: shopState[v.id] ?? {cancelledAt: null, displayFulfillmentStatus: "UNFULFILLED", fulfillments: []}}),
  cancelOrder: async input => { if (refuseCancel) throw new Error("shopify_cancel_refused"); cancels.push(input); }};
equal([await m.cancelAmazonOrders(db, flows({}), cdeps), cancels], [{waiting: 3, would_cancel: 3, cancelled: [], left_to_a_person: [], failed: []}, []], "closed by default: only counted");
const cancelIt = flows({"amazon:IT:cancellation_return": "LIVE"}, ["amazon:IT:cancellation_return"]);
equal(await m.cancelAmazonOrders(db, cancelIt, cdeps), {waiting: 3, would_cancel: 0, cancelled: ["#C1"], left_to_a_person: ["#C2", "#C5"], failed: []}, "shipped, here or in Shopify just now: left alone");
equal(cancels, [{orderId: "gid://shopify/Order/171-1", note: "Annullato su Amazon (ordine 171-1)"}]);
equal([(await m.cancelAmazonOrders(db, cancelIt, cdeps)).cancelled, cancels.length], [[], 1], "never twice, even before our copy of the order is read again");
db.raw.exec("DELETE FROM channel_writes"); refuseCancel = true;
equal((await m.cancelAmazonOrders(db, cancelIt, cdeps)).failed, ["#C1"]);
equal((await m.cancelAmazonOrders(db, cancelIt, cdeps)).failed, [], "not again within the hour");
for (let i = 0; i < 4; i++) { clockC += 2 * 3_600_000; await m.cancelAmazonOrders(db, cancelIt, cdeps); }
equal(db.raw.prepare("SELECT COUNT(*) AS n FROM channel_writes WHERE action = 'cancel' AND status = 'shopify_cancel_refused'").get().n, 3, "three refusals, then the alert of the order watch is enough");
shopState["gid://shopify/Order/171-1"] = {cancelledAt: "2026-12-23T14:00:00Z", displayFulfillmentStatus: "UNFULFILLED", fulfillments: []};
db.raw.exec("DELETE FROM channel_writes"); refuseCancel = false;
equal([(await m.cancelAmazonOrders(db, cancelIt, cdeps)).cancelled, cancels.length], [[], 1], "already cancelled by hand or by Channable");

const cancelSends = [];
const canceller = answer => ({token: async () => "t", fetchImpl: strict(async (url, init) => { cancelSends.push(JSON.parse(init.body)); return Response.json(answer); })});
await m.cancelShopifyOrder({SHOPIFY_SHOP_DOMAIN: "fixture.myshopify.com"}, {orderId: "gid://shopify/Order/9", note: "Annullato su Amazon"}, canceller({data: {orderCancel: {job: {id: "j"}, orderCancelUserErrors: []}}}));
check(/orderCancel\(orderId: \$orderId, reason: OTHER, restock: true, notifyCustomer: false, staffNote: \$staffNote\)/.test(cancelSends[0].query) && !/refund/i.test(cancelSends[0].query), "stock back, no message to the customer, no money moved");
equal(cancelSends[0].variables, {orderId: "gid://shopify/Order/9", staffNote: "Annullato su Amazon"});
await assert.rejects(m.cancelShopifyOrder({SHOPIFY_SHOP_DOMAIN: "fixture.myshopify.com"}, {orderId: "gid://shopify/Order/9", note: "x"}, canceller({data: {orderCancel: {job: null, orderCancelUserErrors: [{message: "already"}]}}})), e => e.message === "shopify_cancel_refused"); checks++;

equal([m.amazonCarrier("FedExv2", "386262738331"), m.amazonCarrier("Altro", "179042134710473"), m.amazonCarrier(null, "1Z2AVALI0012345678"), m.amazonCarrier("Poste Italiane", "AB1")], [{carrierCode: "FedEx"}, {carrierCode: "BRT"}, {carrierCode: "UPS"}, {carrierCode: "Other", carrierName: "Poste Italiane"}]);
equal(m.businessInvoiceAlerts([{order_id: "1", market: "IT", name: "#96995", total: 99, shipped_at: NOW - 86_400_000, created_at: 0}, {order_id: "2", market: "IT", name: "#1", total: 9, shipped_at: NOW - 11 * 86_400_000, created_at: 0}], NOW).map(a => a.title), ["#96995: cliente Amazon Business, serve la fattura su Seller Central"]);

// ======== Amazon: products without an offer ==============================================================================================
equal([["MC2 Saint Barth", "MC2 SAINT BARTH"], ["Distretto 12", "DISTRETTO12"], ["Puraai", "Pùraai"], ["Colmar Originals", "Colmar"], ["Roy Roger's Workwear", "Roy Roger's"], ["Polo Ralph Lauren", "Ralph Lauren"], ["Marcelo Burlon - County Of Milan", "County of Milan"], ["K-Way", "K-WAY France"], ["Mou", "MOU"], ["G-Star", "G-STAR RAW"],
  ["Bob", "Bobux"], ["Red Sox", "Sprayground"], ["Mou", "Mountain Peak"], ["Replay", ""], ["Hunter", "Hunt"]].map(([a, b]) => m.sameBrand(a, b)), [...Array(10).fill(true), ...Array(5).fill(false)]);
equal([m.sameBrand("Red Sox", "REDETIME"), m.sameBrand("Red Sox", "Red"), m.sameBrand("Red Sox", "Boston Red"), m.sameBrand("Sprayground", "REDETIME")], [true, true, false, false], "the maker's own pages carry another name");
equal(["090625468521", "792179835759", "8056326402518", " 8056326402518 "].map(m.ean13), ["0090625468521", "0792179835759", "8056326402518", "8056326402518"], "American codes are the same with a zero in front");
equal(["8056326402518", "8056326402517", "7427277370000", "805632640251", null].map(m.validEan13), [true, false, false, false, false], "a code ending in zeros is a placeholder");
db = await newDb();
const missing = async (market, sku, vendor, barcode, qty = 1, price = "100.00") => {
  await db.prepare("INSERT INTO amazon_listings (market, sku, vendor, want_qty, want_price, problem, seen_at) VALUES (?1, ?2, ?3, ?4, 100, 'missing', 0)").bind(market, sku, vendor, qty).run();
  if (!db.raw.prepare("SELECT 1 FROM variants WHERE sku = ?").get(sku)) {
    await variant(sku, qty, price, null, vendor);
    db.raw.prepare("UPDATE variants SET barcode = ? WHERE sku = ?").run(barcode, sku);
  }
};
const ean = n => { const base = "80563264" + String(n).padStart(4, "0"); const sum = [...base].reduce((t, d, i) => t + Number(d) * (i % 2 ? 3 : 1), 0); return base + (10 - sum % 10) % 10; };
await missing("ES", "SIB", "K-Way", null, 3, "139.00"); await listed("SIB", 3, 139, {market: "IT"}); db.raw.exec("UPDATE amazon_listings SET asin = 'B0SIBLING1' WHERE sku = 'SIB' AND market = 'IT'");
await missing("ES", "ONLYIT", "K-Way", null, 1, "99.00"); await listed("ONLYIT", 1, 99, {market: "IT"}); db.raw.exec("UPDATE amazon_listings SET asin = 'B0ONLYIT01' WHERE sku = 'ONLYIT' AND market = 'IT'");
await missing("ES", "OURS", "Devid Label", null, 1, "99.00"); await listed("OURS", 1, 99, {market: "IT"}); db.raw.exec("UPDATE amazon_listings SET asin = 'B0OURS0001' WHERE sku = 'OURS' AND market = 'IT'");
await missing("ES", "EANOK", "Colmar Originals", ean(1)); await missing("ES", "OTHER", "Replay", ean(2)); await missing("ES", "TWO", "Replay", ean(3)); await missing("ES", "NONE", "Replay", ean(4)); await missing("ES", "BARE", "Devid Label", null);
await missing("ES", "ASK", "K-Way", ean(5)); await missing("ES", "NO", "K-Way", ean(6)); await missing("IT", "SPR", "Sprayground", ean(7));
const pageOf = {[ean(1)]: [["B0COLMAR01", "Colmar"]], [ean(2)]: [["B0WRONG001", "Tommy Hilfiger"]], [ean(3)]: [["B0TWO00001", "Replay"], ["B0TWO00002", "REPLAY"]], [ean(5)]: [["B0KWAY0001", "K-Way"]], [ean(6)]: [["B0KWAY0002", "K-Way"]]};
const limits = {B0KWAY0001: ["APPROVAL_REQUIRED"], B0KWAY0002: ["NOT_ELIGIBLE"]};
const seen = []; let previewErrors = [];
const newFetch = strict(async (url, init = {}) => {
  const u = new URL(url), q = u.searchParams; seen.push([init.method ?? "GET", u.pathname, Object.fromEntries(q), init.body ? JSON.parse(init.body) : null]);
  if (u.pathname.endsWith("/catalog/2022-04-01/items")) {
    const id = q.get("marketplaceIds");
    if (q.get("identifiersType") === "ASIN") return Response.json({items: q.get("identifiers").split(",").filter(a => a !== "B0ONLYIT01").map(asin => ({asin, summaries: [{marketplaceId: id}]}))});
    const items = q.get("identifiers").split(",").flatMap(e => (pageOf[e] ?? []).map(([asin, brand]) => ({asin, identifiers: [{marketplaceId: id, identifiers: [{identifierType: "EAN", identifier: e}]}], summaries: [{marketplaceId: id, brand, itemClassification: "BASE_PRODUCT"}]})));
    return Response.json({numberOfResults: items.length, items});
  }
  if (u.pathname.endsWith("/restrictions")) return Response.json({restrictions: (limits[q.get("asin")] ?? []).map(reasonCode => ({reasons: [{reasonCode}]}))});
  if (q.get("mode") === "VALIDATION_PREVIEW") return Response.json({status: previewErrors.length ? "INVALID" : "VALID", issues: previewErrors.map(code => ({code, severity: "ERROR"}))});
  return Response.json({status: "ACCEPTED", submissionId: "sub-1"});
});
const ndeps = {token: async () => "t", fetchImpl: newFetch, now: () => NOW, sleep: async () => {}, deadline: NOW + 1e6};
let opened = await m.openNewOffers(db, flows({}), ndeps);
equal(opened, {waiting: 11, checked: 11, left: 0, ready: 2, would_open: 2, sent: 0, refused: 0, aligned: 0, stopped: null}, "closed: only finds out");
equal({...db.raw.prepare("SELECT state, asin, reason FROM amazon_new_offers WHERE sku = 'ONLYIT'").get()}, {state: "no_page", asin: "B0ONLYIT01", reason: "not_in_this_country"}, "a page that is only in Italy has to be made here too: an offer on it would be dropped");
equal([{...db.raw.prepare("SELECT state, asin, reason FROM amazon_new_offers WHERE sku = 'OURS'").get()}, JSON.stringify(seen).includes("B0OURS0001")], [{state: "no_page", asin: "B0OURS0001", reason: "own_page"}, false], "our own brand: the whole page is made in each country, without asking");
equal(Object.fromEntries(db.raw.prepare("SELECT sku, state, asin FROM amazon_new_offers WHERE sku NOT IN ('ONLYIT', 'OURS')").all().map(r => [r.sku, [r.state, r.asin]])), {SIB: ["ready", "B0SIBLING1"], EANOK: ["ready", "B0COLMAR01"], OTHER: ["other_brand", null], TWO: ["several_pages", null], NONE: ["no_page", null], BARE: ["no_barcode", null], ASK: ["approval", "B0KWAY0001"], NO: ["not_allowed", "B0KWAY0002"], SPR: ["not_opened_here", null]});
check(seen.every(c => c[0] === "GET") && seen.filter(c => c[1].includes("/catalog/")).length === 2, "one search for all the barcodes of a country, one for the pages we sell on elsewhere");
seen.length = 0;
equal([(await m.openNewOffers(db, flows({}), ndeps)).checked, seen.length], [0, 0], "known for two weeks");
db.raw.prepare("UPDATE variants SET barcode = '090625468521', changed_at = ? WHERE sku = 'BARE'").run(NOW + 1);
equal([(await m.openNewOffers(db, flows({}), ndeps)).checked, db.raw.prepare("SELECT state FROM amazon_new_offers WHERE sku = 'BARE'").get().state], [1, "no_page"], "asked at once when the shop gets a barcode, American ones too");
seen.length = 0;
opened = await m.openNewOffers(db, flows({"amazon:ES:catalog": "CANARY"}, [], {"amazon:ES:catalog": ["SIB"]}), ndeps);
equal([opened.sent, opened.would_open, seen.map(c => [c[0], c[2].mode ?? "live"])], [1, 1, [["PUT", "VALIDATION_PREVIEW"], ["PUT", "live"]]], "Amazon checks it first, then it is sent");
equal(seen[1][3], {productType: "PRODUCT", requirements: "LISTING_OFFER_ONLY", attributes: {merchant_suggested_asin: [{value: "B0SIBLING1", marketplace_id: "A1RKKUPIHCS9HS"}], condition_type: [{value: "new_new", marketplace_id: "A1RKKUPIHCS9HS"}],
  fulfillment_availability: [{fulfillment_channel_code: "DEFAULT", quantity: 3, marketplace_id: "A1RKKUPIHCS9HS"}],
  purchasable_offer: [{marketplace_id: "A1RKKUPIHCS9HS", currency: "EUR", audience: "ALL", our_price: [{schedule: [{value_with_tax: 139}]}], minimum_seller_allowed_price: [{schedule: [{value_with_tax: 111.2}]}], maximum_seller_allowed_price: [{schedule: [{value_with_tax: 180.7}]}]}],
  gpsr_manufacturer_reference: [{gpsr_manufacturer_email_address: "info@basicnet.it", marketplace_id: "A1RKKUPIHCS9HS"}], dsa_responsible_party_address: [{value: "info@basicnet.it", marketplace_id: "A1RKKUPIHCS9HS"}], gpsr_safety_attestation: [{value: true, marketplace_id: "A1RKKUPIHCS9HS"}]}}, "with the brand's contacts from the start");
equal({...db.raw.prepare("SELECT sku, kind, to_qty, to_price, status FROM amazon_writes ORDER BY id DESC LIMIT 1").get()}, {sku: "SIB", kind: "new_offer", to_qty: 3, to_price: 139, status: "accepted"});
previewErrors = ["100232"]; seen.length = 0;
opened = await m.openNewOffers(db, flows({"amazon:ES:catalog": "LIVE"}, ["amazon:ES:catalog"]), ndeps);
equal([opened.refused, opened.sent, seen.length, {...db.raw.prepare("SELECT state, reason FROM amazon_new_offers WHERE sku = 'EANOK'").get()}], [1, 0, 1, {state: "refused", reason: "100232"}], "an error in the check and nothing is sent");
previewErrors = [];
const lost = (n, state) => { for (let i = 0; i < n; i++) { db.raw.prepare("INSERT INTO products (id, shop_updated_at, fetched_at, node) VALUES (?1, '', 0, '{\"vendor\":\"Colmar Originals\"}')").run(`lost${state}${i}`); db.raw.prepare("INSERT INTO variants (id, product_id, title, sku, barcode, price, qty, product_updated_at, position, changed_at) VALUES (?1, ?1, 'S', ?1, '', '1', 1, '', 0, 0)").run(`lost${state}${i}`); db.raw.prepare("INSERT INTO amazon_opened (market, sku, kind, sent_at, state) VALUES ('ES', ?1, 'new_page', ?2, ?3)").run(`lost${state}${i}`, NOW - 1, state); } };
db.raw.exec("UPDATE amazon_new_offers SET state = 'ready', reason = NULL WHERE sku = 'EANOK'"); lost(3, "problem");
opened = await m.openNewOffers(db, flows({"amazon:ES:catalog": "LIVE"}, ["amazon:ES:catalog"]), ndeps);
equal([opened.ready, opened.sent], [0, 0], "three of the brand kept off sale and none on sale: no more go out in that country");
lost(1, "live");
opened = await m.openNewOffers(db, flows({"amazon:ES:catalog": "LIVE"}, ["amazon:ES:catalog"]), ndeps);
equal([opened.ready, opened.sent], [1, 1], "one on sale is enough to go on");
db.raw.exec("UPDATE amazon_new_offers SET state = 'ready', reason = NULL WHERE sku = 'EANOK'"); previewErrors = ["100632"];
equal((await m.openNewOffers(db, flows({"amazon:ES:catalog": "LIVE"}, ["amazon:ES:catalog"]), ndeps)).sent, 1, "Amazon misses the contacts it has not had yet: they are in the offer");
db.raw.exec("UPDATE amazon_new_offers SET state = 'ready', reason = NULL WHERE sku = 'EANOK'"); previewErrors = ["100632", "100232"];
equal([(await m.openNewOffers(db, flows({"amazon:ES:catalog": "LIVE"}, ["amazon:ES:catalog"]), ndeps)).sent, db.raw.prepare("SELECT reason FROM amazon_new_offers WHERE sku = 'EANOK'").get().reason], [0, "100232"], "nothing else is let through");
previewErrors = [];
// held up by the words on our offer in another country: they are put right there, and the offer waits its turn
db.raw.exec("UPDATE amazon_new_offers SET state = 'ready', reason = NULL WHERE sku = 'EANOK'; DELETE FROM amazon_writes");
const home = {sku: "EANOK", color: "Multicolore"}, patched = [];
const heldFetch = strict(async (url, init = {}) => {
  const u = new URL(url), q = u.searchParams, italian = q.get("marketplaceIds") === "APJ6JRA9NG5V4";
  if (!italian) return newFetch(url, init).then(r => (home.color === "Blu notte" || !q.get("mode") ? r : Response.json({status: "INVALID", issues: [{code: "8541", severity: "ERROR", message: `ASIN B0COLMAR01 “{color.value}” (Vendedor [it_IT: value "${home.color}"] / Amazon [it_IT: value "Blu notte", es_ES: value "Azul noche"]).`}]})));
  if ((init.method ?? "GET") === "GET") return Response.json({summaries: [{marketplaceId: "APJ6JRA9NG5V4", productType: "COAT"}], attributes: {color: [{value: home.color, language_tag: "it_IT", marketplace_id: "APJ6JRA9NG5V4"}]}, issues: []});
  const [patch] = JSON.parse(init.body).patches;
  if (!q.get("mode")) { patched.push([init.method, patch.path, patch.value[0].value, patch.value[0].standardized_values]); home.color = patch.value[0].value; }
  return Response.json({status: q.get("mode") ? "VALID" : "ACCEPTED", submissionId: "there", issues: []});
});
const liveCatalog = flows({"amazon:ES:catalog": "LIVE"}, ["amazon:ES:catalog"]);
opened = await m.openNewOffers(db, liveCatalog, {...ndeps, fetchImpl: heldFetch});
equal([opened.aligned, opened.sent, opened.refused, patched, db.raw.prepare("SELECT state FROM amazon_new_offers WHERE sku = 'EANOK'").get().state], [1, 0, 0, [["PATCH", "/attributes/color", "Blu notte", ["Blu"]]], "ready"], "the Italian offer takes the page's colour");
opened = await m.openNewOffers(db, liveCatalog, {...ndeps, fetchImpl: heldFetch});
equal([opened.sent, db.raw.prepare("SELECT market, kind FROM amazon_writes ORDER BY id").all().map(r => Object.values(r))], [1, [["IT", "words_there"], ["ES", "new_offer"]]], "and the next round opens the Spanish one");
db.raw.exec("UPDATE amazon_listings SET problem = NULL WHERE sku = 'SIB'");
await m.openNewOffers(db, flows({}), ndeps);
equal(db.raw.prepare("SELECT COUNT(*) AS n FROM amazon_new_offers WHERE sku = 'SIB'").get().n, 0, "the offer exists now: forgotten");

// ======== The picture of a market: only what changed is written =========================================================================
db = await newDb();
const row = (sku, over = {}) => ({sku, asin: "B0" + sku, status: "Active", channel: "DEFAULT", price: 10, qty: 1, want_price: 10, want_qty: 1, reason: null, vendor: "K-Way", problem: null, ...over});
await m.storeListings(db, "IT", [row("A"), row("B", {problem: "price"}), row("C")], 1000);
await m.storeListings(db, "FR", [row("A")], 1000);
await m.storeListings(db, "IT", [row("A"), row("B", {problem: "price", price: 11}), row("D", {problem: "missing"})], 2000);
equal(db.raw.prepare("SELECT market, sku, price, problem, problem_since, seen_at FROM amazon_listings ORDER BY market, sku").all().map(r => Object.values(r)), [["FR", "A", 10, null, null, 1000], ["IT", "A", 10, null, null, 1000], ["IT", "B", 11, "price", 1000, 2000], ["IT", "D", 10, "missing", 2000, 2000]],
  "unchanged rows are not touched, the age of a problem is kept, what disappeared goes, other countries stay");
await m.storeListings(db, "IT", [row("A"), row("B", {price: 11}), row("D", {problem: "missing"})], 3000);
equal(db.raw.prepare("SELECT problem, problem_since FROM amazon_listings WHERE market = 'IT' AND sku = 'B'").all().map(r => Object.values(r)), [[null, null]], "a solved problem is closed");
console.log(`marketplace writers: ${checks} checks passed`);
