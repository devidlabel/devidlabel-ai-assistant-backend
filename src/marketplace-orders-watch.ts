import { syncAlerts, type Alert, type D1Like } from "./marketplace-engine-store.js";
import { workingHours } from "./marketplace-working-time.js";

/**
 * What a person would otherwise have to notice by hand: orders that never reached Shopify, parcels that never left,
 * tracking that never reached the marketplace. Pure rules on the stored orders, plus one function that saves the result.
 */
export type WatchedShopOrder = {
  id: string; name: string; source: string; market: string | null; channel_order_id: string | null; created_at: number; cancelled_at: number | null; country: string | null;
  total: number | null; refunded: number | null; refunded_at: number | null; shipped_at: number | null; carrier: string | null; tracking: string | null; parcel: string | null;
  in_transit_at: number | null; delivered_at: number | null; unlinked_lines: number;
};
export type WatchedChannelOrder = { provider: string; market: string; order_id: string; status: string; created_at: number | null; total: number | null; first_seen: number };

const HOUR = 3_600_000;
/** Parcel states that mean "the label exists, the carrier has not taken the parcel yet". */
const NOT_TAKEN = new Set(["LABEL_PRINTED", "LABEL_PURCHASED", "CONFIRMED", "READY_FOR_PICKUP"]);
const ALARM_STATES = new Set(["NOT_DELIVERED", "FAILURE", "ATTEMPTED_DELIVERY"]);

/** Marketplace states of an order that is paid and must exist in Shopify. */
const mustExist = (o: WatchedChannelOrder) => o.provider === "amazon" ? /^(UNSHIPPED|PARTIALLY_SHIPPED|SHIPPED)$/i.test(o.status) : ["2", "3", "11"].includes(o.status);
const waitsForTracking = (o: WatchedChannelOrder) => o.provider === "amazon" ? /^(UNSHIPPED|PARTIALLY_SHIPPED)$/i.test(o.status) : ["2", "11"].includes(o.status);

export const ORDER_ALERT_KINDS = ["order_not_in_shopify", "order_not_linked", "order_not_shipped", "parcel_never_taken", "parcel_late", "parcel_problem", "tracking_not_on_channel", "refunded_then_delivered", "cancellations_high"] as const;

export function orderAlerts(shop: readonly WatchedShopOrder[], channel: readonly WatchedChannelOrder[], now: number): Alert[] {
  const alerts: Alert[] = [];
  const add = (kind: typeof ORDER_ALERT_KINDS[number], severity: Alert["severity"], subject: string, title: string, detail: Record<string, unknown>) =>
    alerts.push({ key: `${kind}:${subject}`, kind, severity, title, detail });
  const byChannelId = new Map(shop.filter(o => o.channel_order_id).map(o => [`${o.source}:${o.channel_order_id}`, o]));
  const base = (o: WatchedShopOrder) => ({ order: o.name, channel: o.source, market: o.market, country: o.country, total: o.total, carrier: o.carrier, tracking: o.tracking });
  for (const o of shop) {
    const where = `${o.source === "amazon" ? "Amazon" : "Spartoo"} ${o.market ?? ""}`.trim();
    if (o.cancelled_at !== null) continue;
    if (o.unlinked_lines > 0 && o.shipped_at === null) add("order_not_linked", "high", o.id, `${o.name}: prodotto venduto su ${where} senza scheda collegata in Shopify`, base(o));
    if (o.shipped_at === null) {
      const hours = workingHours(o.created_at, now);
      if (hours > 24 && (o.refunded ?? 0) === 0) add("order_not_shipped", hours > 48 ? "high" : "medium", o.id, `${o.name}: ordine ${where} non ancora evaso dopo ${Math.round(hours)} ore lavorative`, { ...base(o), working_hours: hours });
      continue;
    }
    if (o.delivered_at !== null || o.parcel === "DELIVERED") {
      if ((o.refunded ?? 0) > 0 && o.refunded_at !== null && o.delivered_at !== null && o.refunded_at < o.delivered_at && now - o.delivered_at < 30 * 24 * HOUR)
        add("refunded_then_delivered", "medium", o.id, `${o.name}: consegnato dopo il rimborso (${o.refunded} euro)`, { ...base(o), refunded: o.refunded, refunded_at: o.refunded_at, delivered_at: o.delivered_at });
      continue;
    }
    const refunded = (o.refunded ?? 0) > 0 && (o.refunded ?? 0) >= (o.total ?? Infinity);
    if (refunded || now - o.created_at > 60 * 24 * HOUR) continue;
    if (o.parcel !== null && ALARM_STATES.has(o.parcel)) add("parcel_problem", "medium", o.id, `${o.name}: consegna non riuscita secondo il corriere`, { ...base(o), parcel: o.parcel });
    const sinceLabel = workingHours(o.shipped_at, now);
    if (o.in_transit_at === null && o.parcel !== null && NOT_TAKEN.has(o.parcel)) {
      if (sinceLabel > 48) add("parcel_never_taken", "high", o.id, `${o.name}: etichetta fatta da ${Math.round(sinceLabel / 24)} giorni lavorativi, Shopify non ha visto nessun movimento del corriere`, { ...base(o), working_hours: sinceLabel });
    } else if (o.in_transit_at !== null) {
      const days = workingHours(o.in_transit_at, now) / 24, limit = o.country === "IT" ? 4 : 7;
      if (days > limit) add("parcel_late", days > limit * 2 ? "high" : "medium", o.id, `${o.name}: in viaggio da ${Math.round(days)} giorni lavorativi (${o.country ?? "?"})`, { ...base(o), working_days: Math.round(days * 10) / 10 });
    }
  }
  for (const c of channel) {
    const mine = byChannelId.get(`${c.provider}:${c.order_id}`), age = now - Math.max(c.created_at ?? 0, 0), name = c.provider === "amazon" ? "Amazon" : "Spartoo";
    if (!mine) {
      // An order can take a while to be imported; before 45 days ago Shopify orders are not loaded here.
      if (mustExist(c) && c.created_at !== null && age > 2 * HOUR && age < 40 * 24 * HOUR)
        add("order_not_in_shopify", "high", `${c.provider}:${c.order_id}`, `Ordine ${name} ${c.market} ${c.order_id} non presente in Shopify`, { channel: c.provider, market: c.market, status: c.status, total: c.total, created_at: c.created_at });
      continue;
    }
    if (waitsForTracking(c) && mine.cancelled_at === null && mine.shipped_at !== null && workingHours(mine.shipped_at, now) > 6)
      add("tracking_not_on_channel", "high", mine.id, `${mine.name}: spedito, ma ${name} ${c.market} non ha ancora il tracking`, { ...base(mine), channel_status: c.status, shipped_at: mine.shipped_at });
  }
  // Amazon counts our cancellations over seven days, up to yesterday; the limit is 2.5%.
  const week = shop.filter(o => o.source === "amazon" && o.created_at > now - 7 * 24 * HOUR), cancelled = week.filter(o => o.cancelled_at !== null);
  if (cancelled.length > 0 && cancelled.length / week.length > 0.02)
    add("cancellations_high", "high", "amazon", `Amazon: ${cancelled.length} annullamenti su ${week.length} ordini in 7 giorni (limite 2,5%)`, { orders: week.length, cancelled: cancelled.map(o => o.name) });
  return alerts;
}

