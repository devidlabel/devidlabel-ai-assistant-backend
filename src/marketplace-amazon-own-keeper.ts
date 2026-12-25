import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces.js";
import { OWN, ownPageWords, recordPageWrite, sendPage, type PageCall } from "./marketplace-amazon-own-pages.js";
import { firstColour } from "./marketplace-amazon-page-words.js";
import { AMAZON_MARKETS, type AmazonMarket } from "./marketplace-amazon-rules.js";
import { effectiveMode, parseCutoverConfig, type CutoverEnv } from "./marketplace-cutover.js";
import { syncAlerts, type D1Like } from "./marketplace-engine-store.js";
import { fewAtATime, turnstile } from "./marketplace-parallel.js";

/**
 * Keeps the pages of our own brand saying what the shop says, in the words and sizes of each country
 * (marketplace-amazon-own-pages.ts holds the words and writes them when a person asks).
 *
 * Every offer on sale is read once, and put right where the size or the colour is another one or, abroad, where the title
 * is not ours. Afterwards a page changes only when the shop changes the article. Where somebody else writes over our words
 * (Channable feeds the same offers until it is switched off) they are not sent again: two writers would go on for ever.
 * The first hundred go out alone; the others follow once those are still on sale, and all of it stops if they are not.
 *
 * MARKETPLACE_AMAZON_OWN_PAGES: off | plan (reads, and has Amazon check each page; nothing is changed) | on.
 */
export type OwnMode = "off" | "plan" | "on";
export type OwnEnv = CutoverEnv & { AMAZON_SP_API_SELLER_ID?: string; MARKETPLACE_AMAZON_OWN_PAGES?: string };
export function ownPagesMode(env: OwnEnv): OwnMode {
  const value = String(env.MARKETPLACE_AMAZON_OWN_PAGES ?? "").trim().toLowerCase();
  if (value !== "plan" && value !== "on") return "off";
  return value === "on" && String(env.MARKETPLACE_KILL_SWITCH ?? "").trim().toLowerCase() === "true" ? "plan" : value;
}

const API = "https://sellingpartnerapi-eu.amazon.com/listings/2021-08-01/items";
const RUN_MS = 90_000, PER_RUN = 160, WORKERS = 4, CALL_EVERY_MS = 250, TOO_FAST_MS = 1500, HOUR = 3_600_000, DAY = 24 * HOUR;
/** Looked at once more the day after it was sent, then every two weeks. */
const LOOK_AFTER = DAY, LOOK_AGAIN = 14 * DAY;
const FIRST = 100, FOR_EACH_WELL = 10, SETTLES_IN = 3 * HOUR;
type Json = Record<string, unknown>;

const first = (attributes: Json, key: string): Json => { const v = attributes[key]; return Array.isArray(v) && v[0] && typeof v[0] === "object" ? v[0] as Json : {}; };
const text = (attributes: Json, key: string): string => { const v = first(attributes, key).value; return typeof v === "string" ? v.trim() : ""; };
const sizeOn = (attributes: Json, key: string): string => { const s = first(attributes, key); return [s.size, s.waist_size, s.inseam_size].filter(x => typeof x === "string").join("/"); };
/** What makes a buyer order the wrong thing. In Italy the titles are ours already, whoever wrote them. */
export function wrongOn(market: AmazonMarket, ours: Json, theirs: Json): string[] {
  const wrong: string[] = [], abroad = market !== "IT", key = Object.keys(ours).find(k => /_size$/.test(k)), colour = text(theirs, "color");
  if (key) { const size = sizeOn(theirs, key); if (size ? size !== sizeOn(ours, key) : abroad) wrong.push("size"); }
  if (abroad ? colour !== text(ours, "color") : colour !== "" && firstColour(colour) !== firstColour(text(ours, "color"))) wrong.push("colour");
  if (abroad && text(theirs, "item_name") !== text(ours, "item_name")) wrong.push("title");
  return wrong;
}
/** The same words, whatever marks Amazon has put beside them. */
const readable = (value: unknown): string => JSON.stringify((Array.isArray(value) ? value : [value]).map(v => (v && typeof v === "object" ? Object.fromEntries(Object.entries(v as Json).filter(([k]) => k !== "marketplace_id" && k !== "language_tag").sort(([a], [b]) => (a < b ? -1 : 1))) : v)));
const digest = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].slice(0, 12).map(b => b.toString(16).padStart(2, "0")).join("");

type State = "right" | "planned" | "sent" | "refused" | "skipped" | "rewritten" | "gone";
type Row = { market: AmazonMarket; sku: string; state: State | null; shop: string | null; at: number | null; fetched_at: number; look: number };
export type OwnRun = { mode: OwnMode; waiting: number; read: number; right: number; would_fix: number; sent: number; refused: number; skipped: number; rewritten: number; held: boolean; stopped: string | null };

