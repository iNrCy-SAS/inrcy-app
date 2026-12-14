import { isMetaChannelPilotEnabledForActorAndAccount } from "@/lib/metaChannelRolloutServer";
import { hasPremiumSocialAccess } from "@/lib/premiumSocialAccess";
import { withoutThreadsData } from "@/lib/stats/metaPilotData";
import { requireUser } from "@/lib/requireUser";
import { NextResponse } from 'next/server';
import { jsonUserFacingError } from '@/lib/apiUserFacingErrors';
import { computeOpportunitiesFromOverviews, fetchCubeOverviews } from '@/lib/metrics/computeMetrics';

export async function GET(request: Request) {
  try {
    const { supabase, activeUserId, errorResponse, authUserId } = await requireUser();
    if (errorResponse) return errorResponse;
    const premiumSocialEnabled = await hasPremiumSocialAccess(activeUserId, [], authUserId);
    const snapchatAccess = premiumSocialEnabled && await import("@/lib/premiumSocialAccess").then(mod => mod.hasSnapchatAccess(activeUserId, authUserId)).catch(() => false);
    const metaPilotEnabled = await isMetaChannelPilotEnabledForActorAndAccount(supabase, activeUserId);
    const { searchParams, origin } = new URL(request.url);
    const days = Math.max(7, Math.min(90, Number(searchParams.get('days') || '30')));
    const cookie = request.headers.get('cookie') || '';

    const overviews = await fetchCubeOverviews({
      supabase, userId: activeUserId, metaPilotEnabled, actorAuthUserId: authUserId, snapchatAccess,
      origin,
      days,
      getHeaders: () => (cookie ? { cookie } : undefined),
    });

    return NextResponse.json(withoutThreadsData(computeOpportunitiesFromOverviews(overviews, days), metaPilotEnabled, premiumSocialEnabled, true, snapchatAccess));
  } catch (e: unknown) {
    return jsonUserFacingError(e, { status: 500 });
  }
}
