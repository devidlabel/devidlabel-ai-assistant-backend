import assert from "node:assert/strict";
import {build} from "esbuild";
import {memoryD1} from "./lib/d1-memory.mjs";

// Only the missing attribute, only once, never on an offer Amazon removed for its trademark. Synthetic data, no network.
const built = await build({stdin: {contents: "export * from './src/marketplace-amazon-repair.ts'; export * from './src/marketplace-amazon-brands.ts'; export * from './src/marketplace-amazon-words.ts'; export * from './src/marketplace-amazon-contacts.ts'; export * from './src/marketplace-amazon-shown.ts'; export {ensureEngineSchema} from './src/marketplace-engine-store.ts';", resolveDir: process.cwd(), loader: "ts"},
  bundle: true, format: "esm", platform: "neutral", write: false, logLevel: "silent"});
const m = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));
let checks = 0;
const equal = (a, b, message) => {assert.deepEqual(a, b, message); checks++;};
const check = (v, message) => {assert(v, message); checks++;};
equal(["off", "yes", "", "plan", "on"].map(v => m.repairMode({MARKETPLACE_AMAZON_REPAIR: v})), ["off", "off", "off", "plan", "on"]);
equal(m.repairMode({MARKETPLACE_AMAZON_REPAIR: "on", MARKETPLACE_KILL_SWITCH: "true"}), "plan", "the kill switch stops it");

// ---- contacts: never ours for a brand that is not ours --------------------------------------------------------------
for (const vendor of ["MC2 Saint Barth", "Refrigiwear", "Marcelo Burlon - County Of Milan", "Replay", "Superga", "K-Way"]) check(!/devidlabel|hotmail/.test(JSON.stringify(m.brandOf(vendor))), vendor);
equal([m.brandOf(" devid label ").name, m.brandOf("Nobody"), m.brandOf(null)], ["Devid Label", null, null]);
equal([m.brandOf("Goorin Bros.").maker, m.brandOf("Goorin Bros.").person], ["support@goorin.com", "customerservice@313distribution.com"], "who imports is not who makes");

const paths = r => r.patches.map(p => p.path.split("/").pop());
const good = {gpsr_manufacturer_reference: [{gpsr_manufacturer_email_address: "info@refrigiwear.com"}], dsa_responsible_party_address: [{value: "info@refrigiwear.com"}], gpsr_safety_attestation: [{value: true}]};
let r = m.repairPatches("DE", "Refrigiwear", "100632", false, {}, null);
equal([r.fixes, paths(r)], [["gpsr"], ["gpsr_manufacturer_reference", "dsa_responsible_party_address", "gpsr_safety_attestation"]]);
equal(r.patches[0].value, [{gpsr_manufacturer_email_address: "info@refrigiwear.com", marketplace_id: "A1PA6795UKMFR9"}]);
r = m.repairPatches("DE", "Refrigiwear", "100632", false, good, null);
equal([r.fixes, paths(r), r.waiting], [["gpsr_again"], ["gpsr_manufacturer_reference", "dsa_responsible_party_address", "gpsr_safety_attestation"], []], "right already: said once more, for Amazon to look again");
equal(m.repairPatches("DE", "Refrigiwear", "100632,18304", false, good, null), {fixes: [], patches: [], waiting: ["gpsr_already_sent"]}, "not while the brand itself is closed to us");
equal(m.repairPatches("DE", "Unknown brand", "100632", false, {}, null).waiting, ["no_contact"]);
equal(paths(m.repairPatches("ES", "4B12", "100632", false, {...good, gpsr_manufacturer_reference: [{gpsr_manufacturer_email_address: "devidlabel@hotmail.it"}]}, null)).slice(0, 2), ["gpsr_manufacturer_reference", "dsa_responsible_party_address"], "a contact of ours left on another brand is replaced");
equal(paths(m.repairPatches("DE", "K-Way", "8115", false, {}, null)), ["condition_type"]);
r = m.repairPatches("DE", "Distretto 12", "90220", true, {}, {title: "Cappotto Alba Blu", descriptionHtml: "", colour: null});
equal(r.patches[0].value, [{value: "Blau", standardized_values: ["Blau"], language_tag: "de_DE", marketplace_id: "A1PA6795UKMFR9"}], "the colour, in the language of the country");
equal(m.repairPatches("DE", "Distretto 12", "90220", true, {color: [{value: "Blau"}]}, null).patches, [], "a colour that is there stays");
r = m.repairPatches("FR", "Distretto 12", "90248", false, {bottoms_size: [{size_system: "as4", size_class: "numeric", size: "numeric_46", body_type: "regular", height_type: "regular"}]}, null);
equal(r.patches[0].value, [{size_system: "as4", size_class: "numeric", size: "numeric_46", marketplace_id: "A13V1IB3VIYZZH"}]);

