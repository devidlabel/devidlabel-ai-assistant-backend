import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces.js";
import { OWN, ownPageWords, recordPageWrite, sendPage, type OwnWords, type PageCall } from "./marketplace-amazon-own-pages.js";
import { askPages, readSize, sizesApart } from "./marketplace-amazon-page-check.js";
import type { PageItem } from "./marketplace-amazon-page.js";
import { COLOURS, firstColour, say, SHADES, shadeOf, type ColourName, type Words } from "./marketplace-amazon-page-words.js";
import { AMAZON_MARKETS, type AmazonMarket } from "./marketplace-amazon-rules.js";
import { effectiveMode, parseCutoverConfig, type CutoverEnv } from "./marketplace-cutover.js";
import { syncAlerts, type D1Like } from "./marketplace-engine-store.js";
import { fewAtATime, turnstile } from "./marketplace-parallel.js";

/**
 * Keeps the name, colour and size on the pages of our own brand as the shop has them, in the words and sizes of each
 * country (marketplace-amazon-own-pages.ts holds the words and writes them when a person asks).
 *
 * Every page is looked at as its buyers see it. Where one size of a product shows another size or another colour, all its
 * sizes are put right together: one family, one name. After that a page changes only when what we would write about it
 * does. The first hundred go out by themselves and are read again every few hours: for each one seen as written, ten more
 * may be on their way. All of it stops if written offers drop out of sale, or if too many pages stay as they were after a
 * day. Such a page is left alone while somebody else feeds the same offers (Channable, until it is switched off): two
 * writers would go on for ever.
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

const RUN_MS = 90_000, CHUNK = 80, PER_CALL = 20, PAGES_EVERY_MS = 1000, WORKERS = 4, CALL_EVERY_MS = 250, TOO_FAST_MS = 1500, HOUR = 3_600_000, DAY = 24 * HOUR;
/** A written page is read again after a few hours; still not as written after a day, it stayed as it was. A refused one is tried again after a day, every page once a week. */
const SETTLES_IN = 3 * HOUR, GIVE_UP = DAY, LOOK_AGAIN = 7 * DAY;
const FIRST = 100, FOR_EACH_SEEN = 10, READ_AGAIN = 200;
type Json = Record<string, unknown>;
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((x): x is Json => x !== null && typeof x === "object") : []);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

// ---- what a page says ---------------------------------------------------------------------------------------------------
export type Seen = { title: string | null; size: string | null; colour: string | null };
const MIXED = /multi ?colou?r|mehrfarbig|\bbunt\b/i;
const NAMED: ReadonlyArray<readonly [Words, ColourName]> = [...Object.entries(COLOURS).map(([colour, { name }]) => [name, colour as ColourName] as const), ...SHADES.map(([, name, colour]) => [name, colour] as const)];
/** The plain colours a word can stand for in one country: "Graublau" is grey and blue, "Cremeweiß" beige and white. Empty for a word we do not know. */
export function coloursNamed(words: string, market: AmazonMarket): Set<ColourName> {
  const said = words.toLowerCase(), found = new Set<ColourName>();
  for (const [names, colour] of NAMED) { const name = say(names, market).toLowerCase(); if (name.length > 3 ? said.includes(name) : said.split(/[^\p{L}]+/u).includes(name)) found.add(colour); }
  const first = market === "IT" ? firstColour(words) : null; // the list of words is an Italian one
  return first ? found.add(first) : found;
}
/** Two people may call one garment by either. */
const EITHER: ReadonlyArray<readonly [ColourName, ColourName]> = [["light_blue", "blue"], ["burgundy", "red"], ["beige", "brown"], ["beige", "white"], ["turquoise", "blue"], ["turquoise", "light_blue"], ["turquoise", "green"], ["grey", "silver"]];
const alike = (a: ColourName, b: ColourName) => a === b || EITHER.some(pair => pair.includes(a) && pair.includes(b));

