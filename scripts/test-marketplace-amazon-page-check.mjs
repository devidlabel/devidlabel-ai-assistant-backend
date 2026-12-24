import assert from "node:assert/strict";
import {build} from "esbuild";
import {memoryD1} from "./lib/d1-memory.mjs";

// Is each offer on the page of its own article? Synthetic data, no network, no secret; Amazon is only ever read.
const built = await build({stdin: {contents: "export * from './src/marketplace-amazon-page-check.ts'; export * from './src/marketplace-amazon-size-abroad.ts'; export {ensureEngineSchema} from './src/marketplace-engine-store.ts';", resolveDir: process.cwd(), loader: "ts"},
  bundle: true, format: "esm", platform: "neutral", write: false, logLevel: "silent"});
const m = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));
let checks = 0;
const equal = (actual, expected, message) => {assert.deepEqual(actual, expected, message); checks++;};
const check = (value, message) => {assert(value, message); checks++;};

// ---- sizes --------------------------------------------------------------------------------------------------
equal(["38 EU", "EU 38", "38.5 EU", "38,5", "46", "0", "XXL", "2XL", "XXS", "3XS", "3X", "M", "m", "S/M", "M - L", "Taglia unica", "Default Title", "Taglia Unica", "One Size", "29W / 32L", "W29/L32", "29W x 32L", "W29", "29/30", "43/44 EU", "54 cm x 34 cm x 22 cm", "38 2/3 EU", "Nero", "", null].map(m.readSize), [
  {number: 38}, {number: 38}, {number: 38.5}, {number: 38.5}, {number: 46}, {number: 0}, {letters: "2XL"}, {letters: "2XL"}, {letters: "2XS"}, {letters: "3XS"}, null, {letters: "M"}, {letters: "M"}, {letters: "S/M"}, {letters: "M/L"},
  {one: true}, {one: true}, {one: true}, {one: true}, {number: 29}, {number: 29}, {number: 29}, {number: 29}, {number: 29, to: 30}, {number: 43, to: 44}, null, null, null, null, null], "sizes as shops and pages write them");
const apart = (a, b, shoes = false) => m.sizesApart(m.readSize(a), m.readSize(b), shoes);
equal([["M", "M"], ["XXL", "2XL"], ["S/M", "M"], ["42", "36"], ["48", "42"], ["42", "38"], ["46", "S"], ["44", "L"], ["1", "M"], ["Taglia unica", "One Size"], ["Taglia unica", "L"], ["Taglia Unica", "30-31"], ["29", "29/30"], ["M", null], ["M", "Nero"]].map(p => apart(...p)), Array(15).fill(false), "the same size, or nothing to say");
equal([["M", "L"], ["46", "48"], ["0", "3XS"], ["1", "2XS"], ["50", "S"], ["M", "One Size"], ["S/M", "L/XL"], ["XL", "M-L"]].map(p => apart(...p)), Array(8).fill(true), "another size");
equal([apart("38 EU", "38 EU", true), apart("40 EU", "36 EU", true), apart("38 EU", "38.5 EU", true), apart("44", "43/44 EU", true), apart("43 EU", "43/44", true), apart("42 EU", "43/44", true)], [false, true, true, false, false, true], "shoes carry the same number everywhere");

