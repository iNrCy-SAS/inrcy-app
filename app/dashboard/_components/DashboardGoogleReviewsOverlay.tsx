"use client";

import { lazy, Suspense, useCallback, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { buildDashboardPanelProps } from "../dashboard.panel-props";
import { useUnsavedExitGuard } from "../_hooks/useUnsavedExitGuard";
import { useDashboardUnsavedNavigation } from "./DashboardUnsavedNavigationProvider";
import ChannelParametersDialog from "./ChannelParametersDialog";

const GoogleReviews = lazy(() => import("../e-reputation/EReputationReviewsClient"));

type Props = {
  gmb: ReturnType<typeof buildDashboardPanelProps>["gmbPanelProps"];
  onClose: () => void;
};

/** Review management opens directly over the dashboard, using its current scope.
 * No account discovery, location selection, provider write or sample review runs here. */
export default function DashboardGoogleReviewsOverlay({ gmb, onClose }: Props) {
  const t = useTranslations("dashboard.channelBubble");
  const [dirty, setDirty] = useState(false);
  const closing = useRef(false);
  const { requestNavigation } = useDashboardUnsavedNavigation();
  const commitClose = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    setDirty(false);
    onClose();
  }, [onClose]);
  useUnsavedExitGuard({ active: dirty, shouldBlock: dirty, onConfirmExit: commitClose });
  const close = () => { void requestNavigation(commitClose); };

  return <ChannelParametersDialog name="Google Business" title={t("googleReviews")} contentOnly layout="reviews" onClose={close}>
    <Suspense fallback={<p role="status">{t("loading")}</p>}>
    <GoogleReviews embedded locationName={gmb.gmbLocationName} locationLabel={gmb.gmbLocationLabel}
      gmbReady={gmb.gmbConfigured} reviews={[]} reviewsReady={false} reviewsError={null} onDirtyChange={setDirty} />
    </Suspense>
  </ChannelParametersDialog>;
}
