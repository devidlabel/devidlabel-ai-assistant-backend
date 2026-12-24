import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces.js";
import { askPages, readSize, sizesApart, type PageDeps } from "./marketplace-amazon-page-check.js";
import { genderOf, localSize } from "./marketplace-amazon-page.js";
import type { AmazonMarket } from "./marketplace-amazon-rules.js";
import { syncAlerts, type D1Like } from "./marketplace-engine-store.js";

/**
 * The size a buyer reads abroad on our clothes with a number. Where nobody has told Amazon the country's own size, it
 * turns the Italian one by a woman's table, whoever the garment is for: a man's 48 was on sale as 42 in Germany (it is
 * 48 there) and as 44 in France and Spain (42), on 1,312 offers of our own brand on 2026-12-24. Amazon is only read; what
 * is wrong is counted for a person, and the pages of our own brand are put right by marketplace-amazon-own-pages.ts.
 */
const PER_CALL = 20, CALLS_PER_RUN = 12, CALL_EVERY_MS = 1000, RUN_MS = 45_000, DAY = 86_400_000, AGAIN_AFTER = 30 * DAY, WRONG_AGAIN_AFTER = 2 * DAY;
export type SizeVerdict = "ok" | "converted" | "missing" | "no_page";

/** What the page should say for what we send, and whether it does. */
export function sizeSeen(market: AmazonMarket, article: { size: string; kind: string; gender: string | null; title: string }, page: { size: string | null } | null): { verdict: SizeVerdict; want: number | null } {
  const ours = readSize(article.size), number = ours && "number" in ours ? ours.number : null, want = number === null ? null : localSize(market, article.kind, genderOf(article.gender, article.title), number) ?? number;
  if (!page) return { verdict: "no_page", want };
  const theirs = readSize(page.size);
  if (!theirs) return { verdict: page.size ? "ok" : "missing", want }; // words we cannot read say nothing against it
  return { verdict: ("number" in theirs ? theirs.number !== want : sizesApart(ours, theirs, false)) ? "converted" : "ok", want };
}

