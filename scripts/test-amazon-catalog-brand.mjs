// Read-only catalogue search by style code: what is asked of Amazon and what comes back.
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const out = join(mkdtempSync(join(tmpdir(), "catalog-brand-")), "m.mjs");
execSync(`npx esbuild src/amazon-catalog-brand.ts --bundle --format=esm --platform=neutral --outfile=${out} --log-level=error`);
const { readAmazonCatalogBrands } = await import(pathToFileURL(out).href);

const asked = [];
globalThis.fetch = async input => {
  const url = new URL(String(input));
  if (url.hostname === "api.amazon.com") return Response.json({ access_token: "t", expires_in: 3600 });
  asked.push(Object.fromEntries(url.searchParams));
  return Response.json({ numberOfResults: 40, pagination: { nextToken: "n" }, items: [{ asin: "B000000001",
    summaries: [{ marketplaceId: "APJ6JRA9NG5V4", brand: "4B12", itemName: "4B12 Hyper", modelNumber: "HYPER-U114", partNumber: "U114", size: "40 EU", color: "Bianco", itemClassification: "BASE_PRODUCT" }],
    identifiers: [{ marketplaceId: "APJ6JRA9NG5V4", identifiers: [{ identifierType: "EAN", identifier: "8050000000001" }, { identifierType: "SKU", identifier: "x" }] }] },
    { asin: "B000000002", summaries: [{ marketplaceId: "APJ6JRA9NG5V4", brand: "4B12", itemClassification: "VARIATION_PARENT" }] }] });
};
const env = { AMAZON_SP_API_CLIENT_ID: "a", AMAZON_SP_API_CLIENT_SECRET: "b", AMAZON_SP_API_REFRESH_TOKEN: "c" };
const found = await readAmazonCatalogBrands(env, "IT", { keywords: "HYPER-U114", brands: "4B12", pages: 1 });
assert.equal(asked.length, 1, "one page when one is asked for");
assert.deepEqual([asked[0].keywords, asked[0].brandNames, asked[0].identifiers], ["HYPER-U114", "4B12", undefined]);
assert.deepEqual(found.items, [{ asin: "B000000001", brand: "4B12", manufacturer: "", title: "4B12 Hyper", eans: ["8050000000001"], model: "HYPER-U114", part: "U114", size: "40 EU", color: "Bianco" },
  { asin: "B000000002", brand: "4B12", manufacturer: "", title: "", eans: [], kind: "VARIATION_PARENT" }]);
asked.length = 0;
await readAmazonCatalogBrands(env, "IT", { eans: ["8050000000001"] });
assert.equal(asked.length, 3, "three pages at most, as before");
// By page: how the page itself holds the size, in one country.
asked.length = 0;
const real = globalThis.fetch;
globalThis.fetch = async input => {
  const url = new URL(String(input));
  if (url.hostname === "api.amazon.com") return Response.json({ access_token: "t", expires_in: 3600 });
  asked.push(Object.fromEntries(url.searchParams));
  return Response.json({ numberOfResults: 1, items: [{ asin: "B0HTVXXJ8V", summaries: [{ marketplaceId: "A1PA6795UKMFR9", brand: "Devid Label", itemName: "Stanford Hose, 38", size: "38" }], attributes: { bottoms_size: [{ size: "numeric_38", size_system: "as3" }], purchasable_offer: [{ our_price: 1 }] } }] });
};
const pages = await readAmazonCatalogBrands(env, "DE", { asins: ["B0HTVXXJ8V"] });
assert.deepEqual([asked[0].identifiers, asked[0].identifiersType, asked[0].includedData], ["B0HTVXXJ8V", "ASIN", "summaries,identifiers,attributes"]);
assert.deepEqual(pages.items, [{ asin: "B0HTVXXJ8V", brand: "Devid Label", manufacturer: "", title: "Stanford Hose, 38", eans: [], size: "38", sizes: { bottoms_size: [{ size: "numeric_38", size_system: "as3" }] } }]);
globalThis.fetch = real;
for (const wrong of [{ asins: ["x"] }, { asins: Array(21).fill("B0HTVXXJ8V") }, { asins: ["B0HTVXXJ8V"], eans: ["8050000000001"] }, { asins: ["B0HTVXXJ8V"], brands: "4B12" }, {}, { keywords: "x", pages: 0 }, { keywords: "x", pages: 9 }, { eans: ["8050000000001"], brands: "4B12" }, { keywords: "x", brands: "b".repeat(121) }]) await assert.rejects(readAmazonCatalogBrands(env, "IT", wrong));
// The reading of our own offers: other attributes only by name, never what we have or what it costs.
const batch = join(mkdtempSync(join(tmpdir(), "gpsr-batch-")), "m.mjs");
execSync(`npx esbuild src/amazon-gpsr-batch-handler.ts --bundle --format=esm --platform=neutral --outfile=${batch} --log-level=error`);
const { handleAmazonGpsrBatchRequest } = await import(pathToFileURL(batch).href);
globalThis.fetch = async (input, init = {}) => {
  if (new URL(String(input)).hostname === "api.amazon.com") return Response.json({ access_token: "t", expires_in: 3600 });
  assert.equal(init.method ?? "GET", "GET", "only read");
  return Response.json({ summaries: [{ status: ["BUYABLE"], productType: "SHOES" }], issues: [], attributes: { item_name: [{ value: "Como" }], footwear_size: [{ size: "numeric_40" }], bullet_point: [{ value: "Nappa" }], purchasable_offer: [{ our_price: 1 }], fulfillment_availability: [{ quantity: 1 }] } });
};
const read = async keys => (await (await handleAmazonGpsrBatchRequest(new Request("https://x.test/internal/amazon/gpsr-batch", { method: "POST", headers: { Authorization: "Bearer k", "Content-Type": "application/json" }, body: JSON.stringify({ mode: "INSPECT", marketplace: "IT", skus: ["A"], ...(keys ? { keys } : {}) }) }), { ...env, DAILY_PULSE_ACCESS_TOKEN: "k", AMAZON_SP_API_SELLER_ID: "A1B2C3D4E5F6G7" })).json()).results.map(r => Object.keys(r.attrs));
assert.deepEqual(await read(), [["item_name"]]);
assert.deepEqual(await read(["footwear_size", "purchasable_offer", "fulfillment_availability", "NOT VALID"]), [["item_name", "footwear_size"]]);
console.log("amazon catalog brand: ok");
