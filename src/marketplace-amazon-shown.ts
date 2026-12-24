import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces.js";
import { oldNamePutBack } from "./marketplace-amazon-brands.js";
import { mainFirst } from "./marketplace-amazon-new-pages.js";
import { ANIMAL_FUR, colourOf, genderOf, plain, shoeGender, sizeOf } from "./marketplace-amazon-page.js";
import { COLOURS, LOCALES, say } from "./marketplace-amazon-page-words.js";
import type { AmazonMarket } from "./marketplace-amazon-rules.js";
import { asPatches, errorsOf } from "./marketplace-amazon-words.js";
import type { D1Like } from "./marketplace-engine-store.js";
import { fewAtATime, turnstile } from "./marketplace-parallel.js";

/**
 * Brings back into the search the offers Amazon hides (marketplace-amazon-hidden.ts) for something the shop holds: the main
 * picture where the page has none or shows a detail, the colour, the shoe size, the number of pieces. It sends that alone.
 * Where Amazon wants a picture nobody has taken yet (a bag without the model who wears it) it only says so.
 *
 * MARKETPLACE_AMAZON_SHOW: off | plan (Amazon only checks each correction, nothing is changed) | on.
 */
export type ShowMode = "off" | "plan" | "on";
export function showMode(env: { MARKETPLACE_AMAZON_SHOW?: string; MARKETPLACE_KILL_SWITCH?: string }): ShowMode {
  const value = String(env.MARKETPLACE_AMAZON_SHOW ?? "").trim().toLowerCase();
  if (value !== "plan" && value !== "on") return "off";
  return value === "on" && String(env.MARKETPLACE_KILL_SWITCH ?? "").trim().toLowerCase() === "true" ? "plan" : value;
}

const API = "https://sellingpartnerapi-eu.amazon.com/listings/2021-08-01/items";
const RUN_MS = 90_000, PER_RUN = 130, WORKERS = 4, CALL_EVERY_MS = 250, DAY = 86_400_000;
type Json = Record<string, unknown>;
type Listing = { productType: string; attributes: Json; parents: string[]; /** Amazon took a picture of it for indecent (it happens with swimwear worn by a model): the same one is not sent twice. */ indecent?: boolean; /** What Amazon misses on it right now: its list of hidden offers names one reason at a time. */ missing?: Complaint[]; /** Back in the search by now: the list is a few hours old. */ visible?: boolean };
type Product = { title: string; descriptionHtml: string; colour: string | null; gender: string | null; images: string[]; /** File name of the picture that shows the whole item on white, where a person picked one. */ main: string | null };

const first = (attributes: Json, key: string): Json => { const v = attributes[key]; return Array.isArray(v) && v[0] && typeof v[0] === "object" ? v[0] as Json : {}; };
const file = (url: unknown): string => String(url ?? "").split("?")[0].split("/").pop() ?? "";
const pictures = (images: readonly string[], id: string): Record<string, unknown> => Object.fromEntries(images.slice(0, 9).map((url, i) => [i === 0 ? "main_product_image_locator" : `other_product_image_locator_${i}`, [{ media_location: url, marketplace_id: id }]]));

/** Put right already: Amazon's list is a few hours old. */
const ALREADY_THERE = "already_there";

/** What Amazon complains about, in its own (English) words. */
export type Complaint = "no_picture" | "wrong_picture" | "parent" | "color" | "footwear_size" | "unit_count" | "other";
const ours = (key: unknown): key is "color" | "footwear_size" | "unit_count" => key === "color" || key === "footwear_size" || key === "unit_count";
export function complaintsOf(issue: string): Complaint[] {
  const found: Complaint[] = [];
  if (/main image is missing/i.test(issue)) found.push("no_picture");
  if (/pure white background|cropped|human model|packaging|text, logo|too small in frame/i.test(issue)) found.push("wrong_picture");
  if (/problems with its parent ASIN/i.test(issue)) found.push("parent");
  for (const [, key] of issue.matchAll(/'\[([a-z_]+)\]' is required but missing/gi)) if (ours(key)) found.push(key);
  return found.length ? [...new Set(found)] : ["other"];
}

