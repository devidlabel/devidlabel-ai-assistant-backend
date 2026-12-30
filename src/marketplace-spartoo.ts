import { decideWrite, type CutoverEnv } from "./marketplace-cutover.js";
import { validateOrderSnapshot, type MarketplaceCoreLedger, type OrderSnapshot } from "./marketplace-core-ledger.js";

/**
 * Spartoo marketplace adapter (web services, documented in the seller back office,
 * checked 2026-12-22). Increment 1: READ-ONLY order export + pure builders/planners
 * for the write services. There is NO provider write path here that bypasses
 * decideWrite(); with the current WRITER_LEVEL it is always refused.
 *
 * Privacy: the order parser never extracts customer/delivery names, addresses,
 * e-mail or phone. The future importer will need them and must add a separate,
 * explicit extraction (never logged, straight to Shopify).
 * The partner id is a credential: read only from env.SPARTOO_PARTNER_ID, sent only
 * in the POST body, never returned, logged or placed in an error message.
 */
export const SPARTOO_WS_BASE = "https://sws.spartoo.it/mp/";
/**
 * Spartoo runs one web-service host per country and each one only knows its own orders (back-office documentation in the
 * four languages, read on 2026-12-23). Products are managed once, on the home host.
 */
export const SPARTOO_WS_HOSTS = {
  IT: SPARTOO_WS_BASE, FR: "https://sws.spartoo.com/mp/", ES: "https://sws.spartoo.es/mp/", DE: "https://sws.spartoo.de/mp/",
} as const;
export type SpartooMarket = keyof typeof SPARTOO_WS_HOSTS;
export const SPARTOO_ACCOUNT = "devid-label";
const MAX_XML_CHARS = 5_000_000;
/** Product feeds are far larger than web-service replies; callers that parse a feed pass this bound explicitly. */
export const MAX_FEED_XML_CHARS = 80_000_000;
const MAX_DEPTH = 40;
const TIMEOUT_MS = 25_000;

// ---------------------------------------------------------------------------
// Minimal XML reader (Workers have no DOMParser). No DTD, no entities beyond the
// five XML ones and numeric references, bounded size and depth.
// ---------------------------------------------------------------------------
export type XmlNode = { name: string; text: string; children: XmlNode[] };

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos);/g, (_m, e: string) => {
    if (e === "amp") return "&";
    if (e === "lt") return "<";
    if (e === "gt") return ">";
    if (e === "quot") return '"';
    if (e === "apos") return "'";
    const code = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isSafeInteger(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code) : "";
  });
}

export function parseXml(input: string, maxChars: number = MAX_XML_CHARS): XmlNode {
  if (typeof input !== "string" || input.length === 0 || input.length > maxChars) throw new Error("spartoo_xml_invalid");
  const stack: XmlNode[] = [];
  let root: XmlNode | null = null;
  let pos = 0;
  function fail(): never { throw new Error("spartoo_xml_invalid"); }
  const addText = (value: string) => { if (stack.length) stack[stack.length - 1].text += value; };
  while (pos < input.length) {
    const lt = input.indexOf("<", pos);
    if (lt < 0) { if (input.slice(pos).trim() !== "") addText(decodeEntities(input.slice(pos))); break; }
    if (lt > pos) addText(decodeEntities(input.slice(pos, lt)));
    if (input.startsWith("<!--", lt)) {
      const end = input.indexOf("-->", lt + 4);
      if (end < 0) fail();
      pos = end + 3;
    } else if (input.startsWith("<![CDATA[", lt)) {
      const end = input.indexOf("]]>", lt + 9);
      if (end < 0 || !stack.length) fail();
      addText(input.slice(lt + 9, end));
      pos = end + 3;
    } else if (input.startsWith("<?", lt)) {
      const end = input.indexOf("?>", lt + 2);
      if (end < 0) fail();
      pos = end + 2;
    } else if (input.startsWith("<!", lt)) {
      fail(); // DOCTYPE / entity declarations are never accepted
    } else if (input.startsWith("</", lt)) {
      const end = input.indexOf(">", lt + 2);
      if (end < 0) fail();
      const name = input.slice(lt + 2, end).trim();
      const open = stack.pop();
      if (!open || open.name !== name) fail();
      open!.text = open!.text.trim();
      pos = end + 1;
    } else {
      const match = /^<([A-Za-z_][\w:.-]{0,63})/.exec(input.slice(lt, lt + 80));
      if (!match) fail();
      let i = lt + match![0].length, quote = "";
      for (; i < input.length; i++) {
        const ch = input[i];
        if (quote) { if (ch === quote) quote = ""; }
        else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === ">") break;
      }
      if (i >= input.length) fail();
      const selfClosing = input[i - 1] === "/";
      const node: XmlNode = { name: match![1], text: "", children: [] };
      if (stack.length) stack[stack.length - 1].children.push(node);
      else if (root) fail();
      else root = node;
      if (!selfClosing) {
        if (stack.length >= MAX_DEPTH) fail();
        stack.push(node);
      }
      pos = i + 1;
    }
  }
  if (stack.length || !root) fail();
  return root!;
}

