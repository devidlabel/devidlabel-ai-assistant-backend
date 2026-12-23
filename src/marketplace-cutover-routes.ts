import { cutoverReport, readSignals, type CutoverEnv } from "./marketplace-cutover.js";
import { readSpartooOrders, spartooConfigured, spartooHourlyLimits, summarizeSpartooOrders, type SpartooEnv } from "./marketplace-spartoo.js";
import {
  buildSpartooFeed, compareSpartooFeeds, gidNumber, parseSpartooFeedXml, parsedFromItems, referenceInIdRange, renderSpartooFeedXml, styleMapFromParsed,
  type ParsedProduct, type SourceProduct,
} from "./marketplace-spartoo-feed.js";

/**
 * Internal, authenticated, READ-ONLY endpoints:
 *   GET /internal/marketplace/cutover
 *   GET /internal/marketplace/spartoo[?probe=orders&hours=1..168[&status=NN]]
 *   GET /internal/marketplace/amazon[?probe=rdt]
 *   GET /internal/marketplace/spartoo-feed[?limit=1..2000&after=CURSOR&compare=1&format=xml]
 * No endpoint here writes to Shopify, Amazon or Spartoo. Responses never include
 * credentials or customer data; the Spartoo probe returns counts and shapes only.
 */
export type CutoverRoutesEnv = CutoverEnv & SpartooEnv & {
  MARE_BUSINESS_ACCESS_TOKEN?: string; DAILY_PULSE_ACCESS_TOKEN?: string;
  AMAZON_SP_API_CLIENT_ID?: string; AMAZON_SP_API_CLIENT_SECRET?: string; AMAZON_SP_API_REFRESH_TOKEN?: string;
  /** Secret: the Channable "Spartoo" feed link. Only used to read the live feed for the parity check, never returned. */
  CHANNABLE_SPARTOO_FEED_URL?: string;
};
export type CutoverRoutesDeps = {
  /** Returns the shadow status row (as marketplace-shadow does) or throws. */
  readShadowStatus?: (env: CutoverRoutesEnv) => Promise<Record<string, unknown>>;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Read-only Shopify reader for the Spartoo feed generator (wired in worker-v4). */
  readFeedProducts?: (env: CutoverRoutesEnv, options: { limit: number; after: string | null; budgetMs: number }) =>
    Promise<{ products: SourceProduct[]; pages: number; truncated: boolean; nextCursor: string | null }>;
  /** Whole-catalogue reader through a Shopify Bulk Operation (an export, no store data is changed). */
  bulk?: {
    start: (env: CutoverRoutesEnv) => Promise<{ id: string | null; status: string | null }>;
    status: (env: CutoverRoutesEnv) => Promise<Record<string, unknown> | null>;
    read: (env: CutoverRoutesEnv, fetchImpl: typeof fetch) => Promise<{ products: SourceProduct[]; bulk: Record<string, unknown>; assembly: Record<string, unknown> }>;
  };
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});

async function bearerOk(request: Request, tokens: Array<string | undefined>): Promise<boolean> {
  // Same two read-only operator tokens the other internal endpoints use: the business token and the
  // token the repository job runner sends. Every candidate is compared in constant time.
  const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const given = await digest(request.headers.get("Authorization") ?? "");
  let ok = false;
  for (const token of tokens) {
    if (!token) continue;
    const expected = await digest(`Bearer ${token}`);
    let different = 0;
    for (let i = 0; i < given.length; i++) different |= given[i] ^ expected[i];
    if (different === 0) ok = true;
  }
  return ok;
}

const SP_API_HOST = "https://sellingpartnerapi-eu.amazon.com";
const amazonConfigured = (env: CutoverRoutesEnv) =>
  [env.AMAZON_SP_API_CLIENT_ID, env.AMAZON_SP_API_CLIENT_SECRET, env.AMAZON_SP_API_REFRESH_TOKEN]
    .every(value => typeof value === "string" && value.trim().length >= 8);

/** Amazon's own error text for a token request, trimmed; anything that looks like an address, URL or id is dropped. */
function safeAmazonMessage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim().slice(0, 240);
  return /@|https?:|www\.|\d{6,}|[0-9a-f]{16}/i.test(text) ? null : text || null;
}

type RdtAttempt = { elements: string[]; http: number; granted: boolean; error_code: string | null; error_message: string | null; body_keys: string[] };

/**
 * Asks Amazon whether this app may obtain a Restricted Data Token for buyer data of the Orders API.
 * Only the yes/no and Amazon's error code are returned: the token itself and any buyer data are
 * never read out, stored or returned. Creating the short-lived token changes nothing at Amazon.
 */