/** What on the page would make a buyer order something else. `size` as the shop writes it. */
export function wrongOn(market: AmazonMarket, size: string, item: PageItem, page: Seen): string[] {
  const wrong: string[] = [], shoes = /SHOES|SANDAL|BOOT|SLIPPER/.test(item.productType), ours = readSize(size), theirs = readSize(page.size);
  const key = Object.keys(item.attributes).find(k => /_size$/.test(k)), local = /^numeric_(\d+)$/.exec(String((key && list(item.attributes[key])[0]?.size) ?? "")); // the country's own number
  if (ours && !("one" in ours)) {
    if (!theirs) { if (!page.size && !shoes) wrong.push("size"); }
    else if (local && !shoes && "number" in theirs ? theirs.number !== Number(local[1]) : sizesApart(ours, theirs, shoes)) wrong.push("size");
  }
  const mine = text(list(item.attributes.color)[0]?.value) ?? "", plain = coloursNamed(mine, market), shade = shadeOf(item.sku)?.colour;
  if (shade) plain.add(shade);
  if (!plain.has("multi") && MIXED.test(`${page.colour ?? ""} ${page.title ?? ""}`)) wrong.push("colour");
  else if (page.colour && page.colour.toLowerCase() !== mine.toLowerCase()) {
    const said = coloursNamed(page.colour, market);
    // A word nobody taught us proves nothing abroad; in Italy every page of ours was written by us, in words we know.
    if (said.size === 0 ? market === "IT" : ![...said].some(a => [...plain].some(b => alike(a, b)))) wrong.push("colour");
  }
  return wrong;
}

export type Written = { fixes: string | null; detail: string | null; at: number | null };
/** What reading a written page says: it shows it, not yet, or after a day it is as it was. "seen": a wrong size or colour now gone. */
export function readAgain(sent: Written, wrong: readonly string[], now: number): { state: "sent" | "unchanged"; detail: string | null; fixes: string[] } {
  const fixes = (sent.fixes ?? "").split(",").filter(Boolean);
  if (wrong.length === 0) return { state: "sent", detail: sent.detail === "seen" || fixes.includes("size") || fixes.includes("colour") ? "seen" : null, fixes };
  if (now - (sent.at ?? 0) < GIVE_UP) return { state: "sent", detail: "not_yet", fixes };
  return { state: "unchanged", detail: null, fixes: [...wrong] };
}

// ---- the round --------------------------------------------------------------------------------------------------------------
const digest = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].slice(0, 12).map(b => b.toString(16).padStart(2, "0")).join("");
type State = "right" | "planned" | "sent" | "refused" | "skipped" | "unchanged";
type Row = Written & { market: AmazonMarket; sku: string; asin: string | null; size: string; product_id: string; state: State | null; shop: string | null; words: string | null; seen_fetch: number | null; fetched_at: number; look: number };
type Again = Written & { market: AmazonMarket; sku: string; asin: string | null; size: string; state: "sent" | "unchanged"; at: number };
export type OwnRun = { mode: OwnMode; waiting: number; read: number; right: number; would_fix: number; sent: number; seen: number; refused: number; skipped: number; unchanged: number; held: boolean; stopped: string | null };
type Deps = { token: () => Promise<string>; fetchImpl: typeof fetch; now: () => number; sleep: (ms: number) => Promise<void>; deadline: number; workers?: number };

