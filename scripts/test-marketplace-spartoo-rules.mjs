import assert from "node:assert/strict";
import {build} from "esbuild";

// Rules that fill in what Shopify does not say, and the streaming reader. Synthetic data only.
const bundle = async contents => {
  const built = await build({stdin: {contents, resolveDir: process.cwd(), loader: "ts"}, bundle: true, format: "esm", platform: "neutral", write: false, logLevel: "silent"});
  return import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));
};
const r = await bundle("export * from './src/marketplace-spartoo-rules.ts'; export * from './src/marketplace-spartoo-feed.ts';");
let checks = 0;
const equal = (actual, expected, message) => {assert.deepEqual(actual, expected, message); checks++;};
const check = (value, message) => {assert(value, message); checks++;};
const throws = (fn, pattern, message) => {assert.throws(fn, pattern, message); checks++;};

// ---- table ------------------------------------------------------------------------------------
equal(r.SPARTOO_CATEGORIES.size, 240);
equal([r.categoryAllows("9999", "H"), r.categoryAllows("10000", "H"), r.categoryAllows("10000", "F"), r.categoryAllows("99999", "H")], [true, false, true, true], "a dress is not for men; an unknown code is not ours to refuse");

// ---- gender -------------------------------------------------------------------------------------
const gender = over => r.deriveSpartooGender({psCategory1: null, tags: [], title: "", productType: "Giacche", ...over});
equal(gender({psCategory1: "Unisex"}), "M");
equal(gender({tags: ["COL:Uomo"]}), "H");
equal(gender({tags: ["COL:Donna"]}), "F");
equal(gender({tags: ["COL:Uomo", "COL:Donna"]}), "M");
equal(gender({title: "Uomo Giacca Rossa"}), "H");
equal(gender({title: "Donna Giacca Rossa"}), "F");
equal(gender({title: "Zaino Banana", productType: "Zaini"}), "M", "accessories without any hint are for everybody");
equal(gender({title: "Giacca Rossa"}), null, "a jacket without any hint is not guessed");

// ---- model name -----------------------------------------------------------------------------------
const name = (title, vendor) => r.deriveModelName({title, vendor});
equal(name("K-Way Uomo Giacca Jacques Plus Nero", "K-Way"), "Jacques Plus");
check(!/goorin|cappell|nero/i.test(name("Goorin Bros. Cappellino The Panther Nero", "Goorin Bros.") ?? "x"), "no brand, category or colour");
equal(name("Giacca Nera", "K-Way"), null, "nothing left: no invented name");

// ---- sizes -----------------------------------------------------------------------------------------
equal(r.repairSpartooSize("41-46", "Calze", "Ecoalf"), "41 / 46");
equal(r.repairSpartooSize("36/41", "Calze", "Ecoalf"), "36 / 41");
equal(r.repairSpartooSize("41 / 46", "Calze", "Ecoalf"), null, "already right");
equal(r.repairSpartooSize("20-90", "Calze", "Ecoalf"), null, "a pair Spartoo does not know is left alone");
equal(r.repairSpartooSize("1", "Maglieria", "Grace & Mila"), "T1");
equal(r.repairSpartooSize("1", "Maglieria", "Altro"), null);
equal(r.repairSpartooSize("M", "Giacche", "K-Way"), null);

