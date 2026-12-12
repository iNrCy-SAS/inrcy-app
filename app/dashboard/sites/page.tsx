import SitesClient from "./SitesClient";
import { notFound } from "next/navigation";
import { readCurrentSiteWorkspaceIdentity } from "@/lib/sites/professionalAccess";

export const dynamic = "force-dynamic";

export default async function SitesPage() {
  if (!await readCurrentSiteWorkspaceIdentity()) notFound();
  return <SitesClient />;
}
