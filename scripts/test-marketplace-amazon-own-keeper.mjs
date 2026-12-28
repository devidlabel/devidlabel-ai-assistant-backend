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
const names = (over = {}) => ({MARKETPLACE_AMAZON_OWN_PAGES: "plan", AMAZON_SP_API_SELLER_ID: "A1SELLERFIXTURE", ...over}), ON = names({MARKETPLACE_AMAZON_OWN_PAGES: "on"});
equal([{}, {MARKETPLACE_AMAZON_OWN_PAGES: "yes"}, names(), names({MARKETPLACE_AMAZON_OWN_PAGES: " ON "}), {...ON, MARKETPLACE_KILL_SWITCH: "true"}].map(m.ownPagesMode), ["off", "off", "plan", "on", "plan"]);

// ---- what a page says ------------------------------------------------------------------------------------------------
equal([["Graublau", "DE"], ["Cremeweiß", "DE"], ["Dunkelrot", "DE"], ["Rot", "DE"], ["Or", "FR"], ["Bordeaux", "FR"], ["Blu Denim", "IT"], ["Stone", "IT"], ["Azul (Blu Denim)", "ES"]].map(([w, k]) => [...m.coloursNamed(w, k)].sort().join("+")),
  ["blue+grey", "beige+white", "", "red", "gold", "burgundy", "blue", "", "blue"], "short words only by themselves");
const item = (market, color, size = "numeric_48", productType = "PANTS", sku = "DL_X_48") => ({sku, productType, attributes: {color: [{value: color}], ...(size ? {[productType === "SHOES" ? "footwear_size" : "bottoms_size"]: [{size}]} : {})}});
const on = (market, ours, color, page, size = "48", more = []) => m.wrongOn(market, size, item(market, color, ours, ...more), {title: "Devid Label Chinohose", size: null, colour: null, ...page}).join("+");
equal([on("DE", "numeric_48", "Camel", {size: "42"}), on("DE", "numeric_48", "Camel", {}), on("DE", "numeric_48", "Camel", {size: "48"}), on("FR", "numeric_42", "Camel", {size: "44"}), on("FR", "numeric_42", "Camel", {size: "42"}), on("DE", "x_l", "Camel", {size: "XL"}, "XL"), on("DE", "x_l", "Camel", {size: "L"}, "XL"), on("DE", "x_l", "Camel", {}, "XL"), on("DE", "numeric_48", "Camel", {size: "etwas"})],
  ["size", "size", "", "size", "", "", "size", "size", ""], "the country's own number; words we cannot read prove nothing");
equal([on("DE", "numeric_40", "Weiß", {size: "40 EU"}, "40 EU", ["SHOES"]), on("DE", "numeric_40", "Weiß", {size: "39 EU"}, "40 EU", ["SHOES"]), on("DE", "numeric_40", "Weiß", {}, "40 EU", ["SHOES"]), on("DE", null, "Weiß", {size: "M"}, "Taglia Unica")], ["", "size", "", ""], "shoes, and bags in one size");
const tint = (market, ours, colour, title, sku) => on(market, "numeric_48", ours, {size: "48", colour, ...(title ? {title} : {})}, "48", ["PANTS", sku]);
equal([tint("DE", "Schwarz", "Mehrfarbig"), tint("IT", "Nero", "Multicolore"), tint("IT", "Nero", "Nero", "Pantaloni - Multicolore - 48"), tint("IT", "Multicolore", "Multicolore"), tint("DE", "Schwarz", "Denimblau"), tint("DE", "Dunkelbraun", "Braun"), tint("DE", "Haselnussbraun", "Haselnuss"), tint("IT", "Verde militare", "Stone"), tint("IT", "Moro", "Moro"), tint("IT", "Celeste", "Azzurro"), tint("DE", "Orange", null)],
  ["colour", "colour", "colour", "", "colour", "", "", "colour", "", "", ""], "plain garments are not multicolour; a word we do not know proves nothing abroad");
