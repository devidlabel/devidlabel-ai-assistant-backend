import { getShopifyAdminAccessToken, type Env as ShopifyEnv } from "./index.js";

/**
 * Shopify reader of the marketplace engine. Two differences from the shared client: a timeout that suits background
 * reads, and it watches the query-cost bucket so that the assistant on the shop always finds points left.
 * It refuses anything that is not a query: this client cannot change the shop.
 */
export type EngineShopifyDeps = { fetchImpl?: typeof fetch; now?: () => number; sleep?: (ms: number) => Promise<void>; token?: (env: unknown) => Promise<string> };
type CostStatus = { currentlyAvailable?: number; restoreRate?: number; maximumAvailable?: number };
type Payload<T> = { data?: T; errors?: Array<{ message?: string; extensions?: { code?: string } }>; extensions?: { cost?: { throttleStatus?: CostStatus } } };

const TIMEOUT_MS = 25_000;
/** Share of the bucket left to the other parts of the Worker (assistant, order lookup). */
const RESERVE_SHARE = 0.4;

export function createEngineShopify(env: { SHOPIFY_SHOP_DOMAIN?: string; SHOPIFY_API_VERSION?: string }, deps: EngineShopifyDeps = {}) {
  const fetchImpl = deps.fetchImpl ?? fetch, sleep = deps.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
  const domain = (env.SHOPIFY_SHOP_DOMAIN ?? "").replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const version = env.SHOPIFY_API_VERSION || "2026-01";
  let token: string | null = null, bucket: CostStatus | null = null, calls = 0;
  const query = async <T>(document: string, variables: Record<string, unknown> = {}): Promise<T> => {
    if (!/^\s*(query\b|\{)/.test(document)) throw new Error("engine_shopify_read_only");
    if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(domain)) throw new Error("shopify_config_missing");
    token ??= await (deps.token ?? (getShopifyAdminAccessToken as unknown as (e: unknown) => Promise<string>))(env as unknown as ShopifyEnv);
    if (bucket?.currentlyAvailable !== undefined && bucket.maximumAvailable && bucket.restoreRate) {
      const missing = bucket.maximumAvailable * RESERVE_SHARE - bucket.currentlyAvailable;
      if (missing > 0) await sleep(Math.min(20_000, Math.ceil(missing / bucket.restoreRate * 1000)));
    }
    calls++;
    const response = await fetchImpl(`https://${domain}/admin/api/${version}/graphql.json`, {
      method: "POST", headers: { "X-Shopify-Access-Token": token, "Content-Type": "application/json" },
      body: JSON.stringify({ query: document, variables }), signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 429) throw new Error("shopify_throttled");
    if (!response.ok) throw new Error(`shopify_status_${response.status}`);
    const payload = await response.json() as Payload<T>;
    bucket = payload.extensions?.cost?.throttleStatus ?? bucket;
    if (payload.errors?.length) {
      if (payload.errors.some(e => e.extensions?.code === "THROTTLED" || /throttled/i.test(e.message ?? ""))) throw new Error("shopify_throttled");
      if (payload.errors.some(e => e.extensions?.code === "MAX_COST_EXCEEDED" || /max(imum)? cost/i.test(e.message ?? ""))) throw new Error("shopify_cost_exceeded");
      // Field and scope names only: Shopify errors never carry a secret, but keep them short.
      const text = payload.errors.map(e => e.message ?? "error").join(" | ").replace(/[^A-Za-z0-9 _=;:.,'()\[\]|-]/g, " ").replace(/\s+/g, " ").slice(0, 200);
      throw new Error(`shopify_query_error:${text}`);
    }
    if (!payload.data) throw new Error("shopify_empty_data");
    return payload.data;
  };
  return { query, stats: () => ({ calls, available: bucket?.currentlyAvailable ?? null }) };
}
export type EngineShopify = ReturnType<typeof createEngineShopify>;

export type FoundOrder = { id: string; name: string };
const FIND_BY_SOURCE = "query FindMarketplaceOrder($query: String!) { orders(first: 2, query: $query) { nodes { id name } } }";
const RECENT_MARKETPLACE = `query RecentMarketplaceOrders($query: String!, $after: String) {
  orders(first: 100, after: $after, query: $query) { pageInfo { hasNextPage endCursor } nodes { id name customAttributes { key value } } }
}`;
const RECENT_DAYS = 20, RECENT_PAGES = 15;
type RecentNode = FoundOrder & { customAttributes: Array<{ key: string; value: string | null }> };

/**
 * The Shopify order of a marketplace order, whoever created it. Ours carry the marketplace id as source identifier;
 * Channable's only as the attribute "Spartoo Order ID" / "Amazon Order ID", which the order search cannot filter on, so
 * the marketplace orders of the last days are read once and compared. Without this an order Channable had just created,
 * not yet in our picture of the shop, would be created a second time. A list read only in part is an error: no order then.
 */
export function marketplaceOrderFinder(query: <T>(document: string, variables?: Record<string, unknown>) => Promise<T>, now: () => number) {
  let recent: Promise<Map<string, FoundOrder>> | null = null;
  const readRecent = async (): Promise<Map<string, FoundOrder>> => {
    const found = new Map<string, FoundOrder>(), since = new Date(now() - RECENT_DAYS * 86_400_000).toISOString();
    let after: string | null = null;
    for (let page = 0; page < RECENT_PAGES; page++) {
      const data: { orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: RecentNode[] } } =
        await query(RECENT_MARKETPLACE, { query: `(source_name:amazon OR source_name:spartoo) AND created_at:>='${since}'`, after });
      for (const node of data.orders.nodes) for (const a of node.customAttributes) if (/^(Spartoo|Amazon) Order ID$/.test(a.key) && a.value) found.set(a.value.trim(), { id: node.id, name: node.name });
      if (!data.orders.pageInfo.hasNextPage) return found;
      after = data.orders.pageInfo.endCursor;
    }
    throw new Error("shopify_recent_orders_incomplete");
  };
  return async (orderId: string): Promise<FoundOrder | null> => {
    const own = (await query<{ orders: { nodes: FoundOrder[] } }>(FIND_BY_SOURCE, { query: `source_identifier:'${orderId.replace(/[^A-Za-z0-9._-]/g, "")}'` })).orders.nodes[0];
    if (own) return own;
    recent ??= readRecent();
    return (await recent).get(orderId) ?? null;
  };
}

/**
 * The Shopify writes of the engine, three in all: the order of a marketplace and its cancellation (reached only from the
 * Amazon and Spartoo order steps, which ask the cutover registry first) and the carrier address of a shipment (only when
 * MARKETPLACE_TRACKING_LINKS says so).
 * Errors carry field names, never the customer's data.
 */
type ShopEnv = { SHOPIFY_SHOP_DOMAIN?: string; SHOPIFY_API_VERSION?: string };
async function shopifyWrite<T>(env: ShopEnv, document: string, variables: Record<string, unknown>, deps: EngineShopifyDeps, refused: string): Promise<T | undefined> {
  const domain = (env.SHOPIFY_SHOP_DOMAIN ?? "").replace(/^https?:\/\//, "").replace(/\/+$/, "");
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(domain)) throw new Error("shopify_config_missing");
  const token = await (deps.token ?? (getShopifyAdminAccessToken as unknown as (e: unknown) => Promise<string>))(env);
  const response = await (deps.fetchImpl ?? fetch)(`https://${domain}/admin/api/${env.SHOPIFY_API_VERSION || "2026-01"}/graphql.json`, {
    method: "POST", headers: { "X-Shopify-Access-Token": token, "Content-Type": "application/json" }, body: JSON.stringify({ query: document, variables }), signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`shopify_status_${response.status}`);
  const payload = await response.json() as Payload<T>;
  if (payload.errors?.length) throw new Error(payload.errors.some(e => e.extensions?.code === "ACCESS_DENIED" || /access denied/i.test(e.message ?? "")) ? `${refused}:permission_missing` : refused);
  return payload.data;
}

const TRACKING_UPDATE = `mutation TrackingLink($fulfillmentId: ID!, $trackingInfoInput: FulfillmentTrackingInput!, $notifyCustomer: Boolean) {
  fulfillmentTrackingInfoUpdate(fulfillmentId: $fulfillmentId, trackingInfoInput: $trackingInfoInput, notifyCustomer: $notifyCustomer) { fulfillment { id } userErrors { field message } }
}`;
export async function updateShopifyTracking(env: ShopEnv, fix: { fulfillmentId: string; company: string; number: string; url: string; email: boolean }, deps: EngineShopifyDeps = {}): Promise<void> {
  const data = await shopifyWrite<{ fulfillmentTrackingInfoUpdate: { fulfillment: { id: string } | null; userErrors: unknown[] } }>(env, TRACKING_UPDATE,
    { fulfillmentId: fix.fulfillmentId, trackingInfoInput: { company: fix.company, number: fix.number, url: fix.url }, notifyCustomer: fix.email }, deps, "shopify_tracking_refused");
  if (data?.fulfillmentTrackingInfoUpdate?.userErrors?.length || !data?.fulfillmentTrackingInfoUpdate?.fulfillment) throw new Error("shopify_tracking_refused");
}

const ORDER_CANCEL = `mutation MarketplaceOrderCancel($orderId: ID!, $staffNote: String) {
  orderCancel(orderId: $orderId, reason: OTHER, restock: true, notifyCustomer: false, staffNote: $staffNote) { job { id } orderCancelUserErrors { field message } }
}`;
/** No refund is asked for: the money of a marketplace order is the marketplace's to give back, and it has. */
export async function cancelShopifyOrder(env: ShopEnv, input: { orderId: string; note: string }, deps: EngineShopifyDeps = {}): Promise<void> {
  const data = await shopifyWrite<{ orderCancel: { job: { id: string } | null; orderCancelUserErrors: unknown[] } }>(env, ORDER_CANCEL,
    { orderId: input.orderId, staffNote: input.note.slice(0, 255) }, deps, "shopify_cancel_refused");
  if (data?.orderCancel?.orderCancelUserErrors?.length || !data?.orderCancel?.job) throw new Error("shopify_cancel_refused");
}

const ORDER_CREATE = `mutation MarketplaceOrderCreate($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
  orderCreate(order: $order, options: $options) { order { id name } userErrors { field message } }
}`;
export async function createShopifyOrder(env: ShopEnv, input: { order: Record<string, unknown>; options: Record<string, unknown> }, deps: EngineShopifyDeps = {}): Promise<{ id: string; name: string }> {
  const create = async (variables: { order: Record<string, unknown>; options: Record<string, unknown> }) =>
    (await shopifyWrite<{ orderCreate: { order: { id: string; name: string } | null; userErrors: Array<{ field?: string[] | null }> } }>(env, ORDER_CREATE, variables, deps, "shopify_order_refused"))?.orderCreate;
  // Linking a customer already on file needs write_customers: without it Shopify refuses the whole order (nothing is
  // created), so it goes in again with the email on the order and no customer record.
  const result = await create(input).catch(error => {
    if (!(error instanceof Error && error.message === "shopify_order_refused:permission_missing" && "customer" in input.order)) throw error;
    const { customer: _customer, ...order } = input.order;
    return create({ order, options: input.options });
  });;
  if (result?.userErrors?.length) throw new Error(`shopify_order_field:${(result.userErrors[0].field ?? ["unknown"]).filter(f => /^[A-Za-z0-9]+$/.test(f)).join("_").toLowerCase().slice(0, 40)}`);
  if (!result?.order) throw new Error("shopify_order_empty");
  return result.order;
}