export async function keepOwnPages(
  db: D1Like, env: OwnEnv,
  deps: { token: () => Promise<string>; fetchImpl: typeof fetch; now: () => number; sleep: (ms: number) => Promise<void>; deadline: number; workers?: number },
): Promise<OwnRun> {
  const mode = ownPagesMode(env), started = deps.now();
  const run: OwnRun = { mode, waiting: 0, read: 0, right: 0, would_fix: 0, sent: 0, refused: 0, skipped: 0, rewritten: 0, held: false, stopped: null };
  if (mode === "off") return run;
  const config = parseCutoverConfig(env), alone = AMAZON_MARKETS.filter(market => ["CANARY", "LIVE"].includes(effectiveMode(config, { provider: "amazon", market, flow: "catalog" }).effective_mode));
  const rows = (await db.prepare(
    `SELECT l.market, l.sku, o.state, o.shop, o.at, p.fetched_at,
       (o.sku IS NULL OR (o.state = 'planned' AND ?2 = 'on') OR o.looked_at < ?3 OR (o.state = 'sent' AND o.looked_at <= o.at AND o.at < ?4) OR (o.state = 'rewritten' AND l.market IN (SELECT value FROM json_each(?5)))) AS look
     FROM amazon_listings l JOIN variants v ON v.sku = l.sku JOIN products p ON p.id = v.product_id LEFT JOIN amazon_own_pages o ON o.market = l.market AND o.sku = l.sku
     WHERE l.market IN ('IT', 'DE', 'FR', 'ES') AND p.vendor = ?1 AND LOWER(l.status) = 'active' AND v.qty > 0 AND (look OR p.fetched_at <> o.fetched_at)
     GROUP BY l.market, l.sku ORDER BY look DESC, o.sku IS NOT NULL, l.market = 'IT', v.product_id, l.market, v.position`,
  ).bind(OWN, mode, started - LOOK_AGAIN, started - LOOK_AFTER, JSON.stringify(alone)).all<Row>()).results ?? [];
  // What a page is made of. Most of the time the shop only sold a piece: then the date moves and Amazon is not asked.
  const shops = new Map<string, string>();
  if (rows.length > 0) for (const r of (await db.prepare(
    `SELECT v.sku, json_array(p.title, p.product_type, json_extract(p.node, '$.descriptionHtml'), json_extract(p.node, '$.psc1.value'), json_extract(p.node, '$.model.value'), json_extract(p.node, '$.color.reference.field.value'), v.title, (SELECT f.composition FROM product_facts f WHERE f.sku = v.sku)) AS shop
     FROM variants v JOIN products p ON p.id = v.product_id WHERE v.sku IN (SELECT value FROM json_each(?1)) GROUP BY v.sku`,
  ).bind(JSON.stringify([...new Set(rows.map(r => r.sku))])).all<{ sku: string; shop: string }>()).results ?? []) shops.set(r.sku, await digest(r.shop));
  const same = rows.filter(r => !r.look && r.shop === shops.get(r.sku));
  if (same.length > 0) await db.prepare(
    `UPDATE amazon_own_pages SET fetched_at = (SELECT json_extract(value, '$.fetched_at') FROM json_each(?1) WHERE json_extract(value, '$.market') = amazon_own_pages.market AND json_extract(value, '$.sku') = amazon_own_pages.sku)
     WHERE EXISTS (SELECT 1 FROM json_each(?1) WHERE json_extract(value, '$.market') = amazon_own_pages.market AND json_extract(value, '$.sku') = amazon_own_pages.sku)`,
  ).bind(JSON.stringify(same.map(({ market, sku, fetched_at }) => ({ market, sku, fetched_at })))).run();
  const due = rows.filter(r => r.look || r.shop !== shops.get(r.sku));
  run.waiting = due.length;

  // How the ones sent so far are doing decides how many more may go.
  const lately = await db.prepare(
    `SELECT COALESCE(SUM(o.at >= ?1), 0) AS fresh, COALESCE(SUM(o.at < ?1), 0) AS settled, COALESCE(SUM(o.at < ?1 AND o.at > ?2 AND COALESCE(l.problem, '') IN ('not_active', 'missing')), 0) AS lost
     FROM amazon_own_pages o JOIN amazon_listings l ON l.market = o.market AND l.sku = o.sku WHERE o.state = 'sent' AND l.want_qty > 0`,
  ).bind(started - SETTLES_IN, started - 3 * DAY).first<{ fresh: number; settled: number; lost: number }>() ?? { fresh: 0, settled: 0, lost: 0 };
  run.held = lately.lost >= 5 && lately.lost * 20 > lately.settled;
  let room = mode !== "on" ? Infinity : run.held ? 0 : Math.max(0, FIRST + FOR_EACH_WELL * (lately.settled - lately.lost) - lately.fresh);

  const batch = due.slice(0, Math.min(PER_RUN, room));
  if (batch.length > 0) {
    const seller = env.AMAZON_SP_API_SELLER_ID ?? "";
    if (!/^[A-Z0-9]{8,30}$/.test(seller)) throw new Error("amazon_seller_missing");
    const words = new Map<AmazonMarket, Awaited<ReturnType<typeof ownPageWords>>>();
    for (const market of AMAZON_MARKETS) { const skus = batch.filter(r => r.market === market).map(r => r.sku); if (skus.length > 0) words.set(market, await ownPageWords(db, market, skus)); }
    const token = await deps.token(), until = Math.min(deps.deadline, started + RUN_MS), turn = turnstile(CALL_EVERY_MS, deps.now, deps.sleep);
    const call: PageCall = { seller, token, fetchImpl: deps.fetchImpl, wait: async n => { if (n) await deps.sleep(TOO_FAST_MS * n); await turn(); } };
    const save = (r: Row, state: State, fixes: readonly string[] = [], detail: string | null = null, at = deps.now()) => db.prepare(
      `INSERT INTO amazon_own_pages (market, sku, state, shop, fixes, detail, at, looked_at, fetched_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
       ON CONFLICT (market, sku) DO UPDATE SET state = excluded.state, shop = excluded.shop, fixes = excluded.fixes, detail = excluded.detail, at = excluded.at, looked_at = excluded.looked_at, fetched_at = excluded.fetched_at`,
    ).bind(r.market, r.sku, state, shops.get(r.sku) ?? "", fixes.join(","), detail, at, Math.max(at, deps.now()), r.fetched_at).run();
    let lost = 0;
    const slow = (status: number) => status === 0 || status === 429 || status >= 500;
    /** Amazon cannot answer now: the page stays due. False ends the round. */
    const later = (status: number): boolean | void => { if (status === 429 || ++lost >= 5) { run.stopped ??= `amazon_http_${status}`; return false; } };
    await fewAtATime(batch, deps.workers ?? WORKERS, async r => {
      if (deps.now() >= until) { run.stopped ??= "time_over"; return false; }
      const made = words.get(r.market), item = made?.items.find(i => i.sku === r.sku);
      if (!item) { run.skipped++; await save(r, "skipped", [], made?.refused[r.sku] ?? "no_words"); return; }
      await turn();
      let status = 0, body: Json = {};
      try {
        const response = await deps.fetchImpl(`${API}/${encodeURIComponent(seller)}/${encodeURIComponent(r.sku)}?marketplaceIds=${AMAZON_EU_MARKETPLACES[r.market]}&includedData=attributes`, { headers: { "x-amz-access-token": token, Accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(20_000) });
        status = response.status;
        body = await response.json() as Json;
      } catch { /* the status says enough */ }
      if (status === 404) { await save(r, "gone"); return; }
      if (status !== 200) return later(status);
      run.read++;
      const theirs = (body.attributes ?? {}) as Json, wrong = wrongOn(r.market, item.attributes, theirs), changed = r.state === "planned" || r.state === "refused" || (r.state !== null && r.shop !== shops.get(r.sku)); // told already, never written
      if (wrong.length > 0 && !alone.includes(r.market) && (r.state === "rewritten" || (r.state === "sent" && !changed))) { run.rewritten++; await save(r, "rewritten", wrong); return; }
      const other = changed ? Object.keys(item.attributes).filter(k => readable(item.attributes[k]) !== readable(theirs[k])) : [];
      if (wrong.length + other.length === 0) { run.right++; await save(r, r.state === "sent" ? "sent" : "right", [], null, r.state === "sent" && r.at ? r.at : undefined); return; }
      const fixes = wrong.length > 0 ? wrong : ["text"], checked = await sendPage(call, r.market, item, false);
      if (!checked.ok) { if (slow(checked.status)) return later(checked.status); run.refused++; await save(r, "refused", fixes, checked.detail); return; }
      if (mode !== "on") { run.would_fix++; await save(r, "planned", fixes); return; }
      const sent = await sendPage(call, r.market, item, true);
      await recordPageWrite(db, deps.now(), r.market, r.sku, sent);
      if (!sent.ok) { if (slow(sent.status)) return later(sent.status); run.refused++; await save(r, "refused", fixes, sent.detail); return; }
      run.sent++; await save(r, "sent", fixes);
    });
  }

  const seen = (await db.prepare("SELECT o.market, o.state, COUNT(*) AS n FROM amazon_own_pages o JOIN amazon_listings l ON l.market = o.market AND l.sku = o.sku WHERE LOWER(l.status) = 'active' AND l.want_qty > 0 GROUP BY o.market, o.state").all<{ market: string; state: State; n: number }>()).results ?? [];
  const total = (state: State) => seen.filter(s => s.state === state).reduce((n, s) => n + s.n, 0), planned = seen.filter(s => s.state === "planned"), refused = total("refused"), rewritten = total("rewritten");
  const title = run.held ? `Pagine Amazon del nostro marchio: invii fermati, ${lately.lost} offerte su ${lately.settled} uscite dalla vendita dopo la correzione`
    : planned.length > 0 ? `Pagine Amazon del nostro marchio da correggere: ${total("planned")} (${planned.map(s => `${s.market} ${s.n}`).join(", ")})`
    : refused + rewritten > 0 ? `Pagine Amazon del nostro marchio: ${refused} correzioni non accettate, ${rewritten} riscritte da un altro programma` : null;
  await syncAlerts(db, ["amazon_own_pages"], title ? [{ key: "amazon_own_pages", kind: "amazon_own_pages", severity: run.held ? "high" : "medium", title, detail: { states: seen, lately } }] : [], started);
  return run;
}
