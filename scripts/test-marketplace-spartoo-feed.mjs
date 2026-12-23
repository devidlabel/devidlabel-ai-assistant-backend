import assert from "node:assert/strict";
import {build} from "esbuild";

// Synthetic data only. fetch and the Shopify reader are always mocked: this suite never contacts
// Spartoo, Channable or Shopify and never reads a real secret.
const bundle = async entry => {
  const built = await build({entryPoints: [entry], bundle: true, format: "esm", platform: "neutral", write: false, logLevel: "silent"});
  return import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));
};
const f = await bundle("src/marketplace-spartoo-feed.ts");
const routes = await bundle("src/marketplace-cutover-routes.ts");
const bulkMod = await bundle("src/marketplace-spartoo-feed-bulk.ts");

let checks = 0;
const equal = (actual, expected, message) => {assert.deepEqual(actual, expected, message); checks++;};
const check = (value, message) => {assert(value, message); checks++;};

// ---- barcode -----------------------------------------------------------------
equal(f.normalizeBarcode("8051781535351"), "8051781535351");
equal(f.normalizeBarcode("12345678901"), "0012345678901");
equal(f.normalizeBarcode("123456789012"), "0123456789012");
equal(f.normalizeBarcode("8051781535000"), null, "ends with 000");
equal(f.normalizeBarcode("12345"), null);
equal(f.normalizeBarcode("80517815353AB"), null);
equal(f.normalizeBarcode(""), null);
equal(f.normalizeBarcode(null), null);

// ---- gender / colour -------------------------------------------------------------
equal(f.spartooGender("1", [], "Uomo"), "H");
equal(f.spartooGender("1", [], "Donna"), "F");
equal(f.spartooGender("1", [], "Accessori"), "M");
equal(f.spartooGender("1", [], "Bambino"), null);
equal(f.spartooGender("1", [], null), null);
equal(f.spartooGender("1", [], "Uomo, Donna"), "F", "later rule wins, like the Channable rule order");
equal(f.spartooGender("52554530750805", [], "Uomo"), "F", "fixed G-Star exception");
equal(f.spartooGender("1", ["52554530750805"], "Uomo"), "F", "exception also by variant id");
equal(f.spartooColor("Blu"), {id: 19, mapped: true});
equal(f.spartooColor(" nero "), {id: 38, mapped: true});
equal(f.spartooColor("Verde acqua"), {id: 534, mapped: false});
equal(f.spartooColor(null), {id: 534, mapped: false});

// ---- sizes ------------------------------------------------------------------------
for (const [title, type, expected] of [
  ["Default Title", "Borse", "Unique"], ["Taglia Unica", "Borse", "Unique"], ["UN", "Borse", "Unique"],
  ["S/M", "Giacche", "S"], ["M/L", "Giacche", "M"], ["XS/S", "Giacche", "XS"], ["EU XXXL", "Giacche", "3XL"], ["XXXL", "Giacche", "3XL"],
  ["28", "Jeans", "US 28"], ["30 EU", "Pantaloni", "US 30"], ["42", "Pantaloni", "42"], ["40", "Scarpe", "40"],
  ["38.5", "Scarpe", "38.5"], ["M", "Intimo", "EU M"], ["M", "Giacche", "M"], ["XL", "Cappelli e berretti", "EU XL"],
]) equal(f.spartooSize(title, type), expected, `${title}/${type}`);

