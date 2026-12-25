import assert from "node:assert/strict";
import {build} from "esbuild";
import {memoryD1} from "./lib/d1-memory.mjs";

// The pages of our own brand follow the shop, one writer at a time, and only when switched on. Synthetic data.
const built = await build({stdin: {contents: "export * from './src/marketplace-amazon-own-keeper.ts'; export {ownPageWords} from './src/marketplace-amazon-own-pages.ts'; export {ensureEngineSchema} from './src/marketplace-engine-store.ts';", resolveDir: process.cwd(), loader: "ts"},
  bundle: true, format: "esm", platform: "neutral", write: false, logLevel: "silent"});
const m = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));
let checks = 0;
const equal = (a, b, message) => {assert.deepEqual(a, b, message); checks++;};
const check = (v, message) => {assert(v, message); checks++;};

const HOUR = 3_600_000, DAY = 24 * HOUR, MARKETS = {APJ6JRA9NG5V4: "IT", A1PA6795UKMFR9: "DE", A13V1IB3VIYZZH: "FR", A1RKKUPIHCS9HS: "ES"};
const names = (over = {}) => ({MARKETPLACE_AMAZON_OWN_PAGES: "plan", AMAZON_SP_API_SELLER_ID: "A1SELLERFIXTURE", ...over});
equal([{}, {MARKETPLACE_AMAZON_OWN_PAGES: "yes"}, names(), names({MARKETPLACE_AMAZON_OWN_PAGES: " ON "}), names({MARKETPLACE_AMAZON_OWN_PAGES: "on", MARKETPLACE_KILL_SWITCH: "true"})].map(m.ownPagesMode), ["off", "off", "plan", "on", "plan"]);

const color = value => [{value}], size = (s, more = {}) => [{size: s, size_class: "numeric", ...more}];
const ours = {item_name: [{value: "Devid Label Chinohose Herren, Camel, IT 48"}], color: color("Camel"), bottoms_size: size("numeric_48")};
equal([
  m.wrongOn("DE", ours, {}), m.wrongOn("DE", ours, {...ours, bottoms_size: size("numeric_42")}), m.wrongOn("DE", ours, {...ours, item_name: [{value: "Devid Label Pantaloni"}]}), m.wrongOn("DE", ours, {...ours, item_name: [{value: "Devid Label Chinohose Herren, Camel, IT 48 ", language_tag: "de_DE", marketplace_id: "x"}]}),
  m.wrongOn("DE", {...ours, bottoms_size: [{waist_size: "numeric_31", inseam_size: "numeric_32"}]}, {...ours, bottoms_size: [{waist_size: "numeric_31", inseam_size: "numeric_30"}]}),
], [["size", "colour", "title"], ["size"], ["title"], [], ["size"]], "abroad the country's own size, our colour and our title");
equal([
  m.wrongOn("IT", {...ours, color: color("Cammello")}, {}), m.wrongOn("IT", {...ours, color: color("Cammello")}, {...ours, item_name: [{value: "Un altro titolo"}], color: color("Beige chiaro")}), m.wrongOn("IT", {...ours, color: color("Cammello")}, {...ours, color: color("Multicolore")}), m.wrongOn("IT", {...ours, color: color("Cammello")}, {...ours, color: color("Cammello"), bottoms_size: size("numeric_50")}),
], [[], [], ["colour"], ["size"]], "in Italy only a wrong size or another colour");

