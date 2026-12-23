import { handleAmazonReadonlyRequest } from "./amazon-readonly-handler";
import { MareMarketplaceOrderJournal } from "./marketplace-order-journal";
import { MareMarketplaceShadow, handleMarketplaceShadowStatus, scheduleMarketplaceShadow } from "./marketplace-shadow";
import { handleEngineStatusRequest, handleSpartooFeedRequest, readEngineStatus, runMarketplaceEngine } from "./marketplace-engine";
import { handleMarketplaceCutoverRequest } from "./marketplace-cutover-routes";
import { readSpartooBulkProducts, readSpartooBulkStatus, readSpartooFeedProducts, startSpartooBulk } from "./marketplace-spartoo-feed-shopify";
import { handlePaidMediaSnapshotRequest, schedulePaidMediaSnapshot } from "./paid-media-snapshot";
import { handleDailyReportRequest, scheduleDailyReport } from "./daily-report-snapshot";
import workerV3, { MarePlanCoordinator } from "./worker-v3";
import { handleMareAutonomyMcpRequest, MareAutonomyRunner } from "./mare-autonomy-runner";
import { handleGitHubAutonomyBridgeRequest } from "./mare-github-autonomy-bridge";
import { handleShopifyMediaSeoBridgeRequest } from "./shopify-media-seo-bridge";
import { handleMareKlaviyoCrmMcpRequest } from "./mare-business-klaviyo-crm-mcp";
import { createYouTubeAuthorizationUrl, youtubeAuthorizationStatus } from "./mare-business-youtube";
import { handleTikTokReportingRequest } from "./tiktok-reporting";
import { handleYouTubeReportingRequest } from "./youtube-reporting";
import { handlePublicProductMediaRequest } from "./public-product-media";
import { handleKwayFinalSale180826 } from "./klaviyo-kway-final-sale-180826";
import { handleTorna40Readback190826 } from "./shopify-torna40-readback-190826";
import { handleKlaviyoCampaignInventoryRequest } from "./klaviyo-campaign-inventory";
import { handleKlaviyoAudienceInventoryRequest } from "./klaviyo-audience-inventory";
import { handleSpraygroundLiveCatalogRequest } from "./sprayground-live-catalog";
import { handleSpraygroundPeak240826 } from "./klaviyo-sprayground-peak-240826";
import { handleKlaviyoCommerceMetricProbeRequest } from "./klaviyo-commerce-metric-probe";
import { handleSneakersBtw250826 } from "./klaviyo-sneakers-btw-250826";
import { handleSneakersNewSeason010926 } from "./klaviyo-sneakers-new-season-010926";
import { handleSneak10Discount010926 } from "./shopify-sneak10-once-010926";
import { handleGoogleAdsProductAuditRequest } from "./google-ads-product-audit";

export { MarePlanCoordinator, MareAutonomyRunner, MareMarketplaceShadow, MareMarketplaceOrderJournal };

type WorkerEnv = Parameters<typeof workerV3.fetch>[1];
type WorkerExecutionContext = Parameters<typeof workerV3.fetch>[2];

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

