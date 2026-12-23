import { NextResponse } from "next/server";
import { isAuthorizedCronRequest, buildInternalCronHeaders, getAppOriginFromRequest } from "@/lib/cronAuth";
import { getActiveSubscriptionAccountIds } from "@/lib/accountSubscriptionAccess";
import { GMB_HOLD_RECHECK_MS, isGmbHold } from "@/lib/inrstats/gmbVisibility";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const runtime = "nodejs";
export const maxDuration = 300;

const hour = 3_600_000;

async function reschedule(userId: string, delayMs: number) {
  const { error } = await supabaseAdmin.from("inrstats_visibility_tracking")
    .update({ next_capture_at: new Date(Date.now() + delayMs).toISOString() }).eq("user_id", userId);
  if (error) throw new Error("visibility_reschedule_failed");
}

/** Bounded, leased batches keep capturing even when the professional does not log in. */
export async function GET(req: Request) {
  if (!isAuthorizedCronRequest(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const claimed = await supabaseAdmin.rpc("claim_inrstats_visibility_accounts", { p_limit: 6 });
  if (claimed.error) return NextResponse.json({ error: "visibility_capture_queue_unavailable" }, { status: 503 });
  const ids = (claimed.data || []).map((row: { user_id: string }) => row.user_id);
  const active = await getActiveSubscriptionAccountIds(ids);
  const queue = [...ids];
  let recorded = 0, failed = 0, skipped = 0, deferred = 0;
  const failureReasons: Record<string, number> = {};
  const verification: Record<string, number> = {};
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, async () => {
    for (let userId = queue.shift(); userId; userId = queue.shift()) {
      try {
        if (!active.has(userId)) {
          await reschedule(userId, 24 * hour);
          skipped++;
          continue;
        }
        const response = await fetch(`${getAppOriginFromRequest(req)}/api/stats/dashboard-bulk?days=30`, { headers: buildInternalCronHeaders(userId), cache: "no-store", signal: AbortSignal.timeout(100_000) });
        const payload = response.ok ? await response.json() : null;
        if (!response.ok) throw new Error(`capture_http_${response.status}`);
        const capture = payload?.visibilityIndex;
        if (capture?.recorded === false && capture.channel === "gmb" &&
            capture.reason === "visibility_gmb_verification" && isGmbHold(capture.verificationStatus)) {
          // Recheck after the five-hour Google verification evidence has expired.
          // An interactive dashboard refresh can still capture immediately.
          await reschedule(userId, GMB_HOLD_RECHECK_MS);
          deferred++;
          const status = capture.verificationStatus;
          verification[status] = (verification[status] || 0) + 1;
          continue;
        }
        if (capture?.recorded !== true) {
          const reason = String(capture?.reason || "capture_not_recorded");
          throw new Error(/^[a-z][a-z0-9_]{1,80}$/.test(reason) ? reason : "capture_not_recorded");
        }
        recorded++;
      } catch (error) {
        failed++;
        const reason = error instanceof Error && /^[a-z][a-z0-9_]{1,80}$/.test(error.message) ? error.message : "capture_unavailable";
        failureReasons[reason] = (failureReasons[reason] || 0) + 1;
        // Keep the next retry bounded and do not fill a missed day later.
        // If rescheduling itself fails, the existing claim lease still expires.
        if (reason !== "visibility_reschedule_failed") {
          try { await reschedule(userId, hour); }
          catch { console.warn("[inrstats-visibility] Retry scheduling failed"); }
        }
      }
    }
  }));
  const summary = { recorded, failed, skipped, ...(deferred ? { deferred, verification } : {}) };
  if (failed) console.warn("[inrstats-visibility] Scheduled captures", { ...summary, failureReasons });
  else console.info("[inrstats-visibility] Scheduled captures", summary);
  return NextResponse.json({ ok: failed === 0, ...summary }, { headers: { "Cache-Control": "no-store" } });
}
