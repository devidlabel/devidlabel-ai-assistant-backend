import assert from "node:assert/strict";
import {build} from "esbuild";

// Synthetic data only. fetch is always mocked: this suite never contacts Spartoo,
// Shopify or Amazon and never reads a real secret.
const bundle = async entry => {
  const built = await build({entryPoints: [entry], bundle: true, format: "esm", platform: "neutral", write: false, logLevel: "silent"});
  return import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));
};
const s = await bundle("src/marketplace-spartoo.ts");
const routes = await bundle("src/marketplace-cutover-routes.ts");

let checks = 0;
const equal = (actual, expected, message) => {assert.deepEqual(actual, expected, message); checks++;};
const check = (value, message) => {assert(value, message); checks++;};
const throwsMsg = (fn, message) => {assert.throws(fn, e => e.message === message, message); checks++;};
const rejectsMsg = async (fn, message) => {await assert.rejects(fn, e => e.message === message, message); checks++;};

const SECRET = "ABCDEF0123456789";
const env = {SPARTOO_PARTNER_ID: SECRET, MARE_BUSINESS_ACCESS_TOKEN: "test-bearer-token"};

// ---- XML reader -----------------------------------------------------------
const doc = s.parseXml(`<?xml version="1.0"?><!-- c --><a><b x="1>2">1 &amp; 2 &#65;&#x42;</b><c/><d><![CDATA[<raw & text>]]></d></a>`);
equal(doc.name, "a");
equal(s.textOf(doc, "b"), "1 & 2 AB");
equal(s.child(doc, "c")?.children.length, 0);
equal(s.textOf(doc, "d"), "<raw & text>");
for (const bad of ["", "<a>", "<a></b>", "<!DOCTYPE a [<!ENTITY x 'y'>]><a/>", "<a/><b/>", "<a><![CDATA[x</a>", "plain"])
  throwsMsg(() => s.parseXml(bad), "spartoo_xml_invalid");
throwsMsg(() => s.parseXml("<a>".repeat(60) + "</a>".repeat(60)), "spartoo_xml_invalid");

// ---- Dates (Europe/Rome assumption) --------------------------------------------
equal(s.toSpartooDate(Date.parse("2026-12-22T15:30:00Z")), "2026-12-22:16:30:00");
equal(s.toSpartooDate(Date.parse("2026-07-01T10:00:00Z")), "2026-07-01:12:00:00");
equal(s.spartooLocalToIso("2026-12-22 16:30:00"), "2026-12-22T15:30:00.000Z");
equal(s.spartooLocalToIso("2026-07-01T12:00:00"), "2026-07-01T10:00:00.000Z");
equal(s.spartooLocalToIso("2026-07-01:12:00:00"), "2026-07-01T10:00:00.000Z");
equal(s.spartooLocalToIso("garbage"), null);