/** What to send for one offer. Pure: `wanting` says what we cannot answer. */
export function showPatches(market: AmazonMarket, complaints: readonly Complaint[], sizeTitle: string, listing: Pick<Listing, "productType" | "attributes" | "indecent">, product: Product): { fixes: string[]; attributes: Record<string, unknown>; wanting: string[] } {
  const id = AMAZON_EU_MARKETPLACES[market], fixes: string[] = [], wanting: string[] = [], attributes: Record<string, unknown> = {}, has = listing.attributes, text = plain(product.descriptionHtml);
  const images = mainFirst(product.images, product.main), sent = file(first(has, "main_product_image_locator").media_location);
  if (complaints.some(c => c === "no_picture" || c === "wrong_picture" || c === "parent")) {
    // Where Amazon refused the picture it has, only another one helps, and which one shows the item alone on white is for a
    // person to say. Where the page has none, ours goes in, unless it is the very one that was not taken.
    const other = images.length > 0 && file(images[0]) !== sent, picked = product.main !== null && file(images[0]) === product.main;
    if (other && (picked || (complaints.includes("no_picture") && !listing.indecent))) { Object.assign(attributes, pictures(images, id)); fixes.push("picture"); }
    else if (picked && !other) wanting.push(ALREADY_THERE);
    else if (!complaints.includes("parent") || complaints.length > 1) wanting.push(images.length === 0 ? "no_image" : listing.indecent ? "picture_taken_for_indecent" : `needs_another_picture${sent ? `: ${sent}` : ""}`);
  }
  if (complaints.includes("color") && !first(has, "color").value) {
    const colour = colourOf(product);
    if (colour) { attributes.color = [{ value: say(COLOURS[colour].name, market), standardized_values: [say(COLOURS[colour].group, market)], language_tag: LOCALES[market], marketplace_id: id }]; fixes.push("colour"); } else wanting.push("colour_unknown");
  }
  if (complaints.includes("footwear_size") && !first(has, "footwear_size").size) {
    const size = sizeOf(sizeTitle, "SHOES");
    if (size && "shoe" in size) { attributes.footwear_size = [{ size_system: "eu_footwear_size_system", size_class: "numeric", size: `numeric_${String(size.shoe).replace(".", "_point_")}`, age_group: "adult", width: "medium", gender: shoeGender(market, genderOf(product.gender, text), product.gender, size.shoe), marketplace_id: id }]; fixes.push("size"); } else wanting.push("size_unknown");
  }
  if (complaints.includes("unit_count") && !first(has, "unit_count").value) { attributes.unit_count = [{ value: 1, type: { value: say(["unità", "stück", "unité", "unidad"], market), language_tag: LOCALES[market] }, marketplace_id: id }]; fixes.push("pieces"); }
  if (complaints.includes("other")) wanting.push("other");
  return { fixes, attributes, wanting };
}

export type ShowRun = { mode: ShowMode; waiting: number; read: number; would_fix: number; sent: number; refused: number; for_a_person: number; stopped: string | null };
type Row = { market: AmazonMarket; sku: string; vendor: string | null; issue: string | null; size: string; node: string; main: string | null };

