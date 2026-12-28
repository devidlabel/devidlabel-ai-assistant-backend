import assert from "node:assert/strict";
import {build} from "esbuild";
import {memoryD1} from "./lib/d1-memory.mjs";

// Pages are built only from facts the shop has, checked by Amazon first, and created only when switched on. Synthetic data.
const built = await build({stdin: {contents: "export * from './src/marketplace-amazon-page.ts'; export * from './src/marketplace-amazon-new-pages.ts'; export * from './src/marketplace-amazon-brands.ts'; export * from './src/marketplace-amazon-opened.ts'; export * from './src/marketplace-amazon-own-pages.ts'; export {shadeOf} from './src/marketplace-amazon-page-words.ts'; export {KINDS, colourSaid} from './src/marketplace-amazon-page-words.ts'; export {firstColour} from './src/marketplace-amazon-page-words.ts'; export {ensureEngineSchema} from './src/marketplace-engine-store.ts'; export * from './src/marketplace-parallel.ts';", resolveDir: process.cwd(), loader: "ts"},
  bundle: true, format: "esm", platform: "neutral", write: false, logLevel: "silent"});
const m = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));
let checks = 0;
const equal = (a, b, message) => {assert.deepEqual(a, b, message); checks++;};
const check = (v, message) => {assert(v, message); checks++;};

// ---- facts read from the shop's texts --------------------------------------------------------------------------------
const p = (title, productType, text = "", over = {}) => ({id: "gid://shopify/Product/77", title, vendor: "MC2 Saint Barth", productType, descriptionHtml: `<p>${text}</p>`, gender: "Donna", model: null, colour: null, images: ["https://cdn/a.jpg", "https://cdn/b.jpg"], ...over});
equal([["Lady Hunter Jacket", "Giacche e cappotti", "Piumino donna in nylon"], ["Bikini Top Guiana", "Costumi", ""], ["Slip Naomi", "Costumi", ""], ["Costume Uomo Syros", "Costumi", ""], ["Felpa Full Zip con cappuccio", "Felpe", ""], ["Cuffia Wengen", "Cappelli e cuffie", ""], ["Set regalo", "Set regalo", ""]].map(([t, c, d]) => m.kindOf(p(t, c, d))),
  ["down", "bikini_top", "bikini_bottom", "swim_shorts", "zip_sweat", "beanie", null]);
equal(["Sneaker White/Blue", "Felpa Sixte Green Blackish - Ecru", "3-Pack Slip Bianco/Blu/Nero", "Sciarpa Tartan 00", "Pochette A Righe Azzurre", "Shop Bag"].map(m.firstColour), ["white", "green", "multi", "multi", "light_blue", null]);
equal(m.colourOf(p("Stivale Rodeo", "Stivali", "fantasia nei toni del marrone e bianco", {colour: "Verde"})), "brown", "what the text says beats a wrong field");
equal(m.colourOf(p("Maglia Lucille", "Maglieria", "", {colour: "Grigio"})), "grey");
equal([["Slip Marielle 18", "Lo slip Marielle marrone con profili panna", "Multi"], ["Maglia Turtlein", "Maglia uomo marrone in lana con ricamo", "Bianco"], ["Slip String 0010", "nero con profili bianchi", "Multi"], ["Costume Syros 61", "fondo bianco e blu a righe sottili", "Multi"], ["Borsa Vivian", "Borsa con bordi colorati. Dettagli color nero", null], ["Bermuda Cargo", "Interno delle tasche con stampa fantasia", null], ["Cappello Davis", "con scritta rossa", "Blu"]].map(([t, d, c]) => m.colourOf(p(t, "Costumi", d, {colour: c}))),
  ["brown", "brown", "black", "multi", null, null, "blue"], "the colour of the product, not of its trims; the shop's field comes last");
equal(["DL MTR 16031 ARMY 44", "Cuffia Aubergine"].map(m.firstColour), ["green", "purple"]);
const closes = (kind, text) => m.closuresOf(m.KINDS[kind], text).map(c => c[0]).join("+");
equal([closes("coat", "Cappotto. Chiusura con zip e patta interna antivento / 2 tasche con zip"), closes("dress", "una pratica chiusura frontale con bottoni"), closes("skirt", "gonna midi a portafoglio in similpelle"), closes("bikini_bottom", "slip con laccetti laterali"), closes("handbag", "Tasca interna con zip"), closes("handbag", "Chiusura: Superiore con moschettoni"), closes("handbag", "presenta chiusura a zip, manici"),
  closes("swim_shorts", "vita elasticizzata, una tasca posteriore con patella, chiusura in velcro"), closes("skirt", "fascia elastica in vita"), closes("skirt", ""), closes("sneakers", ""), closes("sneakers", "slip-on"), closes("card_holder", "patta magnetica"), closes("jeans", "")],
  ["Cerniera", "Bottoni", "A portafoglio", "Laccetti", "Vedi immagini", "Moschettone", "Cerniera", "Elastico", "Elastico", "Vedi immagini", "Lacci", "Senza chiusura", "Magnetica", "Bottoni+Cerniera"], "what the text says, or what goes without saying, or the pictures");
equal(["Bordo in pelliccia naturale di volpe (Vulpes lagopus)", "tessuto composto da fibre sintetiche, non da pelliccia animale", "Cappuccio con bordo in vera pelliccia", "giacca effetto pelliccia di volpe", "eco-pelliccia di visone", "collo in pelliccia di procione"].map(t => m.ANIMAL_FUR.test(t)), [true, false, true, false, false, true]);
equal(m.withoutShopTalk("Reggiseno in cotone. Disponibile nelle taglie M, L, è la scelta giusta.\nMorbido e leggero\nVedi www.esempio.it"), "Reggiseno in cotone.\nMorbido e leggero");
equal(m.compositionOf("40% lana, 10% cashmere, 25% viscosa, 25% poliammide. Fodera 100% cotone").map(c => [c.percent, c.material[0]]), [[40, "Lana"], [25, "Viscosa"], [25, "Poliammide"], [10, "Cashmere"]]);
equal(m.compositionOf("73% pelle, 22% camoscio"), [], "an incomplete list is not stated");
equal(["La composizione cotton 95% , elastane 5% aiuta", "Tessuto: cotone 60%, lino 40%", "73% pelle, 22% suede, 5% glitter", "fodera cotone 100%"].map(t => m.compositionOf(t).map(c => `${c.percent} ${c.material[0]}`)), [["95 Cotone", "5 Elastan"], ["60 Cotone", "40 Lino"], [], []], "the other order too");
equal(m.compositionOf("imbottitura 100% piuma"), [], "the filling is not the fabric");
const made = (text, title = "Nome") => { const r = m.materialsOf(`${title}\n${text}`); return r && `${r.blend ? "misto " : ""}${r.materials.map(x => x[0]).join("+")}`; };
equal(["Borsa in vera pelle con manici", "Felpa morbida sulla pelle, da abbinare al denim. Polsini elasticizzati", "Maglia pensata per te. ".repeat(15) + "Con pantaloni in lino", "realizzato in paglia sintetica, decorato con manici e bordi in vera pelle", "Realizzata in morbida maglia di lana e viscosa , offre calore", "Borsa in morbida eco-pelliccia con tracolla in pelle sintetica", "Realizzata in morbido misto cashmere, garantisce una sensazione piacevole sulla pelle", "Giacca con cappuccio foderato in eco-pelliccia", "con imbottitura 100% piuma, guscio in nylon antivento e dettagli in pelle", "Tomaia: 73% pelle, 22% suede, 5% tessuto glitter. Suola: 100% gomma"].map(x => made(x)),
  ["Pelle", null, null, "Paglia sintetica", "Lana+Viscosa", "Ecopelliccia", "misto Cashmere", null, "Nylon", "Pelle+Pelle scamosciata"]);