equal([tint("DE", "Graublau", "Grau"), tint("IT", "Verde scuro", "Viola Scuro", null, "DL_SIVIGLIA VI SCURO_48"), tint("IT", "Ottanio", "Turchese", null, "DL_DL006_22815_OTTANIO_SCURO_48")], ["", "colour", ""], "the shade our SKU says");
const read = (fixes, detail, wrong, later) => { const r = m.readAgain({fixes, detail, at: 0}, wrong, later); return [r.state, r.detail, r.fixes.join(",")]; };
equal([read("size", null, [], 3 * HOUR), read("size", "not_yet", ["size"], 6 * HOUR), read("size", "not_yet", ["size"], DAY), read("family", null, [], 3 * HOUR), read("family", "seen", [], 8 * DAY)],
  [["sent", "seen", "size"], ["sent", "not_yet", "size"], ["unchanged", null, "size"], ["sent", null, "family"], ["sent", "seen", "family"]], "written and read: there, not yet, or as it was; only a wrong size or colour now gone proves anything");

// ---- a shop and an Amazon -----------------------------------------------------------------------------------------------
const asinOf = sku => `B0${[...sku].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36).toUpperCase().padStart(8, "0").slice(-8)}`;
/** products: [title, type, {sku: size}, over]. Every article is on sale in the given countries. */
const shop = async (products, markets = ["IT", "DE"]) => {
  const db = memoryD1(); await m.ensureEngineSchema(db);
  for (const [i, [title, type, sizes, over = {}]] of products.entries()) {
    const id = `gid://shopify/Product/${i + 1}`;
    await db.prepare("INSERT INTO products (id, shop_updated_at, fetched_at, node) VALUES (?1, '', 1, ?2)").bind(id, JSON.stringify({title, vendor: "Devid Label", productType: type, descriptionHtml: "<p>97% cotone, 3% elastan</p>", psc1: {value: "Uomo"}, ...over})).run();
    for (const [n, [sku, s]] of Object.entries(sizes).entries()) {
      await db.prepare("INSERT INTO variants (id, product_id, title, sku, barcode, price, compare_at, qty, product_updated_at, position, changed_at) VALUES (?1, ?2, ?3, ?4, NULL, '100', '100', 2, '', ?5, 0)").bind(`gid://shopify/ProductVariant/${i}${n}`, id, s, sku, n).run();
      await db.prepare("INSERT INTO amazon_page_check (asin, sku, market, kind, verdict, checked_at) VALUES (?1, ?2, 'IT', NULL, 'ok', 0)").bind(asinOf(sku), sku).run();
      for (const market of markets) await db.prepare("INSERT INTO amazon_listings (market, sku, asin, status, qty, want_qty, vendor, problem, seen_at) VALUES (?1, ?2, ?3, 'Active', 2, 2, 'Devid Label', NULL, 0)").bind(market, sku, market === "FR" ? null : asinOf(sku)).run();
    }
  }
  return db;
};
/** Amazon as its buyers see it: one page by country and article. What is written shows at once, unless the page is held: then only when Amazon catches up. */
const amazon = () => {
  const pages = new Map(), calls = [], held = new Set(), late = new Map();
  let answer = () => null;
  return {
    pages, calls, held, say: f => { answer = f; }, set: (market, sku, page) => { pages.set(`${market} ${asinOf(sku)}`, page); }, catchUp: () => { for (const [key, page] of late) pages.set(key, page); late.clear(); held.clear(); },
    fetchImpl: async (input, init = {}) => {
      const url = new URL(String(input)), market = MARKETS[url.searchParams.get("marketplaceIds")], last = decodeURIComponent(url.pathname.split("/").pop());
      equal([init.redirect, init.headers["x-amz-access-token"]], ["manual", "t"]);
      if (url.pathname.startsWith("/catalog/")) {
        const asins = url.searchParams.get("identifiers").split(",");
        check(asins.length <= 20 && url.searchParams.get("identifiersType") === "ASIN");
        calls.push(`look ${market} ${asins.length}`);
        return answer("look", market, asins) ?? Response.json({items: asins.filter(a => pages.has(`${market} ${a}`)).map(asin => { const p = pages.get(`${market} ${asin}`); return {asin, summaries: [{marketplaceId: url.searchParams.get("marketplaceIds"), itemName: p.title, size: p.size, color: p.colour}]}; })});
      }
      const step = url.searchParams.get("mode") === "VALIDATION_PREVIEW" ? "check" : "write";
      equal([init.method, url.pathname.split("/").at(-2)], ["PATCH", "A1SELLERFIXTURE"]);
      calls.push(`${step} ${market} ${last}`);
      const other = answer(step, market, last);
      if (other) return other;
      if (step === "write") {
        const a = Object.fromEntries(JSON.parse(init.body).patches.map(p => [p.path.split("/").pop(), p.value[0]])), size = a.bottoms_size?.size ?? a.apparel_size?.size;
        (held.has(`${market} ${last}`) ? late : pages).set(`${market} ${asinOf(last)}`, {title: a.item_name.value, colour: a.color.value, size: /^numeric_/.test(size) ? size.slice(8) : size.toUpperCase().replace("_", "")});
      }
      return Response.json({status: step === "check" ? "VALID" : "ACCEPTED", submissionId: "s1", issues: []});
    },
  };
};
let now = 100 * DAY;
const go = (db, a, env = names(), over = {}) => { a.calls.length = 0; return m.keepOwnPages(db, env, {token: async () => "t", fetchImpl: a.fetchImpl, now: () => now, sleep: async () => {}, deadline: now + 300_000, workers: 1, ...over}); };
const table = db => Object.fromEntries(db.raw.prepare("SELECT market, sku, state, fixes, detail FROM amazon_own_brand ORDER BY market, sku").all().map(r => [`${r.market} ${r.sku}`, [r.state, r.fixes, r.detail].filter(Boolean).join(" | ")]));
const alerts = db => db.raw.prepare("SELECT severity, title FROM alerts WHERE resolved_at IS NULL").all().map(r => `${r.severity}: ${r.title}`);