// ---- prices (net effect of the Channable rules) ---------------------------------
equal(f.spartooPrices("175.00", "350.00", "K-Way", "Autunno / Inverno 2026"), {list: 350, discount: 322}, "A/I 2026 uses compare-at x0.92");
equal(f.spartooPrices("720.00", "800.00", "Peuterey", "A/I 2026-2027"), {list: 800, discount: 736}, "live parity: 800 x0.92");
equal(f.spartooPrices("53.00", "53.00", "Roy Roger's Workwear", "A/I 2026-2027"), {list: 53, discount: 48.76}, "live parity: compare-at equals price, still x0.92");
equal(f.spartooPrices("129.00", "129.00", "Back70", "Primavera / Estate 2026"), {list: 129, discount: null});
equal(f.spartooPrices("101.40", "169.00", "Puraai", "Primavera / Estate 2026"), {list: 169, discount: 101.4}, "P/E 2026 sells at the shop price (live parity, 9 products)");
equal(f.spartooPrices("100.00", null, "K-Way", "Autunno / Inverno 2026"), {list: 100, discount: null});
equal(f.spartooPrices("175.00", "350.00", "K-Way", null), {list: 350, discount: 175}, "unknown season falls back to the shop price");
equal(f.spartooPrices("100.00", "200.00", "Sprayground", "Continuous"), {list: 220, discount: null}, "x1.10, no discount because list = sale");
equal(f.spartooPrices("180.00", "200.00", "Blundstone", "Autunno / Inverno 2019"), {list: 200, discount: 180}, "older seasons: shop price on sale, compare-at as list (live parity)");
equal(f.spartooPrices("24.95", "49.90", "Goorin Bros.", "Primavera / Estate 2022"), {list: 49.9, discount: 24.95});
equal(f.spartooPrices("100.00", "200.00", "MC2 Saint Barth", null), {list: 220, discount: null});
equal(f.spartooPrices("100.00", "90.00", "K-Way", "Continuous"), {list: 100, discount: null}, "compare-at below price: shop price");
equal(f.spartooPrices(null, null, "K-Way", null), null);
equal(f.spartooPrices("59,90", "120,00", "Devid Label", "Continuous"), {list: 120, discount: 59.9}, "decimal comma accepted");

// ---- build ------------------------------------------------------------------------
const gid = (kind, n) => `gid://shopify/${kind}/${n}`;
const variant = (n, title, qty, barcode = "8051781535351", price = "175.00", cmp = "350.00") =>
  ({id: gid("ProductVariant", n), title, barcode, price, compareAtPrice: cmp, quantity: qty});
const product = (overrides = {}) => ({
  id: gid("Product", 10426189119829), vendor: "K-Way", title: "Pantaloni Da Sci Bonneval Blue", productType: "Pantaloni",
  descriptionHtml: "<p>Pantaloni <b>tecnici</b> &amp; caldi</p><p>Seconda riga</p>", psCategory1: "Donna", psCategory2: "Abbigliamento",
  modelName: "Pantaloni Da Sci Bonneval", color: "Blu", marketplaceColor: null, season: "Autunno / Inverno 2026",
  images: ["https://img.test/1.jpg", "https://img.test/1.jpg", "https://img.test/2.jpg"],
  translations: {fr: "<p>Pantalons de ski</p>"},
  variants: [variant(1, "S", 0), variant(2, "M", 3, "8051781930859"), variant(3, "L", 2, "12345"), variant(4, "XL", 5, "8051781930842")],
  ...overrides,
});
const built = f.buildSpartooFeed([
  product(),
  product({id: gid("Product", 2), variants: [variant(10, "Default Title", 4, "8030859218792")], psCategory1: "Accessori", modelName: "Shopper"}),
  product({id: gid("Product", 3), variants: [variant(20, "S", 0)]}),
  product({id: gid("Product", 10452557627733)}),
  product({id: gid("Product", 4), modelName: null, psCategory1: null, color: "Verde acqua", images: [], descriptionHtml: ""}),
], {styleByReference: new Map([["10426189119829", "10498"]])});
equal(built.items.map(i => i.reference), ["10426189119829", "2", "4"]);
const first = built.items[0];
equal(first.sizes.map(s => [s.name, s.quantity, s.reference, s.ean]), [["M", 3, "2", "8051781930859"], ["XL", 5, "4", "8051781930842"]]);
equal([first.sex, first.styleCode, first.colorId, first.name, first.quantity, first.manufacturer], ["F", "10498", 19, "Pantaloni Da Sci Bonneval", null, "K-Way"]);
equal(first.photos, ["https://img.test/1.jpg", "https://img.test/2.jpg"], "duplicate photos removed");
equal(first.languages.map(l => l.code), ["IT", "FR", "DE", "ES"]);
equal(first.languages[0].description, "Pantaloni tecnici & caldi\nSeconda riga");
equal(first.languages[1].description, "Pantalons de ski");
equal(first.languages[2].description, first.languages[0].description, "missing translation falls back to Italian and is reported");
equal([first.languages[0].price, first.languages[0].discount], [350, 322]);
equal(built.items[1].quantity, 4, "single size carries product_quantity");
equal(built.items[1].sizes[0].name, "Unique");
equal(built.excluded, {variant_no_stock: 3, variant_barcode_invalid: 2, fixed_exclusion: 1, product_without_eligible_size: 1});
equal(built.issues.translation_missing_de.count, 3);
equal(built.issues.name_missing.sample, ["4"]);
equal(built.issues.gender_missing.sample, ["4"]);
equal(built.issues.style_missing.count, 2);
equal(built.issues.color_unmapped.sample, ["4"]);
equal(built.issues.photos_missing.sample, ["4"]);
equal(built.issues.description_missing.sample, ["4"]);
equal(f.buildSpartooFeed([product({variants: Array.from({length: 3}, (_, i) => variant(100 + i, "M", 1))})]).issues.size_duplicate.count, 2);
equal(f.buildSpartooFeed([product({variantsTruncated: true})]).issues.variants_truncated.count, 1);
equal(f.buildSpartooFeed([product({images: Array.from({length: 14}, (_, i) => `https://img.test/${i}.jpg`)})]).items[0].photos.length, 14, "Channable sends all 14 photos (live parity)");
equal(f.buildSpartooFeed([product({images: Array.from({length: 30}, (_, i) => `https://img.test/${i}.jpg`)})]).items[0].photos.length, 20, "capped at 20");
equal(f.spartooSize("TU", "Borse"), "TU", "TU is sent as is, like the live Channable feed");
equal(f.spartooSize("Taglia unica", "Borse"), "Unique");

