import { isAuthorizedCronRequest } from "@/lib/cronAuth";
import { expireEpidemicAudio } from "@/lib/epidemicAudio";
import { flushEpidemicExports } from "@/lib/epidemicReporting";
import { epidemicMode } from "@/lib/epidemicSound";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) return Response.json({ ok: false }, { status: 401 });
  if (epidemicMode() !== "scale") return Response.json({ ok: true, skipped: true });
  const [cleanup, queue] = await Promise.allSettled([expireEpidemicAudio(), flushEpidemicExports()]);
  const ok = cleanup.status === "fulfilled" && queue.status === "fulfilled" && queue.value.failed === 0;
  return Response.json({ ok, expired: cleanup.status === "fulfilled" ? cleanup.value : null,
    exports: queue.status === "fulfilled" ? queue.value : null }, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
