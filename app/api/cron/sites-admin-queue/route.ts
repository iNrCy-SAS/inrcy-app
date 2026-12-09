import { isAuthorizedCronRequest } from "@/lib/cronAuth";
import { runAdminQueueCron } from "@/lib/sites/adminQueueCron";
import { siteJson } from "@/lib/sites/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  // The account comes exclusively from the opted-in server pilot configuration.
  if (new URL(request.url).search || request.headers.has("x-inr-agent-user-id") || request.headers.has("x-cron-user-id")
    || request.headers.has("X-Inrcy-Account-Id") || Number(request.headers.get("content-length")) > 0) return siteJson({ ok: false }, 400);
  if (!isAuthorizedCronRequest(request)) return siteJson({ ok: false }, 401);
  try {
    const result = await runAdminQueueCron(AbortSignal.any([request.signal, AbortSignal.timeout(250_000)]));
    return siteJson({ ok: true, ...result });
  } catch {
    return siteJson({ ok: false, code: "SITE_QUEUE_RETRY_PENDING" }, 503);
  }
}
export const POST = GET;
