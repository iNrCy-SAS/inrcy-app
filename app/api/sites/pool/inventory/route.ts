import { requireSiteAccess, siteError, siteJson } from "@/lib/sites/access";
import { siteAdminDatabase as supabaseAdmin } from "@/lib/sites/siteAdminDatabase";
import { poolDatabaseError } from "@/lib/sites/poolStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const access = await requireSiteAccess(request, true);
    const units = await supabaseAdmin.from("site_wordpress_pool").select("id,display_name,qualification_status,qualified_at").order("display_name");
    poolDatabaseError(units.error);
    const active = await supabaseAdmin.from("site_wordpress_pool_assignments").select("pool_id,status").in("status", ["reserved", "assigned"]);
    poolDatabaseError(active.error);
    const states = new Map((active.data || []).map(item => [String(item.pool_id), String(item.status)]));
    await requireSiteAccess(request, true);
    return siteJson({ ok: true, accountId: access.accountId, bases: (units.data || []).map(unit => ({ name: unit.display_name,
      status: states.get(unit.id) || (unit.qualification_status === "ready" ? "available" : unit.qualification_status), checkedAt: unit.qualified_at })) });
  } catch (error) { return siteError(error); }
}
