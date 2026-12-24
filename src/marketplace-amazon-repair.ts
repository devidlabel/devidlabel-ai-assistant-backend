import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces.js";
import { brandOf, oldNamePutBack } from "./marketplace-amazon-brands.js";
import { contactsMode, contactState } from "./marketplace-amazon-contacts.js";
import { offerOn } from "./marketplace-amazon-new-offers.js";
import { colourOf } from "./marketplace-amazon-page.js";
import { COLOURS, LOCALES, say } from "./marketplace-amazon-page-words.js";
import { wantedOffers, type AmazonMarket, type WantedOffer } from "./marketplace-amazon-rules.js";
import { loadOfferSources } from "./marketplace-amazon-shadow.js";
import type { D1Like } from "./marketplace-engine-store.js";
import { fewAtATime, turnstile } from "./marketplace-parallel.js";
import { alignElsewhere, asPatches, CLASH, clashesIn, clashText, errorsOf, otherItem, oursFrom, takeWords } from "./marketplace-amazon-words.js";

/**
 * Puts right the offers with stock that Amazon keeps off sale for something we can answer ourselves: who makes the goods
 * and who answers for them (GPSR), the condition, the colour, trouser sizes written with a field too many. It sends only
 * the attribute that is missing or wrong, and leaves prices and quantities alone.
 *
 * Contacts that are right already are sent once more: they count from the moment the maker's record in Seller Central is
 * valid, and Amazon only looks at an offer again when something arrives. Where the page describes the item in other words
 * than ours Amazon drops everything we send: its words are taken over, on the offer of the country they are written on
 * (marketplace-amazon-words.ts). An offer that carries its own idea of the page, a brand name or a barcode Amazon does not
 * accept, is written again as a plain offer on the page that exists.
 *
 * Brand approvals and trademark complaints are for a person: an offer Amazon removed for its trademark is never touched.
 *
 * MARKETPLACE_AMAZON_REPAIR: off | plan (Amazon only checks each correction, nothing is changed) | on.
 *
 * Offers on sale without the brand's contacts (marketplace-amazon-contacts.ts) go the same way before Amazon stops them for
 * it, under MARKETPLACE_AMAZON_CONTACTS. With those it is stricter: they sell today, so nothing is sent unless Amazon's check
 * finds nothing wrong at all, and only contacts it already takes on another offer of the brand that is on sale.
 */
export type RepairMode = "off" | "plan" | "on";
export function repairMode(env: { MARKETPLACE_AMAZON_REPAIR?: string; MARKETPLACE_KILL_SWITCH?: string }): RepairMode {
  const value = String(env.MARKETPLACE_AMAZON_REPAIR ?? "").trim().toLowerCase();
  if (value !== "plan" && value !== "on") return "off";
  return value === "on" && String(env.MARKETPLACE_KILL_SWITCH ?? "").trim().toLowerCase() === "true" ? "plan" : value;
}

const API = "https://sellingpartnerapi-eu.amazon.com/listings/2021-08-01/items";
const RUN_MS = 90_000, PER_RUN = 200, WORKERS = 4, CALL_EVERY_MS = 250, DAY = 86_400_000;
/** Codes this step can answer, and codes that mean "hands off". */
export const FIXABLE = { gpsr: "100632", condition: "8115", colour: "90220", size: "90248" } as const;
const TRADEMARK = /\b(?:18516|18146|18669)\b/;
/** The brand itself is closed to us there: nothing we write opens it. */
const CLOSED = /\b(?:5461|18299|18304|18570|18749|100550)\b/;
/** The offer says more than an offer should: a brand name or a barcode that Amazon does not accept for the page. */
const OWN_PAGE = /\b(?:5665|8566|8572)\b/;
/** A correction in another country takes some minutes to be seen; half an hour is safe. Contacts are looked at for days. */
const SOON = 30 * 60_000, WEEK = 7 * DAY, CONTACTS_AGAIN = 4 * DAY;

