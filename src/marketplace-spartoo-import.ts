import { decideWrite } from "./marketplace-cutover.js";
import type { D1Like } from "./marketplace-engine-store.js";
import { claimOrder, closeClaim, safeReason } from "./marketplace-order-claims.js";
import { parcelLink } from "./marketplace-orders-sync.js";
import {
  child, childrenOf, parseSpartooOrders, parseXml, planOrderUpdate, readSpartooOrderXml, spartooTakesTracking, textOf, writeSpartoo, explainSpartooCode,
  type SpartooEnv, type SpartooMarket, type SpartooOrder, type XmlNode,
} from "./marketplace-spartoo.js";

/**
 * Spartoo orders into Shopify, and tracking back to Spartoo: what Channable does today, ready for the switch.
 *
 * Nothing is written while the cutover registry says Channable owns the flow: every order is only counted as "would do".
 * Addresses are read at the moment of creating the order, passed to Shopify and forgotten: they are never stored or logged.
 */
export type PostalAddress = { firstName: string; lastName: string; company?: string; address1: string; address2?: string; city: string; zip: string; countryCode: string; provinceCode?: string; phone?: string };

// Country names as the four Spartoo sites write them.
const COUNTRIES: Readonly<Record<string, string>> = Object.fromEntries(([
  ["FR", "france francia frankreich"], ["IT", "italie italia italien"], ["ES", "espagne spagna spanien españa espana"], ["DE", "allemagne germania deutschland alemania"],
  ["BE", "belgique belgio belgien bélgica belgica belgië"], ["LU", "luxembourg lussemburgo luxemburg luxemburgo"], ["AT", "autriche austria österreich"], ["NL", "pays-bas paesi-bassi niederlande países-bajos nederland"],
  ["PT", "portugal portogallo"], ["MC", "monaco mónaco"], ["CH", "suisse svizzera schweiz suiza"], ["SM", "saint-marin san-marino"], ["AD", "andorre andorra"], ["IE", "irlande irlanda irland ireland"],
] as Array<[string, string]>).flatMap(([code, names]) => names.split(" ").map(name => [name.replace(/-/g, " "), code])));
export function countryCode(raw: string): string | null {
  const value = raw.trim();
  if (/^[A-Z]{2}$/.test(value)) return value;
  return COUNTRIES[value.toLowerCase().replace(/[-\s]+/g, " ")] ?? null;
}

const clean = (node: XmlNode | undefined, name: string) => textOf(node, name).replace(/\s+/g, " ").trim();
function address(node: XmlNode | undefined, prefix: "customers" | "delivery", phone: string): PostalAddress | null {
  const relay = prefix === "delivery" ? child(node, "relay_info") : undefined;
  const code = countryCode(relay ? clean(relay, "relay_country_iso") : clean(node, `${prefix}_country`));
  const base = { firstName: clean(node, `${prefix}_firstname`), lastName: clean(node, `${prefix}_lastname`), phone: phone || undefined };
  const out = relay
    ? { ...base, company: clean(relay, "relay_name") || undefined, address1: clean(relay, "relay_address"), city: clean(relay, "relay_city"), zip: clean(relay, "relay_postcode") }
    : { ...base, company: clean(node, `${prefix}_company`) || undefined, address1: clean(node, `${prefix}_street_address`), address2: clean(node, `${prefix}_suburb`) || undefined, city: clean(node, `${prefix}_city`), zip: clean(node, `${prefix}_postcode`) };
  if (!code || !out.address1 || !out.city || !out.zip || !(out.firstName || out.lastName)) return null;
  // Italian provinces come as two letters; a name in words is left out rather than guessed.
  const state = relay ? "" : clean(node, `${prefix}_state`).toUpperCase();
  return { ...out, countryCode: code, ...(code === "IT" && /^[A-Z]{2}$/.test(state) ? { provinceCode: state } : {}) };
}

export type OrderPlan = { ok: true; input: { order: Record<string, unknown>; options: Record<string, unknown> }; order: SpartooOrder } | { ok: false; reason: string };
const money = (amount: number) => ({ shopMoney: { amount: amount.toFixed(2), currencyCode: "EUR" } });
const cents = (n: number) => Math.round(n * 100);

