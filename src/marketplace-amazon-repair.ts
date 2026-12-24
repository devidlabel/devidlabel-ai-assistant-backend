import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces.js";
import { brandOf } from "./marketplace-amazon-brands.js";
import { inAmazonsWords, pageSays } from "./marketplace-amazon-new-pages.js";
import { colourOf } from "./marketplace-amazon-page.js";
import { COLOURS, LOCALES, say } from "./marketplace-amazon-page-words.js";
import type { AmazonMarket } from "./marketplace-amazon-rules.js";
import type { D1Like } from "./marketplace-engine-store.js";
import { fewAtATime, turnstile } from "./marketplace-parallel.js";

/**
 * Puts right the offers with stock that Amazon keeps off sale for something we can answer ourselves: who makes the goods
 * and who answers for them (GPSR), the condition, the colour, trouser sizes written with a field too many. It sends only
 * the attribute that is missing or wrong, once, and leaves prices and quantities alone. Where the page describes the item in
 * other words than ours Amazon drops everything we send, the safety contacts too: there its words are taken over. Brand
 * approvals, wrong barcodes and trademark complaints are for a person: an offer Amazon removed for its trademark is never
 * touched.
 *
 * MARKETPLACE_AMAZON_REPAIR: off | plan (Amazon only checks each correction, nothing is changed) | on.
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
/** Our data contradict the page. Not worth answering while the brand itself is closed to us. */
const CLASH = "8541", CLOSED = /\b(?:18304|18749)\b/;

type Json = Record<string, unknown>;
type Patch = { op: "replace"; path: string; value: unknown };
const first = (attributes: Json, key: string): Json => { const v = attributes[key]; return Array.isArray(v) && v[0] && typeof v[0] === "object" ? v[0] as Json : {}; };

const clashes = (body: Json): string => (Array.isArray(body.issues) ? body.issues as Json[] : []).filter(i => i.severity === "ERROR" && String(i.code) === CLASH).map(i => String(i.message ?? "")).join("\n");
/** What to send so that our data say what the page says. Nothing when the page is another brand's. Pure. */
export function wordsPatches(market: AmazonMarket, vendor: string | null, sku: string, productType: string, attributes: Json, message: string): Patch[] {
  const says = pageSays(message, LOCALES[market]), next = Object.keys(says).length ? inAmazonsWords({ sku, productType, attributes }, vendor ?? "", market, says) : null;
  return next ? Object.keys(says).filter(key => next.attributes[key] !== attributes[key]).map(key => ({ op: "replace" as const, path: `/attributes/${key}`, value: next.attributes[key] })) : [];
}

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
      if (patches.length > before) fixes.push("gpsr"); else waiting.push("gpsr_already_sent");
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
    if (size.size_class === "numeric" && (size.body_type || size.height_type)) {
      const { body_type: _b, height_type: _h, ...kept } = size;
      put("bottoms_size", [{ ...kept, marketplace_id: id }]); fixes.push("size");
    }
  }
  return { fixes, patches, waiting };
}

export type RepairRun = { mode: RepairMode; waiting: number; read: number; would_fix: number; sent: number; refused: number; nothing_to_send: number; stopped: string | null };
type Row = { market: AmazonMarket; sku: string; vendor: string | null; codes: string; issues: string | null; node: string | null };

