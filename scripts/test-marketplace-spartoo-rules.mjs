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
equal(r.SPARTOO_CATEGORIES.size, 241);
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

equal(r.chooseCategory({liveCode: "10111", productType: "Cappelli", sex: "H", named: "10110"}), {code: "10110", source: "name"}, "our own table corrects an inherited code");

// ---- category from the name ------------------------------------------------------------------------------
const cat = (productType, title, sex = "H", description = "") => r.categoryFromName({productType, title, sex, description});
const cats = (productType, sex, ...titles) => titles.map(t => cat(productType, t, sex));
// The four points Spartoo raised on 28 December 2026.
equal(cats("Cappelli e berretti", "H", "Cappellino Baseball Nero", "Goorin Bros Lone Wolf Trucker - Cappellino", "Berretto Beanie Bianco", "Furgora Bucket Black", "Berretto da Baseball Blu", "Seamless Wool 507 Blue"), ["10110", "10110", "10109", "10111", "10110", "10110"], "caps, beanies and hats are three categories");
equal([cat("Cuffie", "Cuffia Wengen Wool Beige", "F"), cat("Cappelli e berretti", "Cappello Usa Navy", "H", "Cappellino da baseball in cotone lavato"), cat("Cappelli e berretti", "Cappello di lana", "H")], ["10109", "10110", "10111"], "the description decides when the title does not");
equal(r.categoryFromName({reference: "10452552483157", productType: "Cappelli e berretti", title: "Cappello In Velluto", sex: "F"}), "10110", "seen in the photo");
equal([...cats("Borsoni e Valigie", "H", "Hilo Weekend Bag W3 Blue Dusk", "Borsone da Viaggio Textured Nero", "Red Redemption Carry-on Hard Luggage", "Trolley Cabina J44 Black"), cat("Zaini", "Zaino Laon")], ["10096", "10096", "10650", "10098", "10091"], "travel bags are not backpacks");
equal(cats("Camicie", "F", "Camicia Gigy Flannel Tartan", "Overshirt in Velluto"), ["10047", "12210"], "a women's shirt is not a top");
equal(cats("Camicie e bluse", "F", "Blusa in Cotone Ricamato", "Long Caftano Aghata"), ["10511", "10065"]);
equal(cats("Pochette e Borselli", "M", "Borsello Crossover Clutch", "Borsello Messenger Sling", "Astuccio Pencil Pouch", "Marsupio Boujee Strap", "Cosmetic Bag W3 Coal"), ["10678", "10755", "10567", "10094", "10639"], "no clutch under handbags");
equal(cat("Pochette e Borselli", "Borsello Savvy Crossbody", "M", "La sagoma affusolata del marsupio"), "10094");
// The gender must allow the code: otherwise the general one of the family.
equal([cat("Borse", "Tote Bag Mini", "F"), cat("Borse", "Tote Bag Mini", "H"), cat("Borse", "Borsa City Bag", "F")], ["10676", "10498", "10498"]);
equal([cat("Camicie", "Camicia In Flanella", "H"), cat("Camicie", "Camicia Bowling Sudan", "H"), cat("Camicie", "Camicia Leggera", "H", "camicia a maniche corte"), cat("Costumi", "Costume Panther", "H"), cat("Vestiti e abiti", "Abito Lungo", "H")], ["10771", "10770", "10770", "10778", null], "men's shirts have their own two codes");
equal(cats("Costumi", "F", "Costume Intero Lora", "Bikini Top Leah", "Slip Naomi", "Bikini Due Pezzi Leah"), ["9996", "9992", "9992", "9995"]);
equal([...cats("Calze", "H", "Calze Uomo Tartan Blu", "Calza Lunga Uomo Trottola", "Calze Contraste Low"), ...cats("Intimo", "F", "Un-Padded Bra", "Padded Bra", "Body Single Pack"), cat("Intimo", "Classic Trunk 3Pack"), cat("Intimo", "Kit regalo")], ["10087", "11863", "11864", "11394", "11396", "11412", "11475", null], "socks are not briefs");
equal(cats("Giacche e cappotti", "H", "Cappotto Alba Blu", "Piumino Uomo Josh", "Parka Black", "Giacca Doppiopetto Torino", "Giubbotto Krim", "Giacca Cartes Black", "Overshirt in Gabardina", "Giacca Denim e Lana"), ["10050", "10773", "10781", "10057", "10045", "9999", "12210", "10790"], "only coats are coats");
equal([cat("Giacche e cappotti", "Hunter Jacket", "H", "Piumino uomo Refrigiwear Hunter Jacket"), cat("Giacche e cappotti", "Giacca Ibrida", "H", "perfetta da alternare al piumino"), cat("Giacche e cappotti", "Giacca Jack", "H", "La giacca K-Way Jack"), cat("Gilet", "Gilet Leggero", "H", "Imbottitura in ovatta")], ["10773", "9999", "10800", "10773"], "a down jacket named as an alternative is not a down jacket");
equal([...cats("T-shirt e polo", "H", "T-shirt Uomo Logo", "T-shirt Manica Lunga", "Polo Uomo Sloan", "Polo Manica Lunga"), ...cats("T-shirt e top", "F", "Canotta Donna", "Top in Pizzo a Maniche Lunghe", "Maglia Donna in Jersey")], ["10056", "10697", "10052", "10782", "10048", "10511", "10001"]);
equal([...cats("Felpe", "H", "Felpa Girocollo", "Felpa con Cappuccio"), ...cats("Pantaloni", "H", "Pantalone Cargo", "Pantaloni Felpa Black", "Pantaloni York"), ...cats("Jeans", "F", "Jeans Skinny", "Marty Boy-Fit Jeans", "Jeans Melja"), cat("Teli mare", "Telo Mare Foutas")], ["10054", "10173", "10798", "10776", "10004", "10994", "10996", "9998", "11658"]);
equal([cat("Sneakers", "Trail Sbl"), cat("Set regalo", "Kit"), cat("", "Cappellino")], [null, null, null], "types we do not cover keep the live code");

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
const socks = product(6, {productType: "Calze", title: "Calze Uomo Tartan Blu", variants: [variant(61, "Unica")]}), wrong = new Map([["6", "11477"]]);
equal([r.buildSpartooFeed([socks], {styleByReference: wrong}).items[0].styleCode, r.buildSpartooFeed([socks], {styleByReference: wrong, repair: true, liveReferences: new Set(["6"])}).items[0].styleCode], ["11477", "10087"], "the inherited code is corrected also for products already online; parity mode still shows it");
equal(r.buildSpartooFeed([socks], {styleByReference: wrong, repair: true}).repairs.category, {count: 1, sample: ["6"], examples: ["6: ours=10087 | reference=11477 name:Calze"]});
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