/** One Spartoo order -> the Shopify order Channable would create today (compared on 81 real orders: same lines, same totals). */
export function planShopifyOrder(xml: string, orderId: string, knownVariants: ReadonlySet<string>): OrderPlan {
  const parsed = parseSpartooOrders(xml).orders.find(o => o.id === orderId);
  const node = childrenOf(child(parseXml(xml), "orders"), "order").find(o => textOf(o, "orders_id") === orderId);
  if (!parsed || !node) return { ok: false, reason: "order_not_returned" };
  if (parsed.line_errors.length || parsed.lines.length === 0) return { ok: false, reason: "lines_invalid" };
  const customers = child(node, "customers"), phone = clean(customers, "customers_telephone"), mail = clean(customers, "customers_email_address");
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail) ? mail : null; // Packlink needs it for the carrier
  const shipping = address(child(node, "delivery"), "delivery", phone), billing = address(customers, "customers", phone);
  if (!shipping) return { ok: false, reason: "delivery_address_incomplete" };
  for (const line of parsed.lines) {
    if (!/^\d{6,20}$/.test(line.size_reference) || !knownVariants.has(line.size_reference)) return { ok: false, reason: "variant_unknown" };
    if (line.quantity < 1 || line.unit_price === null || line.unit_price <= 0) return { ok: false, reason: "line_price_invalid" };
  }
  const carriage = parsed.shipping_price ?? 0;
  const sum = parsed.lines.reduce((n, l) => n + cents(l.unit_price as number) * l.quantity, 0) + cents(carriage);
  if (parsed.order_total === null || Math.abs(sum - cents(parsed.order_total)) > 1) return { ok: false, reason: "total_does_not_add_up" };
  return {
    ok: true, order: parsed,
    input: {
      order: {
        currency: "EUR", sourceName: "spartoo", sourceIdentifier: orderId, taxesIncluded: true, financialStatus: "PAID",
        tags: ["packlink_pending"], // what makes Packlink pick the order up
        customAttributes: [{ key: "Spartoo Order ID", value: orderId }], note: `Spartoo order id: ${orderId}`,
        lineItems: parsed.lines.map(l => ({ variantId: `gid://shopify/ProductVariant/${l.size_reference}`, quantity: l.quantity, priceSet: money(l.unit_price as number), requiresShipping: true })),
        shippingLines: [{ title: parsed.shipping_name || "Spartoo", code: "Shipment Spartoo", source: "spartoo", priceSet: money(carriage) }],
        transactions: [{ kind: "SALE", status: "SUCCESS", gateway: "spartoo", amountSet: money(parsed.order_total) }],
        shippingAddress: shipping, billingAddress: billing ?? shipping, buyerAcceptsMarketing: false,
        ...(email ? { email, customer: { toUpsert: { email, firstName: (billing ?? shipping).firstName, lastName: (billing ?? shipping).lastName } } } : {}),
      },
      options: { inventoryBehaviour: "DECREMENT_OBEYING_POLICY", sendReceipt: false, sendFulfillmentReceipt: false },
    },
  };
}

export type SpartooWriteDeps = {
  fetchImpl: typeof fetch; now: () => number;
  /** Creates the order in Shopify and returns its id and name. */
  createOrder: (input: { order: Record<string, unknown>; options: Record<string, unknown> }) => Promise<{ id: string; name: string }>;
  /** Looks for an order already created for this Spartoo id (after an interrupted attempt). */
  findOrder: (orderId: string) => Promise<{ id: string; name: string } | null>;
};
const GATE = { provider: "spartoo", market: "IT" } as const;
const MAX_PER_RUN = 25;

async function record(db: D1Like, now: number, market: string, orderId: string, action: string, status: string): Promise<void> {
  await db.prepare("INSERT INTO channel_writes (at, provider, market, order_id, action, status) VALUES (?1, 'spartoo', ?2, ?3, ?4, ?5)").bind(now, market, orderId, action, status).run();
}

