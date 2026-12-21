import { requireSiteAccess, requireSiteMutation, readSiteBody, siteJson, SiteApiError } from "@/lib/sites/access";
import { insertSiteChange, listSiteChanges, normalizeSitePatch, readSiteChange, siteChangeDto } from "@/lib/sites/changeStore";
import { readWordPressAlignmentFormat, readWordPressContent, type AlignmentProof } from "@/lib/sites/wordpressContent";
import { isBlockOperation, type BlockProof } from "@/lib/sites/wordpressBlocks";
import { verifyWordPressCompanion } from "@/lib/sites/wordpress";
import { generateSiteImprovement } from "@/lib/sites/siteImprovementAi";
import { resolveWorkspaceConnection, workspaceTarget, siteContentId, siteContentKind, siteRevision, revalidateWorkspaceContext, workspaceError } from "@/lib/sites/workspaceAccess";
import { createHash } from "node:crypto";
import { siteEditOperation } from "@/lib/sites/siteEditAllowance";
import { SITE_EDIT_CREDITS, SITE_SEO_CREDITS } from "@/lib/sites/siteCreditPricing";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;
const NO_PROPOSAL = new Set(["SITE_WORDPRESS_REQUEST_UNCLEAR","SITE_WORDPRESS_REQUEST_UNSUPPORTED","SITE_NOTHING_TO_APPLY",
  "SITE_AI_INVALID_RESPONSE","SITE_INVALID_PATCH","SITE_CONTENT_CHANGED","SITE_CONTENT_UNSUPPORTED"]);
function proposalKey(hash: string) {
  return [hash.slice(0,8),hash.slice(8,12),"8"+hash.slice(13,16),"8"+hash.slice(17,20),hash.slice(20,32)].join("-");
}

// The provider admission callback can discover a saved retry. End generation
// before dispatching or re-reading the public page.
class SavedSeoProposal extends Error {
  constructor(readonly response: Response) { super("Saved SEO proposal"); }
}
export async function POST(request: Request) {
  if (request.headers?.get?.("accept") !== "application/x-ndjson") return propose(request);
  const encoder = new TextEncoder();
  let closed = false;
  const stream = new ReadableStream<Uint8Array>({
    cancel() { closed = true; },
    async start(controller) {
      const send = (payload: unknown) => {
        if (!closed) controller.enqueue(encoder.encode(JSON.stringify(payload) + "\n"));
      };
      try {
        const response = await propose(request, progress => send({ progress }));
        send({ result: await response.json() });
      } catch {
        send({ result: { ok: false, code: "SITE_REQUEST_FAILED" } });
      } finally { if (!closed) controller.close(); }
    },
  });
  return new Response(stream, { headers: {
    "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "private, no-store, no-transform",
    "X-Accel-Buffering": "no", "Vary": "Accept, Cookie",
  } });
}