/** products: [title, type, {sku: size}, over]. Every article is on sale in the given countries. */
const shop = async (products, markets = ["IT", "DE"]) => {
  const db = memoryD1(); await m.ensureEngineSchema(db);
  for (const [i, [title, type, sizes, over = {}]] of products.entries()) {
    const id = `gid://shopify/Product/${i + 1}`;
    await db.prepare("INSERT INTO products (id, shop_updated_at, fetched_at, node) VALUES (?1, '', 1, ?2)").bind(id, JSON.stringify({title, vendor: "Devid Label", productType: type, descriptionHtml: "<p>97% cotone, 3% elastan</p>", psc1: {value: "Uomo"}, ...over})).run();
    for (const [n, [sku, s]] of Object.entries(sizes).entries()) {
      await db.prepare("INSERT INTO variants (id, product_id, title, sku, barcode, price, compare_at, qty, product_updated_at, position, changed_at) VALUES (?1, ?2, ?3, ?4, NULL, '100', '100', 2, '', ?5, 0)").bind(`gid://shopify/ProductVariant/${i}${n}`, id, s, sku, n).run();
      for (const market of markets) await db.prepare("INSERT INTO amazon_listings (market, sku, status, qty, want_qty, vendor, problem, seen_at) VALUES (?1, ?2, 'Active', 2, 2, 'Devid Label', NULL, 0)").bind(market, sku).run();
    }
  }
  return db;
};
/** Amazon as a store of attributes by country and article. */
const amazon = () => {
  const held = new Map(), calls = [];
  let answer = () => null;
  const at = (market, sku) => `${market} ${sku}`;
  return {
    held, calls, say: f => { answer = f; }, set: (market, sku, attributes) => held.set(at(market, sku), attributes),
    fetchImpl: async (input, init = {}) => {
      const url = new URL(String(input)), sku = decodeURIComponent(url.pathname.split("/").pop()), market = MARKETS[url.searchParams.get("marketplaceIds")], step = init.method !== "PATCH" ? "read" : url.searchParams.get("mode") === "VALIDATION_PREVIEW" ? "check" : "write";
      equal([url.pathname.split("/").at(-2), init.redirect, init.headers["x-amz-access-token"]], ["A1SELLERFIXTURE", "manual", "t"]);
      calls.push(`${step} ${market} ${sku}`);
      const other = answer(step, market, sku);
      if (other) return other;
      if (step === "read") return held.has(at(market, sku)) ? Response.json({sku, attributes: held.get(at(market, sku))}) : Response.json({}, {status: 404});
      const {patches} = JSON.parse(init.body);
      if (step === "write") held.set(at(market, sku), {...held.get(at(market, sku)), ...Object.fromEntries(patches.map(p => [p.path.split("/").pop(), p.value]))});
      return Response.json({status: step === "check" ? "VALID" : "ACCEPTED", submissionId: "s1", issues: []});
    },
  };
};
let now = 100 * DAY;
const go = (db, a, env = names(), over = {}) => { a.calls.length = 0; return m.keepOwnPages(db, env, {token: async () => "t", fetchImpl: a.fetchImpl, now: () => now, sleep: async () => {}, deadline: now + 300_000, workers: 1, ...over}); };
const table = db => Object.fromEntries(db.raw.prepare("SELECT market, sku, state, fixes, detail FROM amazon_own_pages ORDER BY market, sku").all().map(r => [`${r.market} ${r.sku}`, [r.state, r.fixes, r.detail].filter(Boolean).join(" | ")]));
const alerts = db => db.raw.prepare("SELECT severity, title FROM alerts WHERE resolved_at IS NULL").all().map(r => `${r.severity}: ${r.title}`);
const ON = names({MARKETPLACE_AMAZON_OWN_PAGES: "on"});

// ---- off, then only looking -----------------------------------------------------------------------------------------
const CHINO = ["Stanford - Pantalone Chino - Classic", "Pantaloni", {"DL_CH-COL108_46": "46", "DL_CH-COL108_48": "48"}];
let db = await shop([CHINO, ["Llorente - Giacca in Jersey - Soft", "Giacche e cappotti", {"DL_LLORENTE CORDA_M": "M"}], ["Jacko", "Giacche e cappotti", {"DL_NOT_OURS_M": "M"}, {vendor: "K-Way"}]]), a = amazon();
await db.prepare("UPDATE amazon_listings SET status = 'Inactive' WHERE sku = 'DL_CH-COL108_46' AND market = 'IT'").run();
await db.prepare("INSERT INTO amazon_page_check (asin, sku, market, kind, verdict, checked_at) VALUES ('B0TIE00001', 'DL_LLORENTE CORDA_M', 'IT', 'NECKTIE', 'ok', 0)").run();
const right = async (market, sku) => (await m.ownPageWords(db, market, [sku])).items[0].attributes;
a.set("IT", "DL_CH-COL108_48", {...await right("IT", "DL_CH-COL108_48"), item_name: [{value: "Pantaloni di Davide, 48"}], product_description: [{value: "Un altro testo"}]});
a.set("DE", "DL_CH-COL108_46", await right("DE", "DL_CH-COL108_46"));
a.set("DE", "DL_CH-COL108_48", {color: color("Mehrfarbig"), bottoms_size: size("numeric_42")});
let run = await go(db, a, names({MARKETPLACE_AMAZON_OWN_PAGES: "off"}));
equal([run.mode, run.waiting, a.calls, table(db)], ["off", 0, [], {}]);
run = await go(db, a);
equal([run.waiting, run.read, run.right, run.would_fix, run.skipped, run.sent], [5, 3, 2, 1, 2, 0], "articles on sale of our own brand, and nothing is written");
equal(a.calls, ["read DE DL_CH-COL108_46", "read DE DL_CH-COL108_48", "check DE DL_CH-COL108_48", "read IT DL_CH-COL108_48"], "Amazon checks only what would be sent");
equal(table(db), {"DE DL_CH-COL108_46": "right", "DE DL_CH-COL108_48": "planned | size,colour,title", "DE DL_LLORENTE CORDA_M": "skipped | page_is_NECKTIE", "IT DL_CH-COL108_48": "right", "IT DL_LLORENTE CORDA_M": "skipped | page_is_NECKTIE"}, "an Italian title of another hand is left alone");
equal(alerts(db), ["medium: Pagine Amazon del nostro marchio da correggere: 1 (DE 1)"]);
equal(db.raw.prepare("SELECT COUNT(*) AS n FROM amazon_writes").get().n, 0);
run = await go(db, a);
equal([run.waiting, a.calls, alerts(db).length], [0, [], 1], "once is enough, and what is to do stays in sight");

