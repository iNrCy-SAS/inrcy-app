import { randomUUID } from "node:crypto";
import { decryptToken, encryptToken } from "@/lib/oauthCrypto";
import { claimPageOperation, readPageGenerationReceipt, writeWordPressPage } from "@/lib/sites/wordpressPageReceipt";
import { requireSiteAccess, requireSiteMutation, readSiteBody, siteJson, SiteApiError } from "@/lib/sites/access";
import { SITE_PAGE_CREDITS } from "@/lib/sites/siteCreditPricing";
import { siteEditOperation } from "@/lib/sites/siteEditAllowance";
import { requireWorkspacePath } from "@/lib/sites/siteWorkspacePath";
import type { WordPressPageDraft } from "@/lib/sites/wordpressContent";
import { preparePageBrief, generatePageDraft } from "@/lib/sites/wordpressPageAi";
import { resolveWorkspaceConnection, workspaceTarget, revalidateWorkspaceContext, workspaceError, type SiteWorkspaceContext } from "@/lib/sites/workspaceAccess";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

function parse(body: Record<string, unknown>) {
  const { mode, title, instruction = "", locale = "", excerpt = "", content } = body;
  const keys = ["mode", "connectionId", "connectionVersion", "title", ...(mode === "create" ? ["excerpt", "content"] : ["instruction", "locale"])];
  if (Object.keys(body).some(k => !keys.includes(k)) || typeof title !== "string" || !title.trim() || title.trim().length > 180
    || /[<>\[\]\p{Cc}\p{Cs}]/u.test(title.trim())) throw new SiteApiError("SITE_INVALID_REQUEST");
  if (mode === "ai" || mode === "recover") {
    if (typeof instruction !== "string" || instruction.trim().length > 2000 || typeof locale !== "string"
      || locale && !/^[a-z]{2}(?:-[a-z]{2})?$/iu.test(locale)) throw new SiteApiError("SITE_INVALID_REQUEST");
    return { mode: "ai", recover: mode === "recover", title: title.trim(), instruction: instruction.trim(), locale } as const;
  }
  if (mode !== "create" || typeof content !== "string" || typeof excerpt !== "string") throw new SiteApiError("SITE_INVALID_REQUEST");
  return { mode, draft: { title: title.trim(), excerpt: excerpt.trim(), content: content.trim() } } as const;
}

async function guard(request: Request, context: SiteWorkspaceContext) {
  await revalidateWorkspaceContext(request, context);
  await requireWorkspacePath(context, "connect", request.signal);
  request.signal.throwIfAborted();
}

function savedCopy(receipt: Awaited<ReturnType<typeof readPageGenerationReceipt>>) {
  const saved = JSON.parse(decryptToken(String(receipt.result?.encrypted)));
  if (saved.hash !== receipt.hash || saved.key !== (receipt.result?.key ?? receipt.lockId)) throw new SiteApiError("SITE_STORAGE_UNAVAILABLE", 503);
  return { draft: saved.draft as WordPressPageDraft, replayed: true };
}

async function suggest(request: Request, context: SiteWorkspaceContext, input: Extract<ReturnType<typeof parse>, { mode: "ai" }>) {
  const brief = await preparePageBrief(context, input.title, input.instruction, input.locale, request.signal);
  const parts = [context.actorId, context.connection.id, context.connection.version, brief.input];
  if (input.recover) return savedCopy(await readPageGenerationReceipt(context.accountId, parts));
  const receipt = await claimPageOperation(context.accountId, "ai", parts);
  const { hash } = receipt;
  if (receipt.state === "running") throw new SiteApiError("SITE_CHANGE_STATE_CONFLICT", 409);
  const key = typeof receipt.result?.key === "string" ? receipt.result.key : receipt.lockId;
  const bill = (event: "reserve" | "release" | "complete") => siteEditOperation(context, key, hash, event, SITE_PAGE_CREDITS);
  if (receipt.state === "completed") {
    const saved = savedCopy(receipt);
    await bill("complete");
    return saved;
  }

  let reserved = false, released = false, draft: WordPressPageDraft;
  try {
    await guard(request, context);
    // Only the exclusive execution lease reaches this point. After a lost
    // reserve acknowledgement the same wallet key still owns the reservation.
    const reservation = await bill("reserve");
    released = reservation.state === "released";
    if (reservation.state !== "reserved") throw new SiteApiError("SITE_CHANGE_STATE_CONFLICT", 409);
    reserved = true;
    request.signal.throwIfAborted();
    draft = await generatePageDraft(context.accountId, brief);
    await guard(request, context);
    // Persist the encrypted review before settling so a lost response can
    // recover the exact copy and settle the same charge without regenerating.
    await receipt.save({ key, encrypted: encryptToken(JSON.stringify({ hash, key, draft })) });
  } catch (error) {
    if (reserved) await bill("release");
    // A released wallet entry is terminal. An ambiguous reserve keeps its key.
    await receipt.retry({ key: reserved || released ? randomUUID() : key });
    throw error;
  }
  await bill("complete");
  return { draft };
}

export async function POST(request: Request) {
  try {
    const access = await requireSiteAccess(request);
    const limited = await requireSiteMutation(request, access);
    if (limited) return limited;
    const body = await readSiteBody(request, 131072);
    const input = parse(body);
    const context = await resolveWorkspaceConnection(access, workspaceTarget(body));
    const result = input.mode === "ai" ? await suggest(request, context, input)
      : await writeWordPressPage(context, { action: "create", draft: input.draft }, request.signal, () => revalidateWorkspaceContext(request, context));
    await guard(request, context);
    return siteJson({ ok: true, accountId: access.accountId, ...result });
  } catch (error) { return workspaceError(error); }
}