// ---- the round -----------------------------------------------------------------------------------------------------
const NOW = Date.parse("2026-12-23T19:00:00Z");
const setup = async rows => {
  const db = memoryD1();
  await m.ensureEngineSchema(db);
  for (const x of rows) {
    await db.prepare("INSERT INTO amazon_listings (market, sku, status, qty, want_qty, want_price, vendor, problem, seen_at) VALUES (?1, ?2, 'Inactive', 1, ?3, 100, ?4, 'not_active', ?5)").bind(x.market ?? "DE", x.sku, x.want ?? 1, x.vendor ?? "Refrigiwear", NOW).run();
    await db.prepare("INSERT INTO amazon_diagnosis (market, sku, read_at, statuses, codes, actions, issues) VALUES (?1, ?2, ?3, '', ?4, '', ?5)").bind(x.market ?? "DE", x.sku, NOW - 1000, x.codes ?? "100632", x.issues ?? "[]").run();
  }
  return db;
};
let attributes, previewCodes, sent, clash = {}, asked = [], written = {};
const fetchImpl = async (input, init = {}) => {
  const url = new URL(String(input)), sku = decodeURIComponent(url.pathname.split("/").pop());
  equal([url.origin, init.redirect], ["https://sellingpartnerapi-eu.amazon.com", "manual"]);
  if (init.method === "GET") return attributes[sku] === "gone" ? Response.json({}, {status: 404}) : Response.json({summaries: [{marketplaceId: url.searchParams.get("marketplaceIds"), productType: "COAT"}], attributes: attributes[sku] ?? {}, issues: clash[sku]?.(attributes[sku]) ?? []});
  const body = JSON.parse(init.body);
  if (clash[sku]) {
    const after = {...attributes[sku], ...Object.fromEntries(body.patches.map(p => [p.path.split("/").pop(), p.value]))};
    check(body.patches.every(p => !/purchasable_offer|fulfillment_availability|list_price/.test(p.path)), "never price or quantity");
    if (url.searchParams.get("mode") === "VALIDATION_PREVIEW") { asked.push(sku); return Response.json({status: "INVALID", issues: [{code: "100632", severity: "ERROR"}, ...clash[sku](after)]}); }
    sent.push(sku); written[sku] = body.patches;
    return Response.json({status: "ACCEPTED", submissionId: "s"});
  }
  check(body.patches.every(p => p.op === "replace" && !/purchasable_offer|fulfillment_availability|item_name|list_price/.test(p.path)), "never price, quantity or texts");
  if (url.searchParams.get("mode") === "VALIDATION_PREVIEW") return Response.json({status: "INVALID", issues: (previewCodes[sku] ?? ["100632"]).map(code => ({code, severity: "ERROR"}))});
  sent.push(sku);
  return Response.json({status: "ACCEPTED", submissionId: "s"});
};
const round = (db, mode, over = {}) => { sent = []; return m.repairAmazonOffers(db, {MARKETPLACE_AMAZON_REPAIR: mode, AMAZON_SP_API_SELLER_ID: "A1SELLERFIXTURE"}, {token: async () => "t", fetchImpl, now: () => NOW, sleep: async () => {}, deadline: NOW + 60_000, ...over}); };
attributes = {DONE: good, GONE: "gone"}; previewCodes = {ODD: ["100632", "4000001"]};
const rows = [{sku: "NEW"}, {sku: "DONE"}, {sku: "GONE"}, {sku: "ODD"}, {sku: "TRADEMARK", codes: "100632,18516"}, {sku: "SOLD", want: 0}, {sku: "APPROVAL", codes: "18299"}];
let db = await setup(rows);
equal([(await round(db, "off")).waiting, sent], [0, []]);
let run = await round(db, "plan");
equal([run.waiting, run.would_fix, run.refused, run.nothing_to_send, run.sent, sent], [4, 2, 1, 0, 0, []], "plan only asks: a new problem in Amazon's check stops the correction, trademark complaints are never touched");
equal((await round(db, "plan")).waiting, 0, "each answer is kept: the next round goes on with the others");
run = await round(db, "on");
equal([run.waiting, run.sent, run.refused, [...sent].sort()], [2, 2, 0, ["DONE", "NEW"]], "what was found good is sent at once");
equal(db.raw.prepare("SELECT kind, status FROM amazon_writes ORDER BY kind").all().map(x => ({...x})), [{kind: "repair_gpsr", status: "accepted"}, {kind: "repair_gpsr_again", status: "accepted"}]);
equal(db.raw.prepare("SELECT sku, state, detail FROM amazon_repairs ORDER BY sku").all().map(x => ({...x})), [{sku: "DONE", state: "sent", detail: null}, {sku: "GONE", state: "gone", detail: null}, {sku: "NEW", state: "sent", detail: null}, {sku: "ODD", state: "refused", detail: "4000001"}]);
equal((await round(db, "on")).waiting, 0, "each offer once a week");
check(db.raw.prepare("SELECT read_at FROM amazon_diagnosis WHERE sku = 'NEW'").get().read_at < NOW - 2 * 86_400_000, "asked again soon");
const later = hours => ({now: () => NOW + hours * 3_600_000, deadline: NOW + (hours + 1) * 3_600_000});
equal([(await round(db, "on", later(25))).waiting, sent], [0, []], "Amazon looks at the contacts for days: not said again the next day");
run = await round(db, "on", later(97));
equal([run.waiting, [...sent].sort()], [2, ["DONE", "NEW"]], "the contacts again after four days, while the offer stands still");
// What was missing first hid the contacts: once Amazon says so they go at once. Contacts that are there already wait.
db = await setup([{sku: "COLOUR"}, {sku: "THERE"}, {sku: "NOT_READ_YET"}]);
for (const [sku, detail, at] of [["COLOUR", null, NOW - 5 * 3_600_000], ["THERE", "gpsr_already_sent", NOW - 5 * 3_600_000], ["NOT_READ_YET", null, NOW]]) await db.prepare("INSERT INTO amazon_repairs (market, sku, state, fixes, detail, at) VALUES ('DE', ?1, 'sent', 'condition,colour', ?2, ?3)").bind(sku, detail, at).run();
run = await round(db, "on");
equal([run.waiting, sent, db.raw.prepare("SELECT fixes FROM amazon_repairs WHERE sku = 'COLOUR'").get().fixes], [1, ["COLOUR"], "gpsr"], "contacts that turn out to be missing after another correction");
equal((await round(db, "on")).waiting, 0, "and only once");

// ---- our data contradict the page: its words are taken over, or everything we send is dropped, the contacts too -----------
const words = (key, ours, theirs) => ({code: "8541", severity: "ERROR", message: `The item_id provided matches ASIN B0FS1RKMY4: '${key}' (Merchant: [de_DE: "${ours}"] / Amazon: [it_IT: "${theirs}"])`});
const said = (a, key) => a?.[key]?.[0]?.value;
const mc2 = {gpsr_manufacturer_reference: [{gpsr_manufacturer_email_address: "info@mc2saintbarth.com"}], dsa_responsible_party_address: [{value: "http://www.mc2saintbarth.com"}], gpsr_safety_attestation: [{value: true}],
  color: [{value: "Bianco", language_tag: "de_DE", marketplace_id: "A1PA6795UKMFR9"}], item_name: [{value: "Pochette Aline", language_tag: "de_DE", marketplace_id: "A1PA6795UKMFR9"}], purchasable_offer: [{our_price: []}]};