async function probeAmazonRestrictedData(env: CutoverRoutesEnv, fetchImpl: typeof fetch): Promise<Record<string, unknown>> {
  const lwa = await fetchImpl("https://api.amazon.com/auth/o2/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token", refresh_token: String(env.AMAZON_SP_API_REFRESH_TOKEN),
      client_id: String(env.AMAZON_SP_API_CLIENT_ID), client_secret: String(env.AMAZON_SP_API_CLIENT_SECRET),
    }),
  });
  if (!lwa.ok) return { lwa_http: lwa.status, error: "amazon_lwa_failed" };
  const access = (await lwa.json().catch(() => null) as { access_token?: string } | null)?.access_token;
  if (!access) return { lwa_http: lwa.status, error: "amazon_access_token_missing" };
  const attempt = async (elements: string[]): Promise<RdtAttempt> => {
    const response = await fetchImpl(`${SP_API_HOST}/tokens/2021-03-01/restrictedDataToken`, {
      method: "POST", headers: { "x-amz-access-token": access, "Content-Type": "application/json" },
      body: JSON.stringify({ restrictedResources: [{ method: "GET", path: "/orders/v0/orders", dataElements: elements }] }),
    });
    const body = await response.json().catch(() => null) as { restrictedDataToken?: unknown; errors?: Array<{ code?: unknown; message?: unknown }> } | null;
    const code = typeof body?.errors?.[0]?.code === "string" && /^[A-Za-z0-9_]{1,40}$/.test(body.errors[0].code) ? body.errors[0].code : null;
    return {
      elements, http: response.status, granted: response.ok && typeof body?.restrictedDataToken === "string",
      error_code: response.ok ? null : code, error_message: response.ok ? null : safeAmazonMessage(body?.errors?.[0]?.message),
      body_keys: body && typeof body === "object" ? Object.keys(body).slice(0, 8).filter(k => /^[A-Za-z]{1,30}$/.test(k)) : [],
    };
  };
  const both = await attempt(["buyerInfo", "shippingAddress"]);
  const attempts = [both];
  if (!both.granted) for (const element of ["buyerInfo", "shippingAddress"]) attempts.push(await attempt([element]));
  return { lwa_http: lwa.status, orders_buyer_data_role_granted: both.granted, attempts };
}

// Best-effort per-isolate throttle: the provider limits are per rolling hour.
let lastProbeAt = 0;
let lastAmazonProbeAt = 0;
const PROBE_MIN_GAP_MS = 20_000;


let lastFeedAt = 0;
const FEED_MIN_GAP_MS = 20_000;
const CHANNABLE_FEED_MAX_BYTES = 60_000_000;

/** The Channable feed link is a secret: accept only the Channable file host and never echo it. */
function channableFeedUrl(env: CutoverRoutesEnv): string | null {
  const raw = typeof env.CHANNABLE_SPARTOO_FEED_URL === "string" ? env.CHANNABLE_SPARTOO_FEED_URL.trim() : "";
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && u.hostname === "files.channable.com" ? u.toString() : null;
  } catch { return null; }
}

async function readChannableFeed(env: CutoverRoutesEnv, fetchImpl: typeof fetch): Promise<Map<string, ParsedProduct>> {
  const link = channableFeedUrl(env);
  if (!link) throw new Error("channable_feed_not_configured");
  const response = await fetchImpl(link, { headers: { Accept: "application/xml" } });
  if (!response.ok) throw new Error("channable_feed_http_" + response.status);
  const text = await response.text();
  if (text.length > CHANNABLE_FEED_MAX_BYTES) throw new Error("channable_feed_too_large");
  const shape = () => {
    // Shape only, never content: size and what kind of document came back.
    const head = text.trimStart().slice(0, 40).toLowerCase();
    const kind = head.startsWith("<?xml") || head.startsWith("<root") ? "xml" : head.startsWith("<!doctype") || head.startsWith("<html") ? "html" : "other";
    return Object.assign(new Error("channable_feed_not_parseable"), { detail: `chars=${text.length};head=${kind}` });
  };
  let parsed: Map<string, ParsedProduct>;
  try { parsed = parseSpartooFeedXml(text); } catch { throw shape(); }
  if (parsed.size === 0) throw shape(); // a feed with no products is not a feed we can compare against
  return parsed;
}