// ---- Orders ---------------------------------------------------------------------
const PII = ["Mario", "Rossi", "Via Fittizia 1", "mario.rossi@example.invalid", "+390000000", "40100"];
const ordersXml = `<root><orders>
<order><orders_id>900001</orders_id>
<customers><customers_firstname><![CDATA[Mario]]></customers_firstname><customers_lastname>Rossi</customers_lastname>
<customers_street_address>Via Fittizia 1</customers_street_address><customers_postcode>40100</customers_postcode>
<customers_email_address>mario.rossi@example.invalid</customers_email_address><customers_telephone>+390000000</customers_telephone></customers>
<delivery><delivery_firstname>Mario</delivery_firstname><delivery_lastname>Rossi</delivery_lastname>
<delivery_street_address>Via Fittizia 1</delivery_street_address><delivery_country>IT</delivery_country></delivery>
<payment_method>card</payment_method><shipping_price>0</shipping_price><shipping_name>BRT</shipping_name><order_total>89.90</order_total>
<orders_status_name>Da verificare</orders_status_name><orders_status_id>11</orders_status_id>
<date_purchased>2026-12-20 09:15:00</date_purchased><last_modified>2026-12-20 09:16:30</last_modified>
<products>
<product><products_reference>7654321098</products_reference><products_name>Polo</products_name><products_qty>2</products_qty><products_spartoo>5</products_spartoo>
<products_manufacturers>Marca</products_manufacturers><products_size>L</products_size><products_size_reference>7654321098_L</products_size_reference>
<products_color>Blu</products_color><products_price_unit>49.90</products_price_unit><products_price_unit_with_reduce>44.95</products_price_unit_with_reduce><products_final_price>89.90</products_final_price></product>
<product><products_reference>7654321099</products_reference><products_qty>x</products_qty></product>
</products></order>
<order><orders_id>900002</orders_id>
<delivery><delivery_firstname>Anna</delivery_firstname><delivery_lastname>Bianchi</delivery_lastname>
<relay_info><relay_id>1505</relay_id><relay_name>Punto</relay_name><relay_country_iso>FR</relay_country_iso></relay_info></delivery>
<order_total>50,00</order_total><orders_status_name>Spedito</orders_status_name><orders_status_id>3</orders_status_id>
<date_purchased>2026-12-19 10:00:00</date_purchased><last_modified>2026-12-19 18:00:00</last_modified>
<products><product><products_reference>11</products_reference><products_qty>1</products_qty><products_size_reference>11_42</products_size_reference></product></products>
<errors><error><id>7</id><description>x</description></error></errors></order>
</orders><statut><id>1</id><description>OK</description></statut></root>`;
const parsed = s.parseSpartooOrders(ordersXml);
equal(parsed.code, 1);
equal(parsed.orders.length, 2);
const o1 = parsed.orders[0];
equal([o1.id, o1.status_id, o1.delivery_country, o1.relay_delivery, o1.order_total], ["900001", 11, "IT", false, 89.9]);
equal(o1.modified_at_iso, "2026-12-20T08:16:30.000Z");
equal(o1.lines.length, 1, "a line with an invalid quantity is dropped and reported");
equal(o1.line_errors, ["line_quantity_invalid"]);
equal([o1.lines[0].unit_price, o1.lines[0].final_price, o1.lines[0].size_reference], [44.95, 89.9, "7654321098_L"]);
equal([parsed.orders[1].relay_delivery, parsed.orders[1].delivery_country, parsed.orders[1].order_total], [true, "FR", 50]);
equal(parsed.orders[1].line_errors, ["order_error_7"]);
const serialized = JSON.stringify(parsed);
for (const value of PII) check(!serialized.includes(value), `parser must not extract personal data: ${value}`);
const failing = s.parseSpartooOrders(`<root><statut><id>-429</id><description>x</description></statut></root>`);
equal([failing.code, failing.orders.length, s.explainSpartooCode("export_orders", failing.code)], [-429, 0, "rate_limited"]);
equal(s.explainSpartooCode("maj_orders", -9), "status_unchanged");
equal(s.explainSpartooCode("maj_stock_batch", -18), "stock_identical");
equal(s.explainSpartooCode("maj_orders", -999), "code_-999");
throwsMsg(() => s.parseSpartooOrders("<other/>"), "spartoo_xml_unexpected_root");

// Live-verified success shape: no <statut> block at all, empty root <errors/>.
const noStatutOk = s.parseSpartooOrders(`<root><errors/><orders><order><orders_id>5</orders_id><orders_status_id>3</orders_status_id><products><product><products_reference>11</products_reference><products_qty>1</products_qty><products_size_reference>22</products_size_reference></product></products></order></orders></root>`);
equal([noStatutOk.code, noStatutOk.orders.length, s.explainSpartooCode("export_orders", noStatutOk.code)], [1, 1, "ok"]);
const noStatutEmpty = s.parseSpartooOrders(`<root><errors/><orders/></root>`);
equal([noStatutEmpty.code, noStatutEmpty.orders.length], [1, 0]);
const noStatutRootError = s.parseSpartooOrders(`<root><errors><error><id>9</id></error></errors><orders/></root>`);
equal(noStatutRootError.code, null, "root-level errors without statut are never read as ok");
const noStatutNoOrders = s.parseSpartooOrders(`<root><errors/></root>`);
equal(noStatutNoOrders.code, null, "no statut and no orders container stays unparsed");
equal(s.parseSpartooOrders(`<root><statut><id>-2</id></statut><errors/><orders/></root>`).code, -2, "an explicit statut always wins");

const summary = s.summarizeSpartooOrders(parsed.orders);
equal(summary.orders, 2);
equal(summary.lines, 2);
equal(summary.customer_data_returned, false);
equal(summary.reference_shapes, {"9{10}": 1, "9{2}": 1});
equal(summary.size_reference_shapes, {"9{10}_A": 1, "9{2}_9{2}": 1});
equal(summary.by_status, {"11:Da verificare": 1, "3:Spedito": 1});
equal(summary.relay_deliveries, 1);
for (const value of PII) check(!JSON.stringify(summary).includes(value), "summary must not contain personal data");

