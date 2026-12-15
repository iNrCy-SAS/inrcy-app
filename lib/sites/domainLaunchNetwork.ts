import "server-only";
import { Resolver } from "node:dns/promises";
import { domainHash, type DomainLaunchReceipt, type DomainLaunchScope } from "./domainLaunchState";
import { requestPublicHttpsJson, requestPublicHttpsText } from "./remoteHttp";
import type { SiteGeneratedProject } from "./generationContracts";
import { SiteDomainLaunchError } from "./domainLaunchContracts";
import type { DomainRoutingPlan } from "./ovhDomainRouting";

/** Bounded DNS-only ownership proof. A successful offer lookup is never considered here. */
export async function resolveDomainOwnership(name: string,value: string,signal: AbortSignal): Promise<boolean> {
  signal.throwIfAborted(); const resolver=new Resolver({timeout:3000,tries:1}),abort=()=>resolver.cancel();signal.addEventListener("abort",abort,{once:true});
  try {const records=await resolver.resolveTxt(name);signal.throwIfAborted();return records.length<=64&&records.some(record=>record.join("")===value);}catch{return false;}finally{signal.removeEventListener("abort",abort);}
}
export async function resolveDomainRouting(plan:DomainRoutingPlan,signal:AbortSignal):Promise<boolean>{
  signal.throwIfAborted();const resolver=new Resolver({timeout:3000,tries:1}),abort=()=>resolver.cancel();signal.addEventListener("abort",abort,{once:true});
  // An absent AAAA is permitted. A resolver failure is not proof of absence.
  try{const[v4,v6]=await Promise.all([resolver.resolve4(plan.target.domain),resolver.resolve6(plan.target.domain).catch(error=>{
    if(error?.code==="ENODATA")return [];throw error;
  })]);signal.throwIfAborted();
    if(!v4.length||v4.length>8||v6.length>8||v4.some(ip=>ip!==plan.ipv4)||v6.some(ip=>!plan.ipv6||new URL(`https://[${ip}]/`).hostname!==new URL(`https://[${plan.ipv6}]/`).hostname))return false;
    if(plan.externalControl&&!await resolveDomainOwnership(plan.externalControl.name,plan.externalControl.value,signal))return false;return true;
  }catch{signal.throwIfAborted();return false;}finally{signal.removeEventListener("abort",abort);}
}
/** No credentials go to the requested public origin. TLS, DNS and socket pinning are shared with WordPress transport. */
export async function probeDomainBase(publicUrl:string,baseIdentity:string,expected:{nonce:string;publicUrl:string;proof:string},signal:AbortSignal):Promise<boolean>{
  if(!/^[a-f0-9]{32}$/u.test(expected.nonce)||!/^[a-f0-9]{64}$/u.test(expected.proof)||expected.publicUrl!==publicUrl)return false;
  try{const response=await requestPublicHttpsJson(publicUrl+"?inrcy-domain-probe="+expected.nonce,{signal,timeoutMs:10000,maxBytes:8192});const value=response.data as{schemaVersion?:unknown;baseIdentity?:unknown;nonce?:unknown;publicUrl?:unknown;proof?:unknown};return response.status===200&&value?.schemaVersion===1&&value.baseIdentity===baseIdentity&&value.nonce===expected.nonce&&value.publicUrl===publicUrl&&value.proof===expected.proof;}catch{return false;}
}
const decode=(value:string)=>value.replace(/&amp;/gu,"&").replace(/&quot;/gu,'"').replace(/&#0?39;|&apos;/gu,"'").replace(/&lt;/gu,"<").replace(/&gt;/gu,">");
function attr(tag:string,name:string){return decode(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(["'])(.*?)\\1`,"isu").exec(tag)?.[2]??"");}
function fail():never{throw new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED");}
export function auditDomainPage(html:string,headerRobots:string|null,scope:DomainLaunchScope,baseIdentity:string,project:SiteGeneratedProject,page:{key:string;url:string},indexable:boolean){
  const tags=[...html.matchAll(/<meta\b[^>]*>|<link\b[^>]*>/giu)].map(m=>m[0]),meta=(name:string)=>tags.filter(t=>attr(t,"name")===name),property=(name:string)=>tags.filter(t=>attr(t,"property")===name),canonical=tags.filter(t=>attr(t,"rel")==="canonical");
  const robotValues=[...(headerRobots?[headerRobots]:[]),...meta("robots").map(t=>attr(t,"content"))],noindex=robotValues.some(value=>/\b(?:noindex|none)\b/iu.test(value));
  if(indexable===noindex||canonical.length!==1||attr(canonical[0],"href")!==page.url||property("og:url").length!==1||attr(property("og:url")[0],"content")!==page.url
    ||meta("inrcy-domain-proof").length!==1||attr(meta("inrcy-domain-proof")[0],"content")!==scope.proofHash||meta("inrcy-base-identity").length!==1||attr(meta("inrcy-base-identity")[0],"content")!==baseIdentity)fail();
  const seo=project.seo?.pages.find(item=>item.id===page.key),title=/<title[^>]*>([\s\S]*?)<\/title>/iu.exec(html);
  if(!title||!decode(title[1]).trim()||seo&&(decode(title[1]).trim()!==seo.title||meta("description").length!==1||attr(meta("description")[0],"content")!==seo.description))fail();
  const hero=project.visuals?.hero;if(hero&&(property("og:image").length!==1||attr(property("og:image")[0],"content")!==hero.url))fail();
  const scripts=[...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/giu)];if(scripts.length!==1)fail();
  let graph:{"@context"?:unknown;"@graph"?:unknown};try{graph=JSON.parse(scripts[0][1]);}catch{fail();}
  const nodes=graph["@graph"];if(graph["@context"]!=="https://schema.org"||!Array.isArray(nodes)||nodes.length!==2||nodes[0]["@type"]!=="Organization"||nodes[1]["@type"]!=="WebSite")fail();
  if(nodes.some(node=>node.url!==scope.publicUrl)||nodes[0].name!==project.title||nodes[0].email!==undefined&&nodes[0].email!==project.contact.email||nodes[0].telephone!==undefined&&nodes[0].telephone!==project.contact.phone||/"(?:aggregateRating|review|streetAddress|address)"\s*:/u.test(scripts[0][1]))fail();
  if(page.key==="home"&&hero&&![...html.matchAll(/<img\b[^>]*>/giu)].some(m=>attr(m[0],"src")===hero.url&&attr(m[0],"alt")===hero.alt))fail();
  return true;
}
export async function auditDomainPublic(scope:DomainLaunchScope,baseIdentity:string,receipt:DomainLaunchReceipt,project:SiteGeneratedProject,indexable:boolean,signal:AbortSignal):Promise<string>{
  const checks=[];
  for(const page of receipt.publisher.pages){const url=new URL(page.url);if(url.origin!==new URL(scope.publicUrl).origin)fail();const response=await requestPublicHttpsText(page.url,{signal,maxBytes:1048576});if(response.status!==200)fail();auditDomainPage(response.text,response.headers.get("x-robots-tag"),scope,baseIdentity,project,page,indexable);checks.push({key:page.key,url:page.url});}
  const index=await requestPublicHttpsText(scope.publicUrl+"wp-sitemap.xml",{signal,maxBytes:262144});if(index.status!==200)fail();const maps=[...index.text.matchAll(/<loc>([\s\S]*?)<\/loc>/gu)].map(m=>decode(m[1]));
  if(maps.length!==1||!maps[0].startsWith(scope.publicUrl)||!maps[0].includes("wp-sitemap-posts-page-"))fail();
  const sitemap=await requestPublicHttpsText(maps[0],{signal,maxBytes:262144});if(sitemap.status!==200)fail();const urls=[...sitemap.text.matchAll(/<loc>([\s\S]*?)<\/loc>/gu)].map(m=>decode(m[1])).sort();
  if(domainHash(urls)!==domainHash(receipt.publisher.pages.map(p=>p.url).sort()))fail();
  // This audit hash is deterministic for the unchanged staged project, safe to retain across a lost activate response.
  return domainHash({version:1,scope,baseIdentity,projectHash:receipt.publisher.projectHash,remoteVersion:receipt.publisher.version,pages:checks,sitemap:urls});
}