type Due = { market: AmazonMarket; sku: string; asin: string; size: string; kind: string; gender: string | null; title: string; vendor: string };
export type SizeAbroadRun = { waiting: number; read: number; wrong: number; missing: number; stopped: string | null };
export async function checkSizesAbroad(db: D1Like, deps: PageDeps): Promise<SizeAbroadRun> {
  const run: SizeAbroadRun = { waiting: 0, read: 0, wrong: 0, missing: 0, stopped: null }, started = deps.now(), until = Math.min(deps.deadline, started + RUN_MS);
  // The page is the one the offer was found on in Italy (France does not tell which it is). Shoes carry the same number everywhere, letters too.
  const WAITING = `FROM amazon_listings l JOIN variants v ON v.sku = l.sku JOIN products p ON p.id = v.product_id JOIN amazon_page_check c ON c.sku = l.sku LEFT JOIN amazon_size_abroad s ON s.market = l.market AND s.sku = l.sku
     WHERE l.market IN ('DE', 'FR', 'ES') AND l.status IS NOT NULL AND l.want_qty > 0 AND v.qty > 0 AND v.title GLOB '[0-9][0-9]*' AND c.kind IS NOT NULL AND c.kind NOT IN ('SHOES', 'SANDAL', 'BOOT', 'SLIPPER', 'HAT')
       AND (s.checked_at IS NULL OR s.checked_at < CASE s.verdict WHEN 'ok' THEN ?1 ELSE ?2 END)`, since = [started - AGAIN_AFTER, started - WRONG_AGAIN_AFTER] as const;
  run.waiting = (await db.prepare(`SELECT COUNT(DISTINCT l.market || ' ' || l.sku) AS n ${WAITING}`).bind(...since).first<{ n: number }>())?.n ?? 0;
  const due = run.waiting === 0 ? [] : (await db.prepare(
    `SELECT l.market, l.sku, MIN(COALESCE(l.asin, c.asin)) AS asin, v.title AS size, MIN(c.kind) AS kind, json_extract(p.node, '$.psc1.value') AS gender, p.title, p.vendor ${WAITING}
     GROUP BY l.market, l.sku ORDER BY MAX(s.checked_at IS NOT NULL), l.market, l.sku LIMIT ${CALLS_PER_RUN * PER_CALL}`,
  ).bind(...since).all<Due>()).results ?? [];
  if (due.length > 0) {
    const token = await deps.token();
    let calls = 0;
    for (const market of ["DE", "FR", "ES"] as const) {
      const mine = due.filter(r => r.market === market), id = AMAZON_EU_MARKETPLACES[market];
      for (let i = 0; i < mine.length && !run.stopped; i += PER_CALL) {
        if (calls >= CALLS_PER_RUN || deps.now() >= until) { run.stopped = "time_over"; break; }
        const at = deps.now(), group = mine.slice(i, i + PER_CALL), { status, items } = await askPages(deps, token, market, group.map(r => r.asin), until);
        calls++;
        if (!items) { run.stopped = `amazon_http_${status}`; break; }
        const pages = new Map(items.map(item => {
          const s = (Array.isArray(item.summaries) ? item.summaries as Array<Record<string, unknown>> : []).find(x => x.marketplaceId === id);
          return [String(item.asin), s ? { size: typeof s.size === "string" ? s.size : null, title: typeof s.itemName === "string" ? s.itemName.slice(0, 300) : null } : null] as const;
        }));
        const rows = group.map(r => { const page = pages.get(r.asin) ?? null; return { market, sku: r.sku, asin: r.asin, vendor: r.vendor, title: page?.title ?? null, size: page?.size ?? null, ...sizeSeen(market, r, page) }; });
        await db.prepare(
          `INSERT INTO amazon_size_abroad (market, sku, asin, vendor, title, size, want, verdict, checked_at)
           SELECT json_extract(value, '$.market'), json_extract(value, '$.sku'), json_extract(value, '$.asin'), json_extract(value, '$.vendor'), json_extract(value, '$.title'), json_extract(value, '$.size'), json_extract(value, '$.want'), json_extract(value, '$.verdict'), ?2 FROM json_each(?1) WHERE true
           ON CONFLICT (market, sku) DO UPDATE SET asin = excluded.asin, vendor = excluded.vendor, title = excluded.title, size = excluded.size, want = excluded.want, verdict = excluded.verdict, checked_at = excluded.checked_at`,
        ).bind(JSON.stringify(rows), deps.now()).run();
        run.read += rows.length; run.waiting -= rows.length;
        await deps.sleep(Math.max(0, CALL_EVERY_MS - (deps.now() - at)));
      }
      if (run.stopped) break;
    }
    if (!run.stopped && run.waiting > 0) run.stopped = "next_round";
  }
  await db.prepare("DELETE FROM amazon_size_abroad WHERE checked_at < ?1 AND NOT EXISTS (SELECT 1 FROM amazon_listings l JOIN variants v ON v.sku = l.sku WHERE l.market = amazon_size_abroad.market AND l.sku = amazon_size_abroad.sku AND l.want_qty > 0 AND v.qty > 0)").bind(started - DAY).run();
  const groups = (await db.prepare("SELECT market, vendor, verdict, COUNT(*) AS n, MIN(sku) AS example FROM amazon_size_abroad WHERE verdict IN ('converted', 'missing') GROUP BY market, vendor, verdict ORDER BY n DESC").all<{ market: string; vendor: string; verdict: SizeVerdict; n: number; example: string }>()).results ?? [];
  for (const g of groups) if (g.verdict === "converted") run.wrong += g.n; else run.missing += g.n;
  await syncAlerts(db, ["amazon_size_abroad"], run.wrong ? [{ key: "amazon_size_abroad", kind: "amazon_size_abroad", severity: "medium", title: `Amazon: ${run.wrong} offerte all'estero mostrano una taglia sbagliata`, detail: groups }] : [], started);
  return run;
}
