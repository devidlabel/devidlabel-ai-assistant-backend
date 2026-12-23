import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces.js";
import type { AmazonMarket } from "./marketplace-amazon-rules.js";
import type { D1Like } from "./marketplace-engine-store.js";

/**
 * Why an offer with stock is not on sale. Amazon's report only says "Inactive"; the reason is in the listing itself.
 * Read-only: asks Amazon for the problems of each blocked offer and keeps codes and texts, the most valuable goods first.
 */
const API = "https://sellingpartnerapi-eu.amazon.com/listings/2021-08-01/items";
const RUN_MS = 75_000, PER_RUN = 300, TOGETHER = 4, READ_AGAIN_MS = 3 * 86_400_000, KEEP_ISSUES = 8;

export type ListingIssue = { code: string; severity: string; message: string; attributes: string[]; categories: string[]; actions: string[] };
export type ListingDiagnosis = { statuses: string[]; issues: ListingIssue[] };

const strings = (value: unknown, limit: number): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string").slice(0, limit) : []);

/** Keeps what blocks the sale: errors, and anything Amazon acted on (hidden from search, taken off sale). */
export function readDiagnosis(body: Record<string, unknown>, marketplaceId: string): ListingDiagnosis {
  const summary = (Array.isArray(body.summaries) ? body.summaries as Array<Record<string, unknown>> : []).find(s => s.marketplaceId === marketplaceId);
  const issues = (Array.isArray(body.issues) ? body.issues as Array<Record<string, unknown>> : []).map((i): ListingIssue => ({
    code: String(i.code ?? "").slice(0, 20), severity: String(i.severity ?? "").slice(0, 10), message: String(i.message ?? "").replace(/\s+/g, " ").trim().slice(0, 300),
    attributes: strings(i.attributeNames, 6), categories: strings(i.categories, 4),
    actions: ((i.enforcements as { actions?: Array<{ action?: string }> } | undefined)?.actions ?? []).map(a => String(a.action ?? "")).filter(Boolean).slice(0, 4),
  }));
  const weight = (i: ListingIssue) => (i.actions.length ? 2 : 0) + (i.severity === "ERROR" ? 1 : 0);
  return { statuses: strings(summary?.status, 5), issues: issues.filter(i => weight(i) > 0).sort((a, b) => weight(b) - weight(a)).slice(0, KEEP_ISSUES) };
}

export type DiagnosisRun = { read: number; left: number; failed: number; stopped: string | null };

export async function diagnoseAmazonOffers(
  db: D1Like, env: { AMAZON_SP_API_SELLER_ID?: string },
  deps: { token: () => Promise<string>; fetchImpl: typeof fetch; now: () => number; sleep: (ms: number) => Promise<void>; deadline: number },
): Promise<DiagnosisRun> {
  const run: DiagnosisRun = { read: 0, left: 0, failed: 0, stopped: null }, started = deps.now();
  // An offer that went back on sale, or whose goods are gone, needs no explanation any more.
  await db.prepare("DELETE FROM amazon_diagnosis WHERE NOT EXISTS (SELECT 1 FROM amazon_listings l WHERE l.market = amazon_diagnosis.market AND l.sku = amazon_diagnosis.sku AND l.problem = 'not_active' AND l.want_qty > 0)").run();
  const todo = (await db.prepare(
    `SELECT l.market, l.sku FROM amazon_listings l LEFT JOIN amazon_diagnosis d ON d.market = l.market AND d.sku = l.sku
     WHERE l.problem = 'not_active' AND l.want_qty > 0 AND (d.read_at IS NULL OR d.read_at < ?1) ORDER BY d.read_at IS NOT NULL, l.want_qty * l.want_price DESC, l.sku`,
  ).bind(started - READ_AGAIN_MS).all<{ market: AmazonMarket; sku: string }>()).results ?? [];
  run.left = todo.length;
  if (todo.length === 0) return run;
  const seller = env.AMAZON_SP_API_SELLER_ID ?? "";
  if (!/^[A-Z0-9]{8,30}$/.test(seller)) throw new Error("amazon_seller_missing");
  const token = await deps.token(), until = Math.min(deps.deadline, started + RUN_MS), { fetchImpl } = deps;
  const one = async (item: { market: AmazonMarket; sku: string }): Promise<number> => {
    const id = AMAZON_EU_MARKETPLACES[item.market];
    let status = 0, body: Record<string, unknown> = {};
    try {
      const response = await fetchImpl(`${API}/${encodeURIComponent(seller)}/${encodeURIComponent(item.sku)}?marketplaceIds=${id}&includedData=summaries,issues&issueLocale=it_IT`, {
        headers: { "x-amz-access-token": token, Accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(20_000),
      });
      status = response.status;
      body = await response.json() as Record<string, unknown>;
    } catch { /* the status says enough */ }
    if (status !== 200 && status !== 404) return status;
    const found: ListingDiagnosis = status === 404 ? { statuses: ["NOT_FOUND"], issues: [] } : readDiagnosis(body, id);
    await db.prepare(
      `INSERT INTO amazon_diagnosis (market, sku, read_at, statuses, codes, actions, issues) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
       ON CONFLICT (market, sku) DO UPDATE SET read_at = excluded.read_at, statuses = excluded.statuses, codes = excluded.codes, actions = excluded.actions, issues = excluded.issues`,
    ).bind(item.market, item.sku, deps.now(), found.statuses.join(","), [...new Set(found.issues.map(i => i.code))].sort().join(","), [...new Set(found.issues.flatMap(i => i.actions))].sort().join(","), JSON.stringify(found.issues)).run();
    return status;
  };
  // Amazon answers in about a second and allows five reads a second: four at a time, never more than four a second.
  for (let i = 0; i < Math.min(todo.length, PER_RUN); i += TOGETHER) {
    const at = deps.now();
    if (at >= until) { run.stopped = "time_over"; break; }
    const statuses = await Promise.all(todo.slice(i, Math.min(i + TOGETHER, PER_RUN)).map(one));
    const good = statuses.filter(s => s === 200 || s === 404).length;
    run.read += good; run.left -= good;
    if (statuses.includes(429)) { run.stopped = "amazon_busy"; break; }
    run.failed += statuses.length - good;
    if (run.failed >= 5) { run.stopped = `amazon_http_${statuses.find(s => s !== 200 && s !== 404) ?? 0}`; break; }
    await deps.sleep(Math.max(0, 1000 - (deps.now() - at)));
  }
  return run;
}
