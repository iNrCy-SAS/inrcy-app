import { requireSiteCreationAccess } from "@/lib/sites/creationAccess";
import { SiteApiError, siteError, siteJson } from "@/lib/sites/access";
import { prefillSiteLegalProfile } from "@/lib/sites/siteLegalProfile";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    const access = await requireSiteCreationAccess(request);
    const { data, error } = await supabaseAdmin.from("profiles")
      .select("company_legal_name,legal_form,legal_form_other,hq_address,hq_zip,hq_city,hq_country,siren,rcs_city,capital_social,capital_dispense_ei,vat_number,vat_dispense")
      .eq("user_id", access.accountId).abortSignal(AbortSignal.any([request.signal, AbortSignal.timeout(8000)])).maybeSingle();
    if (error) throw new SiteApiError("SITE_STORAGE_UNAVAILABLE", 503);
    return siteJson({ ok: true, accountId: access.accountId, profile: prefillSiteLegalProfile(data ?? {}) });
  } catch (issue) { return siteError(issue); }
}