attributes = {TWO: mc2, SOMEBODY: mc2, STUBBORN: mc2};
clash = {TWO: a => (said(a, "item_name") !== "Saint Barth Pochette" ? [words("item_name", said(a, "item_name"), "Saint Barth Pochette")] : said(a, "color") === "Bianco" ? [words("color", "Bianco", "Grigio")] : []),
  SOMEBODY: () => [{code: "8541", severity: "ERROR", message: "'brand' (Merchant: [de_DE: \"MC2 Saint Barth\"] / Amazon: [de_DE: \"Somebody Else\"])"}], STUBBORN: a => [words("item_name", said(a, "item_name"), `${said(a, "item_name")}x`)]};
db = await setup([{sku: "TWO", vendor: "MC2 Saint Barth", codes: "100632,8541"}, {sku: "SOMEBODY", vendor: "MC2 Saint Barth", codes: "100632,8541"}, {sku: "STUBBORN", vendor: "MC2 Saint Barth", codes: "100632,8541"}, {sku: "SHUT", vendor: "Polo Ralph Lauren", codes: "18304,8541"}]);
run = await round(db, "on");
equal([sent, asked.filter(s => s === "TWO").length, written.TWO.slice(3).map(p => [p.path, p.value[0].value])], [["TWO"], 3, [["/attributes/item_name", "Saint Barth Pochette"], ["/attributes/color", "Grau"]]], "what it names first, then what it names next; a colour in the words of the country");
equal(db.raw.prepare("SELECT sku, state, fixes, detail FROM amazon_repairs ORDER BY sku").all().map(x => ({...x})), [{sku: "SHUT", state: "nothing_to_send", fixes: "", detail: null}, {sku: "SOMEBODY", state: "refused", fixes: "gpsr_again", detail: "8541: other_brand"}, {sku: "STUBBORN", state: "refused", fixes: "gpsr_again,words", detail: "8541: item_name"}, {sku: "TWO", state: "sent", fixes: "gpsr_again,words", detail: null}], "another brand's page is left alone, and so is a brand closed to us");

// ---- what the messages say, as Amazon writes them -------------------------------------------------------------------------
const german = 'entspricht der ASIN B0HM771V7H (...): „{color.standardized_values,color.value}“ steht im Konflikt mit den Werten „{color.value,color.standardized_values}“ im Amazon-Katalog (Händler [it_IT: standardized_values "Multicolore", value "Multicolore"] / Amazon [it_IT: value "Marrone Tabacco", standardized_values "undefined", fr_BE: value "Marron tabac", standardized_values "Noir", en_GB: value "Tobacco Brown", standardized_values "Black" und 7 andere Variante(n) es_ES, en_IE]). Geh bitte wie folgt vor';
const italian = 'è in conflitto con “item_name” valori nel catalogo Amazon: “{item_name.alternate_representations,item_name.value}” è in conflitto con “item_name” valori nel catalogo Amazon (Venditore [it_IT: alternate_representations "{type:modular,value:"Sneaker Sanchia"}", value "Sneaker Sanchia | Taglia EU 38", it_IT: alternate_representations "undefined", value "Sneaker Sanchia"]/Amazon [it_IT: "Flower Mountain Sneakers Sanchia Donna, Verde fango, 37.5 EU"]). Per risolvere';
equal(m.clashesIn(german), {color: {ours: {it_IT: ["Multicolore"]}, theirs: {it_IT: {value: "Marrone Tabacco", standard: null}, fr_BE: {value: "Marron tabac", standard: "Noir"}, en_GB: {value: "Tobacco Brown", standard: "Black"}}}});
equal(m.clashesIn(italian), {item_name: {ours: {it_IT: ["Sneaker Sanchia | Taglia EU 38", "Sneaker Sanchia"]}, theirs: {it_IT: {value: "Flower Mountain Sneakers Sanchia Donna, Verde fango, 37.5 EU", standard: null}}}});
equal(Object.keys(m.clashesIn(`'item_name' (Merchant [it_IT: "A"]/Amazon [it_IT: "B"]), 'customer_id' (Merchant ["1"]/Amazon ["1"])`)), ["item_name", "customer_id"]);
const tobacco = m.clashesIn(german).color;
equal([m.wordFor("color", tobacco, "IT"), m.wordFor("color", tobacco, "DE")], [{value: "Marrone Tabacco", standardized_values: ["Marrone"]}, {value: "Braun", standardized_values: ["Braun"]}], "its own word where it gives one, the plain colour elsewhere");
equal([m.wordFor("manufacturer", {ours: {}, theirs: {it_IT: {value: "St. Barth S.R.L.", standard: null}}}, "DE"), m.wordFor("item_name", m.clashesIn(italian).item_name, "DE"), m.wordFor("item_name", m.clashesIn(italian).item_name, "DE", true)?.value.slice(0, 6)], [{value: "St. Barth S.R.L."}, null, "Flower"], "a name is the same everywhere, a text is not");
equal(["38 EU", "37.5 EU", "Replay Pantalon W000H.000.800G03 24", "Doudoune pour homme, bleu, L", "Taglia Unica", "Default Title", "2XL", "Trail Sbl Land Orange - 44 EU"].map(m.lastSize), ["38", "37.5", "24", "L", null, null, "XXL", "44"]);
const page = (color, title) => ({...(color ? {color: {ours: {}, theirs: {it_IT: {value: color, standard: null}}}} : {}), ...(title ? {item_name: {ours: {}, theirs: {it_IT: {value: title, standard: null}}}} : {})});
equal([m.otherItem(page("Nero"), "MC2 Saint Barth", {colours: ["white"], size: null}), m.otherItem(page("Beige"), "MC2 Saint Barth", {colours: ["white"], size: null}), m.otherItem(page("Marrone Tabacco"), "MC2 Saint Barth", {colours: ["multi"], size: null}), m.otherItem(page("Senape scuro"), "MC2 Saint Barth", {colours: [], size: null})], ["other_colour", null, null, null]);
equal([m.otherItem(page(null, "Sneakers Sanchia, 37.5 EU"), "Flower Mountain", {colours: [], size: "38"}), m.otherItem(page(null, "Pantalon homme, 42"), "Peuterey", {colours: [], size: "48"}), m.otherItem(page(null, "Doudoune, L"), "Peuterey", {colours: [], size: "XL"}), m.otherItem(page(null, "Jacken beige, 54"), "Peuterey", {colours: [], size: "S"})], ["other_size", null, "other_size", null], "a French 42 is an Italian 48; letters and numbers are not compared");

