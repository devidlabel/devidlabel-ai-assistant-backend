import { getAmazonAccessToken, type AmazonCredentials } from "./amazon-auth.js";
import { AMAZON_MARKETS } from "./marketplace-amazon-rules.js";
import { checkAmazonMarket } from "./marketplace-amazon-shadow.js";
import { syncCatalog, type SyncState } from "./marketplace-catalog-sync.js";
import { createEngineShopify, type EngineShopifyDeps } from "./marketplace-engine-shopify.js";
import { acquireLease, engineDb, ensureEngineSchema, lastReport, readState, releaseLease, writeState, type D1Like, type EngineStoreEnv } from "./marketplace-engine-store.js";
import { FEED_KEY, compareWithLiveFeed, publishSpartooFeed, type FeedMeta, type FeedState, type KvLike } from "./marketplace-feed-publisher.js";

/**
 * The marketplace engine: keeps a private copy of the sellable catalogue, builds the Spartoo feed from it, compares the
 * Amazon offers with it, and records everything in its own database. It runs on the five-minute heartbeat.
 *
 * It writes to its own storage only. Nothing here changes Shopify, Amazon, Spartoo or Channable.
 */
export type EngineEnv = EngineStoreEnv & AmazonCredentials & {
  MARE_MARKETPLACE_ENGINE_ENABLED?: string;
  SHOPIFY_TOKENS_KV?: unknown;
  SHOPIFY_SHOP_DOMAIN?: string; SHOPIFY_API_VERSION?: string;
  /** Secret: link of the live Channable feed, only read. */
  CHANNABLE_SPARTOO_FEED_URL?: string;
  /** Secret: last part of the public address of our feed. */
  SPARTOO_FEED_TOKEN?: string;
  MARE_BUSINESS_ACCESS_TOKEN?: string; DAILY_PULSE_ACCESS_TOKEN?: string;
};
export type EngineDeps = EngineShopifyDeps & { amazonToken?: (env: AmazonCredentials) => Promise<string>; log?: (entry: Record<string, unknown>) => void };

const MINUTE = 60_000, HOUR = 60 * MINUTE;
const TICK_BUDGET_MS = 4 * MINUTE + 30_000;
const LEASE_MS = 14 * MINUTE;
const SWEEP_EVERY_MS = 10 * MINUTE;

type StepState = { started_at: number; ok_at: number | null; finished_at: number | null; failures: number; error: string | null; next_at: number; detail: unknown };
type StepContext = { db: D1Like; env: EngineEnv; deps: EngineDeps; now: () => number; deadline: number; catalog: SyncState | null };
type Step = {
  name: string; everyMs: number;
  /** Heavy steps read or write tens of MB: at most one per tick. */
  heavy: boolean;
  /** Longest wait after repeated failures (two hours unless a step matters more). */
  maxBackoffMs?: number;
  ready?: (context: StepContext) => boolean | Promise<boolean>;
  run: (context: StepContext) => Promise<unknown>;
};

const errorCode = (error: unknown): string => {
  const text = error instanceof Error ? `${error.name === "Error" ? "" : error.name + ":"}${error.message}` : "unknown_error";
  return text.replace(/https?:\S+/g, "<url>").replace(/[A-Fa-f0-9]{16,}/g, "<id>").slice(0, 240);
};

function channableFeedUrl(env: EngineEnv): string | null {
  try {
    const url = new URL((env.CHANNABLE_SPARTOO_FEED_URL ?? "").trim());
    return url.protocol === "https:" && url.hostname === "files.channable.com" ? url.toString() : null;
  } catch { return null; }
}
const catalogComplete = (c: StepContext) => c.catalog !== null && c.catalog.missing === 0 && c.catalog.result.variants > 0;

