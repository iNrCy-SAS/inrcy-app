import "server-only";
import { isSiteAdminPilotAccount } from "./siteAdminPilotPrincipal";
import { siteAdminDatabase } from "./siteAdminDatabase";

/** Keep existing internal connections in their original schema. The separate
 * professional store contains only encrypted WordPress connections and editorial history. */
export function siteWordPressTable(accountId: string, table: "connections" | "changes") {
  const prefix = isSiteAdminPilotAccount(accountId) ? "site_wordpress_" : "inrcy_site_wordpress_";
  return siteAdminDatabase.from(prefix + table);
}