export const child = (node: XmlNode | undefined, name: string): XmlNode | undefined =>
  node?.children.find(c => c.name === name);
export const childrenOf = (node: XmlNode | undefined, name: string): XmlNode[] =>
  node ? node.children.filter(c => c.name === name) : [];
export const textOf = (node: XmlNode | undefined, name: string): string => child(node, name)?.text ?? "";
function num(value: string): number | null {
  if (value.trim() === "") return null;
  const n = Number(value.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}
function intValue(value: string): number | null {
  const n = num(value);
  return n !== null && Number.isSafeInteger(n) ? n : null;
}

// ---------------------------------------------------------------------------
// Dates: the documented formats carry no timezone. We ASSUME Europe/Rome (same
// offset as Paris) until a probe on real orders proves otherwise.
// ---------------------------------------------------------------------------
export const SPARTOO_TIME_ZONE_ASSUMPTION = "Europe/Rome";
const rome = new Intl.DateTimeFormat("en-GB", {
  timeZone: SPARTOO_TIME_ZONE_ASSUMPTION, hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
});
function romeParts(ms: number): { y: number; mo: number; d: number; h: number; mi: number; s: number } {
  const p: Record<string, number> = {};
  for (const part of rome.formatToParts(new Date(ms))) if (part.type !== "literal") p[part.type] = Number(part.value);
  return { y: p.year, mo: p.month, d: p.day, h: p.hour, mi: p.minute, s: p.second };
}
function romeOffsetMs(ms: number): number {
  const p = romeParts(ms);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}
/** Spartoo wants AAAA-MM-GG:hh:mm:ss. */
export function toSpartooDate(ms: number): string {
  const p = romeParts(ms), z = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${z(p.y, 4)}-${z(p.mo)}-${z(p.d)}:${z(p.h)}:${z(p.mi)}:${z(p.s)}`;
}
/** Accepts "YYYY-MM-DD HH:mm:ss", "YYYY-MM-DDTHH:mm:ss" or "YYYY-MM-DD:HH:mm:ss". */
export function spartooLocalToIso(raw: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T:](\d{2}):(\d{2}):(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const naive = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  if (!Number.isFinite(naive)) return null;
  const first = naive - romeOffsetMs(naive);
  const utc = naive - romeOffsetMs(first);
  return new Date(utc).toISOString();
}

// ---------------------------------------------------------------------------
// Error codes and limits (from the service pages and "Vedi i limiti di chiamata").
// ---------------------------------------------------------------------------
export type SpartooService = "export_orders" | "export_returns" | "maj_orders" | "maj_stock_batch";
const SERVICES: Readonly<Record<SpartooService, { file: string; partnerParam: string; write: boolean }>> = {
  export_orders: { file: "xml_export_orders.php", partnerParam: "partenaire", write: false },
  export_returns: { file: "xml_export_returns.php", partnerParam: "partenaire", write: false },
  maj_orders: { file: "xml_maj_orders.php", partnerParam: "partenaire", write: true },
  // NB: the stock batch page documents "partner", not "partenaire".
  maj_stock_batch: { file: "xml_maj_stock_batch.php", partnerParam: "partner", write: true },
};
const COMMON_ERRORS: Readonly<Record<number, string>> = {
  1: "ok", [-1]: "partner_missing", [-2]: "partner_unknown", [-428]: "account_inactive", [-429]: "rate_limited",
};
const SERVICE_ERRORS: Readonly<Record<SpartooService, Readonly<Record<number, string>>>> = {
  export_orders: { [-3]: "date_or_oid_missing", [-4]: "date_format_invalid" },
  export_returns: { [-3]: "date_or_id_missing", [-4]: "date_format_invalid" },
  maj_orders: {
    [-5]: "oid_or_statut_missing", [-6]: "order_not_found", [-8]: "tracking_invalid", [-9]: "status_unchanged",
    [-10]: "status_unknown", [-11]: "xml_missing", [-14]: "product_not_found", [-17]: "crossdock_parcel_required",
    [-19]: "order_history_problem", [-26]: "return_open", [-27]: "already_cancelled", [-28]: "order_not_found",
    [-29]: "unknown_error", [-30]: "order_too_old_for_status_3",
  },
  maj_stock_batch: {
    [-11]: "xml_missing", [-13]: "size_reference_missing", [-15]: "xml_syntax", [-18]: "stock_identical",
    [-20]: "size_no_longer_valid", [-31]: "size_reference_unknown",
  },
};
export function explainSpartooCode(service: SpartooService, code: number | null): string {
  if (code === null) return "unparsed";
  return COMMON_ERRORS[code] ?? SERVICE_ERRORS[service][code] ?? `code_${code}`;
}

/** Rolling-hour call limits as documented; use at most `safe` (half) to keep headroom. */
export function spartooHourlyLimits(input: { products: number; sizes: number; ordersLastMonth: number }) {
  const p = Math.max(0, Math.floor(input.products)), s = Math.max(0, Math.floor(input.sizes));
  const o = Math.max(0, Math.floor(input.ordersLastMonth));
  const limits = {
    import_and_stock_batch: Math.max(10, Math.floor(p / 100)),
    export_and_status_products: p * 2,
    stock_unit: Math.min(20_000, Math.max(1_000, Math.floor(s / 10))),
    orders_and_returns: Math.max(100, o * 10),
  };
  return {
    limits,
    safe: Object.fromEntries(Object.entries(limits).map(([k, v]) => [k, Math.floor(v / 2)])) as typeof limits,
    min_minutes_between_stock_batches: Math.ceil(60 / Math.max(1, Math.floor(limits.import_and_stock_batch / 2))),
  };
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------
export type SpartooEnv = CutoverEnv & { SPARTOO_PARTNER_ID?: string };
export type SpartooDeps = { fetchImpl?: typeof fetch };
export type SpartooRawResponse = { http: number; body: string };

export function spartooConfigured(env: SpartooEnv): boolean {
  return typeof env.SPARTOO_PARTNER_ID === "string" && env.SPARTOO_PARTNER_ID.trim().length >= 8;
}

/** Short, plain description of a transport failure. Dropped if it could hold the partner id or any long identifier. */
function safeFailureDetail(cause: unknown, secret: string | undefined): string | null {
  const text = (cause instanceof Error ? cause.message : "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!text || /[^A-Za-z0-9 .,'()-]/.test(text) || /[0-9a-f]{12,}/i.test(text)) return null;
  const key = (secret ?? "").trim();
  return key && text.toLowerCase().includes(key.toLowerCase()) ? null : text;
}

async function post(env: SpartooEnv, service: SpartooService, params: Record<string, string>, deps: SpartooDeps, market: SpartooMarket = "IT"): Promise<SpartooRawResponse> {
  if (!spartooConfigured(env)) throw new Error("spartoo_partner_id_missing");
  const def = SERVICES[service], partner = (env.SPARTOO_PARTNER_ID as string).trim();
  // The Italian pages call the parameters "partenaire"/"statut", the other countries "partner"/"status": abroad both are sent.
  const body = new URLSearchParams({
    ...params, [def.partnerParam]: partner,
    ...(market === "IT" ? {} : { partner, partenaire: partner, ...(params.statut === undefined ? {} : { status: params.statut }) }),
  });
  let response: Response;
  try {
    // Redirects are never followed: the POST body carries the partner id and must only go to the documented host.
    response = await (deps.fetchImpl ?? fetch)(SPARTOO_WS_HOSTS[market] + def.file, {
      method: "POST", redirect: "manual",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/xml,text/xml" },
      body, signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (cause) {
    const name = cause instanceof Error ? cause.name : "";
    if (name === "TimeoutError" || name === "AbortError") throw new Error("spartoo_timeout");
    const failure = new Error("spartoo_request_failed") as Error & { detail?: string };
    failure.detail = safeFailureDetail(cause, env.SPARTOO_PARTNER_ID) ?? undefined;
    throw failure;
  }
  if (response.status >= 300 && response.status < 400) throw new Error(`spartoo_redirect_${response.status}`);
  const text = await response.text();
  if (text.length > MAX_XML_CHARS) throw new Error("spartoo_response_too_large");
  return { http: response.status, body: text };
}

/** Read-only export of orders since `sinceMs` (optionally one status). */
export async function readSpartooOrders(
  env: SpartooEnv, options: { sinceMs: number; status?: number; market?: SpartooMarket }, deps: SpartooDeps = {},
): Promise<{ http: number; code: number | null; code_text: string; orders: SpartooOrder[]; shape: ReturnType<typeof spartooResponseShape> }> {
  const params: Record<string, string> = { date: toSpartooDate(options.sinceMs) };
  if (options.status !== undefined) {
    if (!Number.isSafeInteger(options.status) || options.status < 0 || options.status > 999) throw new Error("spartoo_status_invalid");
    params.statut = String(options.status);
  }
  const raw = await post(env, "export_orders", params, deps, options.market ?? "IT");
  const parsed = parseSpartooOrders(raw.body);
  return { http: raw.http, code: parsed.code, code_text: explainSpartooCode("export_orders", parsed.code), orders: parsed.orders, shape: spartooResponseShape(raw.body) };
}

/**
 * One order in full, addresses included, for the importer only. The text goes straight into the Shopify order: callers
 * must never store or log it.
 */
export async function readSpartooOrderXml(env: SpartooEnv, options: { orderId: string; market: SpartooMarket }, deps: SpartooDeps = {}): Promise<string> {
  if (!TOKEN_RE.test(options.orderId)) throw new Error("spartoo_order_id_invalid");
  const raw = await post(env, "export_orders", { oID: options.orderId }, deps, options.market);
  if (raw.http !== 200) throw new Error(`spartoo_order_http_${raw.http}`);
  return raw.body;
}

// ---------------------------------------------------------------------------
// Returns. One product each; this service carries no customer data.
// ---------------------------------------------------------------------------
/** Documented states: 2 to be received, 3 refused, 4 received and accepted, 5 settled, 7 refund, 14 waiting for the label. Seen live too: 10 cancelled. */
export const SPARTOO_RETURN_CLOSED: ReadonlySet<number> = new Set([4, 5, 7]);
export type SpartooReturn = { id: string; order_id: string; status_id: number | null; status_name: string; created_at_iso: string | null; reason: string; reference: string; name: string; size: string };

export function parseSpartooReturns(xml: string): { code: number | null; returns: SpartooReturn[] } {
  const root = parseXml(xml);
  if (root.name !== "root") throw new Error("spartoo_xml_unexpected_root");
  const list = child(root, "returns"), entries = childrenOf(list, "return");
  // Code 1 is "no error"; the other codes come at the root or inside an entry. <statut> repeats the filter, unless negative.
  const errors = [child(root, "errors"), ...entries.map(r => child(r, "errors"))].flatMap(e => childrenOf(e, "error")).map(e => intValue(textOf(e, "id"))).filter(id => id !== 1);
  const statut = intValue(textOf(child(root, "statut"), "id"));
  const code = errors.length > 0 ? errors[0] : statut !== null && statut < 0 ? statut : list !== undefined ? 1 : null;
  if (code !== 1) return { code, returns: [] };
  return {
    code, returns: entries.map(r => {
      const p = child(r, "product");
      return {
        id: textOf(r, "return_id"), order_id: textOf(r, "order").replace(/[^A-Za-z0-9]/g, ""), status_id: intValue(textOf(r, "return_status")), status_name: textOf(r, "return_status_name"),
        created_at_iso: spartooLocalToIso(textOf(r, "return_date")), reason: textOf(r, "return_reason"),
        reference: textOf(p, "products_reference"), name: textOf(p, "products_name"), size: textOf(p, "products_size"),
      };
    }).filter(r => r.id !== "" && r.order_id !== ""),
  };
}

/** Returns opened since `sinceMs`. The page asks for a "timestamp" and does not say which: the date of the orders service first, then seconds. */
export async function readSpartooReturns(env: SpartooEnv, options: { sinceMs: number; market: SpartooMarket }, deps: SpartooDeps = {}): Promise<{ code: number | null; code_text: string; date_format: "date" | "seconds"; returns: SpartooReturn[] }> {
  const read = async (date: string) => parseSpartooReturns((await post(env, "export_returns", { date }, deps, options.market)).body);
  const first = await read(toSpartooDate(options.sinceMs));
  if (first.code !== -3 && first.code !== -4) return { ...first, code_text: explainSpartooCode("export_returns", first.code), date_format: "date" };
  const second = await read(String(Math.floor(options.sinceMs / 1000)));
  return { ...second, code_text: explainSpartooCode("export_returns", second.code), date_format: "seconds" };
}

/**
 * The ONLY entry point for write services. Refused unless the cutover registry
 * allows this exact channel and item (order id / SKU). Today always refused.
 */
export async function writeSpartoo(
  env: SpartooEnv, service: "maj_orders" | "maj_stock_batch", params: Record<string, string>,
  gate: { flow: "stock" | "price" | "order_import" | "tracking" | "cancellation_return" | "catalog"; item: string },
  deps: SpartooDeps = {}, market: SpartooMarket = "IT",
): Promise<{ http: number; body: string }> {
  const decision = decideWrite(env, { provider: "spartoo", market: "IT", flow: gate.flow }, gate.item);
  if (!decision.allowed) throw new Error(`spartoo_write_blocked:${decision.reason}`);
  return post(env, service, params, deps, market);
}

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------
export type SpartooOrderLine = {
  reference: string; size: string; size_reference: string; quantity: number;
  unit_price: number | null; final_price: number | null; name: string; brand: string; color: string;
};
export type SpartooOrder = {
  id: string; status_id: number | null; status_name: string;
  purchased_at_raw: string; purchased_at_iso: string | null; modified_at_raw: string; modified_at_iso: string | null;
  shipping_name: string; payment_method: string; order_total: number | null; shipping_price: number | null;
  delivery_country: string; relay_delivery: boolean; lines: SpartooOrderLine[]; line_errors: string[];
};

/** Structure of an orders reply, without any order content: element names, counts and the status block only. */
export function spartooResponseShape(xml: string): { root: string; children: string[]; order_count: number; statut: { id: string; description: string } | null } | null {
  try {
    const root = parseXml(xml);
    const statut = child(root, "statut");
    const safe = (value: string) => value.replace(/\s+/g, " ").trim().slice(0, 80);
    return {
      root: root.name,
      children: [...new Set(root.children.map(c => c.name))].slice(0, 12),
      order_count: childrenOf(child(root, "orders"), "order").length,
      statut: statut ? { id: safe(textOf(statut, "id")), description: safe(textOf(statut, "description")) } : null,
    };
  } catch { return null; }
}

export function parseSpartooOrders(xml: string): { code: number | null; orders: SpartooOrder[] } {
  const root = parseXml(xml);
  if (root.name !== "root") throw new Error("spartoo_xml_unexpected_root");
  // The service documents a <statut> block, but a successful export (verified live on 2026-12-22) answers
  // `<root><errors/><orders>...</orders></root>` with NO <statut>. Success = orders container present and
  // no <error> children at root level. Anything else without a statut stays null (= unparsed, never ok).
  const statutCode = intValue(textOf(child(root, "statut"), "id"));
  const ordersNode = child(root, "orders");
  const rootErrors = childrenOf(child(root, "errors"), "error").length;
  const code = statutCode !== null ? statutCode : (ordersNode !== undefined && rootErrors === 0 ? 1 : null);
  const orders: SpartooOrder[] = [];
  for (const o of childrenOf(ordersNode, "order")) {
    const delivery = child(o, "delivery"), relay = child(delivery, "relay_info");
    const lines: SpartooOrderLine[] = [], lineErrors: string[] = [];
    for (const p of childrenOf(child(o, "products"), "product")) {
      const quantity = intValue(textOf(p, "products_qty"));
      if (quantity === null || quantity < 0) { lineErrors.push("line_quantity_invalid"); continue; }
      lines.push({
        reference: textOf(p, "products_reference"), size: textOf(p, "products_size"),
        size_reference: textOf(p, "products_size_reference"), quantity,
        unit_price: num(textOf(p, "products_price_unit_with_reduce")) ?? num(textOf(p, "products_price_unit")),
        final_price: num(textOf(p, "products_final_price")), name: textOf(p, "products_name"),
        brand: textOf(p, "products_manufacturers"), color: textOf(p, "products_color"),
      });
    }
    for (const e of childrenOf(child(o, "errors"), "error")) lineErrors.push(`order_error_${textOf(e, "id") || "unknown"}`);
    const modified = textOf(o, "last_modified");
    orders.push({
      id: textOf(o, "orders_id"), status_id: intValue(textOf(o, "orders_status_id")),
      status_name: textOf(o, "orders_status_name"),
      purchased_at_raw: textOf(o, "date_purchased"), purchased_at_iso: spartooLocalToIso(textOf(o, "date_purchased")), modified_at_raw: modified,
      modified_at_iso: spartooLocalToIso(modified),
      shipping_name: textOf(o, "shipping_name"), payment_method: textOf(o, "payment_method"),
      order_total: num(textOf(o, "order_total")), shipping_price: num(textOf(o, "shipping_price")),
      delivery_country: relay ? textOf(relay, "relay_country_iso") : textOf(delivery, "delivery_country"),
      relay_delivery: relay !== undefined, lines, line_errors: lineErrors,
    });
  }
  return { code, orders };
}

function runShape(value: string): string {
  let out = "", prev = "", count = 0;
  const flush = () => { if (prev) out += count > 1 ? `${prev}{${count}}` : prev; };
  for (const ch of value.slice(0, 40)) {
    const cls = /[0-9]/.test(ch) ? "9" : /[A-Za-z]/.test(ch) ? "A" : ch;
    if (cls === prev) count++; else { flush(); prev = cls; count = 1; }
  }
  flush();
  return out || "(empty)";
}

/** Counts and shapes only: safe to return from an internal endpoint (no personal data). */
export function summarizeSpartooOrders(orders: readonly SpartooOrder[]): Record<string, unknown> {
  const byStatus: Record<string, number> = {}, refShapes: Record<string, number> = {}, sizeShapes: Record<string, number> = {};
  const examples: string[] = [];
  let lines = 0, relay = 0, withErrors = 0, badTime = 0;
  const countries: Record<string, number> = {};
  for (const o of orders) {
    const key = `${o.status_id ?? "?"}:${o.status_name || "?"}`;
    byStatus[key] = (byStatus[key] ?? 0) + 1;
    countries[o.delivery_country || "?"] = (countries[o.delivery_country || "?"] ?? 0) + 1;
    if (o.relay_delivery) relay++;
    if (o.line_errors.length) withErrors++;
    if (o.modified_at_iso === null) badTime++;
    for (const l of o.lines) {
      lines++;
      const r = runShape(l.reference), s = runShape(l.size_reference);
      refShapes[r] = (refShapes[r] ?? 0) + 1;
      sizeShapes[s] = (sizeShapes[s] ?? 0) + 1;
      if (examples.length < 3 && /^[A-Za-z0-9._-]{1,64}$/.test(l.reference) && /^[A-Za-z0-9._-]{1,80}$/.test(l.size_reference))
        examples.push(`${l.reference} | ${l.size_reference}`);
    }
  }
  return {
    orders: orders.length, lines, by_status: byStatus, by_delivery_country: countries,
    relay_deliveries: relay, orders_with_errors: withErrors, orders_with_unparsed_time: badTime,
    reference_shapes: refShapes, size_reference_shapes: sizeShapes, reference_examples: examples,
    time_zone_assumption: SPARTOO_TIME_ZONE_ASSUMPTION, customer_data_returned: false,
  };
}

const TOKEN_RE = /^[A-Za-z0-9][A-Za-z0-9.:_/-]{0,179}$/;
const slug = (value: string, max: number) => value.replace(/[^A-Za-z0-9.:_/-]/g, "_").slice(0, max);

export type PreparedSpartooObservation = { snapshot: OrderSnapshot; needsReview: boolean };

/** Orders -> ledger snapshots (same validator as Amazon). SKU mapping is UNVERIFIED -> seller_sku null. */
export function prepareSpartooOrderObservations(orders: readonly SpartooOrder[]): PreparedSpartooObservation[] {
  const seen = new Set<string>();
  const out: PreparedSpartooObservation[] = [];
  for (const o of orders) {
    if (!TOKEN_RE.test(o.id) || seen.has(o.id) || o.modified_at_iso === null || o.lines.length < 1 || o.lines.length > 200)
      throw new Error("spartoo_order_stage_invalid_order");
    seen.add(o.id);
    const items = o.lines.map((l, i) => ({
      line_id: slug(`${i + 1}:${l.reference}:${l.size_reference || l.size}`, 170),
      seller_sku: null, quantity_ordered: l.quantity, quantity_fulfilled: null,
    }));
    const snapshot = validateOrderSnapshot({
      provider: "spartoo", account: SPARTOO_ACCOUNT, order_id: o.id, marketplace_id: "spartoo",
      source_updated_at: o.modified_at_iso,
      fulfillment_status: o.status_id === null ? null : String(o.status_id),
      fulfillment_owner: "MERCHANT", items,
    });
    out.push({ snapshot, needsReview: true });
  }
  return out;
}

export async function stageSpartooOrdersReadOnly(
  orders: readonly SpartooOrder[], ledger: Pick<MarketplaceCoreLedger, "observeMarketplaceOrder">,
): Promise<Record<string, unknown>> {
  const prepared = prepareSpartooOrderObservations(orders);
  let recorded = 0, duplicate = 0, stale = 0;
  for (const { snapshot } of prepared) {
    const outcome = await ledger.observeMarketplaceOrder(snapshot);
    if (outcome.status === "RECORDED") recorded++;
    else if (outcome.status === "DUPLICATE") duplicate++;
    else if (outcome.status === "STALE") stale++;
    else throw new Error("spartoo_order_stage_unverified_ledger_outcome");
  }
  return {
    ok: true, source: "mare_spartoo_order_shadow_intake", scanned: prepared.length, recorded, duplicate, stale,
    needs_review: prepared.length, import_state: "SHADOW_ONLY", sku_mapping_verified: false,
    provider_write_calls: 0, can_advance_checkpoint: false,
  };
}

// ---------------------------------------------------------------------------
// Order status update planning (pure). Mirrors the documented transitions.
// ---------------------------------------------------------------------------
export type SpartooParcel = { tracking: string; products: ReadonlyArray<{ reference: string; size: string }> };
export type OrderUpdatePlan =
  | { ok: true; service: "maj_orders"; params: Record<string, string> }
  | { ok: false; reason: string };

/** A parcel number, or the full address of the carrier page (home-delivery mode). */
const TRACKING_RE = /^(?:[A-Za-z0-9][A-Za-z0-9._-]{3,63}|https:\/\/[a-z0-9.-]+\/[A-Za-z0-9/._?=&%#:+~,-]{4,180})$/;
export const spartooTakesTracking = (value: string): boolean => TRACKING_RE.test(value);
const REF_RE = /^[A-Za-z0-9._-]{1,64}$/;
const SIZE_REF_RE = /^[A-Za-z0-9._-]{1,80}$/;
const xmlEscape = (v: string) => v.replace(/[<>&"']/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[c] as string));
const cdata = (v: string) => `<![CDATA[${v.replace(/]]>/g, "]]]]><![CDATA[>")}]]>`;

export function buildParcelXml(parcels: readonly SpartooParcel[]): string {
  if (parcels.length < 1 || parcels.length > 20) throw new Error("spartoo_parcels_invalid");
  const body = parcels.map(p => {
    if (!TRACKING_RE.test(p.tracking) || p.products.length < 1 || p.products.length > 200 ||
        p.products.some(x => !REF_RE.test(x.reference) || typeof x.size !== "string" || x.size.length > 40))
      throw new Error("spartoo_parcels_invalid");
    return `<parcel><tracking>${xmlEscape(p.tracking)}</tracking><products>${p.products.map(x =>
      `<product><products_reference>${xmlEscape(x.reference)}</products_reference><products_size>${cdata(x.size)}</products_size></product>`).join("")}</products></parcel>`;
  }).join("");
  return `<root>${body}</root>`;
}

export function planOrderUpdate(input: {
  orderId: string; currentStatus: number; target: 2 | 3 | 41 | 45 | 47;
  tracking?: string; parcels?: readonly SpartooParcel[];
}): OrderUpdatePlan {
  const { currentStatus: cur, target } = input;
  if (!TOKEN_RE.test(input.orderId)) return { ok: false, reason: "order_id_invalid" };
  if (cur === target) return { ok: false, reason: "status_unchanged" };
  if (target === 2 && cur !== 11) return { ok: false, reason: "status_2_only_from_11" };
  if (target === 3 && cur !== 2) return { ok: false, reason: "status_3_only_from_2" };
  if (target === 41 && (cur === 3 || cur === 41)) return { ok: false, reason: "status_41_not_from_3_or_41" };
  if ((target === 45 || target === 47) && cur !== 3) return { ok: false, reason: "status_45_47_only_from_3" };
  if (target === 3) {
    if (input.parcels !== undefined) {
      // Multi-parcel mode REPLACES statut/tracking_number and moves the order itself.
      return { ok: true, service: "maj_orders", params: { oID: input.orderId, xml: buildParcelXml(input.parcels) } };
    }
    if (typeof input.tracking !== "string" || !TRACKING_RE.test(input.tracking)) return { ok: false, reason: "tracking_required_or_invalid" };
    return { ok: true, service: "maj_orders", params: { oID: input.orderId, statut: "3", tracking_number: input.tracking } };
  }
  return { ok: true, service: "maj_orders", params: { oID: input.orderId, statut: String(target) } };
}

// ---------------------------------------------------------------------------
// Stock / price batch (pure builder + response parser)
// ---------------------------------------------------------------------------
export type SpartooStockSize = {
  size_reference: string; quantity: number;
  /** price per Spartoo language code (e.g. IT, FR, DE, ES), 2 decimals max. */
  prices?: Readonly<Record<string, number>>;
};
export type SpartooStockProduct = { reference_partenaire: string; sizes: readonly SpartooStockSize[] };
export const SPARTOO_MAX_SIZES_PER_CALL = 2000; // conservative: the service documents no maximum

export function buildStockBatchXml(products: readonly SpartooStockProduct[]): string {
  if (products.length < 1 || products.length > 1000) throw new Error("spartoo_stock_batch_invalid");
  let sizes = 0;
  const xml = products.map(p => {
    if (!REF_RE.test(p.reference_partenaire) || p.sizes.length < 1) throw new Error("spartoo_stock_batch_invalid");
    return `<product><reference_partenaire>${xmlEscape(p.reference_partenaire)}</reference_partenaire><size_list>${p.sizes.map(s => {
      if (!SIZE_REF_RE.test(s.size_reference) || !Number.isSafeInteger(s.quantity) || s.quantity < 0 || s.quantity > 100_000)
        throw new Error("spartoo_stock_batch_invalid");
      sizes++;
      let languages = "";
      if (s.prices && Object.keys(s.prices).length) {
        languages = `<languages>${Object.entries(s.prices).map(([code, price]) => {
          if (!/^[A-Z]{2}$/.test(code) || !Number.isFinite(price) || price <= 0 || price > 100_000 || Math.round(price * 100) / 100 !== price)
            throw new Error("spartoo_stock_batch_invalid");
          return `<language><code>${code}</code><product_price>${price.toFixed(2)}</product_price></language>`;
        }).join("")}</languages>`;
      }
      return `<size><size_reference>${xmlEscape(s.size_reference)}</size_reference><size_quantity>${s.quantity}</size_quantity>${languages}</size>`;
    }).join("")}</size_list></product>`;
  }).join("");
  if (sizes > SPARTOO_MAX_SIZES_PER_CALL) throw new Error("spartoo_stock_batch_too_large");
  return `<catalogue><products>${xml}</products></catalogue>`;
}

/** Splits products so that each call stays under SPARTOO_MAX_SIZES_PER_CALL sizes. */
export function chunkStockBatch(products: readonly SpartooStockProduct[]): SpartooStockProduct[][] {
  const chunks: SpartooStockProduct[][] = [];
  let current: SpartooStockProduct[] = [], sizes = 0;
  for (const p of products) {
    if (p.sizes.length > SPARTOO_MAX_SIZES_PER_CALL) throw new Error("spartoo_stock_batch_too_large");
    if (current.length && (sizes + p.sizes.length > SPARTOO_MAX_SIZES_PER_CALL || current.length >= 1000)) {
      chunks.push(current); current = []; sizes = 0;
    }
    current.push(p); sizes += p.sizes.length;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

/**
 * The code of one size in a stock reply: written directly (<errors>1</errors>) or as a list, the shape of the other services
 * (<errors><error><id>-18</id>...</error></errors>). With several entries, the first one that is a real problem.
 */
function sizeReplyCode(errors: XmlNode | undefined): number | null {
  const direct = intValue(errors?.text ?? "");
  if (direct !== null) return direct;
  const codes = childrenOf(errors, "error").map(e => intValue(textOf(e, "id") || e.text)).filter((c): c is number => c !== null);
  return codes.find(c => c !== 1 && c !== -18) ?? codes[0] ?? null;
}

/** One element of an unreadable entry: its names, and a value only when it is a short number. */
const shapeOf = (node: XmlNode): string =>
  node.children.length ? `${node.name}(${node.children.map(c => (/^-?\d{1,4}$/.test(c.text.trim()) ? `${c.name}=${c.text.trim()}` : c.name)).join("+")})` : node.name;

export function parseStockBatchResponse(xml: string): { top_code: number | null; by_code: Record<string, number>; failed_sizes: number; unread?: string } {
  const reply = parseXml(xml);
  // Read live on 2026-12-29: the service answers <root><errors>1</errors><catalogue>...</catalogue></root>, not the bare
  // <catalogue> of its documentation. A refusal of the whole call may come without any catalogue.
  const catalogue = reply.name === "root" ? child(reply, "catalogue") : reply.name === "catalogue" ? reply : undefined;
  const holder = reply.name === "root" ? reply : catalogue;
  const top = child(holder, "errors") ? intValue(textOf(holder, "errors")) : null;
  if (!catalogue) {
    if (reply.name === "root" && top !== null && top !== 1) return { top_code: top, by_code: {}, failed_sizes: 0 };
    throw new Error("spartoo_xml_unexpected_root");
  }
  const byCode: Record<string, number> = {};
  let failed = 0, unread = "";
  for (const p of childrenOf(child(catalogue, "products"), "product"))
    for (const s of childrenOf(child(p, "size_list"), "size")) {
      const code = sizeReplyCode(child(s, "errors"));
      const label = explainSpartooCode("maj_stock_batch", code);
      byCode[label] = (byCode[label] ?? 0) + 1;
      // What an entry without a readable code looks like (names and short codes, no free text), to learn what it means.
      if (code === null && !unread) unread = `product_errors=${textOf(p, "errors").slice(0, 20)} size=${s.children.map(c => `${c.name}:${c.children.length ? c.children.map(shapeOf).join("+") : c.text.slice(0, 20)}`).join(",")}`.slice(0, 200);
      // -18 (stock identical) is benign: nothing to change.
      if (code !== 1 && code !== -18) failed++;
    }
  return { top_code: top, by_code: byCode, failed_sizes: failed, ...(unread ? { unread } : {}) };
}