// ---- one page against one article ----------------------------------------------------------------------------
const ours = {vendor: "MC2 Saint Barth", title: "Maglione Blu Elder", size: "M", category: "Maglieria", colour: "Blu"};
const page = {brand: "MC2 Saint Barth", title: "MC2 Saint Barth Maglione da uomo Elder", size: "M", colour: "Blu"};
const verdict = (a, p) => m.judge({...ours, ...a}, p === null ? null : {...page, ...p});
equal(verdict({}, {}), {verdict: "ok", detail: null});
equal(verdict({}, null), {verdict: "no_page", detail: null});
equal(verdict({}, {brand: "Casio"}), {verdict: "other_brand", detail: "MC2 Saint Barth | Casio"});
equal(verdict({}, {brand: null}).verdict, "ok", "a page without a brand says nothing");
equal(verdict({}, {size: "L"}), {verdict: "other_size", detail: "M | L"});
equal(verdict({vendor: "Sprayground", title: "Jetstream Brown Carry-on Luggage", size: "Default Title", category: "Borsoni e Valigie"}, {brand: "SPRAYGROUND", title: "SHABBAT", size: null, colour: "Bianco"}), {verdict: "other_title", detail: "SHABBAT"}, "a page about something else, with our barcode on it");
equal(m.judge({...ours, vendor: "Sprayground", title: "Marsupio Boujee Strap", category: "Pochette e Borselli", size: null, colour: null, asin: "B0F228J5XF"}, {brand: "SPRAYGROUND", title: "Savvy Nouveau Bandolero Crossbody", size: null, colour: null}).verdict, "ok", "the maker has another name for it, and a person has compared the two");
equal(verdict({title: "Elder"}, {title: "Maglia girocollo"}).verdict, "ok", "one word of the category is enough");
equal(verdict({}, {colour: "Rosso"}), {verdict: "other_colour", detail: "blue | Rosso"});
equal(verdict({title: "Maglione Elder", colour: "Bianco", text: "<p>Maglione da uomo blu navy, da indossare con jeans.</p>"}, {colour: "Blu Navy"}).verdict, "ok", "what the description says of the colour comes before the shop's filter");
equal(verdict({title: "Stockholm - Maglia", colour: "Marrone", text: "<p>Proposta nella variante Nocciola, da portare con il denim.</p>"}, {colour: "Blu denim"}), {verdict: "other_colour", detail: "brown | Blu denim"}, "jeans worn with it are not its colour");
equal([verdict({}, {colour: "Turchese"}).verdict, verdict({}, {colour: "Multicolore"}).verdict, verdict({title: "Maglione Elder", colour: null}, {colour: "Rosso"}).verdict], ["ok", "ok", "ok"], "colours two people name differently, or one we do not know");