// ---- the shop sells a piece, the shop changes a text -------------------------------------------------------------------
now += HOUR;
await db.prepare("UPDATE products SET fetched_at = 2, node = json_set(node, '$.shopUpdatedAt', 'x') WHERE id = 'gid://shopify/Product/1'").run();
run = await go(db, a);
equal([run.waiting, a.calls, db.raw.prepare("SELECT DISTINCT fetched_at FROM amazon_own_pages WHERE sku LIKE 'DL_CH%'").all().map(r => r.fetched_at)], [0, [], [2]], "nothing a page is made of has changed");
const describe = (text, at) => db.prepare("UPDATE products SET fetched_at = ?2, node = json_set(node, '$.descriptionHtml', ?1) WHERE id = 'gid://shopify/Product/1'").bind(text, at).run();
await describe("<p>Un pantalone da portare ogni giorno. 97% cotone, 3% elastan</p>", 3);
run = await go(db, a);
equal([run.waiting, run.right, table(db)["DE DL_CH-COL108_46"], table(db)["IT DL_CH-COL108_48"]], [3, 1, "right", "planned | text"], "the Italian text is on the Italian page; abroad only what it says about the article");
await describe("<p>Un pantalone da portare ogni giorno. 100% cotone</p>", 4);
run = await go(db, a);
equal([run.waiting, run.would_fix, table(db)["DE DL_CH-COL108_46"], table(db)["IT DL_CH-COL108_48"]], [3, 3, "planned | text", "planned | text"], "a new fact in the shop reaches every page");

// ---- switched on --------------------------------------------------------------------------------------------------------
now += HOUR;
a.say((step, market, sku) => step === "check" && sku.endsWith("_46") ? Response.json({status: "INVALID", issues: [{code: "90220", severity: "ERROR", message: "x", attributeNames: ["closure"]}]}) : null);
run = await go(db, a, ON);
equal([run.sent, run.refused, run.would_fix, table(db)["DE DL_CH-COL108_46"], table(db)["DE DL_CH-COL108_48"], table(db)["IT DL_CH-COL108_48"]], [2, 1, 0, "refused | text | 90220:closure | x", "sent | size,colour,title", "sent | text"], "what Amazon finds wrong is not written");
equal(a.calls.filter(c => c.startsWith("write")), ["write DE DL_CH-COL108_48", "write IT DL_CH-COL108_48"]);
equal(db.raw.prepare("SELECT market, sku, kind, to_qty, to_price, status FROM amazon_writes").all().map(r => ({...r})), ["DE", "IT"].map(market => ({market, sku: "DL_CH-COL108_48", kind: "own_page", to_qty: null, to_price: null, status: "accepted"})));
equal(a.held.get("DE DL_CH-COL108_48").bottoms_size[0].size, "numeric_48");
equal(alerts(db), ["medium: Pagine Amazon del nostro marchio: 1 correzioni non accettate, 0 riscritte da un altro programma"]);
a.say(() => null);
run = await go(db, a, ON);
equal([run.waiting, a.calls], [0, []]);

