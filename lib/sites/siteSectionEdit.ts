import type {SiteBlockTarget, SiteGeneratedProject, SiteGeneratedSection} from "./generationContracts";

export type SiteSectionEdit = "up" | "down" | "remove" | {title:string;body:string};

// The renderer addresses sections by index. Apply exactly the same splice to
// each layout track, including on historical projects without a design system.
export function editSiteSection(project:SiteGeneratedProject,target:Pick<SiteBlockTarget,"pageId"|"sectionIndex">,operation:SiteSectionEdit):SiteGeneratedProject|null {
  const page=project.pages.find(item=>item.id===target.pageId);
  const index=target.sectionIndex;
  if(!page || !Number.isInteger(index) || !page.sections[index]) return null;
  const art=project.artDirection;
  const count=page.sections.length;
  if(art) {
    const plan=art.sections[project.pages.indexOf(page)];
    if(!plan || plan.pageId!==page.id || plan.layouts.length!==count
      || ("density" in plan && (plan.density.length!==count || plan.media.length!==count))) return null;
  }
  const fixed=(item:SiteGeneratedSection)=>item.type==="hero" || item.type==="contact";
  if(typeof operation==="object") {
    if(!operation || count>=6 || typeof operation.title!=="string" || typeof operation.body!=="string"
      || !operation.title.trim() || !operation.body.trim() || operation.title.length>120 || operation.body.length>1200
      || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(operation.title+operation.body)) return null;
  } else {
    if(!["up","down","remove"].includes(operation) || fixed(page.sections[index]))return null;
    if(operation==="remove") {
      if(count<=(art?.version===2?2:3))return null;
    } else {
      const other=page.sections[index+(operation==="up"?-1:1)];
      if(!other || fixed(other))return null;
    }
  }
  function apply<T>(track:T[],addition:T):T[] {
    const next=[...track];
    if(typeof operation==="object")next.splice(index+1,0,addition);
    else {
      const [moved]=next.splice(index,1);
      if(operation!=="remove")next.splice(index+(operation==="up"?-1:1),0,moved);
    }
    return next;
  }
  const addition:SiteGeneratedSection={type:"story",title:typeof operation==="object"?operation.title.trim():"",body:typeof operation==="object"?operation.body.trim():"",items:[],cta:null};
  const pages=project.pages.map(item=>item!==page ? item : {...page,sections:apply(page.sections,addition)});
  if(!art)return {...project,pages};
  if(art.version===1)return {...project,pages,artDirection:{...art,sections:art.sections.map(p=>p.pageId!==page.id?p:{...p,layouts:apply(p.layouts,"statement" as const)})}};
  const density=addition.body.length>650 ? "detailed" as const : "balanced" as const;
  return {...project,pages,artDirection:{...art,sections:art.sections.map(p=>p.pageId!==page.id?p:{...p,layouts:apply(p.layouts,"statement" as const),density:apply(p.density,density),media:apply(p.media,"none" as const)})}};
}