// ---- off, then only looking -----------------------------------------------------------------------------------------
const CHINO = ["Stanford - Pantalone Chino - Classic", "Pantaloni", {"DL_CH-COL108_46": "46", "DL_CH-COL108_48": "48"}];
let db = await shop([CHINO, ["Llorente - Giacca in Jersey - Soft", "Giacche e cappotti", {"DL_LLORENTE CORDA_M": "M"}], ["Jacko", "Giacche e cappotti", {"DL_NOT_OURS_M": "M"}, {vendor: "K-Way"}]], ["IT", "DE", "FR"]), a = amazon();
await db.prepare("UPDATE amazon_page_check SET kind = 'NECKTIE' WHERE sku = 'DL_LLORENTE CORDA_M'").run();
await db.prepare("UPDATE amazon_listings SET status = 'Inactive' WHERE market = 'FR' AND sku = 'DL_CH-COL108_46'").run();
for (const [sku, size] of [["DL_CH-COL108_46", "46"], ["DL_CH-COL108_48", "48"]]) a.set("IT", sku, {title: "Pantaloni di Davide", size, colour: "Cammello"});
a.set("DE", "DL_CH-COL108_46", {title: "Hose", size: "46", colour: "Camel"}); a.set("DE", "DL_CH-COL108_48", {title: "Hose", size: "42", colour: "Mehrfarbig"}); a.set("FR", "DL_CH-COL108_48", {title: "Pantalon", size: "42", colour: "Camel"});
for (const k of ["IT", "DE", "FR"]) a.set(k, "DL_LLORENTE CORDA_M", {title: "x", size: "M", colour: null});
let run = await go(db, a, names({MARKETPLACE_AMAZON_OWN_PAGES: "off"}));
equal([run.mode, run.waiting, a.calls, table(db)], ["off", 0, [], {}]);
run = await go(db, a);
equal([run.waiting, run.read, run.right, run.would_fix, run.skipped, run.sent], [8, 5, 3, 2, 3, 0], "articles on sale of our own brand, and nothing is written");
equal(a.calls, ["look DE 3", "check DE DL_CH-COL108_46", "check DE DL_CH-COL108_48", "look FR 2", "look IT 3"], "Amazon checks only what would be sent");
equal(table(db), {"DE DL_CH-COL108_46": "planned | family", "DE DL_CH-COL108_48": "planned | size,colour", "FR DL_CH-COL108_48": "right", "IT DL_CH-COL108_46": "right", "IT DL_CH-COL108_48": "right",
  "DE DL_LLORENTE CORDA_M": "skipped | page_is_NECKTIE", "FR DL_LLORENTE CORDA_M": "skipped | page_is_NECKTIE", "IT DL_LLORENTE CORDA_M": "skipped | page_is_NECKTIE"}, "all the sizes of a product together; a title of another hand is left alone");
