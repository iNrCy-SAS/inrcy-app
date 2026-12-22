import { NextResponse } from "next/server";
import { getBoosterSoundtrackCatalog } from "@/lib/boosterSoundtracks";
import { epidemicMode } from "@/lib/epidemicSound";

export const runtime = "nodejs";

export async function GET(request?: Request) {
  if (request && new URL(request.url).searchParams.get("provider") === "epidemic") {
    const { epidemicRoute } = await import("@/lib/epidemicAccess");
    return epidemicRoute(request);
  }
  if (epidemicMode() && request) {
    const { describeEpidemicAccess } = await import("@/lib/epidemicAccess");
    const epidemic = await describeEpidemicAccess().catch(() => undefined);
    return NextResponse.json({ ok: true, soundtracks: getBoosterSoundtrackCatalog(), epidemic }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  }
  return NextResponse.json({ ok: true, soundtracks: getBoosterSoundtrackCatalog() }, {
    headers: { "Cache-Control": "public, max-age=3600, s-maxage=3600" },
  });
}

export async function POST(request: Request) {
  const { epidemicRoute } = await import("@/lib/epidemicAccess");
  return epidemicRoute(request);
}