// ---- the words that clash are on our offer in another country ----------------------------------------------------------------
const LOC = {IT: "it_IT", DE: "de_DE", FR: "fr_FR", ES: "es_ES", GB: "en_GB"}, ID = {IT: "APJ6JRA9NG5V4", DE: "A1PA6795UKMFR9", FR: "A13V1IB3VIYZZH", ES: "A1RKKUPIHCS9HS"};
let time, offers, pages, live, remembers = [];
const text = (market, value) => [{value, language_tag: LOC[market], marketplace_id: ID[market]}];
/** One attribute at a time, with every offer of ours that says something else than the page: what Amazon does. */
const held = (sku, market, after) => {
  for (const [key, theirs] of Object.entries(pages[sku] ?? {})) {
    const ours = Object.entries({...offers[sku], [market]: after}).flatMap(([mk, a]) => { const v = a[key]?.[0]?.value; return v && v !== theirs[LOC[mk]] ? [`${LOC[mk]}: value "${v}"`] : []; });
    if (ours.length) return [{code: "8541", severity: "ERROR", message: `ASIN B0HM771V7H “${key}” (Venditore [${ours.join(", ")}]/Amazon [${Object.entries(theirs).map(([l, v]) => `${l}: value "${v}"`).join(", ")}]).`}];
  }
  return [];
};
const amazon = async (input, init = {}) => {
  const url = new URL(String(input)), sku = decodeURIComponent(url.pathname.split("/").pop()), market = Object.keys(ID).find(k => ID[k] === url.searchParams.get("marketplaceIds")), mine = offers[sku]?.[market];
  if (init.method === "GET") return mine ? Response.json({summaries: [{marketplaceId: ID[market], productType: "SWEATER"}], attributes: mine, issues: held(sku, market, mine)}) : Response.json({}, {status: 404});
  const body = JSON.parse(init.body), after = init.method === "PUT" ? body.attributes : {...mine, ...Object.fromEntries(body.patches.map(p => [p.path.split("/").pop(), p.value]))};
  const wrong = [...(after.brand?.[0].value.includes("Burlon") ? [{code: "5665", severity: "ERROR"}] : []), ...held(sku, market, after)];
  if (url.searchParams.get("mode")) return Response.json({status: "INVALID", issues: [...(market === "IT" ? [] : [{code: "100632", severity: "ERROR"}]), ...remembers.map(code => ({code, severity: "ERROR"})), ...wrong]});
  offers[sku][market] = after; live.push([init.method, market, sku, init.method === "PUT" ? body : Object.fromEntries(body.patches.map(p => [p.path.split("/").pop(), p.value[0].value ?? p.value[0].gpsr_manufacturer_email_address]))]);
  return Response.json({status: "ACCEPTED", submissionId: "s"});
};
const go = mode => { live = []; return m.repairAmazonOffers(db, {MARKETPLACE_AMAZON_REPAIR: mode, AMAZON_SP_API_SELLER_ID: "A1SELLERFIXTURE"}, {token: async () => "t", fetchImpl: amazon, now: () => time, sleep: async () => {}, deadline: time + 60_000, workers: 1}); };
const product = async (sku, vendor, title, colour, size) => { await db.prepare("INSERT INTO products (id, shop_updated_at, fetched_at, node) VALUES (?1, '', 0, ?2)").bind(sku, JSON.stringify({vendor, title, publishedAt: "2026-01-01", descriptionHtml: "", color: {reference: {field: {value: colour}}}, season: null})).run(); await db.prepare("INSERT INTO variants (id, product_id, title, sku, barcode, price, compare_at, qty, product_updated_at, position, changed_at) VALUES (?1, ?1, ?2, ?1, '8057338516699', '100', '100', 2, '', 0, 0)").bind(sku, size).run(); };
const state = sku => ({...db.raw.prepare("SELECT state, fixes, detail FROM amazon_repairs WHERE market = 'DE' AND sku = ?").get(sku)});
const contacts = {gpsr_manufacturer_reference: "info@mc2saintbarth.com", dsa_responsible_party_address: "http://www.mc2saintbarth.com", gpsr_safety_attestation: true};
time = NOW;
db = await setup([{sku: "CAR", vendor: "MC2 Saint Barth", codes: "100632,5995,8541"}, {sku: "HAT", vendor: "MC2 Saint Barth", codes: "100632,8541"}, {sku: "UK", vendor: "MC2 Saint Barth", codes: "100632,8541"}]);
await product("CAR", "MC2 Saint Barth", "Maglione Heron Car Landscape", "Vari", "M"); await product("HAT", "MC2 Saint Barth", "Cuffia Wengen Yuppies", "Bianco", "Taglia Unica"); await product("UK", "MC2 Saint Barth", "Cuffia Wengen", "Bianco", "Taglia Unica");
pages = {CAR: {color: {it_IT: "Marrone Tabacco", de_DE: "Tabakbraun"}, manufacturer: {it_IT: "St. Barth S.R.L.", de_DE: "St. Barth S.R.L."}}, HAT: {color: {it_IT: "Nero", de_DE: "Schwarz"}}, UK: {item_name: {en_GB: "White Beanie"}}};
offers = {CAR: {IT: {color: text("IT", "Multicolore"), manufacturer: text("IT", "MC2 Saint Barth")}, DE: {manufacturer: text("DE", "MC2 Saint Barth")}}, HAT: {IT: {color: text("IT", "Bianco")}, DE: {}}, UK: {GB: {item_name: text("GB", "Wengen Beanie")}, DE: {}}};
run = await go("plan");
equal([run.aligned, run.refused, live, state("CAR").state], [1, 2, [], "planned"], "plan: nothing is written, in no country");
run = await go("on");
equal([run.aligned, run.refused, live], [1, 0, [["PATCH", "IT", "CAR", {color: "Marrone Tabacco", manufacturer: "St. Barth S.R.L."}]]], "the Italian offer takes the page's words, those it names next too");
equal([state("CAR"), state("HAT").detail, state("UK").detail], [{state: "waiting", fixes: "words_there", detail: "words: color IT"}, "8541: other_colour", "8541: item_name en_GB"], "a black page for a white hat is for a person to look at; so is an offer in a country we do not write to");
equal(offers.CAR.IT.color, [{value: "Marrone Tabacco", standardized_values: ["Marrone"], language_tag: "it_IT", marketplace_id: ID.IT}]);
time += 10 * 60_000; equal((await go("on")).waiting, 0, "Amazon needs a while to take note");
time += 25 * 60_000; run = await go("on");
equal([run.sent, live, state("CAR").state], [1, [["PATCH", "DE", "CAR", {...contacts, manufacturer: "St. Barth S.R.L."}]], "sent"], "then the German one goes through, contacts and all");