// ---- the day after: still ours, or written over ------------------------------------------------------------------------
const sentAt = now;
now += DAY + HOUR;
a.set("DE", "DL_CH-COL108_48", {...a.held.get("DE DL_CH-COL108_48"), item_name: [{value: "DEVID LABEL Pantalone"}]});
run = await go(db, a, ON);
equal([run.waiting, run.rewritten, run.sent, a.calls, table(db)["DE DL_CH-COL108_48"]], [2, 1, 0, ["read DE DL_CH-COL108_48", "read IT DL_CH-COL108_48"], "rewritten | title"], "two writers would go on for ever");
equal({...db.raw.prepare("SELECT state, at, looked_at FROM amazon_own_pages WHERE market = 'IT' AND sku = 'DL_CH-COL108_48'").get()}, {state: "sent", at: sentAt, looked_at: now}, "the date it went out stays");
run = await go(db, a, ON);
equal([run.waiting, a.calls], [0, []]);
const LIVE = {...ON, MARKETPLACE_CUTOVER_MODES: JSON.stringify({"amazon:DE:catalog": "LIVE"}), MARKETPLACE_CHANNABLE_DISABLED: JSON.stringify(["amazon:DE:catalog"])};
run = await go(db, a, LIVE);
equal([run.waiting, run.sent, a.calls, table(db)["DE DL_CH-COL108_48"]], [1, 1, ["read DE DL_CH-COL108_48", "check DE DL_CH-COL108_48", "write DE DL_CH-COL108_48"], "sent | title"], "taken up again once the catalogue of that country is ours");
now += 2 * DAY;
a.set("DE", "DL_CH-COL108_48", {...a.held.get("DE DL_CH-COL108_48"), color: color("Schwarz")});
run = await go(db, a, LIVE);
equal([run.sent, table(db)["DE DL_CH-COL108_48"]], [1, "sent | colour"]);
now += 15 * DAY;
run = await go(db, a, {...LIVE, MARKETPLACE_KILL_SWITCH: "true"});
equal([run.mode, run.waiting, run.sent, a.calls.some(c => c.startsWith("write"))], ["plan", 5, 0, false], "every two weeks each page is looked at again, and the kill switch stops the writing");

// ---- Amazon is busy, or has lost the offer ------------------------------------------------------------------------------
db = await shop([CHINO], ["DE"]); a = amazon();
a.say(() => Response.json({}, {status: 429}));
run = await go(db, a, ON);
equal([run.stopped, run.read, table(db)], ["amazon_http_429", 0, {}], "it stays due");
a.set("DE", "DL_CH-COL108_48", {}); a.set("DE", "DL_CH-COL108_46", {});
let first = true;
a.say(step => step === "write" && first ? (first = false, Response.json({}, {status: 503})) : null);
run = await go(db, a, ON);
equal([run.sent, table(db), db.raw.prepare("SELECT status FROM amazon_writes ORDER BY id").all().map(r => r.status)], [1, {"DE DL_CH-COL108_48": "sent | size,colour,title"}, ["refused_503", "accepted"]], "a write Amazon could not take is tried again at the next round");
a.say((step, market, sku) => sku.endsWith("_46") ? Response.json({}, {status: 404}) : null);
run = await go(db, a, ON);
equal([run.waiting, table(db)["DE DL_CH-COL108_46"]], [1, "gone"]);
await assert.rejects(go(await shop([CHINO], ["DE"]), a, names({AMAZON_SP_API_SELLER_ID: ""})), /amazon_seller_missing/); checks++;

// ---- a hundred alone, the others if those are still on sale ----------------------------------------------------------------
const many = Object.fromEntries(Array.from({length: 130}, (_, i) => [`DL_MANY${String(i).padStart(3, "0")}-NERO_48`, "48"]));
db = await shop([["Stanford - Pantalone Chino - Classic", "Pantaloni", many]]); a = amazon();
for (const market of ["IT", "DE"]) for (const sku of Object.keys(many)) a.set(market, sku, {color: color(market === "IT" ? "Multicolore" : "Mehrfarbig")});
run = await go(db, a, ON);
equal([run.waiting, run.sent, a.calls.every(c => c.includes(" DE "))], [260, 100, true], "abroad first");
run = await go(db, a, ON);
equal([run.waiting, run.sent, a.calls], [160, 0, []], "then it waits for Amazon");
now += 4 * HOUR;
await db.prepare("UPDATE amazon_listings SET problem = 'not_active' WHERE market = 'DE' AND sku < 'DL_MANY006'").run();
run = await go(db, a, ON);
equal([run.held, run.sent, a.calls, alerts(db)], [true, 0, [], ["high: Pagine Amazon del nostro marchio: invii fermati, 6 offerte su 100 uscite dalla vendita dopo la correzione"]], "six out of a hundred is too many");
await db.prepare("UPDATE amazon_listings SET problem = NULL").run();
now += 300_000;
run = await go(db, a, ON);
equal([run.held, run.sent, run.waiting, alerts(db)], [false, 160, 160, []]);
check(db.raw.prepare("SELECT COUNT(*) AS n FROM amazon_own_pages WHERE state = 'sent'").get().n === 260);

console.log(`marketplace amazon own pages keeper: ${checks} checks passed`);
