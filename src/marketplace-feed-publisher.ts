import { catalogCounts, iterateCatalog } from "./marketplace-catalog-sync.js";
import { readState, saveReport, writeState, type D1Like } from "./marketplace-engine-store.js";
import {
  SPARTOO_FEED_HEAD, SPARTOO_FEED_TAIL, compareSpartooFeeds, createFeedBuilder, createFeedReader, parseFeedProduct, parsedFromItem,
  renderSpartooFeedItem, seedFromProduct, spartooGender, type FeedItem, type FeedOptions, type FeedSeed, type ParsedProduct, type SeedTexts,
} from "./marketplace-spartoo-feed.js";
import { rememberFeedSizes } from "./marketplace-spartoo-stock.js";
import { deriveSpartooGender, learnCategories, type CategoryModel } from "./marketplace-spartoo-rules.js";

/**
 * Builds the Spartoo product feed from the stored catalogue and publishes it to KV, from where the public route serves
 * it. Publishing changes nothing at Spartoo until the address of the feed is changed in the Spartoo back office.
 */
export type KvLike = {
  put(key: string, value: ArrayBuffer | string, options?: { metadata?: unknown; expirationTtl?: number }): Promise<void>;
  getWithMetadata<M>(key: string, options: { type: "stream" }): Promise<{ value: ReadableStream<Uint8Array> | null; metadata: M | null }>;
};
export const FEED_KEY = "marketplace:spartoo:feed:current";
export const FEED_DAY_PREFIX = "marketplace:spartoo:feed:day:";
const DAY_COPY_TTL_SECONDS = 21 * 86_400;

export type FeedMeta = { bytes: number; hash: string; built_at: number; products: number; sizes: number; units: number };
export type FeedHold = { since: number; builds: number; products: number; sizes: number; reason: string };
export type FeedState = { current: FeedMeta | null; hold: FeedHold | null; /** Set by a person to let a big drop through once. */ release?: boolean; checked_at: number };

const SAMPLES = { samples: 60, examples: 25 };

// ---------------------------------------------------------------------------
// What the live feed knows and Shopify does not
// ---------------------------------------------------------------------------
export async function loadSeedMaps(db: D1Like): Promise<{ styles: Map<string, string>; texts: Map<string, SeedTexts>; model: CategoryModel; live: Set<string> }> {
  const styles = new Map<string, string>(), texts = new Map<string, SeedTexts>(), live = new Set<string>();
  for (const row of (await db.prepare("SELECT reference, style, texts FROM spartoo_seeds").all<{ reference: string; style: string | null; texts: string | null }>()).results ?? []) {
    live.add(row.reference);
    if (row.style && row.style !== "0") styles.set(row.reference, row.style);
    if (row.texts && row.texts !== "{}") texts.set(row.reference, JSON.parse(row.texts) as SeedTexts);
  }
  type Row = { reference: string; style: string; type: string | null; psc1: string | null; title: string | null; tags: string | null };
  const samples = ((await db.prepare(
    `SELECT s.reference AS reference, s.style AS style, p.product_type AS type, json_extract(p.node, '$.psc1.value') AS psc1,
            p.title AS title, json_extract(p.node, '$.tags') AS tags
     FROM spartoo_seeds s JOIN products p ON p.id = 'gid://shopify/Product/' || s.reference WHERE s.style IS NOT NULL AND s.style NOT IN ('', '0')`,
  ).all<Row>()).results ?? []).map(r => {
    let tags: string[] = [];
    try { tags = JSON.parse(r.tags ?? "[]") as string[]; } catch { /* no tags */ }
    const sex = spartooGender(r.reference, [], r.psc1) ?? deriveSpartooGender({ psCategory1: r.psc1, tags, title: r.title ?? "", productType: r.type ?? "" });
    return { productType: r.type ?? "", sex, code: r.style };
  });
  return { styles, texts, model: learnCategories(samples), live };
}

export async function saveSeeds(db: D1Like, seeds: readonly FeedSeed[], now: number): Promise<void> {
  for (let i = 0; i < seeds.length; i += 200) {
    const rows = seeds.slice(i, i + 200).map(s => ({ r: s.reference, s: s.style, t: JSON.stringify(s.texts) }));
    // A code or a text once seen is never replaced by an empty one.
    await db.prepare(
      `INSERT INTO spartoo_seeds (reference, style, texts, seen_at)
       SELECT json_extract(value, '$.r'), json_extract(value, '$.s'), json_extract(value, '$.t'), ?2 FROM json_each(?1) WHERE true
       ON CONFLICT (reference) DO UPDATE SET seen_at = excluded.seen_at,
         style = CASE WHEN excluded.style IN ('', '0') THEN spartoo_seeds.style ELSE excluded.style END,
         texts = CASE WHEN excluded.texts = '{}' THEN spartoo_seeds.texts ELSE excluded.texts END`,
    ).bind(JSON.stringify(rows), now).run();
  }
}

