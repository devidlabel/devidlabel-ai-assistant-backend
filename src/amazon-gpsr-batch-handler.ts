import { getAmazonAccessToken, type AmazonCredentials } from "./amazon-auth";
import { handleAmazonCreateListingRequest } from "./amazon-create-listing-handler";

/** Batch GPSR contact patcher for EXISTING Amazon IT offers.
 *  POST /internal/amazon/gpsr-batch  (Bearer DAILY_PULSE_ACCESS_TOKEN)
 *  Default mode is VALIDATION_PREVIEW: nothing is written to Amazon.
 *  LIVE requires {"mode":"LIVE","confirm":"INVIA"} and at most 25 SKUs.
 *  Never overwrites a GPSR attribute that already has a value.
 *  Never touches price, quantity, Channable or Shopify. No retries on live writes. */
type Env = AmazonCredentials & { DAILY_PULSE_ACCESS_TOKEN?: string; AMAZON_SP_API_SELLER_ID?: string };
type Row = Record<string, unknown>;
const HOST = "https://sellingpartnerapi-eu.amazon.com";
const MARKETS: Record<string, string> = { IT: "APJ6JRA9NG5V4", DE: "A1PA6795UKMFR9", FR: "A13V1IB3VIYZZH", ES: "A1RKKUPIHCS9HS" };
let MARKET = MARKETS.IT;
const MAX_PREVIEW = 100;
const MAX_LIVE = 25;