// ---- an offer with its own idea of the page becomes a plain offer on the page that exists ---------------------------------------
time = NOW;
const wings = "Marcelo Burlon - County Of Milan", plain = "ES";
db = await setup([{sku: "WINGS", vendor: wings, codes: "100632,5665", market: plain}, {sku: "SHUT", vendor: wings, codes: "5665,18299", market: plain}, {sku: "WINGS", vendor: wings, codes: "100632,5665"}]);
await product("WINGS", wings, "Felpa Wings Nera", "Nero", "M"); db.raw.exec("UPDATE amazon_listings SET asin = 'B0HTZW6H1Y' WHERE sku = 'WINGS'"); db.raw.exec("UPDATE amazon_listings SET asin = 'B0HTZW6H1Z' WHERE sku = 'SHUT'");
const named = market => ({brand: text(market, wings), color: text(market, "Bianco")}), was = sku => ({...db.raw.prepare("SELECT state, fixes, detail FROM amazon_repairs WHERE market = 'ES' AND sku = ?").get(sku)});
pages = {}; offers = {WINGS: {ES: named("ES"), DE: named("DE")}, SHUT: {ES: named("ES")}};
run = await go("on");
equal([run.sent, run.nothing_to_send, live.map(x => x.slice(0, 3)), live[0][3].requirements, Object.keys(live[0][3].attributes).sort()], [1, 2, [["PUT", "ES", "WINGS"]], "LISTING_OFFER_ONLY", ["condition_type", "fulfillment_availability", "merchant_suggested_asin", "purchasable_offer"]], "no brand name, no barcode, nothing about the item; not where the brand is closed to us");
equal(state("WINGS").detail, "old_name_put_back", "nor in Germany and France, where the current writer puts the refused name back");
equal([live[0][3].attributes.merchant_suggested_asin[0].value, live[0][3].attributes.fulfillment_availability[0].quantity, was("WINGS"), db.raw.prepare("SELECT codes FROM amazon_diagnosis WHERE sku = 'WINGS' AND market = 'ES'").get().codes], ["B0HTZW6H1Y", 2, {state: "sent", fixes: "offer_only", detail: null}, "100632"]);
remembers = ["5665"]; time += 31 * 60_000; run = await go("on");
equal([run.sent, live, was("WINGS").fixes], [1, [["PATCH", "ES", "WINGS", {gpsr_manufacturer_reference: "https://www.marceloburlon.eu", dsa_responsible_party_address: "https://www.marceloburlon.eu", gpsr_safety_attestation: true}]], "gpsr"], "and half an hour later who makes it, even if Amazon still remembers the old brand name");
// ---- contacts on what is on sale: only read ------------------------------------------------------------------------------
{
  const contacts = (maker, person) => ({...(maker ? {gpsr_manufacturer_reference: [{gpsr_manufacturer_email_address: maker}]} : {}), ...(person ? {dsa_responsible_party_address: [{value: person}]} : {})});
  const state = (vendor, maker, person) => m.contactState(vendor, contacts(maker, person)).state;
  equal([state("MC2 Saint Barth", "info@mc2saintbarth.com", "http://www.mc2saintbarth.com"), state("MC2 Saint Barth", "devidlabel@hotmail.it", "http://www.mc2saintbarth.com"), state("MC2 Saint Barth", "info@mc2saintbarth.com", "https://www.devidlabel.com"),
    state("MC2 Saint Barth", "info@mc2saintbarth.com", null), state("MC2 Saint Barth"), state("Morado", "info@morado.it", "info@morado.it"), state("Morado", "devidlabel@hotmail.it"), state("Devid Label", "www.devidlabel.com", "devidlabel@hotmail.it")],
  ["right", "ours", "ours", "other", "none", "unknown", "ours", "right"]);
  const store = memoryD1();
  await m.ensureEngineSchema(store);
  for (const [sku, vendor, problem, want] of [["DEAR", "MC2 Saint Barth", null, 3], ["PRICE", "Replay", "price", 1], ["OURS", "Devid Label", null, 1], ["STOPPED", "Replay", "not_active", 1], ["ABSENT", "Replay", "missing", 1], ["SOLD", "Replay", null, 0]])
    await store.prepare("INSERT INTO amazon_listings (market, sku, status, qty, want_qty, want_price, vendor, problem, seen_at) VALUES ('IT', ?1, 'Active', 1, ?2, 100, ?3, ?4, ?5)").bind(sku, want, vendor, problem, NOW).run();
  const held = {DEAR: contacts("devidlabel@hotmail.it", "http://www.mc2saintbarth.com"), PRICE: contacts("replayjeans.com", "info@replay.it")}, seen = [];
  let at = NOW, answer = 200;
  const look = () => m.readContacts(store, {AMAZON_SP_API_SELLER_ID: "A1SELLERFIXTURE"}, {token: async () => "t", now: () => at, sleep: async () => {}, deadline: at + 60_000, workers: 1, fetchImpl: async (input, init = {}) => {
    const url = new URL(String(input)), sku = url.pathname.split("/").pop();
    equal([url.origin, init.method ?? "GET", url.searchParams.get("includedData")], ["https://sellingpartnerapi-eu.amazon.com", "GET", "attributes"], "it only reads");
    seen.push(sku);
    return Response.json({attributes: held[sku]}, {status: answer});
  }});
  equal([await look(), seen.splice(0)], [{read: 2, left: 0, stopped: null, so_far: {ours: 1, right: 1}}, ["DEAR", "PRICE"]], "on sale, of other brands, the most valuable first");
  equal([(await look()).left, seen.length], [0, 0]);
  at += 2 * 86_400_000; held.DEAR = contacts("info@mc2saintbarth.com", "http://www.mc2saintbarth.com");
  equal([(await look()).so_far, seen.splice(0)], [{right: 2}, ["DEAR"]], "what was wrong is read again after a day");
  at += 15 * 86_400_000; answer = 429;
  equal([(({read, left, stopped}) => ({read, left, stopped}))(await look()), seen.splice(0).length], [{read: 0, left: 2, stopped: "amazon_http_429"}, 1], "stops at once when Amazon is busy");
  await store.prepare("UPDATE amazon_listings SET problem = 'not_active' WHERE sku = 'DEAR'").run(); answer = 200;
  equal((await look()).so_far, {right: 1}, "off sale: forgotten");
}