export type BusinessOrder = { order_id: string; market: string; name: string | null; total: number | null; shipped_at: number | null; created_at: number | null };
/** Amazon expects the invoice of every Amazon Business customer; it cannot be read back, so the reminder stays for ten days. */
export function businessInvoiceAlerts(orders: readonly BusinessOrder[], now: number): Alert[] {
  return orders.filter(o => now - (o.shipped_at ?? o.created_at ?? 0) < 10 * 24 * HOUR).map(o => ({
    key: `business_invoice:${o.order_id}`, kind: "business_invoice", severity: "medium" as const,
    title: `${o.name ?? o.order_id}: cliente Amazon Business, serve la fattura su Seller Central`, detail: { ...o },
  }));
}

export async function watchOrders(db: D1Like, now: number, channelsRead: { amazon: boolean; spartoo: boolean }): Promise<Record<string, unknown>> {
  const shop = (await db.prepare("SELECT * FROM shop_orders WHERE created_at > ?1").bind(now - 60 * 24 * HOUR).all<WatchedShopOrder>()).results ?? [];
  const channel = ((await db.prepare("SELECT provider, market, order_id, status, created_at, total, first_seen FROM channel_orders WHERE created_at > ?1").bind(now - 45 * 24 * HOUR).all<WatchedChannelOrder>()).results ?? [])
    .filter(c => (c.provider === "amazon" ? channelsRead.amazon : channelsRead.spartoo));
  const alerts = orderAlerts(shop, channel, now);
  const kinds = ORDER_ALERT_KINDS.filter(k => (k !== "order_not_in_shopify" && k !== "tracking_not_on_channel") || (channelsRead.amazon && channelsRead.spartoo));
  const business = (await db.prepare(
    `SELECT f.order_id, f.market, s.name, s.total, s.shipped_at, f.created_at FROM amazon_order_facts f LEFT JOIN shop_orders s ON s.source = 'amazon' AND s.channel_order_id = f.order_id
     WHERE f.status IN ('UNSHIPPED', 'PARTIALLY_SHIPPED', 'SHIPPED') AND (f.facts LIKE '%"AMAZON_BUSINESS"%' OR f.facts LIKE '%"BUSINESS_PRICE"%') AND f.created_at > ?1`,
  ).bind(now - 20 * 24 * HOUR).all<BusinessOrder>()).results ?? [];
  alerts.push(...businessInvoiceAlerts(business, now));
  const saved = await syncAlerts(db, [...kinds, "business_invoice"], alerts, now);
  const counts: Record<string, number> = {};
  for (const a of alerts) counts[a.kind] = (counts[a.kind] ?? 0) + 1;
  return { shop_orders: shop.length, channel_orders: channel.length, alerts: counts, ...saved };
}
