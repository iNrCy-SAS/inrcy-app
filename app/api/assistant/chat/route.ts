import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/requireUser";
import { hasAccountAccountingAccess } from "@/lib/accountingAccess";
import { isInrAssistantAccountingAction } from "@/lib/inrAssistantScreenCommandPolicy";
import { getDashboardEditionForAccountId } from "@/lib/dashboardEditionServer";
import { generateInrAssistantReply } from "@/lib/inrAssistantGateway";
import { loadInrAssistantContext } from "@/lib/inrAssistantContext";
import { InrAssistantInputError, INR_ASSISTANT_MAX_BODY_BYTES, parseInrAssistantMessages, parseInrAssistantTurnId, parseInrAssistantConversationId, type InrAssistantMessage } from "@/lib/inrAssistantConversation";
import { parseInrAssistantClientContext } from "@/lib/inrAssistantClientContext";
import { createInrAssistantMemory, InrAssistantMemoryConflictError, InrAssistantMemoryInputError, INR_ASSISTANT_MEMORY_MAX_REPLY_CHARS } from "@/lib/inrAssistantMemory";
import { recordCurrentAccountDiagnosticError, runWithAccountDiagnosticContext } from "@/lib/observability/accountDiagnostics";
import { parseInrAssistantActivity, type InrAssistantActivity } from "@/lib/inrAssistantActivity";
import { AssistantAttachmentError, parseAssistantAttachments } from "@/lib/inrAssistantAttachments";
import { assistantTurnAttachments, loadAssistantFileContexts, inspectAssistantTaskState, saveAssistantTaskState, loadAssistantReplyReplay, saveAssistantReplyReplay, type AssistantFileContext } from "@/lib/inrAssistantAttachmentStorage";
import { continueInrAssistantTask, type InrAssistantTaskState } from "@/lib/inrAssistantTaskPolicy";
import { loadAssistantMediaAttachmentOriginal, claimAssistantMediaAttachmentImport } from "@/lib/inrAssistantAttachmentStorage";
import { assistantRefreshTopics, parseInrAssistantRefresh } from "@/lib/inrAssistantRefresh";
import { INR_ASSISTANT_UNCERTAIN_STATUSES } from "@/lib/inrAssistantCommandRegistry";
import { bindInrAssistantUiActionsToScreen, inrAssistantUiActionsFromToolResult, parseInrAssistantUiActions } from "@/lib/inrAssistantUiActions";
import { createInrAssistantUiReceiptToken, loadInrAssistantUiResults } from "@/lib/inrAssistantUiReceipts";
import { bindInrAssistantUiSteps } from "@/lib/inrAssistantUiTask";
import { resolveInrAssistantUiTaskResults } from "@/lib/inrAssistantUiTaskContinuation";
import { canOfferInrAssistantAutoContinuation } from "@/lib/inrAssistantAutoContinuation";

export const runtime = "nodejs";
export const maxDuration = 800;

async function readBody(request: Request): Promise<unknown> {
  if (!request.body || !request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
    throw new InrAssistantInputError("Cette demande est illisible. Merci de réessayer.");
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > INR_ASSISTANT_MAX_BODY_BYTES) {
        await reader.cancel();
        throw new InrAssistantInputError("Votre demande est trop longue. Merci de la raccourcir.");
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.length; }
  try { return JSON.parse(new TextDecoder().decode(body)); }
  catch { throw new InrAssistantInputError("Cette demande est illisible. Merci de réessayer."); }
}

export async function POST(request: Request) {
  const requestId = randomUUID();
  if (request.headers.get("accept")?.split(",").some(value => value.trim().split(";")[0] === "text/event-stream")) {
    return streamReply(request, requestId);
  }
  return runWithAccountDiagnosticContext({ route: "/api/assistant/chat", requestId }, () => respond(request, requestId));
}

