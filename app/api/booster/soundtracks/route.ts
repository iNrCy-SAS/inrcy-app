import { NextResponse } from "next/server";
import { getBoosterSoundtrackCatalog } from "@/lib/boosterSoundtracks";
import { epidemicMode, EpidemicError } from "@/lib/epidemicSound";

export const runtime = "nodejs";

export async function GET(request?: Request) {
  if (request && new URL(request.url).searchParams.get("provider") === "epidemic") {
    const { epidemicRoute } = await import("@/lib/epidemicAccess");
    return epidemicRoute(request);
  }
  if (epidemicMode() && request) {
    const { describeEpidemicAccess } = await import("@/lib/epidemicAccess");
    let epidemic;
    try {
      epidemic = await describeEpidemicAccess();
    } catch (error) {
      if (!(error instanceof EpidemicError && (error.status === 401 || error.status === 403))) {
        return NextResponse.json({ ok: false, code: "epidemic_unavailable" }, {
          status: 503, headers: { "Cache-Control": "private, no-store" },
        });
      }
    }
    return NextResponse.json({ ok: true, soundtracks: epidemic?.mode === "scale" ? [] : getBoosterSoundtrackCatalog(), epidemic }, {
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
