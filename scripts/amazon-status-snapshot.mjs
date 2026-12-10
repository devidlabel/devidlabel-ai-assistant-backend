// Read-only snapshot: Shopify eligible variants (stock > 0) vs Amazon IT/DE/FR/ES
// listing reports, plus IT issue codes for every SKU present but not ACTIVE.
// Writes only seller SKUs, statuses and Amazon issue codes. No listing writes.
import fs from "node:fs";
import { auditShopifyAgainstAmazon } from "./amazon-shopify-live-audit.mjs";

const BASE = "https://devidlabel-ai-assistant-backend.devidlabel.workers.dev";
const bearer = (process.env.DAILY_PULSE_ACCESS_TOKEN || "").replace(/[\r\n\t ]/g, "");
const M = ["IT", "DE", "FR", "ES"];
const pause = ms => new Promise(r => setTimeout(r, ms));

let snap = null;
const report = await auditShopifyAgainstAmazon({ bearer, onPrivateSnapshot: s => { snap = s; } });
fs.mkdirSync("ops/amazon/status", { recursive: true });
fs.writeFileSync("ops/amazon/shopify-audit-latest.json", JSON.stringify(report, null, 2) + "\n");
if (!snap) {
  console.log("snapshot not complete", JSON.stringify({ amazon: report.amazon, shopify: report.shopify }).slice(0, 800));
  process.exit(1);
}
const rows = snap.rows.map(r => {
  const o = { sku: r.sku, vendor: r.vendor, type: r.product_type, pid: r.product_id, vid: r.variant_id, ean: r.barcode };
  for (const m of M) { const idx = snap.amazonIndexes[m]; o[m] = idx ? (idx.get(r.sku) || "NOT_FOUND") : "UNVERIFIED"; }
  return o;
});
fs.writeFileSync("ops/amazon/status/snapshot-latest.json", JSON.stringify({ generated_at: report.generated_at, markets: report.results.markets, rows }));
console.log("rows", rows.length, JSON.stringify(report.results.markets));

const inactive = rows.filter(r => !["ACTIVE", "NOT_FOUND", "UNVERIFIED"].includes(r.IT)).map(r => r.sku);
console.log("IT present not active", inactive.length);
const chunks = [];
for (let i = 0; i < inactive.length; i += 25) chunks.push(inactive.slice(i, i + 25));
const out = [];
let next = 0;
async function worker() {
  while (next < chunks.length) {
    const idx = next++;
    let j = null;
    for (let a = 0; a < 3 && !j; a++) {
      try {
        const r = await fetch(BASE + "/internal/amazon/gpsr-batch", {
          method: "POST",
          headers: { Authorization: "Bearer " + bearer, "Content-Type": "application/json" },
          body: JSON.stringify({ mode: "DIAG", marketplace: "IT", skus: chunks[idx] })
        });
        const p = await r.json();
        if (p.ok) j = p; else console.log("batch", idx, r.status);
      } catch (e) { console.log("err", idx, String(e).slice(0, 80)); }
      if (!j) await pause(4000);
    }
    if (j) out.push(...j.results); else out.push(...chunks[idx].map(sku => ({ sku, http: 0 })));
    if (idx % 10 === 0) console.log("diag", idx + 1, "/", chunks.length);
  }
}
await Promise.all([worker(), worker()]);
fs.writeFileSync("ops/amazon/status/it-diag-latest.json", JSON.stringify(out));
const codes = {};
for (const x of out) for (const c of new Set((x.issues || []).map(i => i.split(":")[0]))) codes[c] = (codes[c] || 0) + 1;
console.log("issue codes", JSON.stringify(codes));
