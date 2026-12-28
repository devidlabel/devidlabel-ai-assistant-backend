// Runs queued Amazon listing jobs from ops/amazon/jobs/queue.json through the worker.
// Each job runs once: a job whose result file already exists is skipped.
// Kinds:
//   patch   -> /internal/amazon/create-listing, method PATCH (only the attributes in the spec)
//   put     -> /internal/amazon/create-listing, method PUT (requirements LISTING or LISTING_OFFER_ONLY)
//   inspect -> /internal/amazon/gpsr-batch mode INSPECT (attributes + all issues; keys: other attributes to show, by name)
//   diag    -> /internal/amazon/gpsr-batch mode DIAG (status + error codes)
// mode PREVIEW validates only; mode LIVE writes (confirm INVIA added here).
import fs from "node:fs";
import { execSync } from "node:child_process";

const BASE = "https://devidlabel-ai-assistant-backend.devidlabel.workers.dev";
const T = (process.env.T0 || "").replace(/[\r\n\t ]/g, "");
const QUEUE = "ops/amazon/jobs/queue.json";
const OUT = "ops/amazon/jobs/results";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function post(path, body) {
  for (let k = 0; k < 3; k++) {
    try {
      const r = await fetch(BASE + path, { method: "POST", headers: { Authorization: "Bearer " + T, "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json();
      if (j && (j.results || typeof j.ok === "boolean")) return j;
    } catch (e) { /* retry */ }
    await sleep(3000 * (k + 1));
  }
  return null;
}

function loadItems(job) {
  const spec = JSON.parse(fs.readFileSync(job.spec, "utf8"));
  let items = (spec.items || []).map(({ blk, ...r }) => r);
  if (job.only && job.only.length) { const s = new Set(job.only); items = items.filter((x) => s.has(x.sku)); }
  if (job.offset || job.count) items = items.slice(job.offset || 0, (job.offset || 0) + (job.count || items.length));
  return items;
}

let shopifyCache = null;
async function shopifyEligible() {
  if (shopifyCache) return shopifyCache;
  const map = new Map();
  let after = null;
  for (let page = 0; page < 1000; page++) {
    const u = new URL(BASE + "/internal/amazon/shopify-eligible-page");
    if (after) u.searchParams.set("after", after);
    let j = null;
    for (let k = 0; k < 4 && !j; k++) {
      try { const r = await fetch(u, { headers: { Authorization: "Bearer " + T, Accept: "application/json" } }); if (r.ok) j = await r.json(); } catch (e) { /* retry */ }
      if (!j) await sleep(3000 * (k + 1));
    }
    if (!j) throw new Error("shopify_page_failed");
    for (const v of j.eligible_variants || []) if (v.sku) map.set(v.sku, v);
    after = j.next_cursor || null;
    if (!j.has_more || !after) break;
  }
  console.log("shopify eligible variants", map.size);
  shopifyCache = map;
  return map;
}

// Sets quantity and price from live Shopify (active, stock > 0) and drops children
// that are no longer eligible, plus parents left without children.
async function refreshFromShopify(items, mkt) {
  const sh = await shopifyEligible();
  const kept = [];
  let dropped = 0;
  for (const it of items) {
    const a = it.attributes || {};
    const isParent = (a.parentage_level || [{}])[0].value === "parent";
    if (isParent) { kept.push(it); continue; }
    const v = sh.get(it.sku);
    if (!v) { dropped++; continue; }
    const price = Number(v.price);
    if (a.fulfillment_availability) a.fulfillment_availability = [{ fulfillment_channel_code: "DEFAULT", quantity: v.inventory_quantity, marketplace_id: mkt }];
    if (a.purchasable_offer && Number.isFinite(price) && price > 0) {
      a.purchasable_offer = [{ marketplace_id: mkt, currency: "EUR", our_price: [{ schedule: [{ value_with_tax: price }] }] }];
      const lp = a.list_price && Number(a.list_price[0].value_with_tax);
      if (!lp || lp < price) a.list_price = [{ currency: "EUR", value_with_tax: price, marketplace_id: mkt }];
    }
    kept.push(it);
  }
  const parentsWithKids = new Set(kept.map((x) => ((x.attributes.child_parent_sku_relationship || [{}])[0] || {}).parent_sku).filter(Boolean));
  const out = kept.filter((x) => (x.attributes.parentage_level || [{}])[0].value !== "parent" || parentsWithKids.has(x.sku));
  console.log("refresh: kept", out.length, "dropped not eligible", dropped, "dropped empty parents", kept.length - out.length);
  // parents first so children can attach
  out.sort((x, y) => ((y.attributes.parentage_level || [{}])[0].value === "parent") - ((x.attributes.parentage_level || [{}])[0].value === "parent"));
  return out;
}

function applyOverrides(items, ov) {
  if (!ov) return items;
  for (const it of items) for (const [k, v] of Object.entries(ov)) it.attributes[k] = JSON.parse(JSON.stringify(v));
  return items;
}

async function runListing(job) {
  if (job.mode === "PREVIEW_THEN_LIVE") {
    const pre = await runListing({ ...job, mode: "PREVIEW" });
    const allow = job.allow_codes || [];
    const ok = pre.res.filter((r) => r.http === 200 && (r.e || []).every((e) => allow.some((c) => String(e).startsWith(c + ":")))).map((r) => r.sku);
    const live = ok.length ? await runListing({ ...job, mode: "LIVE", only: ok, refresh: job.refresh }) : { sum: {}, res: [] };
    return { sum: { preview: pre.sum, live: live.sum }, res: pre.res, live: live.res };
  }
  let items = applyOverrides(loadItems(job), job.overrides);
  if (job.refresh) items = await refreshFromShopify(items, "APJ6JRA9NG5V4");
  const res = [];
  let queue = items.slice();
  for (let round = 0; round < 4 && queue.length; round++) {
    const retry = [];
    for (let i = 0; i < queue.length; i += 40) {
      const batch = queue.slice(i, i + 40);
      const body = { mode: job.mode, marketplace: job.marketplace || "IT", requirements: job.requirements || "LISTING", method: job.kind === "patch" ? "PATCH" : "PUT", productType: "PANTS", items: batch };
      if (job.mode === "LIVE") body.confirm = "INVIA";
      const j = await post("/internal/amazon/create-listing", body);
      if (!j || !j.results) { for (const x of batch) res.push({ sku: x.sku, err: "no_response" }); continue; }
      for (const r of j.results) {
        if (r.http === 429) { retry.push(batch.find((x) => x.sku === r.sku)); continue; }
        res.push(r);
      }
    }
    queue = retry.filter(Boolean);
    if (queue.length) { console.log("throttled, retrying", queue.length); await sleep(20000); }
  }
  for (const x of queue) res.push({ sku: x.sku, err: "throttled" });
  const sum = {};
  for (const r of res) { const k = r.err ? "ERR:" + r.err : (r.status || "?") + ":" + ((r.errors || [])[0] || "ok").slice(0, 90); sum[k] = (sum[k] || 0) + 1; }
  return { sum, res: res.map((r) => ({ sku: r.sku, http: r.http, st: r.status, e: (r.errors || []).map((x) => x.slice(0, job.err_len || 220)), w: (r.warnings || []).slice(0, 6), err: r.err, detail: r.detail, asin: r.asin })) };
}

async function runRead(job) {
  const skus = job.skus || loadItems(job).map((x) => x.sku);
  const res = [];
  for (let i = 0; i < skus.length; i += 25) {
    const j = await post("/internal/amazon/gpsr-batch", { mode: job.kind === "inspect" ? "INSPECT" : "DIAG", marketplace: job.marketplace || "IT", skus: skus.slice(i, i + 25), ...(job.keys ? { keys: job.keys } : {}) });
    if (j && j.results) res.push(...j.results); else res.push(...skus.slice(i, i + 25).map((sku) => ({ sku, err: "no_response" })));
  }
  const sum = {};
  for (const r of res) for (const c of (r.issues || []).map((x) => (typeof x === "string" ? x.split(":")[0] : String(x.code) + (x.severity === "ERROR" ? "" : "w")))) sum[c] = (sum[c] || 0) + 1;
  return { sum, res };
}

const MKT_ID = { IT: "APJ6JRA9NG5V4", DE: "A1PA6795UKMFR9", FR: "A13V1IB3VIYZZH", ES: "A1RKKUPIHCS9HS" };
function validEan13(s) {
  if (!/^\d{13}$/.test(s)) return false;
  let t = 0;
  for (let i = 0; i < 12; i++) t += Number(s[i]) * (i % 2 ? 3 : 1);
  return (10 - (t % 10)) % 10 === Number(s[12]);
}

// Same result as amazonPrice() in src/marketplace-amazon-rules.ts: Channable rules, +10% for Sprayground and Saint Barth, own brand at list +5% or more.
function amazonPrice(v) {
  const p = Number(v.price);
  const cmp = Number(v.compare_at_price);
  const full = /sprayground|mc2 saint barth|ralph lauren|goorin/i.test(v.vendor || "");
  let a = p;
  if (v.season_handle === "autunno-inverno-2026-2027") a = cmp * 0.99;
  else if (/(Primavera \/ Estate|Autunno \/ Inverno)/.test(v.season_name || "")) a = cmp * 0.9;
  if (full) a = cmp;
  if (!(cmp > p) || !(a > 0)) a = p;
  if (a < 50) a = a * 1.08;
  const r2 = (x) => Math.round(x * 100) / 100;
  if (/^(sprayground|mc2 saint barth)$/i.test((v.vendor || "").trim()) && cmp > 0) return r2(cmp * 1.1);
  if (/^devid label$/i.test((v.vendor || "").trim())) return Math.max(r2(a), r2((cmp > 0 ? cmp : p) * 1.05));
  return r2(a);
}
// SKUs in stock on Shopify that are absent from the market's listing report, minus excluded vendors.
function gapSkus(sh, job, contacts) {
  const cov = JSON.parse(fs.readFileSync(job.gap.coverage, "utf8"));
  const have = new Set((cov.listings || []).map((l) => l[0]));
  const ex = new Set((job.gap.exclude_vendors || []).map((x) => x.toLowerCase()));
  const only = job.gap.only_vendors ? new Set(job.gap.only_vendors.map((x) => x.toLowerCase())) : null;
  const out = [];
  for (const v of sh.values()) {
    const vn = (v.vendor || "").toLowerCase();
    if (ex.has(vn) || (only && !only.has(vn))) continue;
    if (job.gap.require_contact && !(contacts[vn] && contacts[vn].mfr && !contacts[vn].mfr.startsWith("__"))) continue;
    if (!have.has(v.sku)) out.push(v.sku);
  }
  return out;
}

// Offer-only on existing catalog ASINs found by exact EAN (one ASIN only).
// Price and quantity come from live Shopify; GPSR contacts from the registered library map.
async function runMatchOffers(job) {
  const mk = job.marketplace || "IT";
  const mid = MKT_ID[mk];
  const sh = await shopifyEligible();
  const contacts = JSON.parse(fs.readFileSync(job.contacts || "ops/amazon/gpsr-fix/contacts.json", "utf8"));
  const skip = new Set((job.skip_vendors || []).map((x) => x.toLowerCase()));
  const cand = [];
  const notes = { not_eligible: 0, bad_ean: 0, skipped_vendor: 0 };
  const known = new Map((job.pairs || []).map((p) => [p.sku, p.asin]));
  const skuList = job.pairs ? [...known.keys()] : job.gap ? gapSkus(sh, job, contacts) : job.skus;
  console.log("candidate skus", skuList.length);
  for (const sku of skuList) {
    const v = sh.get(sku);
    if (!v) { notes.not_eligible++; continue; }
    if (skip.has((v.vendor || "").toLowerCase())) { notes.skipped_vendor++; continue; }
    const ean = String(v.barcode || "").trim();
    if (known.has(sku)) { cand.push({ sku, v, ean: "ASIN:" + known.get(sku), asin: known.get(sku) }); continue; }
    if (/^\d{12}$/.test(ean) && validEan13("0" + ean)) { cand.push({ sku, v, ean: "UPC:" + ean }); continue; }
    if (!validEan13(ean)) { notes.bad_ean++; continue; }
    cand.push({ sku, v, ean });
  }
  const byEan = new Map();
  for (const c of cand) byEan.set(c.ean, (byEan.get(c.ean) || []).concat(c));
  const eans = [...byEan.keys()].filter((e) => !e.startsWith("ASIN:") && !e.startsWith("UPC:"));
  const upcs = [...byEan.keys()].filter((e) => e.startsWith("UPC:")).map((e) => e.slice(4));
  const match = new Map();
  for (const c of cand) if (c.asin) match.set(c.ean, { ean: c.ean, state: "EXACT_ONE", asins: [c.asin] });
  for (let i = 0; i < eans.length; i += 20) {
    const u = new URL(BASE + "/internal/amazon/catalog-eans");
    u.searchParams.set("marketplace", mk);
    u.searchParams.set("eans", eans.slice(i, i + 20).join(","));
    let j = null;
    for (let k = 0; k < 4 && !j; k++) {
      try { const r = await fetch(u, { headers: { Authorization: "Bearer " + T } }); const x = await r.json(); if (x.ok) j = x; } catch (e) { /* retry */ }
      if (!j) await sleep(2500 * (k + 1));
    }
    for (const id of (j && j.result && j.result.identifiers) || []) match.set(id.ean, id);
    await sleep(600);
  }
  for (let i = 0; i < upcs.length; i += 20) {
    const u = new URL(BASE + "/internal/amazon/catalog-upcs");
    u.searchParams.set("marketplace", mk);
    u.searchParams.set("upcs", upcs.slice(i, i + 20).join(","));
    let j = null;
    for (let k = 0; k < 4 && !j; k++) {
      try { const r = await fetch(u, { headers: { Authorization: "Bearer " + T } }); const x = await r.json(); if (x.ok) j = x; } catch (e) { /* retry */ }
      if (!j) await sleep(2500 * (k + 1));
    }
    for (const id of (j && j.result && j.result.identifiers) || []) match.set("UPC:" + id.upc, id);
    await sleep(600);
  }
  const items = [];
  const states = {};
  for (const c of cand) {
    const m = match.get(c.ean);
    const st = m ? m.state : "LOOKUP_FAILED";
    states[st] = (states[st] || 0) + 1;
    if (!m || m.state !== "EXACT_ONE" || byEan.get(c.ean).length > 1) continue;
    const pp = (job.pairs || []).find((x) => x.sku === c.sku && x.price);
    const price = pp ? Number(pp.price) : job.price_rule === "channable" ? amazonPrice(c.v) : Number(c.v.price);
    if (!(price > 0)) continue;
    const a = {
      merchant_suggested_asin: [{ value: m.asins[0], marketplace_id: mid }],
      condition_type: [{ value: "new_new", marketplace_id: mid }],
      purchasable_offer: [{ marketplace_id: mid, currency: "EUR", our_price: [{ schedule: [{ value_with_tax: price }] }] }],
      fulfillment_availability: [{ fulfillment_channel_code: "DEFAULT", quantity: c.v.inventory_quantity, marketplace_id: mid }],
    };
    const g = contacts[(c.v.vendor || "").toLowerCase()];
    if (g && g.mfr && !g.mfr.startsWith("__")) a.gpsr_manufacturer_reference = [{ gpsr_manufacturer_email_address: g.mfr, marketplace_id: mid }];
    if (g && g.rp) a.dsa_responsible_party_address = [{ value: g.rp, marketplace_id: mid }];
    if (g) a.gpsr_safety_attestation = [{ value: true, marketplace_id: mid }];
    items.push({ sku: c.sku, productType: job.product_type || "PRODUCT", attributes: a, vendor: c.v.vendor, asin: m.asins[0] });
  }
  const specPath = OUT + "/" + job.id + "-spec.json";
  fs.writeFileSync(specPath, JSON.stringify({ items }));
  console.log("match", JSON.stringify({ notes, states, offers: items.length }));
  let submit = null;
  let live = null;
  if (job.mode === "PREVIEW_THEN_LIVE" && items.length) {
    submit = await runListing({ ...job, mode: "PREVIEW", kind: "put", requirements: "LISTING_OFFER_ONLY", spec: specPath, offset: 0, count: 0, only: null });
    const ok = submit.res.filter((r) => r.http === 200 && !(r.e || []).length).map((r) => r.sku);
    if (ok.length) live = await runListing({ ...job, mode: "LIVE", kind: "put", requirements: "LISTING_OFFER_ONLY", spec: specPath, only: ok, offset: 0, count: 0 });
  } else if (job.mode && items.length) submit = await runListing({ ...job, kind: "put", requirements: "LISTING_OFFER_ONLY", spec: specPath });
  return { sum: { notes, states, offers: items.length, submit: submit && submit.sum, live: live && live.sum }, res: submit ? submit.res : [], live: live ? live.res : [] };
}

// Read-only: brand name(s) held by the Amazon catalog for EANs (grouped per marketplace) and/or keyword searches.
// job.eans: ["8300..."], job.markets: ["IT","DE"], job.keywords: ["red sox calze"]
async function getJson(path, params) {
  const u = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  for (let k = 0; k < 4; k++) {
    try { const r = await fetch(u, { headers: { Authorization: "Bearer " + T } }); const x = await r.json(); if (x.ok) return x.result; if (k === 3) return { error: x.error || "fail" }; } catch (e) { /* retry */ }
    await sleep(2500 * (k + 1));
  }
  return { error: "no_response" };
}
async function runCatalogBrand(job) {
  const res = [];
  const sum = {};
  for (const mk of job.markets || ["IT"]) {
    const eans = [...new Set(job.eans || [])];
    for (let i = 0; i < eans.length; i += 20) {
      const r = await getJson("/internal/amazon/catalog-brand", { marketplace: mk, eans: eans.slice(i, i + 20).join(",") });
      res.push({ mk, q: "eans:" + eans.slice(i, i + 20).length, ...r });
      for (const it of r.items || []) { const k = mk + ":" + (it.brand || "(vuoto)"); sum[k] = (sum[k] || 0) + 1; }
      await sleep(700);
    }
    // By page: our own goods have no barcode.
    const asins = [...new Set(job.asins || [])];
    for (let i = 0; i < asins.length; i += 20) {
      const r = await getJson("/internal/amazon/catalog-brand", { marketplace: mk, asins: asins.slice(i, i + 20).join(",") });
      res.push({ mk, q: "asins:" + asins.slice(i, i + 20).length, ...r });
      const k = mk + ":" + (r.error ? "errore" : "lette"); sum[k] = (sum[k] || 0) + (r.error ? 1 : (r.items || []).length);
      await sleep(700);
    }
    // By style code, one page of results each: { ref, kw, brands? }.
    for (const s of job.searches || []) {
      const r = await getJson("/internal/amazon/catalog-brand", { marketplace: mk, keywords: s.kw, ...(s.brands ? { brands: s.brands } : {}), pages: String(job.pages || 1) });
      res.push({ mk, ref: s.ref, q: "kw:" + s.kw, ...r });
      const k = mk + ":" + (r.error ? "errore" : (r.items || []).length ? "trovato" : "niente"); sum[k] = (sum[k] || 0) + 1;
      await sleep(600);
    }
    for (const kw of job.keywords || []) {
      const r = await getJson("/internal/amazon/catalog-brand", { marketplace: mk, keywords: kw });
      res.push({ mk, q: "kw:" + kw, ...r });
      for (const it of r.items || []) { const k = mk + ":" + (it.brand || "(vuoto)"); sum[k] = (sum[k] || 0) + 1; }
      await sleep(700);
    }
  }
  return { sum, res };
}

// The words and sizes on the pages of our own brand, for the articles named: { marketplace, skus, mode: PREVIEW | PREVIEW_THEN_LIVE }.
// Amazon checks each page first; prices, quantities, pictures and contacts are not sent. A call that gets no answer is not repeated.
async function runOwnPages(job) {
  const res = [], sum = {}, live = job.mode === "PREVIEW_THEN_LIVE", skus = [...new Set(job.skus || [])], groups = [];
  for (let i = 0; i < skus.length; i += 8) groups.push(skus.slice(i, i + 8));
  // Three groups at a time: Amazon takes five of these a second, and the engine writes too.
  await Promise.all([0, 1, 2].map(async () => {
    for (let group = groups.shift(); group; group = groups.shift()) {
      let out;
      try {
        const r = await fetch(BASE + "/internal/amazon/own-pages", { method: "POST", headers: { Authorization: "Bearer " + T, "Content-Type": "application/json" }, body: JSON.stringify({ marketplace: job.marketplace, skus: group, mode: live ? "LIVE" : "PREVIEW", ...(live ? { confirm: "INVIA" } : {}) }) });
        const x = await r.json();
        out = x.ok ? x.result.res : group.map((sku) => ({ sku, st: "error", detail: x.error || "http_" + r.status }));
      } catch (e) { out = group.map((sku) => ({ sku, st: "no_answer" })); }
      for (const r of out) { res.push(r); sum[r.st] = (sum[r.st] || 0) + 1; }
      await sleep(300);
    }
  }));
  return { sum, res };
}

async function runEligibleDump() {
  const sh = await shopifyEligible();
  const rows = [...sh.values()].map((v) => ({ s: v.sku, v: v.vendor, t: v.product_type, b: v.barcode, p: v.price, c: v.compare_at_price, sh: v.season_handle, sn: v.season_name, q: v.inventory_quantity, ap: amazonPrice(v) }));
  fs.writeFileSync(OUT + "/eligible-dump.json", JSON.stringify(rows));
  return { sum: { eligible: rows.length }, res: [] };
}

const q = JSON.parse(fs.readFileSync(QUEUE, "utf8"));
fs.mkdirSync(OUT, { recursive: true });
for (const job of q.jobs || []) {
  const file = OUT + "/" + job.id + ".json";
  if (fs.existsSync(file)) { console.log("skip", job.id); continue; }
  if (job.wait_minutes) { console.log("wait", job.wait_minutes, "min before", job.id); await sleep(job.wait_minutes * 60000); }
  console.log("run", job.id, job.kind, job.mode || "", job.marketplace || "IT");
  const t0 = Date.now();
  const out = job.kind === "get" && /^\/internal\/(shopify\/scopes|marketplace\/status|marketplace\/cutover|amazon\/marketplaces|marketplace\/amazon(\?probe=rdt)?|marketplace\/spartoo(\?probe=orders&hours=\d{1,3}(&status=\d{1,3})?)?|marketplace\/spartoo-feed(\?limit=\d{1,4}(&after=[A-Za-z0-9+/=_-]{1,400})?(&compare=1)?|\?bulk=(start|status|read)(&compare=1)?)?)$/.test(job.path || "") ? { sum: {}, res: [await (async () => { const r = await fetch(BASE + job.path, { headers: { Authorization: "Bearer " + T } }); return { http: r.status, body: await r.json().catch(() => null) }; })()] }
    : job.kind === "schema" ? { sum: {}, res: [await post("/internal/amazon/create-listing", { mode: "SCHEMA", productType: job.product_type, filter: job.filter || "." })] }
    : job.kind === "patch" || job.kind === "put" ? await runListing(job)
    : job.kind === "match_offers" ? await runMatchOffers(job) : job.kind === "catalog_brand" ? await runCatalogBrand(job) : job.kind === "own_pages" ? await runOwnPages(job) : job.kind === "eligible_dump" ? await runEligibleDump() : await runRead(job);
  fs.writeFileSync(file, JSON.stringify({ job, finished_at: new Date().toISOString(), seconds: Math.round((Date.now() - t0) / 1000), ...out }));
  console.log(job.id, JSON.stringify(out.sum, null, 1));
  if (process.env.PUSH_EACH === "1") {
    for (let a = 0; a < 5; a++) {
      try {
        execSync("git add ops/amazon/jobs/results && (git commit -qm 'Amazon job " + job.id + "' || true) && git pull -q --rebase origin main && git push -q origin HEAD:main", { stdio: "inherit" });
        break;
      } catch (e) { await sleep(4000); }
    }
  }
}
