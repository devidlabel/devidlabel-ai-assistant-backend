import assert from "node:assert/strict";
import {build} from "esbuild";
import {memoryD1} from "./lib/d1-memory.mjs";

// The only thing this guard may ever do is send "quantity 0". Synthetic data, no network, no secret.
const built = await build({stdin: {contents: "export * from './src/marketplace-amazon-zero-guard.ts'; export * from './src/marketplace-cutover.ts'; export {ensureEngineSchema} from './src/marketplace-engine-store.ts';", resolveDir: process.cwd(), loader: "ts"},
  bundle: true, format: "esm", platform: "neutral", write: false, logLevel: "silent"});
const m = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));
let checks = 0;
const equal = (actual, expected, message) => {assert.deepEqual(actual, expected, message); checks++;};
const check = (value, message) => {assert(value, message); checks++;};

// ---- switch -----------------------------------------------------------------------------------------------
equal([{}, {MARKETPLACE_AMAZON_ZERO_GUARD: "off"}, {MARKETPLACE_AMAZON_ZERO_GUARD: "yes"}, {MARKETPLACE_AMAZON_ZERO_GUARD: "plan"}, {MARKETPLACE_AMAZON_ZERO_GUARD: "on"}, {MARKETPLACE_AMAZON_ZERO_GUARD: "on", MARKETPLACE_KILL_SWITCH: "true"}].map(m.zeroGuardMode), ["off", "off", "off", "plan", "on", "plan"], "off unless said otherwise; the kill switch turns writing into planning");

const NOW = Date.parse("2026-12-23T16:00:00Z");
const setup = async rows => {
  const db = memoryD1();
  await m.ensureEngineSchema(db);
  for (const r of rows) await db.prepare("INSERT INTO amazon_listings (market, sku, status, qty, want_qty, reason, problem, problem_since, seen_at) VALUES (?1, ?2, ?3, ?4, 0, ?5, 'sells_without_stock', ?6, ?6)").bind(r.market ?? "IT", r.sku, r.status ?? "Active", r.qty ?? 3, r.reason ?? "not_for_sale_on_shopify", NOW).run();
  return db;
};
const shop = {A1: 0, A2: -1, A3: 5, "B 'quoted'": 0, DRAFT: 4};
const query = async (document, {query: filter}) => {
  check(document.trim().startsWith("query"), "only reads Shopify");
  const nodes = Object.entries(shop).filter(([sku]) => filter.includes(`sku:'${sku.replace(/'/g, "\\'")}'`)).map(([sku, qty]) => ({sku, inventoryQuantity: qty, product: {status: sku === "DRAFT" ? "DRAFT" : "ACTIVE", publishedAt: null}}));
  if (filter.includes("A1")) nodes.push({sku: "A1-SIMILAR", inventoryQuantity: 9, product: {status: "ACTIVE", publishedAt: null}});
  return {productVariants: {pageInfo: {hasNextPage: false}, nodes}};
};
let sent, amazonQty, refuse;
const fetchImpl = async (input, init = {}) => {
  const url = new URL(String(input)), sku = decodeURIComponent(url.pathname.split("/").pop()), market = url.searchParams.get("marketplaceIds");
  equal([url.origin, init.redirect], ["https://sellingpartnerapi-eu.amazon.com", "manual"]);
  if (!init.method) return Response.json({sku, summaries: [{marketplaceId: market, productType: "HANDBAG"}], fulfillmentAvailability: [{fulfillmentChannelCode: "DEFAULT", quantity: amazonQty[sku] ?? 3}]});
  equal(init.method, "PATCH");
  const body = JSON.parse(init.body);
  equal(body.patches, [{op: "replace", path: "/attributes/fulfillment_availability", value: [{fulfillment_channel_code: "DEFAULT", quantity: 0}]}], "zero, and nothing else");
  equal(body.productType, "HANDBAG");
  sent.push(`${market}/${sku}`);
  return refuse ? Response.json({errors: [{code: "InvalidInput"}]}, {status: 400}) : Response.json({sku, status: "ACCEPTED", submissionId: "s-" + sku});
};
const guard = (db, mode, over = {}) => { sent = []; amazonQty ??= {}; return m.runZeroGuard(db, {MARKETPLACE_AMAZON_ZERO_GUARD: mode, AMAZON_SP_API_SELLER_ID: "A1SELLERFIXTURE"}, {query, token: async () => "t", fetchImpl, now: () => NOW, sleep: async () => {}, deadline: NOW + 60_000, sweptAt: NOW - 60_000, ...over}); };
amazonQty = {}; refuse = false;

