import { getAmazonAccessToken, type AmazonCredentials } from "./amazon-auth.js";
import { AMAZON_MARKETS } from "./marketplace-amazon-rules.js";
import { checkAmazonMarket } from "./marketplace-amazon-shadow.js";
import { createNewPages, pagesMode } from "./marketplace-amazon-new-pages.js";
import { repairAmazonOffers, repairMode } from "./marketplace-amazon-repair.js";
import { holdBlocked, runZeroGuard } from "./marketplace-amazon-zero-guard.js";
import { cancelAmazonOrders, importAmazonOrders, sendAmazonTracking, type AmazonWriteDeps } from "./marketplace-amazon-import.js";
import { syncAmazonOrderFacts } from "./marketplace-amazon-order-facts.js";
import { readContacts } from "./marketplace-amazon-contacts.js";
import { diagnoseAmazonOffers } from "./marketplace-amazon-diagnosis.js";
import { readHiddenOffers } from "./marketplace-amazon-hidden.js";
import { openNewOffers } from "./marketplace-amazon-new-offers.js";
import { followOpened } from "./marketplace-amazon-opened.js";
import { checkPages } from "./marketplace-amazon-page-check.js";
import { keepOwnPages, ownPagesMode } from "./marketplace-amazon-own-keeper.js";
import { checkSizesAbroad } from "./marketplace-amazon-size-abroad.js";
import { showHiddenOffers, showMode } from "./marketplace-amazon-shown.js";
import { syncAmazonOffers } from "./marketplace-amazon-offers.js";
import { effectiveMode, parseCutoverConfig, zeroGuardMode, type CutoverChannel } from "./marketplace-cutover.js";
import { importSpartooOrders, sendSpartooTracking, type SpartooWriteDeps } from "./marketplace-spartoo-import.js";
import { pushSpartooStock } from "./marketplace-spartoo-stock.js";
import { syncCatalog, type SyncState } from "./marketplace-catalog-sync.js";
import { createEngineShopify, cancelShopifyOrder, createShopifyOrder, updateShopifyTracking, type EngineShopifyDeps, marketplaceOrderFinder } from "./marketplace-engine-shopify.js";
import { acquireLease, engineDb, ensureEngineSchema, lastReport, readState, releaseLease, syncAlerts, writeState, type Alert, type D1Like, type EngineStoreEnv } from "./marketplace-engine-store.js";
import { syncAmazonOrders, syncShopOrders, syncSpartooOrders, syncSpartooReturns } from "./marketplace-orders-sync.js";
import { watchOrders } from "./marketplace-orders-watch.js";
import { spartooConfigured, type SpartooEnv } from "./marketplace-spartoo.js";
import { repairTrackingLinks, trackingLinksMode } from "./marketplace-tracking-links.js";
import { FEED_KEY, compareWithLiveFeed, publishSpartooFeed, type FeedMeta, type FeedState, type KvLike } from "./marketplace-feed-publisher.js";

/**
 * The marketplace engine: keeps a private copy of the sellable catalogue, builds the Spartoo feed from it, compares the
 * Amazon offers with it, and records everything in its own database. It runs on the five-minute heartbeat.
 *
 * It writes to its own storage. Outside, it can change something only where a person has said so in the configuration:
 *  - MARKETPLACE_AMAZON_ZERO_GUARD "on": lowers an Amazon quantity to the units Shopify has;
 *  - MARKETPLACE_CUTOVER_MODES: Amazon prices, quantities, new offers, orders and tracking, Spartoo stock, orders and
 *    tracking, flow by flow and country by country;
 *  - MARKETPLACE_AMAZON_PAGES "on": Amazon pages for products it does not have yet, once Amazon's own check is clean;
 *  - MARKETPLACE_AMAZON_REPAIR "on": missing safety contacts, condition or colour on offers Amazon keeps off sale;
 *  - MARKETPLACE_AMAZON_CONTACTS "on": the brand's own contacts on offers on sale that hold none or another one;
 *  - MARKETPLACE_AMAZON_SHOW "on": the picture, colour or size missing on offers Amazon hides from its search;
 *  - MARKETPLACE_AMAZON_OWN_PAGES "on": title, text, colour and size on the pages of our own brand;
 *  - MARKETPLACE_TRACKING_LINKS "links": the carrier address on the shipments of site orders.
 */
