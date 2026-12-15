import "server-only";
import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { domainHash, domainRecord, publicDomain } from "./domainLaunchState";
import { getOvhConfigurationStatus, OVH_ENDPOINTS, type OvhConfiguration, type OvhClientOptions } from "./ovh";
import { SiteDomainLaunchError } from "./domainLaunchContracts";

import { readOvhDomainConfiguration, domainNonCdnHostingAddresses } from "./ovhDomainConfiguration";
import { nativeGatewayKnownSslRejection } from "./nativeGatewayOvh";
import { sslRetryNotBefore } from "./sslPolicy";
import { registeredDomainBudget } from "./domainRegisteredDomain";

export type DomainRouteTarget = { serviceName: string; documentRoot: string; technicalUrl: string; domain: string;
  /** Server-selected static identity. The public root is derived, never supplied by a browser. */
  staticSite?: { id: string; platformRoot: string } };
export type DomainDnsRecord = { id: number; zone: string; subDomain: string; fieldType: string; target: string; ttl: number | null };
export type DomainRoutingAction = { key: "attachment" | "dns4" | "dns6" | "refresh" | "ssl"; method: "POST" | "PUT"; path: string; body: Record<string, unknown> | null; before: unknown; desired: unknown };
export type DomainRoutingStep = { key: DomainRoutingAction["key"]; requestHash: string; status: "requested" | "applied" };
export type DomainRoutingPlan = { version: 2; target: DomainRouteTarget; zone: string | null; subDomain: string | null; ipv4: string; ipv6: string | null;
  sslBudgetScope: string; sslBudgetSource: "psl_icann" | "psl_private" | "unrecognized_suffix"; sslBudgetVersion: "tldts-7.6.6"; externalControl: { name: string; value: string } | null; actions: DomainRoutingAction[]; fingerprint: string };
