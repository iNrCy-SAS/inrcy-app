import type { SiteApplyResult, SiteContentKind, SiteContentList, SiteWorkspaceTarget, SiteWordPressChange } from "@/lib/sites/workspaceContracts";
import type { InspectedSitePage } from "@/lib/sites/wordpressSiteActions";
import type { RankSuggestion } from "./WordPressSeoOptimization";
import { requestWordPressJson } from "./wordPressReads";
import { SiteConnectionRequestError, siteRequestErrorCode } from "./siteConnectionClient";
import { plainSiteText } from "./sitePreview";
import { wordPressSeoRequest } from "./wordPressSeoCopy";

export type Ref={kind:SiteContentKind;id:number;title:string;focus?:string};
export type Inspected=InspectedSitePage;
export type SitePlanContext={target:SiteWorkspaceTarget;accountId:string;signal:AbortSignal};
export type Proposal={source:Inspected} & (
  {type:"meta";suggestion:RankSuggestion} |
  {type:"copy";change:SiteWordPressChange; projection?:RankSuggestion["seoProjection"]}
);
const base="/api/sites/wordpress/";
const query=(context:SitePlanContext,params:Record<string,string>)=>new URLSearchParams({
  connectionId:context.target.connectionId,connectionVersion:String(context.target.connectionVersion),...params,
}).toString();
export const pageKey=({kind,id}:Pick<Ref,"kind"|"id">)=>kind+":"+id;
const fail=(code="SITE_INVALID_RESPONSE"):never=>{throw new SiteConnectionRequestError(code);};
const blocked=new Set(["SITE_ACCOUNT_CHANGED","SITE_ACCESS_DENIED","SITE_AUTH_REQUIRED","SITE_CONNECTION_CHANGED","SITE_NOT_CONNECTED","SITE_AUTH_FAILED","SITE_PREMIUM_REQUIRED"]);
export const isScopeError=(error:unknown)=>blocked.has(siteRequestErrorCode(error));
function check(context:SitePlanContext,result:{accountId:string}) {
  context.signal.throwIfAborted();
  if (result.accountId!==context.accountId) fail("SITE_ACCOUNT_CHANGED");
}

// Only walk collections on explicit request. An inaccessible collection,
// missing page, repeated ID or a pagination cap cannot imply full coverage.
export async function publishedInventory(context:SitePlanContext) {
  const refs=new Map<string,Ref>();
  let complete=true;
  for (const kind of ["pages","posts"] as const) {
    let count=0,total:number|null=null;
    for (let page=1; page<=100; page++) {
      try {
        const batch=await requestWordPressJson<SiteContentList>(base+"content?"+query(context,{kind,page:String(page),perPage:"10"}),context.accountId,context.signal);
        check(context,batch);
        if(batch.kind!==kind || batch.page!==page || !Array.isArray(batch.items) || batch.items.length>10) fail();
        if (total!=null && total!==batch.total) complete=false;
        total=batch.total;
        count+=batch.items.length;
        for (const item of batch.items) {
          if (item.status!=="publish") continue;
          if (!Number.isSafeInteger(item.id) || item.id<1 || refs.has(pageKey({kind,id:item.id}))) {complete=false;continue;}
          const ref={kind,id:item.id,title:plainSiteText(item.title)};
          refs.set(pageKey(ref),ref);
        }
        if (!batch.nextPage) {
          if (total!=null && count!==total || page===100 && (batch.items.length===10 && total===null || (batch.totalPages??0)>100)) complete=false;
          break;
        }
        if (batch.nextPage!==page+1 || page===100) {complete=false;break;}
      } catch(error) {
        if(context.signal.aborted || isScopeError(error)) throw error;
        complete=false;break;
      }
    }
  }
  return {refs:[...refs.values()],complete};
}

export async function inspectPage(context:SitePlanContext,ref:Ref):Promise<Inspected> {
  const result=await requestWordPressJson<{accountId:string;page:Inspected|null}>(base+"overview?"+query(context,{kind:ref.kind,id:String(ref.id)}),context.accountId,context.signal);
  check(context,result);
  const page=result.page;
  if (!page || pageKey(page)!==pageKey(ref) || !Array.isArray(page.issues) || !page.revision || !page.url) return fail();
  return {...page,title:plainSiteText(page.title)||ref.title};
}

type Outcome="verified"|"uncertain"|"refused"|"conflict";
export async function sendTechnical(context:SitePlanContext,pages:Inspected[],undo:boolean):Promise<Outcome[]> {
  const jobs=pages.map(({id,kind,structure})=>{
    if(!structure || (undo ? !structure.undo : !structure.changes.length)) return fail();
    return {id,kind,revision:structure.revision,...(undo ? {undo:structure.undo} : {keys:structure.changes.map(c=>c.key)})};
  });
  const result=await requestWordPressJson<{accountId:string;results:(Ref&{outcome:Outcome})[]}>(
    base+"overview",context.accountId,context.signal,"POST",{...context.target,confirm:true,jobs});
  check(context,result);
  return pages.map((row,i)=>{
    const item=result.results?.[i];
    return item && pageKey(row)===pageKey(item) && ["verified","conflict","refused"].includes(item.outcome) ? item.outcome : "uncertain";
  });
}