// ---- categories --------------------------------------------------------------------------------------
const model = r.learnCategories([{productType: "Giacche", sex: "H", code: "9999"}, {productType: "Giacche", sex: "H", code: "9999"}, {productType: "Giacche", sex: "H", code: "10050"}, {productType: "Vestiti", sex: "F", code: "10000"}, {productType: "Giacche", sex: "F", code: "0"}]);
equal(r.chooseCategory({liveCode: "10773", productType: "Giacche", sex: "H", model}), {code: "10773", source: "live"}, "a live code is never changed");
equal(r.chooseCategory({liveCode: "0", productType: "Giacche", sex: "H", model}), {code: "9999", source: "static"}, "two samples are not a rule: our table decides");
const solid = r.learnCategories([...Array(3).fill({productType: "Giacche", sex: "H", code: "10050"}), {productType: "Giacche", sex: "H", code: "9999"}, {productType: "Oggetto raro", sex: "H", code: "10093"}]);
equal(r.chooseCategory({liveCode: "", productType: "Giacche", sex: "H", model: solid}), {code: "10050", source: "learned"}, "three or more: follow the live catalogue");
equal(r.chooseCategory({liveCode: "", productType: "Oggetto raro", sex: "H", model: solid}), {code: "10093", source: "learned"}, "one sample is still better than nothing");
equal(r.chooseCategory({liveCode: null, productType: "Vestiti", sex: "H", model}), {code: null, source: null}, "a code not allowed for that gender is not used");
equal(r.chooseCategory({liveCode: null, productType: "Cinture", sex: "M", model}), {code: "10078", source: "static"});
equal(r.chooseCategory({liveCode: null, productType: "Oggetti", sex: "M", model}), {code: null, source: null});

// ---- colour names --------------------------------------------------------------------------------------
equal(["IT", "FR", "DE", "ES"].map(l => r.colorNameIn("Nero", l)), ["Nero", "Noir", "Schwarz", "Negro"]);
equal(["IT", "FR"].map(l => r.colorNameIn("Verde acqua", l)), ["Verde acqua", ""], "an unknown colour is left out abroad, not sent in Italian");
equal(r.colorNameIn(null, "FR"), "");

// ---- French sales --------------------------------------------------------------------------------------
const at = iso => Date.parse(iso), old = "2026-10-01T00:00:00Z";
equal([r.inFrenchSales(at("2027-01-06T04:59:00+01:00"), old), r.inFrenchSales(at("2027-01-06T05:00:00+01:00"), old), r.inFrenchSales(at("2027-02-02T23:59:00+01:00"), old), r.inFrenchSales(at("2027-02-03T00:01:00+01:00"), old)], [false, true, true, false]);
equal(r.inFrenchSales(at("2027-01-10T12:00:00+01:00"), "2026-12-20T00:00:00Z"), false, "on sale for less than a month before the start");
equal(r.inFrenchSales(at("2027-01-10T12:00:00+01:00"), null), false, "unknown date: not declared as sales");

// ---- feed with repairs -----------------------------------------------------------------------------------
const variant = (id, title, over = {}) => ({id: "gid://shopify/ProductVariant/" + id, title, barcode: "80517815353" + String(id).padStart(2, "0"), price: "90.00", compareAtPrice: "100.00", quantity: 2, ...over});
const product = (id, over = {}) => ({
  id: "gid://shopify/Product/" + id, vendor: "K-Way", title: "K-Way Uomo Giacca Jacques Nero", productType: "Giacche", descriptionHtml: "<p>Testo</p>", psCategory1: "Uomo", psCategory2: null,
  modelName: "JACQUES", color: "Nero", marketplaceColor: null, season: null, images: ["https://cdn.shopify.com/a.jpg"], translations: {}, variants: [variant(id * 10 + 1, "M")], tags: [], onSaleSince: old, ...over,
});
const styles = new Map([["1", "9999"], ["2", "9999"], ["3", "9999"], ["4", "9999"]]);
let built = r.buildSpartooFeed([product(1), product(2, {psCategory1: "Unisex", modelName: null})], {styleByReference: styles});
equal([built.items[1].sex, built.items[1].name, built.repairs, built.rejected], [null, null, {}, []], "without repair the output is what Channable sends");
built = r.buildSpartooFeed([product(1), product(2, {psCategory1: "Unisex", modelName: null}), product(5, {productType: "Oggetti", tags: ["COL:Uomo"], psCategory1: null})], {styleByReference: styles, repair: true, excludeFatal: true});
equal(built.items.map(i => [i.reference, i.sex, i.name, i.styleCode]), [["1", "H", "JACQUES", "9999"], ["2", "M", "Jacques", "9999"]]);
equal(built.rejected, [{reference: "5", reasons: ["category"]}], "what cannot be completed is listed, not sent");
equal([built.repairs.gender.count, built.repairs.name.count], [2, 1]);
built = r.buildSpartooFeed([product(3, {variants: [variant(31, "M", {quantity: 1}), variant(32, "M", {quantity: 5})]})], {styleByReference: styles, repair: true});
equal([built.items[0].sizes.map(s => s.reference), built.issues.size_duplicate.count], [["32"], 1], "same size twice: the one with more stock");
built = r.buildSpartooFeed([product(1), product(4, {variants: [variant(11, "M")]})], {styleByReference: styles});
equal(built.issues.ean_on_two_products.count, 1);
const january = at("2027-01-06T06:00:00+01:00");
built = r.buildSpartooFeed([product(1), product(2, {onSaleSince: "2026-12-28T00:00:00Z"}), product(3, {variants: [variant(31, "M", {compareAtPrice: null})]})], {styleByReference: styles, now: january});
equal(built.items.map(i => i.languages.map(l => l.sales ?? false)), [[false, true, false, false], [false, false, false, false], [false, false, false, false]], "sales only in France, only on discounted goods older than a month");
const xml = r.renderSpartooFeedXml(built.items);
equal(xml.match(/<sales>1<\/sales>/g).length, 1);
check(xml.includes("<rate></rate><sales>1</sales></discount>"));
built = r.buildSpartooFeed([product(1)], {styleByReference: styles, textsByReference: new Map([["1", {FR: "Texte"}]])});
equal(built.items[0].languages.map(l => l.description), ["Testo", "Texte", "Testo", "Testo"], "texts already live are kept until Shopify has its own");
built = r.buildSpartooFeed([product(1, {translations: {fr: "<p>Nouveau</p>"}})], {styleByReference: styles, textsByReference: new Map([["1", {FR: "Texte"}]])});
equal(built.items[0].languages[1].description, "Nouveau", "a Shopify translation wins");

