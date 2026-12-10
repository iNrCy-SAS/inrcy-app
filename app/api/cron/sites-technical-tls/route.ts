import { isAuthorizedCronRequest } from "@/lib/cronAuth";
import { runTechnicalTlsCron } from "@/lib/sites/technicalTlsCron";
import { siteJson } from "@/lib/sites/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 15;

export async function GET(request: Request) {
  // Only the opted-in server pilot determines scope; URL/header/body cannot.
  if (new URL(request.url).search || request.headers.has("x-inr-agent-user-id") || request.headers.has("x-cron-user-id")
    || request.headers.has("X-Inrcy-Account-Id") || Number(request.headers.get("content-length")) > 0) return siteJson({ ok: false }, 400);
  if (!isAuthorizedCronRequest(request)) return siteJson({ ok: false }, 401);
  try {
    const result = await runTechnicalTlsCron(request.signal);
    return siteJson({ ok: true, ...result });
  } catch {
    return siteJson({ ok: false, code: "SITE_TLS_MONITOR_RETRY_PENDING" }, 503);
  }
}
