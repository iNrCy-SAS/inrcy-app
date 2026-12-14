import { NextResponse } from "next/server";

import { readInrSearchAnalytics } from "@/lib/inrSearchAnalytics";
import { getInrSearchMinimalPublicStatus } from "@/lib/inrSearchMinimalStatus";
import { ensureSystemManagedInrSearch } from "@/lib/inrSearchProvisioning";
import { loadInrSearchQuality } from "@/lib/inrSearchQuality";
import { requireUser } from "@/lib/requireUser";
import { getSimpleFrenchErrorMessage } from "@/lib/userFacingErrors";

export async function GET() {
  const { supabase, errorResponse, activeUserId, authUserId } = await requireUser();
  if (errorResponse) return errorResponse;

  try {
    const provisioned = await ensureSystemManagedInrSearch(supabase, activeUserId);
    const slug = String(provisioned.inrSearch.slug || "").trim();
    const [analytics, quality, publicStatus] = await Promise.all([
      readInrSearchAnalytics(activeUserId, authUserId),
      loadInrSearchQuality(activeUserId, provisioned.inrSearch),
      getInrSearchMinimalPublicStatus({
        accountId: activeUserId,
        inrSearch: provisioned.inrSearch,
      }),
    ]);

    return NextResponse.json({
      ok: true,
      analytics,
      page: {
        enabled: publicStatus.published,
        loading: false,
        slug,
        publicUrl: publicStatus.publicUrl,
        pageTitle: String(provisioned.inrSearch.pageTitle || "").trim(),
        qualityScore: quality.score,
        qualityLabel: quality.level,
        publicationReason: publicStatus.reason,
      },
      publicStatus,
    }, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch (error) {
    const message = getSimpleFrenchErrorMessage(error, "Statistiques iNr'Search indisponibles.");
    return NextResponse.json({ ok: false, error: message }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
}