equal([made("Perfetta con ogni look", "Borsa Colette In Lino Panna"), made("Maglia calda", "Camicia Gigy Corduroy")], ["Lino", "Velluto"], "the title says it when the text does not");
equal(m.compositionOf("Fodera: 100% cotone. Esterno: 80% lana 20% poliammide").map(c => [c.percent, c.material[0]]), [[80, "Lana"], [20, "Poliammide"]], "the lining is not the fabric");
equal([m.compositionOf("Esterno e fodera: 100% poliammide. Imbottitura: 100% poliestere"), m.compositionOf("35% cotone, 65% poliestere"), m.compositionOf("Suola: 100% gomma")].map(l => l.map(c => `${c.percent} ${c.material[0]}`)), [["100 Poliammide"], ["65 Poliestere", "35 Cotone"], []], "largest first; a sole is not the shoe");
equal([m.measuresOf("Dimensioni: L 32 cm x H 38 cm x P 12 cm"), m.measuresOf("Dimensioni: 37 x 25 x 11,5 cm"), m.measuresOf("cm 9 x cm 12"), m.measuresOf("10.000 mm di colonna d'acqua")], [[32, 38, 12], [37, 25, 11.5], [9, 12], null]);
equal(["Taglia Unica", "XS/S", "3XL", "40 EU", "42", "W31"].map(s => m.sizeOf(s, "COAT")), [{one: true}, {alpha: "x_s", to: "s"}, {alpha: "3x_l"}, {numeric: 40}, {numeric: 42}, null]);
equal([m.sizeOf("40 EU", "SHOES"), m.sizeOf("12", "SHOES")], [{shoe: 40}, null]);

