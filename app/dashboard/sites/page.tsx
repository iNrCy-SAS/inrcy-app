import SitesClient from "./SitesClient";
import { notFound } from "next/navigation";
import { readCurrentSiteAdminPilotIdentity } from "@/lib/sites/adminPilotAccess";

export const dynamic = "force-dynamic";

export default async function SitesPage() {
  if (!await readCurrentSiteAdminPilotIdentity()) notFound();
  return <SitesClient />;
}