equal(alerts(db), ["medium: Pagine Amazon del nostro marchio da correggere: 2 (DE 2)"]);
equal(db.raw.prepare("SELECT COUNT(*) AS n FROM amazon_writes").get().n, 0);
run = await go(db, a);
equal([run.waiting, a.calls, alerts(db).length], [0, [], 1], "once is enough, and what is to do stays in sight");

// ---- the shop sells a piece, the shop changes a text -------------------------------------------------------------------
now += HOUR;
await db.prepare("UPDATE products SET fetched_at = 2, node = json_set(node, '$.shopUpdatedAt', 'x') WHERE id = 'gid://shopify/Product/1'").run();
run = await go(db, a);
equal([run.waiting, a.calls, db.raw.prepare("SELECT DISTINCT fetched_at FROM amazon_own_brand WHERE sku LIKE 'DL_CH%'").all().map(r => r.fetched_at)], [0, [], [2]], "nothing a page is made of has changed");
const describe = (text, at) => db.prepare("UPDATE products SET fetched_at = ?2, node = json_set(node, '$.descriptionHtml', ?1) WHERE id = 'gid://shopify/Product/1'").bind(text, at).run();
await describe("<p>Un pantalone da portare ogni giorno. 100% cotone</p>", 3);
run = await go(db, a);
equal([run.waiting, run.right, run.would_fix, table(db)["FR DL_CH-COL108_48"], table(db)["IT DL_CH-COL108_48"]], [5, 3, 2, "right", "right"], "texts are not ours to send: only name, colour and size");
await db.prepare("UPDATE products SET fetched_at = 4, node = json_set(node, '$.title', 'Stanford - Pantalone Chino - Slim') WHERE id = 'gid://shopify/Product/1'").run();
run = await go(db, a);
equal([run.would_fix, table(db)["FR DL_CH-COL108_48"], table(db)["IT DL_CH-COL108_48"]], [5, "planned | text", "planned | text"], "a new name in the shop reaches every page");

// ---- switched on --------------------------------------------------------------------------------------------------------
now += HOUR;
a.say((step, market, sku) => step === "check" && market !== "IT" && String(sku).endsWith("_46") ? Response.json({status: "INVALID", issues: [{code: "90220", severity: "ERROR", message: "x", attributeNames: ["closure"]}]}) : null);
run = await go(db, a, ON);
equal([run.sent, run.refused, run.would_fix, table(db)["DE DL_CH-COL108_46"], table(db)["DE DL_CH-COL108_48"]], [4, 1, 0, "refused | family | 90220:closure | x", "sent | size,colour"], "what Amazon finds wrong is not written");
equal(a.calls.filter(c => c.startsWith("write")), ["write DE DL_CH-COL108_48", "write FR DL_CH-COL108_48", "write IT DL_CH-COL108_46", "write IT DL_CH-COL108_48"]);
equal({...db.raw.prepare("SELECT market, sku, kind, to_qty, to_price, status FROM amazon_writes ORDER BY id LIMIT 1").get()}, {market: "DE", sku: "DL_CH-COL108_48", kind: "own_page", to_qty: null, to_price: null, status: "accepted"});
equal([a.pages.get(`DE ${asinOf("DL_CH-COL108_48")}`).size, a.pages.get(`FR ${asinOf("DL_CH-COL108_48")}`).size], ["48", "42"]);
equal(alerts(db), ["medium: Pagine Amazon del nostro marchio: 1 correzioni non accettate, 0 pagine rimaste com'erano"]);
a.say(() => null);
run = await go(db, a, ON);
equal([run.waiting, a.calls], [0, []]);

