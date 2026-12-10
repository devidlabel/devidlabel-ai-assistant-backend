// Runs queued Amazon listing jobs from ops/amazon/jobs/queue.json through the worker.
// Each job runs once: a job whose result file already exists is skipped.
// Kinds:
//   patch   -> /internal/amazon/create-listing, method PATCH (only the attributes in the spec)
//   put     -> /internal/amazon/create-listing, method PUT (requirements LISTING or LISTING_OFFER_ONLY)
//   inspect -> /internal/amazon/gpsr-batch mode INSPECT (attributes + all issues)
//   diag    -> /internal/amazon/gpsr-batch mode DIAG (status + error codes)
// mode PREVIEW validates only; mode LIVE writes (confirm INVIA added here).
import fs from "node:fs";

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
      if (j && (j.results || j.ok === false)) return j;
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

async function runListing(job) {
  const items = loadItems(job);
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
  return { sum, res: res.map((r) => ({ sku: r.sku, http: r.http, st: r.status, e: (r.errors || []).map((x) => x.slice(0, 220)), w: (r.warnings || []).slice(0, 6), err: r.err })) };
}

async function runRead(job) {
  const skus = job.skus || loadItems(job).map((x) => x.sku);
  const res = [];
  for (let i = 0; i < skus.length; i += 25) {
    const j = await post("/internal/amazon/gpsr-batch", { mode: job.kind === "inspect" ? "INSPECT" : "DIAG", marketplace: job.marketplace || "IT", skus: skus.slice(i, i + 25) });
    if (j && j.results) res.push(...j.results); else res.push(...skus.slice(i, i + 25).map((sku) => ({ sku, err: "no_response" })));
  }
  const sum = {};
  for (const r of res) for (const c of (r.issues || []).map((x) => (typeof x === "string" ? x.split(":")[0] : String(x.code) + (x.severity === "ERROR" ? "" : "w")))) sum[c] = (sum[c] || 0) + 1;
  return { sum, res };
}

const q = JSON.parse(fs.readFileSync(QUEUE, "utf8"));
fs.mkdirSync(OUT, { recursive: true });
for (const job of q.jobs || []) {
  const file = OUT + "/" + job.id + ".json";
  if (fs.existsSync(file)) { console.log("skip", job.id); continue; }
  if (job.wait_minutes) { console.log("wait", job.wait_minutes, "min before", job.id); await sleep(job.wait_minutes * 60000); }
  console.log("run", job.id, job.kind, job.mode || "", job.marketplace || "IT");
  const t0 = Date.now();
  const out = job.kind === "patch" || job.kind === "put" ? await runListing(job) : await runRead(job);
  fs.writeFileSync(file, JSON.stringify({ job, finished_at: new Date().toISOString(), seconds: Math.round((Date.now() - t0) / 1000), ...out }));
  console.log(job.id, JSON.stringify(out.sum, null, 1));
}