// ---- the page ---------------------------------------------------------------------------------------------------------
const price = {price: 100, min: 80, max: 130}, v = (size, over = {}) => ({sku: `MC2_X_${size}`, size, barcode: "8057338516699", qty: 2, price, list: 90, origin: null, ...over});
const g = (item, k) => item.attributes[k]?.[0]?.value;
const knit = p("Maglia Lucille Soft 13 Nut", "Maglieria", "Maglia girocollo in cotone con logo ricamato. Composizione: 100% cotone", {model: "Lucille Soft"});
const brand = m.brandOf("MC2 Saint Barth");
let page = m.buildPage(knit, [v("S"), v("M")], brand, "IT");
equal(page.items.map(i => [i.sku, g(i, "parentage_level"), g(i, "item_name")]), [["P-77", "parent", "MC2 Saint Barth Maglione Donna Lucille Soft, Marrone"], ["MC2_X_S", "child", "MC2 Saint Barth Maglione Donna Lucille Soft, Marrone, S"], ["MC2_X_M", "child", "MC2 Saint Barth Maglione Donna Lucille Soft, Marrone, M"]]);
equal([g(page.items[1], "country_of_origin"), page.items[1].attributes.list_price[0].value_with_tax, page.items[1].attributes.fulfillment_availability[0].quantity, page.items[1].attributes.purchasable_offer[0].minimum_seller_allowed_price[0].schedule[0].value_with_tax], ["CN", 100, 2, 80], "list price never below the price");
check(!page.items[0].attributes.purchasable_offer && !page.items[0].attributes.fulfillment_availability, "the parent sells nothing");
equal(["DE", "FR", "ES"].map(x => g(m.buildPage(knit, [v("S")], brand, x).items[0], "item_name")), ["MC2 Saint Barth Pullover Damen Lucille Soft, Braun, S", "MC2 Saint Barth Pull Femme Lucille Soft, Marron, S", "MC2 Saint Barth Jersey Mujer Lucille Soft, Marrón, S"]);
const german = m.buildPage(knit, [v("S")], brand, "DE").items[0].attributes;
equal(german.bullet_point.map(b => b.value).slice(0, 3), ["MC2 Saint Barth Pullover für Damen Lucille Soft: Originalprodukt in der Farbe Braun.", "ZUSAMMENSETZUNG: 100% Baumwolle.", "DETAILS: Rundhalsausschnitt, gesticktes Logo."]);
check(!/maglia|cotone|ricamato/i.test(JSON.stringify(german)), "no Italian left on a German page");
check(!/devidlabel|hotmail/i.test(JSON.stringify(page.items)), "never a contact of ours on another brand");
equal(page.items[1].attributes.gpsr_manufacturer_reference[0].gpsr_manufacturer_email_address, "info@mc2saintbarth.com");
// numbers of Italian clothing sizes abroad
equal([["DE", "COAT", "female", 42], ["FR", "COAT", "female", 42], ["ES", "PANTS", "female", 42], ["DE", "PANTS", "male", 50], ["FR", "PANTS", "male", 48], ["ES", "SHORTS", "male", 50], ["FR", "COAT", "male", 50], ["ES", "PANTS", "male", 32], ["DE", "PANTS", "female", 28], ["DE", "COAT", "unisex", 48], ["IT", "PANTS", "male", 50]].map(x => m.localSize(...x)), [36, 38, 38, 50, 42, 44, 50, 32, 28, null, 50]);
equal([["DE", "unisex", "Donna", 38], ["FR", "unisex", "Uomo", 38], ["DE", "unisex", "Unisex", 41], ["FR", "unisex", null, 40], ["IT", "unisex", "Donna", 38], ["ES", "unisex", null, 44], ["FR", "male", "Donna", 38], ["DE", "female", null, 45]].map(x => m.shoeGender(...x)), ["women", "men", "men", "women", "unisex", "unisex", "men", "women"], "no unisex shoe sizes in Germany and France");
const jacket = p("Giacca Audrey Nera", "Giacche e cappotti", "Giacca", {vendor: "K-Way"}), kway = m.brandOf("K-Way");
const abroad = (market, options) => m.buildPage(jacket, [v("42", {origin: "CN", asin: "B0AAAAAAAA"})], kway, market, options).items[0];
equal([g(abroad("DE"), "merchant_suggested_asin"), abroad("DE").attributes.apparel_size[0].size, abroad("DE").attributes.apparel_size[0].size_system, g(abroad("DE"), "item_name")], ["B0AAAAAAAA", "numeric_36", "as3", "K-Way Jacke Damen Audrey, Schwarz, IT 42"]);
check(abroad("FR").attributes.bullet_point.some(b => /taille italienne 42, soit environ une taille française 38/.test(b.value)) && /taille italienne 42/.test(g(abroad("FR"), "product_description")), "the text says both numbers");
equal(abroad("FR", {sizeShift: 0}).attributes.apparel_size[0].size, "numeric_42", "a family that shows Italian numbers goes on showing them");
const jeans = p("Jeans Grover Blu", "Jeans", "Jeans dritti in denim", {vendor: "K-Way", gender: "Uomo"}), w32 = m.buildPage(jeans, [v("32", {origin: "TN"})], kway, "ES").items[0];
equal([w32.attributes.bottoms_size[0], g(w32, "item_name").split(", ").pop(), w32.attributes.leg[0].style[0].value, g(w32, "fabric_wash")], [{size_system: "as4", size_class: "waist", waist_size: "numeric_32", body_type: "regular", height_type: "regular", marketplace_id: "A1RKKUPIHCS9HS"}, "W32", "Pierna recta", "Ver las fotos"], "inches are the same everywhere");
const w32l34 = m.buildPage(jeans, [v("32", {origin: "TN", sku: "KWAY_X_32_L34"})], kway, "FR").items[0];
equal([w32l34.attributes.bottoms_size[0].waist_size, w32l34.attributes.bottoms_size[0].inseam_size, g(w32l34, "item_name").split(", ").pop()], ["numeric_32", "numeric_34", "W32 L34"]);
const trousers = m.buildPage(p("Pantalone Mirtos Beige", "Pantaloni", "Pantalone in cotone", {vendor: "K-Way", gender: "Uomo"}), [v("50", {origin: "TN"})], kway, "IT").items[0];
equal([g(trousers, "fit_type"), trousers.attributes.leg[0].style[0].value], ["Regular", "Vedi immagini"], "Amazon wants a fit and a leg on every pair of trousers");
// what is missing is never invented
const plain = m.buildPage(p("Sneaker Cloud Latte", "Sneakers", "Sneaker da donna con suola in gomma"), [v("38 EU")], brand, "DE").items[0];
equal([g(plain, "fabric_type"), g(plain, "leather_type"), g(plain, "sole_material"), g(plain, "lining_description"), plain.attributes.bullet_point.some(b => /MATERIAL/.test(b.value))], ["Siehe Etikett", "Nicht angegeben", "Gummi", "Siehe Etikett", false], "what our text does not say, the page does not say either");
equal(g(m.buildPage(p("Felpa Vital Nera", "Felpe", "Felpa in tessuto tecnico impermeabile"), [v("S")], brand, "IT").items[0], "fabric_type"), "Tessuto tecnico");
equal(Object.keys(plain).length > 0 && ["toe_style", "neck", "sleeve", "leg"].filter(k => plain.attributes[k]), [], "Amazon does without: left out");
equal([plain.attributes.shaft[0].height[0].value, g(plain, "height_map")], ["Unter dem Knöchel", "Unter dem Knöchel"], "one height, not two");
const sweat = m.buildPage(p("Felpa Vital Nera", "Felpe", "Felpa morbida"), [v("S")], brand, "IT").items[0].attributes, vrai = m.buildPage(p("Giacca Le Vrai 4.0 Claude Orsetto Nera", "Giacche e cappotti", "Giacca", {vendor: "K-Way", model: "Le Vrai 4.0 Claude Orsetto"}), [v("S", {origin: "CN"})], kway, "DE").items[0];
equal([sweat.neck, sweat.water_resistance_level, sweat.fit_type, g(vrai, "item_name"), g(vrai, "water_resistance_level"), vrai.attributes.fit_type], [undefined, undefined, undefined, "K-Way Jacke Damen Le Vrai 4.0 Claude, Schwarz, S", "waterproof", undefined]);
equal(m.buildPage(p("Piumino Seriola Nero", "Giacche e cappotti", "Bordo in pelliccia naturale di volpe"), [v("S")], brand, "DE"), {refused: "animal_fur"}, "a person decides on real fur");
equal(m.buildPage(jacket, [v("S")], kway, "IT").refused, [{sku: "MC2_X_S", reason: "origin_unknown"}]);
equal(m.buildPage(knit, [v("S", {barcode: null})], brand, "IT").refused, [{sku: "MC2_X_S", reason: "no_barcode"}]);
equal(m.buildPage(p("Pochette Smooth Nera", "Pochette", "Pochette unisex"), [v("Taglia Unica")], brand, "IT"), {refused: "measures_unknown"});
equal(m.buildPage({...knit, images: []}, [v("S")], brand, "IT"), {refused: "no_image"});
const own = m.buildPage(p("Helsinki - Maglia Scollo V - Grigio", "Maglieria", "100% lana", {vendor: "Devid Label", gender: "Uomo"}), [v("S", {barcode: null})], m.brandOf("Devid Label"), "IT").items[0];
equal([g(own, "supplier_declared_has_product_identifier_exemption"), g(own, "country_of_origin")], [true, "IT"], "our own goods have no codes: Amazon exempted them");
const ours = (title, market) => g(m.buildPage(p(title, "Bermuda", "Bermuda", {vendor: "Devid Label", gender: "Uomo", model: "DLDAV"}), [v("44", {barcode: null, sku: "DL_X 1 SABBIA_44"})], m.brandOf("Devid Label"), market).items[0], "item_name");
equal([ours("Biarritz - Bermuda in Denim - Light Wash", "ES"), ours("DSQ - Bermuda Cargo - Cotone", "ES"), ours("Culebra - Bermuda Cargo - Essential", "IT")], ["Devid Label Bermudas vaqueras Hombre Biarritz Light Wash, Arena, IT 44", "Devid Label Bermudas cargo Hombre, Arena, IT 44", "Devid Label Bermuda Cargo Uomo Culebra Essential, Sabbia, 44"], "our own names, never another maker's");
const army = m.buildPage(p("Salina - Bermuda in Cotone - Essential", "Bermuda", "Interno delle tasche con stampa fantasia, perfetto con il blu e il bianco", {vendor: "Devid Label", gender: "Uomo"}), [v("44", {barcode: null, sku: "DL_MTR 16031 ARMY_44"})], m.brandOf("Devid Label"), "ES").items[0];
equal([g(army, "color"), g(m.buildPage(p("Helsinki - Maglia Scollo V - Lana Cashmere", "Maglieria", "Colore: grigio", {vendor: "Devid Label", gender: "Uomo"}), [v("S", {barcode: null, sku: "DL_HEL_S"})], m.brandOf("Devid Label"), "DE").items[0], "item_name")], ["Verde militar", "Devid Label Pullover mit V-Ausschnitt Herren Helsinki, Grau, S"], "the colour is in our SKU, with the name we give it; a material is not a name");
equal(m.colourOf(p("Bikini Top Guiana 18", "Costumi", "Il top bikini marrone con profili panna. Le impunture e rifiniture color panna creano contrasto", {colour: "Multi"})), "brown");
const pack = m.buildPage(p("Thong Brief Tri-Pack Multicolore", "Intimo", "Perizoma"), [v("S")], brand, "FR").items[0];
equal([g(pack, "number_of_items"), g(pack, "item_name")], [3, "MC2 Saint Barth String Femme Thong Brief Tri-Pack, Multicolore, S"]);

