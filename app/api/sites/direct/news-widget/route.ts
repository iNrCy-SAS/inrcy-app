import { NextResponse } from "next/server";
import { requireSiteCreationAccess } from "@/lib/sites/creationAccess";
import { isSiteAdminPilotAccount } from "@/lib/sites/siteAdminPilotPrincipal";
import { staticActorMatches, staticStorageName } from "@/lib/sites/siteProfessionalPublicationPolicy";
import { siteAdminDatabase } from "@/lib/sites/siteAdminDatabase";
import { staticSiteUuid } from "@/lib/sites/siteStaticContracts";
import { createStaticNewsWidget } from "@/lib/sites/siteStaticNewsIssuer";
import { SiteApiError } from "@/lib/sites/access";
import { readSiteSocialChannels, siteFooterChannelsChanged } from "@/lib/sites/siteSocialChannels";

export const runtime = "nodejs";
/** Account-scoped preview only. No site creation, transport or feed mutation. */
export async function GET(request: Request) {
  const headers = { "cache-control": "private, no-store, max-age=0", vary: "Cookie" };
  try {
    const params = new URL(request.url).searchParams;
    const language = params.get("lang") ?? "fr", accent = params.get("accent") ?? "#264C44";
    const compare = params.get("profiles") === "compare";
    if ([...params.keys()].some(key => key !== "lang" && key !== "accent" && key !== "profiles") || params.has("profiles") && !compare
      || params.getAll("profiles").length > 1 || params.getAll("lang").length > 1 || params.getAll("accent").length > 1
      || !["fr", "en", "de", "es", "it", "nl", "pt", "th", "zh", "tr"].includes(language) || !/^#[a-f0-9]{6}$/iu.test(accent)) return NextResponse.json({ ok: false }, { status: 400, headers });
    const access = await requireSiteCreationAccess(request);
    const rows = siteAdminDatabase.from(staticStorageName(access.accountId, "site_static_sites"))
      .select("id,account_id,actor_id,provider,state,current_publication_id").eq("account_id", access.accountId);
    if (isSiteAdminPilotAccount(access.accountId)) rows.eq("actor_id", access.actorId);
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10000)]);
    const [{ data: site, error }, socialLinks] = await Promise.all([
      rows.abortSignal(signal).maybeSingle(), readSiteSocialChannels(access.accountId, signal),
    ]);
    if (site && (!staticSiteUuid(site.id) || site.account_id !== access.accountId || !staticActorMatches(access.accountId, access.actorId, site.actor_id) || site.provider !== "ovh_static")) throw new Error("SITE_NEWS_UNAVAILABLE");
    const applied = !error && site?.state === "ready" && staticSiteUuid(site.current_publication_id);
    let refreshPublicationId: string | null = null;
    if (compare && applied) {
      try {
        const { readStaticState } = await import("@/lib/sites/siteStaticStore");
        const { publication } = await readStaticState(access, signal, site!.current_publication_id);
        if (publication?.status === "applied" && publication.id === site!.current_publication_id
          && publication.account_id === access.accountId && publication.site_id === site!.id
          && siteFooterChannelsChanged(publication.bundle_files, socialLinks)) {
          refreshPublicationId = publication.id;
        }
      } catch {
        // A missing archive affects the comparison only. The live Canaux profiles still belong to this account.
        signal.throwIfAborted();
      }
    }
    const current = await requireSiteCreationAccess(request);
    if (current.accountId !== access.accountId || current.actorId !== access.actorId) return NextResponse.json({ ok: false }, { status: 403, headers });
    const widget = applied && process.env.INRCY_WIDGETS_SIGNING_SECRET
      ? createStaticNewsWidget({ siteId: site!.id, accountId: access.accountId, accent, language }) : null;
    return NextResponse.json({ ok: true, accountId: access.accountId, widget, socialLinks, refreshPublicationId }, { headers });
  } catch (error) {
    return NextResponse.json({ ok: false }, { status: error instanceof SiteApiError ? error.status : 503, headers });
  }
}