// ---- Shopify node mapping ---------------------------------------------------------
const node = {
  id: gid("Product", 5), title: "Titolo", vendor: "MC2 Saint Barth", productType: "Giacche", descriptionHtml: "<p>x</p>",
  psc1: {value: "Uomo"}, psc2: null, model: {value: "Peak"}, mcolor: null,
  color: {reference: {field: {value: "Blu"}}},
  season: {reference: {name: {value: "Autunno / Inverno"}, year: {value: "2026"}}},
  trFr: [{key: "title", value: "Titre"}, {key: "body_html", value: "<p>Fr</p>"}], trDe: [], trEs: [],
  media: {nodes: [{image: {url: "https://img.test/1.jpg"}}, {}, {image: null}]},
  variants: {pageInfo: {hasNextPage: true}, nodes: [{id: gid("ProductVariant", 9), title: "M", barcode: "8051781930859", price: "10.00", compareAtPrice: null, inventoryQuantity: null}]},
};
const mapped = f.mapShopifyNode(node);
equal([mapped.psCategory1, mapped.modelName, mapped.color, mapped.season, mapped.images, mapped.translations, mapped.variantsTruncated],
  ["Uomo", "Peak", "Blu", "Autunno / Inverno 2026", ["https://img.test/1.jpg"], {fr: "<p>Fr</p>", de: undefined, es: undefined}, true]);
equal(mapped.variants[0].quantity, 0, "null inventory counts as zero");
equal(f.mapShopifyNode({...node, season: null, color: null, psc1: null, model: null}).season, null);