// ---- Amazon's answers ---------------------------------------------------------------------------------------------------
equal(m.readAnswer(200, {status: "VALID", issues: [{severity: "WARNING", code: "1"}]}).ok, true);
equal(m.readAnswer(200, {status: "INVALID", issues: [{severity: "ERROR", code: "90220", attributeNames: ["closure"], message: "x"}]}).detail, "90220:closure | x");
// the message as Amazon writes it, in the four languages
const inGerman = "Die angegebene item_id entspricht der ASIN B0FX36QTFG, aber einige Daten widersprechen: „{color.standardized_values,color.value}“ steht im Konflikt mit den Werten „{color.value,color.standardized_values}“ im Amazon-Katalog (Händler [it_IT: standardized_values \"Bianco\", value \"Bianco\", de_DE: standardized_values \"Weiß\", value \"Weiß\"] / Amazon [it_IT: value \"Grigio Chiaro\", standardized_values \"undefined\", en_GB: value \"Bright Grey (Ral 7035)\", standardized_values \"Grey\"]). Geh bitte wie folgt vor";
const inFrench = "correspond à l'ASIN B0G2CWW45Z : « item_name » (Marchand : [it_IT: \"Hunter Jacket Sea Turtle\", fr_FR: \"RefrigiWear Doudoune, Bleu, XXL\" et 1 autre(s)]/Amazon : [it_IT: \"RefrigiWear Giubbotti Uomo\", en_GB: \"RefrigiWear Men's Jackets\"]), « customer_id » (Marchand : [\"263\"]/Amazon : [\"263\"]). Pour résoudre";
const answerTo = (message, market) => m.readAnswer(200, {status: "INVALID", issues: [{severity: "ERROR", code: "8541", attributeNames: ["color"], message}]}, market);
equal([answerTo(inGerman, "DE").detail, answerTo(inGerman, "IT").detail, answerTo(inFrench, "FR").detail, answerTo("nothing here", "IT").page], ["8541:color {\"color\":\"Grau\"}", "8541:color {\"color\":\"Grigio Chiaro\"}", "8541:color {\"item_name\":\"RefrigiWear Men's Jackets\",\"customer_id\":\"263\"}", null]);
const twin = answerTo(inGerman, "DE"), says = (key, value, language = "en_GB") => ({[key]: {ours: {}, theirs: {[language]: {value, standard: null}}}});
equal([twin.page.asin, twin.page.clashes.color.ours, twin.ok], ["B0FX36QTFG", {it_IT: ["Bianco"], de_DE: ["Weiß"]}, false]);
const theirs = m.inAmazonsWords(page.items[1], "MC2 Saint Barth", "DE", {...says("color", "Bright Grey (Ral 7035)"), ...says("customer_id", "263")});
equal([theirs.attributes.color[0].value, theirs.attributes.color[0].standardized_values, g(page.items[1], "color")], ["Grau", ["Grau"], "Marrone"], "its colour in our words for the country, on a copy");
equal([m.inAmazonsWords(page.items[1], "MC2 Saint Barth", "IT", says("brand", "Somebody Else")), m.inAmazonsWords(page.items[1], "MC2 Saint Barth", "IT", {}), m.inAmazonsWords(page.items[1], "MC2 Saint Barth", "IT", says("color", "Marrone")), g(m.inAmazonsWords(page.items[1], "MC2 Saint Barth", "IT", says("brand", "Mc2 Saint Barth")), "brand")], [null, null, null, "Mc2 Saint Barth"], "another brand is another product; what we say already is not said again");

// ---- the round ------------------------------------------------------------------------------------------------------------
const NOW = Date.parse("2026-12-23T19:00:00Z");
const setup = async rows => {
  const db = memoryD1();
  await m.ensureEngineSchema(db);
  for (const [i, x] of rows.entries()) {
    const id = `gid://shopify/Product/${i + 1}`, node = {title: x.title ?? "Maglia Lucille Nera", vendor: x.vendor ?? "MC2 Saint Barth", productType: x.type ?? "Maglieria", descriptionHtml: "<p>Maglia in cotone</p>", psc1: {value: "Donna"}, model: {value: "Lucille"}, media: {nodes: [{image: {url: "https://cdn/a.jpg"}}]}, publishedAt: "2026-01-01"};
    await db.prepare("INSERT INTO products (id, shop_updated_at, fetched_at, node) VALUES (?1, '', 0, ?2)").bind(id, JSON.stringify(node)).run();
    for (const [n, size] of (x.sizes ?? ["S", "M"]).entries()) {
      const sku = `${x.key}_${size}`, market = x.market ?? "IT";
      await db.prepare("INSERT INTO variants (id, product_id, title, sku, barcode, price, compare_at, qty, product_updated_at, position, changed_at) VALUES (?1, ?2, ?3, ?4, '8057338516699', '100', '100', 1, '', ?5, 0)").bind(`gid://shopify/ProductVariant/${i}${n}`, id, size, sku, n).run();
      await db.prepare("INSERT INTO amazon_listings (market, sku, status, want_qty, want_price, vendor, problem, seen_at) VALUES (?1, ?2, NULL, 1, ?3, ?4, 'missing', 0)").bind(market, sku, 100 - i, node.vendor).run();
      await db.prepare("INSERT INTO amazon_new_offers (market, sku, asin, state, reason, checked_at) VALUES (?1, ?2, NULL, ?3, NULL, 0)").bind(market, sku, x.state ?? "no_page").run();
      if (x.complaint) await db.prepare("INSERT INTO amazon_diagnosis (market, sku, read_at, codes) VALUES ('ES', ?1, 0, ?2)").bind(sku, x.complaint).run();
    }
  }
  return db;
};
let answers, calls, sentBodies = {};
const fetchImpl = async (input, init = {}) => {
  const url = new URL(String(input)), sku = decodeURIComponent(url.pathname.split("/").pop()), preview = url.searchParams.get("mode") === "VALIDATION_PREVIEW";
  equal([url.origin, init.redirect], ["https://sellingpartnerapi-eu.amazon.com", "manual"]);
  if (init.method === "GET") { calls.push(`read ${sku}`); return Response.json(url.pathname.startsWith("/catalog/") ? {summaries: [{size: "44 ES"}]} : {relationships: [{relationships: [{parentSkus: ["FAMILY"], variationTheme: {theme: "SIZE"}}]}]}); }
  const body = JSON.parse(init.body);
  equal([init.method, body.requirements], ["PUT", "LISTING"]);
  calls.push(`${preview ? "check" : "create"} ${sku}`);
  sentBodies[sku] = body.attributes;
  let wrong = answers[sku.replace(/_(S|M|\d\d)$/, "")];
  if (typeof wrong === "function") wrong = wrong(body.attributes);
  return Response.json(wrong ? {status: "INVALID", issues: [{severity: "ERROR", ...wrong}]} : {status: preview ? "VALID" : "ACCEPTED", submissionId: "s"});
};
const query = async (_q, {ids}) => ({nodes: ids.map(id => ({id, inventoryItem: {countryCodeOfOrigin: null}}))});
const round = (db, mode) => { calls = []; return m.createNewPages(db, {MARKETPLACE_AMAZON_PAGES: mode, AMAZON_SP_API_SELLER_ID: "A1SELLERFIXTURE"}, {query, token: async () => "t", fetchImpl, now: () => NOW, sleep: async () => {}, deadline: NOW + 300_000, workers: 1}); };
answers = {CLOSED: {code: "5461", message: "x"}, TWIN: {code: "8541", attributeNames: ["model_name"], message: "ASIN B0G2CPZCLS"},
  WORDS: a => (a.color[0].value === "Grigio" ? null : {code: "8541", attributeNames: ["color"], message: "ASIN B0G2CPZCLT: '{color.value}' conflicts with 'color' (Merchant: [it_IT: value \"Nero\"] / Amazon: [en_GB: value \"Dark Grey\"])"}),
  WHITE: a => (a.color[0].value === "Bianco" ? null : {code: "8541", attributeNames: ["color"], message: "ASIN B0G2CPZCLU: '{color.value}' conflicts with 'color' (Merchant: [it_IT: value \"Nero\"] / Amazon: [en_GB: value \"White\"])"}), BAD: {code: "90220", attributeNames: ["closure"], message: "x"}};