type Json = Record<string, unknown>;
type Patch = { op: "replace"; path: string; value: unknown };
const first = (attributes: Json, key: string): Json => { const v = attributes[key]; return Array.isArray(v) && v[0] && typeof v[0] === "object" ? v[0] as Json : {}; };

/** What to send for one offer, given what Amazon has and what is wrong. Pure. */
export function repairPatches(market: AmazonMarket, vendor: string | null, codes: string, missingColour: boolean, attributes: Json, product: { title: string; descriptionHtml: string; colour: string | null } | null): { fixes: string[]; patches: Patch[]; waiting: string[] } {
  const id = AMAZON_EU_MARKETPLACES[market], fixes: string[] = [], waiting: string[] = [], patches: Patch[] = [];
  const put = (key: string, value: unknown) => { patches.push({ op: "replace", path: `/attributes/${key}`, value }); };
  if (codes.includes(FIXABLE.gpsr)) {
    const brand = brandOf(vendor), before = patches.length;
    if (!brand) waiting.push("no_contact");
    else {
      if (first(attributes, "gpsr_manufacturer_reference").gpsr_manufacturer_email_address !== brand.maker) put("gpsr_manufacturer_reference", [{ gpsr_manufacturer_email_address: brand.maker, marketplace_id: id }]);
      if (first(attributes, "dsa_responsible_party_address").value !== brand.person) put("dsa_responsible_party_address", [{ value: brand.person, marketplace_id: id }]);
      if (first(attributes, "gpsr_safety_attestation").value !== true) put("gpsr_safety_attestation", [{ value: true, marketplace_id: id }]);
      if (patches.length > before) fixes.push("gpsr");
      else if (CLOSED.test(codes)) waiting.push("gpsr_already_sent");
      else {
        put("gpsr_manufacturer_reference", [{ gpsr_manufacturer_email_address: brand.maker, marketplace_id: id }]);
        put("dsa_responsible_party_address", [{ value: brand.person, marketplace_id: id }]);
        put("gpsr_safety_attestation", [{ value: true, marketplace_id: id }]);
        fixes.push("gpsr_again");
      }
    }
  }
  if (codes.includes(FIXABLE.condition) && first(attributes, "condition_type").value !== "new_new") { put("condition_type", [{ value: "new_new", marketplace_id: id }]); fixes.push("condition"); }
  if (missingColour && !first(attributes, "color").value) {
    const colour = product ? colourOf(product) : null;
    if (colour) { put("color", [{ value: say(COLOURS[colour].name, market), standardized_values: [say(COLOURS[colour].group, market)], language_tag: LOCALES[market], marketplace_id: id }]); fixes.push("colour"); }
    else waiting.push("colour_unknown");
  }
  if (codes.includes(FIXABLE.size)) {
    const size = first(attributes, "bottoms_size");
    if ((size.size_class === "numeric" || size.size_class === "waist_inseam") && (size.body_type || size.height_type)) {
      const { body_type: _b, height_type: _h, ...kept } = size;
      put("bottoms_size", [{ ...kept, marketplace_id: id }]); fixes.push("size");
    }
  }
  return { fixes, patches, waiting };
}

type Tally = { mode: RepairMode; waiting: number; read: number; would_fix: number; sent: number; /** Held up by what our offer says in another country, put right there. */ aligned: number; refused: number; nothing_to_send: number };
export type RepairRun = Tally & { /** Offers on sale without the brand's contacts. */ contacts: Tally; stopped: string | null };
type Row = { market: AmazonMarket; sku: string; vendor: string | null; asin: string | null; codes: string; issues: string | null; node: string | null; on_sale: number };