// ---- Ledger snapshots (same validator as Amazon) ------------------------------------
const prepared = s.prepareSpartooOrderObservations(parsed.orders);
equal(prepared.length, 2);
equal(prepared[0].snapshot.provider, "spartoo");
equal(prepared[0].snapshot.order_id, "900001");
equal(prepared[0].snapshot.fulfillment_status, "11");
equal(prepared[0].snapshot.items[0].seller_sku, null, "SKU mapping unverified -> null");
equal(prepared[0].snapshot.source_updated_at, "2026-12-20T08:16:30.000Z");
check(prepared.every(p => p.needsReview));
check(!JSON.stringify(prepared).includes(SECRET));
throwsMsg(() => s.prepareSpartooOrderObservations([{...parsed.orders[0], modified_at_iso: null}]), "spartoo_order_stage_invalid_order");
throwsMsg(() => s.prepareSpartooOrderObservations([parsed.orders[0], parsed.orders[0]]), "spartoo_order_stage_invalid_order");
throwsMsg(() => s.prepareSpartooOrderObservations([{...parsed.orders[0], lines: []}]), "spartoo_order_stage_invalid_order");
const seen = [];
const staged = await s.stageSpartooOrdersReadOnly(parsed.orders, {observeMarketplaceOrder: async snapshot => {seen.push(snapshot.order_id); return {status: "RECORDED"};}});
equal(seen, ["900001", "900002"]);
equal([staged.recorded, staged.provider_write_calls, staged.sku_mapping_verified, staged.import_state], [2, 0, false, "SHADOW_ONLY"]);
await rejectsMsg(() => s.stageSpartooOrdersReadOnly(parsed.orders, {observeMarketplaceOrder: async () => ({status: "WEIRD"})}), "spartoo_order_stage_unverified_ledger_outcome");

// ---- HTTP: partner id only in the POST body, never in output or errors ----------------
const calls = [];
const mockFetch = (body, status = 200) => async (url, init) => {calls.push({url, init}); return new Response(body, {status});};
const read = await s.readSpartooOrders(env, {sinceMs: Date.parse("2026-12-20T00:00:00Z"), status: 11}, {fetchImpl: mockFetch(ordersXml)});
equal([read.http, read.code, read.code_text, read.orders.length], [200, 1, "ok", 2]);
equal(calls[0].url, "https://sws.spartoo.it/mp/xml_export_orders.php");
equal(calls[0].init.method, "POST");
const sent = new URLSearchParams(calls[0].init.body.toString());
equal([sent.get("partenaire"), sent.get("date"), sent.get("statut")], [SECRET, "2026-12-20:01:00:00", "11"]);
check(!JSON.stringify(read).includes(SECRET));
await rejectsMsg(() => s.readSpartooOrders({}, {sinceMs: 0}, {fetchImpl: mockFetch("")}), "spartoo_partner_id_missing");
await rejectsMsg(() => s.readSpartooOrders({SPARTOO_PARTNER_ID: "short"}, {sinceMs: 0}, {fetchImpl: mockFetch("")}), "spartoo_partner_id_missing");
await rejectsMsg(() => s.readSpartooOrders(env, {sinceMs: 0, status: 5000}, {fetchImpl: mockFetch("")}), "spartoo_status_invalid");
await assert.rejects(() => s.readSpartooOrders(env, {sinceMs: 0}, {fetchImpl: async () => {throw new Error("boom " + SECRET);}}),
  e => e.message === "spartoo_request_failed" && !e.message.includes(SECRET)); checks++;
await rejectsMsg(() => s.readSpartooOrders(env, {sinceMs: 0}, {fetchImpl: mockFetch("<html>not xml")}), "spartoo_xml_invalid");
// Reply shape: names and counts only, never order content.
const shapeXml = `<root><orders><order><orders_id>9001</orders_id><shipping_name>${"Mario Rossi"}</shipping_name></order></orders></root>`;
const shapeNoStatut = s.spartooResponseShape(shapeXml);
equal(shapeNoStatut, {root: "root", children: ["orders"], order_count: 1, statut: null});
check(!JSON.stringify(shapeNoStatut).includes("Mario"), "shape never carries order content");
equal(s.spartooResponseShape("<root><statut><id>-428</id><description>inactive</description></statut></root>"),
  {root: "root", children: ["statut"], order_count: 0, statut: {id: "-428", description: "inactive"}});