// ---- the round -----------------------------------------------------------------------------------------------
const NOW = Date.parse("2026-12-24T20:00:00Z"), DAY = 86_400_000;
const db = memoryD1();
await m.ensureEngineSchema(db);
const add = async (sku, asin, over = {}) => {
  const id = `gid://shopify/Product/${sku}`, node = {title: over.title ?? "Maglione Blu Elder", vendor: over.vendor ?? "MC2 Saint Barth", productType: over.category ?? "Maglieria", color: {reference: {field: {value: "Blu"}}}};
  await db.prepare("INSERT INTO products (id, shop_updated_at, fetched_at, node) VALUES (?1, 'x', 1, ?2)").bind(id, JSON.stringify(node)).run();
  await db.prepare("INSERT INTO variants (id, product_id, title, sku, qty, product_updated_at, changed_at) VALUES (?1, ?2, ?3, ?4, ?5, 'x', 1)").bind(`v-${sku}`, id, over.size ?? "M", sku, over.qty ?? 2).run();
  for (const market of over.markets ?? ["IT", "DE"]) await db.prepare("INSERT INTO amazon_listings (market, sku, asin, status, want_qty, seen_at) VALUES (?1, ?2, ?3, 'Active', ?4, 1)").bind(market, sku, market === "FR" ? null : asin, over.qty ?? 2).run();
};
for (let i = 0; i < 23; i++) await add(`OK-${String(i).padStart(2, "0")}`, `B0OK${String(i).padStart(6, "0")}`);
await add("BRAND", "B0BRAND000"); await add("SIZE", "B0SIZE0000", {markets: ["DE", "ES", "FR"]}); await add("GONE", "B0GONE0000"); await add("SOLD", "B0SOLD0000", {qty: 0}); await add("TWIN-A", "B0TWIN0000"); await add("TWIN-B", "B0TWIN0000", {title: "Maglione Blu Sidney"}); await add("FR-ONLY", "B0FR000000", {markets: ["FR"]});
let asked, status = 200, busy = 0, brandOf = asin => asin === "B0BRAND000" ? "Casio" : "MC2 Saint Barth";
const fetchImpl = async (input, init = {}) => {
  const url = new URL(String(input)), q = Object.fromEntries(url.searchParams), asins = q.identifiers.split(",");
  equal([url.origin + url.pathname, init.method ?? "GET", init.body ?? null, init.redirect, q.identifiersType, q.includedData], ["https://sellingpartnerapi-eu.amazon.com/catalog/2022-04-01/items", "GET", null, "manual", "ASIN", "summaries,productTypes,images"], "Amazon is only read");
  check(asins.length <= 20 && new Set(asins).size === asins.length, "twenty pages at a time, each once");
  asked.push([q.marketplaceIds, asins.length]);
  if (busy > 0) { busy--; return Response.json({errors: []}, {status: 429}); }
  if (status !== 200) return Response.json({errors: []}, {status});
  return Response.json({items: asins.filter(a => a !== "B0GONE0000").map(asin => ({asin, summaries: [{marketplaceId: "other", brand: "Nope"}, {marketplaceId: q.marketplaceIds, brand: brandOf(asin), itemName: "Maglione da uomo", size: asin === "B0SIZE0000" ? "XL" : "M", color: "Blu", websiteDisplayGroupName: "Apparel"}],
    productTypes: [{marketplaceId: q.marketplaceIds, productType: "SWEATER"}], images: [{marketplaceId: q.marketplaceIds, images: [{variant: "PT01", link: "https://m.media-amazon.com/2.jpg", width: 900}, {variant: "MAIN", link: "https://m.media-amazon.com/1s.jpg", width: 75}, {variant: "MAIN", link: "https://m.media-amazon.com/1.jpg", width: 1000}]}]}))});
};
let now = NOW;
const round = () => { asked = []; return m.checkPages(db, {token: async () => "t", fetchImpl, now: () => now, sleep: async ms => { now += ms; }, deadline: now + 120_000}); };
let run = await round();
equal(asked, [["APJ6JRA9NG5V4", 20], ["APJ6JRA9NG5V4", 6], ["A1RKKUPIHCS9HS", 1]], "in Italy where the offer is there, otherwise in the first country that has it");
equal(run, {waiting: 0, read: 28, wrong: 4, colours: 0, without_page: 1, stopped: null});
const rows = () => db.raw.prepare("SELECT sku, market, verdict, detail FROM amazon_page_check WHERE verdict <> 'ok' ORDER BY sku").all().map(r => ({...r}));
equal(rows(), [{sku: "BRAND", market: "IT", verdict: "other_brand", detail: "MC2 Saint Barth | Casio"}, {sku: "GONE", market: "IT", verdict: "no_page", detail: null}, {sku: "SIZE", market: "ES", verdict: "other_size", detail: "M | XL"}, {sku: "TWIN-A", market: "IT", verdict: "shared", detail: "TWIN-A | TWIN-B"}, {sku: "TWIN-B", market: "IT", verdict: "shared", detail: "TWIN-A | TWIN-B"}]);
equal({...db.raw.prepare("SELECT brand, title, size, colour, shelf, kind, picture FROM amazon_page_check WHERE sku = 'OK-00'").get()}, {brand: "MC2 Saint Barth", title: "Maglione da uomo", size: "M", colour: "Blu", shelf: "Apparel", kind: "SWEATER", picture: "https://m.media-amazon.com/1.jpg"}, "what the page says is kept, with its biggest main picture");
const alert = () => { const a = db.raw.prepare("SELECT title, severity, detail, resolved_at FROM alerts WHERE key = 'amazon_wrong_page'").get(); return a && {title: a.title, severity: a.severity, skus: JSON.parse(a.detail).map(d => d.sku), resolved: a.resolved_at !== null}; };
equal(alert(), {title: "Amazon: 4 articoli forse su una pagina sbagliata (marca, taglia o nome)", severity: "medium", skus: ["BRAND", "SIZE", "TWIN-A", "TWIN-B"], resolved: false});
now = NOW + DAY; run = await round();
equal([asked, run.waiting, run.wrong], [[], 0, 4], "nothing is read again the next day");
now = NOW + 3 * DAY; brandOf = () => "MC2 Saint Barth"; db.raw.prepare("UPDATE amazon_listings SET want_qty = 0 WHERE sku = 'TWIN-B'").run();
run = await round();
equal([asked, rows().map(r => r.sku)], [[["APJ6JRA9NG5V4", 3], ["A1RKKUPIHCS9HS", 1]], ["GONE", "SIZE"]], "what looked wrong is read again after two days: one put right, one twin sold, one still wrong");
equal(alert().skus, ["SIZE"]);
now = NOW + 31 * DAY; status = 429; run = await round();
equal([run.stopped, run.read, run.waiting > 20, asked.length], ["amazon_http_429", 0, true, 3], "too many requests, three times over: the next round goes on");
status = 200; now += 600_000; db.raw.prepare("UPDATE amazon_listings SET want_qty = 0").run(); run = await round();
equal([asked, db.raw.prepare("SELECT COUNT(*) AS n FROM amazon_page_check").get().n, alert().resolved], [[], 0, true], "what is no longer offered is forgotten");
busy = 1; for (let i = 0; i < 260; i++) await add(`MANY-${i}`, `B1${String(i).padStart(8, "0")}`);
run = await round();
equal([asked.length, run.read, run.waiting, run.stopped], [13, 240, 20, "next_round"], "a dozen searches a round, one of them asked twice");
run = await round();
equal([asked.length, run.waiting, run.stopped], [1, 0, null]);