export async function repairAmazonOffers(
  db: D1Like, env: { AMAZON_SP_API_SELLER_ID?: string; MARKETPLACE_AMAZON_REPAIR?: string; MARKETPLACE_AMAZON_CONTACTS?: string; MARKETPLACE_KILL_SWITCH?: string },
  deps: { token: () => Promise<string>; fetchImpl: typeof fetch; now: () => number; sleep: (ms: number) => Promise<void>; deadline: number; workers?: number },
): Promise<RepairRun> {
  const mode = repairMode(env), started = deps.now(), { fetchImpl } = deps;
  const none = { waiting: 0, read: 0, would_fix: 0, sent: 0, aligned: 0, refused: 0, nothing_to_send: 0 };
  const run: RepairRun = { mode, ...none, contacts: { mode: mode === "off" ? "off" : contactsMode(env), ...none }, stopped: null };
  if (mode === "off") return run;
  // Each offer is looked at again a week after the last attempt: Amazon takes hours, sometimes days, to put it back on sale.
  // A correction found good while only checking is due as soon as the step may send it. Contacts are said again after four
  // days: Seller Central shows them "being checked" for days, and sending them every day may start that over. Contacts that
  // turn out to be missing after another correction (a colour, a condition) do not wait for the week to pass.
  const stopped = ((await db.prepare(
    `SELECT 0 AS on_sale, d.market, d.sku, l.vendor, COALESCE(l.asin, (SELECT o.asin FROM amazon_listings o WHERE o.market IN ('IT', 'DE', 'FR', 'ES') AND o.sku = l.sku AND o.asin IS NOT NULL LIMIT 1)) AS asin, d.codes, d.issues,
            (SELECT p.node FROM variants v JOIN products p ON p.id = v.product_id WHERE v.sku = d.sku LIMIT 1) AS node
     FROM amazon_diagnosis d JOIN amazon_listings l ON l.market = d.market AND l.sku = d.sku LEFT JOIN amazon_repairs r ON r.market = d.market AND r.sku = d.sku
     WHERE l.problem = 'not_active' AND l.want_qty > 0 AND (r.at IS NULL OR r.at < ?1 OR (r.state = 'planned' AND ?2 = 'on') OR (r.state = 'sent' AND r.fixes LIKE 'gpsr%' AND r.at < ?3)
         OR (r.state = 'sent' AND r.fixes NOT LIKE 'gpsr%' AND COALESCE(r.detail, '') = '' AND d.codes LIKE '%100632%' AND d.read_at > r.at))
       AND (d.codes LIKE '%100632%' OR d.codes LIKE '%8115%' OR d.codes LIKE '%90248%' OR d.codes LIKE '%8541%' OR d.codes LIKE '%5665%' OR d.codes LIKE '%8566%' OR d.codes LIKE '%8572%' OR (d.codes LIKE '%90220%' AND d.issues LIKE '%"color"%'))
     ORDER BY l.want_qty * l.want_price DESC, d.market, d.sku`,
  ).bind(started - WEEK, mode, started - CONTACTS_AGAIN).all<Row>()).results ?? []).filter(r => !TRADEMARK.test(r.codes));
  const onSale = run.contacts.mode === "off" ? [] : (await db.prepare(
    `SELECT 1 AS on_sale, c.market, c.sku, l.vendor, l.asin, '${FIXABLE.gpsr}' AS codes, NULL AS issues, NULL AS node
     FROM amazon_contacts c JOIN amazon_listings l ON l.market = c.market AND l.sku = c.sku LEFT JOIN amazon_repairs r ON r.market = c.market AND r.sku = c.sku
     WHERE c.state IN ('ours', 'other', 'none') AND l.want_qty > 0 AND COALESCE(l.problem, '') NOT IN ('missing', 'not_active') AND (r.at IS NULL OR r.at < ?1 OR (r.state = 'planned' AND ?2 = 'on'))
       AND EXISTS (SELECT 1 FROM amazon_contacts k WHERE k.vendor = l.vendor AND k.state = 'right')
     ORDER BY c.state <> 'ours', l.want_qty * l.want_price DESC, c.sku, c.market`,
  ).bind(started - WEEK, run.contacts.mode).all<Row>()).results ?? [];
  run.waiting = stopped.length; run.contacts.waiting = onSale.length;
  const rows = [...stopped, ...onSale];
  if (rows.length === 0) return run;
  const seller = env.AMAZON_SP_API_SELLER_ID ?? "";
  if (!/^[A-Z0-9]{8,30}$/.test(seller)) throw new Error("amazon_seller_missing");
  const token = await deps.token(), until = Math.min(deps.deadline, started + RUN_MS);
  const turn = turnstile(CALL_EVERY_MS, deps.now, deps.sleep);
  const call = async (method: "GET" | "PATCH" | "PUT", market: AmazonMarket, sku: string, query: string, body?: unknown): Promise<{ status: number; body: Json }> => {
    await turn();
    try {
      const response = await fetchImpl(`${API}/${encodeURIComponent(seller)}/${encodeURIComponent(sku)}?marketplaceIds=${AMAZON_EU_MARKETPLACES[market]}${query}`, { method, redirect: "manual", signal: AbortSignal.timeout(25_000), headers: { "x-amz-access-token": token, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      let json: Json = {};
      try { json = await response.json() as Json; } catch { /* the status says enough */ }
      return { status: response.status, body: json };
    } catch { return { status: 0, body: {} }; }
  };
  /** `at`: when it counts as tried. A week less half an hour ago means "again in half an hour". */
  const save = async (r: { market: string; sku: string }, state: string, fixes: string[], detail: string | null, at = deps.now()) => {
    await db.prepare(`INSERT INTO amazon_repairs (market, sku, state, fixes, detail, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
      ON CONFLICT (market, sku) DO UPDATE SET state = excluded.state, fixes = excluded.fixes, detail = excluded.detail, at = excluded.at`).bind(r.market, r.sku, state, fixes.join(","), detail, at).run();
  };
  const soon = () => deps.now() - WEEK + SOON;
  /** Our words were right in one country: what held up the same item in the others may be gone. */
  const lookAgain = async (sku: string, except: AmazonMarket) => {
    await db.batch([
      db.prepare("UPDATE amazon_repairs SET at = ?3 WHERE sku = ?1 AND market <> ?2 AND at > ?3 AND (detail LIKE '%words%' OR detail LIKE '8541%')").bind(sku, except, soon()),
      db.prepare("UPDATE amazon_new_offers SET state = 'ready', reason = NULL, checked_at = ?2 WHERE sku = ?1 AND state = 'refused' AND reason LIKE '8541%'").bind(sku, deps.now()),
    ]);
  };
  let failed = 0, offers: Promise<Map<string, WantedOffer>> | null = null;
  const lost = (status: number) => { if (status === 0 || status === 429 || status >= 500) { run.stopped = `amazon_http_${status}`; return true; } return false; };

  await fewAtATime(rows.slice(0, PER_RUN), deps.workers ?? WORKERS, async r => {
    if (deps.now() >= until) { run.stopped ??= "time_over"; return false; }
    const tally = r.on_sale ? run.contacts : run, live = tally.mode === "on";
    const found = await call("GET", r.market, r.sku, "&includedData=summaries,attributes");
    if (found.status === 404) { await save(r, "gone", [], null); return; }
    const productType = (Array.isArray(found.body.summaries) ? found.body.summaries as Json[] : []).find(s => s.marketplaceId === AMAZON_EU_MARKETPLACES[r.market])?.productType;
    if (found.status !== 200 || typeof productType !== "string") { if (++failed >= 5) { run.stopped = `amazon_http_${found.status}`; return false; } return; }
    tally.read++;
    const has = (found.body.attributes ?? {}) as Json, vendor = r.vendor ?? "", closed = CLOSED.test(r.codes);

    if (r.on_sale && contactState(r.vendor, has).state === "right") { await db.prepare("UPDATE amazon_contacts SET state = 'right', read_at = ?3 WHERE market = ?1 AND sku = ?2").bind(r.market, r.sku, deps.now()).run(); return; } // put right since it was read
    if ((r.on_sale || OWN_PAGE.test(r.codes)) && oldNamePutBack(r.vendor, r.market)) { tally.nothing_to_send++; await save(r, "nothing_to_send", [], "old_name_put_back"); return; }
    if (OWN_PAGE.test(r.codes) && !closed && r.asin && brandOf(r.vendor)) {
      const want = (await (offers ??= loadOfferSources(db).then(all => wantedOffers(all).offers))).get(r.sku);
      if (!want?.price || want.qty <= 0) return; // sold in the meantime
      const body = offerOn(r.market, r.asin, want.qty, want.price), preview = await call("PUT", r.market, r.sku, "&issueLocale=en_GB&mode=VALIDATION_PREVIEW", body);
      if (lost(preview.status)) return false;
      const wrong = errorsOf(preview.body).filter(code => code !== FIXABLE.gpsr);
      if (preview.status !== 200 || wrong.length) { tally.refused++; await save(r, "refused", ["offer_only"], (wrong.join(",") || `http_${preview.status}`).slice(0, 120)); return; }
      if (!live) { tally.would_fix++; await save(r, "planned", ["offer_only"], null); return; }
      const sent = await call("PUT", r.market, r.sku, "&issueLocale=it_IT", body), accepted = sent.status === 200 && sent.body.status === "ACCEPTED";
      await db.batch([
        db.prepare("INSERT INTO amazon_writes (at, market, sku, kind, to_qty, to_price, status, submission_id) VALUES (?1, ?2, ?3, 'repair_offer_only', ?4, ?5, ?6, ?7)").bind(deps.now(), r.market, r.sku, want.qty, want.price.price, accepted ? "accepted" : `refused_${sent.status}`, typeof sent.body.submissionId === "string" ? sent.body.submissionId : null),
        // The contacts went with the rest: they are what is missing now.
        ...(accepted ? [db.prepare("UPDATE amazon_diagnosis SET codes = ?3 WHERE market = ?1 AND sku = ?2").bind(r.market, r.sku, FIXABLE.gpsr)] : []),
      ]);
      await save(r, accepted ? "sent" : "refused", ["offer_only"], accepted ? null : `http_${sent.status}`, accepted ? soon() : deps.now());
      if (accepted) tally.sent++; else tally.refused++;
      return;
    }

    const node = r.node ? JSON.parse(r.node) as { title?: string; descriptionHtml?: string; color?: { reference?: { field?: { value?: string } } } } : null;
    const { fixes, patches, waiting } = repairPatches(r.market, r.vendor, r.codes, r.codes.includes(FIXABLE.colour) && /"color"/.test(r.issues ?? ""), has,
      node?.title ? { title: node.title, descriptionHtml: node.descriptionHtml ?? "", colour: node.color?.reference?.field?.value ?? null } : null);
    const clash = r.codes.split(",").includes(CLASH) && !closed;
    if (patches.length === 0 && clash) {
      // Nothing of ours is missing: the condition said once more makes Amazon compare again.
      const same = has.condition_type ? "condition_type" : has.gpsr_safety_attestation ? "gpsr_safety_attestation" : null;
      if (same) { patches.push({ op: "replace", path: `/attributes/${same}`, value: has[same] }); fixes.push("again"); }
    }
    if (patches.length === 0) { tally.nothing_to_send++; await save(r, "nothing_to_send", [], waiting.join(",") || null); return; }

    // Amazon checks it first. The problems the offer already has are expected; a new one means the correction is wrong. The
    // brand name of an offer just written again as a plain one is still in Amazon's memory for a while: we no longer send it.
    // An offer on sale has nothing to gain from a doubtful correction: any problem at all holds it back.
    const known = new Set(r.on_sale ? [CLASH] : [...r.codes.split(","), CLASH, "5665", "8566", "8572"]), check = () => call("PATCH", r.market, r.sku, "&issueLocale=en_GB&mode=VALIDATION_PREVIEW", { productType, patches });
    const said = () => ({ ...has, ...Object.fromEntries(patches.map(p => [p.path.split("/").pop() as string, p.value])) });
    const named = () => Object.keys(clashesIn(clashText(preview.body))).filter(k => k !== "customer_id").join("+") || "?";
    let preview = await check(), held: string | null = null, words = false;
    // It names the differences a few at a time.
    for (let turns = 0; !closed && turns < 3 && preview.status === 200 && errorsOf(preview.body).includes(CLASH); turns++) {
      const message = clashText(preview.body), clashes = clashesIn(message);
      const other = otherItem(clashes, vendor, await oursFrom(db, r.sku));
      if (other) { held = other; break; }
      const own = takeWords(said(), vendor, r.market, clashes, true);
      if (own) {
        for (const p of asPatches(own)) { const at = patches.findIndex(q => q.path === p.path); if (at >= 0) patches[at] = p; else patches.push(p); }
        words = true; preview = await check();
        continue;
      }
      const there = await alignElsewhere(db, (market, sku, query, body) => call(body ? "PATCH" : "GET", market, sku, query, body), { sku: r.sku, vendor, market: r.market, message, now: deps.now, live });
      if (there.busy !== null) { lost(there.busy || 429); return false; }
      if (there.markets.length) { tally.aligned++; await save(r, live ? "waiting" : "planned", ["words_there"], `words: ${named()} ${there.markets.join("+")}`, soon()); await lookAgain(r.sku, r.market); return; }
      held = there.stuck;
      break;
    }
    if (words) fixes.push("words");
    if (lost(preview.status)) return false;
    const now = errorsOf(preview.body), fresh = now.filter(code => !known.has(code));
    if (preview.status !== 200 || fresh.length > 0 || now.includes(CLASH)) {
      tally.refused++; await save(r, "refused", fixes, (preview.status !== 200 ? `http_${preview.status}` : now.includes(CLASH) ? `${CLASH}: ${held ?? named()}` : fresh.join(",")).slice(0, 120)); return;
    }
    if (!live) { tally.would_fix++; await save(r, "planned", fixes, waiting.join(",") || null); return; }
    const sent = await call("PATCH", r.market, r.sku, "&issueLocale=it_IT", { productType, patches }), accepted = sent.status === 200 && sent.body.status === "ACCEPTED";
    await db.batch([
      db.prepare("INSERT INTO amazon_writes (at, market, sku, kind, status, submission_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6)").bind(deps.now(), r.market, r.sku, `${r.on_sale ? "contact" : "repair"}_${fixes.join("_")}`, accepted ? "accepted" : `refused_${sent.status}`, typeof sent.body.submissionId === "string" ? sent.body.submissionId : null),
      // Ask Amazon again in six hours whether it is enough, instead of the usual three days; tomorrow for what is on sale.
      r.on_sale ? db.prepare("UPDATE amazon_contacts SET state = CASE WHEN ?4 THEN 'sent' ELSE state END, read_at = ?3 WHERE market = ?1 AND sku = ?2").bind(r.market, r.sku, deps.now(), accepted ? 1 : 0)
        : db.prepare("UPDATE amazon_diagnosis SET read_at = ?3 WHERE market = ?1 AND sku = ?2").bind(r.market, r.sku, deps.now() - 3 * DAY + DAY / 4),
    ]);
    await save(r, accepted ? "sent" : "refused", fixes, accepted ? waiting.join(",") || null : `http_${sent.status}`);
    if (accepted && words) await lookAgain(r.sku, r.market);
    if (accepted) tally.sent++; else { tally.refused++; if (++failed >= 5) { run.stopped = "amazon_refuses"; return false; } }
  });
  return run;
}