// ---- the day after: ours, or as it was ------------------------------------------------------------------------------------
const sentAt = now;
now += DAY + HOUR;
a.set("DE", "DL_CH-COL108_48", {title: "DEVID LABEL Pantalone", size: "42", colour: "Camel"});
run = await go(db, a, ON);
equal([run.unchanged, run.sent, table(db)["DE DL_CH-COL108_48"], table(db)["DE DL_CH-COL108_46"]], [1, 1, "unchanged | size", "sent | family"], "two writers would go on for ever; a page once refused is tried again with its family");
equal({...db.raw.prepare("SELECT state, at, looked_at FROM amazon_own_brand WHERE market = 'IT' AND sku = 'DL_CH-COL108_48'").get()}, {state: "sent", at: sentAt, looked_at: now}, "the date it went out stays");
run = await go(db, a, ON);
equal([run.waiting, a.calls], [0, []]);
const LIVE = {...ON, MARKETPLACE_CUTOVER_MODES: JSON.stringify({"amazon:DE:catalog": "LIVE"}), MARKETPLACE_CHANNABLE_DISABLED: JSON.stringify(["amazon:DE:catalog"])};
now += 8 * DAY;
run = await go(db, a, ON);
equal([run.unchanged, a.calls.filter(c => c.startsWith("write"))], [1, []], "still two writers");
now += 8 * DAY;
run = await go(db, a, {...LIVE, MARKETPLACE_KILL_SWITCH: "true"});
equal([run.mode, a.calls.some(c => c.startsWith("write"))], ["plan", false], "the kill switch stops the writing");
now += 8 * DAY;
run = await go(db, a, LIVE);
equal([a.calls.filter(c => c.startsWith("write")), table(db)["DE DL_CH-COL108_48"]], [["write DE DL_CH-COL108_48"], "sent | size"], "taken up again once the catalogue of that country is ours");

// ---- Amazon is busy -----------------------------------------------------------------------------------------------------------
db = await shop([CHINO], ["DE"]); a = amazon();
a.say(step => step === "look" ? Response.json({}, {status: 429}) : null);
run = await go(db, a, ON);
equal([run.stopped, run.read, table(db)], ["amazon_http_429", 0, {}], "it stays due");
for (const sku of Object.keys(CHINO[2])) a.set("DE", sku, {title: "x", size: null, colour: "Mehrfarbig"});
let first = true;
a.say(step => step === "write" && first ? (first = false, Response.json({}, {status: 503})) : null);
run = await go(db, a, ON);
equal([run.sent, table(db), db.raw.prepare("SELECT status FROM amazon_writes ORDER BY id").all().map(r => r.status)], [1, {"DE DL_CH-COL108_48": "sent | size,colour"}, ["refused_503", "accepted"]], "a write Amazon could not take is tried again at the next round");
a.pages.delete(`DE ${asinOf("DL_CH-COL108_46")}`);
run = await go(db, a, ON);
equal([run.waiting, table(db)["DE DL_CH-COL108_46"], table(db)["DE DL_CH-COL108_48"]], [2, "skipped | no_page", "sent | size,colour | seen"], "its family is looked at with it");
await assert.rejects(go(await shop([CHINO], ["DE"]), a, names({AMAZON_SP_API_SELLER_ID: ""})), /amazon_seller_missing/); checks++;

