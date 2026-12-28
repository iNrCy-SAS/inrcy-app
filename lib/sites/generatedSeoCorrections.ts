import type { SiteGeneratedPageId, SiteGeneratedProject } from "./generationContracts";
import { informativeImageAlt, readGeneratedSiteSeo, withGeneratedImageAlt, withGeneratedPageBodies, withGeneratedPageHeadings, withGeneratedPageSeo, type GeneratedSeoFindingCode } from "./generatedSiteSeo";
import { foldSeoText, isPlaceholderSeoHeading, seoHeadingSignature } from "./seoPageQuality";
import { staticSiteMetadata } from "./siteStaticRenderer";
import { isRelevantHeadingRepair } from "./wordpressHeadingRelevance";
import { textSentenceSegments } from "../textSegmentation";

export type SeoCorrectionField = "title" | "description" | "headings" | "imageAlt" | "content";
export type SeoCorrection = { field: SeoCorrectionField; values: string[] };

// Only whole, approved sentences qualify as a free description. Never clip a
// qualification, manufacture a promise or expose contact details in a snippet.
function sentences(text:string, language:string) {
  const clean=text.replace(/\s+/gu," ").trim();
  if (clean.length<=160) return [clean];
  try {
    const parts=Array.from(textSentenceSegments(clean, language),part=>part.segment.trim());
    return [parts[0],parts.slice(0,2).join(" ")].filter(Boolean);
  } catch { return []; }
}

/** Free, deterministic draft suggestion. Never save automatically. Re-audit
 * the rendered site so a fix cannot trade one issue for another elsewhere. */
export function suggestGeneratedSeoListing(project:SiteGeneratedProject, id:SiteGeneratedPageId,
  field:"title"|"description", code:GeneratedSeoFindingCode, options:{baseUrl?:string;indexable?:boolean}={}) {
  const before=readGeneratedSiteSeo(project,options).pages;
  const source=project.pages.find(item=>item.id===id), page=before.find(item=>item.id===id);
  const issue=page?.findings.find(item=>item.code===code);
  if (!source || !page || page.score===null || !issue || !["warning","fail"].includes(issue.status)) return null;
  const h1=page.h1[0]??source.title;
  const pair=(a:string,b:string)=>foldSeoText(a).includes(foldSeoText(b)) || foldSeoText(b).includes(foldSeoText(a)) ? "" : a+" — "+b;
  const titles=page.headingSections.map(index=>source.sections[index].title).filter(title=>page.headings.some(item=>item.text===title)
    && !page.headingConflicts?.some(item=>item.text===title)
    && !isPlaceholderSeoHeading(title) && page.headings.filter(item=>seoHeadingSignature(item.text)===seoHeadingSignature(title)).length===1);
  const candidates=field==="title"
    ? [h1,...titles.map(title=>pair(h1,title)),pair(h1,project.title),...titles]
    : source.sections.flatMap(section=>sentences(section.body,project.language));
  return selectGeneratedSeoListing(project,id,field,code,candidates,options);
}

// Use the same rendered-page checks for free suggestions and AI variants.
// The caller supplies one source of candidates only. A paid request never
// substitutes a free suggestion when the model fails to improve the page.
export function selectGeneratedSeoListing(project:SiteGeneratedProject,id:SiteGeneratedPageId,
  field:"title"|"description",code:GeneratedSeoFindingCode,candidates:string[],options:{baseUrl?:string;indexable?:boolean}={}) {
  const before=readGeneratedSiteSeo(project,options).pages;
  const page=before.find(item=>item.id===id);
  if (!page || page.score===null || !page.findings.some(item=>item.code===code && (item.status==="warning"||item.status==="fail"))) return null;
  const avoid=new Set(before.map(item=>foldSeoText(item[field].value)));
  const grade={unknown:-1,fail:0,warning:1,pass:2};
  let attempts=0;
  for (const value of new Set(candidates)) {
    if (!value || avoid.has(foldSeoText(value)) || isPlaceholderSeoHeading(value) || /@|https?:|www\.|(?:\d[\s()+.-]*){7}/iu.test(value)
      || (field==="title" ? [...value].length<25 || value.length>65 : [...value].length<70 || value.length>160)) continue;
    const next=withGeneratedPageSeo(project,id,{[field]:value});
    if (!next) continue;
    if (++attempts>3) break;
    const after=readGeneratedSiteSeo(next,options).pages;
    const updated=after.find(item=>item.id===id)!;
    if (updated.score===null || updated.score<=page.score || !updated.findings.some(item=>item.code===code && item.status==="pass")) continue;
    if (field==="title" && updated.findings.some(item=>item.code==="topicAlignment" && item.status==="warning" && item.target!=="headings")) continue;
    if (before.some(prior=>{
      const current=after.find(item=>item.id===prior.id)!;
      return (current.score??-1)<(prior.score??-1) || prior.findings.some(previous=>{
        const check=current.findings.find(item=>item.code===previous.code);
        return previous.weight>0 && (!check || grade[check.status]<grade[previous.status]);
      });
    })) continue;
    return {field,value,before:page.score,after:updated.score};
  }
  return null;
}