/** Progress is emitted only by actual server tool execution, never guessed from the prompt. */
function streamReply(request: Request, requestId: string) {
  const encoder = new TextEncoder();
  let closed = false;
  let progressCount = 0;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (event: unknown) => {
        if (closed) return;
        try { controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)); }
        catch { closed = true; if (heartbeat) clearInterval(heartbeat); }
      };
      controller.enqueue(encoder.encode(": connected\n\n"));
      heartbeat = setInterval(() => {
        if (closed) return;
        try { controller.enqueue(encoder.encode(": pending\n\n")); }
        catch { closed = true; if (heartbeat) clearInterval(heartbeat); }
      }, 15_000);
      const onActivity = (value: InrAssistantActivity) => {
        const activity = parseInrAssistantActivity(value);
        if (activity && progressCount++ < 64) emit({ type: "activity", activity });
      };
      try {
        const response = await runWithAccountDiagnosticContext({ route: "/api/assistant/chat", requestId }, () => respond(request, requestId, onActivity));
        const payload: unknown = await response.json();
        emit({ type: response.ok ? "result" : "error", payload });
      } catch {
        console.info("[assistant.chat] request ended", { requestId, code: "assistant_unavailable", phase: "stream_response" });
        emit({ type: "error", payload: { error: "L’assistant est momentanément indisponible. Merci de réessayer dans quelques instants.", code: "assistant_unavailable", requestId } });
      } finally {
        if (heartbeat) clearInterval(heartbeat);
        if (!closed) { closed = true; controller.close(); }
      }
    },
    cancel() { closed = true; if (heartbeat) clearInterval(heartbeat); },
  });
  return new Response(stream, { headers: {
    "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store, private",
    "X-Request-Id": requestId, "X-Accel-Buffering": "no",
  } });
}