function equal(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function respond(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
function obj(x: unknown): Row { return x !== null && typeof x === "object" && !Array.isArray(x) ? x as Row : {}; }
function present(x: unknown): boolean { return Array.isArray(x) && x.length > 0; }
async function readJson(resp: Response): Promise<Row | null> {
  try { const s = await resp.text(); return s.length <= 512000 ? obj(JSON.parse(s)) : null; } catch { return null; }
}
async function amz(method: string, url: string, token: string, body?: unknown): Promise<{ status: number; json: Row | null }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const resp = await fetch(url, {
      method, redirect: "manual", signal: AbortSignal.timeout(25000),
      headers: { "x-amz-access-token": token, Accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    // Only idempotent reads and previews are retried on throttling; live writes are sent once by the caller.
    if (resp.status === 429 && attempt < 2 && (method === "GET" || url.includes("mode=VALIDATION_PREVIEW"))) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    return { status: resp.status, json: await readJson(resp) };
  }
  return { status: 429, json: null };
}

export async function handleAmazonGpsrBatchRequest(request: Request, env: Env): Promise<Response | null> {
  const createResponse = await handleAmazonCreateListingRequest(request, env);
  if (createResponse) return createResponse;
  const url = new URL(request.url);
  if (url.pathname !== "/internal/amazon/gpsr-batch") return null;
  if (request.method !== "POST") return respond({ ok: false, error: "method_not_allowed" }, 405);
  const header = request.headers.get("Authorization") || "";
  const bearer = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!equal(bearer, env.DAILY_PULSE_ACCESS_TOKEN || "")) return respond({ ok: false, error: "unauthorized" }, 401);
  let input: Row;
  let rawBody = "";
  try { rawBody = await request.text(); input = obj(JSON.parse(rawBody)); } catch (e) { return respond({ ok: false, error: "invalid_json", received_length: rawBody.length, content_type: request.headers.get("content-type"), detail: String(e).slice(0, 120), head: rawBody.slice(0, 40) }, 400); }
  const live = input.mode === "LIVE";
  if (live && input.confirm !== "INVIA") return respond({ ok: false, error: "live_requires_confirm" }, 400);
  MARKET = MARKETS[typeof input.marketplace === "string" ? input.marketplace : "IT"] || MARKETS.IT;
  const skus = Array.isArray(input.skus) ? input.skus.filter((s): s is string => typeof s === "string" && s.length > 0 && s.length <= 80) : [];
  if (skus.length === 0 || skus.length > (live ? MAX_LIVE : MAX_PREVIEW)) return respond({ ok: false, error: "invalid_sku_count", max: live ? MAX_LIVE : MAX_PREVIEW }, 400);
  const mfr = typeof input.manufacturer === "string" ? input.manufacturer.trim() : "";
  const rp = typeof input.responsible === "string" ? input.responsible.trim() : "";
  const attest = input.attest === true;
  const overwrite = input.overwrite === true;
  const okContact = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) || /^https:\/\/[^\s]+$/.test(v);
  if (input.mode !== "INSPECT" && input.mode !== "SCHEMA" && input.mode !== "DIAG" && (!okContact(mfr) || !okContact(rp))) return respond({ ok: false, error: "invalid_contacts" }, 400);
  const sellerId = env.AMAZON_SP_API_SELLER_ID || "";
  if (!/^[A-Z0-9]{8,30}$/.test(sellerId)) return respond({ ok: false, error: "seller_id_missing" }, 500);
  let token: string;
  try { token = await getAmazonAccessToken(env); } catch { return respond({ ok: false, error: "amazon_auth_failed" }, 502); }

  if (input.mode === "DIAG") {
    const rows: Row[] = [];
    for (const sku of skus.slice(0, 40)) {
      const g = await amz("GET", HOST + "/listings/2021-08-01/items/" + encodeURIComponent(sellerId) + "/" + encodeURIComponent(sku) + "?marketplaceIds=" + MARKET + "&includedData=summaries,issues&issueLocale=en_US", token);
      const sm = Array.isArray(g.json?.summaries) ? obj((g.json?.summaries as unknown[])[0]) : {};
      const is = Array.isArray(g.json?.issues) ? (g.json?.issues as unknown[]).map(obj) : [];
      rows.push({ sku, http: g.status, status: sm.status, pt: sm.productType, asin: sm.asin, issues: is.filter((x) => x.severity === "ERROR").map((x) => String(x.code) + ":" + String(x.message).slice(0, 110)).slice(0, 4), warn: is.filter((x) => x.severity !== "ERROR").map((x) => String(x.code)).slice(0, 6) });
    }
    return respond({ ok: true, mode: "DIAG", results: rows });
  }
  if (input.mode === "SCHEMA") {
    const pt = typeof input.productType === "string" && /^[A-Z_]{2,40}$/.test(input.productType) ? input.productType : "COAT";
    const d = await amz("GET", HOST + "/definitions/2020-09-01/productTypes/" + pt + "?marketplaceIds=" + MARKET + "&requirements=LISTING&locale=en_US", token);
    const link = String(obj(obj(d.json?.schema).link).resource || "");
    if (!link.startsWith("https://")) return respond({ ok: false, error: "no_schema_link", http: d.status });
    const sResp = await fetch(link, { signal: AbortSignal.timeout(25000) });
    const sch = obj(await sResp.json().catch(() => ({})));
    const props = obj(sch.properties);
    const out: Row = {};
    for (const k of Object.keys(props)) if (/gpsr|dsa|safety|warning|compliance|responsible|manufacturer|hazmat/i.test(k)) out[k] = JSON.stringify(props[k]).slice(0, 900);
    const req = Array.isArray(sch.required) ? sch.required : [];
    return respond({ ok: true, mode: "SCHEMA", productType: pt, required: req, matches: out, propertyGroups: JSON.stringify(d.json?.propertyGroups || {}).slice(0, 1500) });
  }
  if (input.mode === "INSPECT") {
    const out: Row[] = [];
    // Other attributes only when named one by one: never the price or the quantity, which stay out of the repository.
    const named = new Set((Array.isArray(input.keys) ? input.keys : []).filter((k): k is string => typeof k === "string" && /^[a-z_]{2,60}$/.test(k) && !/offer|price|fulfillment|quantity|inventory/.test(k)).slice(0, 30));
    for (const sku of skus.slice(0, 40)) {
      const g = await amz("GET", HOST + "/listings/2021-08-01/items/" + encodeURIComponent(sellerId) + "/" + encodeURIComponent(sku) + "?marketplaceIds=" + MARKET + "&includedData=summaries,attributes,issues&issueLocale=en_US", token);
      const a = obj(g.json?.attributes);
      const keep: Row = {};
      for (const k of Object.keys(a)) if (named.has(k) || /gpsr|dsa|safety|warning|manufacturer|responsible|compliance|country|item_name|^color|^brand|^size/i.test(k)) keep[k] = a[k];
      const is = Array.isArray(g.json?.issues) ? (g.json?.issues as unknown[]).map(obj) : [];
      const sm = Array.isArray(g.json?.summaries) ? obj((g.json?.summaries as unknown[])[0]) : {};
      out.push({ sku, http: g.status, status: sm.status, productType: sm.productType, attrs: keep, issues: is.map((x) => ({ code: x.code, severity: x.severity, attributeNames: x.attributeNames, message: String(x.message).slice(0, 300) })).slice(0, 8) });
    }
    return respond({ ok: true, mode: "INSPECT", results: out });
  }
  const results: Row[] = [];
  for (const sku of skus) {
    const base = HOST + "/listings/2021-08-01/items/" + encodeURIComponent(sellerId) + "/" + encodeURIComponent(sku);
    const get = await amz("GET", base + "?marketplaceIds=" + MARKET + "&includedData=summaries,attributes", token);
    const summaries = Array.isArray(get.json?.summaries) ? (get.json?.summaries as unknown[]).map(obj) : [];
    if (get.status !== 200 || !get.json || summaries.length !== 1 || typeof summaries[0].productType !== "string") {
      results.push({ sku, ok: false, status: "LISTING_NOT_READABLE", http: get.status });
      continue;
    }
    const attrs = obj(get.json.attributes);
    const patches: Row[] = [];
    if (overwrite || !present(attrs.gpsr_manufacturer_reference)) patches.push({ op: "replace", path: "/attributes/gpsr_manufacturer_reference", value: [{ gpsr_manufacturer_email_address: mfr, marketplace_id: MARKET }] });
    if (overwrite || !present(attrs.dsa_responsible_party_address)) patches.push({ op: "replace", path: "/attributes/dsa_responsible_party_address", value: [{ value: rp, marketplace_id: MARKET }] });
    if (attest && !present(attrs.gpsr_safety_attestation)) patches.push({ op: "replace", path: "/attributes/gpsr_safety_attestation", value: [{ value: true, marketplace_id: MARKET }] });
    if (typeof input.image === "string" && /^https:\/\/[^\s]+$/.test(input.image)) patches.push({ op: "replace", path: "/attributes/main_product_image_locator", value: [{ media_location: input.image, marketplace_id: MARKET }] });
    if (patches.length === 0) { results.push({ sku, ok: true, status: "ALREADY_COMPLETE_NO_CHANGE" }); continue; }
    const payload = { productType: summaries[0].productType, patches };
    const q = "?marketplaceIds=" + MARKET + "&issueLocale=en_US";
    const prev = await amz("PATCH", base + q + "&mode=VALIDATION_PREVIEW", token, payload);
    const issues = Array.isArray(prev.json?.issues) ? (prev.json?.issues as unknown[]).map(obj) : [];
    const errors = issues.filter((x) => x.severity === "ERROR").map((x) => String(x.code) + ":" + String(x.message).slice(0, 700)).slice(0, 5);
    const blocking = errors.filter((e) => !e.startsWith("100632:"));
    const valid = prev.status === 200 && blocking.length === 0 && ["VALID", "INVALID"].includes(String(prev.json?.status));
    const row: Row = { sku, product_type: summaries[0].productType, attributes: patches.map((p) => String(p.path).split("/").pop()), preview_valid: valid, preview_errors: errors };
    if (!valid) { results.push({ ...row, ok: false, status: "PREVIEW_NOT_VALID" }); continue; }
    if (!live) { results.push({ ...row, ok: true, status: "PREVIEW_VALID_NOT_WRITTEN" }); continue; }
    let liveResp: { status: number; json: Row | null };
    try { liveResp = await amz("PATCH", base + q, token, payload); }
    catch { results.push({ ...row, ok: false, status: "LIVE_ACK_UNKNOWN_NO_RETRY" }); continue; }
    const accepted = liveResp.status === 200 && ["ACCEPTED", "VALID"].includes(String(liveResp.json?.status));
    results.push({ ...row, ok: accepted, status: accepted ? "SUBMITTED_AWAITING_READBACK" : "LIVE_RESPONSE_NOT_ACCEPTED", http: liveResp.status });
  }
  return respond({ ok: true, mode: live ? "LIVE" : "VALIDATION_PREVIEW", total: results.length, valid_or_submitted: results.filter((r) => r.ok === true).length, results });
}