export type EngineEnv = EngineStoreEnv & AmazonCredentials & SpartooEnv & {
  AMAZON_SP_API_SELLER_ID?: string;
  MARE_MARKETPLACE_ENGINE_ENABLED?: string;
  SHOPIFY_TOKENS_KV?: unknown;
  SHOPIFY_SHOP_DOMAIN?: string; SHOPIFY_API_VERSION?: string;
  /** Secret: link of the live Channable feed, only read. */
  CHANNABLE_SPARTOO_FEED_URL?: string;
  /** Secret: last part of the public address of our feed. */
  SPARTOO_FEED_TOKEN?: string;
  /** "number" (default) or "url": what Spartoo expects as tracking, by the mode active on the account. */
  SPARTOO_TRACKING_MODE?: string;
  /** off | plan | links | links_and_email: puts right the carrier address Packlink leaves broken on site orders. */
  MARKETPLACE_TRACKING_LINKS?: string;
  MARKETPLACE_AMAZON_REPAIR?: string;
  MARKETPLACE_AMAZON_PAGES?: string;
  MARKETPLACE_AMAZON_CONTACTS?: string;
  MARKETPLACE_AMAZON_SHOW?: string;
  MARKETPLACE_AMAZON_OWN_PAGES?: string;
  MARE_BUSINESS_ACCESS_TOKEN?: string; DAILY_PULSE_ACCESS_TOKEN?: string;
};
export type EngineDeps = EngineShopifyDeps & { readAmazonOrders?: Parameters<typeof syncAmazonOrders>[4]; amazonToken?: (env: AmazonCredentials) => Promise<string>; log?: (entry: Record<string, unknown>) => void };

const MINUTE = 60_000, HOUR = 60 * MINUTE;
const TICK_BUDGET_MS = 4 * MINUTE + 30_000;
const LEASE_MS = 14 * MINUTE;
const SWEEP_EVERY_MS = 9 * MINUTE;
/** The heartbeat comes every five minutes give or take some seconds: a step is due if its time falls within this one. */
const TICK_SLACK_MS = MINUTE;

type StepState = { started_at: number; ok_at: number | null; finished_at: number | null; failures: number; error: string | null; next_at: number; detail: unknown };
type StepContext = { db: D1Like; env: EngineEnv; deps: EngineDeps; now: () => number; tickAt: number; deadline: number; catalog: SyncState | null };
type Step = {
  name: string; everyMs: number;
  /** Heavy steps read or write tens of MB: at most one per tick. */
  heavy: boolean;
  /** Longest wait after repeated failures (two hours unless a step matters more). */
  maxBackoffMs?: number;
  ready?: (context: StepContext) => boolean | Promise<boolean>;
  run: (context: StepContext) => Promise<unknown>;
};

// A plain function, not the global itself: Workers refuse fetch when it is called as a property of another object.
const workerFetch: typeof fetch = (input, init) => fetch(input, init);
const fetchOf = (c: StepContext) => c.deps.fetchImpl ?? workerFetch;
const sleepOf = (c: StepContext) => c.deps.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
/** A picture is good enough to raise or close alerts only if it was refreshed recently. */
async function freshStep(c: StepContext, name: string, withinMs: number): Promise<boolean> {
  const state = await readState<StepState>(c.db, `step:${name}`);
  return state?.ok_at != null && c.now() - state.ok_at <= withinMs;
}

/** True once a person has given us the flow, for all items or for a few of them. */
const ours = (env: EngineEnv, channel: CutoverChannel) => ["CANARY", "LIVE"].includes(effectiveMode(parseCutoverConfig(env), channel).effective_mode);

