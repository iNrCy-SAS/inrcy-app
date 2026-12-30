import { NextResponse } from "next/server";

import { isAuthorizedCronRequest } from "@/lib/cronAuth";
import { processMetaConversionEvents } from "@/lib/metaConversionOutbox";
import { recoverMetaSubscriptions } from "@/lib/metaSubscriptionRecovery";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(request: Request) {
  const hasHeaderCredential =
    (request.headers.get("authorization") || "").startsWith("Bearer ") ||
    Boolean((request.headers.get("x-cron-secret") || "").trim());
  if (!hasHeaderCredential || !isAuthorizedCronRequest(request)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  // Only the scheduled production worker discovers activations. A delay in
  // this optional step must not block signup, payment or retry deliveries.
  let qualificationsQueued = 0;
  let qualificationScanFailed = false;
  if (process.env.VERCEL_ENV === "production") {
    try {
      const { data, error } = await supabaseAdmin
        .rpc("enqueue_meta_professional_qualifications")
        .abortSignal(AbortSignal.timeout(5_000));
      if (error) throw error;
      qualificationsQueued = Number(data) || 0;
    } catch {
      qualificationScanFailed = true;
      console.error("[meta-conversions][qualification-scan-failed]");
    }
  }

  try {
    const result = await processMetaConversionEvents({ limit: 10 });
    if (!result.ok) {
      console.error("[meta-conversions][partial]", result);
    }
    let subscriptionScan = null;
    if (process.env.VERCEL_ENV === "production") {
      try {
        subscriptionScan = await recoverMetaSubscriptions();
        console.info("[meta-conversions][subscription-scan]", subscriptionScan);
      } catch {
        console.error("[meta-conversions][subscription-scan-failed]");
      }
    }
    return NextResponse.json({ ...result, qualificationsQueued, qualificationScanFailed, subscriptionScan }, {
      status: result.uncertain > 0 ? 503 : 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error(
      "[meta-conversions][failed]",
      error instanceof Error ? error.message : "meta_conversion_worker_failed",
    );
    return NextResponse.json(
      { ok: false, error: "meta_conversion_worker_failed" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