/** Reads a feed as a stream; `keep` receives the comparable shape of every product, seeds are returned in full. */
export async function readFeedStream(body: ReadableStream<Uint8Array>): Promise<{ parsed: Map<string, ParsedProduct>; seeds: FeedSeed[]; chars: number }> {
  const parsed = new Map<string, ParsedProduct>(), seeds: FeedSeed[] = [];
  const reader = createFeedReader(node => {
    const product = parseFeedProduct(node), seed = seedFromProduct(node);
    if (product.reference) parsed.set(product.reference, product);
    if (seed) seeds.push(seed);
  });
  const decoder = new TextDecoder("utf-8"), source = body.getReader();
  let chars = 0;
  for (;;) {
    const { done, value } = await source.read();
    const text = done ? decoder.decode() : decoder.decode(value, { stream: true });
    chars += text.length;
    if (text) reader.push(text);
    if (done) break;
  }
  reader.end();
  return { parsed, seeds, chars };
}

// ---------------------------------------------------------------------------
// Publishing
// ---------------------------------------------------------------------------
export type FeedSize = { products: number; sizes: number; units: number };
const CONFIRM_MS = 30 * 60_000, CONFIRM_BUILDS = 3;

/**
 * A feed that suddenly shrinks is more often a reading problem than a real clear-out, and Spartoo switches off what
 * disappears. A drop over 20% waits until it has been seen three times over half an hour; over 50% it waits for a person.
 */
export function decidePublish(previous: FeedSize | null, next: FeedSize, hold: FeedHold | null, now: number, release = false): { publish: boolean; hold: FeedHold | null } {
  if (next.products === 0 || next.sizes === 0) return { publish: false, hold: { since: hold?.since ?? now, builds: (hold?.builds ?? 0) + 1, products: 0, sizes: 0, reason: "empty_feed" } };
  if (!previous || previous.products === 0) return { publish: true, hold: null };
  const ratio = Math.min(next.products / previous.products, next.sizes / previous.sizes);
  if (ratio >= 0.8 || release) return { publish: true, hold: null };
  const builds = (hold?.builds ?? 0) + 1, since = hold?.since ?? now;
  const confirmed = ratio >= 0.5 && builds >= CONFIRM_BUILDS && now - since >= CONFIRM_MS;
  if (confirmed) return { publish: true, hold: null };
  return { publish: false, hold: { since, builds, products: next.products, sizes: next.sizes, reason: ratio >= 0.5 ? "drop_over_20_percent" : "drop_over_50_percent_needs_release" } };
}

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, "0")).join("");

export async function gzipParts(parts: AsyncIterable<string>): Promise<{ body: ArrayBuffer; bytes: number }> {
  const encoder = new TextEncoder(), gzip = new CompressionStream("gzip"), writer = gzip.writable.getWriter();
  const output = new Response(gzip.readable).arrayBuffer();
  let bytes = 0;
  try {
    let pending = "";
    for await (const part of parts) {
      pending += part;
      if (pending.length < 65_536) continue;
      const chunk = encoder.encode(pending);
      pending = "";
      bytes += chunk.byteLength;
      await writer.write(chunk);
    }
    const last = encoder.encode(pending);
    bytes += last.byteLength;
    await writer.write(last);
    await writer.close();
  } catch (error) {
    await writer.abort(error).catch(() => undefined);
    await output.catch(() => undefined);
    throw error;
  }
  return { body: await output, bytes };
}

export type FeedRun = { published: boolean; reason: string; meta: FeedMeta | null; built: FeedSize; hold: FeedHold | null };