async function propose(request: Request, progress?: (percent: number) => void) {
  let releaseUnwritten: (() => Promise<unknown>) | undefined;
  try {
    const access = await requireSiteAccess(request);
    const limited = await requireSiteMutation(request, access);
    if (limited) return limited;
    const body = await readSiteBody(request, 524288);
    if (body.mode !== "manual" && body.mode !== "ai") throw new SiteApiError("SITE_INVALID_REQUEST");
    // Truncating a command could discard a qualifier or a second operation.
    if (body.mode === "ai" && typeof body.instruction === "string" && body.instruction.trim().length>2000) throw new SiteApiError("SITE_WORDPRESS_REQUEST_UNCLEAR",422);
    if (body.objective !== undefined && (body.mode !== "ai" || body.objective !== "seo")) throw new SiteApiError("SITE_INVALID_REQUEST");
    // The browser may request one forward operation. Only the stored history
    // can authorize its inverse, and only the server can issue an alignment.
    if (body.blockProof !== undefined || body.alignment !== undefined) throw new SiteApiError("SITE_INVALID_REQUEST");
    let blockProof: BlockProof | undefined;
    if (body.blockOperation !== undefined) {
      if (body.mode !== "manual" || !isBlockOperation(body.blockOperation)) throw new SiteApiError("SITE_INVALID_REQUEST");
      if (!body.patch || typeof body.patch !== "object" || Object.keys(body.patch).join() !== "content") throw new SiteApiError("SITE_INVALID_PATCH", 422);
      blockProof = { operation: body.blockOperation, reverse: false };
    }
    const seo = body.objective === "seo";
    if (body.cost !== undefined || body.mode === "ai" && !seo && typeof body.instruction === "string" && /^\s*\[SEO:/iu.test(body.instruction)) {
      throw new SiteApiError("SITE_INVALID_REQUEST");
    }
    const cost = seo ? SITE_SEO_CREDITS : SITE_EDIT_CREDITS;
    const ref = { kind: siteContentKind(body.kind), id: siteContentId(body.contentId) };
    const revision = siteRevision(body.revision);
    const context = await resolveWorkspaceConnection(access, workspaceTarget(body));
    // Verify persistence before attempting a paid generation or preparing an external write.
    await listSiteChanges(context, ref.kind, ref.id, 1, 1);
    progress?.(12);
    const instruction = typeof body.instruction === "string" && body.instruction.trim() ? body.instruction.trim().slice(0,2000) : "Améliore la clarté et la précision des textes, sans changer les faits ni la structure.";
    const locale = typeof body.locale === "string" ? body.locale.slice(0,12) : undefined;
    let inputHash = createHash("sha256").update(JSON.stringify([seo ? "wp-proposal-seo-v1" : "wp-proposal-v1",access.accountId,context.connection.id,context.connection.version,context.siteUrl,ref.kind,ref.id,revision,locale,instruction])).digest("hex");
    // The same reviewed request gets one proposal id across tabs and lost HTTP responses.
    let proposalId = proposalKey(inputHash);
    const replay = async () => {
      try {
        const previous = await readSiteChange(context,proposalId);
        if (previous.source !== "ai" || previous.base_revision !== revision || previous.connection_id !== context.connection.id
          || previous.content_kind !== ref.kind || previous.content_id !== ref.id) throw new SiteApiError("SITE_CHANGE_STATE_CONFLICT",409);
        await verifyWordPressCompanion(context.credentials, request.signal);
        await revalidateWorkspaceContext(request,context);
        // A colleague can recover the same proposal. Settle the original
        // reservation with the recorded author, who is never supplied by the browser.
        if (previous.created_by) await siteEditOperation({accountId:access.accountId,actorId:previous.created_by},proposalId,inputHash,"complete",cost);
        return siteJson({ok:true,accountId:access.accountId,change:siteChangeDto(previous),replayed:true});
      } catch (error) {
        if (!(error instanceof SiteApiError) || error.code !== "SITE_CHANGE_NOT_FOUND") throw error;
      }
    };
    if (body.mode === "ai") {
      const previous = await replay();
      if (previous) return previous;
    }
    const document = await readWordPressContent(context.credentials, ref, { signal: request.signal });
    if (document.revision !== revision) throw new SiteApiError("SITE_CONTENT_CHANGED", 409);
    progress?.(24);
    let patch, alignment: AlignmentProof | undefined, summary = typeof body.instruction === "string" ? body.instruction.slice(0, 800) : "";
    let seoProjection: {before: number; after: number; corrected: string[]} | undefined;
    if (body.mode === "ai") {
      const generated = await generateSiteImprovement(access.accountId, document,instruction,locale,
        block => readWordPressAlignmentFormat(context.credentials, block, AbortSignal.timeout(10000)),async () => {
          await revalidateWorkspaceContext(request,context);
          request.signal.throwIfAborted();
          let reservation = await siteEditOperation(access,proposalId,inputHash,"reserve",cost);
          // Keep the original and recheck IDs recoverable. A new measurement
          // after the heading/Elementor fix is safe only when BOTH old attempts
          // were definitively released. Never skip a pending or paid request.
          for (const prefix of ["wp-seo-recheck:", "wp-seo-visible-text-v2:"]) {
            if (!seo || reservation.state !== "released" || !instruction.startsWith("[SEO:all]")) break;
            inputHash = createHash("sha256").update(prefix + inputHash).digest("hex");
            proposalId = proposalKey(inputHash);
            const previous = await replay();
            if (previous) throw new SavedSeoProposal(previous);
            request.signal.throwIfAborted();
            reservation = await siteEditOperation(access,proposalId,inputHash,"reserve",cost);
          }
          if (seo && reservation.state === "released") throw new SiteApiError("SITE_NOTHING_TO_APPLY",422);
          if (!reservation.claimed || reservation.state !== "reserved") throw new SiteApiError("SITE_CHANGE_STATE_CONFLICT",409);
          progress?.(48);
          releaseUnwritten = () => siteEditOperation(access,proposalId,inputHash,"release",cost);
          if (request.signal.aborted) {
            await siteEditOperation(access,proposalId,inputHash,"release",cost);
            request.signal.throwIfAborted();
          }
        },seo ? "seo" : undefined,request.signal,progress);
      progress?.(84);
      seoProjection = generated.seoProjection;
      patch = generated.patch; summary = generated.summary; alignment = generated.alignment; blockProof = generated.blockProof;
    } else patch = normalizeSitePatch(body.patch);
    // A disconnected tab can still retrieve its paid proposal. Saving this
    // review does not modify WordPress and still rechecks membership and revision.
    const finish = body.mode === "ai" ? new Request(request.url,{headers:request.headers,signal:AbortSignal.timeout(15000)}) : request;
    finish.signal.throwIfAborted();
    await revalidateWorkspaceContext(finish, context);
    const current = await readWordPressContent(context.credentials, ref, { signal: finish.signal });
    if (current.revision !== revision) throw new SiteApiError("SITE_CONTENT_CHANGED", 409);
    progress?.(92);
    await revalidateWorkspaceContext(finish, context);
    const row = await insertSiteChange(context, document, patch, body.mode, summary, null, alignment,
      body.mode === "ai" ? proposalId : undefined, blockProof);
    releaseUnwritten = undefined;
    progress?.(97);
    if (body.mode === "ai") await siteEditOperation(access,proposalId,inputHash,"complete",cost);
    return siteJson({ ok: true, accountId: access.accountId, change: siteChangeDto(row), ...(seoProjection ? {seoProjection} : {}) });
  } catch (error) {
    if (error instanceof SavedSeoProposal) return error.response;
    if (releaseUnwritten && error instanceof SiteApiError && NO_PROPOSAL.has(error.code)) {
      try { await releaseUnwritten(); } catch (accountingError) { return workspaceError(accountingError); }
    }
    return workspaceError(error);
  }
}