equal(s.spartooResponseShape("not xml"), null);
// Transport failures are classified without leaking the id; redirects are never followed.
const redirectCalls = [];
await rejectsMsg(() => s.readSpartooOrders(env, {sinceMs: 0}, {fetchImpl: async (url, init) => {redirectCalls.push(init.redirect); return new Response("", {status: 302, headers: {Location: "https://other.example/x"}});}}), "spartoo_redirect_302");
equal(redirectCalls, ["manual"]);
await rejectsMsg(() => s.readSpartooOrders(env, {sinceMs: 0}, {fetchImpl: async () => {const e = new Error("t"); e.name = "TimeoutError"; throw e;}}), "spartoo_timeout");
const netErr = await s.readSpartooOrders(env, {sinceMs: 0}, {fetchImpl: async () => {throw new Error("Network connection lost.");}}).catch(e => e);
equal([netErr.message, netErr.detail], ["spartoo_request_failed", "Network connection lost."]);
const leakErr = await s.readSpartooOrders(env, {sinceMs: 0}, {fetchImpl: async () => {throw new Error("bad " + SECRET.toLowerCase());}}).catch(e => e);
equal([leakErr.message, leakErr.detail], ["spartoo_request_failed", undefined], "detail holding the id is dropped");
const urlErr = await s.readSpartooOrders(env, {sinceMs: 0}, {fetchImpl: async () => {throw new Error("failed https://sws.spartoo.it/mp/x?partenaire=1");}}).catch(e => e);
equal(urlErr.detail, undefined, "detail with URL characters is dropped");


// ---- Writes are refused by the registry until a person hands the flow over -------------------
const before = calls.length;
await rejectsMsg(() => s.writeSpartoo(env, "maj_orders", {oID: "1", statut: "2"}, {flow: "order_import", item: "1"}, {fetchImpl: mockFetch("")}),
  "spartoo_write_blocked:channable_owner");
const liveEnv = {...env,
  MARKETPLACE_CUTOVER_MODES: JSON.stringify({"spartoo:*:*": "LIVE"}),
  MARKETPLACE_CHANNABLE_DISABLED: JSON.stringify(["spartoo:IT:order_import"]),
  MARKETPLACE_CANARY_KEYS: JSON.stringify({"spartoo:IT:stock": ["A"]})};
await rejectsMsg(() => s.writeSpartoo(liveEnv, "maj_stock_batch", {xml: "<catalogue/>"}, {flow: "stock", item: "A"}, {fetchImpl: mockFetch("")}),
  "spartoo_write_blocked:channable_not_attested_disabled");
await rejectsMsg(() => s.writeSpartoo({...liveEnv, MARKETPLACE_KILL_SWITCH: "true"}, "maj_orders", {oID: "1", statut: "2"}, {flow: "order_import", item: "1"}, {fetchImpl: mockFetch("")}),
  "spartoo_write_blocked:kill_switch");
equal(calls.length, before, "no provider call was made by a refused write");

// ---- Order status planning (documented transitions) -----------------------------------------
equal(s.planOrderUpdate({orderId: "9", currentStatus: 11, target: 2}), {ok: true, service: "maj_orders", params: {oID: "9", statut: "2"}});
equal(s.planOrderUpdate({orderId: "9", currentStatus: 2, target: 3, tracking: "179123456"}),
  {ok: true, service: "maj_orders", params: {oID: "9", statut: "3", tracking_number: "179123456"}});
equal(s.planOrderUpdate({orderId: "9", currentStatus: 2, target: 3}), {ok: false, reason: "tracking_required_or_invalid"});
equal(s.planOrderUpdate({orderId: "9", currentStatus: 2, target: 3, tracking: "a b"}), {ok: false, reason: "tracking_required_or_invalid"});
equal(s.planOrderUpdate({orderId: "9", currentStatus: 2, target: 3, tracking: "https://services.brt.it/it/tracking?CD=179123456789012"}).ok, true, "full address of the carrier page");
equal(s.planOrderUpdate({orderId: "9", currentStatus: 2, target: 3, tracking: "http://services.brt.it/x?y=1"}).ok, false);
equal(s.planOrderUpdate({orderId: "9", currentStatus: 2, target: 3, tracking: "https://a.b/x\" onclick"}).ok, false);
equal(s.planOrderUpdate({orderId: "9", currentStatus: 11, target: 3, tracking: "179123456"}), {ok: false, reason: "status_3_only_from_2"});
equal(s.planOrderUpdate({orderId: "9", currentStatus: 2, target: 2}), {ok: false, reason: "status_unchanged"});
equal(s.planOrderUpdate({orderId: "9", currentStatus: 2, target: 41}), {ok: true, service: "maj_orders", params: {oID: "9", statut: "41"}});
equal(s.planOrderUpdate({orderId: "9", currentStatus: 3, target: 41}), {ok: false, reason: "status_41_not_from_3_or_41"});
equal(s.planOrderUpdate({orderId: "9", currentStatus: 2, target: 45}), {ok: false, reason: "status_45_47_only_from_3"});
equal(s.planOrderUpdate({orderId: "9", currentStatus: 3, target: 47}), {ok: true, service: "maj_orders", params: {oID: "9", statut: "47"}});
equal(s.planOrderUpdate({orderId: "bad id!", currentStatus: 11, target: 2}), {ok: false, reason: "order_id_invalid"});
const multi = s.planOrderUpdate({orderId: "9", currentStatus: 2, target: 3,
  parcels: [{tracking: "179AAA111", products: [{reference: "76", size: "L<"}, {reference: "77", size: "M"}]}, {tracking: "179BBB222", products: [{reference: "78", size: "40"}]}]});