const rows = [{key: "GOOD"}, {key: "CLOSED", vendor: "Refrigiwear", title: "Maglia Nera"}, {key: "CLOSED2", vendor: "Refrigiwear"}, {key: "TWIN", sizes: ["S"]}, {key: "WORDS", sizes: ["S"]}, {key: "WHITE", sizes: ["S"]}, {key: "BAD", sizes: ["S"]}, {key: "COMPLAINT", complaint: "100632,18516"}, {key: "SPR", vendor: "Sprayground"}, {key: "COM", vendor: "Marcelo Burlon - County Of Milan", market: "DE"}, {key: "NOBARCODE", state: "no_barcode"}, {key: "NOBRAND", vendor: "Nobody"}];
let db = await setup(rows);
equal([(await round(db, "off")).waiting, calls], [0, []]);
let run = await round(db, "plan");
check(calls.every(c => c.startsWith("check ")), "plan: Amazon only checks");
check(!calls.some(c => /COMPLAINT|SPR|COM_|NOBARCODE|NOBRAND/.test(c)), "never under a trademark complaint, never where a person said no, never without a known brand");
equal([run.valid, run.created, run.exists, run.refused], [3, 0, 1, 2]);
const states = () => Object.fromEntries(db.raw.prepare("SELECT sku, state, detail FROM amazon_pages ORDER BY sku").all().map(x => [x.sku, x.detail ? `${x.state} ${x.detail}` : x.state]));
equal(states(), {BAD_S: "refused 90220:closure | x", CLOSED2_M: "missing_fact origin_unknown", CLOSED2_S: "missing_fact origin_unknown", CLOSED_M: "missing_fact origin_unknown", CLOSED_S: "missing_fact origin_unknown", GOOD_M: "valid", GOOD_S: "valid", TWIN_S: "exists 8541:model_name", WHITE_S: "refused other_colour: 8541:color {\"color\":\"Bianco\"}", WORDS_S: "valid"});
equal([sentBodies.WORDS_S.color[0].value, sentBodies.WHITE_S.color[0].value], ["Grigio", "Nero"], "asked again in Amazon's words; not when its page shows another colour: the barcode may be wrong");
equal(db.raw.prepare("SELECT state FROM amazon_new_offers WHERE sku = 'WHITE_S'").get().state, "no_page", "and no offer goes on that page");
equal({...db.raw.prepare("SELECT state, asin FROM amazon_new_offers WHERE sku = 'TWIN_S'").get()}, {state: "ready", asin: "B0G2CPZCLS"}, "a page that exists goes to the step that opens offers");
run = await round(db, "plan");
equal([run.waiting, calls], [0, []], "each answer is kept");
const bad = db.raw.prepare("SELECT v.product_id AS id FROM variants v WHERE v.sku = 'BAD_S'").get().id;
db.raw.prepare("UPDATE products SET shop_updated_at = ? WHERE id = ?").run(new Date(NOW + 1000).toISOString().replace(/\.\d+/, ""), bad);
equal([(await round(db, "plan")).waiting, calls], [1, ["check BAD_S"]], "a refused page is asked again when the shop changes the product");
db.raw.prepare("UPDATE products SET shop_updated_at = '' WHERE id = ?").run(bad);
run = await round(db, "on");
equal(calls, ["check P-1", "check GOOD_S", "check GOOD_M", "create P-1", "create GOOD_S", "create GOOD_M", "check WORDS_S", "check WORDS_S", "create WORDS_S"], "checked again, then created, the parent first");
equal([run.created, db.raw.prepare("SELECT COUNT(*) AS n FROM amazon_writes WHERE kind = 'new_page' AND status = 'accepted'").get().n], [3, 3]);
equal(sentBodies.WORDS_S.color[0].value, "Grigio", "created in Amazon's words too");
// what the shop does not hold, the supplier's list may: the country, and the composition when our text gives none
db = await setup([{key: "FACT", vendor: "Refrigiwear", sizes: ["S"]}]);
answers = {};
await round(db, "plan");
equal(states(), {FACT_S: "missing_fact origin_unknown"});
db.raw.exec("INSERT INTO product_facts (sku, origin, composition, source, at) VALUES ('FACT_S', 'MM', '65% cotone, 35% poliestere', 'listino', 0); DELETE FROM amazon_pages");
await round(db, "plan");
equal([states(), sentBodies.FACT_S.country_of_origin[0].value, sentBodies.FACT_S.fabric_type[0].value], [{FACT_S: "valid"}, "MM", "65% Cotone, 35% Poliestere"]);
// the first picture must show the whole item on white: where the shop begins with a detail, the right one goes first
equal([m.mainFirst(["https://c/a.jpg?v=1", "https://c/b.jpg?v=2", "https://c/d.jpg"], "b.jpg"), m.mainFirst(["https://c/a.jpg", "https://c/xb.jpg"], "b.jpg"), m.mainFirst(["https://c/a.jpg"], null)], [["https://c/b.jpg?v=2", "https://c/a.jpg?v=1", "https://c/d.jpg"], ["https://c/a.jpg", "https://c/xb.jpg"], ["https://c/a.jpg"]]);
equal([m.mainFirst(["https://c/a.gif?v=1", "https://c/b.png?v=2", "https://c/d.GIF"], null), m.mainFirst(["https://c/a.gif?v=1"], null), m.mainFirst(["https://c/a.gif", "https://c/b.png", "https://c/d.png"], "d.png")], [["https://c/b.png?v=2"], ["https://c/a.gif?v=1"], ["https://c/d.png", "https://c/b.png"]], "a moving picture is not taken by Amazon");
db = await setup([{key: "DETAIL", sizes: ["S"]}]);
db.raw.exec("UPDATE products SET node = json_set(node, '$.media', json('{\"nodes\":[{\"image\":{\"url\":\"https://cdn/close.jpg?v=1\"}},{\"image\":{\"url\":\"https://cdn/whole.jpg?v=1\"}}]}')); INSERT INTO product_pictures (product_id, main, at) VALUES ('gid://shopify/Product/1', 'whole.jpg', 0)");
await round(db, "plan");
equal([sentBodies.DETAIL_S.main_product_image_locator[0].media_location, sentBodies.DETAIL_S.other_product_image_locator_1[0].media_location], ["https://cdn/whole.jpg?v=1", "https://cdn/close.jpg?v=1"]);
// and what only the picture or the maker's site shows: the colour, the measures
db = await setup([{key: "BAG", title: "Borsone Paradise", type: "Borsoni e Valigie", sizes: ["Unica"]}]);
await round(db, "plan");
equal(states(), {BAG_Unica: "missing_fact colour_unknown"});
db.raw.exec("INSERT INTO product_facts (sku, colour, measures, source, at) VALUES ('BAG_Unica', 'Beige', '50 x 30 x 25', 'foto', 0); DELETE FROM amazon_pages");
await round(db, "plan");
const cm = value => ({value, unit: "centimeters"});
equal([states(), sentBodies.BAG_Unica.color[0].value, sentBodies.BAG_Unica.item_length_width_height[0], sentBodies.BAG_Unica.compartment[0].description[0].value, sentBodies.BAG_Unica.item_depth_width_height], [{BAG_Unica: "valid"}, "Beige", {length: cm(50), width: cm(25), height: cm(30), marketplace_id: "APJ6JRA9NG5V4"}, "Scomparto principale", undefined], "a duffel is measured its own way");
// a brand Amazon does not open: nothing is created, and it is not asked again for two weeks
db = await setup([{key: "CLOSED"}]);
answers = {CLOSED: {code: "5461", message: "x"}};
run = await round(db, "on");
equal([run.brand_closed, run.created, calls.filter(c => /create/.test(c))], [2, 0, []]);
equal((await round(db, "on")).waiting, 0);
// two refusals for the brand are enough: the third product is not asked, unless Amazon knows it from another country
db = await setup([{key: "CLOSED", sizes: ["S"]}, {key: "CLOSED2", sizes: ["S"]}]);
answers = {CLOSED: {code: "5461", message: "x"}, CLOSED2: {code: "5461", message: "x"}, CLOSED4: {code: "5461", message: "x"}};
await round(db, "plan");
for (const [i, key, asin] of [[3, "CLOSED3", null], [4, "CLOSED4", "B0KNOWN001"]]) {
  await db.prepare("INSERT INTO products (id, shop_updated_at, fetched_at, node) SELECT ?1, '', 0, node FROM products LIMIT 1").bind(`p${i}`).run();
  await db.prepare("INSERT INTO variants (id, product_id, title, sku, barcode, price, compare_at, qty, product_updated_at, position, changed_at) VALUES (?1, ?2, 'S', ?3, '8057338516699', '100', '100', 1, '', 0, 0)").bind(`v${i}`, `p${i}`, `${key}_S`).run();
  await db.prepare("INSERT INTO amazon_listings (market, sku, status, want_qty, want_price, vendor, problem, seen_at) VALUES ('IT', ?1, NULL, 1, 50, 'MC2 Saint Barth', 'missing', 0)").bind(`${key}_S`).run();
  await db.prepare("INSERT INTO amazon_new_offers (market, sku, asin, state, reason, checked_at) VALUES ('IT', ?1, ?2, 'no_page', NULL, 0)").bind(`${key}_S`, asin).run();
}
run = await round(db, "plan");
equal([calls, db.raw.prepare("SELECT state, detail FROM amazon_pages WHERE sku = 'CLOSED3_S'").all().map(x => ({...x}))], [["check CLOSED4_S"], [{state: "brand_closed", detail: "like_the_others"}]]);
// a few at a time, in order, spaced out
const seen = [];
await m.fewAtATime([1, 2, 3, 4, 5, 6], 2, async n => { seen.push(n); return n < 4; });
check(seen.length <= 5 && seen.slice(0, 4).join() === "1,2,3,4", "stops handing out work");
let clock = 0; const turn = m.turnstile(250, () => clock, async ms => { clock += ms; });
await turn(); await turn(); await turn();
equal(clock, 500);
// a new size joins the family on sale and numbers itself the same way; on our own pages it is the family that is put right
for (const [vendor, size] of [["MC2 Saint Barth", "numeric_40"], ["Devid Label", "numeric_42"]]) {
  db = await setup([{key: "FAM", vendor, title: "Culebra Sabbia", type: "Bermuda", sizes: ["50", "46"], market: "ES"}]);
  db.raw.prepare("UPDATE amazon_listings SET status = 'Active', problem = NULL, asin = 'B0SIBLING1' WHERE sku = 'FAM_50'").run();
  db.raw.prepare("DELETE FROM amazon_new_offers WHERE sku = 'FAM_50'").run();
  answers = {};
  run = await round(db, "plan");
  equal([calls, run.valid, sentBodies.FAM_46.child_parent_sku_relationship[0].parent_sku, sentBodies.FAM_46.bottoms_size[0].size], [["read FAM_50", "read B0SIBLING1", "check FAM_46"], 1, "FAMILY", size]);
}

