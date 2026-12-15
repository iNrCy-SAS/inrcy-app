"use client";

import MailboxClient from "./MailboxClient";
import { isStandardDashboardEdition } from "@/lib/dashboardEdition";
import { useDashboardViewerAccess } from "../_components/DashboardViewerAccessProvider";
import { useDashboardEdition } from "../_components/DashboardEditionProvider";

export default function MailboxPageClient({ adsEnabled }: { adsEnabled: boolean }) {
  const edition = useDashboardEdition();
  const { accountingAccess } = useDashboardViewerAccess();
  return <MailboxClient standardMode={isStandardDashboardEdition(edition)} accountingAccess={accountingAccess} adsEnabled={adsEnabled} />;
}