check(multi.ok && !("statut" in multi.params) && !("tracking_number" in multi.params), "multi-parcel replaces statut/tracking_number");
equal(multi.params.xml, "<root><parcel><tracking>179AAA111</tracking><products>" +
  "<product><products_reference>76</products_reference><products_size><![CDATA[L<]]></products_size></product>" +
  "<product><products_reference>77</products_reference><products_size><![CDATA[M]]></products_size></product></products></parcel>" +
  "<parcel><tracking>179BBB222</tracking><products><product><products_reference>78</products_reference><products_size><![CDATA[40]]></products_size></product></products></parcel></root>");
equal(s.parseXml(multi.params.xml).children.length, 2, "generated parcel XML is well formed");
throwsMsg(() => s.buildParcelXml([]), "spartoo_parcels_invalid");
throwsMsg(() => s.buildParcelXml([{tracking: "179AAA111", products: [{reference: "7&1", size: "M"}]}]), "spartoo_parcels_invalid");
throwsMsg(() => s.buildParcelXml([{tracking: "x", products: [{reference: "1", size: "M"}]}]), "spartoo_parcels_invalid");

// ---- Stock / price batch ---------------------------------------------------------------------------
const stockXml = s.buildStockBatchXml([
  {reference_partenaire: "7654321098", sizes: [{size_reference: "7654321098_L", quantity: 3, prices: {IT: 49.9, FR: 52}}, {size_reference: "7654321098_M", quantity: 0}]},
]);
equal(stockXml, "<catalogue><products><product><reference_partenaire>7654321098</reference_partenaire><size_list>" +
  "<size><size_reference>7654321098_L</size_reference><size_quantity>3</size_quantity><languages>" +
  "<language><code>IT</code><product_price>49.90</product_price></language><language><code>FR</code><product_price>52.00</product_price></language></languages></size>" +
  "<size><size_reference>7654321098_M</size_reference><size_quantity>0</size_quantity></size></size_list></product></products></catalogue>");
equal(s.parseXml(stockXml).name, "catalogue");
for (const product of [
  {reference_partenaire: "bad ref", sizes: [{size_reference: "a", quantity: 1}]},
  {reference_partenaire: "ok", sizes: []},
  {reference_partenaire: "ok", sizes: [{size_reference: "a", quantity: -1}]},
  {reference_partenaire: "ok", sizes: [{size_reference: "a", quantity: 1.5}]},
  {reference_partenaire: "ok", sizes: [{size_reference: "a b", quantity: 1}]},
  {reference_partenaire: "ok", sizes: [{size_reference: "a", quantity: 1, prices: {it: 10}}]},
  {reference_partenaire: "ok", sizes: [{size_reference: "a", quantity: 1, prices: {IT: 10.123}}]},
  {reference_partenaire: "ok", sizes: [{size_reference: "a", quantity: 1, prices: {IT: 0}}]},
]) throwsMsg(() => s.buildStockBatchXml([product]), "spartoo_stock_batch_invalid");
throwsMsg(() => s.buildStockBatchXml([]), "spartoo_stock_batch_invalid");
const many = Array.from({length: 450}, (_, i) => ({reference_partenaire: `P${i}`, sizes: Array.from({length: 10}, (_, j) => ({size_reference: `P${i}_${j}`, quantity: 1}))}));
const chunks = s.chunkStockBatch(many);
equal(chunks.map(c => c.reduce((n, p) => n + p.sizes.length, 0)), [2000, 2000, 500]);
check(chunks.every(c => s.buildStockBatchXml(c).length > 0));
throwsMsg(() => s.buildStockBatchXml(many.slice(0, 201)), "spartoo_stock_batch_too_large");
const stockResponse = s.parseStockBatchResponse(`<catalogue><products>
<product><reference_partenaire>A</reference_partenaire><size_list><size><size_reference>A_1</size_reference><errors>1</errors></size><size><size_reference>A_2</size_reference><errors>-18</errors></size></size_list></product>
<product><reference_partenaire>B</reference_partenaire><size_list><size><size_reference>B_1</size_reference><errors>-31</errors></size><size><size_reference></size_reference><errors>-13</errors></size></size_list></product>
</products></catalogue>`);
equal(stockResponse, {top_code: null, by_code: {ok: 1, stock_identical: 1, size_reference_unknown: 1, size_reference_missing: 1}, failed_sizes: 2});
equal(s.parseStockBatchResponse(`<catalogue><products></products><errors>-1</errors></catalogue>`).top_code, -1);
// The same codes written as a list, as the other services do (seen live on 29 December 2026 for a size just sold).
const listed = sizes => `<root><errors>1</errors><catalogue><products><product><reference_partenaire>A</reference_partenaire><errors>1</errors><size_list>${sizes}</size_list></product></products></catalogue></root>`;
const size = (ref, errors) => `<size><size_reference>${ref}</size_reference><errors>${errors}</errors></size>`;
const nested = s.parseStockBatchResponse(listed(
  size("A_1", "<error><id>-18</id><description>x</description></error>") + size("A_2", "<error><id>1</id></error>") +
  size("A_3", "<error><id>1</id></error><error><id>-31</id></error>") + size("A_4", "<error>-18</error>")));
