import { Suspense } from "react";
import DashboardClient from "./DashboardClient";
import ClientHydrationGate from "./_components/ClientHydrationGate";
import { getMyRole } from "@/lib/roles";
import { getTranslations } from "next-intl/server";
import { getCurrentInrcyAccountScope } from "@/lib/multicompte/server";
import { getChannelConnectionStates, type ChannelStates } from "@/lib/channelConnectionState";
import { isMetaChannelPilotEnabledForActorAndAccount } from "@/lib/metaChannelRolloutServer";

import { isSiteAdminPilotIdentityAllowed } from "@/lib/sites/adminPilotAccess";

type InitialOfficialChannelSnapshot = {
  siteAdminPilotIdentity: { actorId: string; accountId: string } | null;
  activeUserId: string;
  states: ChannelStates;
};

async function loadInitialOfficialChannelStates(): Promise<InitialOfficialChannelSnapshot | null> {
  try {
    const current = await getCurrentInrcyAccountScope();
    if (!current) return null;
    const [metaPilotEnabled, siteAdminPilotAllowed] = await Promise.all([
      isMetaChannelPilotEnabledForActorAndAccount(current.supabase, current.scope.activeUserId),
      isSiteAdminPilotIdentityAllowed(current.scope.activeAccount.id, current.user.id),
    ]);
    return {
      activeUserId: current.scope.activeUserId,
      siteAdminPilotIdentity: siteAdminPilotAllowed
        ? { actorId: current.user.id, accountId: current.scope.activeAccount.id } : null,
      states: await getChannelConnectionStates(current.supabase, current.scope.activeUserId, undefined, { metaPilotEnabled }),
    };
  } catch {
    // The account-scoped browser snapshot keeps the last confirmed colours.
    // DashboardClient continues revalidating the canonical state in background.
    return null;
  }
}

export default async function Page() {
  const [
    { isAdmin },
    t,
    initialOfficialChannelSnapshot,
  ] = await Promise.all([
    getMyRole(),
    getTranslations("common"),
    loadInitialOfficialChannelStates(),
  ]);

  return (
    <Suspense fallback={null}>
      <ClientHydrationGate label={t("dashboardBoot")}>
        <DashboardClient
          isAdmin={isAdmin}
          siteAdminPilotIdentity={initialOfficialChannelSnapshot?.siteAdminPilotIdentity ?? null}
          initialOfficialChannelStates={initialOfficialChannelSnapshot?.states ?? null}
          initialOfficialChannelStatesUserId={initialOfficialChannelSnapshot?.activeUserId ?? null}
        />
      </ClientHydrationGate>
    </Suspense>
  );
}