// ---- XML round trip ---------------------------------------------------------------
const tricky = f.buildSpartooFeed([product({
  vendor: "Dolce & Gabbana <D&G>", modelName: "Giacca \"Uno\" & Due",
  descriptionHtml: "<p>Testo con ]]> dentro &amp; <i>altro</i></p>", images: ["https://img.test/a.jpg?x=1&y=2"],
})]);
const xml = f.renderSpartooFeedXml(tricky.items);
check(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'), "xml declaration");
check(xml.includes("<url1>https://img.test/a.jpg?x=1&amp;y=2</url1>"), "photo urls are escaped");
const parsedTricky = f.parseSpartooFeedXml(xml);
const row = parsedTricky.get("10426189119829");
equal([row.manufacturer, row.name], ["Dolce & Gabbana <D&G>", "Giacca \"Uno\" & Due"]);
equal(row.sizes.map(s => s.reference), ["2", "4"]);
equal(row.photos, 1);
check(row.descriptionLengthIt > 20, "description survives the CDATA split");
const parsedBuilt = f.parsedFromItems(built.items);
equal([...parsedBuilt.keys()], ["10426189119829", "2", "4"]);
equal(parsedBuilt.get("10426189119829").discountIt, "322.00");
equal(parsedBuilt.get("2").discountIt, "322.00");
equal(f.parsedFromItems(f.buildSpartooFeed([product({variants: [variant(1, "M", 3, "8051781930859", "100.00", null)]})]).items).get("10426189119829").discountIt, "", "no compare-at price: no discount block");
equal([...f.styleMapFromParsed(parsedBuilt)], [["10426189119829", "10498"]]);
for (const bad of ["", "<root>", "<root><products><product></products></root>"]) assert.throws(() => f.parseSpartooFeedXml(bad)), checks++;

// ---- comparison -------------------------------------------------------------------
const same = f.compareSpartooFeeds(parsedBuilt, f.parsedFromItems(built.items));
equal([same.ours, same.reference_feed, same.both, same.references_identical, same.size_references_identical, same.mismatches], [3, 3, 3, true, true, {}]);
const changed = f.parsedFromItems(built.items);
changed.get("10426189119829").style = "9999";
changed.get("10426189119829").sizes[0].quantity = "9";
changed.get("2").sizes.push({name: "X", quantity: "1", reference: "999", ean: "1"});
changed.delete("4");
changed.set("77", {...changed.get("2"), reference: "77"});
const diff = f.compareSpartooFeeds(parsedBuilt, changed);
equal([diff.both, diff.only_ours.sample, diff.only_reference.sample, diff.references_identical, diff.size_references_identical], [2, ["4"], ["77"], false, false]);
equal(Object.fromEntries(Object.entries(diff.mismatches).map(([k, v]) => [k, v.count])), {style: 1, size_quantity: 1, size_references: 1});
check(f.compareSpartooFeeds(parsedBuilt, new Map()).only_ours.count === 3, "empty reference feed");
equal(diff.mismatches.style.examples, ["10426189119829: ours=10498 | reference=9999"], "mismatches carry ours-vs-reference values");
equal(diff.mismatches.size_quantity.examples.length, 1);
equal(same.discounted, {ours: 3, reference: 3}, "promotional products are counted on both sides");
{
  const noDiscount = f.parsedFromItems(built.items);
  for (const p of noDiscount.values()) p.discountIt = "";
  const d = f.compareSpartooFeeds(parsedBuilt, noDiscount);
  equal([d.discounted, d.mismatches.price_discount.count, d.mismatches.price_discount.examples[0].endsWith("reference=none")], [{ours: 3, reference: 0}, 3, true], "a reference without promotions shows as none");
  const many = new Map(); for (let i = 0; i < 20; i++) many.set(String(100 + i), {...parsedBuilt.get("2"), reference: String(100 + i), priceIt: "1.00"});
  const manyRef = new Map(); for (const [k, v] of many) manyRef.set(k, {...v, priceIt: "2.00"});
  equal(f.compareSpartooFeeds(many, manyRef).mismatches.price_list.examples.length, 6, "examples are capped");
}

// ---- a real feed is far bigger than a web-service reply ----------------------------
const bigProducts = Array.from({length: 1500}, (_, i) => product({
  id: gid("Product", 5000 + i), descriptionHtml: "<p>" + "Descrizione molto lunga ".repeat(120) + "</p>",
  variants: [variant(9000 + i, "M", 2, "8051781930859")],
}));
const bigXml = f.renderSpartooFeedXml(f.buildSpartooFeed(bigProducts, {styleByReference: new Map()}).items);
check(bigXml.length > 5_000_000, "synthetic feed is larger than the web-service limit");
equal(f.parseSpartooFeedXml(bigXml).size, 1500, "feeds above 5 million characters are read");

// ---- route ------------------------------------------------------------------------
const SECRET_URL = "https://files.channable.com/SECRETTOKEN123.xml";
const env = {MARE_BUSINESS_ACCESS_TOKEN: "test-bearer-token"};
const request = (path, token = "test-bearer-token", method = "GET") =>
  new Request("https://worker.test" + path, {method, headers: token ? {Authorization: `Bearer ${token}`} : {}});
let clock = 1_900_000_000_000;
const readFeedProducts = async (_env, options) => {
  readFeedProducts.last = options;
  return {products: [product(), product({id: gid("Product", 2), variants: [variant(10, "Default Title", 4, "8030859218792")]})], pages: 1, truncated: false, nextCursor: null};
};
const channableXml = f.renderSpartooFeedXml(f.buildSpartooFeed([product(), product({id: gid("Product", 2), variants: [variant(10, "Default Title", 4, "8030859218792")]})], {styleByReference: new Map([["10426189119829", "10498"], ["2", "10499"]])}).items);
const channableFetch = async url => {
  channableFetch.urls.push(String(url));
  return new Response(channableXml, {status: 200});
};
channableFetch.urls = [];
const call = (path, e = env, deps = {}, token) => {
  clock += 60_000;
  return routes.handleMarketplaceCutoverRequest(request(path, token), e, {readFeedProducts, fetchImpl: channableFetch, now: () => clock, ...deps});
};

equal((await call("/internal/marketplace/spartoo-feed", env, {}, "wrong")).status, 401);
equal((await routes.handleMarketplaceCutoverRequest(request("/internal/marketplace/spartoo-feed", null), env, {})).status, 401);
equal((await routes.handleMarketplaceCutoverRequest(request("/internal/marketplace/spartoo-feed", "test-bearer-token", "POST"), env, {})).status, 405);
const plain = await (await call("/internal/marketplace/spartoo-feed")).json();
equal([plain.ok, plain.read_only, plain.provider_writes, plain.shopify_writes, plain.channable_feed_configured], [true, true, 0, 0, false]);
equal([plain.products_read, plain.feed.products, plain.feed.sizes, plain.comparison], [2, 2, 3, null]);
equal(readFeedProducts.last, {limit: 2000, after: null, budgetMs: 120_000});
equal((await call("/internal/marketplace/spartoo-feed", env, {readFeedProducts: undefined})).status, 503);
for (const bad of ["?limit=0", "?limit=2001", "?limit=x", "?after=" + encodeURIComponent("<script>"), "?format=csv", "?format=xml&limit=51"])
  equal((await call("/internal/marketplace/spartoo-feed" + bad)).status, 400, bad);
const noSecret = await call("/internal/marketplace/spartoo-feed?compare=1");
equal([noSecret.status, (await noSecret.json()).error], [502, "channable_feed_not_configured"]);
const wrongHost = await call("/internal/marketplace/spartoo-feed?compare=1", {...env, CHANNABLE_SPARTOO_FEED_URL: "https://evil.example/feed.xml"});
equal([wrongHost.status, (await wrongHost.json()).error], [502, "channable_feed_not_configured"]);
equal(channableFetch.urls.length, 0, "never fetches a host other than files.channable.com");

const withSecret = {...env, CHANNABLE_SPARTOO_FEED_URL: SECRET_URL};
const compared = await call("/internal/marketplace/spartoo-feed?compare=1&limit=100", withSecret);
const comparedBody = await compared.text();
check(!comparedBody.includes("SECRETTOKEN123"), "the feed link is never returned");
const cmpJson = JSON.parse(comparedBody);
equal([compared.status, cmpJson.channable_feed_configured, cmpJson.comparison.references_identical, cmpJson.comparison.size_references_identical, cmpJson.comparison.mismatches], [200, true, true, true, {}]);
equal(cmpJson.feed.issues.style_missing, undefined, "category codes come from the reference feed");
equal(channableFetch.urls, [SECRET_URL]);

const partial = await (await call("/internal/marketplace/spartoo-feed?compare=1", withSecret, {
  readFeedProducts: async () => ({products: [product()], pages: 1, truncated: true, nextCursor: "abc"}),
})).json();
equal([partial.truncated, partial.next_cursor, partial.comparison_scope], [true, "abc", {partial: true, product_id_min: 0, product_id_max: 10426189119829, reference_products_in_range: 2}]);
equal([partial.comparison.ours, partial.comparison.reference_feed, partial.comparison.both, partial.comparison.only_reference.count], [1, 2, 1, 1], "a partial read compares only the reference products in the read id range");
const partialLater = await (await call("/internal/marketplace/spartoo-feed?compare=1&after=abc", withSecret, {
  readFeedProducts: async () => ({products: [product()], pages: 1, truncated: true, nextCursor: "def"}),
})).json();
equal([partialLater.comparison_scope.product_id_min, partialLater.comparison_scope.product_id_max, partialLater.comparison_scope.reference_products_in_range], [10426189119829, 10426189119829, 1], "with a cursor the range starts at the first product read");

// ---- bulk operation reader -------------------------------------------------------------
{
  const P = n => `gid://shopify/Product/${n}`, V = n => `gid://shopify/ProductVariant/${n}`, M = n => `gid://shopify/MediaImage/${n}`;
  const lines = [
    {id: P(1), title: "Pantalone", vendor: "K-Way", productType: "Pantaloni", descriptionHtml: "<p>Ciao</p>", psc1: {value: "Uomo"}, psc2: {value: "Pantaloni"}, model: {value: "PANT"}, mcolor: null, color: null, season: null, trFr: [{key: "body_html", value: "<p>Salut</p>"}], trDe: [], trEs: []},
    {id: V(10), title: "M", barcode: "8051781930859", price: "100.00", compareAtPrice: "150.00", inventoryQuantity: 3, __parentId: P(1)},
    {id: P(2), title: "Cappello", vendor: "Goorin Bros.", productType: "Cappelli e berretti", descriptionHtml: "", psc1: null, psc2: null, model: null, mcolor: null, color: null, season: null, trFr: [], trDe: [], trEs: []},
    {id: M(100), image: {url: "https://img.test/a.jpg"}, __parentId: P(1)},
    {id: V(11), title: "L", barcode: "8051781930866", price: "100.00", compareAtPrice: null, inventoryQuantity: 0, __parentId: P(1)},
    {id: V(20), title: "Unique", barcode: "8030859218792", price: "20.00", compareAtPrice: null, inventoryQuantity: 2, __parentId: P(2)},
    {id: M(101), image: {url: "https://img.test/b.jpg"}, __parentId: P(1)},
    {id: V(99), title: "X", barcode: null, price: "1", compareAtPrice: null, inventoryQuantity: 1, __parentId: P(404)},
  ];
  const jsonl = lines.map(l => JSON.stringify(l)).join("\n") + "\n";
  const asm = bulkMod.assembleBulkProducts(jsonl);
  equal([asm.nodes.length, asm.lines, asm.orphans, asm.variantsTruncatedProducts], [2, 8, 1, 0], "products rebuilt, children of an unknown parent counted as one orphan group");
  equal([asm.nodes[0].variants.nodes.map(v => v.title), asm.nodes[0].media.nodes.map(m => m.image.url), asm.nodes[1].media.nodes.length], [["M", "L"], ["https://img.test/a.jpg", "https://img.test/b.jpg"], 0], "children are grouped by parent in file order");
  const mapped = f.mapShopifyNode(asm.nodes[0]);
  equal([mapped.id, mapped.translations.fr, mapped.images.length, mapped.variants.length, mapped.variantsTruncated], [P(1), "<p>Salut</p>", 2, 2, false]);
  const feedFromBulk = f.buildSpartooFeed(asm.nodes.map(f.mapShopifyNode));
  equal([feedFromBulk.items.map(i => i.reference), feedFromBulk.items[0].sizes.map(sz => sz.reference)], [["1", "2"].map(String), ["10"]], "a bulk-read catalogue goes through the same generator (variant without stock excluded)");
  for (const bad of ["{not json}", "[1]", "null"]) assert.throws(() => bulkMod.assembleBulkProducts(bad), /spartoo_feed_bulk_invalid/), checks++;
  equal(bulkMod.assembleBulkProducts("\n\n").nodes, [], "empty file");
  check(bulkMod.SPARTOO_BULK_INNER_QUERY.includes("status:active") && !/\bfirst:/.test(bulkMod.SPARTOO_BULK_INNER_QUERY), "bulk query has the same filter and no page arguments");
  for (const ok of ["https://storage.googleapis.com/shopify-tiers-assets/x.jsonl?GoogleAccessId=1", "https://bulk.shopifycloud.com/x"]) check(bulkMod.isTrustedBulkResultUrl(ok), ok);
  for (const bad of ["http://storage.googleapis.com/x", "https://evil.example/x", "https://storage.googleapis.com.evil.example/x", "javascript:alert(1)", "", null, 5]) check(!bulkMod.isTrustedBulkResultUrl(bad), String(bad));

  const bulkDeps = {
    start: async () => ({id: "gid://shopify/BulkOperation/1", status: "CREATED"}),
    status: async () => ({id: "gid://shopify/BulkOperation/1", status: "COMPLETED", objectCount: "10"}),
    read: async () => ({products: [product()], bulk: {id: "gid://shopify/BulkOperation/1", status: "COMPLETED"}, assembly: {lines: 3, orphans: 0, variantsTruncatedProducts: 0}}),
  };
  const started = await (await call("/internal/marketplace/spartoo-feed?bulk=start", env, {bulk: bulkDeps})).json();
  equal([started.ok, started.bulk_operation_started, started.operation.status, started.provider_writes], [true, true, "CREATED", 0]);
  clock += 25_000;
  const statusBody = await (await call("/internal/marketplace/spartoo-feed?bulk=status", env, {bulk: bulkDeps})).json();
  equal(statusBody.bulk_status.status, "COMPLETED");
  clock += 25_000;
  const bulkRead = await (await call("/internal/marketplace/spartoo-feed?bulk=read&compare=1", withSecret, {bulk: bulkDeps})).json();
  equal([bulkRead.ok, bulkRead.truncated, bulkRead.bulk.status, bulkRead.bulk.lines, bulkRead.feed.products, bulkRead.comparison.only_ours.count, bulkRead.comparison.only_reference.count], [true, false, "COMPLETED", 3, 1, 0, 1], "a complete bulk read compares the whole catalogue against the reference");
  clock += 25_000;
  equal((await call("/internal/marketplace/spartoo-feed?bulk=nope", env, {bulk: bulkDeps})).status, 400);
  equal((await call("/internal/marketplace/spartoo-feed?bulk=read", env, {bulk: undefined})).status, 503);
  const running = await call("/internal/marketplace/spartoo-feed?bulk=read", env, {bulk: {...bulkDeps, read: async () => {throw new Error("spartoo_feed_bulk_running");}}});
  equal([running.status, (await running.json()).error], [502, "spartoo_feed_bulk_running"]);
  clock += 25_000;
  const rejected = await call("/internal/marketplace/spartoo-feed?bulk=start", env, {bulk: {...bulkDeps, start: async () => {throw Object.assign(new Error("spartoo_feed_bulk_start_rejected"), {detail: "A bulk operation is already in progress"});}}});
  const rejectedBody = await rejected.json();
  equal([rejected.status, rejectedBody.error, rejectedBody.error_detail], [502, "spartoo_feed_bulk_start_rejected", "A bulk operation is already in progress"]);
  clock += 25_000;
}

// ---- throttle retry and id range ------------------------------------------------
{
  let clockMs = 0; const slept = [];
  const opts = (extra = {}) => ({sleep: async ms => {slept.push(ms); clockMs += ms;}, now: () => clockMs, deadline: 60_000, ...extra});
  let n = 0;
  equal(await f.withThrottleRetry(async () => { if (++n < 3) throw new Error("shopify_lookup_query_error:Throttled"); return "ok"; }, opts()), "ok");
  equal([n, slept], [3, [2500, 2500]], "waits and retries while Shopify says Throttled");
  n = 0; slept.length = 0;
  await assert.rejects(f.withThrottleRetry(async () => { n++; throw new Error("shopify_lookup_query_error:Field 'x' doesn't exist"); }, opts())); checks++;
  equal([n, slept], [1, []], "other query errors are never retried");
  n = 0;
  await assert.rejects(f.withThrottleRetry(async () => { n++; throw new Error("Throttled"); }, opts({maxRetries: 2}))); checks++;
  equal(n, 3, "gives up after the retry limit");
  n = 0; clockMs = 59_000;
  await assert.rejects(f.withThrottleRetry(async () => { n++; throw new Error("Throttled"); }, opts())); checks++;
  equal(n, 1, "does not wait past the deadline");
  const ref = new Map([["5", {}], ["10", {}], ["20", {}], ["abc", {}], ["99999999999999999999", {}]]);
  equal([...f.referenceInIdRange(ref, 6, 20).keys()], ["10", "20"]);
}

const fail = await call("/internal/marketplace/spartoo-feed?compare=1", withSecret, {fetchImpl: async () => {throw new Error(SECRET_URL);}});
const failText = await fail.text();
equal(fail.status, 502);
check(!failText.includes("SECRETTOKEN123"), "failure does not echo the feed link");
equal(JSON.parse(failText).error, "spartoo_feed_failed");
const http500 = await call("/internal/marketplace/spartoo-feed?compare=1", withSecret, {fetchImpl: async () => new Response("no", {status: 500})});
equal((await http500.json()).error, "channable_feed_http_500");
const garbage = await call("/internal/marketplace/spartoo-feed?compare=1", withSecret, {fetchImpl: async () => new Response("<html><body>Forbidden SECRETTOKEN123</body></html>", {status: 200})});
const garbageBody = await garbage.json();
equal([garbage.status, garbageBody.error, garbageBody.error_detail], [502, "channable_feed_not_parseable", "chars=50;head=html"]);
check(!JSON.stringify(garbageBody).includes("SECRETTOKEN123"), "diagnostics never echo the downloaded content");
const shopifyRejected = await call("/internal/marketplace/spartoo-feed", withSecret, {readFeedProducts: async () => { throw new Error("shopify_lookup_query_error:Field 'translations' doesn't exist on type 'Product' <script>x</script>"); }});
const shopifyRejectedBody = await shopifyRejected.json();
equal([shopifyRejected.status, shopifyRejectedBody.error], [502, "shopify_lookup_query_error"]);
check(typeof shopifyRejectedBody.error_detail === "string" && shopifyRejectedBody.error_detail.includes("translations") && shopifyRejectedBody.error_detail.length <= 160 && !/[<>"]/.test(shopifyRejectedBody.error_detail), "Shopify query errors are reported as a short, character-restricted detail");
const shopifyDown = await call("/internal/marketplace/spartoo-feed", env, {readFeedProducts: async () => {throw new Error("shopify_lookup_rate_limited");}});
equal((await shopifyDown.json()).error, "shopify_lookup_rate_limited");

const asXml = await call("/internal/marketplace/spartoo-feed?format=xml&limit=10");
equal([asXml.status, asXml.headers.get("Content-Type")], [200, "application/xml; charset=utf-8"]);
check((await asXml.text()).includes("<reference_partenaire>10426189119829</reference_partenaire>"), "xml output");

clock += 1; // same instant as the previous call: throttled
const throttled = await routes.handleMarketplaceCutoverRequest(request("/internal/marketplace/spartoo-feed"), env, {readFeedProducts, now: () => clock});
equal(throttled.status, 429);

console.log(`marketplace spartoo feed: ${checks} checks passed`);
