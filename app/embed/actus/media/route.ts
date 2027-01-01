import { NextResponse } from "next/server";
import {
  buildEmbedActusMediaUrl,
  extractEmbedActusStorageReference,
  normalizeEmbedActusStorageReference,
  stabilizeEmbedActusArticleMedia,
  verifyEmbedActusMediaToken,
} from "@/lib/embedActusMedia";
import { buildBoosterPublicHistoryUrl } from "@/lib/inrsend/historyStorageUrls";
import { createSafeStorageSignedUrl, probeStorageObject } from "@/lib/safeStorageSignedUrl";
import { streamPublishedMedia } from "@/lib/publicationMediaStream";
import { canAccountUseStorageReference } from "@/lib/storageDeliveryPolicy";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { loadSiteWebWidgetArticles } from "@/lib/widgets/siteWebArticles";

export const runtime = "nodejs";

/** A widget signature can outlive an article. Require the exact signed media
 * reference in the owner's current feed, using the JSON widget's maximum. */
async function stillPublished(path: string) {
  const accountId = /^users\/([a-zA-Z0-9_-]+)\//.exec(path)?.[1];
  if (!accountId || !canAccountUseStorageReference("inrcy-pro-media", path, accountId)) return false;
  const expected = buildEmbedActusMediaUrl("inrcy-pro-media", path);
  if (!expected) return false;
  const rows = await loadSiteWebWidgetArticles(supabaseAdmin, accountId, 20);
  return rows.some(row => {
    const article = stabilizeEmbedActusArticleMedia(row);
    return article.video_url === expected || article.video_thumbnail_url === expected ||
      (Array.isArray(article.images) && article.images.includes(expected));
  });
}

function mediaError(status: number) {
  const cacheControl = status === 404
    ? "public, s-maxage=3600, max-age=300, stale-while-revalidate=86400"
    : "private, no-store, max-age=0";

  return new NextResponse(null, {
    status,
    headers: {
      "cache-control": cacheControl,
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const bucket = searchParams.get("bucket") || "";
  const storagePath = searchParams.get("path") || "";
  const token = searchParams.get("token") || "";

  const signedReference = verifyEmbedActusMediaToken(
    bucket,
    storagePath,
    token,
  )
    ? normalizeEmbedActusStorageReference(bucket, storagePath)
    : null;

  // Compatibility for an iframe HTML response generated before this patch.
  // The URL is still restricted to the configured Supabase origin and to the
  // two media buckets explicitly supported by the website publication flow.
  const parsedLegacyReference = signedReference
    ? null
    : extractEmbedActusStorageReference(searchParams.get("src") || "");
  // Legacy iframe markup only ever proxied the historical `booster` bucket.
  // Do not expose token-free signing for the newer private universal bucket.
  const legacyReference = parsedLegacyReference?.bucket === "booster"
    ? parsedLegacyReference
    : null;
  const reference = signedReference || legacyReference;
  if (!reference) return mediaError(400);

  if (reference.bucket === "inrcy-pro-media") {
    try {
      if (!await stillPublished(reference.storagePath)) return mediaError(404);
    } catch { return mediaError(503); }
  }

  // Published Booster images already have a durable public address. A browser
  // or crawler retaining the final redirect must not inherit a temporary JWT.
  if (reference.bucket === "booster" && /\.(?:jpe?g|png|webp|gif|avif)$/i.test(reference.storagePath)) {
    const state = await probeStorageObject(reference.bucket, reference.storagePath);
    if (state === "missing") return mediaError(404);
    if (state === "exists") {
      const url = buildBoosterPublicHistoryUrl(process.env.NEXT_PUBLIC_SUPABASE_URL || "", reference.storagePath);
      if (url) return NextResponse.redirect(url, {
        status: 302,
        headers: { "cache-control": "private, max-age=300, must-revalidate", "x-robots-tag": "noindex, nofollow" },
      });
    }
  }

  const target = await createSafeStorageSignedUrl(
    reference.bucket,
    reference.storagePath,
    60 * 60,
  );
  if (!target) return mediaError(404);
  if (reference.bucket === "inrcy-pro-media") {
    return streamPublishedMedia(req, { storagePath: reference.storagePath, signedUrl: target });
  }

  return NextResponse.redirect(target, {
    status: 302,
    headers: {
      // The signing helper may reuse a URL for up to 80% of its one-hour life.
      // Keep this redirect in the browser only and never serve it stale: even
      // at maximum reuse, the URL retains at least seven minutes of validity.
      "cache-control": "private, max-age=300, must-revalidate",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

export const HEAD = GET;