async function handleSpartooFeed(url: URL, env: CutoverRoutesEnv, deps: CutoverRoutesDeps, now: () => number): Promise<Response> {
  const base: Record<string, unknown> = {
    ok: true, read_only: true, provider_writes: 0, shopify_writes: 0, channable_feed_configured: channableFeedUrl(env) !== null,
    generated_at: new Date(now()).toISOString(),
  };
  const bulkMode = url.searchParams.get("bulk");
  if (bulkMode !== null && !["start", "status", "read"].includes(bulkMode)) return json({ ...base, ok: false, error: "feed_parameters_invalid" }, 400);
  if (bulkMode === null ? !deps.readFeedProducts : !deps.bulk) return json({ ...base, ok: false, error: "feed_reader_not_available" }, 503);
  const limit = Number(url.searchParams.get("limit") ?? "2000");
  const after = url.searchParams.get("after");
  const compare = url.searchParams.get("compare") === "1";
  const format = url.searchParams.get("format") ?? "report";
  if (!Number.isInteger(limit) || limit < 1 || limit > 2000 || (after !== null && !/^[A-Za-z0-9+/=_-]{1,400}$/.test(after)) || !["report", "xml"].includes(format))
    return json({ ...base, ok: false, error: "feed_parameters_invalid" }, 400);
  if (format === "xml" && limit > 50) return json({ ...base, ok: false, error: "xml_limit_is_50" }, 400);
  if (now() - lastFeedAt < FEED_MIN_GAP_MS) return json({ ...base, ok: false, error: "feed_throttled" }, 429);
  lastFeedAt = now();
  try {
    const fetchImpl = deps.fetchImpl ?? fetch;
    if (bulkMode === "start") {
      const started = await deps.bulk!.start(env);
      return json({ ...base, bulk_operation_started: true, operation: started });
    }
    if (bulkMode === "status") return json({ ...base, bulk_status: await deps.bulk!.status(env) });
    const reference = compare ? await readChannableFeed(env, fetchImpl) : null;
    let bulkInfo: Record<string, unknown> | undefined;
    const read = bulkMode === "read"
      ? await deps.bulk!.read(env, fetchImpl).then(r => { bulkInfo = { ...r.bulk, ...r.assembly }; return { products: r.products, pages: 0, truncated: false, nextCursor: null as string | null }; })
      : await deps.readFeedProducts!(env, { limit, after, budgetMs: 120_000 });
    const built = buildSpartooFeed(read.products, { styleByReference: reference ? styleMapFromParsed(reference) : undefined });
    if (format === "xml") {
      return new Response(renderSpartooFeedXml(built.items), { status: 200, headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "no-store" } });
    }
    const sizes = built.items.reduce((sum, item) => sum + item.sizes.length, 0);
    // A truncated read covers a contiguous range of product ids (ordered by id): compare only the reference products in that range.
    let partial: { comparison: ReturnType<typeof compareSpartooFeeds>; scope: Record<string, unknown> } | null = null;
    if (reference && read.truncated && read.products.length > 0) {
      const ids = read.products.map(p => Number(gidNumber(p.id))).filter(Number.isSafeInteger);
      const minId = after === null ? 0 : Math.min(...ids), maxId = Math.max(...ids);
      const inRange = referenceInIdRange(reference, minId, maxId);
      partial = { comparison: compareSpartooFeeds(parsedFromItems(built.items), inRange), scope: { partial: true, product_id_min: minId, product_id_max: maxId, reference_products_in_range: inRange.size } };
    }
    return json({
      ...base, ...(bulkInfo ? { bulk: bulkInfo } : {}), products_read: read.products.length, pages: read.pages, truncated: read.truncated, next_cursor: read.nextCursor,
      feed: { products: built.items.length, sizes, excluded: built.excluded, issues: built.issues },
      comparison: reference && !read.truncated ? compareSpartooFeeds(parsedFromItems(built.items), reference) : partial?.comparison ?? null,
      comparison_scope: partial?.scope,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const code = /^(channable_feed_[a-z_0-9]+|spartoo_feed_[a-z_0-9]+|spartoo_xml_invalid|shopify_[a-z_0-9]+)$/.test(message.split(":")[0]) ? message.split(":")[0] : "spartoo_feed_failed";
    const rawDetail = (error as { detail?: unknown }).detail;
    // Shopify schema/access errors name a field or a scope, never a secret: keep a short, character-restricted copy.
    const shopifyDetail = message.startsWith("shopify_lookup_query_error:") ? message.slice("shopify_lookup_query_error:".length).replace(/[^A-Za-z0-9 _=;:.,'()\[\]-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 160) : "";
    const detail = typeof rawDetail === "string" && /^[A-Za-z0-9 _=;:.,'()\[\]-]{1,160}$/.test(rawDetail) ? rawDetail : shopifyDetail || undefined;
    return json({ ...base, ok: false, error: code, ...(detail ? { error_detail: detail } : {}) }, 502);
  }
}

export async function handleMarketplaceCutoverRequest(
  request: Request, env: CutoverRoutesEnv, deps: CutoverRoutesDeps = {},
): Promise<Response | null> {
  const url = new URL(request.url);
  const isCutover = url.pathname === "/internal/marketplace/cutover";
  const isSpartoo = url.pathname === "/internal/marketplace/spartoo";
  const isAmazon = url.pathname === "/internal/marketplace/amazon";
  const isFeed = url.pathname === "/internal/marketplace/spartoo-feed";
  if (!isCutover && !isSpartoo && !isAmazon && !isFeed) return null;
  if (!await bearerOk(request, [env.MARE_BUSINESS_ACCESS_TOKEN, env.DAILY_PULSE_ACCESS_TOKEN])) return json({ error: "unauthorized" }, 401);
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
  const now = deps.now ?? Date.now;

  if (isCutover) {
    let shadowHealthy: boolean | null = null;
    try {
      const status = deps.readShadowStatus ? await deps.readShadowStatus(env) : null;
      shadowHealthy = status ? status.healthy === true : null;
    } catch { shadowHealthy = null; }
    return json({ ...cutoverReport(env, readSignals(env, shadowHealthy)), generated_at: new Date(now()).toISOString() });
  }

  if (isFeed) return handleSpartooFeed(url, env, deps, now);

  if (isAmazon) {
    const amazonBase: Record<string, unknown> = {
      ok: true, read_only: true, provider_writes: 0, sp_api_credentials_configured: amazonConfigured(env),
      generated_at: new Date(now()).toISOString(),
    };
    const amazonProbe = url.searchParams.get("probe");
    if (amazonProbe === null) return json(amazonBase);
    if (amazonProbe !== "rdt") return json({ ...amazonBase, ok: false, error: "probe_unknown" }, 400);
    if (!amazonConfigured(env)) return json({ ...amazonBase, ok: false, error: "amazon_credentials_missing" }, 503);
    if (now() - lastAmazonProbeAt < PROBE_MIN_GAP_MS) return json({ ...amazonBase, ok: false, error: "probe_throttled" }, 429);
    lastAmazonProbeAt = now();
    try {
      const result = await probeAmazonRestrictedData(env, deps.fetchImpl ?? fetch);
      const failedAuth = typeof result.error === "string";
      return json({ ...amazonBase, ok: !failedAuth, probe: "rdt", ...result }, failedAuth ? 502 : 200);
    } catch {
      return json({ ...amazonBase, ok: false, probe: "rdt", error: "amazon_probe_failed" }, 502);
    }
  }

  const configured = spartooConfigured(env);
  const base: Record<string, unknown> = {
    ok: true, read_only: true, provider_writes: 0, partner_id_configured: configured,
    ws_host: "sws.spartoo.it", write_services_enabled: false,
    // Catalog size from the 22/12/2026 back-office check; refresh when it changes.
    call_limits_example: spartooHourlyLimits({ products: 1177, sizes: 2252, ordersLastMonth: 6 }),
    generated_at: new Date(now()).toISOString(),
  };
  const probe = url.searchParams.get("probe");
  if (probe === null) return json(base);
  if (probe !== "orders") return json({ ...base, ok: false, error: "probe_unknown" }, 400);
  if (!configured) return json({ ...base, ok: false, error: "spartoo_partner_id_missing" }, 503);
  const hours = Number(url.searchParams.get("hours") ?? "48");
  const statusParam = url.searchParams.get("status");
  const status = statusParam === null ? undefined : Number(statusParam);
  if (!Number.isInteger(hours) || hours < 1 || hours > 168 ||
      (status !== undefined && (!Number.isInteger(status) || status < 0 || status > 999)))
    return json({ ...base, ok: false, error: "probe_parameters_invalid" }, 400);
  if (now() - lastProbeAt < PROBE_MIN_GAP_MS) return json({ ...base, ok: false, error: "probe_throttled" }, 429);
  lastProbeAt = now();
  try {
    const result = await readSpartooOrders(env, { sinceMs: now() - hours * 3_600_000, status }, { fetchImpl: deps.fetchImpl });
    return json({
      ...base, probe: "orders", window_hours: hours, http: result.http,
      spartoo_code: result.code, spartoo_code_text: result.code_text,
      summary: result.code === 1 || (result.code === null && result.orders.length > 0) ? summarizeSpartooOrders(result.orders) : null,
      response_shape: result.shape,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    // Only our own coded messages are returned; anything else is generic.
    const code = /^spartoo_[a-z_0-9]+$/.test(message) ? message : "spartoo_probe_failed";
    const detail = (error as { detail?: unknown }).detail;
    return json({ ...base, ok: false, probe: "orders", error: code, ...(typeof detail === "string" ? { error_detail: detail } : {}) }, 502);
  }
}
