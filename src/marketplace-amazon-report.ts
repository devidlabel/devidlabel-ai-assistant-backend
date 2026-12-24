import { AMAZON_EU_MARKETPLACES } from "./amazon-marketplaces.js";
import type { AmazonMarket, ListingRow } from "./marketplace-amazon-rules.js";

/**
 * Listings report of one Amazon marketplace, read as a stream. Asking Amazon to prepare a report changes nothing on the
 * account. The download never follows redirects and never carries our credentials (the address is pre-signed).
 */
const API = "https://sellingpartnerapi-eu.amazon.com/reports/2021-06-30";
const TYPE = "GET_MERCHANT_LISTINGS_ALL_DATA";
/** Pages Amazon keeps out of its search results, and why. */
export const HIDDEN_TYPE = "GET_MERCHANTS_LISTINGS_FYP_REPORT";
export type ReportInfo = { created_at: number; document_id: string };

async function getJson<T>(url: string, token: string, stage: string, fetchImpl: typeof fetch, init: RequestInit = {}): Promise<T> {
  const response = await fetchImpl(url, {
    ...init, redirect: "manual", signal: AbortSignal.timeout(20_000),
    headers: { "x-amz-access-token": token, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}) },
  });
  if (!response.ok) throw new Error(`amazon_report_${stage}_http_${response.status}`);
  return await response.json() as T;
}

/** Latest finished report, whether Amazon is already preparing a newer one, and when it last cancelled one (it does when there is nothing to report). */
export async function findListingReport(token: string, market: AmazonMarket, fetchImpl: typeof fetch, type: string = TYPE): Promise<{ latest: ReportInfo | null; preparing: boolean; cancelled_at: number | null }> {
  const url = new URL(`${API}/reports`);
  url.searchParams.set("reportTypes", type);
  url.searchParams.set("marketplaceIds", AMAZON_EU_MARKETPLACES[market]);
  url.searchParams.set("pageSize", "20");
  const list = await getJson<{ reports?: Array<{ reportType?: string; processingStatus?: string; reportDocumentId?: string; createdTime?: string; marketplaceIds?: string[] }> }>(url.toString(), token, "list", fetchImpl);
  const mine = (list.reports ?? []).filter(r => r.reportType === type && (!r.marketplaceIds || (r.marketplaceIds.length === 1 && r.marketplaceIds[0] === AMAZON_EU_MARKETPLACES[market])));
  const done = mine.filter(r => r.processingStatus === "DONE" && r.reportDocumentId && Number.isFinite(Date.parse(r.createdTime ?? "")))
    .sort((a, b) => Date.parse(b.createdTime as string) - Date.parse(a.createdTime as string));
  return {
    latest: done.length ? { created_at: Date.parse(done[0].createdTime as string), document_id: done[0].reportDocumentId as string } : null,
    preparing: mine.some(r => r.processingStatus === "IN_QUEUE" || r.processingStatus === "IN_PROGRESS"),
    cancelled_at: mine.filter(r => r.processingStatus === "CANCELLED").map(r => Date.parse(r.createdTime ?? "")).filter(Number.isFinite).sort((a, b) => b - a)[0] ?? null,
  };
}

export async function requestListingReport(token: string, market: AmazonMarket, fetchImpl: typeof fetch, type: string = TYPE): Promise<void> {
  await getJson(`${API}/reports`, token, "request", fetchImpl, { method: "POST", body: JSON.stringify({ reportType: type, marketplaceIds: [AMAZON_EU_MARKETPLACES[market]] }) });
}

const COLUMNS = { sku: ["seller-sku", "seller_sku", "sku"], asin: ["asin1", "asin"], status: ["status"], qty: ["quantity"], price: ["price"], channel: ["fulfillment-channel", "fulfillment_channel"] } as const;

