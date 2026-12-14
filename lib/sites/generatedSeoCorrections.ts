import type { SiteGeneratedPageId, SiteGeneratedProject } from "./generationContracts";
import { auditGeneratedSiteSeo, withGeneratedImageAlt, withGeneratedPageHeadings, withGeneratedPageSeo } from "./generatedSiteSeo";
import { parseGeneratedSite } from "./generatedProject";

export type SeoCorrectionField = "title" | "description" | "headings" | "imageAlt" | "content";
export type SeoCorrection = { field: SeoCorrectionField; values: string[] };

export function pageImageDescriptions(project: SiteGeneratedProject, id: SiteGeneratedPageId) {
  const page = auditGeneratedSiteSeo(project).pages.find(p => p.id === id);
  const assets = [project.visuals?.hero, project.visuals?.logo, ...(project.visuals?.gallery ?? [])];
  const visible = new Set(page?.images.map(photo => photo.id));
  const images = new Map<string,string>();
  for (const asset of assets) if (asset && visible.has(asset.id) && asset.alt.trim()) images.set(asset.id, asset.alt);
  return [...images.entries()];
}

export function seoCorrectionSpec(project: SiteGeneratedProject, id: SiteGeneratedPageId, field: SeoCorrectionField) {
  const page = project.pages.find(item => item.id === id);
  if (!page) return null;
  switch (field) {
    case "title":
    case "description": {
      const current = project.seo?.pages.find(item => item.id === id)?.[field] ?? "";
      const avoid = project.seo?.pages.filter(item => item.id !== id).map(item => item[field]) ?? [];
      return {current:[current], avoid, max:field === "title" ? 65 : 160,
        guidance:field === "title" ? "Rédige un seul titre SEO spécifique de 25 à 65 caractères." : "Rédige une seule méta-description claire et spécifique de 70 à 160 caractères."};
    }
    case "headings":
      return {current:[page.title,...page.sections.map(section=>section.title)], max:80,
        guidance:"Clarifie le titre principal puis chaque intertitre dans l’ordre. Utilise des titres distincts et fidèles à leur section."};
    case "content":
      return {current:page.sections.map(section=>section.body), max:1200,
        guidance:"Développe chaque paragraphe dans son ordre initial pour obtenir au moins 100 mots utiles au total. Ne crée aucun détail non attesté. Respecte le sens de chaque section."};
    case "imageAlt":
      return {current:pageImageDescriptions(project,id).map(([,alt])=>alt), max:200,
        guidance:"Clarifie chaque texte alternatif existant dans son ordre. Ne déduis aucun détail visuel supplémentaire. Ni mots-clés ajoutés ni publicité."};
  }
}

// Recompute targets from the verified draft. The model never chooses a page,
// a section index, an asset ID, a link, or a publication setting.
export function applyGeneratedSeoCorrection(project:SiteGeneratedProject, id:SiteGeneratedPageId, patch:SeoCorrection) {
  const {field,values}=patch;
  const spec=seoCorrectionSpec(project,id,field);
  if (!spec || !values.length || values.length !== spec.current.length ||
      values.some(v=>!v.trim() || v !== v.trim() || /[<>\p{C}]/u.test(v) || v.length>spec.max)) return null;
  if (field==="description" || field==="title") return withGeneratedPageSeo(project,id,{[field]:values[0]});
  if (field==="headings") return withGeneratedPageHeadings(project,id,{h1:values[0],sections:values.slice(1).map((title,index)=>({index,title}))});
  if (field==="content") {
    const pages=project.pages.map(page=>page.id!==id?page:{...page,sections:page.sections.map((section,i)=>({...section,body:values[i]}))});
    return parseGeneratedSite({...project,pages});
  }
  let result:SiteGeneratedProject|null=project;
  for(const [index,[assetId]] of pageImageDescriptions(project,id).entries()) {
    result=withGeneratedImageAlt(result,assetId,values[index]);
    if(!result)return null;
  }
  return result;
}