// ---- the pages of our own brand, put right in each country --------------------------------------------------------------
const article = (title, type, sku, size, text = "100% cotone", gender = "Uomo") => (market, over = {}) => m.buildPage(p(title, type, text, {vendor: "Devid Label", gender, ...over}), [v(size, {barcode: null, sku})], m.brandOf("Devid Label"), market).items[0].attributes;
const word = (a, key) => a[key][0].value ?? a[key][0].size;
const chino = article("Stanford - Pantalone Chino - Classic", "Pantaloni", "DL_CHINO_IMP_ESS1030-COL108_48", "48");
equal(["IT", "DE", "FR", "ES"].map(k => [word(chino(k), "item_name"), word(chino(k), "bottoms_size"), chino(k).color[0].standardized_values[0]]), [
  ["Devid Label Pantaloni Chino Uomo Stanford Classic, Cammello, 48", "numeric_48", "Beige"], ["Devid Label Chinohose Herren Stanford Classic, Camel, IT 48", "numeric_48", "Beige"],
  ["Devid Label Pantalon chino Homme Stanford Classic, Camel, IT 48", "numeric_42", "Beige"], ["Devid Label Pantalón chino Hombre Stanford Classic, Camel, IT 48", "numeric_42", "Beige"]], "a man's 48 is 48 in Germany and 42 in France and Spain");
equal(word(m.buildPage(p("Stanford - Pantalone Chino - Classic", "Pantaloni", "", {vendor: "Devid Label", gender: "Uomo"}), [v("48", {barcode: null, sku: "DL_X_NERO_48"})], m.brandOf("Devid Label"), "DE", {sizeShift: -6}).items[0].attributes, "bottoms_size"), "numeric_48", "never the women's number Amazon had made of it");
equal([["DL_DL006_22815_OTTANIO_SCURO_M", "turquoise"], ["DL_CHINO ESS1030 CDZ_46", "blue"], ["DL_COURMAYER_19304-NEWTABACCO_48", "brown"], ["DL_DL011_22817_GRIGIO_BLU_S", "blue"], ["DL_MIRTOS_14004-GRIGIOSC_48", "grey"], ["DL_SIVIGLIA VI SCURO_M", "green"], ["DL_ALICANTE VIOLA SCURO_M", "purple"], ["DL_CARPENTER_ESS1081_CARTA_DA_ZUCCHERO_48", "blue"], ["DL_COURMAYEUR_VEL_TESTA_DI_MORO_48", "brown"], ["DL_COVENT NERO_M", undefined], ["DL_ALASSIO MT25110 BLUNAVY_L", "blue"]]
  .filter(([sku, colour]) => m.shadeOf(sku)?.colour !== colour), [], "the colour our SKU says, as the photographs show it");
equal([article("Bergen - Maglia Girocollo - Misto Lana e Cashmere", "Maglieria", "DL_ML913_DENIM_M", "M")("DE"), article("Stockholm - Maglia Girocollo Tubolare - 100% Lana Merinos", "Maglieria", "DL_ML921_PIOMBO_M", "M")("FR"), article("Bristol - Camicia a Quadri - Button Down", "Camicie e bluse", "DL_DL-327_NERO_M", "M")("ES"), article("Mosca - T-shirt Scollo V - Taglio Vivo", "T-shirt e polo", "DL_MOSCA CIPRIA_M", "M")("DE"), article("Lipari - Maglia Girocollo - Lino e Viscosa", "T-shirt e polo", "DL_L002_BLU_M", "M")("DE")].map(a => word(a, "item_name")),
  ["Devid Label Rundhalspullover Herren Bergen, Jeansblau, M", "Devid Label Pull col rond Homme Stockholm, Anthracite, M", "Devid Label Camisa de cuadros Hombre Bristol Button Down, Negro, M", "Devid Label T-Shirt mit V-Ausschnitt Herren Mosca, Altrosa, M", "Devid Label T-Shirt Herren Lipari, Blau, M"], "names without the leftovers of a composition, or of a text in Italian");