/** Changes the state of an order at Spartoo; the reply carries a code, 1 means done. */
async function updateOrder(db: D1Like, env: SpartooEnv, deps: SpartooWriteDeps, market: SpartooMarket, orderId: string, current: number, target: 2 | 3, flow: "order_import" | "tracking", tracking?: string): Promise<boolean> {
  const plan = planOrderUpdate({ orderId, currentStatus: current, target, tracking });
  if (!plan.ok) { await record(db, deps.now(), market, orderId, `status_${target}`, plan.reason); return false; }
  let status = "failed";
  try {
    const raw = await writeSpartoo(env, "maj_orders", plan.params, { flow, item: orderId }, { fetchImpl: deps.fetchImpl }, market);
    // The result comes as <statut><id> in the documentation; the stock service was seen answering <errors>1</errors>.
    const root = parseXml(raw.body), statut = textOf(child(root, "statut"), "id"), errors = child(root, "errors");
    const error = textOf(child(errors, "error"), "id") || (errors?.text ?? "").trim();
    const code = Number((Number(statut) < 0 ? statut : error || statut) || textOf(root, "id") || root.text || "NaN");
    // Unreadable replies keep their element names only, never their content.
    status = Number.isFinite(code) ? explainSpartooCode("maj_orders", code) : `unparsed ${[root.name, ...root.children.map(c => c.name)].slice(0, 6).join(",")}`;
  } catch (error) { status = error instanceof Error ? error.message.slice(0, 80) : "failed"; }
  await record(db, deps.now(), market, orderId, `status_${target}`, status);
  return status === "ok" || status === "status_unchanged";
}

export type ImportRun = { waiting: number; would_import: number; imported: string[]; adopted: string[]; refused: Record<string, string>; accepted: number };
type Waiting = { order_id: string; market: SpartooMarket; status: string };

export async function importSpartooOrders(db: D1Like, env: SpartooEnv, deps: SpartooWriteDeps): Promise<ImportRun> {
  const run: ImportRun = { waiting: 0, would_import: 0, imported: [], adopted: [], refused: {}, accepted: 0 };
  const waiting = (await db.prepare(
    `SELECT c.order_id, c.market, c.status FROM channel_orders c LEFT JOIN shop_orders s ON s.source = 'spartoo' AND s.channel_order_id = c.order_id
     WHERE c.provider = 'spartoo' AND c.status IN ('2', '11') AND s.id IS NULL AND c.created_at > ?1 ORDER BY c.created_at LIMIT ?2`,
  ).bind(deps.now() - 12 * 86_400_000, MAX_PER_RUN).all<Waiting>()).results ?? [];
  run.waiting = waiting.length;
  if (waiting.length === 0) return run;
  for (const w of waiting) {
    if (!decideWrite(env, { ...GATE, flow: "order_import" }, w.order_id).allowed) { run.would_import++; continue; }
    const at = deps.now();
    if (!await claimOrder(db, "spartoo", w.order_id, at)) { run.refused[w.order_id] = "already_claimed_or_given_up"; continue; }
    const finish = (state: "created" | "failed", detail: string | null, shopOrder?: { id: string; name: string }) => closeClaim(db, "spartoo", w.order_id, state, detail, shopOrder?.id ?? null, deps.now());
    try {
      let created = await deps.findOrder(w.order_id), adopted = created !== null;
      if (!created) {
        const known = new Set(((await db.prepare("SELECT id FROM variants UNION SELECT DISTINCT json_extract(value, '$.variant') FROM shop_orders, json_each(shop_orders.lines) WHERE json_extract(value, '$.variant') IS NOT NULL").all<{ id: string }>()).results ?? []).map(r => r.id.split("/").pop() as string));
        const xml = await readSpartooOrderXml(env, { orderId: w.order_id, market: w.market }, { fetchImpl: deps.fetchImpl });
        const plan = planShopifyOrder(xml, w.order_id, known);
        if (!plan.ok) { run.refused[w.order_id] = plan.reason; await finish("failed", plan.reason); continue; }
        created = await deps.createOrder(plan.input);
      }
      await finish("created", adopted ? "adopted" : null, created);
      (adopted ? run.adopted : run.imported).push(created.name);
      if (w.status === "11" && await updateOrder(db, env, deps, w.market, w.order_id, 11, 2, "order_import")) {
        run.accepted++;
        await db.prepare("UPDATE channel_orders SET status = '2' WHERE provider = 'spartoo' AND order_id = ?1").bind(w.order_id).run();
      }
    } catch (error) {
      const message = safeReason(error);
      run.refused[w.order_id] = message;
      await finish("failed", message);
    }
  }
  return run;
}