export const ENGINE_STEPS: readonly Step[] = [
  {
    name: "catalog", everyMs: 0, heavy: false, maxBackoffMs: 10 * MINUTE,
    run: async c => {
      const shopify = createEngineShopify(c.env, c.deps);
      const sleep = c.deps.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
      c.catalog = await syncCatalog(c.db, { query: shopify.query, now: c.now, sleep, deadline: c.deadline }, SWEEP_EVERY_MS);
      return { ...c.catalog, shopify: shopify.stats() };
    },
  },
  {
    // Four times a day: category codes and texts that only the live feed has, and how far we are from it.
    name: "spartoo_live_feed", everyMs: 6 * HOUR, heavy: true,
    ready: c => catalogComplete(c) && channableFeedUrl(c.env) !== null,
    run: async c => {
      const response = await (c.deps.fetchImpl ?? fetch)(channableFeedUrl(c.env) as string, { headers: { Accept: "application/xml" }, redirect: "manual", signal: AbortSignal.timeout(120_000) });
      if (!response.ok || !response.body) throw new Error(`channable_feed_http_${response.status}`);
      return compareWithLiveFeed(c.db, response.body, c.now);
    },
  },
  {
    name: "spartoo_feed", everyMs: 5 * MINUTE, heavy: true, maxBackoffMs: 15 * MINUTE,
    ready: async c => {
      if (!c.catalog || !c.env.SHOPIFY_TOKENS_KV) return false;
      const state = await readState<FeedState>(c.db, "spartoo_feed");
      // Rebuilt when something changed, while a drop waits to be confirmed, and at least once an hour (dates count too).
      return !state || c.catalog.changed_at > state.checked_at || state.hold !== null || c.now() - state.checked_at >= 55 * MINUTE;
    },
    run: c => publishSpartooFeed(c.db, c.env.SHOPIFY_TOKENS_KV as KvLike, c.now),
  },
  ...AMAZON_MARKETS.map((market): Step => ({
    name: `amazon_${market}`, everyMs: HOUR, heavy: false,
    ready: c => catalogComplete(c) && !!c.env.AMAZON_SP_API_REFRESH_TOKEN,
    run: async c => checkAmazonMarket(c.db, market, await (c.deps.amazonToken ?? getAmazonAccessToken)(c.env), c.deps.fetchImpl ?? fetch, c.now),
  })),
];

const backoff = (failures: number, max = 2 * HOUR) => Math.min(max, 5 * MINUTE * 2 ** Math.max(0, failures - 1));

async function runStep(step: Step, context: StepContext): Promise<{ name: string; ok: boolean; error?: string }> {
  const { db, now } = context, key = `step:${step.name}`;
  const before = await readState<StepState>(db, key);
  const at = now();
  // Started but never finished: the platform stopped it (time or memory). It counts as a failure, or it would loop.
  const interrupted = before !== null && before.finished_at === null;
  const failures = (before?.failures ?? 0) + (interrupted ? 1 : 0);
  const base: StepState = { started_at: at, ok_at: before?.ok_at ?? null, finished_at: null, failures, error: interrupted ? "interrupted" : before?.error ?? null, next_at: at + backoff(failures + 1, step.maxBackoffMs), detail: before?.detail ?? null };
  await writeState(db, key, base, at);
  try {
    const detail = await step.run(context);
    await writeState(db, key, { ...base, ok_at: now(), finished_at: now(), failures: 0, error: null, next_at: at + step.everyMs, detail } satisfies StepState, now());
    return { name: step.name, ok: true };
  } catch (error) {
    const code = errorCode(error);
    (context.deps.log ?? (e => console.error(JSON.stringify(e))))({ component: "marketplace_engine", step: step.name, error: code, failures: failures + 1 });
    await writeState(db, key, { ...base, finished_at: now(), failures: failures + 1, error: code, next_at: now() + backoff(failures + 1, step.maxBackoffMs) } satisfies StepState, now());
    return { name: step.name, ok: false, error: code };
  }
}

export type EngineTick = { ran: boolean; reason?: string; steps: Array<{ name: string; ok: boolean; error?: string }> };
const schemaReady = new WeakSet<object>();

