import "server-only";
import { SiteApiError } from "./access";
import { withWordPressRestSession, type WordPressRestSession } from "./wordpress";
import { readWordPressContentInSession, type WordPressContentRef } from "./wordpressContent";
import { rankMathSeoTargets, seoFields } from "./wordpressRankMathTargets";
import { auditWordPressSeo } from "./wordpressSeo";
import { readWordPressSeoPage } from "./wordpressSeoInspection";
import { isPlaceholderSeoHeading, seoHeadingSignature } from "./seoPageQuality";
import type { WordPressPublicSeoSnapshot } from "./wordpressPreview";
import { normalizedText } from "./wordpressPreviewText";
import { siteContentId, siteContentKind, siteRevision, type SiteWorkspaceContext } from "./workspaceAccess";

type Correction = {key:string; type:"heading"|"alt"|"link"; label:string; before:string; after:string};
type Structure = {revision:string; undo:string|null; changes:Correction[]};
type Job = WordPressContentRef & {revision:string; keys?:string[]; undo?:string};
const hash = /^[a-f0-9]{64}$/u;
const key = /^(heading|alt|link):(?:0|[1-9]\d?)$/u;
const record = (input:unknown):Record<string,unknown> => input && typeof input === "object" && !Array.isArray(input) ? input as Record<string,unknown> : {};
const text = (value:unknown,max:number): value is string => typeof value==="string" && Array.from(value).length<=max && !/[\u0000-\u0008\u000b-\u001f\u007f]/u.test(value);
const pathFor = ({kind,id}:WordPressContentRef) => "inrcy-site/v1/"+kind+"/"+id+"/structure";