// ---- contacts on what is on sale: put right before Amazon stops it, and only when nothing at all is wrong ----------------------
{
  equal([m.contactsMode({}), m.contactsMode({MARKETPLACE_AMAZON_CONTACTS: "plan"}), m.contactsMode({MARKETPLACE_AMAZON_CONTACTS: "on"}), m.contactsMode({MARKETPLACE_AMAZON_CONTACTS: "on", MARKETPLACE_KILL_SWITCH: "true"})], ["off", "plan", "on", "plan"]);
  const mc = "MC2 Saint Barth", county = "Marcelo Burlon - County Of Milan", store = memoryD1();
  await m.ensureEngineSchema(store);
  for (const [sku, vendor, state, market, problem, price] of [["PROOF", mc, "right", "IT", null, 10], ["EMPTY", mc, "none", "IT", null, 300], ["OURS", mc, "ours", "IT", "price", 20], ["DOUBT", mc, "none", "IT", null, 200], ["DONE", mc, "other", "IT", null, 100],
    ["NOPROOF", "Replay", "none", "IT", null, 900], ["STOPPED", mc, "none", "IT", "not_active", 900], ["WINGS_IT", county, "right", "IT", null, 10], ["WINGS_DE", county, "none", "DE", null, 50]]) {
    await store.prepare("INSERT INTO amazon_listings (market, sku, status, qty, want_qty, want_price, vendor, problem, seen_at) VALUES (?1, ?2, 'Active', 1, 1, ?3, ?4, ?5, 0)").bind(market, sku, price, vendor, problem).run();
    await store.prepare("INSERT INTO amazon_contacts (market, sku, vendor, state, read_at) VALUES (?1, ?2, ?3, ?4, 0)").bind(market, sku, vendor, state).run();
  }
  const right = {gpsr_manufacturer_reference: [{gpsr_manufacturer_email_address: "info@mc2saintbarth.com"}], dsa_responsible_party_address: [{value: "http://www.mc2saintbarth.com"}]};
  let log = [];
  const go = (over = {}) => { log = []; return m.repairAmazonOffers(store, {MARKETPLACE_AMAZON_REPAIR: "on", MARKETPLACE_AMAZON_CONTACTS: "plan", AMAZON_SP_API_SELLER_ID: "A1SELLERFIXTURE", ...over}, {token: async () => "t", now: () => NOW, sleep: async () => {}, deadline: NOW + 60_000, workers: 1, fetchImpl: async (input, init = {}) => {
    const url = new URL(String(input)), sku = decodeURIComponent(url.pathname.split("/").pop());
    if (init.method === "GET") return Response.json({summaries: [{marketplaceId: url.searchParams.get("marketplaceIds"), productType: "COAT"}], attributes: sku === "DONE" ? right : sku === "OURS" ? {...right, gpsr_manufacturer_reference: [{gpsr_manufacturer_email_address: "devidlabel@hotmail.it"}]} : {}});
    const body = JSON.parse(init.body), preview = url.searchParams.get("mode") === "VALIDATION_PREVIEW";
    check(body.patches.every(p => /gpsr_manufacturer_reference|dsa_responsible_party_address|gpsr_safety_attestation/.test(p.path)) && !/devidlabel/.test(init.body), "only the brand's contacts");
    log.push(`${preview ? "check" : "send"} ${sku} ${body.patches.length}`);
    return Response.json(preview && sku === "DOUBT" ? {status: "INVALID", issues: [{code: "100632", severity: "ERROR"}]} : {status: preview ? "VALID" : "ACCEPTED", submissionId: "s"});
  }}); };
  const tally = r => [r.contacts.mode, r.contacts.waiting, r.contacts.would_fix, r.contacts.sent, r.contacts.refused, r.contacts.nothing_to_send], states = () => Object.fromEntries(store.raw.prepare("SELECT sku, state FROM amazon_contacts ORDER BY sku").all().map(x => [x.sku, x.state]));
  equal([tally(await go({MARKETPLACE_AMAZON_CONTACTS: undefined})), log], [["off", 0, 0, 0, 0, 0], []]);
  equal([tally(await go({MARKETPLACE_AMAZON_REPAIR: "off"})), log], [["off", 0, 0, 0, 0, 0], []], "never without the step it works in");
  equal([tally(await go()), log], [["plan", 5, 2, 0, 1, 1], ["check OURS 2", "check EMPTY 3", "check DOUBT 3"]], "ours first, then by value; a brand whose contacts Amazon takes nowhere yet is left out, so is a name put back by others");
  equal([states().DONE, states().EMPTY], ["right", "none"], "what is right by now is only noted");
  equal([tally(await go({MARKETPLACE_AMAZON_CONTACTS: "on"})), log], [["on", 2, 0, 2, 0, 0], ["check OURS 2", "send OURS 2", "check EMPTY 3", "send EMPTY 3"]], "a contact that Amazon does not take is never sent to an offer that sells");
  equal([states().OURS, states().EMPTY, states().DOUBT, store.raw.prepare("SELECT kind, COUNT(*) AS n FROM amazon_writes GROUP BY kind").all().map(x => ({...x}))], ["sent", "sent", "none", [{kind: "contact_gpsr", n: 2}]]);
  equal(tally(await go({MARKETPLACE_AMAZON_CONTACTS: "on"}))[1], 0, "once");
}