equal(word(article("Como - Sneaker in Nappa e Camoscio - Premium", "Sneakers", "DL_DLS RIPOR LILLA_37 EU", "37 EU", "Pelle", "Donna")("DE", {colour: "Bianco"}), "color"), "Weiß", "on our sneakers the SKU names the heel tab");
const velvet = article("Courmayeur – Pantalone Cargo in Velluto", "Pantaloni", "DL_COURMAYEUR_VEL_BLU_48", "48", "Consiglio taglia: il Courmayeur in velluto veste circa una taglia in più rispetto al Courmayeur Strong. 97% cotone 3% elastan")("FR");
check(velvet.bullet_point.some(b => /taille italienne 48.*française 42.*une taille au-dessus/.test(b.value)) && velvet.product_description[0].value.includes("une taille au-dessus"), "what our text says about the fit");

const ownShop = async () => {
  const db = memoryD1(); await m.ensureEngineSchema(db);
  for (const [i, [vendor, title, type, skus]] of [["Devid Label", "Stanford - Pantalone Chino - Classic", "Pantaloni", ["DL_CH-COL108_46", "DL_CH-COL108_48"]], ["Devid Label", "Llorente - Giacca in Jersey - Soft", "Giacche e cappotti", ["DL_LLORENTE CORDA_M"]], ["K-Way", "Jacko", "Giacche e cappotti", ["DL_NOT_OURS_M"]]].entries()) {
    const id = `gid://shopify/Product/${i + 1}`;
    await db.prepare("INSERT INTO products (id, shop_updated_at, fetched_at, node) VALUES (?1, '', 0, ?2)").bind(id, JSON.stringify({title, vendor, productType: type, descriptionHtml: "<p>97% cotone, 3% elastan</p>", psc1: {value: "Uomo"}})).run();
    for (const [n, sku] of skus.entries()) await db.prepare("INSERT INTO variants (id, product_id, title, sku, barcode, price, compare_at, qty, product_updated_at, position, changed_at) VALUES (?1, ?2, ?3, ?4, NULL, '100', '100', 1, '', ?5, 0)").bind(`gid://shopify/ProductVariant/${i}${n}`, id, sku.split("_").pop(), sku, n).run();
  }
  await db.prepare("INSERT INTO amazon_page_check (asin, sku, market, kind, verdict, checked_at) VALUES ('B0BLAZER01', 'DL_LLORENTE CORDA_M', 'IT', 'BLAZER', 'ok', 0), ('B0CHINO001', 'DL_CH-COL108_48', 'IT', 'PANTS', 'ok', 0)").run();
  return db;
};
db = await ownShop();
const ALL = ["DL_CH-COL108_46", "DL_CH-COL108_48", "DL_LLORENTE CORDA_M", "DL_NOT_OURS_M"], sentOwn = [], waits = [];
let busyOnce = true;
const amazon = async (input, init) => {
  const url = new URL(String(input)), sku = decodeURIComponent(url.pathname.split("/").pop()), check = url.searchParams.get("mode") === "VALIDATION_PREVIEW", body = JSON.parse(init.body);
  equal([init.method, init.redirect, url.searchParams.get("marketplaceIds"), body.patches.every(x => x.op === "replace")], ["PATCH", "manual", "A1PA6795UKMFR9", true]);
  if (busyOnce) { busyOnce = false; return Response.json({}, {status: 429}); }
  sentOwn.push([check ? "check" : "write", sku, body]);
  if (sku.endsWith("_46")) return Response.json({status: "INVALID", issues: [{code: "90220", severity: "ERROR", message: "x", attributeNames: ["closure"]}]});
  return Response.json({status: check ? "VALID" : "ACCEPTED", submissionId: "s1", issues: []});
};
const deps = {token: async () => "t", seller: "A1SELLERFIXTURE", fetchImpl: amazon, now: () => 5, sleep: async ms => { waits.push(ms); }};
let done = await m.writeOwnPages(db, {market: "DE", skus: ALL, live: false}, deps);
equal([done.sum, sentOwn.map(x => x.slice(0, 2)), waits.slice(0, 2)], [{skipped: 1, invalid: 1, valid: 2}, [["check", "DL_CH-COL108_46"], ["check", "DL_CH-COL108_48"], ["check", "DL_LLORENTE CORDA_M"]], [260, 1500]], "a check writes nothing");
equal(Object.fromEntries(done.res.filter(r => r.st === "skipped").map(r => [r.sku, r.detail])), {"DL_NOT_OURS_M": "not_ours_or_sold_out"}, "only our brand");
await db.prepare("UPDATE amazon_page_check SET kind = 'NECKTIE' WHERE asin = 'B0BLAZER01'").run();
sentOwn.length = 0;
done = await m.writeOwnPages(db, {market: "DE", skus: ALL, live: true}, deps);
equal([done.sum, sentOwn.map(x => x.slice(0, 2))], [{skipped: 2, invalid: 1, accepted: 1}, [["check", "DL_CH-COL108_46"], ["check", "DL_CH-COL108_48"], ["write", "DL_CH-COL108_48"]]], "what Amazon finds wrong is not written");
equal(done.res.find(r => r.sku === "DL_LLORENTE CORDA_M").detail, "page_is_NECKTIE", "only pages of the kind we would write");
await db.prepare("UPDATE amazon_page_check SET kind = 'BLAZER' WHERE asin = 'B0BLAZER01'").run();
equal(db.raw.prepare("SELECT at, market, sku, kind, to_qty, to_price, status, submission_id FROM amazon_writes").all().map(x => ({...x})), [{at: 5, market: "DE", sku: "DL_CH-COL108_48", kind: "own_page", to_qty: null, to_price: null, status: "accepted", submission_id: "s1"}]);
const paths = sentOwn.at(-1)[2].patches.map(x => x.path.split("/").pop());
equal([...paths].sort(), ["age_range_description", "bottoms_size", "color", "department", "item_name", "target_gender"], "the name, the colour and the size, with whom the size is for: nothing else");
equal((await m.ownPageWords(db, "DE", ["DL_LLORENTE CORDA_M"])).items.map(i => i.productType), ["BLAZER"], "a jersey jacket may stand on the blazers' shelf");
await db.prepare("INSERT INTO products (id, shop_updated_at, fetched_at, node) VALUES ('gid://shopify/Product/9', '', 0, ?1), ('gid://shopify/Product/10', '', 0, ?2)").bind(
  JSON.stringify({title: "Borsa Vivian", vendor: "Devid Label", productType: "Borse", descriptionHtml: "<p>In pelle. Dimensioni: 30 x 20 x 10 cm</p>", psc1: {value: "Donna"}}),
  JSON.stringify({title: "Como - Sneaker in Nappa", vendor: "Devid Label", productType: "Sneakers", descriptionHtml: "<p>Pelle</p>", psc1: {value: "Donna"}})).run();
