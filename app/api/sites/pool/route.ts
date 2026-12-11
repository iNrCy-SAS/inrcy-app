import { SITE_PROJECT_HTTP_MAX_BYTES } from "@/lib/sites/siteProjectLimits";
import { requireSiteAccess, requireSiteMutation, readSiteBody, siteError, siteId, siteJson } from "@/lib/sites/access";
import { finalizeWordPressPoolAssignment, readCurrentWordPressPoolAssignment, reconcileWordPressPoolReservation, quarantineRejectedWordPressPoolCandidate, WordPressPoolCandidateRejectedError, deferUnavailableWordPressPoolCandidate, WordPressPoolPrecommitInspectionUnavailableError } from "@/lib/sites/poolAssignments";
import { readCurrentWordPressPoolReservation, releaseWordPressPoolReservation } from "@/lib/sites/poolStore";
import { commonPoolProjectHash, readCurrentCommonPoolDemand } from "@/lib/sites/commonSqlPoolDemands";
import { readWordPressStoredConnection } from "@/lib/sites/store";
import { WordPressPoolError } from "@/lib/sites/poolContracts";
import { requireSiteCreationAccess } from "@/lib/sites/creationAccess";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(request: Request) {
  try {
    const access = await requireSiteAccess(request);
    const keys = new URL(request.url).searchParams.getAll("idempotencyKey");
    if (keys.length > 1) throw new WordPressPoolError("SITE_POOL_INVALID_REQUEST", 400);
    const idempotencyKey = keys.length ? siteId(keys[0]) : undefined;
    const assignment = await readCurrentWordPressPoolAssignment(request);
    const demand = await readCurrentCommonPoolDemand(request, idempotencyKey);
    const existing = assignment ? null : await readWordPressStoredConnection(access.accountId);
    return siteJson({ok:true,accountId:access.accountId,assignment,request:demand,existingConnection:Boolean(existing)});
  } catch (error) { return siteError(error); }
}
export async function POST(request: Request) {
  try {
    const access = await requireSiteAccess(request), limited = await requireSiteMutation(request,access);
    if (limited) return limited;
    const body = await readSiteBody(request, SITE_PROJECT_HTTP_MAX_BYTES), current = await readCurrentWordPressPoolReservation(access);
    if (body.action === "release") {
      if (!current || current.id !== siteId(body.assignmentId) || current.status !== "reserved") throw new WordPressPoolError("SITE_POOL_CONFLICT");
      await releaseWordPressPoolReservation(await requireSiteAccess(request),current);
      return siteJson({ok:true,accountId:access.accountId,assignment:null,request:null});
    }
    if (body.action !== "prepare") throw new WordPressPoolError("SITE_POOL_INVALID_REQUEST",400);
    await requireSiteCreationAccess(request);
    const idempotencyKey = siteId(body.idempotencyKey), projectHash = commonPoolProjectHash(body.projectHash);
    // Historical accepted reservations may reconcile; no new WordPress creation is admitted.
    const demand = await readCurrentCommonPoolDemand(request,idempotencyKey);
    if (!demand) return siteJson({ok:false,code:"SITE_CREATION_PROVIDER_RETIRED",error:"Les nouvelles créations sont publiées directement depuis iNrCy."},410);
    if (demand.projectHash !== projectHash) throw new WordPressPoolError("SITE_POOL_CONFLICT");
    if (!current && demand?.status === "waiting") return siteJson({ok:true,accountId:access.accountId,assignment:null,request:demand});
    if (current?.status === "reserved" && demand && (demand.projectHash !== projectHash || demand.assignmentId !== current.id)) throw new WordPressPoolError("SITE_POOL_CONFLICT");
    if (current?.status === "reserved" && Date.parse(current.lease_expires_at) <= Date.now()) await reconcileWordPressPoolReservation(request,current);
    const reserved = await readCurrentWordPressPoolAssignment(request);
    if (!reserved || reserved.status === "released" || !current && demand?.assignmentId !== reserved.id) throw new WordPressPoolError("SITE_POOL_CONFLICT");
    let assignment;
    try { assignment = reserved.status === "assigned" ? reserved : await finalizeWordPressPoolAssignment(request,reserved.id); }
    catch (issue) {
      if (!(issue instanceof WordPressPoolCandidateRejectedError || issue instanceof WordPressPoolPrecommitInspectionUnavailableError) || !demand || demand.assignmentId !== reserved.id || demand.projectHash !== projectHash) throw issue;
      if(issue instanceof WordPressPoolPrecommitInspectionUnavailableError)await deferUnavailableWordPressPoolCandidate(request,issue);
      else await quarantineRejectedWordPressPoolCandidate(request,issue);
      const waiting = await readCurrentCommonPoolDemand(request,idempotencyKey);
      if (!waiting || waiting.id !== demand.id || waiting.status !== "waiting" || waiting.projectHash !== projectHash) throw new WordPressPoolError("SITE_POOL_RECONCILIATION_REQUIRED");
      return siteJson({ok:true,accountId:access.accountId,assignment:null,request:waiting});
    }
    return siteJson({ok:true,accountId:access.accountId,assignment,request:demand?.projectHash===projectHash?demand:null});
  } catch (error) { return siteError(error); }
}
