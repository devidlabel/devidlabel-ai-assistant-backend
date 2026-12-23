import type { ShopifyQuery } from "./marketplace-catalog-sync.js";
import { trackingLink } from "./marketplace-spartoo-import.js";

/**
 * Packlink writes in Shopify a BRT address with "[tracking]" where the number should be, and closes the order without the
 * shipping email. A customer of the site who opens the order page lands on a carrier page that finds nothing.
 *
 * This puts the right address on those shipments and, if asked, lets Shopify send its own shipping email.
 * Only orders placed on the site: marketplace customers follow the parcel on the marketplace, and must not be written to.
 *
 * MARKETPLACE_TRACKING_LINKS: off | plan (only counts) | links | links_and_email.
 */
export type TrackingLinksMode = "off" | "plan" | "links" | "links_and_email";
export function trackingLinksMode(env: { MARKETPLACE_TRACKING_LINKS?: string; MARKETPLACE_KILL_SWITCH?: string }): TrackingLinksMode {
  const value = String(env.MARKETPLACE_TRACKING_LINKS ?? "").trim().toLowerCase();
  if (value !== "plan" && value !== "links" && value !== "links_and_email") return "off";
  return value !== "plan" && String(env.MARKETPLACE_KILL_SWITCH ?? "").trim().toLowerCase() === "true" ? "plan" : value;
}

const PLACEHOLDER = /\[tracking\]|%5Btracking%5D/i;
const EMAIL_WITHIN_MS = 2 * 86_400_000, PER_RUN = 40;
type Fulfillment = { id: string; status: string; createdAt: string; deliveredAt: string | null; trackingInfo: Array<{ company: string | null; number: string | null; url: string | null }> };
type OrderNode = { name: string; sourceName: string | null; cancelledAt: string | null; fulfillments: Fulfillment[] };
const QUERY = `
  query BrokenTrackingLinks($first: Int!, $after: String, $query: String!) {
    orders(first: $first, after: $after, sortKey: UPDATED_AT, reverse: true, query: $query) {
      pageInfo { hasNextPage endCursor }
      nodes { name sourceName cancelledAt fulfillments(first: 5) { id status createdAt deliveredAt trackingInfo(first: 3) { company number url } } }
    }
  }`;

export type TrackingFix = { order: string; fulfillmentId: string; company: string; number: string; url: string; email: boolean };

/** Shipments to put right. An email goes only for a parcel that left in the last two days and has not arrived. */
export function brokenLinks(orders: readonly OrderNode[], mode: TrackingLinksMode, now: number): TrackingFix[] {
  const fixes: TrackingFix[] = [];
  for (const o of orders) {
    if (o.sourceName !== "web" || o.cancelledAt) continue;
    for (const f of o.fulfillments) {
      if (f.status !== "SUCCESS" || f.trackingInfo.length !== 1) continue;
      const { company, number, url } = f.trackingInfo[0];
      if (!number || !url || !PLACEHOLDER.test(url) || !/^[A-Za-z0-9]{8,40}$/.test(number)) continue;
      const right = trackingLink(company, number);
      if (!right) continue;
      fixes.push({ order: o.name, fulfillmentId: f.id, company: /brt/i.test(company ?? "") ? "BRT" : company ?? "", number, url: right, email: mode === "links_and_email" && !f.deliveredAt && now - Date.parse(f.createdAt) < EMAIL_WITHIN_MS });
    }
  }
  return fixes;
}

export type TrackingLinksRun = { mode: TrackingLinksMode; broken: number; fixed: number; emailed: number; failed: number; error: string | null };

export async function repairTrackingLinks(
  env: { MARKETPLACE_TRACKING_LINKS?: string; MARKETPLACE_KILL_SWITCH?: string },
  deps: { query: ShopifyQuery; update: (fix: TrackingFix) => Promise<void>; now: () => number; sinceMs: number; deadline: number },
): Promise<TrackingLinksRun> {
  const mode = trackingLinksMode(env), run: TrackingLinksRun = { mode, broken: 0, fixed: 0, emailed: 0, failed: 0, error: null };
  if (mode === "off") return run;
  const fixes: TrackingFix[] = [];
  let after: string | null = null;
  for (let page = 0; page < 12; page++) {
    const data: { orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: OrderNode[] } } = await deps.query(QUERY, {
      first: 50, after, query: `source_name:web fulfillment_status:shipped updated_at:>='${new Date(deps.sinceMs).toISOString()}'`,
    });
    if (!Array.isArray(data.orders?.nodes)) throw new Error("tracking_links_orders_invalid");
    fixes.push(...brokenLinks(data.orders.nodes, mode, deps.now()));
    if (!data.orders.pageInfo.hasNextPage || deps.now() >= deps.deadline) break;
    after = data.orders.pageInfo.endCursor;
  }
  run.broken = fixes.length;
  if (mode === "plan") return run;
  for (const fix of fixes.slice(0, PER_RUN)) {
    if (deps.now() >= deps.deadline) break;
    try { await deps.update(fix); run.fixed++; if (fix.email) run.emailed++; }
    catch (error) {
      run.failed++;
      run.error = error instanceof Error && /^[a-z][a-z_0-9:]{2,60}$/.test(error.message) ? error.message : "tracking_update_failed";
      if (run.failed >= 3 && run.fixed === 0) break; // a missing permission fails for all of them
    }
  }
  return run;
}
