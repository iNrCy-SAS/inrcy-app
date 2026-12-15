import { NextResponse } from "next/server";

import { getDashboardEditionForAccountId } from "@/lib/dashboardEditionServer";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  AiMediaGenerationQuotaError,
  getAiMediaQuotaSnapshot,
} from "@/lib/aiMediaGenerationQuota";
import { presentAiMediaQuota } from "@/lib/aiMediaQuotaPresentation";
import { getAiMediaVideoEntitlement } from "@/lib/aiMediaVideoEntitlementServer";
import { isAdminUserForAi } from "@/lib/aiUsageQuota";
import { getCurrentInrcyAccountScope } from "@/lib/multicompte/server";
import { loadAiMediaImageBrandContext } from "@/lib/aiMediaImageBrandContextServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store, max-age=0" };

export async function GET() {
  try {
    const current = await getCurrentInrcyAccountScope();
    if (!current) {
      return NextResponse.json(
        { ok: false, code: "UNAUTHORIZED", error: "Non authentifié." },
        { status: 401, headers: NO_STORE_HEADERS },
      );
    }

    const { authUserId, activeUserId } = current.scope;
    const unlimited = await isAdminUserForAi(current.supabase, authUserId);
    const edition = await getDashboardEditionForAccountId(activeUserId);
    const [quota, videoEntitlement, imageBranding, allowance] = await Promise.all([
      getAiMediaQuotaSnapshot({
        accountId: activeUserId,
        actorAuthUserId: authUserId,
        edition,
        includeSharedPoolContext: true,
      }),
      getAiMediaVideoEntitlement({ accountId: activeUserId, edition }),
      loadAiMediaImageBrandContext({ supabase: current.supabase, accountId: activeUserId, edition }),
      Promise.resolve(supabaseAdmin.rpc("ai_media_credit_plan", { p_account_id: activeUserId, p_edition: edition }))
        .then((result) => result.error ? null : result.data?.[0]?.base_limit, () => null),
    ]);
    const monthlyCredits = quota.credits.sharedPool?.monthlyLimit ?? allowance;
    const verifiedMonthlyCredits = Number.isSafeInteger(monthlyCredits) && monthlyCredits >= 0 ? monthlyCredits : null;

    return NextResponse.json(
      {
        ok: true,
        quota: { ...presentAiMediaQuota(
          quota,
          unlimited,
          videoEntitlement.maxDurationSeconds,
        ), imageBranding, monthlyCredits: verifiedMonthlyCredits },
      },
      { headers: NO_STORE_HEADERS },
    );
  } catch (error) {
    if (error instanceof AiMediaGenerationQuotaError) {
      return NextResponse.json(
        { ok: false, code: error.code, error: error.message },
        { status: error.httpStatus, headers: NO_STORE_HEADERS },
      );
    }
    console.error("[ai-media] quota snapshot failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json(
      {
        ok: false,
        code: "AI_MEDIA_QUOTA_UNAVAILABLE",
        error: "Les plafonds de génération sont momentanément indisponibles.",
      },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }
}
