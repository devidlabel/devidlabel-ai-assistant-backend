import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces.js";
import { readDiagnosis } from "./marketplace-amazon-diagnosis.js";
import type { AmazonMarket } from "./marketplace-amazon-rules.js";
import { syncAlerts, type D1Like } from "./marketplace-engine-store.js";
import { fewAtATime, turnstile } from "./marketplace-parallel.js";

/**
 * What became of the pages and offers we opened. Amazon accepts each one at once and works on it afterwards, so an accepted
 * page may still never go on sale: here each one is looked up until it does, and the answers decide how many more may go
 * out. It begins with ten and goes on with three for each one on sale; when one in four has a problem it stops and says so.
 */
const API = "https://sellingpartnerapi-eu.amazon.com/listings/2021-08-01/items";
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const PER_RUN = 160, WORKERS = 4, CALL_EVERY_MS = 250, RUN_MS = 60_000;
const FIRST = 10, FOR_EACH_LIVE = 3, ENOUGH_TO_JUDGE = 5;
/** Amazon needs time: pictures are fetched, texts are checked. Until then an error or an empty answer proves nothing. */
const SETTLES_AFTER = 40 * MINUTE, SHOULD_BE_THERE = 6 * HOUR, FOLLOWED_FOR = 14 * DAY;
/** Problems the repair step answers by itself. On an offer they are expected (the page is not ours); a page of ours carries the answers already. */
const REPAIRED_LATER = new Set(["100632", "8115", "90220", "90248"]);
/** The page is there but Amazon keeps it out of the search, for its main picture or for its parent's: on sale, and seen by nobody. */
const KEPT_OUT = new Set(["18644", "18918", "19056", "18559"]);

export type OpenedKind = "new_page" | "new_offer";
export type OpenedState = "waiting" | "live" | "repair" | "problem";
export type Room = { room: number; held: boolean; waiting: number; live: number; problems: number };

/** How many more may go out now. */
export async function roomFor(db: D1Like, kind: OpenedKind, now: number): Promise<Room> {
  const n = await db.prepare(
    `SELECT COALESCE(SUM(state = 'waiting' OR (state = 'repair' AND kind = 'new_page')), 0) AS waiting, COALESCE(SUM(state = 'live'), 0) AS live, COALESCE(SUM(state = 'problem'), 0) AS problems FROM amazon_opened WHERE kind = ?1 AND sent_at > ?2`,
  ).bind(kind, now - 7 * DAY).first<{ waiting: number; live: number; problems: number }>() ?? { waiting: 0, live: 0, problems: 0 };
  // Those sent since the last look are not in the table yet.
  const sent = (await db.prepare(`SELECT COUNT(*) AS n FROM amazon_writes w WHERE w.kind = ?1 AND w.status = 'accepted' AND w.at > ?2
    AND NOT EXISTS (SELECT 1 FROM amazon_opened o WHERE o.market = w.market AND o.sku = w.sku AND o.sent_at >= w.at)`).bind(kind, now - 7 * DAY).first<{ n: number }>())?.n ?? 0;
  const waiting = n.waiting + sent, held = n.problems >= ENOUGH_TO_JUDGE && n.problems * 3 > n.live;
  return { room: held ? 0 : Math.max(0, FIRST + FOR_EACH_LIVE * n.live - waiting), held, waiting, live: n.live, problems: n.problems };
}

/** Brands Amazon keeps off sale in a country whatever we send ("market|vendor"): three problems and nothing on sale. No more of them go out. */
export async function stuckBrands(db: D1Like, now: number): Promise<Set<string>> {
  const rows = (await db.prepare(
    `SELECT o.market, p.vendor FROM amazon_opened o JOIN variants v ON v.sku = o.sku JOIN products p ON p.id = v.product_id
     WHERE o.sent_at > ?1 GROUP BY o.market, p.vendor HAVING SUM(o.state = 'problem') >= 3 AND SUM(o.state = 'live') = 0`,
  ).bind(now - FOLLOWED_FOR).all<{ market: string; vendor: string }>()).results ?? [];
  return new Set(rows.map(r => `${r.market}|${r.vendor}`));
}

type Row = { market: AmazonMarket; sku: string; kind: OpenedKind; sent_at: number; state: OpenedState };
/** Reads one answer. Pure: `age` is how long ago it was sent. */
export function whatBecame(status: number, body: Record<string, unknown>, marketplaceId: string, age: number): { state: OpenedState; detail: string | null; asin: string | null } | null {
  if (status === 404) return { state: age > SHOULD_BE_THERE ? "problem" : "waiting", detail: "not_found", asin: null };
  if (status !== 200) return null;
  const { statuses, issues } = readDiagnosis(body, marketplaceId);
  const summary = (Array.isArray(body.summaries) ? body.summaries as Array<Record<string, unknown>> : []).find(s => s.marketplaceId === marketplaceId);
  const asin = typeof summary?.asin === "string" && summary.asin ? summary.asin : null;
  if (statuses.includes("BUYABLE") && !issues.some(i => KEPT_OUT.has(i.code))) return { state: "live", detail: null, asin };
  if (issues.length > 0) {
    const codes = [...new Set(issues.map(i => i.code))], detail = `${codes.join(",")} | ${issues[0].message}`.slice(0, 300);
    return { state: age < SETTLES_AFTER ? "waiting" : codes.every(c => REPAIRED_LATER.has(c)) ? "repair" : "problem", detail, asin };
  }
  if (age < SHOULD_BE_THERE) return { state: "waiting", detail: asin ? "page_made" : "in_work", asin };
  return asin ? { state: "live", detail: "not_on_sale_now", asin } : { state: "problem", detail: "no_page", asin: null }; // a page without a buy box: sold in the meantime
}