const colors = b => b.items[0].languages.map(l => l.color);
equal(colors(r.buildSpartooFeed([product(1)], {styleByReference: styles})), ["", "", "", ""], "parity: the live feed sends no colour text without the marketplace metafield");
equal(colors(r.buildSpartooFeed([product(1, {marketplaceColor: "Black 001"})], {styleByReference: styles})), ["Black 001", "Black 001", "Black 001", "Black 001"]);
equal(colors(r.buildSpartooFeed([product(1)], {styleByReference: styles, repair: true})), ["Nero", "Noir", "Schwarz", "Negro"], "new product: colour in each language");
equal(colors(r.buildSpartooFeed([product(1)], {styleByReference: styles, repair: true, liveReferences: new Set(["1"])})), ["", "", "", ""], "a product already online keeps what it shows");

// ---- streaming reader: any chunk size gives the same products ------------------------------------------------
const tricky = r.renderSpartooFeedXml(r.buildSpartooFeed([product(1, {descriptionHtml: "Testo </product> e <product> &amp; ]]&gt; fine"}), product(2), product(3)], {styleByReference: styles}).items);
const whole = [...r.parseSpartooFeedXml(tricky)];
equal(whole.length, 3);
for (const size of [1, 7, 64, 1000]) {
  const got = new Map(), reader = r.createFeedReader(node => {const p = r.parseFeedProduct(node); got.set(p.reference, p);});
  for (let i = 0; i < tricky.length; i += size) reader.push(tricky.slice(i, i + size));
  equal(reader.end(), 3); equal([...got], whole, `chunks of ${size}`);
}
for (const [label, text] of [["cut in the middle", tricky.slice(0, -300)], ["closing tag missing", tricky.slice(0, -7)], ["not a feed", "<html><body>login</body></html>"], ["empty", ""]])
  throws(() => r.parseSpartooFeedXml(text), /spartoo_xml_invalid/, label);
equal(r.parseSpartooFeedXml('<?xml version="1.0"?><root><products></products></root>').size, 0);
const seeds = [];
r.forEachFeedProduct(tricky.replace("<code>FR</code>", "<code>FR</code>"), node => seeds.push(r.seedFromProduct(node)));
equal(seeds.map(s => [s.reference, s.style, s.texts]), [["1", "9999", {}], ["2", "9999", {}], ["3", "9999", {}]], "a text equal to the Italian one is not a translation");

console.log(`marketplace spartoo rules: ${checks} checks passed`);