export default {
  async scheduled(controller: { scheduledTime?: number }, env: WorkerEnv): Promise<void> {
    const results = await Promise.allSettled([
      scheduleMarketplaceShadow(env as any),
      schedulePaidMediaSnapshot(env as any, new Date(controller?.scheduledTime || Date.now())),
      scheduleDailyReport(env as any, new Date(controller?.scheduledTime || Date.now())),
      runMarketplaceEngine(env as any),
    ]);
    for (const [index, result] of results.entries()) {
      if (result.status === "rejected") console.error(["marketplace_shadow_cron_failed", "paid_media_cron_failed", "daily_report_cron_failed", "marketplace_engine_cron_failed"][index]);
    }
  },
  async fetch(request: Request, env: WorkerEnv, context: WorkerExecutionContext): Promise<Response> {
    // Public, read by Spartoo about once an hour: answered first and without touching anything else.
    const spartooFeed = await handleSpartooFeedRequest(request, env as any, context as any);
    if (spartooFeed) return spartooFeed;

    const engineStatus = await handleEngineStatusRequest(request, env as any);
    if (engineStatus) return engineStatus;

    const amazonReadonlyResponse = await handleAmazonReadonlyRequest(request, env as any);
    if (amazonReadonlyResponse) return amazonReadonlyResponse;

    const dailyReportResponse = await handleDailyReportRequest(request, env as any);
    if (dailyReportResponse) return dailyReportResponse;

    const paidMediaSnapshotResponse = await handlePaidMediaSnapshotRequest(request, env as any);
    if (paidMediaSnapshotResponse) return paidMediaSnapshotResponse;

    const shadowStatus = await handleMarketplaceShadowStatus(request, env as any);
    if (shadowStatus) return shadowStatus;

    const cutoverResponse = await handleMarketplaceCutoverRequest(request, env as any, { readShadowStatus: readEngineStatus as any, readFeedProducts: readSpartooFeedProducts as any, bulk: { start: startSpartooBulk as any, status: readSpartooBulkStatus as any, read: readSpartooBulkProducts as any } });
    if (cutoverResponse) return cutoverResponse;

    const klaviyoCrmResponse = await handleMareKlaviyoCrmMcpRequest(request, env as any);
    if (klaviyoCrmResponse) return klaviyoCrmResponse;

    const autonomyResponse = await handleMareAutonomyMcpRequest(request, env as any);
    if (autonomyResponse) return autonomyResponse;

    const githubAutonomyBridgeResponse = await handleGitHubAutonomyBridgeRequest(request, env as any);
    if (githubAutonomyBridgeResponse) return githubAutonomyBridgeResponse;

    const shopifyMediaSeoBridgeResponse = await handleShopifyMediaSeoBridgeRequest(request, env as any);
    if (shopifyMediaSeoBridgeResponse) return shopifyMediaSeoBridgeResponse;

    const publicProductMediaResponse = await handlePublicProductMediaRequest(request, env as any);
    if (publicProductMediaResponse) return publicProductMediaResponse;

    const torna40ReadbackResponse = await handleTorna40Readback190826(request, env as any);
    if (torna40ReadbackResponse) return torna40ReadbackResponse;

    const kwayFinalSaleResponse = await handleKwayFinalSale180826(request, env);
    if (kwayFinalSaleResponse) return kwayFinalSaleResponse;

    const spraygroundPeakResponse = await handleSpraygroundPeak240826(request, env as any);
    if (spraygroundPeakResponse) return spraygroundPeakResponse;

    const sneakersBtwResponse = await handleSneakersBtw250826(request, env as any);
    if (sneakersBtwResponse) return sneakersBtwResponse;

    const sneakersNewSeasonResponse = await handleSneakersNewSeason010926(request, env as any);
    if (sneakersNewSeasonResponse) return sneakersNewSeasonResponse;

    const sneak10DiscountResponse = await handleSneak10Discount010926(request, env as any);
    if (sneak10DiscountResponse) return sneak10DiscountResponse;

    const klaviyoCampaignInventoryResponse = await handleKlaviyoCampaignInventoryRequest(request, env as any);
    if (klaviyoCampaignInventoryResponse) return klaviyoCampaignInventoryResponse;

    const klaviyoAudienceInventoryResponse = await handleKlaviyoAudienceInventoryRequest(request, env as any);
    if (klaviyoAudienceInventoryResponse) return klaviyoAudienceInventoryResponse;

    const spraygroundLiveCatalogResponse = await handleSpraygroundLiveCatalogRequest(request, env as any);
    if (spraygroundLiveCatalogResponse) return spraygroundLiveCatalogResponse;

    const klaviyoMetricProbeResponse = await handleKlaviyoCommerceMetricProbeRequest(request, env as any);
    if (klaviyoMetricProbeResponse) return klaviyoMetricProbeResponse;

    const googleAdsProductAuditResponse = await handleGoogleAdsProductAuditRequest(request, env as any);
    if (googleAdsProductAuditResponse) return googleAdsProductAuditResponse;

    const url = new URL(request.url);
    if (url.pathname === "/auth/youtube/start") {
      if (request.method !== "GET") return jsonResponse({ ok: false, provider: "youtube", error: "method_not_allowed" }, 405);
      const status = await youtubeAuthorizationStatus(env as any);
      if (status.authorized === true) {
        return jsonResponse({ ok: true, provider: "youtube", authorized: true, read_only: true, message: "YouTube is already authorized." });
      }
      try {
        const prepared = await createYouTubeAuthorizationUrl(env as any);
        const authorizationUrl = typeof prepared.authorization_url === "string" ? prepared.authorization_url : "";
        if (!authorizationUrl) return jsonResponse({ ok: false, provider: "youtube", error: "authorization_url_missing" }, 500);
        return new Response(null, {
          status: 302,
          headers: {
            Location: authorizationUrl,
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
          },
        });
      } catch (error) {
        return jsonResponse({ ok: false, provider: "youtube", error: error instanceof Error ? error.message : "youtube_oauth_start_failed" }, 500);
      }
    }

    const tiktokReportingResponse = await handleTikTokReportingRequest(request, env as any);
    if (tiktokReportingResponse) return tiktokReportingResponse;

    const youtubeReportingResponse = await handleYouTubeReportingRequest(request, env as any);
    if (youtubeReportingResponse) return youtubeReportingResponse;

    return workerV3.fetch(request, env, context);
  },
};