equal(nested, {top_code: 1, by_code: {stock_identical: 2, ok: 1, size_reference_unknown: 1}, failed_sizes: 1});
const strange = s.parseStockBatchResponse(listed(size("A_1", "<error><libelle>testo libero</libelle><num>7</num></error>")));
equal([strange.by_code, strange.failed_sizes], [{unparsed: 1}, 1]);
equal(strange.unread, "product_errors=1 size=size_reference:A_1,errors:error(libelle+num=7)");

// ---- Documented call limits ---------------------------------------------------------------------------------
const limits = s.spartooHourlyLimits({products: 1177, sizes: 2252, ordersLastMonth: 6});
equal(limits.limits, {import_and_stock_batch: 11, export_and_status_products: 2354, stock_unit: 1000, orders_and_returns: 100});
equal(limits.safe.import_and_stock_batch, 5);
equal(limits.min_minutes_between_stock_batches, 12);

// ---- Endpoints -------------------------------------------------------------------------------------------------
const get = (path, token = "test-bearer-token", method = "GET") =>
  new Request("https://worker.test" + path, {method, headers: token ? {Authorization: `Bearer ${token}`} : {}});
const handler = (request, e = env, deps = {}) => routes.handleMarketplaceCutoverRequest(request, e, deps);
equal(await handler(get("/other")), null);
equal((await handler(get("/internal/marketplace/cutover", null))).status, 401);
equal((await handler(get("/internal/marketplace/cutover", "wrong"))).status, 401);
equal((await handler(get("/internal/marketplace/cutover", "x", "POST"))).status, 401, "auth is checked before method");
equal((await handler(get("/internal/marketplace/cutover", "test-bearer-token", "POST"))).status, 405);
equal((await handler(get("/internal/marketplace/cutover"), {...env, MARE_BUSINESS_ACCESS_TOKEN: undefined})).status, 401);
equal((await handler(get("/internal/marketplace/cutover", "job-runner-token"), {...env, MARE_BUSINESS_ACCESS_TOKEN: undefined, DAILY_PULSE_ACCESS_TOKEN: "job-runner-token"})).status, 200);
equal((await handler(get("/internal/marketplace/cutover", "wrong"), {...env, DAILY_PULSE_ACCESS_TOKEN: "job-runner-token"})).status, 401);
equal((await handler(get("/internal/marketplace/spartoo", "job-runner-token"), {...env, DAILY_PULSE_ACCESS_TOKEN: "job-runner-token"})).status, 200);
const cutover = await (await handler(get("/internal/marketplace/cutover"), env, {readShadowStatus: async () => ({healthy: true}), now: () => 1_000})).json();
equal([cutover.ok, cutover.provider_writes, cutover.signals.shopify_shadow_healthy, cutover.signals.spartoo_partner_id_configured], [true, 0, true, true]);
equal(cutover.channels.length, 30);
check(!JSON.stringify(cutover).includes(SECRET), "cutover report must not leak the partner id");
const unknownShadow = await (await handler(get("/internal/marketplace/cutover"), env, {readShadowStatus: async () => {throw new Error("down");}})).json();
equal(unknownShadow.signals.shopify_shadow_healthy, null);