export async function keepOwnPages(db: D1Like, env: OwnEnv, deps: Deps): Promise<OwnRun> {
  const mode = ownPagesMode(env), started = deps.now(), until = Math.min(deps.deadline, started + RUN_MS);
  const run: OwnRun = { mode, waiting: 0, read: 0, right: 0, would_fix: 0, sent: 0, seen: 0, refused: 0, skipped: 0, unchanged: 0, held: false, stopped: null };
  if (mode === "off") return run;
  const config = parseCutoverConfig(env), alone = new Set(AMAZON_MARKETS.filter(market => ["CANARY", "LIVE"].includes(effectiveMode(config, { provider: "amazon", market, flow: "catalog" }).effective_mode)));
  const seller = env.AMAZON_SP_API_SELLER_ID ?? "", turn = turnstile(CALL_EVERY_MS, deps.now, deps.sleep), slowly = turnstile(PAGES_EVERY_MS, deps.now, deps.sleep);
  let session = "";
  const token = async () => {
    if (!/^[A-Z0-9]{8,30}$/.test(seller)) throw new Error("amazon_seller_missing");
    return session ||= await deps.token();
  };
  /** The pages of these articles as their buyers see them, by ASIN. When Amazon cannot answer, the round stops. */
  const look = async (market: AmazonMarket, rows: ReadonlyArray<{ asin: string | null }>) => {
    const pages = new Map<string, Seen>(), asins = [...new Set(rows.map(r => r.asin).filter((a): a is string => !!a))];
    for (let i = 0; i < asins.length; i += PER_CALL) {
      await slowly();
      const { status, items } = await askPages(deps, await token(), market, asins.slice(i, i + PER_CALL), until);
      if (!items) { run.stopped = `amazon_http_${status}`; break; }
      for (const item of items) { const s = list(item.summaries).find(x => x.marketplaceId === AMAZON_EU_MARKETPLACES[market]); if (s) pages.set(String(item.asin), { title: text(s.itemName), size: text(s.size), colour: text(s.color) }); }
    }
    return pages;
  };

  // The pages we wrote are read again: every few hours until they show it, and what stayed as it was once a day for a week.
  const stayed = new Set<string>();
  const written = (await db.prepare(
    `SELECT o.market, o.sku, o.state, o.fixes, o.detail, o.at, COALESCE(l.asin, c.asin) AS asin, v.title AS size
     FROM amazon_own_brand o JOIN amazon_listings l ON l.market = o.market AND l.sku = o.sku JOIN variants v ON v.sku = o.sku
       LEFT JOIN (SELECT sku, MAX(asin) AS asin FROM amazon_page_check GROUP BY sku) c ON c.sku = o.sku
     WHERE (o.state = 'sent' AND o.looked_at < ?1 AND (o.detail = 'not_yet' OR (o.detail IS NULL AND o.looked_at <= o.at)))
       OR (o.state = 'unchanged' AND o.looked_at < ?2 AND o.at > ?3)
     GROUP BY o.market, o.sku ORDER BY o.looked_at, o.market, o.sku LIMIT ?4`,
  ).bind(started - SETTLES_IN, started - GIVE_UP, started - LOOK_AGAIN, READ_AGAIN).all<Again>()).results ?? [];
  for (const market of new Set(written.map(r => r.market))) {
    if (run.stopped || deps.now() >= until) break;
    const rows = written.filter(r => r.market === market), made = await ownPageWords(db, market, rows.map(r => r.sku)), pages = await look(market, rows);
    if (run.stopped) break;
    for (const r of rows) {
      const item = made.items.find(i => i.sku === r.sku), page = r.asin ? pages.get(r.asin) : undefined, now = deps.now();
      // Nothing to read today (no page, or no words of ours for it): asked again for a day.
      const said = item && page ? readAgain(r, wrongOn(market, r.size, item, page), now)
        : { state: r.state, detail: r.state === "sent" && now - r.at < GIVE_UP ? "not_yet" : null, fixes: (r.fixes ?? "").split(",").filter(Boolean) };
      if (said.detail === "seen") run.seen++;
      if (said.state === "unchanged") stayed.add(`${market} ${r.sku}`);
      await db.prepare("UPDATE amazon_own_brand SET state = ?3, detail = ?4, fixes = ?5, looked_at = ?6 WHERE market = ?1 AND sku = ?2").bind(market, r.sku, said.state, said.detail, said.fixes.join(","), now).run();
    }
  }

  // France does not tell which page an offer is on: the one it was found on elsewhere.
  const rows = (await db.prepare(
    `SELECT l.market, l.sku, COALESCE(l.asin, c.asin) AS asin, v.title AS size, v.product_id, o.state, o.shop, o.words, o.fixes, o.detail, o.at, o.fetched_at AS seen_fetch, p.fetched_at,
       (o.sku IS NULL OR (o.state = 'planned' AND ?2 = 'on') OR o.looked_at < ?3 OR (o.state = 'refused' AND o.looked_at < ?4)) AS look
     FROM amazon_listings l JOIN variants v ON v.sku = l.sku JOIN products p ON p.id = v.product_id LEFT JOIN amazon_own_brand o ON o.market = l.market AND o.sku = l.sku
       LEFT JOIN (SELECT sku, MAX(asin) AS asin FROM amazon_page_check GROUP BY sku) c ON c.sku = l.sku
     WHERE l.market IN ('IT', 'DE', 'FR', 'ES') AND p.vendor = ?1 AND LOWER(l.status) = 'active' AND v.qty > 0
     GROUP BY l.market, l.sku ORDER BY l.market = 'IT', l.market, v.product_id, v.position`,
  ).bind(OWN, mode, started - LOOK_AGAIN, started - GIVE_UP).all<Row>()).results ?? [];

  // What the shop says of an article. Most of the time it only sold a piece: then the date moves and Amazon is not asked.
  const shops = new Map<string, string>(), told = async (skus: readonly string[]) => {
    const missing = [...new Set(skus)].filter(s => !shops.has(s));
    if (missing.length > 0) for (const r of (await db.prepare(
      `SELECT v.sku, json_array(p.title, p.product_type, json_extract(p.node, '$.descriptionHtml'), json_extract(p.node, '$.psc1.value'), json_extract(p.node, '$.model.value'), json_extract(p.node, '$.color.reference.field.value'), v.title, (SELECT f.composition FROM product_facts f WHERE f.sku = v.sku)) AS shop
       FROM variants v JOIN products p ON p.id = v.product_id WHERE v.sku IN (SELECT value FROM json_each(?1)) GROUP BY v.sku`,
    ).bind(JSON.stringify(missing)).all<{ sku: string; shop: string }>()).results ?? []) shops.set(r.sku, await digest(r.shop));
  };
  const moved = rows.filter(r => !r.look && r.fetched_at !== r.seen_fetch);
  await told(moved.map(r => r.sku));
  const same = moved.filter(r => r.shop === shops.get(r.sku)), changed = new Set(moved.filter(r => r.shop !== shops.get(r.sku)));
  if (same.length > 0) await db.prepare(
    `UPDATE amazon_own_brand SET fetched_at = (SELECT json_extract(value, '$.fetched_at') FROM json_each(?1) WHERE json_extract(value, '$.market') = amazon_own_brand.market AND json_extract(value, '$.sku') = amazon_own_brand.sku)
     WHERE EXISTS (SELECT 1 FROM json_each(?1) WHERE json_extract(value, '$.market') = amazon_own_brand.market AND json_extract(value, '$.sku') = amazon_own_brand.sku)`,
  ).bind(JSON.stringify(same.map(({ market, sku, fetched_at }) => ({ market, sku, fetched_at })))).run();
  // One product in one country goes together.
  const families = new Map<string, Row[]>();
  for (const r of rows) { const key = `${r.market} ${r.product_id}`, family = families.get(key); if (family) family.push(r); else families.set(key, [r]); }
  const due = [...families.values()].filter(f => f.some(r => r.look || changed.has(r)));
  run.waiting = due.reduce((n, f) => n + f.length, 0);

  // How the ones sent so far are doing decides how many more may go.
  const lately = await db.prepare(
    `SELECT COALESCE(SUM(o.state = 'sent' AND (o.detail = 'not_yet' OR (o.detail IS NULL AND o.looked_at <= o.at))), 0) AS pending,
       COALESCE(SUM(o.state = 'sent' AND o.detail = 'seen'), 0) AS seen, COALESCE(SUM(o.state = 'unchanged' AND o.at > ?3), 0) AS stuck,
       COALESCE(SUM(o.at < ?1), 0) AS settled, COALESCE(SUM(o.at < ?1 AND o.at > ?2 AND COALESCE(l.problem, '') IN ('not_active', 'missing')), 0) AS lost
     FROM amazon_own_brand o JOIN amazon_listings l ON l.market = o.market AND l.sku = o.sku WHERE o.state IN ('sent', 'unchanged') AND l.want_qty > 0`,
  ).bind(started - SETTLES_IN, started - 3 * DAY, started - LOOK_AGAIN).first<{ pending: number; seen: number; stuck: number; settled: number; lost: number }>() ?? { pending: 0, seen: 0, stuck: 0, settled: 0, lost: 0 };
  // Out of sale, or (more than one in four) as they were after a day: somebody has to see why before more go.
  const gone = lately.lost >= 5 && lately.lost * 20 > lately.settled, stuck = lately.stuck >= 5 && lately.stuck * 3 > lately.seen;
  run.held = gone || stuck;
  let room = mode !== "on" ? Infinity : run.held ? 0 : Math.max(0, FIRST + FOR_EACH_SEEN * Math.max(0, lately.seen - lately.lost) - lately.pending);

  if (due.length > 0 && room > 0) {
    const call: PageCall = { seller, token: await token(), fetchImpl: deps.fetchImpl, wait: async n => { if (n) await deps.sleep(TOO_FAST_MS * n); await turn(); } };
    const save = (r: Row, state: State, more: { fixes?: readonly string[]; detail?: string | null; words?: string; at?: number } = {}) => { const now = deps.now(), at = more.at ?? now; return db.prepare(
      `INSERT INTO amazon_own_brand (market, sku, state, shop, words, fixes, detail, at, looked_at, fetched_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
       ON CONFLICT (market, sku) DO UPDATE SET state = excluded.state, shop = excluded.shop, words = excluded.words, fixes = excluded.fixes, detail = excluded.detail, at = excluded.at, looked_at = excluded.looked_at, fetched_at = excluded.fetched_at`,
    ).bind(r.market, r.sku, state, shops.get(r.sku) ?? "", more.words ?? "", (more.fixes ?? []).join(","), more.detail ?? null, at, Math.max(at, now), r.fetched_at).run(); };
    let lost = 0;
    const later = (status: number): boolean | void => { if (status === 429 || ++lost >= 5) { run.stopped ??= `amazon_http_${status}`; return false; } }; // Amazon cannot answer now: the page stays due
    while (due.length > 0 && room > 0 && !run.stopped) {
      if (deps.now() >= until) { run.stopped = "time_over"; break; }
      const market = due[0][0].market, chunk: Row[][] = [];
      for (let n = 0; due[0]?.[0].market === market && (n === 0 || n + due[0].length <= Math.min(CHUNK, room)); n += chunk[chunk.length - 1].length) chunk.push(due.shift() as Row[]);
      const all = chunk.flat(), made: OwnWords = await ownPageWords(db, market, all.map(r => r.sku));
      await told(all.map(r => r.sku));
      const pages = await look(market, all);
      if (run.stopped) break;
      const send: Array<{ r: Row; item: PageItem; words: string; fixes: string[] }> = [];
      for (const family of chunk) {
        const looked = await Promise.all(family.map(async r => { const item = made.items.find(i => i.sku === r.sku), page = r.asin ? pages.get(r.asin) : undefined; return { r, item, page, words: item ? await digest(JSON.stringify(item.attributes)) : "", wrong: item && page ? wrongOn(market, r.size, item, page) : [] }; }));
        const together = looked.some(x => x.wrong.length > 0);
        for (const { r, item, page, words, wrong } of looked) {
          if (!item || !page) { run.skipped++; await save(r, "skipped", { detail: item ? "no_page" : made.refused[r.sku] ?? "no_words" }); continue; }
          run.read++;
          const news = r.state !== null && r.words !== "" && r.words !== words && r.shop !== shops.get(r.sku), owed = r.state === "planned" || r.state === "refused"; // told already, never written
          if ((r.state === "sent" || r.state === "unchanged") && !news && (wrong.length === 0 || r.state === "sent" || !alone.has(market))) {
            const said = readAgain(r, wrong, deps.now());
            if (wrong.length === 0) run.right++; else if (said.state === "unchanged") stayed.add(`${market} ${r.sku}`);
            await save(r, said.state, { fixes: said.fixes, detail: said.detail, words, at: r.at ?? undefined });
            continue;
          }
          if (wrong.length > 0 || together || news || owed) send.push({ r, item, words, fixes: wrong.length > 0 ? wrong : together ? ["family"] : ["text"] });
          else { run.right++; await save(r, "right", { words }); }
        }
      }
      await fewAtATime(send, deps.workers ?? WORKERS, async ({ r, item, words, fixes }) => {
        if (deps.now() >= Math.min(until + 60_000, deps.deadline + 30_000)) { run.stopped ??= "time_over"; return false; } // what was looked at is finished, if it can be
        const slow = (status: number) => status === 0 || status === 429 || status >= 500, checked = await sendPage(call, market, item, false);
        if (!checked.ok) { if (slow(checked.status)) return later(checked.status); run.refused++; await save(r, "refused", { fixes, detail: checked.detail, words }); return; }
        if (mode !== "on") { run.would_fix++; await save(r, "planned", { fixes, words }); return; }
        const sent = await sendPage(call, market, item, true);
        await recordPageWrite(db, deps.now(), market, r.sku, sent);
        if (!sent.ok) { if (slow(sent.status)) return later(sent.status); run.refused++; await save(r, "refused", { fixes, detail: sent.detail, words }); return; }
        run.sent++; room--; await save(r, "sent", { fixes, words });
      });
    }
  }

  run.unchanged = stayed.size;
  const seen = (await db.prepare("SELECT o.market, o.state, COUNT(*) AS n FROM amazon_own_brand o JOIN amazon_listings l ON l.market = o.market AND l.sku = o.sku WHERE LOWER(l.status) = 'active' AND l.want_qty > 0 GROUP BY o.market, o.state").all<{ market: string; state: State; n: number }>()).results ?? [];
  const total = (state: State) => seen.filter(s => s.state === state).reduce((n, s) => n + s.n, 0), planned = seen.filter(s => s.state === "planned"), refused = total("refused"), unchanged = total("unchanged");
  const title = gone ? `Pagine Amazon del nostro marchio: invii fermati, ${lately.lost} offerte su ${lately.settled} uscite dalla vendita dopo la correzione`
    : stuck ? `Pagine Amazon del nostro marchio: invii fermati, ${lately.stuck} pagine rimaste com'erano dopo la correzione e ${lately.seen} corrette`
    : planned.length > 0 ? `Pagine Amazon del nostro marchio da correggere: ${total("planned")} (${planned.map(s => `${s.market} ${s.n}`).join(", ")})`
    : refused + unchanged > 0 ? `Pagine Amazon del nostro marchio: ${refused} correzioni non accettate, ${unchanged} pagine rimaste com'erano` : null;
  await syncAlerts(db, ["amazon_own_pages"], title ? [{ key: "amazon_own_pages", kind: "amazon_own_pages", severity: run.held ? "high" : "medium", title, detail: { states: seen, lately } }] : [], started);
  return run;
}
