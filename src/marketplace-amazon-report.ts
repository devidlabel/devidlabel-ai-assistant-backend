import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces.js";
import type { AmazonMarket, ListingRow } from "./marketplace-amazon-rules.js";

/**
 * Listings report of one Amazon marketplace, read as a stream. Asking Amazon to prepare a report changes nothing on the
 * account. The download never follows redirects and never carries our credentials (the address is pre-signed).
 */
const API = "https://sellingpartnerapi-eu.amazon.com/reports/2021-06-30";
const TYPE = "GET_MERCHANT_LISTINGS_ALL_DATA";
export type ReportInfo = { created_at: number; document_id: string };

async function getJson<T>(url: string, token: string, stage: string, fetchImpl: typeof fetch, init: RequestInit = {}): Promise<T> {
  const response = await fetchImpl(url, {
    ...init, redirect: "manual", signal: AbortSignal.timeout(20_000),
    headers: { "x-amz-access-token": token, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}) },
  });
  if (!response.ok) throw new Error(`amazon_report_${stage}_http_${response.status}`);
  return await response.json() as T;
}

/** Latest finished report, and whether Amazon is already preparing a newer one. */
export async function findListingReport(token: string, market: AmazonMarket, fetchImpl: typeof fetch): Promise<{ latest: ReportInfo | null; preparing: boolean }> {
  const url = new URL(`${API}/reports`);
  url.searchParams.set("reportTypes", TYPE);
  url.searchParams.set("marketplaceIds", AMAZON_EU_MARKETPLACES[market]);
  url.searchParams.set("pageSize", "20");
  const list = await getJson<{ reports?: Array<{ reportType?: string; processingStatus?: string; reportDocumentId?: string; createdTime?: string; marketplaceIds?: string[] }> }>(url.toString(), token, "list", fetchImpl);
  const mine = (list.reports ?? []).filter(r => r.reportType === TYPE && (!r.marketplaceIds || (r.marketplaceIds.length === 1 && r.marketplaceIds[0] === AMAZON_EU_MARKETPLACES[market])));
  const done = mine.filter(r => r.processingStatus === "DONE" && r.reportDocumentId && Number.isFinite(Date.parse(r.createdTime ?? "")))
    .sort((a, b) => Date.parse(b.createdTime as string) - Date.parse(a.createdTime as string));
  return {
    latest: done.length ? { created_at: Date.parse(done[0].createdTime as string), document_id: done[0].reportDocumentId as string } : null,
    preparing: mine.some(r => r.processingStatus === "IN_QUEUE" || r.processingStatus === "IN_PROGRESS"),
  };
}

export async function requestListingReport(token: string, market: AmazonMarket, fetchImpl: typeof fetch): Promise<void> {
  await getJson(`${API}/reports`, token, "request", fetchImpl, { method: "POST", body: JSON.stringify({ reportType: TYPE, marketplaceIds: [AMAZON_EU_MARKETPLACES[market]] }) });
}

const COLUMNS = { sku: ["seller-sku", "seller_sku", "sku"], asin: ["asin1", "asin"], status: ["status"], qty: ["quantity"], price: ["price"], channel: ["fulfillment-channel", "fulfillment_channel"] } as const;

/** Splits a tab-separated stream into listings; only the columns we need are kept, texts are dropped as they go by. */
export async function readListings(body: ReadableStream<Uint8Array>): Promise<ListingRow[]> {
  const rows: ListingRow[] = [];
  const decoder = new TextDecoder("utf-8"), reader = body.getReader(); // a wrong byte in a title never touches tabs or line ends
  let rest = "", at: Record<keyof typeof COLUMNS, number> | null = null;
  const line = (text: string) => {
    if (text === "" || text === "\r") return;
    const cells = text.replace(/\r$/, "").split("\t");
    if (!at) {
      const header = cells.map(c => c.replace(/^\uFEFF/, "").trim().toLowerCase());
      const find = (names: readonly string[]) => names.map(n => header.indexOf(n)).find(i => i >= 0) ?? -1;
      at = { sku: find(COLUMNS.sku), asin: find(COLUMNS.asin), status: find(COLUMNS.status), qty: find(COLUMNS.qty), price: find(COLUMNS.price), channel: find(COLUMNS.channel) };
      if (at.sku < 0 || at.qty < 0 || at.price < 0) throw new Error("amazon_report_columns_missing");
      return;
    }
    const sku = cells[at.sku] ?? "";
    if (!sku) return;
    const price = Number((cells[at.price] ?? "").replace(",", ".")), qty = Number.parseInt(cells[at.qty] ?? "", 10);
    rows.push({
      sku, asin: at.asin >= 0 ? cells[at.asin] ?? "" : "", status: at.status >= 0 ? (cells[at.status] ?? "").trim() : "",
      price: Number.isFinite(price) && price > 0 ? price : null, qty: Number.isFinite(qty) && qty > 0 ? qty : 0,
      channel: at.channel >= 0 ? (cells[at.channel] ?? "").trim() : "",
    });
  };
  for (;;) {
    const { done, value } = await reader.read();
    rest += done ? decoder.decode() : decoder.decode(value, { stream: true });
    const parts = rest.split("\n");
    rest = parts.pop() ?? "";
    for (const part of parts) line(part);
    if (done) break;
  }
  line(rest);
  if (!at) throw new Error("amazon_report_empty");
  return rows;
}

export async function downloadListings(token: string, documentId: string, fetchImpl: typeof fetch): Promise<ListingRow[]> {
  const info = await getJson<{ url?: string; compressionAlgorithm?: string }>(`${API}/documents/${encodeURIComponent(documentId)}`, token, "document", fetchImpl);
  let address: URL;
  try { address = new URL(info.url ?? ""); } catch { throw new Error("amazon_report_address_invalid"); }
  if (address.protocol !== "https:" || !address.hostname.endsWith(".amazonaws.com") || address.username || address.password) throw new Error("amazon_report_address_untrusted");
  const download = await fetchImpl(address.toString(), { redirect: "manual", signal: AbortSignal.timeout(60_000) });
  if (!download.ok || !download.body) throw new Error(`amazon_report_download_http_${download.status}`);
  if (info.compressionAlgorithm && info.compressionAlgorithm !== "GZIP") throw new Error("amazon_report_compression_unknown");
  return readListings(info.compressionAlgorithm === "GZIP" ? download.body.pipeThrough(new DecompressionStream("gzip") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>) : download.body);
}