// ---- on sale and hidden from the search ----------------------------------------------------------------------------------
{
  equal([m.showMode({}), m.showMode({MARKETPLACE_AMAZON_SHOW: "plan"}), m.showMode({MARKETPLACE_AMAZON_SHOW: "on"}), m.showMode({MARKETPLACE_AMAZON_SHOW: "on", MARKETPLACE_KILL_SWITCH: "true"})], ["off", "plan", "on", "plan"]);
  const NONE = "The main image is missing or incorrect. Please submit a compliant image to lift the suppression.", WHITE = "Your main product image must have a pure white background.", MODEL = "We believe the main image has a human model for a non-clothing product", PARENT = "This ASIN is suppressed due to problems with its parent ASIN B0PARENT01.";
  equal([NONE, `${WHITE} | ${PARENT}`, MODEL, "'[color]' is required but missing. | '[footwear_size]' is required but missing.", "'[unit_count]' is required but missing.", "Something new"].map(m.complaintsOf), [["no_picture"], ["wrong_picture", "parent"], ["wrong_picture"], ["color", "footwear_size"], ["unit_count"], ["other"]]);
  const item = {title: "Felpa Vital Orsetto Nero", descriptionHtml: "<p>Felpa da donna</p>", colour: null, gender: "Donna", images: ["https://c/one.jpg?v=1", "https://c/two.jpg?v=1", "https://c/three.jpg"], main: null}, at = file => ({main_product_image_locator: [{media_location: `https://c/${file}`}]});
  const fix = (complaints, attributes = {}, over = {}, size = "M", market = "DE") => m.showPatches(market, complaints, size, {productType: "SWEATSHIRT", attributes}, {...item, ...over});
  let r = fix(["no_picture"]);
  equal([r.fixes, Object.keys(r.attributes), r.attributes.main_product_image_locator, r.wanting], [["picture"], ["main_product_image_locator", "other_product_image_locator_1", "other_product_image_locator_2"], [{media_location: "https://c/one.jpg?v=1", marketplace_id: "A1PA6795UKMFR9"}], []], "none at all: ours, in the shop's order");
  equal([fix(["no_picture"], at("one.jpg")).wanting, fix(["wrong_picture"], at("one.jpg")).wanting, fix(["wrong_picture"]).wanting, fix(["no_picture"], {}, {images: []}).wanting], [["needs_another_picture: one.jpg"], ["needs_another_picture: one.jpg"], ["needs_another_picture"], ["no_image"]], "never the one Amazon refused, never a guess");
  equal([fix(["no_picture"], at("old.jpg")).fixes, m.showPatches("DE", ["no_picture"], "M", {productType: "SWIMWEAR", attributes: {}, indecent: true}, item).wanting, m.showPatches("DE", ["no_picture"], "M", {productType: "SWIMWEAR", attributes: {}, indecent: true}, {...item, main: "two.jpg"}).fixes], [["picture"], ["picture_taken_for_indecent"], ["picture"]], "a picture that never arrived gives way to ours; one taken for indecent only to one picked by a person");
  r = fix(["wrong_picture"], at("one.jpg?v=9"), {main: "two.jpg"});
  equal([r.fixes, r.attributes.main_product_image_locator[0].media_location, r.attributes.other_product_image_locator_1[0].media_location], [["picture"], "https://c/two.jpg?v=1", "https://c/one.jpg?v=1"], "the one a person picked goes first");
  equal([fix(["wrong_picture"], at("two.jpg"), {main: "two.jpg"}).wanting, fix(["parent"], at("one.jpg")).wanting], [["already_there"], []]);
  r = fix(["color", "footwear_size", "unit_count"], {}, {title: "Sneaker Yamano Nero", descriptionHtml: "<p>Sneaker da uomo</p>", gender: "Uomo"}, "41.5 EU", "FR");
  equal([r.fixes, r.attributes.color[0].value, r.attributes.footwear_size[0].size, r.attributes.footwear_size[0].gender, r.attributes.unit_count[0].type.value], [["colour", "size", "pieces"], "Noir", "numeric_41_point_5", "men", "unité"]);
  equal([fix(["color"], {color: [{value: "Schwarz"}]}).fixes, fix(["color"], {}, {title: "Felpa Vital", colour: null, descriptionHtml: ""}).wanting, fix(["footwear_size"], {}, {}, "Unica").wanting], [[], ["colour_unknown"], ["size_unknown"]], "what is there stays, what the shop does not say is not made up");

  const store = memoryD1();
  await m.ensureEngineSchema(store);
  const put = async (n, sku, vendor, issue, {market = "IT", text = "<p>Maglia da uomo</p>", size = "M", problem = null} = {}) => {
    const id = `gid://shopify/Product/${n}`, node = {title: "Maglia Nera", vendor, descriptionHtml: text, media: {nodes: ["a", "b"].map(x => ({image: {url: `https://c/${n}${x}.jpg?v=1`}}))}};
    await store.prepare("INSERT OR IGNORE INTO products (id, shop_updated_at, fetched_at, node) VALUES (?1, '', 0, ?2)").bind(id, JSON.stringify(node)).run();
    await store.prepare("INSERT OR IGNORE INTO variants (id, product_id, title, sku, qty, product_updated_at, changed_at) VALUES (?1, ?2, ?3, ?4, 1, '', 0)").bind(`v${sku}`, id, size, sku).run();
    await store.prepare("INSERT INTO amazon_listings (market, sku, status, qty, want_qty, want_price, vendor, problem, seen_at) VALUES (?1, ?2, 'Active', 1, 1, ?3, ?4, ?5, 0)").bind(market, sku, 200 - n, vendor, problem).run();
    await store.prepare("INSERT INTO amazon_hidden (market, sku, issue, since) VALUES (?1, ?2, ?3, 0)").bind(market, sku, issue).run();
  };
  await put(1, "COL_1", "Colmar Originals", NONE);
  await put(2, "DL_S", "Devid Label", `${WHITE} | ${PARENT}`, {size: "S"}); await put(2, "DL_M", "Devid Label", PARENT);
  await put(3, "BAG", "MC2 Saint Barth", MODEL); await put(4, "FUR", "Peuterey", NONE, {text: "<p>Bordo in pelliccia naturale</p>"}); await put(5, "MBU", "Marcelo Burlon - County Of Milan", NONE, {market: "DE"});
  await put(6, "ODD", "Replay", NONE); await put(7, "OFF", "Replay", NONE, {problem: "not_active"});
  await store.prepare("INSERT INTO product_pictures (product_id, main, at) VALUES ('gid://shopify/Product/2', '2b.jpg', 1)").run();
  let clock = NOW, log = [];
  const held = {DL_S: at("2a.jpg"), DL_M: at("2a.jpg"), "P-2": at("2a.jpg"), BAG: at("3a.jpg")};
  const round = mode => { log = []; return m.showHiddenOffers(store, {MARKETPLACE_AMAZON_SHOW: mode, AMAZON_SP_API_SELLER_ID: "A1SELLERFIXTURE"}, {token: async () => "t", now: () => clock, sleep: async () => {}, deadline: clock + 60_000, workers: 1, fetchImpl: async (input, init = {}) => {
    const url = new URL(String(input)), sku = decodeURIComponent(url.pathname.split("/").pop());
    if (init.method === "GET") return Response.json({summaries: [{marketplaceId: url.searchParams.get("marketplaceIds"), productType: "COAT", status: sku === "SEEN" ? ["BUYABLE", "DISCOVERABLE"] : ["BUYABLE"]}], attributes: held[sku] ?? {}, relationships: /^DL_/.test(sku) ? [{relationships: [{parentSkus: ["P-2"]}]}] : [], issues: sku === "BOTH" ? [{code: "90220", severity: "ERROR", attributeNames: ["color"]}, {code: "90220", severity: "ERROR", attributeNames: ["fabric_type"]}, {code: "18448", severity: "WARNING", attributeNames: ["unit_count"]}] : []});
    const body = JSON.parse(init.body), preview = url.searchParams.get("mode") === "VALIDATION_PREVIEW";
    check(body.patches.every(p => p.op === "replace" && /_image_locator|\/color$|footwear_size|unit_count/.test(p.path)), "only what is missing on the page: never price, quantity, texts or contacts");
    log.push(`${preview ? "check" : "send"} ${sku} ${body.patches[0].value[0].media_location?.split("/").pop().split("?")[0] ?? body.patches[0].path.split("/").pop()}`);
    return Response.json(sku === "ODD" ? {status: "INVALID", issues: [{code: "5461", severity: "ERROR"}]} : {status: preview ? "VALID" : "ACCEPTED", submissionId: "s"});
  }}); };
  const asked = ["check COL_1 1a.jpg", "check P-2 2b.jpg", "check DL_M 2b.jpg", "check DL_S 2b.jpg", "check ODD 6a.jpg"];
  equal([await round("off"), log], [{mode: "off", waiting: 0, read: 0, would_fix: 0, sent: 0, refused: 0, for_a_person: 0, stopped: null}, []]);
  equal([await round("plan"), log], [{mode: "plan", waiting: 7, read: 5, would_fix: 3, sent: 0, refused: 1, for_a_person: 3, stopped: null}, asked], "plan: Amazon only checks; the parent once for all its sizes; real fur and names put back by others are left alone");
  equal([(await round("plan")).waiting, log], [0, []], "each answer is kept");
  equal(store.raw.prepare("SELECT sku, state, detail FROM amazon_shown ORDER BY sku").all().map(x => ({...x})), [{sku: "BAG", state: "for_a_person", detail: "needs_another_picture: 3a.jpg"}, {sku: "COL_1", state: "planned", detail: null}, {sku: "DL_M", state: "planned", detail: null}, {sku: "DL_S", state: "planned", detail: null}, {sku: "FUR", state: "for_a_person", detail: "animal_fur"}, {sku: "MBU", state: "for_a_person", detail: "old_name_put_back"}, {sku: "ODD", state: "refused", detail: "5461"}]);
  const run = await round("on");
  equal([run.waiting, run.sent, log.filter(x => x.startsWith("send"))], [3, 3, ["send COL_1 1a.jpg", "send P-2 2b.jpg", "send DL_M 2b.jpg", "send DL_S 2b.jpg"]], "what was found good is sent");
  equal(store.raw.prepare("SELECT kind, COUNT(*) AS n FROM amazon_writes GROUP BY kind ORDER BY kind").all().map(x => ({...x})), [{kind: "show_parent", n: 1}, {kind: "show_picture", n: 3}]);
  clock += 3_600_000;
  await store.prepare("INSERT INTO product_pictures (product_id, main, at) VALUES ('gid://shopify/Product/3', '3b.jpg', ?1)").bind(clock - 1).run();
  equal([(await round("on")).sent, log], [1, ["check BAG 3b.jpg", "send BAG 3b.jpg"]], "a picture picked since: tried at once");
  await put(8, "BOTH", "Colmar Originals", NONE);
  equal([(await round("on")).sent, log, store.raw.prepare("SELECT fixes FROM amazon_shown WHERE sku = 'BOTH'").get().fixes], [1, ["check BOTH 8a.jpg", "send BOTH 8a.jpg"], "picture,colour"], "the list names one reason: what else is missing goes along, once and for all");
  equal((await round("on")).waiting, 0);
  await store.prepare("UPDATE amazon_hidden SET issue = ?1, since = ?2 WHERE sku = 'COL_1'").bind("'[color]' is required but missing.", clock + 1).run(); clock += 60_000;
  equal([(await round("on")).sent, log], [1, ["check COL_1 color", "send COL_1 color"]], "another reason by now: looked at again at once");
  await put(9, "SEEN", "Colmar Originals", NONE);
  const seenNow = await round("on");
  equal([seenNow.read, seenNow.sent, seenNow.for_a_person, log, store.raw.prepare("SELECT state FROM amazon_shown WHERE sku = 'SEEN'").get().state], [1, 0, 0, [], "sent_before"], "back in the search since the list was made: nothing to send");
}

console.log(`marketplace amazon repair: ${checks} checks passed`);