const fieldNames={SEO_TITLE:"title",SEO_DESCRIPTION:"description"} as const;
const fieldFor=(code:string)=>fieldNames[code as keyof typeof fieldNames];
export const canSuggest=(row:Inspected)=>!!(row.meta?.targets.length || row.editorial);
const targetFor=(context:SitePlanContext,row:Inspected)=>({...context.target,kind:row.kind,contentId:row.id,revision:row.revision});
const metaTarget=(context:SitePlanContext,row:Inspected)=>({...targetFor(context,row),seoRevision:row.meta?.revision,...(row.meta?.native?{provider:"native"}:{})});

export async function suggestPage(context:SitePlanContext,row:Inspected,locale:string,onProgress:(value:number)=>void,focus="",preferText=false):Promise<Proposal> {
  const meta=row.meta;
  if (meta?.targets.length && !(row.editorial && preferText)) {
    const result=await requestWordPressJson<RankSuggestion & {accountId:string}>(base+"rank-math",context.accountId,context.signal,"POST",{
      ...metaTarget(context,row),operation:"suggest",measured:true,expectedTargets:meta.targets,requestId:crypto.randomUUID(),locale,focus:focus.trim().slice(0,120),
    },false,onProgress);
    check(context,result);
    const projection=result.seoProjection;
    if (!projection || projection.before!==row.score || !Number.isInteger(projection.after) || projection.after>100 || projection.after<=projection.before
      || !projection.corrected?.length || !projection.corrected.every(code=>{
        const field=fieldFor(code);
        return meta.targets.some(target=>target===code) && field && typeof result[field]==="string" && result[field].trim() && result[field]!==meta[field];
      })) return fail();
    return {type:"meta",source:row,suggestion:result};
  }
  if (!row.editorial) return fail();
  const result=await requestWordPressJson<{accountId:string;change:SiteWordPressChange;seoProjection?:RankSuggestion["seoProjection"];replayed?:boolean}>(
    base+"proposals",context.accountId,context.signal,"POST",{...targetFor(context,row),mode:"ai",objective:"seo",locale,
      instruction:wordPressSeoRequest("[SEO:all] Améliore les points mesurables sans inventer de faits. "+row.issues.join(" "),focus)},false,onProgress);
  check(context,result);
  const {change,seoProjection:projection}=result;
  if (!change || change.status!=="proposed" || change.source!=="ai" || change.kind!==row.kind || change.contentId!==row.id || change.baseRevision!==row.revision
    || !change.changedFields.length || !change.changedFields.every(field=>typeof change.patch[field]==="string" && typeof change.before[field]==="string")
    || (!projection && !result.replayed) || projection && projection.after<=projection.before) return fail();
  return {type:"copy",source:row,change,projection};
}

export async function saveSuggestion(context:SitePlanContext,plan:Proposal,undo:boolean):Promise<Proposal> {
  const row=plan.source;
  if (plan.type==="meta") {
    const {suggestion}=plan;
    const patch=Object.fromEntries(suggestion.seoProjection.corrected.map(code=>[fieldFor(code),suggestion[fieldFor(code)]]));
    const result=await requestWordPressJson<{accountId:string;rankMath:NonNullable<Inspected["meta"]>}>(base+"rank-math",context.accountId,context.signal,"POST",{
      ...metaTarget(context,row),confirm:true,operation:undo?"undo":"apply",...(!undo?patch:{}),
    });
    check(context,result);
    const current=result.rankMath;
    if (!current?.revision || !row.meta || current.revision===row.meta.revision ||
        !undo && (current.title!==suggestion.title || current.description!==suggestion.description)) return fail("SITE_RECONCILIATION_REQUIRED");
    return {...plan,source:{...row,meta:{...row.meta,...current}}};
  }
  const expected=plan.change;
  const result=await requestWordPressJson<SiteApplyResult>(base+"changes/"+encodeURIComponent(expected.id)+(undo?"/restore":"/apply"),
    context.accountId,context.signal,"POST",{...context.target,version:expected.version,confirmPublished:true});
  check(context,result);
  const {change,document}=result;
  if (!change || !document || change.status!=="applied" || (undo ? change.restoredFromId!==expected.id : change.id!==expected.id)
    || pageKey(document)!==pageKey(row) || change.kind!==row.kind || change.contentId!==row.id
    || !expected.changedFields.every(field=>!document[field].rawTruncated && document[field].raw===(undo ? expected.before[field] : expected.patch[field])))
    return fail("SITE_RECONCILIATION_REQUIRED");
  return {...plan,change};
}
