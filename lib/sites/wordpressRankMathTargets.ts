import type { SiteWordPressDocument, SiteWordPressSeoAudit } from "./workspaceContracts";

const fields = { SEO_TITLE: "title", SEO_DESCRIPTION: "description" } as const;
export type RankMathSeoTarget = keyof typeof fields;

const canonical = (value: string) => value.normalize("NFC").replace(/\s+/gu, " ").trim();

export function seoFields(document: SiteWordPressDocument) {
  return document.rankMath ?? document.nativeSeo;
}

/** Companion can replace WordPress's single document title. Only create a
 * description when the theme hasn't already supplied one, or edit our own
 * when we can see the exact current text in the public HTML. */
export function nativeSeoFieldAllowed(document: SiteWordPressDocument, audit: SiteWordPressSeoAudit, field: "title" | "description") {
  if (!document.nativeSeo || document.rankMath || document.status !== "publish" || !document.url || document.redacted
    || document.permissions?.publish !== true || audit.contentRevision !== document.revision
    || !audit.publicPage?.checked || audit.publicPage.status !== 200 || audit.publicPage.url !== document.url) return false;
  if (field === "title" && !document.nativeSeo.titleSupported) return false;
  const current = document.nativeSeo[field], observed = audit.metrics?.[field];
  const count = audit.metrics?.headCounts?.[field];
  if (!observed?.confirmed || observed.source !== "public-html-head" || count !== 0 && count !== 1) return false;
  if (current) return count === 1 && canonical(current) === canonical(observed.value ?? "");
  return field === "title" ? count === 1 : count === 0;
}

/** Repeated on the server against freshly read WordPress and public data.
 * A manual override is possible for an automatic blank field. Existing
 * templates and values contradicted by the public HTML stay untouched. */
export function rankMathSeoTargets(document: SiteWordPressDocument, audit: SiteWordPressSeoAudit): RankMathSeoTarget[] {
  const active = seoFields(document);
  const { publicPage, metrics } = audit;
  if (!active || document.redacted || document.status !== "publish" || !document.url || document.permissions?.publish !== true
    || !publicPage?.checked || publicPage.status !== 200 || publicPage.url !== document.url
    || audit.contentRevision !== document.revision || !Number.isInteger(audit.score) || audit.score === 100) return [];
  const targets: RankMathSeoTarget[] = [];
  for (const code of ["SEO_TITLE", "SEO_DESCRIPTION"] as const) {
    const field = fields[code];
    if (document.nativeSeo && !nativeSeoFieldAllowed(document, audit, field)) continue;
    const value = active[field];
    const count = metrics?.headCounts?.[field];
    const observed = metrics?.[field];
    if (!observed?.confirmed || observed.source !== "public-html-head" || count !== 0 && count !== 1
      || !audit.findings.some(f => f.code === code && (f.status === "warning" || f.status === "fail"))
      || /%[^%]+%|[<>{}[\]]/u.test(value)
      || value.trim() && canonical(value) !== canonical(observed.value ?? "")) continue;
    targets.push(code);
  }
  return targets;
}
