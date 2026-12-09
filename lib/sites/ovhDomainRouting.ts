import "server-only";
import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { domainHash, domainRecord, publicDomain } from "./domainLaunchState";
import { getOvhConfigurationStatus, readOvhEnvironmentConfiguration, OVH_ENDPOINTS, type OvhConfiguration, type OvhClientOptions } from "./ovh";
import { SiteDomainLaunchError } from "./domainLaunchContracts";

export type DomainRouteTarget = { serviceName: string; documentRoot: string; technicalUrl: string; domain: string };
export type DomainDnsRecord = { id: number; zone: string; subDomain: string; fieldType: string; target: string; ttl: number | null };
export type DomainRoutingAction = { key: "attachment" | "dns4" | "dns6" | "refresh" | "ssl"; method: "POST" | "PUT"; path: string; body: Record<string, unknown> | null; before: unknown; desired: unknown };
export type DomainRoutingStep = { key: DomainRoutingAction["key"]; requestHash: string; status: "requested" | "applied" };
export type DomainRoutingPlan = { version: 1; target: DomainRouteTarget; zone: string | null; subDomain: string | null; ipv4: string; ipv6: string | null;
  externalControl: { name: string; value: string } | null; actions: DomainRoutingAction[]; fingerprint: string };
export type OvhDomainClient = { get(path: string): Promise<unknown>; mutate(action: DomainRoutingAction): Promise<unknown> };
function bad(code: ConstructorParameters<typeof SiteDomainLaunchError>[0] = "SITE_DOMAIN_UNAVAILABLE"): never { throw new SiteDomainLaunchError(code,code === "SITE_DOMAIN_UNAVAILABLE" ? 503:409); }
function target(value: DomainRouteTarget): DomainRouteTarget {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9.-]{2,253}$/u.test(value.serviceName) || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/u.test(value.documentRoot)) bad("SITE_DOMAIN_CONFIGURATION_REQUIRED");
  let url: URL; try { url = new URL(value.technicalUrl); } catch { bad("SITE_DOMAIN_CONFIGURATION_REQUIRED"); }
  if (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash || url.username || url.password || url.port) bad("SITE_DOMAIN_CONFIGURATION_REQUIRED");
  return {serviceName:value.serviceName,documentRoot:value.documentRoot,technicalUrl:url.href,domain:publicDomain(value.domain)};
}
const enc = encodeURIComponent;
export const hostingPath = (value: DomainRouteTarget) => `/hosting/web/${enc(value.serviceName)}`;
const attachmentPath = (value: DomainRouteTarget, domain: string) => `${hostingPath(value)}/attachedDomain/${enc(domain)}`;
const recordPath = (zone: string,id?: number) => `/domain/zone/${enc(zone)}/record${id === undefined ? "":`/${id}`}`;
function normalizeAttachment(value: unknown): {path:string;ssl:boolean} | null {
  if (value === null) return null; const row = domainRecord(value); if (!row || typeof row.path !== "string" || typeof row.ssl !== "boolean") bad();
  return {path:row.path.replace(/^\.\//u,"").replace(/\/$/u,""),ssl:row.ssl};
}
function normalizeRecord(value: unknown): DomainDnsRecord {
  const row=domainRecord(value); if(!row||!Number.isSafeInteger(row.id)||Number(row.id)<1||typeof row.zone!=="string"||typeof row.fieldType!=="string"||typeof row.target!=="string"||row.subDomain!==null&&typeof row.subDomain!=="string"||row.ttl!==null&&!Number.isSafeInteger(row.ttl))bad();
  return {id:Number(row.id),zone:row.zone.toLowerCase(),subDomain:typeof row.subDomain==="string"?row.subDomain.toLowerCase():"",fieldType:row.fieldType,target:row.target,ttl:row.ttl===null?null:Number(row.ttl)};
}
/** A separate, route-scoped client; the existing inventory client remains GET-only and unchanged. */
export function createOvhDomainClient(selected: DomainRouteTarget, configuration: OvhConfiguration = readOvhEnvironmentConfiguration(), options: OvhClientOptions = {}): OvhDomainClient {
  const expected=target(selected),configurationStatus=getOvhConfigurationStatus(configuration);
  if(!configurationStatus.ready||!configurationStatus.endpoint)bad("SITE_DOMAIN_CONFIGURATION_REQUIRED");
  const origin=OVH_ENDPOINTS[configurationStatus.endpoint],fetcher=options.fetcher??fetch,now=options.now??Date.now,base=hostingPath(expected);
  let offset:number|null=null;
  async function request(method:"GET"|"POST"|"PUT",path:string,body:Record<string,unknown>|null,allow404=false):Promise<unknown>{
    const url=origin+path,payload=body===null?"":JSON.stringify(body),headers:Record<string,string>={Accept:"application/json"};
    if(offset===null){const response=await fetcher(origin+"/auth/time",{method:"GET",redirect:"error",cache:"no-store",signal:options.signal?AbortSignal.any([options.signal,AbortSignal.timeout(10000)]):AbortSignal.timeout(10000)});if(!response.ok)bad();const clock=await response.json();if(!Number.isSafeInteger(clock)||clock<=0)bad();offset=clock-Math.floor(now()/1000);}
    const timestamp=String(Math.floor(now()/1000)+offset);headers["X-Ovh-Application"]=configuration.applicationKey;headers["X-Ovh-Consumer"]=configuration.consumerKey;headers["X-Ovh-Timestamp"]=timestamp;
    headers["X-Ovh-Signature"]="$1$"+createHash("sha1").update([configuration.applicationSecret,configuration.consumerKey,method,url,payload,timestamp].join("+")).digest("hex");
    if(body!==null)headers["Content-Type"]="application/json";
    try {const response=await fetcher(url,{method,headers,...(body===null?{}:{body:payload}),redirect:"error",credentials:"omit",cache:"no-store",signal:options.signal?AbortSignal.any([options.signal,AbortSignal.timeout(10000)]):AbortSignal.timeout(10000)});
      if(allow404&&response.status===404){void response.body?.cancel().catch(()=>{});return null;}
      if(!response.ok){void response.body?.cancel().catch(()=>{});if(response.status===401||response.status===403)bad("SITE_DOMAIN_CONFIGURATION_REQUIRED");bad();}
      const reader=response.body?.getReader();if(!reader)return null;let text="",bytes=0;const decoder=new TextDecoder();try{for(;;){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>1048576){void reader.cancel().catch(()=>{});bad();}text+=decoder.decode(part.value,{stream:true});}text+=decoder.decode();}finally{reader.releaseLock();}
      if(!text.trim())return null;try{return JSON.parse(text);}catch{bad();}
    }catch(error){if(error instanceof SiteDomainLaunchError)throw error;bad();}
  }
  function readPath(path:string){
    if(typeof path!=="string"||path.length>2048||/[\\\s\u0000-\u001f#]/u.test(path))bad("SITE_DOMAIN_INVALID_REQUEST");
    const allowed=[base,base+"/ssl",base+"/tasks",base+"/attachedDomain",attachmentPath(expected,new URL(expected.technicalUrl).hostname),attachmentPath(expected,expected.domain),"/domain/zone"];
    if(allowed.includes(path)||new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")}/tasks/[1-9][0-9]{0,14}$`).test(path))return;
    const match=/^\/domain\/zone\/([^/?]+)(?:\/record(?:\/([1-9][0-9]{0,14}))?)?$/u.exec(path);
    if(match){const zone=publicDomain(decodeURIComponent(match[1]));if(expected.domain===zone||expected.domain.endsWith("."+zone))return;}
    bad("SITE_DOMAIN_INVALID_REQUEST");
  }
  return {async get(path){readPath(path);return request("GET",path,null,path===attachmentPath(expected,expected.domain));},async mutate(action){
    const valid=action.key==="attachment"&&action.method==="POST"&&action.path===base+"/attachedDomain"&&domainHash(action.body)===domainHash({domain:expected.domain,path:expected.documentRoot,ssl:true,bypassDNSConfiguration:true})
      || action.key==="ssl"&&action.method==="POST"&&action.path===base+"/ssl/regenerate"&&action.body===null
      || action.key==="refresh"&&action.method==="POST"&&/^\/domain\/zone\/[^/]+\/refresh$/u.test(action.path)&&action.body===null
      || ["dns4","dns6"].includes(action.key)&&["POST","PUT"].includes(action.method)&&/^\/domain\/zone\/[^/]+\/record(?:\/[1-9][0-9]{0,14})?$/u.test(action.path);
    if(!valid)bad("SITE_DOMAIN_INVALID_REQUEST");
    // Both the zone suffix and exact DNS owner/target are rechecked even for a stored plan.
    if(["dns4","dns6","refresh"].includes(action.key)){
      const zone=publicDomain(decodeURIComponent(action.path.split("/")[3]));if(expected.domain!==zone&&!expected.domain.endsWith("."+zone))bad("SITE_DOMAIN_INVALID_REQUEST");
      if(action.key!=="refresh") {const body=action.body,sub=expected.domain===zone?"":expected.domain.slice(0,-zone.length-1);if(!body||body.subDomain!==sub||typeof body.target!=="string"||isIP(body.target)!==(action.key==="dns4"?4:6)||Object.keys(body).some(k=>!["fieldType","subDomain","target","ttl"].includes(k))||body.fieldType!==undefined&&body.fieldType!==(action.key==="dns4"?"A":"AAAA"))bad("SITE_DOMAIN_INVALID_REQUEST");}
    }
    return request(action.method,action.path,action.body);
  }};
}
export async function planDomainRouting(selected:DomainRouteTarget,client:OvhDomainClient):Promise<DomainRoutingPlan>{
  const expected=target(selected),base=hostingPath(expected),hosting=domainRecord(await client.get(base));if(!hosting||hosting.serviceName!==expected.serviceName||typeof hosting.hostingIp!=="string"||isIP(hosting.hostingIp)!==4||hosting.hostingIpv6!==null&&hosting.hostingIpv6!==undefined&&(typeof hosting.hostingIpv6!=="string"||isIP(hosting.hostingIpv6)!==6))bad();
  const technical=normalizeAttachment(await client.get(attachmentPath(expected,new URL(expected.technicalUrl).hostname)));if(!technical||technical.path!==expected.documentRoot||technical.ssl!==true)bad("SITE_DOMAIN_ROUTING_CONFLICT");
  const attached=normalizeAttachment(await client.get(attachmentPath(expected,expected.domain)));if(attached&&(attached.path!==expected.documentRoot||attached.ssl!==true))bad("SITE_DOMAIN_ROUTING_CONFLICT");
  if(!attached){const ssl=domainRecord(await client.get(base+"/ssl"));if(!ssl||ssl.provider!=="LETSENCRYPT"||ssl.regenerable!==true||ssl.status!=="created")bad("SITE_DOMAIN_CONFIGURATION_REQUIRED");}
  const zones=await client.get("/domain/zone");if(!Array.isArray(zones)||zones.length>10000||zones.some(z=>typeof z!=="string"))bad();
  const zone=(zones as string[]).map(publicDomain).filter(z=>expected.domain===z||expected.domain.endsWith("."+z)).sort((a,b)=>b.length-a.length)[0]??null,subDomain=zone?(expected.domain===zone?"":expected.domain.slice(0,-zone.length-1)):null;
  const ipv4=hosting.hostingIp,ipv6=typeof hosting.hostingIpv6==="string"?hosting.hostingIpv6:null;
  const externalControl=!zone?typeof hosting.token==="string"&&/^[a-zA-Z0-9_-]{8,128}$/u.test(hosting.token)?{name:`ovhcontrol.${expected.domain}`,value:hosting.token}:null:null;
  const actions:DomainRoutingAction[]=[];
  if(!attached)actions.push({key:"attachment",method:"POST",path:base+"/attachedDomain",body:{domain:expected.domain,path:expected.documentRoot,ssl:true,bypassDNSConfiguration:true},before:null,desired:{path:expected.documentRoot,ssl:true}});
  if(zone){const ids=await client.get(recordPath(zone));if(!Array.isArray(ids)||ids.length>256||ids.some(id=>!Number.isSafeInteger(id)||id<1))bad("SITE_DOMAIN_CONFIGURATION_REQUIRED");
    const records:DomainDnsRecord[]=[];for(const id of ids){const record=normalizeRecord(await client.get(recordPath(zone,Number(id))));if(record.zone!==zone)bad();if(record.subDomain===subDomain)records.push(record);}
    if(records.some(record=>record.fieldType==="CNAME")||records.filter(record=>record.fieldType==="A").length>1||records.filter(record=>record.fieldType==="AAAA").length>1||!ipv6&&records.some(record=>record.fieldType==="AAAA"))bad("SITE_DOMAIN_ROUTING_CONFLICT");
    for(const[key,type,address]of [["dns4","A",ipv4],["dns6","AAAA",ipv6]]as const){if(!address)continue;const previous=records.find(record=>record.fieldType===type);if(previous?.target===address)continue;
      const body=previous?{subDomain,target:address,ttl:300}:{fieldType:type,subDomain,target:address,ttl:300};actions.push({key,method:previous?"PUT":"POST",path:recordPath(zone,previous?.id),body,before:previous??null,desired:{zone,subDomain,fieldType:type,target:address}});
    }
    if(actions.some(action=>action.key==="dns4"||action.key==="dns6"))actions.push({key:"refresh",method:"POST",path:`/domain/zone/${enc(zone)}/refresh`,body:null,before:null,desired:{zone}});
  }
  if(!attached)actions.push({key:"ssl",method:"POST",path:base+"/ssl/regenerate",body:null,before:null,desired:{domain:expected.domain}});
  const body={version:1 as const,target:expected,zone,subDomain,ipv4,ipv6,externalControl,actions};return{...body,fingerprint:domainHash(body)};
}
export function parseDomainRoutingPlan(value:DomainRoutingPlan,targetValue:DomainRouteTarget):DomainRoutingPlan{
  const{fingerprint,...body}=value;if(fingerprint!==domainHash(body)||domainHash(value.target)!==domainHash(target(targetValue))||value.version!==1||value.actions.length>6)bad("SITE_DOMAIN_RECONCILIATION_REQUIRED");return value;
}
export async function routingActionApplied(action:DomainRoutingAction,plan:DomainRoutingPlan,client:OvhDomainClient):Promise<boolean>{
  if(action.key==="attachment")return domainHash(normalizeAttachment(await client.get(attachmentPath(plan.target,plan.target.domain))))===domainHash(action.desired);
  if(action.key==="ssl"){const ssl=domainRecord(await client.get(hostingPath(plan.target)+"/ssl"));return Boolean(ssl&&["created","regenerating","creating"].includes(String(ssl.status)));}
  if(action.key==="refresh")return false; // No remote idempotency key exists; a lost refresh response requires manual reconciliation.
  if(!plan.zone)bad();const ids=await client.get(recordPath(plan.zone));if(!Array.isArray(ids)||ids.length>256)bad();
  let matches=0;for(const id of ids){const record=normalizeRecord(await client.get(recordPath(plan.zone,Number(id))));if(record.zone===plan.zone&&record.subDomain===plan.subDomain&&record.fieldType===(action.key==="dns4"?"A":"AAAA")){if(record.target!==(action.desired as{target:string}).target)return false;matches++;}}
  return matches===1;
}
export async function assertDomainRoutingBefore(action:DomainRoutingAction,plan:DomainRoutingPlan,client:OvhDomainClient):Promise<void>{
  if(action.key==="attachment"){if(await client.get(attachmentPath(plan.target,plan.target.domain))!==null)bad("SITE_DOMAIN_ROUTING_CONFLICT");return;}
  if(action.key==="dns4"||action.key==="dns6"){
    if(!plan.zone)bad();const ids=await client.get(recordPath(plan.zone));if(!Array.isArray(ids)||ids.length>256)bad();const records:DomainDnsRecord[]=[];
    for(const id of ids){const record=normalizeRecord(await client.get(recordPath(plan.zone,Number(id))));if(record.zone===plan.zone&&record.subDomain===plan.subDomain&&(record.fieldType===(action.key==="dns4"?"A":"AAAA")||record.fieldType==="CNAME"))records.push(record);}
    if(action.before===null?records.length!==0:records.length!==1||domainHash(records[0])!==domainHash(action.before))bad("SITE_DOMAIN_ROUTING_CONFLICT");
  }
}