export async function publishSpartooFeed(db: D1Like, kv: KvLike, now: () => number): Promise<FeedRun> {
  const started = now();
  const state = await readState<FeedState>(db, "spartoo_feed");
  const counts = await catalogCounts(db);
  const nothing: FeedSize = { products: 0, sizes: 0, units: 0 };
  // The very first feed must be complete; later a brand-new product may wait for its texts for one round.
  if (counts.products === 0 || (state?.current ? counts.without_details > Math.max(10, counts.products * 0.02) : counts.without_details > 0))
    return { published: false, reason: "catalogue_not_ready", meta: null, built: nothing, hold: state?.hold ?? null };
  const seeds = await loadSeedMaps(db);
  if (seeds.styles.size === 0) return { published: false, reason: "category_codes_not_ready", meta: null, built: nothing, hold: state?.hold ?? null };
  const builder = createFeedBuilder({
    styleByReference: seeds.styles, textsByReference: seeds.texts, liveReferences: seeds.live, categoryModel: seeds.model, repair: true, excludeFatal: true, now: started, sampleSize: SAMPLES,
  });
  const size: FeedSize = { products: 0, sizes: 0, units: 0 };
  let onSaleInFrance = 0;
  const sent: Array<Pick<FeedItem, "reference" | "sizes">> = [];
  async function* parts(): AsyncGenerator<string> {
    yield SPARTOO_FEED_HEAD;
    for await (const product of iterateCatalog(db)) {
      const item = builder.add(product);
      if (!item) continue;
      size.products++;
      size.sizes += item.sizes.length;
      size.units += item.sizes.reduce((sum, s) => sum + s.quantity, 0);
      if (item.languages.some(l => l.sales)) onSaleInFrance++;
      sent.push({ reference: item.reference, sizes: item.sizes });
      yield renderSpartooFeedItem(item);
    }
    yield SPARTOO_FEED_TAIL;
  }
  const { body, bytes } = await gzipParts(parts());
  const hash = hex(await crypto.subtle.digest("SHA-256", body)).slice(0, 32);
  const meta: FeedMeta = { bytes, hash, built_at: started, ...size };
  const decision = decidePublish(state?.current ?? null, size, state?.hold ?? null, started, state?.release === true);
  const summary = builder.summary();
  const report = {
    ...size, bytes, gzip_bytes: body.byteLength, hash, catalogue: counts, french_sales: onSaleInFrance, seeds: { categories: seeds.styles.size, translated: seeds.texts.size },
    excluded: summary.excluded, issues: summary.issues, repairs: summary.repairs, rejected: summary.rejected.slice(0, 200), hold: decision.hold,
  };
  if (!decision.publish) {
    await writeState(db, "spartoo_feed", { current: state?.current ?? null, hold: decision.hold, checked_at: started } satisfies FeedState, started);
    await saveReport(db, "spartoo_feed_held", report, started);
    return { published: false, reason: decision.hold?.reason ?? "held", meta, built: size, hold: decision.hold };
  }
  const unchanged = state?.current?.hash === hash;
  if (!unchanged) {
    await kv.put(FEED_KEY, body, { metadata: meta });
    const day = new Date(started).toISOString().slice(0, 10);
    if (!state?.current || new Date(state.current.built_at).toISOString().slice(0, 10) !== day)
      await kv.put(FEED_DAY_PREFIX + day, body, { metadata: meta, expirationTtl: DAY_COPY_TTL_SECONDS }); // one copy a day, to check later what was offered
    await rememberFeedSizes(db, sent, started);
    await saveReport(db, "spartoo_feed", report, started);
  }
  await writeState(db, "spartoo_feed", { current: unchanged ? state!.current : meta, hold: null, checked_at: started } satisfies FeedState, started);
  return { published: !unchanged, reason: unchanged ? "unchanged" : "published", meta, built: size, hold: null };
}

// ---------------------------------------------------------------------------
// Comparison with the feed that is live today
// ---------------------------------------------------------------------------
async function parsedOwnFeed(db: D1Like, options: FeedOptions): Promise<{ parsed: Map<string, ParsedProduct>; summary: ReturnType<ReturnType<typeof createFeedBuilder>["summary"]> }> {
  const builder = createFeedBuilder({ ...options, sampleSize: SAMPLES });
  const parsed = new Map<string, ParsedProduct>();
  for await (const product of iterateCatalog(db)) {
    const item: FeedItem | null = builder.add(product);
    if (item) parsed.set(item.reference, parsedFromItem(item));
  }
  return { parsed, summary: builder.summary() };
}

export type ReferenceRun = { products: number; seeds: number; chars: number };
/** Reads the live Channable feed: keeps its category codes and texts, and measures how far our two versions are from it. */
export async function compareWithLiveFeed(db: D1Like, body: ReadableStream<Uint8Array>, now: () => number): Promise<ReferenceRun> {
  const live = await readFeedStream(body);
  if (live.parsed.size === 0) throw new Error("channable_feed_empty");
  await saveSeeds(db, live.seeds, now());
  const seeds = await loadSeedMaps(db);
  const plain = await parsedOwnFeed(db, { styleByReference: seeds.styles, textsByReference: seeds.texts });
  await saveReport(db, "spartoo_parity", { live_products: live.parsed.size, ...compareSpartooFeeds(plain.parsed, live.parsed, SAMPLES), excluded: plain.summary.excluded, issues: plain.summary.issues }, now());
  plain.parsed.clear();
  const final = await parsedOwnFeed(db, { styleByReference: seeds.styles, textsByReference: seeds.texts, liveReferences: seeds.live, categoryModel: seeds.model, repair: true, excludeFatal: true, now: now() });
  await saveReport(db, "spartoo_final_vs_live", { live_products: live.parsed.size, ...compareSpartooFeeds(final.parsed, live.parsed, SAMPLES), repairs: final.summary.repairs, rejected: final.summary.rejected.slice(0, 200) }, now());
  return { products: live.parsed.size, seeds: live.seeds.length, chars: live.chars };
}