await db.prepare("INSERT INTO variants (id, product_id, title, sku, barcode, price, compare_at, qty, product_updated_at, position, changed_at) VALUES ('v9', 'gid://shopify/Product/9', 'Taglia Unica', 'DL_VIVIAN NERO', NULL, '100', '100', 1, '', 0, 0), ('v10', 'gid://shopify/Product/10', '38 EU', 'DL_COMO NERO_38 EU', NULL, '100', '100', 1, '', 0, 0)").run();
const fields = async sku => (await m.ownPageWords(db, "DE", [sku])).items.map(i => Object.keys(i.attributes).sort().join(" "));
equal([await fields("DL_VIVIAN NERO"), await fields("DL_COMO NERO_38 EU")], [["color item_name"], ["age_range_description color department footwear_size item_name target_gender"]], "a bag has no size to send; a shoe's goes with whom it is for");
const ask = (body, headers = {Authorization: "Bearer k"}, method = "POST") => m.handleAmazonOwnPagesRequest(new Request("https://x.test/internal/amazon/own-pages", {method, headers, ...(method === "POST" ? {body: JSON.stringify(body)} : {})}), {DAILY_PULSE_ACCESS_TOKEN: "k", AMAZON_SP_API_SELLER_ID: "A1SELLERFIXTURE", MARE_MARKETPLACE_DB: db});
equal(await Promise.all([ask({}, {}), ask({}, {Authorization: "Bearer k"}, "GET"), ask({marketplace: "UK", skus: ["DL_A"], mode: "PREVIEW"}), ask({marketplace: "DE", skus: ["KWAY_A"], mode: "PREVIEW"}), ask({marketplace: "DE", skus: Array.from({length: 11}, (_, i) => `DL_${i}`), mode: "PREVIEW"}), ask({marketplace: "DE", skus: ["DL_A"], mode: "LIVE"}), ask({marketplace: "DE", skus: ["DL_A"]})].map(async r => (await r).status)), [401, 405, 400, 400, 400, 400, 400], "only with the key, for our own articles, ten at a time, and writing has to be confirmed");

// ---- after the creation: what became of each page, and how many more may go out ---------------------------------------------
const IT = "APJ6JRA9NG5V4", MIN = 60_000, HOUR = 60 * MIN, answer = (asin, status, issues = []) => ({summaries: [{marketplaceId: IT, asin, status}], issues});
const blocked = (code, message = "x") => [{code, severity: "ERROR", message, enforcements: {actions: [{action: "LISTING_SUPPRESSED"}]}}];
equal([[200, answer("B0A", ["BUYABLE"], blocked("1")), 11 * MIN], [200, answer("B0A", ["BUYABLE"], blocked("18644")), HOUR], [200, answer("B0A", [], blocked("8560")), 11 * MIN], [200, answer("B0A", [], blocked("8560")), HOUR], [200, answer("B0A", [], blocked("100632")), HOUR], [200, answer(undefined, []), HOUR], [200, answer(undefined, []), 7 * HOUR], [200, answer("B0A", ["DISCOVERABLE"]), HOUR], [200, answer("B0A", ["DISCOVERABLE"]), 7 * HOUR], [404, {}, HOUR], [404, {}, 7 * HOUR], [500, {}, HOUR]]
  .map(([s, b, age]) => { const w = m.whatBecame(s, b, IT, age); return w && `${w.state}${w.detail ? ` ${w.detail}` : ""}`; }),
  ["live", "problem 18644 | x", "waiting 8560 | x", "problem 8560 | x", "repair 100632 | x", "waiting in_work", "problem no_page", "waiting page_made", "live not_on_sale_now", "waiting not_found", "problem not_found", null]);
db = await setup(Array.from({length: 9}, (_, i) => ({key: `W${i}`, sizes: ["S", "M"]})));
answers = {};
let clockNow = NOW, live = () => answer("B0NEW00001", ["BUYABLE"]), looked = [];
const later = (mode = "on") => { calls = []; return m.createNewPages(db, {MARKETPLACE_AMAZON_PAGES: mode, AMAZON_SP_API_SELLER_ID: "A1SELLERFIXTURE"}, {query, token: async () => "t", fetchImpl, now: () => clockNow, sleep: async () => {}, deadline: clockNow + 300_000, workers: 1}); };
const follow = () => { looked = []; return m.followOpened(db, {AMAZON_SP_API_SELLER_ID: "A1SELLERFIXTURE"}, {token: async () => "t", now: () => clockNow, sleep: async () => {}, deadline: clockNow + 300_000, workers: 1,
  fetchImpl: async (url, init) => { equal([init.method ?? "GET", new URL(url).searchParams.get("includedData")], ["GET", "summaries,issues"], "only reads"); looked.push(decodeURIComponent(new URL(url).pathname.split("/").pop())); return Response.json(live(looked.at(-1))); }}); };
run = await later("plan");
equal([run.valid, run.created], [18, 0]);
run = await later();
equal([run.created, run.waiting], [10, 9], "ten to begin with");
run = await later();
equal([run.created, run.waiting, calls], [0, 0, []], "no more until Amazon has put them on sale, and it is not asked for nothing");
let after = await follow();
equal([after.followed, after.read, looked], [10, 0, []], "too early to look");
clockNow += 11 * MIN;
after = await follow();
equal([after.read, after.live, after.waiting, after.held], [10, 10, 0, false]);
run = await later();
equal([run.created, (await later()).created], [8, 0], "then three for each one on sale");
clockNow += 5 * MIN;
equal([(await follow()).read, (await m.roomFor(db, "new_page", clockNow)).room, (await m.roomFor(db, "new_offer", clockNow)).room], [0, 32, 10]);
// a page that never goes on sale is a problem; too many of them stop the creation, and a person hears of it
live = sku => (/^W[5-8]/.test(sku) ? answer("B0NEW00001", [], blocked("8560", "Dettagli incompleti")) : answer("B0NEW00001", ["BUYABLE"]));
clockNow += HOUR;
after = await follow();
equal([after.read, after.live, after.problems, after.held, (await m.roomFor(db, "new_page", clockNow)).room], [8, 10, 8, true, 0]);
equal(db.raw.prepare("SELECT severity, title FROM alerts WHERE kind = 'amazon_new_stuck' AND resolved_at IS NULL").all().map(x => ({...x})), [{severity: "high", title: "Schede nuove Amazon ferme: 8 con problemi su 18"}]);
// an offer on a page that is not in this country: not a problem, the whole page is made here
db.raw.prepare("INSERT INTO amazon_writes (at, market, sku, kind, status) VALUES (?1, 'IT', 'LONELY', 'new_offer', 'accepted')").run(clockNow - 2 * HOUR);
db.raw.prepare("INSERT INTO amazon_new_offers (market, sku, asin, state, reason, checked_at) VALUES ('IT', 'LONELY', 'B0LONELY01', 'sent', NULL, 0)").run();
live = sku => (sku === "LONELY" ? answer(undefined, [], blocked("13013", "not in the catalog")) : answer("B0NEW00001", ["BUYABLE"]));
await follow();
equal([{...db.raw.prepare("SELECT state, asin, reason FROM amazon_new_offers WHERE sku = 'LONELY'").get()}, db.raw.prepare("SELECT state FROM amazon_opened WHERE sku = 'LONELY'").get().state, (await m.roomFor(db, "new_offer", clockNow)).problems], [{state: "no_page", asin: "B0LONELY01", reason: "not_in_this_country"}, "repair", 0]);
db.raw.exec("DELETE FROM amazon_opened WHERE sku = 'LONELY'; DELETE FROM amazon_writes WHERE sku = 'LONELY'");
live = () => answer("B0NEW00001", ["BUYABLE"]);
clockNow += 4 * HOUR;
after = await follow();
equal([after.read, after.live, after.problems, after.held, db.raw.prepare("SELECT COUNT(*) AS n FROM alerts WHERE kind = 'amazon_new_stuck' AND resolved_at IS NULL").get().n], [8, 18, 0, false, 0], "looked at again, and the alarm closes");
console.log(`marketplace amazon pages: ${checks} checks passed`);