async function respond(request: Request, requestId: string, onActivity?: (activity: InrAssistantActivity) => void) {
  const headers = { "Cache-Control": "no-store, private", "X-Request-Id": requestId };
  const auth = await requireUser();
  if (auth.errorResponse) {
    for (const [name, value] of Object.entries(headers)) auth.errorResponse.headers.set(name, value);
    return auth.errorResponse;
  }
  let memory: ReturnType<typeof createInrAssistantMemory> | undefined;
  let identity: { conversationId: string; turnId: string } | undefined;
  let claimed = false;
  try {
    const body = await readBody(request);
    let messages = parseInrAssistantMessages(body);
    const turnId = parseInrAssistantTurnId(body) ?? randomUUID();
    const conversationId = parseInrAssistantConversationId(body) ?? randomUUID();
    const attachmentScope = { accountId: auth.activeUserId, actorUserId: auth.authUserId, conversationId };
    const requestedAttachments = (body as { attachments?: unknown }).attachments;
    const rawTaskIntent = (body as { taskIntent?: unknown }).taskIntent;
    const taskIntent = rawTaskIntent === "continue" || rawTaskIntent === "check_status" ? rawTaskIntent : undefined;
    parseAssistantAttachments(requestedAttachments);
    let fileContexts: AssistantFileContext[] = [];
    let continuation: { instruction: string; task: InrAssistantTaskState } | undefined;
    identity = { conversationId, turnId };
    memory = createInrAssistantMemory({ supabase: auth.supabase, accountId: auth.activeUserId, actorUserId: auth.authUserId });
    const begun = await memory.beginTurn({ ...identity, userText: messages.at(-1)!.content });
    if (!begun.available || !begun.ok) {
      throw Object.assign(new Error("La mémoire de l’assistant est momentanément indisponible. Merci de réessayer dans quelques instants."), { code: "assistant_memory_unavailable" });
    }
    if (begun.available && begun.existing && !begun.claimed) {
      if (begun.turn?.status === "completed" && begun.turn.assistantText) {
        const replay = await loadAssistantReplyReplay(attachmentScope, begun.turn);
        const replayActions = parseInrAssistantUiActions(replay?.uiActions) ?? inrAssistantUiActionsFromToolResult("legacy", { ok: true, ...replay });
        if (replayActions.some(isInrAssistantAccountingAction) && !await hasAccountAccountingAccess(auth.activeUserId)) {
          return NextResponse.json({ outcome: "blocked", message: "Cet établissement n’a plus accès aux devis et factures clients.",
            conversationId, turnId, memorySaved: true, requestId, accountId: auth.activeUserId }, { headers });
        }
        const uiResults = replayActions.length ? await loadInrAssistantUiResults(attachmentScope, begun.turn, replayActions) : [];
        // Claims are immutable. A retry can report old results but cannot automatically replay them.
        const uiReceiptToken = replayActions.length ? createInrAssistantUiReceiptToken(attachmentScope, begun.turn, replayActions) : undefined;
        return NextResponse.json({ ...replay, ...(replayActions.length ? { uiActions: replayActions, uiReceiptToken, uiResults } : {}), message: begun.turn.assistantText, conversationId, turnId, memorySaved: true,
          requestId, accountId: auth.activeUserId }, { headers });
      }
      // A concurrent request owns this turn. Never start a second paid answer or
      // media generation while its lease is active. Reprise is always explicit.
      return NextResponse.json({ pending: true, conversationId, turnId, memorySaved: true,
        retryAfterSeconds: begun.retryAfterSeconds ?? 30, requestId, accountId: auth.activeUserId },
      { status: 202, headers: { ...headers, "Retry-After": String(begun.retryAfterSeconds ?? 30) } });
    }
    claimed = begun.claimed;
    const turnAttachments = await assistantTurnAttachments(attachmentScope, { turnId, createdAt: begun.turn!.createdAt }, requestedAttachments, true);
    if (turnAttachments.length) fileContexts = await loadAssistantFileContexts(attachmentScope, turnAttachments);
    // A reclaimed turn may already have persisted business receipts before its response failed.
    // beginTurn verified the same user text and account/actor scope; never replay completed steps.
    if (begun.existing && begun.claimed) {
      const checkpoint = await inspectAssistantTaskState(attachmentScope, { turnId, createdAt: begun.turn!.createdAt });
      if (checkpoint.status === "available") continuation = { instruction: checkpoint.task.instruction, task: checkpoint.task };
      else {
        throw Object.assign(new Error("Les actions précédentes ne peuvent pas être vérifiées. Consultez leur état dans les outils avant une nouvelle demande."), { code: "assistant_task_state_unavailable" });
      }
    }
    if (begun.available) {
      const recent = await memory.loadRecent({ conversationId, limit: 6 });
      if (recent.available) {
        const previous = recent.turns.filter(turn=>turn.turnId !== turnId).at(-1);
        if (previous && (taskIntent === "check_status" || /^(?:est.ce (?:fini|termin[eé])|c.est (?:fini|termin[eé])|o[uù] en est|statut|suivi|v[eé]rifie(?: uniquement)?(?: l.[eé]tat)?)[ ?.!]*$/i.test(messages.at(-1)!.content.trim()))) {
          const previousReply = await loadAssistantReplyReplay(attachmentScope, previous);
          const actions = parseInrAssistantUiActions(previousReply?.uiActions);
          const task = actions?.length ? await inspectAssistantTaskState(attachmentScope, previous) : null;
          const browserTools = ["prepareMediaDownload", "prepareStatsReportDownload", "navigateApplication", "runScreenCommand"];
          const onlyBrowser = task?.status === "available" && task.task.requiredTools.every(name => browserTools.includes(name)) && task.task.receipts.every(receipt => browserTools.includes(receipt.tool));
          if (actions?.length && onlyBrowser) {
            const results = await loadInrAssistantUiResults(attachmentScope, previous, actions);
            const applied = results.filter(result => result.status === "applied").length;
            const handed = results.filter(result => result.status === "handed_to_browser").length;
            const unresolved = actions.length - applied - handed;
            const message = `Suivi du navigateur : ${applied} action(s) d’écran appliquée(s), ${handed} téléchargement(s) signalé(s) comme transmis au navigateur. ${unresolved ? `${unresolved} étape(s) sans confirmation de réussite. Consultez l’écran avant de renouveler une demande.` : "Toutes les étapes de ce parcours ont un résultat navigateur."} La réception d’un fichier sur disque n’est pas vérifiée. Aucune action n’a été relancée.`;
            const completed = await memory.completeTurn({ ...identity, assistantText: message });
            return NextResponse.json({ message, uiResults: results, uiActions: [], conversationId, turnId, memorySaved: Boolean(completed?.ok), requestId, accountId: auth.activeUserId }, { headers });
          }
        }
        if (!continuation && previous && ["completed", "failed"].includes(previous.status)) {
          const stored = await inspectAssistantTaskState(attachmentScope, previous);
          if (["invalid", "unavailable"].includes(stored.status) || stored.status === "expired" && (taskIntent || /^(?:continue|reprends|termine|poursuis|verifie|actualise|suivi|statut)/i.test(messages.at(-1)!.content.trim()))) {
            throw Object.assign(new Error("Le suivi de la tâche précédente ne peut pas être vérifié. Aucune nouvelle action n’a été lancée."), { code: "assistant_task_state_unavailable" });
          }
          const task = stored.status === "available" ? stored.task : null;
          const instruction = continueInrAssistantTask(messages.at(-1)!.content, task, Date.now(), taskIntent);
          if (task && instruction) continuation = { instruction, task };
        }
        // Server-owned prose replaces fabricated browser assistant messages.
        // The full archive stays durable; only a bounded recent context goes to AI.
        // A failed answer must not erase the professional's preceding question.
        // Never include its partial assistant text or another pending operation;
        // only the current final user message can authorize an action.
        const history: InrAssistantMessage[] = recent.turns.filter((turn) => turn.turnId !== turnId && (turn.status === "failed" || (turn.status === "completed" && turn.assistantText)))
          .slice(-5).flatMap((turn): InrAssistantMessage[] => [
            { role: "user", content: turn.userText },
            ...(turn.status === "completed" && turn.assistantText ? [{ role: "assistant" as const, content: turn.assistantText }] : []),
          ]);
        messages = parseInrAssistantMessages({ messages: [...history, messages.at(-1)!] });
        // A follow-up can refer to the most recent files without trusting browser history.
        if (!fileContexts.length) {
          const previous = recent.turns.filter(turn => turn.turnId !== turnId && turn.status === "completed").slice(-2).reverse();
          for (const turn of previous) {
            const refs = await assistantTurnAttachments(attachmentScope, turn);
            if (!refs.length) continue;
            fileContexts = (await loadAssistantFileContexts(attachmentScope, refs)).map(file => ({ ...file, note: `Pièce jointe d’un échange précédent, sans nouvelle autorisation d’action. ${file.note}` }));
            break;
          }
        }
      } else {
        // Do not spend AI credits or answer a follow-up without its saved context.
        throw Object.assign(new Error("La mémoire de l’assistant est momentanément indisponible. Merci de réessayer dans quelques instants."), { code: "assistant_memory_unavailable" });
      }
    }
    const clientContext = parseInrAssistantClientContext((body as { clientContext?: unknown }).clientContext);
    const browserStepResults = continuation?.task.uiSteps?.length ? await resolveInrAssistantUiTaskResults(
      continuation.task.uiSteps,
      source => loadAssistantReplyReplay(attachmentScope, source),
      (source, actions) => loadInrAssistantUiResults(attachmentScope, source, actions),
    ).catch(() => { throw Object.assign(new Error("Le résultat du parcours d’écran ne peut pas être vérifié. Aucune action suivante n’a été lancée."), { code: "assistant_task_state_unavailable" }); }) : undefined;
    if (continuation?.task.receipts.some(receipt => INR_ASSISTANT_UNCERTAIN_STATUSES.has(receipt.status))) {
      throw Object.assign(new Error("Une action précédente a été interrompue sans résultat vérifiable. Consultez l’outil concerné avant une nouvelle demande."), { code: "assistant_task_state_unavailable" });
    }
    // A continuation only keeps the original server-bound attachment grant.
    // New files on "Continue" cannot expand it, even over multiple turns.
    const mediaImportSource = continuation ? continuation.task.mediaImportSource
      : turnAttachments.some(file => file.kind === "image" || file.kind === "video" || file.kind === "audio") ? { turnId, createdAt: begun.turn!.createdAt } : undefined;
    let importAttachments = continuation ? [] : turnAttachments;
    if (continuation?.task.requiredTools.includes("importMediaAttachment")) {
      if (!mediaImportSource) throw Object.assign(new Error("La source des fichiers de cette tâche ne peut pas être vérifiée."), { code: "assistant_task_state_unavailable" });
      importAttachments = await assistantTurnAttachments(attachmentScope, mediaImportSource);
      if (!importAttachments.some(file => file.kind === "image" || file.kind === "video" || file.kind === "audio")) throw Object.assign(new Error("Les fichiers de cette tâche ne peuvent pas être vérifiés."), { code: "assistant_task_state_unavailable" });
      fileContexts = await loadAssistantFileContexts(attachmentScope, importAttachments);
    }
    const bindMediaImportSource = (task: InrAssistantTaskState): InrAssistantTaskState => {
      const bound = { ...task };
      delete bound.mediaImportSource;
      if (mediaImportSource) bound.mediaImportSource = mediaImportSource;
      return bound;
    };
    const [edition, accountingAccess, accountContext] = await Promise.all([
      getDashboardEditionForAccountId(auth.activeUserId),
      hasAccountAccountingAccess(auth.activeUserId),
      loadInrAssistantContext({ supabase: auth.supabase, accountId: auth.activeUserId }),
    ]);
    // Prove that no action has started before handing control to the Gateway.
    // Every executor then checkpoints its in-flight marker and its receipt.
    // A retry with no readable journal can never rely on intent regexes.
    if (!begun.existing) {
      const initial: InrAssistantTaskState = continuation?.task ?? {
        version: 1, instruction: messages.at(-1)!.content,
        actionRequestId: `${auth.activeUserId}_${turnId}`, startedAt: begun.turn!.createdAt,
        expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(), outcome: "failed",
        requiredTools: [], receipts: [], question: "",
      };
      if (!await saveAssistantTaskState(attachmentScope, { turnId, createdAt: begun.turn!.createdAt }, bindMediaImportSource(initial))) {
        throw Object.assign(new Error("Le suivi initial de la tâche ne peut pas être enregistré."), { code: "assistant_task_checkpoint_unavailable" });
      }
    }
    const reply = await generateInrAssistantReply({
      accountId: auth.activeUserId, actorUserId: auth.authUserId, displayName: auth.activeAccount?.displayName ?? "",
      edition, accountingAccess, accountContext, clientContext, messages, requestId, request, supabase: auth.supabase, signal: request.signal,
      memory, turnId, ...(fileContexts.length ? { fileContexts } : {}),
      mediaAttachments: importAttachments.filter(file => file.kind === "image" || file.kind === "video" || file.kind === "audio").map(({ id, name, kind, size }) => ({ id, name, kind: kind as "image" | "video" | "audio", size })),
      resolveMediaAttachment: async id => { const file = importAttachments.find(item => item.id === id); return file ? loadAssistantMediaAttachmentOriginal(attachmentScope, file) : null; },
      claimMediaAttachmentImport: async id => { const file = importAttachments.find(item => item.id === id); return file ? claimAssistantMediaAttachmentImport(attachmentScope, file) : false; },
      ...(continuation ? { actionInstruction: continuation.instruction, taskContext: continuation.task } : {}),
      ...(browserStepResults ? { browserStepResults } : {}),
      ...(taskIntent ? { taskIntent } : {}),
      onTaskCheckpoint: async state => {
        const saved = await saveAssistantTaskState(attachmentScope, { turnId, createdAt: begun.turn!.createdAt }, bindMediaImportSource(state));
        if (!saved) throw Object.assign(new Error("Le suivi de la tâche n’a pas pu être enregistré."), { code: "assistant_task_checkpoint_unavailable" });
      },
      ...(onActivity ? { onActivity } : {}),
      // Stable on explicit network retry, scoped by the server. LLM usage and
      // monthly Sol entitlement still use the fresh server requestId above.
      actionRequestId: continuation?.task.actionRequestId ?? `${auth.activeUserId}_${turnId}`,
      // From the saved turn, never browser/model input: a resumed ADN task can
      // recognize work that completed after this original instruction.
      actionStartedAt: continuation?.task.startedAt ?? begun.turn?.createdAt,
    });
    const { taskState, ...replyData } = reply;
    if (replyData.uiActions !== undefined && !parseInrAssistantUiActions(replyData.uiActions)) throw Object.assign(new Error("Le parcours d’écran dépasse ses limites."), { code: "assistant_ui_plan_invalid" });
    const unboundUiActions = parseInrAssistantUiActions(replyData.uiActions) ?? inrAssistantUiActionsFromToolResult("legacy", { ok: true, navigation: replyData.navigation, uiCommand: replyData.uiCommand });
    const uiActions = bindInrAssistantUiActionsToScreen(unboundUiActions, clientContext, messages.at(-1)!.content);
    if (!uiActions) throw Object.assign(new InrAssistantInputError("La sélection de médias ne peut pas être confirmée. Sélectionnez au maximum 25 médias puis renouvelez la demande."), { code: "assistant_ui_selection_changed" });
    if (taskState?.uiSteps) taskState.uiSteps = bindInrAssistantUiSteps(taskState.uiSteps, uiActions, { turnId, createdAt: begun.turn!.createdAt });
    const uiReceiptToken = uiActions.length ? createInrAssistantUiReceiptToken(attachmentScope, begun.turn!, uiActions) : undefined;
    const refresh = parseInrAssistantRefresh({ accountId: auth.activeUserId, turnId, topics: assistantRefreshTopics(taskState?.receipts ?? []) });
    const taskSaved = taskState ? await saveAssistantTaskState(attachmentScope, {turnId,createdAt:begun.turn!.createdAt}, bindMediaImportSource(taskState)) : true;
    const autoContinueAfterUi = canOfferInrAssistantAutoContinuation({ edition, accountingAccess, taskSaved,
      outcome: taskState?.outcome, needsHuman: reply.needsHuman, remaining: reply.taskProgress?.remaining.length ?? 0,
      uncertain: taskState?.receipts.some(receipt => INR_ASSISTANT_UNCERTAIN_STATUSES.has(receipt.status)) ?? false, actions: uiActions });
    const publicReply = { ...replyData, ...(uiActions.length ? { uiActions, uiReceiptToken } : {}), ...(refresh ? { refresh } : {}), ...(autoContinueAfterUi ? { autoContinueAfterUi: true } : {}) };
    if (!taskSaved && taskState && ["partial","needs_input","processing"].includes(taskState.outcome)) publicReply.message += "\n\nLe suivi de cette tâche n’a pas pu être enregistré. Vérifiez les résultats dans les outils avant toute nouvelle action ; les étapes déjà confirmées y sont conservées.";
    if (!await saveAssistantReplyReplay(attachmentScope, begun.turn!, publicReply)) {
      throw Object.assign(new Error("La réponse ne peut pas être conservée pour une reprise fiable."), { code: "assistant_reply_unavailable" });
    }
    const completed = claimed ? await memory.completeTurn({ ...identity, assistantText: publicReply.message.slice(0, INR_ASSISTANT_MEMORY_MAX_REPLY_CHARS) }) : null;
    console.info("[assistant.task]", { requestId, outcome: reply.outcome ?? "completed", taskSaved });
    return NextResponse.json({ ...publicReply, conversationId, turnId, memorySaved: Boolean(completed?.ok), requestId, accountId: auth.activeUserId }, { headers });
  } catch (error) {
    if (claimed && memory && identity) await memory.failTurn(identity).catch(() => undefined);
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "assistant_unavailable";
    const invalid = error instanceof InrAssistantInputError || error instanceof InrAssistantMemoryInputError || error instanceof InrAssistantMemoryConflictError || error instanceof AssistantAttachmentError && error.code !== "attachment_unavailable";
    const limit = code === "ai_gateway_account_limit_reached" || code === "assistant_monthly_budget_reached";
    const message = error instanceof AssistantAttachmentError ? "Le fichier joint ne peut pas être lu. Joignez-le à nouveau ou essayez un autre fichier." : invalid || limit
      ? (error as Error).message
      : code === "assistant_task_state_unavailable" || code === "assistant_task_checkpoint_unavailable"
        ? "Le suivi des actions précédentes ne peut pas être vérifié. Consultez leur état dans les outils avant une nouvelle demande ; aucune opération supplémentaire n’a été lancée."
        : code === "assistant_memory_unavailable"
        ? "La mémoire de l’assistant est momentanément indisponible. Merci de réessayer dans quelques instants."
        : "L’assistant est momentanément indisponible. Merci de réessayer dans quelques instants.";
    console.info("[assistant.chat] request ended", { requestId, code, accountId: auth.activeUserId });
    const status = invalid ? 400 : limit ? 429 : 503;
    await recordCurrentAccountDiagnosticError(status, code);
    return NextResponse.json({ error: message, code, requestId }, { status, headers });
  }
}
