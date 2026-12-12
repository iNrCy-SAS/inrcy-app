import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { SiteGeneratedProject } from "./generationContracts";
import { parseSiteImportSource, type SiteImportFacts, type SiteImportSource } from "./siteImportProvenanceContracts";
import { SiteApiError } from "./access";

const sha = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
function signature(source: Omit<SiteImportSource, "signature">): string {
  const secret = process.env.INRCY_CREDENTIALS_SECRET;
  if (!secret || secret.length < 24) throw new SiteApiError("SITE_UNAVAILABLE", 503);
  return createHmac("sha256", secret).update(JSON.stringify(["inrcy-approved-site-import:v1", source.accountId,
    source.sourceHash, source.projectId, source.approvedAt, source.factsHash])).digest("hex");
}
export function siteImportProjectFacts(project: SiteGeneratedProject): SiteImportFacts {
  return { title: project.title, tagline: project.tagline, language: project.language,
    pages: project.pages.map(page => ({ id: page.id, title: page.title, sections: page.sections.map(section => ({ title: section.title, body: section.body, items: [...section.items] })) })),
    contact: { ...project.contact } };
}
/** Called only after server extraction + parseSiteImportMapping has required the exact acknowledgements. */
export function attestSiteImport(project: SiteGeneratedProject, accountId: string, sourceHash: string): SiteGeneratedProject {
  const facts = siteImportProjectFacts(project);
  const source = { version: 1 as const, accountId, sourceHash, projectId: project.id, approvedAt: new Date().toISOString(), facts, factsHash: sha(JSON.stringify(facts)) };
  const proof = parseSiteImportSource({ ...source, signature: signature(source) });
  if (!proof) throw new SiteApiError("SITE_CONTENT_TOO_LARGE", 413);
  return { ...project, importSource: proof };
}
/** Returns the immutable original facts, never facts inferred from the current AI-written copy. */
export function verifySiteImport(project: SiteGeneratedProject, accountId: string): SiteImportSource {
  const source = parseSiteImportSource(project.importSource);
  if (!source || source.accountId !== accountId || source.projectId !== project.id || sha(JSON.stringify(source.facts)) !== source.factsHash
    || project.contact.email !== source.facts.contact.email || project.contact.phone !== source.facts.contact.phone) throw new SiteApiError("SITE_IMPORT_REFINEMENT_UNAVAILABLE", 409);
  const expected = signature(source);
  if (!timingSafeEqual(Buffer.from(source.signature, "hex"), Buffer.from(expected, "hex"))) throw new SiteApiError("SITE_IMPORT_REFINEMENT_UNAVAILABLE", 409);
  return source;
}
/** Public contacts stay outside the model even when they appeared in an imported paragraph. */
function modelText(text: string): string {
  return text.replace(/[^\s<>@]+@[^\s<>@]+\.[\p{L}]{2,}/gu, "")
    .replace(/\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S+/giu, "")
    .replace(/(?:\+?\d[\s().-]*){7,}/gu, "").replace(/[ \t]+/gu, " ").trim();
}
export function siteImportModelFacts(facts: SiteImportFacts): Omit<SiteImportFacts, "contact"> {
  return { title: modelText(facts.title), tagline: modelText(facts.tagline), language: facts.language,
    pages: facts.pages.map(page => ({ id: page.id, title: modelText(page.title), sections: page.sections.map(section => ({ title: modelText(section.title), body: modelText(section.body), items: section.items.map(modelText) })) })) };
}
export function siteImportModelReference(project: SiteGeneratedProject) {
  return { title: modelText(project.title), tagline: modelText(project.tagline), language: project.language, tone: project.tone,
    design: project.design, ...(project.artDirection ? { artDirection: project.artDirection } : {}), palette: project.palette,
    pages: project.pages.map(page => ({ id: page.id, title: modelText(page.title), sections: page.sections.map(section => ({ ...section,
      title: modelText(section.title), body: modelText(section.body), items: section.items.map(modelText),
      cta: section.cta ? { action: section.cta.action, label: modelText(section.cta.label) } : null })) })),
    ...(project.seo ? { seo: { pages: project.seo.pages.map(page => ({ id: page.id, title: modelText(page.title), description: modelText(page.description) })) } } : {}) };
}
