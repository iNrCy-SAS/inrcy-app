import "server-only";
import { isSiteAdminPilotConfigured, isSiteAdminPilotIdentityAllowed } from "./adminPilotAccess";
import { siteProfessionalAccess, siteProfessionalRolloutEnabled } from "./professionalAccess";
import { professionalSiteCreationEnabled } from "./siteProfessionalCreation";
import { siteProfessionalPublicationEnabled } from "./siteProfessionalPublicationPolicy";
import { SITE_PROJECT_HTTP_MAX_BYTES } from "./siteProjectLimits";
import { NextResponse } from "next/server";
import { getCurrentInrcyAccountScope } from "@/lib/multicompte/server";
import { enforceRateLimit } from "@/lib/rateLimit";
import type { SiteErrorCode } from "./contracts";
import { WordPressPoolError } from "./poolContracts";
import { SitePublishError } from "./publishingContracts";
import { WordPressConnectorError } from "./wordpress";

export class SiteApiError extends Error {
  constructor(readonly code: SiteErrorCode, readonly status = 400) { super(code); }
}
export function siteJson(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { "Cache-Control": "no-store, private", Vary: "Cookie" } });
}
export function siteError(error: unknown) {
  if (error instanceof WordPressPoolError || error instanceof SitePublishError) return siteJson({ ok: false, code: error.code, error: "La préparation du site demande une vérification." }, error.status);
  if (error instanceof WordPressConnectorError) {
    const mapping: Record<string, SiteErrorCode> = {
      WP_INVALID_SITE_URL: "SITE_INVALID_URL", WP_INVALID_CREDENTIALS: "SITE_INVALID_CREDENTIALS",
      WP_AUTH_FAILED: "SITE_AUTH_FAILED", WP_APP_PASSWORD_UNVERIFIED: "SITE_APP_PASSWORD_REQUIRED",
      WP_PERMISSION_DENIED: "SITE_PERMISSION_DENIED", WP_REST_UNAVAILABLE: "SITE_REST_UNAVAILABLE",
      WP_NETWORK_UNAVAILABLE: "SITE_NETWORK_UNAVAILABLE", WP_DNS_UNAVAILABLE: "SITE_NETWORK_UNAVAILABLE",
      WP_TIMEOUT: "SITE_TIMEOUT", WP_ABORTED: "SITE_TIMEOUT", WP_UNSAFE_URL: "SITE_UNSAFE_URL",
      WP_TLS_FAILED: "SITE_TLS_FAILED", WP_REDIRECT_REQUIRED: "SITE_REDIRECT_REQUIRED",
      WP_RESPONSE_TOO_LARGE: "SITE_INVALID_RESPONSE", WP_INVALID_RESPONSE: "SITE_INVALID_RESPONSE",
      WP_INVALID_PAGINATION: "SITE_INVALID_REQUEST",
    };
    return siteJson({ ok: false, code: mapping[error.code] || "SITE_UNAVAILABLE", error: "La connexion WordPress n’a pas pu être vérifiée." }, 422);
  }
  const known = error instanceof SiteApiError ? error
    : error instanceof Error && error.message === "SITE_ENCRYPTION_UNAVAILABLE" ? new SiteApiError("SITE_ENCRYPTION_UNAVAILABLE", 503)
    : new SiteApiError("SITE_UNAVAILABLE", 503);
  return siteJson({ ok: false, code: known.code, error: known.code === "SITE_SERVICES_DETAILS_REQUIRED"
    ? "Précisez les trois prestations distinctes à présenter dans l’ADN ou dans la description de votre activité."
    : known.code === "SITE_CREATION_BUDGET_EXCEEDED" ? "Cette étape dépasserait le budget de création prévu pour ce nombre de pages."
    : known.code === "SITE_GENERATION_WINDOW_ACTIVE" ? "Une création ou une refonte complète est disponible tous les 30 jours pour cet établissement."
    : known.code === "SITE_GENERATION_CREDITS_INSUFFICIENT" ? "Votre solde de crédits IA ne suffit pas pour le format choisi."
    : known.code === "SITE_AI_EDITS_EXHAUSTED" ? "Solde de crédits IA insuffisant. Les modifications manuelles restent disponibles."
    : known.code === "SITE_REBUILD_MODE_REQUIRED" ? "Utilisez l’option de refonte complète pour recréer le site."
    : known.code === "SITE_REFINEMENT_MODE_REQUIRED" ? "Choisissez le mode automatique pour réorganiser les sections ou modifier leur contenu."
    : known.code === "SITE_AI_PIPELINE_RECOVERY_REQUIRED" ? "Cette étape IA attend une vérification de son résultat. Reprenez la demande conservée sans la relancer."
    : "Cette opération Site Web n’a pas pu être effectuée." }, known.status);
}
export type SiteAccess = { accountId: string; actorId: string; canManageInfrastructure: boolean };
const creationPaths = new Set(["/api/sites/creation-plan","/api/sites/generate","/api/sites/refine","/api/sites/generation-journal",
  "/api/sites/drafts","/api/sites/delete","/api/sites/creation/logo","/api/sites/images","/api/sites/images/prepare","/api/sites/images/generate","/api/sites/media",
  "/api/sites/page-subscription","/api/sites/direct/news-widget","/api/sites/legal-profile","/api/sites/domains/lookup"]);