// ---------------------------------------------------------------------------
// Tracking
// ---------------------------------------------------------------------------
/** Full address of the carrier page: Spartoo accepts it when the "home delivery" mode is active on the account. */
export function trackingLink(carrier: string | null, number: string): string | null {
  const n = encodeURIComponent(number.trim());
  if (/brt|bartolini/i.test(carrier ?? "") || /^179\d{12}$/.test(number)) return `https://services.brt.it/it/tracking?CD=${n}`;
  if (/fedex|tnt/i.test(carrier ?? "")) return `https://www.fedex.com/fedextrack/?trknbr=${n}`;
  if (/ups/i.test(carrier ?? "") || /^1Z[0-9A-Z]{16}$/i.test(number)) return `https://www.ups.com/track?tracknum=${n}`;
  if (/dhl/i.test(carrier ?? "")) return `https://www.dhl.com/it-it/home/tracking.html?tracking-id=${n}`;
  if (/gls/i.test(carrier ?? "")) return `https://gls-group.com/IT/it/servizi-online/ricerca-spedizioni?match=${n}`;
  return null;
}

export type TrackingRun = { waiting: number; would_send: number; sent: string[]; failed: string[]; no_link: string[] };
export async function sendSpartooTracking(db: D1Like, env: SpartooEnv & { SPARTOO_TRACKING_MODE?: string }, deps: SpartooWriteDeps): Promise<TrackingRun> {
  const run: TrackingRun = { waiting: 0, would_send: 0, sent: [], failed: [], no_link: [] };
  const rows = (await db.prepare(
    `SELECT c.order_id, c.market, c.status, s.name, s.tracking, s.carrier, l.url FROM channel_orders c JOIN shop_orders s ON s.source = 'spartoo' AND s.channel_order_id = c.order_id
     LEFT JOIN shop_parcel_links l ON l.order_id = s.id
     WHERE c.provider = 'spartoo' AND c.status IN ('2', '11') AND s.cancelled_at IS NULL AND s.shipped_at IS NOT NULL AND s.tracking IS NOT NULL ORDER BY s.shipped_at LIMIT ?1`,
  ).bind(MAX_PER_RUN).all<{ order_id: string; market: SpartooMarket; status: string; name: string; tracking: string; carrier: string | null; url: string | null }>()).results ?? [];
  run.waiting = rows.length;
  for (const r of rows) {
    if (!decideWrite(env, { ...GATE, flow: "tracking" }, r.order_id).allowed) { run.would_send++; continue; }
    // Every order carries the page of its own carrier. For a carrier not listed above, the page written on the Shopify shipment.
    const shopPage = parcelLink(r.url, r.tracking), page = trackingLink(r.carrier, r.tracking) ?? (shopPage && spartooTakesTracking(shopPage) ? shopPage : null);
    if (env.SPARTOO_TRACKING_MODE === "url" && !page) run.no_link.push(r.name);
    const tracking = env.SPARTOO_TRACKING_MODE === "url" ? page ?? r.tracking : r.tracking;
    // An order still to be accepted has to be accepted first: Spartoo allows "shipped" only from "accepted".
    const ready = r.status === "2" || await updateOrder(db, env, deps, r.market, r.order_id, 11, 2, "tracking");
    if (ready && await updateOrder(db, env, deps, r.market, r.order_id, 2, 3, "tracking", tracking)) {
      run.sent.push(r.name);
      await db.prepare("UPDATE channel_orders SET status = '3' WHERE provider = 'spartoo' AND order_id = ?1").bind(r.order_id).run();
    } else run.failed.push(r.name);
  }
  return run;
}
