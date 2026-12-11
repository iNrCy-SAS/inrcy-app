import { isAuthorizedCronRequest } from "@/lib/cronAuth";
import { siteJson } from "@/lib/sites/access";
import { runStaticSiteCron } from "@/lib/sites/siteStaticCron";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;
export async function GET(request: Request) {
  if (new URL(request.url).search || request.headers.has("x-inr-agent-user-id") || request.headers.has("x-cron-user-id")
    || request.headers.has("X-Inrcy-Account-Id") || Number(request.headers.get("content-length")) > 0) return siteJson({ ok: false }, 400);
  if (!isAuthorizedCronRequest(request)) return siteJson({ ok: false }, 401);
  try { return siteJson({ ok: true, ...await runStaticSiteCron(request.signal) }); }
  catch { return siteJson({ ok: false, code: "SITE_STATIC_RETRY_PENDING" }, 503); }
}