export function pageImageDescriptions(project: SiteGeneratedProject, id: SiteGeneratedPageId) {
  const page = readGeneratedSiteSeo(project).pages.find(p => p.id === id);
  const assets = [project.visuals?.hero, project.visuals?.logo, ...(project.visuals?.gallery ?? [])];
  const visible = new Set(page?.images.map(photo => photo.id));
  const images = new Map<string,string>();
  for (const asset of assets) if (asset && visible.has(asset.id) && informativeImageAlt(asset.alt)) images.set(asset.id, asset.alt);
  return [...images.entries()];
}

export function seoCorrectionSpec(project: SiteGeneratedProject, id: SiteGeneratedPageId, field: SeoCorrectionField) {
  const page = project.pages.find(item => item.id === id);
  if (!page) return null;
  switch (field) {
    case "title":
    case "description": {
      const current = staticSiteMetadata(project,id)[field];
      const avoid = project.pages.filter(item => item.id !== id).map(item => staticSiteMetadata(project,item.id)[field]);
      const visible=readGeneratedSiteSeo(project).pages.find(item=>item.id===id);
      const code=field==="title" ? "topicAlignment" : "descriptionAlignment";
      const issue=visible?.findings.find(item=>item.code===code && item.target===field && item.status==="warning");
      if (issue) {
        return {current:[current],avoid,max:field==="title"?65:160,listingAlignment:issue.code,alignment:issue.value,
          guidance:"Propose dans values trois variantes, par ordre de préférence, pour remplacer uniquement "+
            (field==="title"?"le titre SEO (25 à 65 caractères, distinct du H1). ":"la méta-description (70 à 160 caractères). ")+
            "Le texte actuel correspond trop peu aux paragraphes. Utilise dans chaque variante au moins deux termes significatifs tirés tels quels de sections.body. "+
            "Décris le sujet précis de cette page de façon naturelle, sans liste de mots-clés. Respecte les faits et la langue du site. Évite les doublons avec avoid."};
      }
      return {current:[current], avoid, max:field === "title" ? 65 : 160,
        guidance:(field === "title" ? "Rédige un seul titre SEO spécifique de 25 à 65 caractères." : "Rédige une seule méta-description claire et spécifique de 70 à 160 caractères.")
          +" Décris la page à partir du sujet et des faits présents dans les paragraphes. Ne reprends pas un métier ou un lieu non corroboré par le contenu."};
    }
    case "headings": {
      const visible=readGeneratedSiteSeo(project).pages.find(item=>item.id===id)!;
      const topic=visible.findings.find(item=>item.code==="topicAlignment");
      if (topic?.target==="headings" && visible.h1.length===1 && visible.findings.some(item=>item.code==="headingOrder" && item.status==="pass")) {
        return {current:visible.h1,indices:[],max:80,h1Only:true,alignment:topic.value,seoTitle:visible.title.value,
          guidance:"Seul le H1 manque de cohérence avec les paragraphes. Propose trois formulations alternatives du même H1, par ordre de préférence, dans values. "
            +"Chaque formulation doit exprimer le sujet concret de la page, avec au moins deux termes significatifs présents tels quels dans les paragraphes (sections.body), sans répétition artificielle. "
            +"Garde le sens et les chiffres du titre actuel, respecte les faits approuvés et la langue du site. Évite les titres vagues, les listes et les copies du surtitre ou des intertitres. 80 caractères maximum par formulation."};
      }
      // Some layouts use their hero label as a paragraph or omit a heading
      // when it is identical to H1. Do not send these unrelated fields.
      const indices=visible.headingSections;
      return {current:[visible.h1[0]??page.title,...indices.map(index=>page.sections[index].title)],indices,max:120,
        guidance:"Le premier élément est le titre principal (80 caractères maximum). "
          +(indices.length?"Les suivants correspondent dans cet ordre aux numéros de sections "+indices.map(index=>index+1).join(", ")+" (numérotation à partir de 1). ":"")
          +"Conserve chaque titre déjà clair et distinct. Corrige les titres génériques, dupliqués ou hors sujet à partir de leur paragraphe. N’ajoute aucun métier non attesté. Préserve les lieux et les chiffres."};
    }
    case "content": {
      const warnings=readGeneratedSiteSeo(project).pages.find(item=>item.id===id)?.findings
        .filter(item=>item.status==="warning"||item.status==="fail").map(item=>item.code)??[];
      return {current:page.sections.map(section=>section.body), max:1200,
        guidance:[
          "Préserve les données, nombres et paragraphes déjà pertinents, dans l’ordre. Ne crée aucun détail non attesté.",
          warnings.includes("wordCount")?"Développe le contenu à partir des informations fournies pour atteindre au moins 100 mots utiles au total.":"",
          warnings.includes("textRepetition")?"Allège les répétitions en gardant la première occurrence utile de chaque terme.":"",
          warnings.includes("paragraphDuplication")||warnings.includes("duplicateContent")?"Distingue les passages dupliqués selon la fonction précise de chaque section et de cette page. De simples changements de ponctuation ne suffisent pas.":"",
        ].filter(Boolean).join(" ")};
    }
    case "imageAlt":
      return {current:pageImageDescriptions(project,id).map(([,alt])=>alt), max:200,
        guidance:"Clarifie chaque texte alternatif existant dans son ordre. Ne déduis aucun détail visuel supplémentaire. Ni mots-clés ajoutés ni publicité."};
  }
}