export async function runMarketplaceEngine(env: EngineEnv, deps: EngineDeps = {}, steps: readonly Step[] = ENGINE_STEPS): Promise<EngineTick> {
  if (env.MARE_MARKETPLACE_ENGINE_ENABLED !== "true") return { ran: false, reason: "disabled", steps: [] };
  const db = engineDb(env), now = deps.now ?? Date.now, started = now();
  if (!schemaReady.has(db as object)) { await ensureEngineSchema(db); schemaReady.add(db as object); }
  const token = crypto.randomUUID();
  if (!await acquireLease(db, "engine", token, started, LEASE_MS)) return { ran: false, reason: "already_running", steps: [] };
  const done: EngineTick["steps"] = [];
  try {
    const context: StepContext = { db, env, deps, now, deadline: started + TICK_BUDGET_MS, catalog: await readState<SyncState>(db, "catalog") };
    let heavyUsed = false;
    for (const step of steps) {
      if (now() >= context.deadline) break;
      if (step.heavy && heavyUsed) continue;
      const state = await readState<StepState>(db, `step:${step.name}`);
      if (state && now() < state.next_at) continue;
      if (step.ready && !await step.ready(context)) continue;
      if (step.heavy) heavyUsed = true;
      done.push(await runStep(step, context));
    }
    return { ran: true, steps: done };
  } finally {
    await releaseLease(db, "engine", token);
  }
}

// ---------------------------------------------------------------------------
// Status: counts and times only (no names, no addresses, no secrets)
// ---------------------------------------------------------------------------
const iso = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : null);

export async function readEngineStatus(env: EngineEnv, now = Date.now()): Promise<Record<string, unknown>> {
  const enabled = env.MARE_MARKETPLACE_ENGINE_ENABLED === "true";
  if (!env.MARE_MARKETPLACE_DB) return { ok: false, enabled, healthy: false, error: "engine_db_missing" };
  const db = engineDb(env);
  await ensureEngineSchema(db);
  const catalog = await readState<SyncState>(db, "catalog"), feed = await readState<FeedState>(db, "spartoo_feed");
  const reads = await readState<FeedReads>(db, "spartoo_feed_reads");
  const steps: Record<string, unknown> = {};
  let failing = 0;
  for (const step of ENGINE_STEPS) {
    const s = await readState<StepState>(db, `step:${step.name}`);
    if (!s) { steps[step.name] = null; continue; }
    if (s.failures >= 3) failing++;
    steps[step.name] = { ok_at: iso(s.ok_at), failures: s.failures, error: s.error, next_at: iso(s.next_at) };
  }
  const amazon: Record<string, unknown> = {};
  for (const market of AMAZON_MARKETS) {
    const report = await lastReport<{ counts: Record<string, number>; report_created_at: number }>(db, `amazon_${market}`);
    amazon[market] = report ? { checked_at: iso(report.created_at), report_created_at: iso(report.summary.report_created_at), counts: report.summary.counts } : null;
  }
  const alerts = (await db.prepare("SELECT kind, severity, COUNT(*) AS n FROM alerts WHERE resolved_at IS NULL GROUP BY kind, severity ORDER BY n DESC").all<{ kind: string; severity: string; n: number }>()).results ?? [];
  const fresh = catalog !== null && now - catalog.swept_at <= 45 * MINUTE;
  return {
    ok: true, enabled, healthy: enabled && fresh && catalog!.missing === 0 && failing === 0, read_only: true, provider_writes: 0,
    catalogue: catalog ? { read_at: iso(catalog.swept_at), products: catalog.result.products, variants: catalog.result.variants, details_missing: catalog.missing, details_to_refresh: catalog.pending } : null,
    spartoo_feed: {
      token_configured: feedTokenConfigured(env), published: feed?.current ? { at: iso(feed.current.built_at), products: feed.current.products, sizes: feed.current.sizes, units: feed.current.units, bytes: feed.current.bytes } : null,
      checked_at: iso(feed?.checked_at), on_hold: feed?.hold ? { since: iso(feed.hold.since), reason: feed.hold.reason, products: feed.hold.products, sizes: feed.hold.sizes } : null,
      last_read_at: iso(reads?.last_at), reads_total: reads?.total ?? 0,
    },
    amazon, alerts, steps, generated_at: iso(now),
  };
}

