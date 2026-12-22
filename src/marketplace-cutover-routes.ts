import { cutoverReport, readSignals, type CutoverEnv } from "./marketplace-cutover.js";
import { readSpartooOrders, spartooConfigured, spartooHourlyLimits, summarizeSpartooOrders, type SpartooEnv } from "./marketplace-spartoo.js";

/**
 * Internal, authenticated, READ-ONLY endpoints:
 *   GET /internal/marketplace/cutover
 *   GET /internal/marketplace/spartoo[?probe=orders&hours=1..168[&status=NN]]
 * No endpoint here writes to Shopify, Amazon or Spartoo. Responses never include
 * credentials or customer data; the Spartoo probe returns counts and shapes only.
 */
export type CutoverRoutesEnv = CutoverEnv & SpartooEnv & { MARE_BUSINESS_ACCESS_TOKEN?: string; DAILY_PULSE_ACCESS_TOKEN?: string };
export type CutoverRoutesDeps = {
  /** Returns the shadow status row (as marketplace-shadow does) or throws. */
  readShadowStatus?: (env: CutoverRoutesEnv) => Promise<Record<string, unknown>>;
  fetchImpl?: typeof fetch;
  now?: () => number;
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

// Best-effort per-isolate throttle: the provider limits are per rolling hour.
let lastProbeAt = 0;
const PROBE_MIN_GAP_MS = 20_000;

export async function handleMarketplaceCutoverRequest(
  request: Request, env: CutoverRoutesEnv, deps: CutoverRoutesDeps = {},
): Promise<Response | null> {
  const url = new URL(request.url);
  const isCutover = url.pathname === "/internal/marketplace/cutover";
  const isSpartoo = url.pathname === "/internal/marketplace/spartoo";
  if (!isCutover && !isSpartoo) return null;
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
      summary: result.code === 1 ? summarizeSpartooOrders(result.orders) : null,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    // Only our own coded messages are returned; anything else is generic.
    const code = /^spartoo_[a-z_]+$/.test(message) ? message : "spartoo_probe_failed";
    return json({ ...base, ok: false, probe: "orders", error: code }, 502);
  }
}