// Check each candidate on the actual rendering before checkpointing. If none
// works, the existing pipeline can use its one repair attempt. Only the chosen
// H1 is ever returned to the draft, with the normal final whole-site checks.
export function selectGeneratedSeoH1(project:SiteGeneratedProject,id:SiteGeneratedPageId,candidates:string[]) {
  const before=readGeneratedSiteSeo(project).pages.find(page=>page.id===id);
  if (!before || before.score===null || !before.findings.some(item=>item.code==="topicAlignment" && item.target==="headings")) return null;
  const grade={unknown:-1,fail:0,warning:1,pass:2};
  const taken=new Set([...before.headings.map(heading=>heading.text),
    ...project.pages.find(page=>page.id===id)!.sections.map(section=>section.title)].map(seoHeadingSignature));
  for (const candidate of candidates) {
    if (taken.has(seoHeadingSignature(candidate)) || isPlaceholderSeoHeading(candidate)) continue;
    const updated=applyGeneratedSeoCorrection(project,id,{field:"headings",values:[candidate]});
    if (!updated) continue;
    const after=readGeneratedSiteSeo(updated).pages.find(page=>page.id===id);
    if (!after || after.score===null || after.score<=before.score || after.h1.length!==1 ||
        foldSeoText(after.h1[0])!==foldSeoText(candidate) ||
        !after.findings.some(item=>item.code==="topicAlignment" && item.status==="pass")) continue;
    if (before.findings.every(item=>!item.weight || after.findings.some(next=>next.code===item.code && grade[next.status]>=grade[item.status]))) return candidate;
  }
  return null;
}

// Recompute targets from the verified draft. The model never chooses a page,
// a section index, an asset ID, a link, or a publication setting.
export function applyGeneratedSeoCorrection(project:SiteGeneratedProject, id:SiteGeneratedPageId, patch:SeoCorrection) {
  if (!patch || Object.keys(patch).some(key=>key!=="field" && key!=="values")) return null;
  const {field,values}=patch;
  const spec=seoCorrectionSpec(project,id,field);
  if (!spec || !Array.isArray(values) || !values.length || values.length !== spec.current.length ||
      values.some(v=>typeof v!=="string" || !v.trim() || v !== v.trim() || /[<>\p{C}]/u.test(v) || v.length>spec.max)) return null;
  if (field==="description" || field==="title") return withGeneratedPageSeo(project,id,{[field]:values[0]});
  // Keep the factual tokens on the same section or asset. A provider may
  // clarify wording, never remove a price, date or existing address.
  const facts=(value:string):string[]=>value.match(/https?:\/\/\S+|[^\s@]+@[^\s@]+|\p{N}+(?:[.,]\p{N}+)*/gu)??[];
  if (spec.current.some((text,index)=>{
    const remaining=facts(values[index]);
    return facts(text).some(fact=>{
      const position=remaining.indexOf(fact);
      if (position<0) return true;
      remaining.splice(position,1);
      return false;
    });
  })) return null;
  if (field==="headings") {
    if (!spec.indices) return null;
    const indices=spec.indices;
    const sections=values.slice(1).flatMap((title,index)=>title!==spec.current[index+1]?[{index:indices[index],title}]:[]);
    const result=withGeneratedPageHeadings(project,id,{...(values[0]!==spec.current[0]?{h1:values[0]}:{}),...(sections.length?{sections}:{})});
    const previous=readGeneratedSiteSeo(project).pages.find(item=>item.id===id)!;
    const conflicts=previous.headingConflicts;
    if (!result || !conflicts?.length) return result;
    const next=readGeneratedSiteSeo(result).pages.find(item=>item.id===id)!;
    return conflicts.every(issue=>{
      const heading=next.headings[issue.index];
      return heading?.level===issue.level && isRelevantHeadingRepair({
        ...issue,support:[...issue.support,previous.title.value,...previous.h1],
      },heading.text);
    })?result:null;
  }
  if (field==="content") {
    const result=withGeneratedPageBodies(project,id,values);
    const conflicts=readGeneratedSiteSeo(project).pages.find(item=>item.id===id)?.headingConflicts;
    if (!result || !conflicts?.length) return result;
    const next=readGeneratedSiteSeo(result).pages.find(item=>item.id===id)!;
    // Editing prose alone must not "resolve" an unrelated headline by
    // introducing the very activity that had no evidence on this page.
    return conflicts.every(issue=>next.headingConflicts?.some(other=>other.index===issue.index))?result:null;
  }
  if (!values.every(informativeImageAlt)) return null;
  let result:SiteGeneratedProject|null=project;
  for(const [index,[assetId]] of pageImageDescriptions(project,id).entries()) {
    result=withGeneratedImageAlt(result,assetId,values[index]);
    if(!result)return null;
  }
  return result;
}
