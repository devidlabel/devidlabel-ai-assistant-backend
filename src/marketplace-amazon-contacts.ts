import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces.js";
import { brandOf, isOwnBrand } from "./marketplace-amazon-brands.js";
import type { AmazonMarket } from "./marketplace-amazon-rules.js";
import type { D1Like } from "./marketplace-engine-store.js";
import { fewAtATime, turnstile } from "./marketplace-parallel.js";

/**
 * Who the offers on sale say makes the goods and answers for them. Offers written before each brand's contacts were known
 * can still carry ours on goods we only resell: Amazon sells them all the same, but what the buyer reads there is wrong.
 *
 * This step only reads: for each offer on sale of a brand that is not ours it keeps the two contacts Amazon holds and how
 * they compare with the brand's own. It uses the time the other steps leave, the most valuable goods first; what is right
 * is read again after two weeks, what is not after a day. The repair step (marketplace-amazon-repair.ts) writes the brand's
 * own where none or another one is found, under its own switch.
 *
 * MARKETPLACE_AMAZON_CONTACTS: off | plan (Amazon only checks each correction, nothing is changed) | on.
 */
export type ContactsMode = "off" | "plan" | "on";
export function contactsMode(env: { MARKETPLACE_AMAZON_CONTACTS?: string; MARKETPLACE_KILL_SWITCH?: string }): ContactsMode {
  const value = String(env.MARKETPLACE_AMAZON_CONTACTS ?? "").trim().toLowerCase();
  if (value !== "plan" && value !== "on") return "off";
  return value === "on" && String(env.MARKETPLACE_KILL_SWITCH ?? "").trim().toLowerCase() === "true" ? "plan" : value;
}

const API = "https://sellingpartnerapi-eu.amazon.com/listings/2021-08-01/items";
const DAY = 86_400_000, RUN_MS = 45_000, PER_RUN = 170, WORKERS = 4, CALL_EVERY_MS = 250;

/** right: the brand's own; ours: our address on another brand; other: neither; none: Amazon holds no contact; unknown: we hold none for the brand. (In the table also "sent": corrected, to be read again tomorrow.) */
export type ContactState = "right" | "ours" | "other" | "none" | "unknown";
type Json = Record<string, unknown>;
const first = (attributes: Json, key: string): Json => { const v = attributes[key]; return Array.isArray(v) && v[0] && typeof v[0] === "object" ? v[0] as Json : {}; };
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim().slice(0, 200) : null);

export function contactState(vendor: string | null, attributes: Json): { state: ContactState; maker: string | null; person: string | null } {
  const maker = text(first(attributes, "gpsr_manufacturer_reference").gpsr_manufacturer_email_address), person = text(first(attributes, "dsa_responsible_party_address").value), brand = brandOf(vendor);
  const state: ContactState = !isOwnBrand(vendor) && [maker, person].some(x => /devid\s*label/i.test(x ?? "")) ? "ours" : !maker && !person ? "none" : !brand ? "unknown" : maker === brand.maker && person === brand.person ? "right" : "other";
  return { state, maker, person };
}

export type ContactsRun = { read: number; left: number; stopped: string | null; /** Everything read so far, by outcome. */ so_far: Record<string, number> };

export async function readContacts(
  db: D1Like, env: { AMAZON_SP_API_SELLER_ID?: string },
  deps: { token: () => Promise<string>; fetchImpl: typeof fetch; now: () => number; sleep: (ms: number) => Promise<void>; deadline: number; workers?: number },
): Promise<ContactsRun> {
  const started = deps.now(), run: ContactsRun = { read: 0, left: 0, stopped: null, so_far: {} };
  const count = async () => { run.so_far = Object.fromEntries(((await db.prepare("SELECT state, COUNT(*) AS n FROM amazon_contacts GROUP BY state").all<{ state: string; n: number }>()).results ?? []).map(r => [r.state, r.n])); return run; };
  // Off sale, sold out or gone: the other steps look after those.
  await db.prepare("DELETE FROM amazon_contacts WHERE NOT EXISTS (SELECT 1 FROM amazon_listings l WHERE l.market = amazon_contacts.market AND l.sku = amazon_contacts.sku AND l.want_qty > 0 AND COALESCE(l.problem, '') NOT IN ('missing', 'not_active'))").run();
  const todo = (await db.prepare(
    `SELECT l.market, l.sku, l.vendor FROM amazon_listings l LEFT JOIN amazon_contacts c ON c.market = l.market AND c.sku = l.sku
     WHERE l.want_qty > 0 AND COALESCE(l.problem, '') NOT IN ('missing', 'not_active') AND LOWER(TRIM(COALESCE(l.vendor, ''))) NOT IN ('', 'devid label')
       AND (c.read_at IS NULL OR c.read_at < CASE WHEN c.state = 'right' THEN ?1 ELSE ?2 END)
     ORDER BY c.read_at IS NOT NULL, l.want_qty * l.want_price DESC, l.sku, l.market`,
  ).bind(started - 14 * DAY, started - DAY).all<{ market: AmazonMarket; sku: string; vendor: string | null }>()).results ?? [];
  run.left = todo.length;
  if (todo.length === 0) return count();
  const seller = env.AMAZON_SP_API_SELLER_ID ?? "";
  if (!/^[A-Z0-9]{8,30}$/.test(seller)) throw new Error("amazon_seller_missing");
  const token = await deps.token(), until = Math.min(deps.deadline, started + RUN_MS), turn = turnstile(CALL_EVERY_MS, deps.now, deps.sleep), { fetchImpl } = deps;
  let failed = 0;
  await fewAtATime(todo.slice(0, PER_RUN), deps.workers ?? WORKERS, async r => {
    await turn();
    if (deps.now() >= until) { run.stopped ??= "time_over"; return false; }
    let status = 0, body: Json = {};
    try {
      const response = await fetchImpl(`${API}/${encodeURIComponent(seller)}/${encodeURIComponent(r.sku)}?marketplaceIds=${AMAZON_EU_MARKETPLACES[r.market]}&includedData=attributes`, {
        headers: { "x-amz-access-token": token, Accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(20_000),
      });
      status = response.status;
      body = await response.json() as Json;
    } catch { /* the status says enough */ }
    if (status !== 200 && status !== 404) {
      if (status === 429 || ++failed >= 5) { run.stopped ??= `amazon_http_${status}`; return false; }
      return;
    }
    const found = contactState(r.vendor, (body.attributes ?? {}) as Json);
    await db.prepare(
      `INSERT INTO amazon_contacts (market, sku, vendor, state, maker, person, read_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
       ON CONFLICT (market, sku) DO UPDATE SET vendor = excluded.vendor, state = excluded.state, maker = excluded.maker, person = excluded.person, read_at = excluded.read_at`,
    ).bind(r.market, r.sku, r.vendor, found.state, found.maker, found.person, deps.now()).run();
    run.read++; run.left--;
  });
  return count();
}