// ---- the size each country shows -----------------------------------------------------------------------------
const seen = (market, size, shown, kind = "PANTS", gender = "Uomo") => { const r = m.sizeSeen(market, {size, kind, gender, title: "Stanford - Pantalone Chino"}, shown === undefined ? null : {size: shown}); return `${r.verdict} ${r.want}`; };
equal([seen("DE", "48", "42"), seen("DE", "48", "48"), seen("FR", "48", "44"), seen("FR", "48", "42"), seen("ES", "48", "42 ES")], ["converted 48", "ok 48", "converted 42", "ok 42", "ok 42"], "a man's trousers: the Italian number in Germany, six less in France and Spain");
equal([seen("DE", "44", "38", "PANTS", "Donna"), seen("FR", "44", "40", "PANTS", "Donna"), seen("DE", "44", "44", "COAT", "Donna"), seen("DE", "50", "50", "COAT"), seen("FR", "50", "44", "COAT")], ["ok 38", "ok 40", "converted 38", "ok 50", "converted 50"], "a woman's sizes move, a man's jackets do not");
equal([seen("FR", "29", "29W / 32L", "PANTS"), seen("ES", "26", "52", "PANTS", "Donna"), seen("DE", "48", null), seen("DE", "48", "siehe Tabelle"), seen("DE", "48", undefined), seen("DE", "48", "M", "COAT"), seen("DE", "48", "S", "COAT")], ["ok 29", "converted 26", "missing 48", "ok 48", "no_page 48", "ok 48", "converted 48"], "inches are the same everywhere; no number at all, words, no page, letters");
const sizes = memoryD1();
await m.ensureEngineSchema(sizes);
const garment = async (sku, asin, over = {}) => {
  const id = `gid://shopify/Product/${sku}`;
  await sizes.prepare("INSERT INTO products (id, shop_updated_at, fetched_at, node) VALUES (?1, 'x', 1, ?2)").bind(id, JSON.stringify({title: "Stanford - Pantalone Chino", vendor: over.vendor ?? "Devid Label", productType: "Pantaloni", psc1: {value: "Uomo"}})).run();
  await sizes.prepare("INSERT INTO variants (id, product_id, title, sku, qty, product_updated_at, changed_at) VALUES (?1, ?2, ?3, ?4, 1, 'x', 1)").bind(`v-${sku}`, id, over.size ?? "48", sku).run();
  for (const market of ["IT", "DE", "FR"]) await sizes.prepare("INSERT INTO amazon_listings (market, sku, asin, status, want_qty, seen_at) VALUES (?1, ?2, ?3, 'Active', 1, 1)").bind(market, sku, market === "FR" ? null : asin).run();
  await sizes.prepare("INSERT INTO amazon_page_check (asin, sku, market, kind, verdict, checked_at) VALUES (?1, ?2, 'IT', ?3, 'ok', 1)").bind(asin, sku, over.kind ?? "PANTS").run();
};
await garment("DL_A_48", "B0PANTS001"); await garment("DL_B_48", "B0PANTS002"); await garment("D12_C_48", "B0PANTS003", {vendor: "Distretto 12"}); await garment("SHOE_42", "B0SHOES001", {size: "42 EU", kind: "SHOES"}); await garment("TOP_M", "B0TOPS0001", {size: "M", kind: "SHIRT"});
let shown = {A1PA6795UKMFR9: {B0PANTS001: "42", B0PANTS002: "48", B0PANTS003: "42"}, A13V1IB3VIYZZH: {B0PANTS001: "42", B0PANTS002: undefined, B0PANTS003: "44"}}, clockAbroad = NOW;
const abroadCalls = [], roundAbroad = () => { abroadCalls.length = 0; return m.checkSizesAbroad(sizes, {token: async () => "t", now: () => clockAbroad, sleep: async ms => { clockAbroad += ms; }, deadline: clockAbroad + 120_000, fetchImpl: async (input, init = {}) => {
  const q = Object.fromEntries(new URL(String(input)).searchParams), asins = q.identifiers.split(",");
  equal([init.method ?? "GET", init.body ?? null], ["GET", null], "Amazon is only read"); abroadCalls.push([q.marketplaceIds, asins.join()]);
  return Response.json({items: asins.map(asin => ({asin, summaries: [{marketplaceId: q.marketplaceIds, itemName: "Hose", ...(shown[q.marketplaceIds][asin] ? {size: shown[q.marketplaceIds][asin]} : {})}]}))}); }}); };