const status = await (await handler(get("/internal/marketplace/spartoo"), env, {now: () => 5_000})).json();
equal([status.partner_id_configured, status.write_services_enabled, status.provider_writes], [true, false, 0]);
check(!JSON.stringify(status).includes(SECRET));
equal((await (await handler(get("/internal/marketplace/spartoo"), {MARE_BUSINESS_ACCESS_TOKEN: "test-bearer-token"})).json()).partner_id_configured, false);
equal((await handler(get("/internal/marketplace/spartoo?probe=orders"), {MARE_BUSINESS_ACCESS_TOKEN: "test-bearer-token"})).status, 503);
equal((await handler(get("/internal/marketplace/spartoo?probe=nope"))).status, 400);
equal((await handler(get("/internal/marketplace/spartoo?probe=orders&hours=0"))).status, 400);
equal((await handler(get("/internal/marketplace/spartoo?probe=orders&hours=500"))).status, 400);
equal((await handler(get("/internal/marketplace/spartoo?probe=orders&status=abc"))).status, 400);
calls.length = 0;
const probe = await handler(get("/internal/marketplace/spartoo?probe=orders&hours=48&status=11"), env, {fetchImpl: mockFetch(ordersXml), now: () => 1_800_000_000_000});
equal(probe.status, 200);
const probeBody = await probe.json();
equal([probeBody.spartoo_code, probeBody.summary.orders, probeBody.summary.customer_data_returned, probeBody.window_hours], [1, 2, false, 48]);
const probeText = JSON.stringify(probeBody);
check(!probeText.includes(SECRET), "probe must not leak the partner id");
for (const value of PII) check(!probeText.includes(value), "probe must not leak customer data");
equal(calls.length, 1);
equal((await handler(get("/internal/marketplace/spartoo?probe=orders"), env, {fetchImpl: mockFetch(ordersXml), now: () => 1_800_000_005_000})).status, 429, "second probe within the gap is throttled");
equal(calls.length, 1, "throttled probe made no provider call");
const limited = await (await handler(get("/internal/marketplace/spartoo?probe=orders"), env, {fetchImpl: mockFetch(`<root><statut><id>-429</id></statut></root>`), now: () => 1_800_000_100_000})).json();
equal([limited.spartoo_code, limited.spartoo_code_text, limited.summary], [-429, "rate_limited", null]);
const failed = await handler(get("/internal/marketplace/spartoo?probe=orders"), env, {fetchImpl: async () => {throw new Error(SECRET);}, now: () => 1_800_000_200_000});
equal(failed.status, 502);
const failedText = await failed.text();
check(!failedText.includes(SECRET) && failedText.includes("spartoo_request_failed"));
const failedDetail = await (await handler(get("/internal/marketplace/spartoo?probe=orders"), env, {fetchImpl: async () => {throw new Error("Network connection lost.");}, now: () => 1_800_000_300_000})).json();
equal([failedDetail.error, failedDetail.error_detail], ["spartoo_request_failed", "Network connection lost."]);
const redirected = await (await handler(get("/internal/marketplace/spartoo?probe=orders"), env, {fetchImpl: async () => new Response("", {status: 301}), now: () => 1_800_000_400_000})).json();
equal(redirected.error, "spartoo_redirect_301");
const noStatut = await (await handler(get("/internal/marketplace/spartoo?probe=orders"), env, {fetchImpl: mockFetch(`<root><orders><order><orders_id>9001</orders_id><orders_status_id>2</orders_status_id><shipping_name>Mario Rossi</shipping_name></order></orders></root>`), now: () => 1_800_000_500_000})).json();
equal([noStatut.spartoo_code, noStatut.spartoo_code_text, noStatut.summary?.orders, noStatut.response_shape.statut, noStatut.response_shape.order_count], [1, "ok", 1, null, 1]);
check(!JSON.stringify(noStatut).includes("Mario"), "probe without status block still returns no customer data");

