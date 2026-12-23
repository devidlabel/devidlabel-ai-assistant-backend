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

/**
 * The only Shopify write of the engine: creating the order of a marketplace. It is reached only from the importer, which
 * asks the cutover registry first. Errors carry field names, never the customer's data.
 */
const ORDER_CREATE = `mutation MarketplaceOrderCreate($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
  orderCreate(order: $order, options: $options) { order { id name } userErrors { field message } }
}`;
export async function createShopifyOrder(env: { SHOPIFY_SHOP_DOMAIN?: string; SHOPIFY_API_VERSION?: string }, input: { order: Record<string, unknown>; options: Record<string, unknown> }, deps: EngineShopifyDeps = {}): Promise<{ id: string; name: string }> {
  const domain = (env.SHOPIFY_SHOP_DOMAIN ?? "").replace(/^https?:\/\//, "").replace(/\/+$/, "");
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(domain)) throw new Error("shopify_config_missing");
  const token = await (deps.token ?? (getShopifyAdminAccessToken as unknown as (e: unknown) => Promise<string>))(env);
  const response = await (deps.fetchImpl ?? fetch)(`https://${domain}/admin/api/${env.SHOPIFY_API_VERSION || "2026-01"}/graphql.json`, {
    method: "POST", headers: { "X-Shopify-Access-Token": token, "Content-Type": "application/json" }, body: JSON.stringify({ query: ORDER_CREATE, variables: input }), signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`shopify_status_${response.status}`);
  const payload = await response.json() as Payload<{ orderCreate: { order: { id: string; name: string } | null; userErrors: Array<{ field?: string[] | null }> } }>;
  if (payload.errors?.length) throw new Error("shopify_order_refused");
  const result = payload.data?.orderCreate;
  if (result?.userErrors?.length) throw new Error(`shopify_order_field:${(result.userErrors[0].field ?? ["unknown"]).filter(f => /^[A-Za-z0-9]+$/.test(f)).join("_").toLowerCase().slice(0, 40)}`);
  if (!result?.order) throw new Error("shopify_order_empty");
  return result.order;
}
