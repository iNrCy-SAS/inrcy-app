import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
export type CommonPoolNativeOperation = "capacity" | "placement" | "inspect" | "prepare" | "verify" | "qualify";
type AuthorityTransportConfiguration = { endpoint: string; key: string; verified: boolean };
export type CommonPoolTransportConfiguration = AuthorityTransportConfiguration & { authorityId?: string; authorities?: Record<string,AuthorityTransportConfiguration> };
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const mac = (key: Buffer, value: string) => createHmac("sha256",key).update(value).digest("hex");
const uuid = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(value);
const object = (value: unknown): value is Record<string,unknown> => !!value && typeof value === "object" && !Array.isArray(value);
export function commonPoolTransportConfiguration(env: Record<string,string|undefined> = process.env): CommonPoolTransportConfiguration {
  const tls = env.NODE_TLS_REJECT_UNAUTHORIZED !== "0", authorities: Record<string,AuthorityTransportConfiguration> = {};
  const source = env.INRCY_WCD_PROVISIONERS_JSON;
  if (source && Buffer.byteLength(source) <= 65536) {
    try { const routes: unknown = JSON.parse(source); if (object(routes)) for (const [id,route] of Object.entries(routes)) if (uuid(id) && object(route) && typeof route.endpoint === "string" && typeof route.key === "string") authorities[id.toLowerCase()] = {endpoint:route.endpoint.trim(),key:route.key.trim(),verified:route.verified === true && tls}; } catch { /* Invalid private configuration enables no implicit route. */ }
  }
  return {endpoint:env.INRCY_WCD_PROVISIONER_URL?.trim()??"",key:env.INRCY_WCD_PROVISIONER_KEY?.trim()??"",verified:env.INRCY_WCD_PROVISIONER_VERIFIED==="1"&&tls,authorityId:env.INRCY_WCD_PROVISIONER_AUTHORITY_ID?.trim(),authorities};
}
/** Local wire contract only. Enabling it requires a separately deployed, reviewed native service. */
export function createCommonPoolNativeTransport(configuration: CommonPoolTransportConfiguration, options: { fetcher?: typeof fetch; now?: () => number; nonce?: () => string } = {}) {
  const fetcher=options.fetcher??fetch,now=options.now??Date.now,nonce=options.nonce??(()=>randomBytes(16).toString("hex"));
  const routes = new Map<string,{endpoint:URL;key:Buffer}>();
  const register = (id: string, route: AuthorityTransportConfiguration) => {
    try {const url=new URL(route.endpoint),bytes=Buffer.from(route.key,"base64");if(uuid(id)&&route.verified&&url.protocol==="https:"&&!url.username&&!url.password&&!url.search&&!url.hash&&(!url.port||url.port==="443")&&bytes.length===32&&bytes.toString("base64")===route.key)routes.set(id.toLowerCase(),{endpoint:url,key:bytes});}catch{}
  };
  if (uuid(configuration.authorityId)) register(configuration.authorityId,configuration);
  for (const [id,route] of Object.entries(configuration.authorities ?? {})) register(id,route);
  return {
    configured:(authorityId?:string)=>authorityId === undefined ? routes.size > 0 : uuid(authorityId) && routes.has(authorityId.toLowerCase()),
    async call(operation: CommonPoolNativeOperation,payload: Record<string,unknown>,signal: AbortSignal): Promise<unknown> {
      const authorityId = payload.databaseAuthorityId ?? (object(payload.scope) ? payload.scope.databaseAuthorityId : undefined);
      if (!uuid(authorityId) || object(payload.scope) && payload.scope.databaseAuthorityId !== authorityId) throw Error("SITE_SQL_INVALID_REQUEST");
      const route = routes.get(authorityId.toLowerCase());
      if(!route)throw Error("SITE_SQL_PROVIDER_NOT_CONFIGURED");signal.throwIfAborted();
      const {endpoint,key}=route;
      if(!["capacity","placement","inspect","prepare","verify","qualify"].includes(operation))throw Error("SITE_SQL_INVALID_REQUEST");
      const requestId=nonce(),timestamp=String(Math.floor(now()/1000)),body=JSON.stringify({version:1,requestId,operation,payload}),requestHash=digest(body);
      if(!/^[a-f0-9]{32}$/u.test(requestId)||Buffer.byteLength(body)>65536)throw Error("SITE_SQL_INVALID_REQUEST");
      let response:Response;
      try {response=await fetcher(endpoint.href,{method:"POST",redirect:"error",credentials:"omit",cache:"no-store",headers:{"Content-Type":"application/json","X-Inrcy-Provisioner-Version":"1","X-Inrcy-Provisioner-Timestamp":timestamp,"X-Inrcy-Provisioner-Request":requestId,"X-Inrcy-Provisioner-Signature":mac(key,timestamp+"\n"+requestId+"\n"+requestHash)},body,signal:AbortSignal.any([signal,AbortSignal.timeout(45000)])});}
      catch {throw Error(["prepare","qualify"].includes(operation)?"SITE_SQL_PROVIDER_OUTCOME_UNKNOWN":"SITE_SQL_PROVIDER_UNAVAILABLE");}
      if(response.status!==200){void response.body?.cancel().catch(()=>{});throw Error(["prepare","qualify"].includes(operation)?"SITE_SQL_PROVIDER_OUTCOME_UNKNOWN":"SITE_SQL_PROVIDER_UNAVAILABLE");}
      const reader=response.body?.getReader(),decoder=new TextDecoder();let text="",bytes=0;
      if(!reader)throw Error("SITE_SQL_PROVIDER_INVALID_RESPONSE");
      try {for(;;){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>1048576){void reader.cancel().catch(()=>{});throw Error("SITE_SQL_PROVIDER_RESPONSE_LIMIT");}text+=decoder.decode(part.value,{stream:true});}text+=decoder.decode();}finally{reader.releaseLock();}
      const stamp=response.headers.get("X-Inrcy-Provisioner-Timestamp")??"",signature=response.headers.get("X-Inrcy-Provisioner-Signature")??"";
      if(!/^[0-9]{10,12}$/u.test(stamp)||Math.abs(Number(stamp)-Math.floor(now()/1000))>30||!/^[a-f0-9]{64}$/u.test(signature))throw Error("SITE_SQL_PROVIDER_UNVERIFIED_RESPONSE");
      const expected=mac(key,stamp+"\n"+requestId+"\n"+digest(text)+"\n"+requestHash);
      if(!timingSafeEqual(Buffer.from(signature,"hex"),Buffer.from(expected,"hex")))throw Error("SITE_SQL_PROVIDER_UNVERIFIED_RESPONSE");
      let value;try{value=JSON.parse(text);}catch{throw Error("SITE_SQL_PROVIDER_INVALID_RESPONSE");}
      if(!value||value.version!==1||value.requestId!==requestId||value.requestHash!==requestHash||value.ok!==true||!("result"in value))throw Error("SITE_SQL_PROVIDER_INVALID_RESPONSE");
      signal.throwIfAborted();return value.result;
    }
  };
}