export type OpenedRun = { followed: number; read: number; live: number; waiting: number; repair: number; problems: number; held: boolean; stopped: string | null };

export async function followOpened(
  db: D1Like, env: { AMAZON_SP_API_SELLER_ID?: string },
  deps: { token: () => Promise<string>; fetchImpl: typeof fetch; now: () => number; sleep: (ms: number) => Promise<void>; deadline: number; workers?: number },
): Promise<OpenedRun> {
  const started = deps.now(), { fetchImpl } = deps;
  const run: OpenedRun = { followed: 0, read: 0, live: 0, waiting: 0, repair: 0, problems: 0, held: false, stopped: null };
  await db.batch([
    db.prepare(
      `INSERT INTO amazon_opened (market, sku, kind, sent_at, state) SELECT market, sku, kind, MAX(at), 'waiting' FROM amazon_writes WHERE kind IN ('new_page', 'new_offer') AND status = 'accepted' AND at > ?1 GROUP BY market, sku
       ON CONFLICT (market, sku) DO UPDATE SET kind = excluded.kind, sent_at = excluded.sent_at, state = 'waiting', detail = NULL, asin = NULL, looked_at = NULL WHERE excluded.sent_at > amazon_opened.sent_at`,
    ).bind(started - FOLLOWED_FOR),
    db.prepare("DELETE FROM amazon_opened WHERE sent_at < ?1").bind(started - 60 * DAY),
  ]);
  const due = (await db.prepare(
    `SELECT market, sku, kind, sent_at, state FROM amazon_opened
     WHERE sent_at > ?1 AND ((state = 'waiting' AND sent_at < ?2 AND (looked_at IS NULL OR looked_at < ?2)) OR (state IN ('repair', 'problem') AND looked_at < ?3)) ORDER BY looked_at IS NOT NULL, looked_at, sent_at`,
  ).bind(started - FOLLOWED_FOR, started - 9 * MINUTE, started - 3 * HOUR).all<Row>()).results ?? [];
  if (due.length > 0) {
    const seller = env.AMAZON_SP_API_SELLER_ID ?? "";
    if (!/^[A-Z0-9]{8,30}$/.test(seller)) throw new Error("amazon_seller_missing");
    const token = await deps.token(), until = Math.min(deps.deadline, started + RUN_MS), turn = turnstile(CALL_EVERY_MS, deps.now, deps.sleep);
    let lost = 0;
    await fewAtATime(due.slice(0, PER_RUN), deps.workers ?? WORKERS, async r => {
      if (deps.now() >= until) { run.stopped ??= "time_over"; return false; }
      const id = AMAZON_EU_MARKETPLACES[r.market];
      let status = 0, body: Record<string, unknown> = {};
      await turn();
      try {
        const response = await fetchImpl(`${API}/${encodeURIComponent(seller)}/${encodeURIComponent(r.sku)}?marketplaceIds=${id}&includedData=summaries,issues&issueLocale=it_IT`, {
          headers: { "x-amz-access-token": token, Accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(20_000),
        });
        status = response.status;
        body = await response.json() as Record<string, unknown>;
      } catch { /* the status says enough */ }
      const now = whatBecame(status, body, id, deps.now() - r.sent_at);
      if (!now) { if (status === 429 || ++lost >= 5) { run.stopped = `amazon_http_${status}`; return false; } return; }
      run.read++;
      // The page is not in this country after all: an offer alone cannot live there, so the whole page is made here too.
      if (r.kind === "new_offer" && now.state === "problem" && /\b13013\b/.test(now.detail ?? "")) {
        now.state = "repair";
        await db.prepare("UPDATE amazon_new_offers SET state = 'no_page', reason = 'not_in_this_country', checked_at = ?3 WHERE market = ?1 AND sku = ?2 AND state IN ('sent', 'ready')").bind(r.market, r.sku, deps.now()).run();
      }
      await db.prepare("UPDATE amazon_opened SET state = ?3, detail = ?4, asin = COALESCE(?5, asin), looked_at = ?6 WHERE market = ?1 AND sku = ?2").bind(r.market, r.sku, now.state, now.detail, now.asin, deps.now()).run();
    });
  }
  const rows = (await db.prepare("SELECT state, COUNT(*) AS n FROM amazon_opened WHERE sent_at > ?1 GROUP BY state").bind(started - FOLLOWED_FOR).all<{ state: OpenedState; n: number }>()).results ?? [], of = (s: OpenedState) => rows.find(r => r.state === s)?.n ?? 0;
  Object.assign(run, { followed: rows.reduce((n, r) => n + r.n, 0), live: of("live"), waiting: of("waiting"), repair: of("repair"), problems: of("problem") });
  const stuck = (await db.prepare("SELECT market, sku, kind, detail, sent_at FROM amazon_opened WHERE state = 'problem' AND sent_at > ?1 ORDER BY sent_at DESC LIMIT 200").bind(started - FOLLOWED_FOR).all<{ market: string; sku: string }>()).results ?? [];
  run.held = (await roomFor(db, "new_page", started)).held || (await roomFor(db, "new_offer", started)).held;
  await syncAlerts(db, ["amazon_new_stuck"], stuck.length ? [{
    key: "amazon_new_stuck", kind: "amazon_new_stuck", severity: run.held ? "high" : "medium",
    title: run.held ? `Schede nuove Amazon ferme: ${stuck.length} con problemi su ${run.followed}` : `Schede nuove Amazon: ${stuck.length} create ma non in vendita`, detail: stuck,
  }] : [], started);
  return run;
}