const rows = [{sku: "A1"}, {sku: "A1", market: "FR"}, {sku: "A2"}, {sku: "A3"}, {sku: "B 'quoted'"}, {sku: "DRAFT"}, {sku: "NEVER-SEEN"}, {sku: "OFF", status: "Inactive"}, {sku: "SPR_SP15052", reason: "sku_blocked"}];
let db = await setup(rows);
let run = await guard(db, "off");
equal([run.candidates, sent], [0, []]);
run = await guard(db, "plan");
equal([run.candidates, run.planned, run.restocked, run.unknown, run.zeroed, sent], [7, 5, 1, ["NEVER-SEEN"], 0, []], "plan: says what it would do, sends nothing");
run = await guard(db, "on");
equal(sent, ["A13V1IB3VIYZZH/A1", "APJ6JRA9NG5V4/A1", "APJ6JRA9NG5V4/A2", "APJ6JRA9NG5V4/B 'quoted'", "APJ6JRA9NG5V4/DRAFT"], "never what is back in stock, unknown to Shopify, already off, or set aside by a rule");
equal([run.zeroed, run.failed, run.stopped], [5, 0, null]);
const log = db.raw.prepare("SELECT market, sku, kind, from_qty, to_qty, status, submission_id FROM amazon_writes ORDER BY id").all().map(r => ({...r}));
equal([log.length, log[0]], [5, {market: "FR", sku: "A1", kind: "zero_guard", from_qty: 3, to_qty: 0, status: "accepted", submission_id: "s-A1"}], "every write is recorded");
equal(db.raw.prepare("SELECT COUNT(*) AS n FROM amazon_listings WHERE problem IS NOT NULL").get().n, 4, "what was fixed is no longer a problem");
equal({...db.raw.prepare("SELECT severity, resolved_at FROM alerts WHERE kind = 'zero_guard'").get()}, {severity: "medium", resolved_at: null}, "the SKU Shopify does not know is left to a person");
run = await guard(db, "on");
equal([run.candidates, run.planned, sent], [2, 0, []], "second round: nothing left to do");

amazonQty = {A1: 0};
db = await setup([{sku: "A1"}, {sku: "A2"}]);
run = await guard(db, "on");
equal([run.already_zero, run.zeroed, sent], [1, 1, ["APJ6JRA9NG5V4/A2"]], "Amazon already at zero: no write");
amazonQty = {};

// ---- when something looks wrong it stops -------------------------------------------------------------------------
db = await setup([{sku: "A1"}]);
equal((await guard(db, "on", {sweptAt: NOW - 3_600_000})).stopped, "catalogue_not_fresh");
equal(sent, []);
const many = Array.from({length: m.MAX_ZEROES_PER_RUN + 1}, (_, i) => ({sku: "MANY" + i}));
db = await setup(many);
run = await guard(db, "on", {query: async (_d, {query: filter}) => ({productVariants: {pageInfo: {hasNextPage: false}, nodes: many.filter(x => filter.includes(`'${x.sku}'`)).map(x => ({sku: x.sku, inventoryQuantity: 0, product: {status: "ACTIVE", publishedAt: null}}))}})});
equal([run.stopped, run.planned, sent], ["too_many_at_once", 81, []], "too many at once is a reading problem until a person says otherwise");
equal(db.raw.prepare("SELECT severity FROM alerts WHERE kind = 'zero_guard' AND resolved_at IS NULL").get().severity, "high");
db = await setup([{sku: "A1"}, {sku: "A2"}]);
run = await guard(db, "on", {query: async () => ({productVariants: {pageInfo: {hasNextPage: true}, nodes: []}})});
equal([run.planned, run.unknown.length, sent], [0, 2, []], "an incomplete answer from Shopify proves nothing");
await assert.rejects(guard(db, "on", {query: async () => ({})}), /zero_guard_stock_invalid/); checks++;
equal(sent, []);
refuse = true;
db = await setup(Array.from({length: 9}, (_, i) => ({sku: "A1", market: ["IT", "DE", "FR", "ES"][i] ?? "IT"})).slice(0, 4).concat([{sku: "A2"}, {sku: "DRAFT"}, {sku: "B 'quoted'"}]));
run = await guard(db, "on");
equal([run.stopped, run.failed, run.zeroed], ["amazon_refuses", 5, 0], "five refusals in a row: stop");
equal(db.raw.prepare("SELECT COUNT(*) AS n FROM amazon_listings WHERE problem IS NOT NULL").get().n, 7, "nothing is marked as fixed");
console.log(`marketplace amazon zero guard: ${checks} checks passed`);