// ---- a hundred first, the others if those are still on sale ----------------------------------------------------------------
const many = Array.from({length: 26}, (_, i) => ["Stanford - Pantalone Chino - Classic", "Pantaloni", Object.fromEntries(["44", "46", "48", "50", "52"].map(s => [`DL_MANY${String(i).padStart(2, "0")}-NERO_${s}`, s]))]);
db = await shop(many); a = amazon();
for (const [, , sizes] of many) for (const sku of Object.keys(sizes)) for (const market of ["IT", "DE"]) a.set(market, sku, {title: "x", size: sizes[sku], colour: market === "IT" ? "Multicolore" : "Mehrfarbig"});
run = await go(db, a, ON);
equal([run.waiting, run.sent, a.calls.every(c => c.includes(" DE "))], [260, 100, true], "abroad first");
run = await go(db, a, ON);
equal([run.waiting, run.sent, a.calls], [160, 0, []], "then it waits for Amazon");
now += 4 * HOUR;
await db.prepare("UPDATE amazon_listings SET problem = 'not_active' WHERE market = 'DE' AND sku IN (SELECT sku FROM amazon_own_brand ORDER BY sku LIMIT 6)").run();
run = await go(db, a, ON);
equal([run.held, run.sent, run.seen, a.calls.every(c => c.startsWith("look DE")), alerts(db)], [true, 0, 100, true, ["high: Pagine Amazon del nostro marchio: invii fermati, 6 offerte su 100 uscite dalla vendita dopo la correzione"]], "six out of a hundred is too many");
await db.prepare("UPDATE amazon_listings SET problem = NULL").run();
now += 300_000;
run = await go(db, a, ON);
equal([run.held, run.sent, run.waiting, alerts(db)], [false, 160, 160, []]);
check(db.raw.prepare("SELECT COUNT(*) AS n FROM amazon_own_brand WHERE state = 'sent'").get().n === 260);

// ---- accepted and not shown: the first hundred are all that go until they are seen ------------------------------------------
db = await shop(many); a = amazon();
for (const [, , sizes] of many) for (const sku of Object.keys(sizes)) for (const market of ["IT", "DE"]) { a.set(market, sku, {title: "x", size: sizes[sku], colour: market === "IT" ? "Multicolore" : "Mehrfarbig"}); a.held.add(`${market} ${sku}`); }
run = await go(db, a, ON);
equal(run.sent, 100);
now += 4 * HOUR;
run = await go(db, a, ON);
equal([run.sent, run.seen, run.unchanged, run.held, a.calls.length > 0 && a.calls.every(c => c.startsWith("look DE")), alerts(db)], [0, 0, 0, false, true, []], "not there yet: read, and nothing more goes");
now += HOUR;
run = await go(db, a, ON);
equal(a.calls, [], "read again every few hours, not at every round");
now += DAY;
run = await go(db, a, ON);
equal([run.sent, run.unchanged, run.held, alerts(db)], [0, 100, true, ["high: Pagine Amazon del nostro marchio: invii fermati, 100 pagine rimaste com'erano dopo la correzione e 0 corrette"]], "as they were after a day: somebody has to see why");
a.catchUp();
now += DAY + HOUR;
run = await go(db, a, ON);
equal([run.seen, run.held, run.sent, alerts(db)], [100, false, 160, []], "shown at last: the others follow");

// ---- a written page that cannot be read today stays written ----------------------------------------------------------------
db = await shop([CHINO], ["DE"]); a = amazon();
for (const sku of Object.keys(CHINO[2])) a.set("DE", sku, {title: "x", size: null, colour: "Mehrfarbig"});
await go(db, a, ON);
a.pages.clear();
now += 4 * HOUR;
await go(db, a, ON);
equal(Object.values(table(db)), ["sent | size,colour | not_yet", "sent | size,colour | not_yet"]);
now += DAY;
await go(db, a, ON);
equal([Object.values(table(db)), (await go(db, a, ON)).waiting], [["sent | size,colour", "sent | size,colour"], 0], "nothing to judge by: left to the weekly look");

console.log(`marketplace amazon own pages keeper: ${checks} checks passed`);