// ---------------------------------------------------------------------------
// Public feed: /spartoo/feed/<token>.xml
// ---------------------------------------------------------------------------
type FeedReads = { last_at: number; total: number; agent: string };
const TOKEN_MIN = 32;
const feedTokenConfigured = (env: EngineEnv) => typeof env.SPARTOO_FEED_TOKEN === "string" && env.SPARTOO_FEED_TOKEN.trim().length >= TOKEN_MIN;

const digest = async (text: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
async function sameSecret(given: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  let different = 0;
  for (let i = 0; i < a.length; i++) different |= a[i] ^ b[i];
  return different === 0;
}

const notFound = () => new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

async function rememberRead(env: EngineEnv, agent: string, now: number): Promise<void> {
  try {
    const db = engineDb(env), before = await readState<FeedReads>(db, "spartoo_feed_reads");
    await writeState(db, "spartoo_feed_reads", { last_at: now, total: (before?.total ?? 0) + 1, agent: agent.replace(/[^\x20-\x7e]/g, "").slice(0, 80) } satisfies FeedReads, now);
  } catch { /* the feed matters more than the counter */ }
}

/** Serves the last published feed. It depends on KV only, so it keeps answering even when the engine is stopped. */
export async function handleSpartooFeedRequest(request: Request, env: EngineEnv, context?: { waitUntil?: (p: Promise<unknown>) => void }): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (!path.startsWith("/spartoo/feed/")) return null;
  const given = /^\/spartoo\/feed\/([A-Za-z0-9_-]{16,200})\.xml$/.exec(path)?.[1] ?? "";
  if (!feedTokenConfigured(env) || !await sameSecret(given, (env.SPARTOO_FEED_TOKEN as string).trim())) return notFound();
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  const kv = env.SHOPIFY_TOKENS_KV as KvLike | undefined;
  const stored = kv ? await kv.getWithMetadata<FeedMeta>(FEED_KEY, { type: "stream" }) : null;
  if (!stored?.value || !stored.metadata) return new Response("Feed not ready", { status: 503, headers: { "Retry-After": "600", "Cache-Control": "no-store" } });
  const headers = new Headers({
    "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "X-Content-Type-Options": "nosniff",
    "Last-Modified": new Date(stored.metadata.built_at).toUTCString(), ETag: `"${stored.metadata.hash}"`,
  });
  if (request.method === "HEAD") {
    await stored.value.cancel().catch(() => undefined);
    headers.set("Content-Length", String(stored.metadata.bytes));
    return new Response(null, { status: 200, headers });
  }
  context?.waitUntil?.(rememberRead(env, request.headers.get("User-Agent") ?? "", Date.now()));
  let body: ReadableStream<Uint8Array> = stored.value.pipeThrough(new DecompressionStream("gzip") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
  // With a declared length a reader can tell a broken download from a complete one.
  const Fixed = (globalThis as { FixedLengthStream?: new (length: number) => ReadableWritablePair<Uint8Array, Uint8Array> }).FixedLengthStream;
  if (Fixed) body = body.pipeThrough(new Fixed(stored.metadata.bytes));
  return new Response(body, { status: 200, headers });
}

export async function handleEngineStatusRequest(request: Request, env: EngineEnv): Promise<Response | null> {
  if (new URL(request.url).pathname !== "/internal/marketplace/engine") return null;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  const given = request.headers.get("Authorization") ?? "";
  let allowed = false;
  for (const token of [env.MARE_BUSINESS_ACCESS_TOKEN, env.DAILY_PULSE_ACCESS_TOKEN]) if (token && await sameSecret(given, `Bearer ${token}`)) allowed = true;
  if (!allowed) return json({ error: "unauthorized" }, 401);
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
  try { return json(await readEngineStatus(env)); }
  catch { return json({ ok: false, error: "engine_status_failed" }, 503); }
}
