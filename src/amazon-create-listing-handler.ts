import { getAmazonAccessToken, type AmazonCredentials } from "./amazon-auth";

/** Creates full Amazon IT listings (catalog + offer) for own-brand products.
 *  POST /internal/amazon/create-listing (Bearer DAILY_PULSE_ACCESS_TOKEN)
 *  mode SCHEMA: product type definition (required attrs + filtered property list).
 *  mode PREVIEW (default): Amazon VALIDATION_PREVIEW, writes nothing.
 *  mode LIVE: needs confirm "INVIA", max 40 items, one PUT per SKU, no retries. */
type Env = AmazonCredentials & { DAILY_PULSE_ACCESS_TOKEN?: string; AMAZON_SP_API_SELLER_ID?: string };
type Row = Record<string, unknown>;
const HOST = "https://sellingpartnerapi-eu.amazon.com";
const MARKET = "APJ6JRA9NG5V4";
const EU_MARKETS: Record<string, { id: string; locale: string }> = { IT: { id: "APJ6JRA9NG5V4", locale: "it_IT" }, DE: { id: "A1PA6795UKMFR9", locale: "de_DE" }, FR: { id: "A13V1IB3VIYZZH", locale: "fr_FR" }, ES: { id: "A1RKKUPIHCS9HS", locale: "es_ES" } };
function swapMarket(x: unknown, id: string): unknown {
  if (Array.isArray(x)) return x.map((v) => swapMarket(v, id));
  if (x && typeof x === "object") { const r: Row = {}; for (const [k, v] of Object.entries(x as Row)) r[k] = k === "marketplace_id" ? id : swapMarket(v, id); return r; }
  return x;
}
function eq(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function out(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
function o(x: unknown): Row { return x !== null && typeof x === "object" && !Array.isArray(x) ? x as Row : {}; }
async function call(method: string, url: string, token: string, body?: unknown): Promise<{ status: number; json: Row }> {
  const r = await fetch(url, {
    method, redirect: "manual", signal: AbortSignal.timeout(28000),
    headers: { "x-amz-access-token": token, Accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let j: Row = {};
  try { j = o(JSON.parse(await r.text())); } catch { j = {}; }
  return { status: r.status, json: j };
}

export async function handleAmazonCreateListingRequest(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== "/internal/amazon/create-listing") return null;
  if (request.method !== "POST") return out({ ok: false, error: "method_not_allowed" }, 405);
  const h = request.headers.get("Authorization") || "";
  const bearer = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  if (!eq(bearer, env.DAILY_PULSE_ACCESS_TOKEN || "")) return out({ ok: false, error: "unauthorized" }, 401);
  let input: Row;
  try { input = o(JSON.parse(await request.text())); } catch { return out({ ok: false, error: "invalid_json" }, 400); }
  const mode = input.mode === "LIVE" ? "LIVE" : input.mode === "SCHEMA" ? "SCHEMA" : "PREVIEW";
  const productType = typeof input.productType === "string" ? input.productType.replace(/[^A-Z_]/g, "") : "PANTS";
  const sellerId = env.AMAZON_SP_API_SELLER_ID || "";
  if (!/^[A-Z0-9]{8,30}$/.test(sellerId)) return out({ ok: false, error: "seller_id_missing" }, 500);
  let token: string;
  try { token = await getAmazonAccessToken(env); } catch { return out({ ok: false, error: "amazon_auth_failed" }, 502); }

  if (mode === "SCHEMA") {
    const d = await call("GET", HOST + "/definitions/2020-09-01/productTypes/" + productType + "?marketplaceIds=" + MARKET + "&requirements=LISTING&locale=it_IT", token);
    const link = o(o(d.json.schema).link).resource;
    if (typeof link !== "string") return out({ ok: false, http: d.status, detail: JSON.stringify(d.json).slice(0, 600) });
    const sr = await fetch(link, { signal: AbortSignal.timeout(25000) });
    const sc = o(JSON.parse(await sr.text()));
    const props = o(sc.properties);
    const re = new RegExp(typeof input.filter === "string" && input.filter ? input.filter : ".", "i");
    if (typeof input.filter === "string" && input.filter !== "." && input.filter !== "") {
      const rawSel: Row = {};
      for (const [k, v] of Object.entries(props)) if (re.test(k)) rawSel[k] = v;
      return out({ ok: true, raw: JSON.stringify(rawSel).slice(0, 150000) });
    }
    const sel: Row = {};
    for (const [k, v] of Object.entries(props)) {
      if (!re.test(k)) continue;
      const p = o(v);
      const items = o(p.items);
      const inner = o(items.properties);
      const innerKeys = Object.keys(inner).filter((x) => x !== "marketplace_id" && x !== "language_tag");
      const val = o(inner.value);
      sel[k] = { title: p.title, required: Array.isArray(sc.required) && (sc.required as string[]).includes(k), minItems: p.minItems, maxItems: p.maxItems, keys: innerKeys, enum: Array.isArray(val.enum) ? (val.enum as unknown[]).slice(0, 40) : undefined, enumNames: Array.isArray(val.enumNames) ? (val.enumNames as unknown[]).slice(0, 40) : undefined };
    }
    return out({ ok: true, productType, required: sc.required, groups: o(d.json.propertyGroups) && Object.entries(o(d.json.propertyGroups)).map(([g, v]) => [g, o(v).propertyNames]), variationThemes: d.json.variationThemes, props: sel });
  }

  const items = Array.isArray(input.items) ? input.items.map(o) : [];
  if (items.length === 0 || items.length > (mode === "LIVE" ? 40 : 100)) return out({ ok: false, error: "invalid_item_count" }, 400);
  if (mode === "LIVE" && input.confirm !== "INVIA") return out({ ok: false, error: "live_requires_confirm" }, 400);
  const mk = EU_MARKETS[typeof input.marketplace === "string" ? input.marketplace : "IT"] || EU_MARKETS.IT;
  const reqs = input.requirements === "LISTING_OFFER_ONLY" ? "LISTING_OFFER_ONLY" : "LISTING";
  const results: Row[] = [];
  for (const it of items) {
    const sku = typeof it.sku === "string" ? it.sku : "";
    if (!sku || sku.length > 80) { results.push({ sku, error: "bad_sku" }); continue; }
    const isPatch = input.method === "PATCH";
    const ptype = typeof it.productType === "string" ? it.productType : productType;
    const swapped = o(swapMarket(o(it.attributes), mk.id));
    const body = isPatch
      ? { productType: ptype, patches: Object.entries(swapped).map(([k, v]) => ({ op: "replace", path: "/attributes/" + k, value: v })) }
      : { productType: ptype, requirements: reqs, attributes: swapped };
    const u = HOST + "/listings/2021-08-01/items/" + encodeURIComponent(sellerId) + "/" + encodeURIComponent(sku) + "?marketplaceIds=" + mk.id + "&issueLocale=" + mk.locale + (mode === "LIVE" ? "" : "&mode=VALIDATION_PREVIEW&includedData=issues,identifiers");
    const r = await call(isPatch ? "PATCH" : "PUT", u, token, body);
    const issues = Array.isArray(r.json.issues) ? (r.json.issues as unknown[]).map(o) : [];
    results.push({
      sku, http: r.status, status: r.json.status, submissionId: r.json.submissionId,
      // The page Amazon would put it on: it knows some barcodes its catalogue search does not find.
      asin: (Array.isArray(r.json.identifiers) ? (r.json.identifiers as unknown[]).map(o) : []).map((x) => x.asin).find((x) => typeof x === "string" && x),
      detail: r.status >= 400 && !issues.length ? JSON.stringify(r.json.errors || r.json).slice(0, 600) : undefined,
      errors: issues.filter((x) => x.severity === "ERROR").map((x) => String(x.code) + ":" + JSON.stringify(x.attributeNames || "") + ":" + String(x.message).slice(0, 1200)),
      warnings: issues.filter((x) => x.severity !== "ERROR").map((x) => String(x.code) + ":" + JSON.stringify(x.attributeNames || "")),
    });
  }
  return out({ ok: true, mode, total: results.length, results });
}