export async function showHiddenOffers(
  db: D1Like, env: { AMAZON_SP_API_SELLER_ID?: string; MARKETPLACE_AMAZON_SHOW?: string; MARKETPLACE_KILL_SWITCH?: string },
  deps: { token: () => Promise<string>; fetchImpl: typeof fetch; now: () => number; sleep: (ms: number) => Promise<void>; deadline: number; workers?: number },
): Promise<ShowRun> {
  const mode = showMode(env), started = deps.now(), { fetchImpl } = deps;
  const run: ShowRun = { mode, waiting: 0, read: 0, would_fix: 0, sent: 0, refused: 0, for_a_person: 0, stopped: null };
  if (mode === "off") return run;
  await db.prepare("DELETE FROM amazon_shown WHERE at < ?1").bind(started - 30 * DAY).run();
  // Once a week each, or sooner when a person has picked another picture since, or Amazon has another reason by now.
  const rows = (await db.prepare(
    `SELECT h.market, h.sku, l.vendor, h.issue, v.title AS size, p.node, c.main FROM amazon_hidden h JOIN amazon_listings l ON l.market = h.market AND l.sku = h.sku
       JOIN variants v ON v.sku = h.sku JOIN products p ON p.id = v.product_id LEFT JOIN product_pictures c ON c.product_id = p.id LEFT JOIN amazon_shown s ON s.market = h.market AND s.sku = h.sku
     WHERE l.want_qty > 0 AND COALESCE(l.problem, '') NOT IN ('missing', 'not_active') AND (s.at IS NULL OR s.at < ?1 OR (s.state = 'planned' AND ?2 = 'on') OR c.at > s.at OR h.since > s.at)
     GROUP BY h.market, h.sku ORDER BY l.want_qty * l.want_price DESC, h.sku, h.market`,
  ).bind(started - 7 * DAY, mode).all<Row>()).results ?? [];
  run.waiting = rows.length;
  if (rows.length === 0) return run;
  const seller = env.AMAZON_SP_API_SELLER_ID ?? "";
  if (!/^[A-Z0-9]{8,30}$/.test(seller)) throw new Error("amazon_seller_missing");
  const token = await deps.token(), until = Math.min(deps.deadline, started + RUN_MS), turn = turnstile(CALL_EVERY_MS, deps.now, deps.sleep);
  const call = async (method: "GET" | "PATCH", market: AmazonMarket, sku: string, query: string, body?: unknown): Promise<{ status: number; body: Json }> => {
    await turn();
    try {
      const response = await fetchImpl(`${API}/${encodeURIComponent(seller)}/${encodeURIComponent(sku)}?marketplaceIds=${AMAZON_EU_MARKETPLACES[market]}${query}`, { method, redirect: "manual", signal: AbortSignal.timeout(25_000), headers: { "x-amz-access-token": token, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: response.status, body: await response.json().catch(() => ({})) as Json };
    } catch { return { status: 0, body: {} }; }
  };
  const save = (r: { market: string; sku: string }, state: string, fixes: readonly string[], detail: string | null) => db.prepare(
    `INSERT INTO amazon_shown (market, sku, state, fixes, detail, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT (market, sku) DO UPDATE SET state = excluded.state, fixes = excluded.fixes, detail = excluded.detail, at = excluded.at`).bind(r.market, r.sku, state, fixes.join(","), detail, deps.now()).run();
  const read = async (market: AmazonMarket, sku: string): Promise<{ status: number; listing: Listing | null }> => {
    const { status, body } = await call("GET", market, sku, "&includedData=summaries,attributes,relationships,issues"), id = AMAZON_EU_MARKETPLACES[market];
    const summary = (Array.isArray(body.summaries) ? body.summaries as Json[] : []).find(s => s.marketplaceId === id), productType = summary?.productType;
    const parents = (Array.isArray(body.relationships) ? body.relationships as Json[] : []).flatMap(r => (Array.isArray(r.relationships) ? r.relationships as Json[] : [])).flatMap(r => (Array.isArray(r.parentSkus) ? r.parentSkus.map(String) : []));
    const issues = Array.isArray(body.issues) ? body.issues as Json[] : [];
    const missing = issues.filter(i => i.severity === "ERROR").flatMap((i): Complaint[] => (String(i.code) === "18320" ? ["no_picture"] : String(i.code) === "90220" && Array.isArray(i.attributeNames) ? i.attributeNames.filter(ours) : []));
    return { status, listing: status === 200 && typeof productType === "string" ? { productType, attributes: (body.attributes ?? {}) as Json, parents, indecent: issues.some(i => String(i.code) === "100232"), missing, visible: Array.isArray(summary?.status) && summary.status.includes("DISCOVERABLE") } : null };
  };
  /** Checked by Amazon, then sent: null when all is well, otherwise what it says. */
  const put = async (market: AmazonMarket, sku: string, productType: string, attributes: Record<string, unknown>, kind: string): Promise<string | null> => {
    const patches = asPatches(attributes), preview = await call("PATCH", market, sku, "&issueLocale=en_GB&mode=VALIDATION_PREVIEW", { productType, patches }), wrong = errorsOf(preview.body);
    if (preview.status !== 200 || wrong.length) return preview.status !== 200 ? `http_${preview.status}` : wrong.join(",");
    if (mode !== "on") return null;
    const sent = await call("PATCH", market, sku, "&issueLocale=it_IT", { productType, patches }), accepted = sent.status === 200 && sent.body.status === "ACCEPTED";
    await db.prepare("INSERT INTO amazon_writes (at, market, sku, kind, status, submission_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6)").bind(deps.now(), market, sku, kind, accepted ? "accepted" : `refused_${sent.status}`, typeof sent.body.submissionId === "string" ? sent.body.submissionId : null).run();
    return accepted ? null : `http_${sent.status}`;
  };
  const parentsDone = new Map<string, Promise<string | null>>();
  let failed = 0;

  await fewAtATime(rows.slice(0, PER_RUN), deps.workers ?? WORKERS, async r => {
    if (deps.now() >= until) { run.stopped ??= "time_over"; return false; }
    const node = JSON.parse(r.node) as { title: string; descriptionHtml?: string; psc1?: { value?: string }; color?: { reference?: { field?: { value?: string } } }; media?: { nodes?: Array<{ image?: { url?: string } }> } };
    const product: Product = { title: node.title, descriptionHtml: node.descriptionHtml ?? "", colour: node.color?.reference?.field?.value ?? null, gender: node.psc1?.value ?? null, images: (node.media?.nodes ?? []).map(n => n.image?.url ?? "").filter(Boolean), main: r.main };
    const nobody = ANIMAL_FUR.test(plain(product.descriptionHtml)) ? "animal_fur" : oldNamePutBack(r.vendor, r.market) ? "old_name_put_back" : null;
    if (nobody) { run.for_a_person++; await save(r, "for_a_person", [], nobody); return; }
    const { status, listing } = await read(r.market, r.sku);
    if (status === 404) { await save(r, "gone", [], null); return; }
    if (!listing) { if (status === 429 || ++failed >= 5) { run.stopped ??= `amazon_http_${status}`; return false; } return; }
    run.read++;
    if (listing.visible) { await save(r, "sent_before", [], null); return; }
    const complaints = [...new Set([...complaintsOf(r.issue ?? ""), ...(listing.missing ?? [])])], { fixes, attributes, wanting } = showPatches(r.market, complaints, r.size, listing, product);
    let wrong: string | null = null;
    const parent = listing.parents[0];
    if (complaints.includes("parent") && parent) {
      // The sizes are hidden with the page they hang from: its picture is put right once for all of them.
      const key = `${r.market}|${parent}`;
      if (!parentsDone.has(key)) parentsDone.set(key, read(r.market, parent).then(async p => {
        if (!p.listing) return `parent_http_${p.status}`;
        const theirs = showPatches(r.market, ["wrong_picture"], "", p.listing, product);
        return theirs.fixes.length ? put(r.market, parent, p.listing.productType, theirs.attributes, "show_parent") : theirs.wanting[0] ?? null;
      }));
      wrong = await parentsDone.get(key) as string | null;
      if (wrong === null) fixes.push("parent"); else if (/^(?:no_image|needs_another_picture|picture_taken_for_indecent|already_there)\b/.test(wrong)) { wanting.push(wrong); wrong = null; }
    }
    if (wrong === null && Object.keys(attributes).length > 0) wrong = await put(r.market, r.sku, listing.productType, attributes, `show_${fixes.filter(f => f !== "parent").join("_")}`);
    if (wrong !== null) {
      if (/http_(?:0|429|5\d\d)$/.test(wrong)) { if (wrong.endsWith("429") || ++failed >= 5) { run.stopped ??= `amazon_${wrong}`; return false; } return; }
      run.refused++; await save(r, "refused", fixes, wrong.slice(0, 120)); return;
    }
    if (fixes.length === 0 && wanting.length > 0 && wanting.every(x => x === ALREADY_THERE)) { await save(r, "sent_before", [], null); return; }
    if (fixes.length === 0) { run.for_a_person++; await save(r, "for_a_person", [], ([...new Set(wanting)].join(",") || "nothing_to_send").slice(0, 200)); return; }
    if (mode === "on") run.sent++; else run.would_fix++;
    await save(r, mode === "on" ? "sent" : "planned", fixes, [...new Set(wanting)].join(",") || null);
  });
  return run;
}