export async function repairAmazonOffers(
  db: D1Like, env: { AMAZON_SP_API_SELLER_ID?: string; MARKETPLACE_AMAZON_REPAIR?: string; MARKETPLACE_KILL_SWITCH?: string },
  deps: { token: () => Promise<string>; fetchImpl: typeof fetch; now: () => number; sleep: (ms: number) => Promise<void>; deadline: number; workers?: number },
): Promise<RepairRun> {
  const mode = repairMode(env), started = deps.now(), { fetchImpl } = deps;
  const run: RepairRun = { mode, waiting: 0, read: 0, would_fix: 0, sent: 0, refused: 0, nothing_to_send: 0, stopped: null };
  if (mode === "off") return run;
  // Each offer is looked at again a week after the last attempt: Amazon takes hours, sometimes days, to put it back on sale.
  // A correction found good while only checking is due as soon as the step may send it.
  const rows = ((await db.prepare(
    `SELECT d.market, d.sku, l.vendor, d.codes, d.issues, (SELECT p.node FROM variants v JOIN products p ON p.id = v.product_id WHERE v.sku = d.sku LIMIT 1) AS node
     FROM amazon_diagnosis d JOIN amazon_listings l ON l.market = d.market AND l.sku = d.sku LEFT JOIN amazon_repairs r ON r.market = d.market AND r.sku = d.sku
     WHERE l.problem = 'not_active' AND l.want_qty > 0 AND (r.at IS NULL OR r.at < ?1 OR (r.state = 'planned' AND ?2 = 'on'))
       AND (d.codes LIKE '%100632%' OR d.codes LIKE '%8115%' OR d.codes LIKE '%90248%' OR d.codes LIKE '%8541%' OR (d.codes LIKE '%90220%' AND d.issues LIKE '%"color"%'))
     ORDER BY l.want_qty * l.want_price DESC, d.market, d.sku`,
  ).bind(started - 7 * DAY, mode).all<Row>()).results ?? []).filter(r => !TRADEMARK.test(r.codes));
  run.waiting = rows.length;
  if (rows.length === 0) return run;
  const seller = env.AMAZON_SP_API_SELLER_ID ?? "";
  if (!/^[A-Z0-9]{8,30}$/.test(seller)) throw new Error("amazon_seller_missing");
  const token = await deps.token(), until = Math.min(deps.deadline, started + RUN_MS);
  const turn = turnstile(CALL_EVERY_MS, deps.now, deps.sleep);
  const call = async (url: string, body?: unknown): Promise<{ status: number; body: Json }> => {
    await turn();
    try {
      const response = await fetchImpl(url, { method: body ? "PATCH" : "GET", redirect: "manual", signal: AbortSignal.timeout(25_000), headers: { "x-amz-access-token": token, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      let json: Json = {};
      try { json = await response.json() as Json; } catch { /* the status says enough */ }
      return { status: response.status, body: json };
    } catch { return { status: 0, body: {} }; }
  };
  const errorsOf = (body: Json) => [...new Set((Array.isArray(body.issues) ? body.issues as Json[] : []).filter(i => i.severity === "ERROR").map(i => String(i.code)))];
  const save = async (r: Row, state: string, fixes: string[], detail: string | null) => {
    await db.prepare(`INSERT INTO amazon_repairs (market, sku, state, fixes, detail, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
      ON CONFLICT (market, sku) DO UPDATE SET state = excluded.state, fixes = excluded.fixes, detail = excluded.detail, at = excluded.at`).bind(r.market, r.sku, state, fixes.join(","), detail, deps.now()).run();
  };
  let failed = 0;
  await fewAtATime(rows.slice(0, PER_RUN), deps.workers ?? WORKERS, async r => {
    if (deps.now() >= until) { run.stopped ??= "time_over"; return false; }
    const id = AMAZON_EU_MARKETPLACES[r.market], url = `${API}/${encodeURIComponent(seller)}/${encodeURIComponent(r.sku)}?marketplaceIds=${id}`;
    const clash = r.codes.split(",").includes(CLASH) && !CLOSED.test(r.codes), live = await call(`${url}&includedData=summaries,attributes${clash ? ",issues&issueLocale=en_GB" : ""}`);
    if (live.status === 404) { await save(r, "gone", [], null); return; }
    const productType = (Array.isArray(live.body.summaries) ? live.body.summaries as Json[] : []).find(s => s.marketplaceId === id)?.productType;
    if (live.status !== 200 || typeof productType !== "string") { if (++failed >= 5) { run.stopped = `amazon_http_${live.status}`; return false; } return; }
    run.read++;
    const node = r.node ? JSON.parse(r.node) as { title?: string; descriptionHtml?: string; color?: { reference?: { field?: { value?: string } } } } : null;
    const { fixes, patches, waiting } = repairPatches(r.market, r.vendor, r.codes, r.codes.includes(FIXABLE.colour) && /"color"/.test(r.issues ?? ""), (live.body.attributes ?? {}) as Json,
      node?.title ? { title: node.title, descriptionHtml: node.descriptionHtml ?? "", colour: node.color?.reference?.field?.value ?? null } : null);
    const has = (live.body.attributes ?? {}) as Json, words = clash ? wordsPatches(r.market, r.vendor, r.sku, productType, has, clashes(live.body)) : [];
    if (words.length) { patches.push(...words.filter(p => !patches.some(q => q.path === p.path))); fixes.push("words"); } else if (clash) waiting.push("words_unknown");
    if (patches.length === 0) { run.nothing_to_send++; await save(r, "nothing_to_send", [], waiting.join(",") || null); return; }
    // Amazon checks it first. The problems the offer already has are expected; a new one means the correction is wrong.
    const known = new Set(r.codes.split(",")), check = () => call(`${url}&issueLocale=en_GB&mode=VALIDATION_PREVIEW`, { productType, patches });
    let preview = await check();
    if (words.length && preview.status === 200 && errorsOf(preview.body).includes(CLASH)) {
      // It names the differences a few at a time: once more, with those it names now.
      const said = new Map(patches.map(p => [p.path.split("/").pop() as string, p.value])), more = wordsPatches(r.market, r.vendor, r.sku, productType, { ...has, ...Object.fromEntries(said) }, clashes(preview.body));
      for (const p of more) { const at = patches.findIndex(q => q.path === p.path); if (at >= 0) patches[at] = p; else patches.push(p); }
      if (more.length) preview = await check();
      if (preview.status === 200 && errorsOf(preview.body).includes(CLASH)) { run.refused++; await save(r, "refused", fixes, `${CLASH}: ${Object.keys(pageSays(clashes(preview.body), LOCALES[r.market])).join(",") || "?"}`.slice(0, 120)); return; }
    }
    const fresh = errorsOf(preview.body).filter(code => !known.has(code));
    if (preview.status !== 200 || fresh.length > 0) {
      if (preview.status === 0 || preview.status === 429 || preview.status >= 500) { run.stopped = `amazon_http_${preview.status}`; return false; }
      run.refused++; await save(r, "refused", fixes, (fresh.join(",") || `http_${preview.status}`).slice(0, 120)); return;
    }
    if (mode === "plan") { run.would_fix++; await save(r, "planned", fixes, waiting.join(",") || null); return; }
    const sent = await call(`${url}&issueLocale=it_IT`, { productType, patches }), accepted = sent.status === 200 && sent.body.status === "ACCEPTED";
    await db.batch([
      db.prepare("INSERT INTO amazon_writes (at, market, sku, kind, status, submission_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6)").bind(deps.now(), r.market, r.sku, `repair_${fixes.join("_")}`, accepted ? "accepted" : `refused_${sent.status}`, typeof sent.body.submissionId === "string" ? sent.body.submissionId : null),
      // Ask Amazon again in six hours whether it is enough, instead of the usual three days.
      db.prepare("UPDATE amazon_diagnosis SET read_at = ?3 WHERE market = ?1 AND sku = ?2").bind(r.market, r.sku, deps.now() - 3 * DAY + DAY / 4),
    ]);
    await save(r, accepted ? "sent" : "refused", fixes, accepted ? waiting.join(",") || null : `http_${sent.status}`);
    if (accepted) run.sent++; else { run.refused++; if (++failed >= 5) { run.stopped = "amazon_refuses"; return false; } }
  });
  return run;
}