/** Reads a tab-separated stream line by line: the first line is the header, texts are dropped as they go by. */
async function eachLine(body: ReadableStream<Uint8Array>, onHeader: (header: string[]) => void, onLine: (cells: string[]) => void): Promise<boolean> {
  const decoder = new TextDecoder("utf-8"), reader = body.getReader(); // a wrong byte in a title never touches tabs or line ends
  let rest = "", started = false;
  const line = (text: string) => {
    if (text === "" || text === "\r") return;
    const cells = text.replace(/\r$/, "").split("\t");
    if (started) onLine(cells); else { started = true; onHeader(cells.map(c => c.replace(/^\uFEFF/, "").trim().toLowerCase())); }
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
  return started;
}

/** The listings of a market; only the columns we need are kept. */
export async function readListings(body: ReadableStream<Uint8Array>): Promise<ListingRow[]> {
  const rows: ListingRow[] = [];
  let at = {} as Record<keyof typeof COLUMNS, number>;
  const started = await eachLine(body, header => {
    const find = (names: readonly string[]) => names.map(n => header.indexOf(n)).find(i => i >= 0) ?? -1;
    at = { sku: find(COLUMNS.sku), asin: find(COLUMNS.asin), status: find(COLUMNS.status), qty: find(COLUMNS.qty), price: find(COLUMNS.price), channel: find(COLUMNS.channel) };
    if (at.sku < 0 || at.qty < 0 || at.price < 0) throw new Error("amazon_report_columns_missing");
  }, cells => {
    const sku = cells[at.sku] ?? "";
    if (!sku) return;
    const price = Number((cells[at.price] ?? "").replace(",", ".")), qty = Number.parseInt(cells[at.qty] ?? "", 10);
    rows.push({
      sku, asin: at.asin >= 0 ? cells[at.asin] ?? "" : "", status: at.status >= 0 ? (cells[at.status] ?? "").trim() : "",
      price: Number.isFinite(price) && price > 0 ? price : null, qty: Number.isFinite(qty) && qty > 0 ? qty : 0,
      channel: at.channel >= 0 ? (cells[at.channel] ?? "").trim() : "",
    });
  });
  if (!started) throw new Error("amazon_report_empty");
  return rows;
}

export type HiddenRow = { sku: string; asin: string; reason: string; issue: string };
/** The pages Amazon hides. The header changes with the country's language: SKU and ASIN are the same everywhere, the explanation is the last column. */
export async function readHidden(body: ReadableStream<Uint8Array>): Promise<HiddenRow[]> {
  const rows: HiddenRow[] = [];
  let sku = -1, asin = -1, reason = -1, issue = -1;
  await eachLine(body, header => {
    sku = header.findIndex(h => /\bsku\b/.test(h)); asin = header.findIndex(h => /\basin\b/.test(h)); issue = header.length - 1; reason = header.findIndex(h => /^(?:reason|motivo|grund|raison)/.test(h));
    if (sku < 0) throw new Error("amazon_report_columns_missing");
  }, cells => {
    if (cells[sku]) rows.push({ sku: cells[sku], asin: asin >= 0 ? cells[asin] ?? "" : "", reason: reason >= 0 ? (cells[reason] ?? "").trim().slice(0, 120) : "", issue: (cells[issue] ?? "").trim().slice(0, 300) });
  });
  return rows;
}

export async function openReport(token: string, documentId: string, fetchImpl: typeof fetch): Promise<ReadableStream<Uint8Array>> {
  const info = await getJson<{ url?: string; compressionAlgorithm?: string }>(`${API}/documents/${encodeURIComponent(documentId)}`, token, "document", fetchImpl);
  let address: URL;
  try { address = new URL(info.url ?? ""); } catch { throw new Error("amazon_report_address_invalid"); }
  if (address.protocol !== "https:" || !address.hostname.endsWith(".amazonaws.com") || address.username || address.password) throw new Error("amazon_report_address_untrusted");
  const download = await fetchImpl(address.toString(), { redirect: "manual", signal: AbortSignal.timeout(60_000) });
  if (!download.ok || !download.body) throw new Error(`amazon_report_download_http_${download.status}`);
  if (info.compressionAlgorithm && info.compressionAlgorithm !== "GZIP") throw new Error("amazon_report_compression_unknown");
  return info.compressionAlgorithm === "GZIP" ? download.body.pipeThrough(new DecompressionStream("gzip") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>) : download.body;
}

export const downloadListings = async (token: string, documentId: string, fetchImpl: typeof fetch): Promise<ListingRow[]> => readListings(await openReport(token, documentId, fetchImpl));
