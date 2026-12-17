import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/requireUser';
import { enforceRateLimit } from '@/lib/rateLimit';
import { InrAgentDailyOptionError, confirmInrAgentDailyOption, quoteInrAgentDailyOption, readInrAgentDailyOption } from '@/lib/inrAgentDailyOptionBilling';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const json=(value: unknown,status=200)=>NextResponse.json(value,{status,headers:{'Cache-Control':'no-store, private',Vary:'Cookie'}});
function failed(error: unknown) {
  const known=error instanceof InrAgentDailyOptionError ? error : new InrAgentDailyOptionError();
  return json({ok:false,code:known.code,error:known.code==='DAILY_OPTION_PREMIUM_REQUIRED'
    ? 'Cette option est réservée à un abonnement Premium actif.' : known.code==='DAILY_OPTION_OWNER_REQUIRED'
      ? 'Seul le titulaire de cet abonnement peut confirmer cette option.' : known.code==='DAILY_OPTION_CHANGED'
        ? 'La situation de l’abonnement a changé. Vérifiez le nouveau devis avant de confirmer.'
        : 'La facturation de cette option est temporairement indisponible.'},known.status);
}
async function scope(request: Request) {
  const auth=await requireUser();
  if (auth.errorResponse) return {response:auth.errorResponse,access:null};
  const accountId=auth.activeUserId,actorId=auth.user.id;
  if (!accountId || request.headers.get('X-Inrcy-Expected-Account-Id')!==accountId) return {response:json({ok:false,code:'DAILY_OPTION_ACCOUNT_CHANGED'},409),access:null};
  const limited=await enforceRateLimit({name:'inr_agent_daily_option_'+request.method,identifier:actorId+':'+accountId,
    limit:request.method==='GET'?30:8,window:'1 m',fallbackLimit:request.method==='GET'?20:4,failClosed:true});
  return {response:limited,access:{accountId,actorId}};
}
async function body(request: Request) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json') throw new InrAgentDailyOptionError('DAILY_OPTION_INVALID_REQUEST',415);
  if (Number(request.headers.get('content-length'))>1024) throw new InrAgentDailyOptionError('DAILY_OPTION_INVALID_REQUEST',413);
  const reader=request.body?.getReader();
  if (!reader) throw new InrAgentDailyOptionError('DAILY_OPTION_INVALID_REQUEST',400);
  const chunks: Uint8Array[]=[];let size=0;
  try {
    while (true) {const result=await reader.read();if (result.done) break;size+=result.value.byteLength;
      if (size>1024) {await reader.cancel();throw new InrAgentDailyOptionError('DAILY_OPTION_INVALID_REQUEST',413);}chunks.push(result.value);}
    const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value!=='object' || Array.isArray(value)) throw new Error('invalid');
    return value as Record<string,unknown>;
  } catch (error) {if (error instanceof InrAgentDailyOptionError) throw error;throw new InrAgentDailyOptionError('DAILY_OPTION_INVALID_REQUEST',400);}
  finally {reader.releaseLock();}
}
export async function GET(request: Request) {
  try {const current=await scope(request);return current.response ?? json(await readInrAgentDailyOption(current.access!));}
  catch (error) {return failed(error);}
}
export async function POST(request: Request) {
  try {
    let origin: URL;try {origin=new URL(request.headers.get('origin')??'');} catch {throw new InrAgentDailyOptionError('DAILY_OPTION_ORIGIN_REJECTED',403);}
    if (origin.origin!==new URL(request.url).origin || request.headers.get('sec-fetch-site')==='cross-site') throw new InrAgentDailyOptionError('DAILY_OPTION_ORIGIN_REJECTED',403);
    const current=await scope(request);if (current.response) return current.response;
    const value=await body(request),keys=Object.keys(value).sort().join(',');
    if (keys==='action,enabled' && value.action==='quote' && typeof value.enabled==='boolean') return json(await quoteInrAgentDailyOption(current.access!,value.enabled));
    if (keys==='action,quoteId' && value.action==='confirm' && typeof value.quoteId==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value.quoteId)) return json(await confirmInrAgentDailyOption(current.access!,value.quoteId));
    throw new InrAgentDailyOptionError('DAILY_OPTION_INVALID_REQUEST',400);
  } catch (error) {return failed(error);}
}
