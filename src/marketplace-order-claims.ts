import type { D1Like } from "./marketplace-engine-store.js";

/**
 * One marketplace order becomes one Shopify order, never two. The row is the lock: only who creates it, or finds a
 * finished failed attempt (or one abandoned for a quarter of an hour), may create the order. Four attempts, then a person.
 */
export const MAX_IMPORT_ATTEMPTS = 4;
const ABANDONED_AFTER_MS = 15 * 60_000;

export async function claimOrder(db: D1Like, provider: "spartoo" | "amazon", orderId: string, now: number): Promise<boolean> {
  const claim = await db.prepare(
    `INSERT INTO order_imports (provider, order_id, state, attempts, updated_at) VALUES (?1, ?2, 'creating', 1, ?3)
     ON CONFLICT (provider, order_id) DO UPDATE SET state = 'creating', attempts = order_imports.attempts + 1, updated_at = excluded.updated_at
     WHERE order_imports.attempts < ?4 AND (order_imports.state = 'failed' OR (order_imports.state = 'creating' AND order_imports.updated_at < ?5)) RETURNING attempts`,
  ).bind(provider, orderId, now, MAX_IMPORT_ATTEMPTS, now - ABANDONED_AFTER_MS).first<{ attempts: number }>();
  return claim !== null;
}

export async function closeClaim(db: D1Like, provider: "spartoo" | "amazon", orderId: string, state: "created" | "failed", detail: string | null, shopOrderId: string | null, now: number): Promise<void> {
  await db.prepare("UPDATE order_imports SET state = ?3, detail = ?4, shop_order_id = ?5, updated_at = ?6 WHERE provider = ?1 AND order_id = ?2").bind(provider, orderId, state, detail, shopOrderId, now).run();
}

/** Only our own coded messages are kept: a provider's text could quote the customer. */
export const safeReason = (error: unknown, fallback = "order_import_failed"): string =>
  error instanceof Error && /^[a-z][a-z_0-9:]{2,60}$/.test(error.message) ? error.message : fallback;