export type OvhDomainClient = { get(path: string): Promise<unknown>; mutate(action: DomainRoutingAction, beforeSslPost?: () => Promise<void>): Promise<unknown> };
/** Safe transport evidence; credentials, provider bodies and headers are never retained. */
export class DomainRoutingMutationError extends SiteDomainLaunchError {
  constructor(readonly mutationDispatched: boolean, readonly providerStatus: number | null, readonly retryNotBefore: string | null,
    readonly rejectionProof: ReturnType<typeof nativeGatewayKnownSslRejection>, readonly configurationRequired = false) {
    super(configurationRequired ? "SITE_DOMAIN_CONFIGURATION_REQUIRED" : "SITE_DOMAIN_RECONCILIATION_REQUIRED", 503);
  }
}
function bad(code: ConstructorParameters<typeof SiteDomainLaunchError>[0] = "SITE_DOMAIN_UNAVAILABLE"): never { throw new SiteDomainLaunchError(code,code === "SITE_DOMAIN_UNAVAILABLE" ? 503:409); }
function target(value: DomainRouteTarget): DomainRouteTarget {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9.-]{2,253}$/u.test(value.serviceName)) bad("SITE_DOMAIN_CONFIGURATION_REQUIRED");
  if (value.staticSite) {
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value.staticSite.id)
      || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/u.test(value.staticSite.platformRoot)
      || value.documentRoot !== `${value.staticSite.platformRoot}/direct/sites/${value.staticSite.id}/current`) bad("SITE_DOMAIN_CONFIGURATION_REQUIRED");
  } else if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/u.test(value.documentRoot)) bad("SITE_DOMAIN_CONFIGURATION_REQUIRED");
  let url: URL; try { url = new URL(value.technicalUrl); } catch { bad("SITE_DOMAIN_CONFIGURATION_REQUIRED"); }
  if (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash || url.username || url.password || url.port) bad("SITE_DOMAIN_CONFIGURATION_REQUIRED");
  return {serviceName:value.serviceName,documentRoot:value.documentRoot,technicalUrl:url.href,domain:publicDomain(value.domain),
    ...(value.staticSite ? {staticSite:{id:value.staticSite.id,platformRoot:value.staticSite.platformRoot}} : {})};
}
const enc = encodeURIComponent;
export const hostingPath = (value: DomainRouteTarget) => `/hosting/web/${enc(value.serviceName)}`;
const attachmentPath = (value: DomainRouteTarget, domain: string) => `${hostingPath(value)}/attachedDomain/${enc(domain)}`;
const recordPath = (zone: string,id?: number) => `/domain/zone/${enc(zone)}/record${id === undefined ? "":`/${id}`}`;
export function normalizeDomainAttachment(value: unknown): {domain:string;path:string;ssl:boolean;status:string;cdn:string;ipLocation:string} | null {
  if (value === null) return null; const row=domainRecord(value);
  if(!row||typeof row.domain!=="string"||typeof row.path!=="string"||typeof row.ssl!=="boolean"||typeof row.status!=="string"||typeof row.cdn!=="string"||typeof row.ipLocation!=="string")bad();
  return {domain:publicDomain(row.domain),path:row.path.replace(/^\.\//u,"").replace(/\/$/u,""),ssl:row.ssl,status:row.status,cdn:row.cdn,ipLocation:row.ipLocation};
}
function normalizeRecord(value: unknown): DomainDnsRecord {
  const row=domainRecord(value); if(!row||!Number.isSafeInteger(row.id)||Number(row.id)<1||typeof row.zone!=="string"||typeof row.fieldType!=="string"||typeof row.target!=="string"||row.subDomain!==null&&typeof row.subDomain!=="string"||row.ttl!==null&&!Number.isSafeInteger(row.ttl))bad();
  return {id:Number(row.id),zone:row.zone.toLowerCase(),subDomain:typeof row.subDomain==="string"?row.subDomain.toLowerCase():"",fieldType:row.fieldType,target:row.target,ttl:row.ttl===null?null:Number(row.ttl)};
}
/** A separate, route-scoped client; the existing inventory client remains GET-only and unchanged. */
export function createOvhDomainClient(selected: DomainRouteTarget, configuration: OvhConfiguration = readOvhDomainConfiguration(), options: OvhClientOptions = {}): OvhDomainClient {
  const expected=target(selected),configurationStatus=getOvhConfigurationStatus(configuration);
  if(!configurationStatus.ready||!configurationStatus.endpoint||configurationStatus.endpoint!=="ovh-eu")bad("SITE_DOMAIN_CONFIGURATION_REQUIRED");
  const origin=OVH_ENDPOINTS[configurationStatus.endpoint],fetcher=options.fetcher??fetch,now=options.now??Date.now,base=hostingPath(expected);
  let offset:number|null=null;
  async function request(method:"GET"|"POST"|"PUT",path:string,body:Record<string,unknown>|null,allow404=false,beforeSslPost?:()=>Promise<void>):Promise<unknown>{
    const url=origin+path,payload=body===null?"":JSON.stringify(body),headers:Record<string,string>={Accept:"application/json","User-Agent":"iNrCyNative/1.0"};
    const signal=options.signal?AbortSignal.any([options.signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000);
    let dispatched=false,status:number|null=null,retry:string|null=null,proof:ReturnType<typeof nativeGatewayKnownSslRejection>=null;
    async function bounded(response:Response){
      const reader=response.body?.getReader();if(!reader)return null;const chunks:Uint8Array[]=[];let bytes=0;
      try{for(;;){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>1048576){void reader.cancel().catch(()=>{});bad();}chunks.push(part.value);}}finally{reader.releaseLock();}
      const text=Buffer.concat(chunks).toString("utf8");if(!text.trim())return null;try{return JSON.parse(text) as unknown;}catch{bad();}
    }
    try{
      if(offset===null){const response=await fetcher(origin+"/auth/time",{method:"GET",redirect:"error",cache:"no-store",signal});if(!response.ok)bad();const clock=await bounded(response);if(!Number.isSafeInteger(clock)||Number(clock)<=0||Math.abs(Number(clock)-now()/1000)>90)bad();offset=Number(clock)-Math.floor(now()/1000);}
      const timestamp=String(Math.floor(now()/1000)+offset);headers["X-Ovh-Application"]=configuration.applicationKey;headers["X-Ovh-Consumer"]=configuration.consumerKey;headers["X-Ovh-Timestamp"]=timestamp;
      headers["X-Ovh-Signature"]="$1$"+createHash("sha1").update([configuration.applicationSecret,configuration.consumerKey,method,url,payload,timestamp].join("+")).digest("hex");
      if(body!==null)headers["Content-Type"]="application/json";
      // The persisted coordinator mark is checked after auth/time, immediately before POST.
      if(beforeSslPost)await beforeSslPost();signal.throwIfAborted();dispatched=method!=="GET";
      const response=await fetcher(url,{method,headers,...(body===null?{}:{body:payload}),redirect:"error",credentials:"omit",cache:"no-store",signal});status=response.status;retry=sslRetryNotBefore(response.headers.get("Retry-After"),now());
      if(allow404&&response.status===404){void response.body?.cancel().catch(()=>{});return null;}
      if(!response.ok){
        if(method!=="GET"&&response.status===429&&response.headers.get("content-type")?.split(";")[0].trim().toLowerCase()==="application/json"){
          let envelope:unknown;try{envelope=await bounded(response);}catch{/* An incomplete error cannot authorize replay. */}
          proof=nativeGatewayKnownSslRejection(response.status,envelope,true,new Date(now()).toISOString());
        }else void response.body?.cancel().catch(()=>{});
        bad(response.status===401||response.status===403?"SITE_DOMAIN_CONFIGURATION_REQUIRED":"SITE_DOMAIN_UNAVAILABLE");
      }
      return await bounded(response);
    }catch(error){
      if(method!=="GET")throw new DomainRoutingMutationError(dispatched,status,retry,proof,status===401||status===403);
      if(error instanceof SiteDomainLaunchError)throw error;bad();
    }
  }
  function readPath(path:string){
    if(typeof path!=="string"||path.length>2048||/[\\\s\u0000-\u001f#]/u.test(path))bad("SITE_DOMAIN_INVALID_REQUEST");
    const allowed=[base,base+"/tasks",base+"/attachedDomain",attachmentPath(expected,new URL(expected.technicalUrl).hostname),attachmentPath(expected,expected.domain),attachmentPath(expected,expected.domain)+"/ssl","/domain/zone"];
    if(allowed.includes(path)||new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")}/tasks/[1-9][0-9]{0,14}$`).test(path))return;
    const match=/^\/domain\/zone\/([^/?]+)(?:\/record(?:\/([1-9][0-9]{0,14}))?)?$/u.exec(path);
    if(match){const zone=publicDomain(decodeURIComponent(match[1]));if(expected.domain===zone||expected.domain.endsWith("."+zone))return;}
    bad("SITE_DOMAIN_INVALID_REQUEST");
  }
  return {async get(path){readPath(path);return request("GET",path,null,[attachmentPath(expected,expected.domain),attachmentPath(expected,expected.domain)+"/ssl"].includes(path)||path.startsWith(base+"/tasks/"));},async mutate(action,beforeSslPost){
    const valid=action.key==="attachment"&&action.method==="POST"&&action.path===base+"/attachedDomain"&&domainHash(action.body)===domainHash({domain:expected.domain,path:expected.documentRoot,ssl:false,bypassDNSConfiguration:true,cdn:"none",ipLocation:"FR"})
      || action.key==="ssl"&&action.method==="POST"&&action.path===attachmentPath(expected,expected.domain)+"/ssl"&&action.body===null
      || action.key==="refresh"&&action.method==="POST"&&/^\/domain\/zone\/[^/]+\/refresh$/u.test(action.path)&&action.body===null
      || ["dns4","dns6"].includes(action.key)&&["POST","PUT"].includes(action.method)&&/^\/domain\/zone\/[^/]+\/record(?:\/[1-9][0-9]{0,14})?$/u.test(action.path);
    if(!valid)bad("SITE_DOMAIN_INVALID_REQUEST");
    // Both the zone suffix and exact DNS owner/target are rechecked even for a stored plan.
    if(["dns4","dns6","refresh"].includes(action.key)){
      const zone=publicDomain(decodeURIComponent(action.path.split("/")[3]));if(expected.domain!==zone&&!expected.domain.endsWith("."+zone))bad("SITE_DOMAIN_INVALID_REQUEST");
      if(action.key!=="refresh") {const body=action.body,sub=expected.domain===zone?"":expected.domain.slice(0,-zone.length-1);if(!body||body.subDomain!==sub||typeof body.target!=="string"||isIP(body.target)!==(action.key==="dns4"?4:6)||Object.keys(body).some(k=>!["fieldType","subDomain","target","ttl"].includes(k))||body.fieldType!==undefined&&body.fieldType!==(action.key==="dns4"?"A":"AAAA"))bad("SITE_DOMAIN_INVALID_REQUEST");}
    }
    if(action.key==="dns4"||action.key==="dns6"){const current=domainNonCdnHostingAddresses(expected.serviceName,await request("GET",base,null));if(action.body?.target!==(action.key==="dns4"?current.ipv4:current.ipv6))bad("SITE_DOMAIN_ROUTING_CONFLICT");}
    if(["attachment","ssl"].includes(action.key)&&!beforeSslPost)bad("SITE_DOMAIN_CONFIGURATION_REQUIRED");
    return request(action.method,action.path,action.body,false,beforeSslPost);
  }};
}
export async function planDomainRouting(selected:DomainRouteTarget,client:OvhDomainClient):Promise<DomainRoutingPlan>{
  const expected=target(selected),base=hostingPath(expected),hosting=domainRecord(await client.get(base));
  if(!hosting)bad();const {ipv4,ipv6}=domainNonCdnHostingAddresses(expected.serviceName,hosting);
  const technical=normalizeDomainAttachment(await client.get(attachmentPath(expected,new URL(expected.technicalUrl).hostname)));
  if(!technical||technical.domain!==new URL(expected.technicalUrl).hostname||technical.path!==(expected.staticSite?.platformRoot??expected.documentRoot)||technical.ssl!==true||technical.status!=="created"||technical.cdn!=="none"||technical.ipLocation!=="FR")bad("SITE_DOMAIN_ROUTING_CONFLICT");
  const attached=normalizeDomainAttachment(await client.get(attachmentPath(expected,expected.domain)));
  if(attached&&(attached.domain!==expected.domain||attached.path!==expected.documentRoot||attached.status!=="created"||attached.cdn!=="none"||attached.ipLocation!=="FR"))bad("SITE_DOMAIN_ROUTING_CONFLICT");
  const zones=await client.get("/domain/zone");if(!Array.isArray(zones)||zones.length>10000||zones.some(z=>typeof z!=="string"))bad();
  const zone=(zones as string[]).map(publicDomain).filter(z=>expected.domain===z||expected.domain.endsWith("."+z)).sort((a,b)=>b.length-a.length)[0]??null;
  const subDomain=zone?(expected.domain===zone?"":expected.domain.slice(0,-zone.length-1)):null;
  const budget=registeredDomainBudget(expected.domain);
  // OVH verifies the registered domain even for www or another host. Never
  // ask for a TXT entry on an unknown suffix or skip the hosting proof.
  let externalControl: DomainRoutingPlan["externalControl"]=null;
  if(!zone){
    if(budget.sslBudgetSource==="unrecognized_suffix"||typeof hosting.token!=="string"||!/^[a-zA-Z0-9_-]{8,128}$/u.test(hosting.token))bad("SITE_DOMAIN_CONFIGURATION_REQUIRED");
    externalControl={name:`ovhcontrol.${budget.sslBudgetScope}`,value:hosting.token};
  }
  const actions:DomainRoutingAction[]=[];
  // Publish and verify the exact DNS destination before an attachment can trigger SSL.
  if(zone){
    const ids=await client.get(recordPath(zone));if(!Array.isArray(ids)||ids.length>256||ids.some(id=>!Number.isSafeInteger(id)||id<1))bad("SITE_DOMAIN_CONFIGURATION_REQUIRED");
    const records:DomainDnsRecord[]=[];
    for(const id of ids){const record=normalizeRecord(await client.get(recordPath(zone,Number(id))));if(record.zone!==zone)bad();if(record.subDomain===subDomain)records.push(record);}
    if(records.some(record=>record.fieldType==="CNAME")||records.filter(record=>record.fieldType==="A").length>1||records.filter(record=>record.fieldType==="AAAA").length>1||!ipv6&&records.some(record=>record.fieldType==="AAAA"))bad("SITE_DOMAIN_ROUTING_CONFLICT");
    for(const[key,type,address]of [["dns4","A",ipv4],["dns6","AAAA",ipv6]]as const){
      if(!address)continue;const previous=records.find(record=>record.fieldType===type);if(previous?.target===address)continue;
      const body=previous?{subDomain,target:address,ttl:300}:{fieldType:type,subDomain,target:address,ttl:300};
      actions.push({key,method:previous?"PUT":"POST",path:recordPath(zone,previous?.id),body,before:previous??null,desired:{zone,subDomain,fieldType:type,target:address}});
    }
    if(actions.some(action=>action.key==="dns4"||action.key==="dns6"))actions.push({key:"refresh",method:"POST",path:`/domain/zone/${enc(zone)}/refresh`,body:null,before:null,desired:{zone}});
  }
  if(!attached)actions.push({key:"attachment",method:"POST",path:base+"/attachedDomain",body:{domain:expected.domain,path:expected.documentRoot,ssl:false,bypassDNSConfiguration:true,cdn:"none",ipLocation:"FR"},before:null,desired:{domain:expected.domain,path:expected.documentRoot,cdn:"none",ipLocation:"FR",sslRequested:false}});
  // The coordinator reads the scoped certificate first; it never regenerates global SSL.
  actions.push({key:"ssl",method:"POST",path:attachmentPath(expected,expected.domain)+"/ssl",body:null,before:null,desired:{domain:expected.domain,provider:"LETSENCRYPT",status:"created"}});
  const body={version:2 as const,target:expected,zone,subDomain,ipv4,ipv6,...budget,externalControl,actions};return{...body,fingerprint:domainHash(body)};
}

export function parseDomainRoutingPlan(value:DomainRoutingPlan,targetValue:DomainRouteTarget):DomainRoutingPlan{
  const{fingerprint,...body}=value;if(fingerprint!==domainHash(body)||domainHash(value.target)!==domainHash(target(targetValue))||value.version!==2||value.actions.length>6)bad("SITE_DOMAIN_RECONCILIATION_REQUIRED");return value;
}
export async function routingActionApplied(action:DomainRoutingAction,plan:DomainRoutingPlan,client:OvhDomainClient):Promise<boolean>{
  if(action.key==="attachment"){const observed=normalizeDomainAttachment(await client.get(attachmentPath(plan.target,plan.target.domain)));return Boolean(observed&&observed.domain===plan.target.domain&&observed.path===plan.target.documentRoot&&observed.status==="created"&&observed.cdn==="none"&&observed.ipLocation==="FR");}
  if(action.key==="ssl"){const ssl=domainRecord(await client.get(attachmentPath(plan.target,plan.target.domain)+"/ssl"));return Boolean(ssl&&ssl.status==="created");}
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