// ---- Amazon restricted-data probe (mocked: no real Amazon call, no real secret) -------------------------------------
const AMZ = {AMAZON_SP_API_CLIENT_ID: "amzn1.application-oa2-client.TESTCLIENT", AMAZON_SP_API_CLIENT_SECRET: "TESTSECRET0123456789", AMAZON_SP_API_REFRESH_TOKEN: "Atzr|TESTREFRESH0123456789"};
const AMZ_ENV = {...env, ...AMZ};
const RDT_SECRET = "RDT-TOKEN-MUST-NEVER-LEAK";
const amazonCalls = [];
const amazonFetch = ({grantAll = true, onlyShipping = false} = {}) => async (url, init) => {
  amazonCalls.push({url: String(url), body: String(init?.body ?? "")});
  if (String(url).includes("/auth/o2/token")) return new Response(JSON.stringify({access_token: "LWA-ACCESS"}), {status: 200});
  const elements = JSON.parse(String(init.body)).restrictedResources[0].dataElements;
  const allowed = grantAll || (onlyShipping && elements.length === 1 && elements[0] === "shippingAddress");
  return allowed
    ? new Response(JSON.stringify({restrictedDataToken: RDT_SECRET, expiresIn: 3600}), {status: 200})
    : new Response(JSON.stringify({errors: [{code: "Unauthorized", message: "Access to requested resource is denied. buyer@example.test"}]}), {status: 403});
};
equal((await handler(get("/internal/marketplace/amazon", null))).status, 401);
equal((await handler(get("/internal/marketplace/amazon"), env)).status, 200);
equal((await (await handler(get("/internal/marketplace/amazon"), env)).json()).sp_api_credentials_configured, false);
equal((await (await handler(get("/internal/marketplace/amazon"), AMZ_ENV)).json()).sp_api_credentials_configured, true);
equal((await handler(get("/internal/marketplace/amazon?probe=x"), AMZ_ENV)).status, 400);
equal((await handler(get("/internal/marketplace/amazon?probe=rdt"), env, {now: () => 1_800_001_000_000})).status, 503, "no credentials: nothing is called");
const granted = await handler(get("/internal/marketplace/amazon?probe=rdt"), AMZ_ENV, {fetchImpl: amazonFetch(), now: () => 1_800_002_000_000});
const grantedBody = await granted.json();
equal([granted.status, grantedBody.orders_buyer_data_role_granted, grantedBody.attempts.length, grantedBody.provider_writes], [200, true, 1, 0]);
const grantedText = JSON.stringify(grantedBody);
for (const hidden of [RDT_SECRET, "LWA-ACCESS", AMZ.AMAZON_SP_API_CLIENT_SECRET, AMZ.AMAZON_SP_API_REFRESH_TOKEN])
  check(!grantedText.includes(hidden), "amazon probe must not leak tokens or secrets");
equal(amazonCalls.length, 2, "one LWA call and one restricted-data call");
equal(JSON.parse(amazonCalls[1].body).restrictedResources[0], {method: "GET", path: "/orders/v0/orders", dataElements: ["buyerInfo", "shippingAddress"]});
equal((await handler(get("/internal/marketplace/amazon?probe=rdt"), AMZ_ENV, {fetchImpl: amazonFetch(), now: () => 1_800_002_005_000})).status, 429, "amazon probe is throttled");
amazonCalls.length = 0;
const denied = await handler(get("/internal/marketplace/amazon?probe=rdt"), AMZ_ENV, {fetchImpl: amazonFetch({grantAll: false}), now: () => 1_800_003_000_000});
const deniedBody = await denied.json();
equal([deniedBody.orders_buyer_data_role_granted, deniedBody.attempts.map(a => [a.elements.join("+"), a.http, a.granted, a.error_code])],
  [false, [["buyerInfo+shippingAddress", 403, false, "Unauthorized"], ["buyerInfo", 403, false, "Unauthorized"], ["shippingAddress", 403, false, "Unauthorized"]]]);
check(!JSON.stringify(deniedBody).includes("buyer@example.test"), "error text with an address is dropped");
equal(deniedBody.attempts.map(a => a.error_message), [null, null, null]);
const plainMsg = await (await handler(get("/internal/marketplace/amazon?probe=rdt"), AMZ_ENV, {
  fetchImpl: async url => String(url).includes("/auth/o2/token") ? new Response(JSON.stringify({access_token: "x"}), {status: 200})
    : new Response(JSON.stringify({errors: [{code: "InvalidInput", message: "Request has missing or invalid parameters"}]}), {status: 400}),
  now: () => 1_800_003_500_000})).json();
equal(plainMsg.attempts[0].error_message, "Request has missing or invalid parameters");
equal(plainMsg.attempts[0].body_keys, ["errors"]);
const partial = await (await handler(get("/internal/marketplace/amazon?probe=rdt"), AMZ_ENV, {fetchImpl: amazonFetch({grantAll: false, onlyShipping: true}), now: () => 1_800_004_000_000})).json();
equal([partial.orders_buyer_data_role_granted, partial.attempts.map(a => a.granted)], [false, [false, false, true]]);
const lwaDown = await handler(get("/internal/marketplace/amazon?probe=rdt"), AMZ_ENV, {fetchImpl: async () => new Response("{}", {status: 400}), now: () => 1_800_005_000_000});
equal([lwaDown.status, (await lwaDown.json()).error], [502, "amazon_lwa_failed"]);
const boom = await handler(get("/internal/marketplace/amazon?probe=rdt"), AMZ_ENV, {fetchImpl: async () => {throw new Error(AMZ.AMAZON_SP_API_CLIENT_SECRET);}, now: () => 1_800_006_000_000});
equal(boom.status, 502);
check(!(await boom.text()).includes(AMZ.AMAZON_SP_API_CLIENT_SECRET), "failure must not echo secrets");

console.log(`marketplace spartoo adapter: ${checks} checks passed`);