function writeDeps(c: StepContext): SpartooWriteDeps & AmazonWriteDeps {
  const { query } = createEngineShopify(c.env, c.deps);
  return {
    fetchImpl: fetchOf(c), now: c.now, query, token: () => (c.deps.amazonToken ?? getAmazonAccessToken)(c.env), createOrder: input => createShopifyOrder(c.env, input, c.deps),
    cancelOrder: input => cancelShopifyOrder(c.env, input, c.deps),
    findOrder: marketplaceOrderFinder(query, c.now),
  };
}

/** Alerts about the offers and about the engine itself. */
async function watchEngine(c: StepContext): Promise<Record<string, unknown>> {
  const alerts: Alert[] = [], kinds = ["engine_step_failing", "feed_on_hold", "feed_not_read", "order_import_refused"], at = c.now();
  for (const market of AMAZON_MARKETS) {
    if (!await freshStep(c, `amazon_${market}`, 3 * HOUR)) continue;
    const kind = `amazon_sells_without_stock_${market}`;
    kinds.push(kind);
    // Two hours: enough for the current writer to catch up after a sale, too long for an offer we cannot deliver.
    const rows = (await c.db.prepare(
      `SELECT sku, asin, qty, want_qty, price, reason, vendor, problem, problem_since FROM amazon_listings
       WHERE market = ?1 AND problem IN ('sells_without_stock', 'too_many') AND LOWER(status) = 'active' AND problem_since < ?2 ORDER BY problem, qty DESC`,
    ).bind(market, at - 2 * HOUR).all()).results ?? [];
    if (rows.length) alerts.push({ key: kind, kind, severity: "high", title: `Amazon ${market}: ${rows.length} offerte vendono piu' pezzi di quelli disponibili`, detail: rows.slice(0, 200) });
  }
  const feed = await readState<FeedState>(c.db, "spartoo_feed"), reads = await readState<FeedReads>(c.db, "spartoo_feed_reads");
  if (feed?.hold) alerts.push({ key: "feed_on_hold", kind: "feed_on_hold", severity: "high", title: `Feed Spartoo trattenuto: ${feed.hold.products} prodotti invece di ${feed.current?.products ?? 0}`, detail: feed.hold });
  // Spartoo reads about once an hour by day and stops at night. Only meaningful once it has started reading ours.
  if (reads && reads.total >= 20 && at - reads.last_at > 14 * HOUR) alerts.push({ key: "feed_not_read", kind: "feed_not_read", severity: "high", title: "Spartoo non legge il nostro feed da oltre 14 ore", detail: { last_read: reads.last_at } });
  // Orders the importer would not create on its own: a person has to look at them the same day.
  const refused = (await c.db.prepare("SELECT provider, order_id, detail, attempts, updated_at FROM order_imports WHERE state = 'failed' AND updated_at > ?1").bind(at - 10 * 24 * HOUR).all<{ provider: string; order_id: string; detail: string | null }>()).results ?? [];
  for (const r of refused) alerts.push({ key: `order_import_refused:${r.provider}:${r.order_id}`, kind: "order_import_refused", severity: "high", title: `Ordine ${r.provider === "amazon" ? "Amazon" : "Spartoo"} ${r.order_id} non creato in Shopify (${r.detail ?? "?"})`, detail: r });
  for (const step of ENGINE_STEPS) {
    const state = await readState<StepState>(c.db, `step:${step.name}`);
    if (state && state.failures >= 3) alerts.push({ key: `engine_step_failing:${step.name}`, kind: "engine_step_failing", severity: "medium", title: `Controllo automatico fermo: ${step.name}`, detail: { failures: state.failures, error: state.error, ok_at: state.ok_at } });
  }
  // Yes/no only: whether the secrets the next steps need are there. Their values never leave the environment.
  const secrets = { spartoo_feed_token: feedTokenConfigured(c.env), spartoo_partner_id: spartooConfigured(c.env), amazon: !!c.env.AMAZON_SP_API_REFRESH_TOKEN && !!c.env.AMAZON_SP_API_SELLER_ID, channable_feed: channableFeedUrl(c.env) !== null };
  return { alerts: alerts.length, ...await syncAlerts(c.db, kinds, alerts, at), secrets, zero_guard: zeroGuardMode(c.env) };
}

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
      c.catalog = await syncCatalog(c.db, { query: shopify.query, now: c.now, sleep: sleepOf(c), deadline: c.deadline }, SWEEP_EVERY_MS);
      return { ...c.catalog, shopify: shopify.stats() };
    },
  },
  {
    // Four times a day: category codes and texts that only the live feed has, and how far we are from it.
    name: "spartoo_live_feed", everyMs: 6 * HOUR, heavy: true,
    ready: c => catalogComplete(c) && channableFeedUrl(c.env) !== null,
    run: async c => {
      const response = await fetchOf(c)(channableFeedUrl(c.env) as string, { headers: { Accept: "application/xml" }, redirect: "manual", signal: AbortSignal.timeout(120_000) });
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
    run: async c => checkAmazonMarket(c.db, market, await (c.deps.amazonToken ?? getAmazonAccessToken)(c.env), fetchOf(c), c.now),
  })),
  {
    // On sale and out of the search: a report of its own, asked for four times a day and looked for more often.
    name: "amazon_hidden", everyMs: 20 * MINUTE, heavy: false, ready: async c => !!c.env.AMAZON_SP_API_REFRESH_TOKEN && await freshStep(c, "amazon_IT", 6 * HOUR),
    run: async c => readHiddenOffers(c.db, await (c.deps.amazonToken ?? getAmazonAccessToken)(c.env), fetchOf(c), c.now),
  },
  {
    name: "amazon_zero_guard", everyMs: 15 * MINUTE, heavy: false, maxBackoffMs: 30 * MINUTE,
    ready: c => zeroGuardMode(c.env) !== "off" && c.catalog !== null && !!c.env.AMAZON_SP_API_REFRESH_TOKEN,
    run: c => runZeroGuard(c.db, c.env, {
      query: createEngineShopify(c.env, c.deps).query, token: () => (c.deps.amazonToken ?? getAmazonAccessToken)(c.env), fetchImpl: fetchOf(c), now: c.now,
      sleep: sleepOf(c), deadline: c.deadline, sweptAt: c.catalog!.swept_at,
    }),
  },
  {
    // The few offers whose page sells another article: the current stock writer puts them back on sale every hour.
    name: "amazon_held", everyMs: 5 * MINUTE, heavy: false, maxBackoffMs: 30 * MINUTE,
    ready: c => zeroGuardMode(c.env) !== "off" && !!c.env.AMAZON_SP_API_REFRESH_TOKEN,
    run: c => holdBlocked(c.db, c.env, { token: () => (c.deps.amazonToken ?? getAmazonAccessToken)(c.env), fetchImpl: fetchOf(c), now: c.now, sleep: sleepOf(c), deadline: c.deadline }),
  },
  {
    name: "shop_orders", everyMs: 10 * MINUTE, heavy: false, maxBackoffMs: 30 * MINUTE,
    run: c => syncShopOrders(c.db, createEngineShopify(c.env, c.deps).query, c.now, c.deadline),
  },
  {
    name: "spartoo_orders", everyMs: 10 * MINUTE, heavy: false, ready: c => spartooConfigured(c.env),
    run: c => syncSpartooOrders(c.db, c.env, fetchOf(c), c.now),
  },
  {
    name: "spartoo_returns", everyMs: HOUR, heavy: false, ready: c => spartooConfigured(c.env),
    run: c => syncSpartooReturns(c.db, c.env, fetchOf(c), c.now),
  },
  // The four steps below write to a marketplace or to Shopify only for flows a person has handed over in the registry
  // (MARKETPLACE_CUTOVER_MODES). Until then they count what they would do.
  {
    name: "spartoo_import", everyMs: 10 * MINUTE, heavy: false, ready: async c => spartooConfigured(c.env) && await freshStep(c, "spartoo_orders", 15 * MINUTE) && await freshStep(c, "shop_orders", 15 * MINUTE),
    run: c => importSpartooOrders(c.db, c.env, writeDeps(c)),
  },
  {
    name: "spartoo_tracking", everyMs: 10 * MINUTE, heavy: false, ready: async c => spartooConfigured(c.env) && await freshStep(c, "spartoo_orders", 15 * MINUTE),
    run: c => sendSpartooTracking(c.db, c.env, writeDeps(c)),
  },
  {
    name: "spartoo_stock", everyMs: 10 * MINUTE, heavy: false, ready: c => catalogComplete(c) && spartooConfigured(c.env),
    run: c => pushSpartooStock(c.db, c.env, fetchOf(c), c.now),
  },
  ...AMAZON_MARKETS.map((market): Step => ({
    name: `amazon_offers_${market}`, everyMs: 10 * MINUTE, heavy: false,
    ready: async c => catalogComplete(c) && (ours(c.env, { provider: "amazon", market, flow: "stock" }) || ours(c.env, { provider: "amazon", market, flow: "price" })) && await freshStep(c, `amazon_${market}`, 6 * HOUR),
    run: c => syncAmazonOffers(c.db, c.env, market, { token: () => (c.deps.amazonToken ?? getAmazonAccessToken)(c.env), fetchImpl: fetchOf(c), now: c.now }),
  })),
  {
    name: "amazon_orders", everyMs: HOUR, heavy: false, ready: c => !!c.env.AMAZON_SP_API_REFRESH_TOKEN && !!c.env.AMAZON_SP_API_SELLER_ID,
    run: c => syncAmazonOrders(c.db, c.env, c.now, 5, c.deps.readAmazonOrders),
  },
  {
    // Amounts and parcels of the same orders, still without any buyer data: the base for creating them ourselves.
    name: "amazon_order_facts", everyMs: 10 * MINUTE, heavy: false, ready: c => !!c.env.AMAZON_SP_API_REFRESH_TOKEN && !!c.env.AMAZON_SP_API_SELLER_ID,
    run: c => syncAmazonOrderFacts(c.db, { token: () => (c.deps.amazonToken ?? getAmazonAccessToken)(c.env), fetchImpl: fetchOf(c), now: c.now }),
  },
  // Like the Spartoo ones: until the registry hands the flow over they only count.
  {
    name: "amazon_import", everyMs: 10 * MINUTE, heavy: false, ready: async c => await freshStep(c, "amazon_order_facts", 15 * MINUTE) && await freshStep(c, "shop_orders", 15 * MINUTE),
    run: c => importAmazonOrders(c.db, c.env, writeDeps(c)),
  },
  {
    name: "amazon_cancel", everyMs: 10 * MINUTE, heavy: false, ready: async c => await freshStep(c, "amazon_orders", 2 * HOUR) && await freshStep(c, "shop_orders", 15 * MINUTE),
    run: c => cancelAmazonOrders(c.db, c.env, writeDeps(c)),
  },
  {
    name: "amazon_tracking", everyMs: 10 * MINUTE, heavy: false, ready: async c => await freshStep(c, "amazon_order_facts", 15 * MINUTE) && await freshStep(c, "shop_orders", 15 * MINUTE),
    run: c => sendAmazonTracking(c.db, c.env, writeDeps(c)),
  },
  {
    name: "watch_orders", everyMs: 30 * MINUTE, heavy: false, ready: c => freshStep(c, "shop_orders", HOUR),
    run: async c => watchOrders(c.db, c.now(), { amazon: await freshStep(c, "amazon_orders", 3 * HOUR), spartoo: await freshStep(c, "spartoo_orders", 2 * HOUR), returns: await freshStep(c, "spartoo_returns", 6 * HOUR) }),
  },
  { name: "watch_engine", everyMs: 30 * MINUTE, heavy: false, run: watchEngine },
  {
    name: "tracking_links", everyMs: 30 * MINUTE, heavy: false, ready: c => trackingLinksMode(c.env) !== "off",
    run: c => repairTrackingLinks(c.env, {
      query: createEngineShopify(c.env, c.deps).query, update: fix => updateShopifyTracking(c.env, fix, c.deps), now: c.now, deadline: c.deadline,
      // Ten days back at every round: parcels still travelling keep being updated, and a missed round is made up for.
      sinceMs: c.now() - 10 * 24 * HOUR,
    }),
  },
  {
    // Last, because it uses the time that is left: why offers with stock are not on sale.
    name: "amazon_diagnosis", everyMs: 5 * MINUTE, heavy: false, ready: c => !!c.env.AMAZON_SP_API_REFRESH_TOKEN && !!c.env.AMAZON_SP_API_SELLER_ID,
    run: c => diagnoseAmazonOffers(c.db, c.env, { token: () => (c.deps.amazonToken ?? getAmazonAccessToken)(c.env), fetchImpl: fetchOf(c), now: c.now, sleep: sleepOf(c), deadline: c.deadline }),
  },
  {
    // After the diagnosis: puts right what we can answer ourselves on the offers Amazon keeps off sale, then the contacts of those on sale.
    name: "amazon_repair", everyMs: 5 * MINUTE, heavy: false, ready: c => repairMode(c.env) !== "off" && !!c.env.AMAZON_SP_API_REFRESH_TOKEN && !!c.env.AMAZON_SP_API_SELLER_ID,
    run: c => repairAmazonOffers(c.db, c.env, { token: () => (c.deps.amazonToken ?? getAmazonAccessToken)(c.env), fetchImpl: fetchOf(c), now: c.now, sleep: sleepOf(c), deadline: c.deadline }),
  },
  {
    // Offers on sale that Amazon keeps out of its search: sends what is missing, or only has it checked.
    name: "amazon_shown", everyMs: 5 * MINUTE, heavy: false, ready: async c => showMode(c.env) !== "off" && !!c.env.AMAZON_SP_API_REFRESH_TOKEN && !!c.env.AMAZON_SP_API_SELLER_ID && await freshStep(c, "amazon_hidden", 2 * HOUR),
    run: c => showHiddenOffers(c.db, c.env, { token: () => (c.deps.amazonToken ?? getAmazonAccessToken)(c.env), fetchImpl: fetchOf(c), now: c.now, sleep: sleepOf(c), deadline: c.deadline }),
  },
  {
    // Whether the pages and offers we opened went on sale; the two steps below open more only as these do.
    name: "amazon_opened", everyMs: 5 * MINUTE, heavy: false, ready: c => pagesMode(c.env) === "on" && !!c.env.AMAZON_SP_API_REFRESH_TOKEN && !!c.env.AMAZON_SP_API_SELLER_ID,
    run: c => followOpened(c.db, c.env, { token: () => (c.deps.amazonToken ?? getAmazonAccessToken)(c.env), fetchImpl: fetchOf(c), now: c.now, sleep: sleepOf(c), deadline: c.deadline }),
  },
  {
    // What each product without an offer needs; opens the offers itself only where the registry gives us the catalogue.
    name: "amazon_new_offers", everyMs: 5 * MINUTE, heavy: false, ready: c => catalogComplete(c) && !!c.env.AMAZON_SP_API_REFRESH_TOKEN && !!c.env.AMAZON_SP_API_SELLER_ID,
    run: c => openNewOffers(c.db, c.env, { token: () => (c.deps.amazonToken ?? getAmazonAccessToken)(c.env), fetchImpl: fetchOf(c), now: c.now, sleep: sleepOf(c), deadline: c.deadline }),
  },
  {
    // Pages for the products Amazon does not have: built from the shop's data and checked by Amazon before anything is created.
    name: "amazon_new_pages", everyMs: 5 * MINUTE, heavy: false, ready: async c => pagesMode(c.env) !== "off" && catalogComplete(c) && !!c.env.AMAZON_SP_API_REFRESH_TOKEN && !!c.env.AMAZON_SP_API_SELLER_ID && await freshStep(c, "amazon_new_offers", HOUR),
    run: c => createNewPages(c.db, c.env, { query: createEngineShopify(c.env, c.deps).query, token: () => (c.deps.amazonToken ?? getAmazonAccessToken)(c.env), fetchImpl: fetchOf(c), now: c.now, sleep: sleepOf(c), deadline: c.deadline }),
  },  {
    // Only reads: who the offers on sale of other brands say makes the goods. The repair step puts right what it finds.
    name: "amazon_contacts", everyMs: 5 * MINUTE, heavy: false, ready: c => !!c.env.AMAZON_SP_API_REFRESH_TOKEN && !!c.env.AMAZON_SP_API_SELLER_ID,
    run: c => readContacts(c.db, c.env, { token: () => (c.deps.amazonToken ?? getAmazonAccessToken)(c.env), fetchImpl: fetchOf(c), now: c.now, sleep: sleepOf(c), deadline: c.deadline }),
  },
  {
    // Only reads, a few pages at a time: whether each offer stands on the page of the article we would send.
    // Every ten minutes while pages are waiting, then once an hour.
    name: "amazon_page_check", everyMs: 10 * MINUTE, heavy: false, ready: async c => {
      if (!c.env.AMAZON_SP_API_REFRESH_TOKEN || !await freshStep(c, "amazon_IT", 6 * HOUR)) return false;
      const last = await readState<StepState>(c.db, "step:amazon_page_check");
      return !last?.ok_at || (last.detail as { waiting?: number } | null)?.waiting !== 0 || c.now() - last.ok_at >= HOUR - 10 * MINUTE;
    },
    run: c => checkPages(c.db, { token: () => (c.deps.amazonToken ?? getAmazonAccessToken)(c.env), fetchImpl: fetchOf(c), now: c.now, sleep: sleepOf(c), deadline: c.deadline }),
  },
  {
    // Only reads: the size Germany, France and Spain show for our clothes with a number. After the pages it looks at are known.
    name: "amazon_size_abroad", everyMs: 10 * MINUTE, heavy: false, ready: async c => {
      if (!c.env.AMAZON_SP_API_REFRESH_TOKEN || !await freshStep(c, "amazon_page_check", 3 * HOUR)) return false;
      const last = await readState<StepState>(c.db, "step:amazon_size_abroad");
      return !last?.ok_at || (last.detail as { waiting?: number } | null)?.waiting !== 0 || c.now() - last.ok_at >= HOUR - 10 * MINUTE;
    },
    run: c => checkSizesAbroad(c.db, { token: () => (c.deps.amazonToken ?? getAmazonAccessToken)(c.env), fetchImpl: fetchOf(c), now: c.now, sleep: sleepOf(c), deadline: c.deadline }),
  },
  {
    // The pages of our own brand, compared with the shop: only checked, or put right, as the switch says.
    name: "amazon_own_pages", everyMs: 5 * MINUTE, heavy: false, ready: async c => ownPagesMode(c.env) !== "off" && catalogComplete(c) && !!c.env.AMAZON_SP_API_REFRESH_TOKEN && !!c.env.AMAZON_SP_API_SELLER_ID && await freshStep(c, "amazon_IT", 6 * HOUR),
    run: c => keepOwnPages(c.db, c.env, { token: () => (c.deps.amazonToken ?? getAmazonAccessToken)(c.env), fetchImpl: fetchOf(c), now: c.now, sleep: sleepOf(c), deadline: c.deadline }),
  },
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
    // Counted from the start of the heartbeat, not of the step: otherwise every step would slip to the following heartbeat.
    await writeState(db, key, { ...base, ok_at: now(), finished_at: now(), failures: 0, error: null, next_at: context.tickAt + Math.max(0, step.everyMs - TICK_SLACK_MS), detail } satisfies StepState, now());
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
    const context: StepContext = { db, env, deps, now, tickAt: started, deadline: started + TICK_BUDGET_MS, catalog: await readState<SyncState>(db, "catalog") };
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
