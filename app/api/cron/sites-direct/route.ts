import { isAuthorizedCronRequest } from "@/lib/cronAuth";
import { siteJson } from "@/lib/sites/access";
import { runStaticSiteCron } from "@/lib/sites/siteStaticCron";
import { runDomainOrderNotices } from "@/lib/sites/domainOrderNotices";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;
export async function GET(request: Request) {
  if (new URL(request.url).search || request.headers.has("x-inr-agent-user-id") || request.headers.has("x-cron-user-id")
    || request.headers.has("X-Inrcy-Account-Id") || Number(request.headers.get("content-length")) > 0) return siteJson({ ok: false }, 400);
  if (!isAuthorizedCronRequest(request)) return siteJson({ ok: false }, 401);
  const [sites, notices] = await Promise.allSettled([
    runStaticSiteCron(request.signal), runDomainOrderNotices(request.signal),
  ]);
  if (sites.status === "rejected") return siteJson({ ok: false, code: "SITE_STATIC_RETRY_PENDING" }, 503);
  return siteJson({
    ok: true, ...sites.value,
    orderNotices: notices.status === "fulfilled" ? notices.value : { unavailable: true },
  });
}
