import assert from "node:assert/strict";
import {build} from "esbuild";
import {memoryD1} from "./lib/d1-memory.mjs";

// The only thing this guard may ever do is lower a quantity to what Shopify has. Synthetic data, no network, no secret.
const built = await build({stdin: {contents: "export * from './src/marketplace-amazon-zero-guard.ts'; export * from './src/marketplace-cutover.ts'; export {BLOCKED_SKUS} from './src/marketplace-amazon-rules.ts'; export {ensureEngineSchema} from './src/marketplace-engine-store.ts';", resolveDir: process.cwd(), loader: "ts"},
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
  for (const r of rows) await db.prepare("INSERT INTO amazon_listings (market, sku, status, qty, want_qty, reason, problem, problem_since, seen_at) VALUES (?1, ?2, ?3, ?4, 0, ?5, ?6, ?7, ?7)").bind(r.market ?? "IT", r.sku, r.status ?? "Active", r.qty ?? 3, r.reason === undefined ? "not_for_sale_on_shopify" : r.reason, r.problem ?? "sells_without_stock", r.since ?? NOW).run();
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
  if (!init.method && amazonQty[sku] === "gone") return Response.json({errors: [{code: "NOT_FOUND"}]}, {status: 404});
  if (!init.method) return Response.json({sku, summaries: [{marketplaceId: market, productType: "HANDBAG"}], fulfillmentAvailability: [{fulfillmentChannelCode: "DEFAULT", quantity: amazonQty[sku] ?? 3}]});
  equal(init.method, "PATCH");
  const body = JSON.parse(init.body);
  const quantity = body.patches[0].value[0].quantity;
  equal(body.patches, [{op: "replace", path: "/attributes/fulfillment_availability", value: [{fulfillment_channel_code: "DEFAULT", quantity}]}], "the quantity, and nothing else");
  check(Number.isInteger(quantity) && quantity >= 0 && quantity < (amazonQty[sku] ?? 3), "always lower than what Amazon has");
  equal(body.productType, "HANDBAG");
  sent.push(`${market}/${sku}${quantity === 0 ? "" : "=" + quantity}`);
  return refuse ? Response.json({errors: [{code: "InvalidInput"}]}, {status: 400}) : Response.json({sku, status: "ACCEPTED", submissionId: "s-" + sku});
};
const guard = (db, mode, over = {}) => { sent = []; amazonQty ??= {}; return m.runZeroGuard(db, {MARKETPLACE_AMAZON_ZERO_GUARD: mode, AMAZON_SP_API_SELLER_ID: "A1SELLERFIXTURE"}, {query, token: async () => "t", fetchImpl, now: () => NOW, sleep: async () => {}, deadline: NOW + 60_000, sweptAt: NOW - 60_000, ...over}); };
amazonQty = {}; refuse = false;

const rows = [{sku: "A1"}, {sku: "A1", market: "FR"}, {sku: "A2"}, {sku: "A3"}, {sku: "B 'quoted'"}, {sku: "DRAFT"}, {sku: "NEVER-SEEN"}, {sku: "OFF", status: "Inactive"}, {sku: "12345", reason: "numeric_sku"}];
let db = await setup(rows);
let run = await guard(db, "off");
equal([run.candidates, sent], [0, []]);
run = await guard(db, "plan");
equal([run.candidates, run.to_zero, run.to_lower, run.restocked, run.unknown, run.zeroed, sent], [7, 5, 0, 1, ["NEVER-SEEN"], 0, []], "plan: says what it would do, sends nothing");
run = await guard(db, "on");
equal(sent, ["A13V1IB3VIYZZH/A1", "APJ6JRA9NG5V4/A1", "APJ6JRA9NG5V4/A2", "APJ6JRA9NG5V4/B 'quoted'", "APJ6JRA9NG5V4/DRAFT"], "never what is back in stock, unknown to Shopify, already off, or set aside by a rule");
equal([run.zeroed, run.failed, run.stopped], [5, 0, null]);
const log = db.raw.prepare("SELECT market, sku, kind, from_qty, to_qty, status, submission_id FROM amazon_writes ORDER BY id").all().map(r => ({...r}));
equal([log.length, log[0]], [5, {market: "FR", sku: "A1", kind: "zero_guard", from_qty: 3, to_qty: 0, status: "accepted", submission_id: "s-A1"}], "every write is recorded");
equal(db.raw.prepare("SELECT COUNT(*) AS n FROM amazon_listings WHERE problem IS NOT NULL").get().n, 4, "what was fixed is no longer a problem");
run = await guard(db, "on");
equal([run.candidates, run.to_zero, sent], [2, 0, []], "second round: nothing left to do");

// ---- the current writer deletes sold out offers: the report still lists them, Amazon no longer has them ----------------
amazonQty = {A1: "gone"};
db = await setup([...["IT", "DE", "FR", "ES"].map(market => ({sku: "A1", market})), {sku: "A2", market: "ES"}, {sku: "DRAFT", market: "IT"}]);
run = await guard(db, "on");
equal([run.already_right, run.zeroed, run.failed, run.stopped, sent.length], [4, 2, 0, null, 2], "gone is fine, and the others are still taken care of");
equal(db.raw.prepare("SELECT COUNT(*) AS n FROM amazon_listings WHERE problem IS NOT NULL OR qty > 0").get().n, 0);
amazonQty = {};

// ---- a SKU nobody knows, and the one that Amazon sells as another product --------------------------------------
const HOUR = 3_600_000;
db = await setup([{sku: "NEVER-SEEN", since: NOW - HOUR + 1}, {sku: "NEVER-SEEN", market: "FR", since: NOW - HOUR}, {sku: "SPR_SP15052", reason: "sku_blocked", market: "DE"}]);
run = await guard(db, "on");
equal([run.to_zero, run.zeroed, run.unknown, sent], [2, 2, ["NEVER-SEEN"], ["A1PA6795UKMFR9/SPR_SP15052", "A13V1IB3VIYZZH/NEVER-SEEN"]], "unknown for an hour: zero; just appeared: wait; wrong product: zero whatever the stock");
equal(db.raw.prepare("SELECT kind FROM amazon_writes ORDER BY id").all().map(r => r.kind), ["zero_guard", "zero_unknown_sku"]);

// ---- more pieces than Shopify has: down to the real number, never up ----------------------------------------------
db = await setup([{sku: "A3", qty: 7, problem: "too_many", reason: null}, {sku: "A3", qty: 5, market: "DE", problem: "too_many", reason: null}, {sku: "A2", market: "ES", problem: "too_many", reason: null}, {sku: "UNTRACKED", qty: 9, problem: "too_many", reason: null}]);
amazonQty = {A3: 7}; shop.UNTRACKED = null;
run = await guard(db, "on");
equal([run.to_zero, run.to_lower, run.restocked, run.zeroed, run.lowered, sent], [1, 1, 2, 1, 1, ["A1RKKUPIHCS9HS/A2", "APJ6JRA9NG5V4/A3=5"]], "lowered to five; sold out in the meantime: zero; already right or not counted by Shopify: untouched");
equal(db.raw.prepare("SELECT kind, from_qty, to_qty FROM amazon_writes ORDER BY id").all().map(r => ({...r})), [{kind: "zero_guard", from_qty: 3, to_qty: 0}, {kind: "lower_guard", from_qty: 7, to_qty: 5}]);
equal({...db.raw.prepare("SELECT qty, problem FROM amazon_listings WHERE market = 'IT' AND sku = 'A3'").get()}, {qty: 5, problem: null});
db = await setup([{sku: "A3", qty: 7, problem: "too_many", reason: null}]);
amazonQty = {A3: 4};
run = await guard(db, "on");
equal([run.lowered, run.already_right, sent], [0, 1, []], "Amazon sold some meanwhile and has fewer than Shopify: never raised");
equal(db.raw.prepare("SELECT qty FROM amazon_listings").get().qty, 4);
delete shop.UNTRACKED;

amazonQty = {A1: 0};
db = await setup([{sku: "A1"}, {sku: "A2"}]);
run = await guard(db, "on");
equal([run.already_right, run.zeroed, sent], [1, 1, ["APJ6JRA9NG5V4/A2"]], "Amazon already at zero: no write");
amazonQty = {};

// ---- when something looks wrong it stops -------------------------------------------------------------------------
db = await setup([{sku: "A1"}]);
equal((await guard(db, "on", {sweptAt: NOW - 3_600_000})).stopped, "catalogue_not_fresh");
equal(sent, []);
const many = Array.from({length: m.MAX_ZEROES_PER_RUN + 1}, (_, i) => ({sku: "MANY" + i}));
db = await setup(many);
run = await guard(db, "on", {query: async (_d, {query: filter}) => ({productVariants: {pageInfo: {hasNextPage: false}, nodes: many.filter(x => filter.includes(`'${x.sku}'`)).map(x => ({sku: x.sku, inventoryQuantity: 0, product: {status: "ACTIVE", publishedAt: null}}))}})});
equal([run.stopped, run.to_zero, sent], ["too_many_at_once", 101, []], "too many at once is a reading problem until a person says otherwise");
equal(db.raw.prepare("SELECT severity FROM alerts WHERE kind = 'zero_guard' AND resolved_at IS NULL").get().severity, "high");
db = await setup([{sku: "A1"}, {sku: "A2"}]);
run = await guard(db, "on", {query: async () => ({productVariants: {pageInfo: {hasNextPage: true}, nodes: []}})});
equal([run.to_zero, run.unknown.length, sent], [0, 2, []], "an incomplete answer from Shopify proves nothing");
await assert.rejects(guard(db, "on", {query: async () => ({})}), /zero_guard_stock_invalid/); checks++;
equal(sent, []);
refuse = true;
db = await setup(Array.from({length: 9}, (_, i) => ({sku: "A1", market: ["IT", "DE", "FR", "ES"][i] ?? "IT"})).slice(0, 4).concat([{sku: "A2"}, {sku: "DRAFT"}, {sku: "B 'quoted'"}]));
run = await guard(db, "on");
equal([run.stopped, run.failed, run.zeroed], ["amazon_refuses", 5, 0], "five refusals in a row: stop");
equal(db.raw.prepare("SELECT COUNT(*) AS n FROM amazon_listings WHERE problem IS NOT NULL").get().n, 7, "nothing is marked as fixed");

// ---- the offers on another article's page: read at every heartbeat, because the current writer puts them back every hour -----
refuse = false;
const hold = (db, mode, over = {}) => { sent = []; return m.holdBlocked(db, {MARKETPLACE_AMAZON_ZERO_GUARD: mode, AMAZON_SP_API_SELLER_ID: "A1SELLERFIXTURE"}, {token: async () => "t", fetchImpl, now: () => NOW, sleep: async () => {}, deadline: NOW + 60_000, ...over}); };
const held = [...m.BLOCKED_SKUS];
check(held.length > 0 && held.every(sku => typeof sku === "string" && sku.trim() === sku), "the list is made of seller SKUs");
const [H1, H2, H3, H4] = held;
const calm = {status: "Active", problem: null, reason: "sku_blocked", qty: 0};
const setHeld = async rows => { const db = await setup([]); for (const r of rows) await db.prepare("INSERT INTO amazon_listings (market, sku, status, qty, want_qty, reason, problem, seen_at) VALUES (?1, ?2, ?3, ?4, 0, ?5, ?6, ?7)").bind(r.market ?? "IT", r.sku, r.status ?? calm.status, r.qty ?? 0, r.reason ?? calm.reason, r.problem ?? null, NOW).run(); return db; };
db = await setHeld([{sku: H1}, {sku: H1, market: "FR"}, {sku: H2, status: "Inactive"}, {sku: H3}, {sku: H4, market: "ES"}, {sku: "A3", reason: null}, {sku: "A1", problem: "sells_without_stock", qty: 3}]);
amazonQty = {[H1]: 2, [H2]: 1, [H3]: 0, [H4]: "gone", A3: 5, A1: 3};
equal([await hold(db, "off"), sent], [{mode: "off", offers: 0, at_zero: 0, back_on_sale: 0, zeroed: 0, failed: 0, stopped: null}, []], "off: does not even look");
run = await hold(db, "plan");
equal([run.offers, run.at_zero, run.back_on_sale, run.zeroed, sent], [5, 2, 3, 0, []], "plan: reads and counts, sends nothing");
run = await hold(db, "on");
equal([run.offers, run.at_zero, run.back_on_sale, run.zeroed, run.failed, run.stopped], [5, 2, 3, 3, 0, null]);
equal(sent.toSorted(), [`A13V1IB3VIYZZH/${H1}`, `APJ6JRA9NG5V4/${H1}`, `APJ6JRA9NG5V4/${H2}`].toSorted(), "back to zero whatever the report said, also when the report called it off; nobody else is touched");
equal(db.raw.prepare("SELECT sku, kind, from_qty, to_qty, status FROM amazon_writes ORDER BY sku, from_qty").all().map(r => ({...r})).length, 3, "only what was written is recorded, not every reading");
equal({...db.raw.prepare("SELECT kind, to_qty, status FROM amazon_writes LIMIT 1").get()}, {kind: "zero_guard", to_qty: 0, status: "accepted"});
amazonQty = Object.fromEntries(held.map(sku => [sku, 0]));
run = await hold(db, "on");
equal([run.at_zero, run.back_on_sale, sent], [5, 0, []], "already at zero: no write");
equal(await hold(await setHeld([{sku: "A3", reason: null}]), "on", {token: async () => { throw new Error("no token needed"); }}), {mode: "on", offers: 0, at_zero: 0, back_on_sale: 0, zeroed: 0, failed: 0, stopped: null}, "nothing set aside: Amazon is not asked");
db = await setHeld(held.slice(0, 9).map(sku => ({sku})));
amazonQty = {}; refuse = true;
run = await hold(db, "on");
equal([run.stopped, run.zeroed, run.failed, sent.length], ["amazon_refuses", 0, 8, 8], "refused again and again: stop until the next heartbeat");
equal(db.raw.prepare("SELECT COUNT(*) AS n FROM amazon_writes WHERE status LIKE 'refused%'").get().n, 8, "refusals are recorded");
refuse = false;
run = await hold(db, "on", {deadline: NOW});
equal([run.stopped, sent], ["time_over", []]);
await assert.rejects(m.holdBlocked(db, {MARKETPLACE_AMAZON_ZERO_GUARD: "on"}, {token: async () => "t", fetchImpl, now: () => NOW, sleep: async () => {}, deadline: NOW + 60_000}), /amazon_seller_missing/); checks++;
equal([(await hold(db, "on", {fetchImpl: async () => { throw new Error("network"); }})).failed, sent], [8, []], "Amazon out of reach: nothing is written");
equal(m.zeroGuardMode({MARKETPLACE_AMAZON_ZERO_GUARD: "on", MARKETPLACE_KILL_SWITCH: "true"}), "plan", "the kill switch stops this one too");
console.log(`marketplace amazon zero guard: ${checks} checks passed`);