let sizeRun = await roundAbroad();
equal([abroadCalls, sizeRun], [[["A1PA6795UKMFR9", "B0PANTS003,B0PANTS001,B0PANTS002"], ["A13V1IB3VIYZZH", "B0PANTS003,B0PANTS001,B0PANTS002"]], {waiting: 0, read: 6, wrong: 3, missing: 1, stopped: null}], "garments with a number only, each country on its own");
const sizeAlert = () => { const a = sizes.raw.prepare("SELECT title, detail, resolved_at FROM alerts WHERE key = 'amazon_size_abroad'").get(); return [a.title, JSON.parse(a.detail).map(d => `${d.market} ${d.vendor} ${d.verdict} ${d.n}`).sort(), a.resolved_at !== null]; };
equal(sizeAlert(), ["Amazon: 3 offerte all'estero mostrano una taglia sbagliata", ["DE Devid Label converted 1", "DE Distretto 12 converted 1", "FR Devid Label missing 1", "FR Distretto 12 converted 1"], false]);
clockAbroad = NOW + DAY; await roundAbroad(); equal(abroadCalls, [], "not read again the next day");
clockAbroad = NOW + 3 * DAY; shown = {A1PA6795UKMFR9: {B0PANTS001: "48", B0PANTS003: "48"}, A13V1IB3VIYZZH: {B0PANTS002: "42", B0PANTS003: "42"}}; sizeRun = await roundAbroad();
equal([abroadCalls, sizeRun.wrong, sizeRun.missing, sizeAlert()[2]], [[["A1PA6795UKMFR9", "B0PANTS003,B0PANTS001"], ["A13V1IB3VIYZZH", "B0PANTS003,B0PANTS002"]], 0, 0, true], "what was wrong is looked at again, and the alert goes when it is right");

console.log(`marketplace amazon page check: ${checks} checks passed`);
