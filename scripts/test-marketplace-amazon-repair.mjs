import assert from "node:assert/strict";
import {build} from "esbuild";
import {memoryD1} from "./lib/d1-memory.mjs";

// Only the missing attribute, only once, never on an offer Amazon removed for its trademark. Synthetic data, no network.
const built = await build({stdin: {contents: "export * from './src/marketplace-amazon-repair.ts'; export * from './src/marketplace-amazon-brands.ts'; export {ensureEngineSchema} from './src/marketplace-engine-store.ts';", resolveDir: process.cwd(), loader: "ts"},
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
equal(m.repairPatches("DE", "Refrigiwear", "100632", false, good, null), {fixes: [], patches: [], waiting: ["gpsr_already_sent"]}, "nothing to add: Amazon has to decide");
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
equal([run.waiting, run.would_fix, run.refused, run.nothing_to_send, run.sent, sent], [4, 1, 1, 1, 0, []], "plan only asks: a new problem in Amazon's check stops the correction, trademark complaints are never touched");
equal((await round(db, "plan")).waiting, 0, "each answer is kept: the next round goes on with the others");
run = await round(db, "on");
equal([run.waiting, run.sent, run.refused, sent], [1, 1, 0, ["NEW"]], "what was found good is sent at once");
equal(db.raw.prepare("SELECT kind, status FROM amazon_writes").all().map(x => ({...x})), [{kind: "repair_gpsr", status: "accepted"}]);
equal(db.raw.prepare("SELECT sku, state, detail FROM amazon_repairs ORDER BY sku").all().map(x => ({...x})), [{sku: "DONE", state: "nothing_to_send", detail: "gpsr_already_sent"}, {sku: "GONE", state: "gone", detail: null}, {sku: "NEW", state: "sent", detail: null}, {sku: "ODD", state: "refused", detail: "4000001"}]);
equal((await round(db, "on")).waiting, 0, "each offer once a week");
check(db.raw.prepare("SELECT read_at FROM amazon_diagnosis WHERE sku = 'NEW'").get().read_at < NOW - 2 * 86_400_000, "asked again soon");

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
equal([sent, asked.filter(s => s === "TWO").length, written.TWO.map(p => [p.path, p.value[0].value])], [["TWO"], 2, [["/attributes/item_name", "Saint Barth Pochette"], ["/attributes/color", "Grau"]]], "what it names first, then what it names next; a colour in the words of the country");
equal(db.raw.prepare("SELECT sku, state, fixes, detail FROM amazon_repairs ORDER BY sku").all().map(x => ({...x})), [{sku: "SHUT", state: "nothing_to_send", fixes: "", detail: null}, {sku: "SOMEBODY", state: "nothing_to_send", fixes: "", detail: "gpsr_already_sent,words_unknown"}, {sku: "STUBBORN", state: "refused", fixes: "words", detail: "8541: item_name"}, {sku: "TWO", state: "sent", fixes: "words", detail: "gpsr_already_sent"}], "another brand's page is left alone, and so is a brand closed to us");
console.log(`marketplace amazon repair: ${checks} checks passed`);