export function parseStructure(input:unknown,session:Pick<WordPressRestSession,"containsSecret"|"siteUrl">):Structure|null {
  const item=record(input);
  if (item.version!==1 || typeof item.revision!=="string" || !hash.test(item.revision)
    || item.undo!=null && (typeof item.undo!=="string" || !hash.test(item.undo)) || !Array.isArray(item.changes) || item.changes.length>100) return null;
  const changes:Correction[]=[];
  for (const raw of item.changes) {
    const {key:id,type,label,before,after}=record(raw);
    if (typeof id!=="string" || !key.test(id) || id.split(":")[0]!==type || changes.some(c=>c.key===id)
      || !text(label,160) || !text(before,2048) || !text(after,2048) || !after.trim() || before===after
      || [label,before,after].some(v=>session.containsSecret(v))) return null;
    if (type==="heading") {
      if (!/^h[3-6]$/u.test(before) || !/^h[2-5]$/u.test(after) || after>=before) return null;
    } else if (type==="alt") {
      if (before!=="" || !text(after,500)) return null;
    } else if (type==="link") {
      try {
        const url=new URL(after),site=new URL(session.siteUrl);
        if (url.origin!==site.origin || !url.pathname.startsWith(site.pathname.replace(/\/?$/u,"/")) || url.username || url.password || url.search || url.hash
          || after!==before.replace(/^http:\/\//u,"https://")) return null;
      } catch {return null;}
    } else return null;
    changes.push({key:id,type,label,before,after});
  }
  return {revision:item.revision,undo:item.undo??null,changes};
}

// The plugin sees only the source document. The public theme may supply an
// intervening H2, insert a second occurrence or omit a widget altogether.
// Match only unambiguous labels and repair a real gap with its descendants.
function relevantCorrections(changes:Correction[],page:WordPressPublicSeoSnapshot,audit:ReturnType<typeof auditWordPressSeo>) {
  const candidates=changes.filter(c=>c.type==="heading");
  if (!candidates.length) return changes;
  const headings=page.headings;
  const actionable=audit.findings.some(f=>f.code==="SEO_HEADING_ORDER" && (f.status==="warning"||f.status==="fail"));
  if (!actionable || !page.content || page.content.truncated || headings.length>=500)
    return changes.filter(c=>c.type!=="heading");

  const labels=headings.map(h=>"h"+h.level+"|"+normalizedText(h.text));
  const matches=new Map<number,Correction|null>();
  for (const candidate of candidates) {
    const label=candidate.before+"|"+normalizedText(candidate.label);
    const index=labels.indexOf(label);
    if (index>=0 && labels.lastIndexOf(label)===index) matches.set(index,matches.has(index)?null:candidate);
  }
  const reserved=new Set(headings.map(h=>h.level+"|"+seoHeadingSignature(h.text)));
  const accepted=new Set<string>();
  for (let i=0;i<headings.length;i++) {
    const previous=headings[i-1]?.level??1;
    const first=headings[i].level;
    if (first<=previous+1 || !matches.get(i)) continue;
    const ancestors=[{level:previous,projected:previous}];
    const group:Correction[]=[];
    const titles=new Set<string>();
    let last=previous,valid=true,j=i;
    for (;j<headings.length && headings[j].level>previous+1;j++) {
      const {level,text:label}=headings[j];
      while (ancestors[ancestors.length-1].level>=level) ancestors.pop();
      const expected=ancestors[ancestors.length-1].projected+1;
      const change=matches.get(j);
      let projected=level;
      const signature=seoHeadingSignature(label),title=expected+"|"+signature;
      if (change && change.after==="h"+expected && signature && !isPlaceholderSeoHeading(label)
        && (expected>3 || !reserved.has(title) && !titles.has(title))) {
        projected=expected;
        group.push(change);
        titles.add(title);
      }
      // Do not move an unresolved gap onto a protected child. A correction
      // must close the original jump without increasing any later jump.
      if ((j===i && projected===level) || projected-last>Math.max(1,level-(headings[j-1]?.level??1))) {
        valid=false;
        break;
      }
      last=projected;
      ancestors.push({level,projected});
    }
    if (valid) {
      group.forEach(c=>accepted.add(c.key));
      titles.forEach(t=>reserved.add(t));
      i=j-1;
    }
  }
  return changes.filter(c=>c.type!=="heading" || accepted.has(c.key));
}

export async function inspectSitePage(context:SiteWorkspaceContext,ref:WordPressContentRef,signal:AbortSignal) {
  return withWordPressRestSession(context.credentials,{signal,interactiveRead:true,knownApiStyle:context.connection.snapshot.apiStyle},async session=>{
    const doc=await readWordPressContentInSession(session,ref);
    if (doc.status!=="publish" || doc.redacted || !doc.url) return null;
    const writable=doc.permissions.publish===true;
    const [page,companion]=await Promise.all([
      readWordPressSeoPage(doc,signal),
      writable ? session.get(pathFor(ref)).catch(()=>null) : null,
    ]);
    signal.throwIfAborted();
    const structure=companion?.status===200 ? parseStructure(companion.data,session) : null;
    const audit=auditWordPressSeo(doc,page);
    const publicOk=page?.status===200 && page.finalUrl===doc.url;
    const active=seoFields(doc);
    const targets=rankMathSeoTargets(doc,audit);
    const issues=audit.findings.filter(f=>f.status==="warning"||f.status==="fail");
    const links=new Set<string>();
    const origin=new URL(context.siteUrl).origin;
    if (publicOk) for (const {href} of page.links) {
      try {
        const url=new URL(href);
        if (url.origin!==origin || url.username || url.password || url.href.length>2048 || session.containsSecret(href))continue;
        const params=new URLSearchParams();
        for(const [name,value] of url.searchParams) {
          if (/^(p|page_id)$/u.test(name) && /^[1-9]\d{0,14}$/u.test(value)) params.set(name,value);
          else if (!/^(utm_\w+|gclid|fbclid)$/iu.test(name)) params.set("dynamic","1");
        }
        if(!params.has("dynamic")) links.add(url.origin+url.pathname+(params.size?"?"+params.toString():""));
      } catch { /* email, phone and non-URLs */ }
    }
    const clean=(value:string|undefined|null,max:number)=>session.redact(value?.slice(0,max)??"");
    return {...ref,title:doc.title.rendered,url:doc.url,revision:doc.revision,
      score:publicOk ? audit.score : null, issues:issues.map(f=>f.code),
      structure:structure && {...structure,changes:publicOk?relevantCorrections(structure.changes,page,audit):[]},
      access:!writable?"read":companion?.status===404?"install":!structure?"unavailable":"ready",
      ...(publicOk?{description:clean(page.description,600),seoTitle:clean(page.title,350),
        text:clean(page.content?.text,9000),links:[...links].slice(0,300),
        incomplete:!!page.content?.truncated || links.size>300 || page.links.length>=1000}:{}),
      meta:active&&writable ? {native:!doc.rankMath,revision:active.revision,title:active.title,description:active.description,targets} : null,
      editorial:writable && publicOk && audit.score!==null && issues.some(f=>f.action?.kind==="ai" && f.action.instruction && f.action.automatic!==false
        && !(active && ["SEO_TITLE","SEO_DESCRIPTION"].includes(f.code))),
    };
  });
}
export type InspectedSitePage = NonNullable<Awaited<ReturnType<typeof inspectSitePage>>>;

export function parseStructureJobs(body:Record<string,unknown>):Job[] {
  if (body.confirm!==true) throw new SiteApiError("SITE_PUBLISHED_CONFIRMATION_REQUIRED",409);
  const invalid=()=>new SiteApiError("SITE_INVALID_REQUEST");
  if (Object.keys(body).some(k=>!["connectionId","connectionVersion","jobs","confirm"].includes(k))
    || !Array.isArray(body.jobs) || body.jobs.length<1 || body.jobs.length>4) throw invalid();
  const ids=new Set<number>();
  return body.jobs.map(value=>{
    const job=record(value);
    const kind=siteContentKind(job.kind),id=siteContentId(job.id),revision=siteRevision(job.revision);
    if (ids.has(id) || Object.keys(job).length!==4) throw invalid();
    ids.add(id);
    if (job.undo!==undefined) return {kind,id,revision,undo:siteRevision(job.undo)};
    if (!Array.isArray(job.keys) || !job.keys.length || job.keys.length>100 || job.keys.some(k=>typeof k!=="string" || !key.test(k))
      || job.keys.length!==new Set(job.keys).size) throw invalid();
    return {kind,id,revision,keys:job.keys};
  });
}

// Never forward arbitrary content or URLs. The companion recomputes the allowed
// changes against the locked post. Lost write responses are never retried.
export async function writeStructure(context:SiteWorkspaceContext,job:Job,signal:AbortSignal,guard:()=>Promise<void>) {
  const path=pathFor(job);
  const result=await withWordPressRestSession(context.credentials,{signal},async session=>{
    const before=await session.get(path);
    const state=before.status===200 && parseStructure(before.data,session);
    if (!state || state.revision!==job.revision || (job.undo ? job.undo!==state.undo : !job.keys?.every(k=>state.changes.some(c=>c.key===k))))
      return "conflict" as const;
    if (job.keys?.some(k=>k.startsWith("heading:"))) {
      // A template change does not necessarily change the plugin revision.
      // Recheck the requested subset, never silently widen or trim it.
      const doc=await readWordPressContentInSession(session,{id:job.id,kind:job.kind});
      if (doc.status!=="publish" || doc.redacted || !doc.url || doc.permissions.publish!==true) return "refused" as const;
      const page=await readWordPressSeoPage(doc,signal);
      if (page?.status!==200 || page.finalUrl!==doc.url) return "conflict" as const;
      const audit=auditWordPressSeo(doc,page);
      const selected=relevantCorrections(state.changes,page,audit).filter(c=>job.keys?.includes(c.key));
      if (selected.length!==job.keys.length || relevantCorrections(selected,page,audit).length!==selected.length) return "conflict" as const;
    }
    try {await guard();} catch (error) {return {error};}
    signal.throwIfAborted();
    try {
      const response=await session.post(path,job.undo ? {revision:job.revision,undo:job.undo} : {revision:job.revision,keys:job.keys});
      if (response.status===409) return "conflict" as const;
      if ([400,401,403,404,422].includes(response.status)) return "refused" as const;
      const data=record(response.data),applied=data.applied;
      if (response.status!==200 || data.version!==1 || typeof data.revision!=="string" || !hash.test(data.revision)
        || data.revision===job.revision || !Array.isArray(applied) || !applied.length || applied.length>100
        || new Set(applied).size!==applied.length || !applied.every(k=>typeof k==="string" && key.test(k))
        || job.undo && data.undo!=null
        || job.keys && (applied.length!==job.keys.length || !job.keys.every(k=>applied.includes(k))
          || typeof data.undo!=="string" || !hash.test(data.undo))) return "uncertain" as const;
      const readback=await session.get(path);
      const verified=readback.status===200 && parseStructure(readback.data,session);
      if (!verified || verified.revision!==data.revision || (job.keys ? verified.undo!==data.undo : verified.undo!==null)) return "uncertain" as const;
      return "verified" as const;
    } catch {return "uncertain" as const;}
  });
  if (typeof result==="object") throw result.error;
  return result;
}