const publicationPaths = new Set(["/api/sites/direct","/api/sites/direct/resume","/api/sites/direct/verify"]);
export async function requireSiteAccess(request: Request, adminOnly = false): Promise<SiteAccess> {
  if (!isSiteAdminPilotConfigured() && (adminOnly || !siteProfessionalRolloutEnabled())) throw new SiteApiError("SITE_ACCESS_DENIED", 403);
  const current = await getCurrentInrcyAccountScope();
  if (!current) throw new SiteApiError("SITE_AUTH_REQUIRED", 401);
  const accountId = current.scope.activeAccount.id, actorId = current.user.id;
  if (request.headers.get("X-Inrcy-Account-Id") !== accountId) throw new SiteApiError("SITE_ACCOUNT_CHANGED", 409);
  const path = new URL(request.url).pathname;
  const pilot = await isSiteAdminPilotIdentityAllowed(accountId, actorId);
  const professionalRoute = path === "/api/sites/workspace-path" || path === "/api/sites/creation-access" || path === "/api/sites/wordpress" || path.startsWith("/api/sites/wordpress/")
    || professionalSiteCreationEnabled() && (creationPaths.has(path) || publicationPaths.has(path) && siteProfessionalPublicationEnabled()
      || path === "/api/sites/domains/suggest" && (await import("./siteProfessionalDomains")).siteProfessionalRegistrationEnabled()
      // Registration also serves order tracking. Its service separately gates new purchases.
      || (path === "/api/sites/direct/domains" || path === "/api/sites/direct/domains/registration")
        && (await import("./siteProfessionalDomains")).siteProfessionalDomainsEnabled());
  if (!pilot && (adminOnly || !professionalRoute || !await siteProfessionalAccess(accountId, actorId, request.signal))) throw new SiteApiError("SITE_ACCESS_DENIED", 403);
  const access = {accountId, actorId, canManageInfrastructure:pilot};
  if (!pilot && path === "/api/sites/domains/suggest") {
    // This guard is repeated by each brief read, including after the AI response.
    const { requireSiteDomainOwner, professionalPurchaseConfigured } = await import("./siteProfessionalDomains");
    await requireSiteDomainOwner(access, request.signal, true);
    if (!await professionalPurchaseConfigured()) throw new SiteApiError("SITE_ACCESS_DENIED", 403);
    await (await import("./siteWorkspacePath")).requireWorkspacePath(access, "create", request.signal);
  }
  if (request.method === "GET" && (path === "/api/sites/wordpress" || path.startsWith("/api/sites/wordpress/"))) {
    await (await import("./siteWorkspacePath")).requireWorkspacePath(access,"connect",request.signal);
  }
  return access;
}
export async function requireSiteMutation(request: Request, access: SiteAccess, scope?: "site_images"): Promise<Response | null> {
  let origin: URL;
  try { origin = new URL(request.headers.get("origin") || ""); } catch { throw new SiteApiError("SITE_ORIGIN_REJECTED", 403); }
  if (origin.origin !== new URL(request.url).origin || request.headers.get("sec-fetch-site") === "cross-site") throw new SiteApiError("SITE_ORIGIN_REJECTED", 403);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") throw new SiteApiError("SITE_INVALID_REQUEST", 415);
  const path = new URL(request.url).pathname;
  // An accepted WordPress change may still need reconciliation after reset.
  // Check the path at the start of other user writes, before any provider I/O.
  if ((path === "/api/sites/wordpress" || path.startsWith("/api/sites/wordpress/")) && !path.endsWith("/reconcile")) {
    await (await import("./siteWorkspacePath")).requireWorkspacePath(access,"connect",request.signal);
  }
  const identifier = `${access.actorId}:${access.accountId}`;
  if (scope === "site_images") return enforceRateLimit({ name: "site_image_mutation", identifier, limit: 100, window: "10 m", fallbackLimit: 80, failClosed: true });
  const generation = path === "/api/sites/generate" || path === "/api/sites/refine";
  return enforceRateLimit({ name: "site_connection_mutation", identifier, limit: 8, window: "1 m", fallbackLimit: 4,
    ...(generation && { code: "SITE_GENERATION_RATE_LIMITED" }) });
}
export async function readSiteBody(request: Request, maxBytes = 16_384): Promise<Record<string, unknown>> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > SITE_PROJECT_HTTP_MAX_BYTES) throw new SiteApiError("SITE_INVALID_REQUEST");
  const length = Number(request.headers.get("content-length"));
  if (Number.isFinite(length) && length > maxBytes) throw new SiteApiError("SITE_BODY_TOO_LARGE", 413);
  const reader = request.body?.getReader();
  if (!reader) throw new SiteApiError("SITE_INVALID_REQUEST");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) { void reader.cancel().catch(() => undefined); throw new SiteApiError("SITE_BODY_TOO_LARGE", 413); }
      chunks.push(value);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new SiteApiError("SITE_INVALID_REQUEST");
    return body;
  } catch (error) { if (error instanceof SiteApiError) throw error; throw new SiteApiError("SITE_INVALID_REQUEST"); }
  finally { reader.releaseLock(); }
}
export function siteVersion(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1) throw new SiteApiError("SITE_INVALID_REQUEST");
  return Number(value);
}
export function siteId(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(value)) throw new SiteApiError("SITE_INVALID_REQUEST");
  return value;
}
