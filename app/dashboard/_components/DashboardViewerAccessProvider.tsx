"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { getActiveBrowserUserId } from "@/lib/browserAccountCache";
import { ACTIVE_INRCY_ACCOUNT_EVENT } from "@/lib/multicompte/constants";

type DashboardViewerAccess = {
  /** Both the authenticated actor and the active account have the trusted admin role. */
  viewerIsAdmin: boolean;
  actorUserId: string;
  activeAccountId: string;
  metaPilotEnabled: boolean;
  accountingAccess: boolean;
  premiumSocialAccess: boolean;
  xChannelAccess: boolean;
  snapchatAccess: boolean;
  /** The current account may browse, but may not use paid actions. */
  paidActionsLocked: boolean;
};

const DashboardViewerAccessContext = createContext<DashboardViewerAccess>({
  viewerIsAdmin: false,
  actorUserId: "",
  activeAccountId: "",
  metaPilotEnabled: false,
  accountingAccess: false,
  premiumSocialAccess: false,
  xChannelAccess: false,
  snapchatAccess: false,
  paidActionsLocked: true,
});

export default function DashboardViewerAccessProvider({ viewerIsAdmin, viewerMetaPilotEnabled, accountingAccess = false, premiumSocialAccess = false, xChannelAccess = false, snapchatAccess = false, actorUserId, activeAccountId, paidActionsLocked, children }: {
  viewerIsAdmin: boolean;
  /** Authenticated actor, distinct from the selected establishment/account. */
  actorUserId: string;
  /** Trusted server rollout availability for the resolved active account. */
  viewerMetaPilotEnabled: boolean;
  accountingAccess?: boolean;
  premiumSocialAccess?: boolean;
  xChannelAccess?: boolean;
  snapchatAccess?: boolean;
  activeAccountId: string;
  paidActionsLocked: boolean;
  children: ReactNode;
}) {
  const [browserAccountId, setBrowserAccountId] = useState(activeAccountId);
  useEffect(() => {
    const update = () => setBrowserAccountId(getActiveBrowserUserId() || activeAccountId);
    update();
    window.addEventListener(ACTIVE_INRCY_ACCOUNT_EVENT, update);
    return () => window.removeEventListener(ACTIVE_INRCY_ACCOUNT_EVENT, update);
  }, [activeAccountId]);
  const access = useMemo(() => ({
    actorUserId,
    activeAccountId,
    viewerIsAdmin: viewerIsAdmin && browserAccountId === activeAccountId,
    metaPilotEnabled: viewerMetaPilotEnabled && browserAccountId === activeAccountId,
    snapchatAccess: snapchatAccess && premiumSocialAccess && !paidActionsLocked && browserAccountId === activeAccountId,
    xChannelAccess: xChannelAccess && !paidActionsLocked && browserAccountId === activeAccountId,
    accountingAccess: accountingAccess && !paidActionsLocked && browserAccountId === activeAccountId,
    premiumSocialAccess: premiumSocialAccess && !paidActionsLocked && browserAccountId === activeAccountId,
    paidActionsLocked: paidActionsLocked || browserAccountId !== activeAccountId,
  }), [actorUserId, activeAccountId, browserAccountId, viewerIsAdmin, viewerMetaPilotEnabled, accountingAccess, premiumSocialAccess, xChannelAccess, snapchatAccess, paidActionsLocked]);
  return <DashboardViewerAccessContext.Provider value={access}>{children}</DashboardViewerAccessContext.Provider>;
}

export function useDashboardViewerAccess(): DashboardViewerAccess {
  return useContext(DashboardViewerAccessContext);
}
