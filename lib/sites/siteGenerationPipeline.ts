import "server-only";
import { aiGenerateJSON, getSiteAiNonDispatchReason } from "@/lib/aiGatewayClient";
import { createAiOperationBudget } from "@/lib/aiGatewayPolicy";
import { estimateAiGatewayCostMicroUsd } from "@/lib/aiGatewayEconomics";
import { siteCreationBudget } from "./siteCreationBudget";
import { SITE_CREATION_EDITORIAL_BRIEF, sitePromptWithContactForm } from "./siteEditorialReview";
import { siteTradeCopyV1 } from "./siteTradeCopy";
import { SiteApiError } from "./access";
import { siteNonDispatchFailure } from "./siteGenerationNonDispatch";
import { pipelineHash, type SitePipelineStore } from "./siteGenerationPipelineStore";
import { sitePipelineCandidates, type SitePipelinePlan, type SitePipelineStage, type SiteCopyEdition } from "./siteGenerationPipelineContracts";
import type { SiteGeneratedPageId } from "./generationContracts";

export type SitePipelineTask = { stage: SitePipelineStage; context: unknown; system: string; input: string; schema: Record<string, unknown>;
  previousSchema?: Record<string, unknown>; guidance?: string; programGuidance?: string; identityGuidance?: string; programCopyGuidance?: string; coverGuidance?: string;
  designSystemGuidance?: string; editorialContentGuidance?: string; editorialInput?: string; editorialNativeForm?: boolean; nativeBlockWriting?: string; readingListWriting?: string;
  visualEdit?: {schema:Record<string,unknown>; guidance:string; input:string};
  automaticPhotosInput?: string;
  limitBlockChange?(raw: Record<string, unknown>): Record<string, unknown>;
  reviewNewCreation?(output: Record<string, unknown>): void;
  validate(value: unknown, applyProgram: boolean, applyIdentity: boolean, applyProgramCopy: boolean, applyCover: boolean, applyDesignSystem: boolean, applyEditorialContent: boolean): Record<string, unknown> };
type PromptVersion = "block-photos-v1" | "visual-edit-v1" | "trade-copy-v1" | "reading-lists" | "native-blocks" | "editorial-content" | "design-system" | "cover" | "editorial" | "identity" | "program" | "release" | "legacy";
const invalidOutput = (error: unknown) => !!error && typeof error === "object" && "code" in error
  && (error.code === "SITE_AI_INVALID_RESPONSE" || error.code === "ai_gateway_invalid_output");
const recovery = () => new SiteApiError("SITE_AI_PIPELINE_RECOVERY_REQUIRED", 503);
const repairInstruction = "\nCorrige uniquement cette étape refusée. Repars de ses sources autoritatives et de son schéma strict ; les étapes précédentes validées restent immuables. N'ajoute aucun fait et respecte les limites de champs de cette étape.";
/** Durable begin BEFORE each paid request. An ambiguous request or marker never opens a second model call. */
export async function executeSitePipeline(options: {
  accountId: string; plan: SitePipelinePlan; historicalPlan?: SitePipelinePlan; store: SitePipelineStore; signal: AbortSignal;
  beforeCall(): Promise<void>; task(stage: SitePipelineStage, outputs: Partial<Record<SitePipelineStage, Record<string, unknown>>>, longForm: boolean, pageId: SiteGeneratedPageId | undefined, copyEdition: SiteCopyEdition): SitePipelineTask;
}): Promise<Partial<Record<SitePipelineStage, Record<string, unknown>>>> {
  let envelope = await options.store.open(options.plan, options.historicalPlan);
  const plan = sitePipelineCandidates(options.plan, options.historicalPlan).find(candidate => pipelineHash(JSON.stringify(candidate)) === envelope.run.planHash);
  if (!plan) throw recovery();
  const longForm = plan.version === 2, maxCalls = longForm ? plan.stages.length + 1 : 4;
  const outputs: Partial<Record<SitePipelineStage, Record<string, unknown>>> = {}, budget = createAiOperationBudget("sites.generate", { maxCalls, maxReservedOutputTokens: longForm ? 85000 : 54000, maxDurationMs: longForm ? 660000 : 240000 });
  budget.startedAt = Date.parse(envelope.run.startedAt);
  for (const step of plan.stages) {
    const pageId = plan.pageIds.find(id => step.stage === `write_${id}`);
    const stage = pageId ? "writing" : step.stage as SitePipelineStage;
    const task = options.task(stage, outputs, longForm, pageId, plan.copyEdition ?? "legacy"), contextHash = pipelineHash(JSON.stringify(task.context));
    if (task.stage !== stage || task.system.length + task.input.length > 96000) throw new SiteApiError("SITE_CONTENT_TOO_LARGE", 413);
    const tradeCopy = plan.scope === "fresh" && longForm && plan.copyEdition === "brief-v4"
      && task.editorialContentGuidance && task.editorialInput && (stage !== "writing" || task.nativeBlockWriting && task.readingListWriting)
      ? siteTradeCopyV1(stage, pageId, plan.pageIds.length, task.editorialInput) : "";
    envelope = await options.store.stage(step.stage, "read");
    for (;;) {
      const current = envelope.stage;
      if (current && (current.stage !== step.stage || current.contextHash !== contextHash || current.model !== step.model)) throw recovery();
      const requestFor = (repair: boolean, candidate: PromptVersion) => {
        const trade = candidate === "trade-copy-v1";
        const reading = candidate === "reading-lists" || trade && stage === "writing";
        const nativeWriting = reading || candidate === "native-blocks";
        const version = nativeWriting || trade ? "editorial-content" : candidate;
        const fresh = plan.scope === "fresh";
        const previous = version === "legacy";
        const guidance = previous ? "" : (task.guidance ?? "") + (fresh ? "\n" + SITE_CREATION_EDITORIAL_BRIEF[stage] : "");
        const automaticPhotos = candidate === "block-photos-v1" ? task.automaticPhotosInput : undefined;
        const visual = candidate === "block-photos-v1" || candidate === "visual-edit-v1" ? task.visualEdit : undefined;
        const schema = visual?.schema ?? (previous ? task.previousSchema ?? task.schema : task.schema);
        const signed = version === "design-system" || version === "editorial-content";
        const editorial = version === "editorial" || version === "cover" || signed;
        const program = version === "editorial-content" ? task.editorialContentGuidance ?? "" : version === "program" || version === "identity" || editorial ? task.programGuidance ?? "" : "";
        const identity = version === "identity" || editorial ? task.identityGuidance ?? "" : "";
        const baseSystem = version === "editorial-content" && task.editorialNativeForm ? sitePromptWithContactForm(task.system) : task.system;
        const system = baseSystem + guidance + program + identity + (editorial && version !== "editorial-content" ? task.programCopyGuidance ?? "" : "")
          + (version === "cover" ? task.coverGuidance ?? "" : "")
          + (version === "design-system" ? task.designSystemGuidance ?? "" : "")
          + (nativeWriting ? task.nativeBlockWriting : "") + (reading ? task.readingListWriting : "")
          + (trade ? tradeCopy : "") + (visual?.guidance ?? "") + (repair ? repairInstruction : "");
        const input = automaticPhotos ?? visual?.input ?? (version === "editorial-content" ? task.editorialInput ?? task.input : task.input);
        return { system, input, schema, requestHash: pipelineHash(JSON.stringify({ system, input, schema, model: step.model, maxOutputTokens: step.maxOutputTokens })) };
      };
      const versions: PromptVersion[] = ["release", "legacy"];
      if (task.programGuidance) versions.unshift("program");
      if (task.identityGuidance) versions.unshift("identity");
      if (task.programCopyGuidance) versions.unshift("editorial");
      if (task.programCopyGuidance && task.coverGuidance) versions.unshift("cover");
      if (task.programCopyGuidance && task.designSystemGuidance) versions.unshift("design-system");
      if (task.editorialContentGuidance) versions.unshift("editorial-content");
      if (task.editorialContentGuidance && task.nativeBlockWriting) {
        versions.unshift("native-blocks");
        if (task.readingListWriting) versions.unshift("reading-lists");
      }
      if (tradeCopy) {
        // Leave room for the one permitted repair. Near the input ceiling the
        // prior editorial brief remains usable without trimming approved facts.
        const longest = current ? null : requestFor(true, "trade-copy-v1");
        if (!longest || longest.system.length + longest.input.length <= 96000) versions.unshift("trade-copy-v1");
      }
      if (task.visualEdit) versions.unshift("visual-edit-v1");
      if (task.automaticPhotosInput) {
        const longest = current ? null : requestFor(true, "block-photos-v1");
        if (!longest || longest.system.length + longest.input.length <= 96000) versions.unshift("block-photos-v1");
      }
      // The exact stored fingerprint governs validation and retries. A historical
      // direction checkpoint never acquires the new composition or its marker.
      const version = current ? versions.find(item => requestFor(current.generation === 1, item).requestHash === current.requestHash) : versions[0];
      if (!version) throw recovery();
      const applyEditorialContent = version === "editorial-content" || version === "native-blocks" || version === "reading-lists" || version === "trade-copy-v1";
      const applyDesignSystem = version === "design-system" || applyEditorialContent;
      const applyCover = version === "cover" || applyDesignSystem && Boolean(task.coverGuidance);
      const applyProgramCopy = version === "editorial" || applyCover || applyDesignSystem;
      const applyIdentity = version === "identity" || applyProgramCopy && Boolean(task.identityGuidance);
      const applyProgram = version === "program" || applyIdentity || applyProgramCopy;
      if (current?.state === "completed") {
        try { outputs[stage] = task.validate(JSON.parse(current.outputSerialized!), applyProgram, applyIdentity, applyProgramCopy, applyCover, applyDesignSystem, applyEditorialContent); } catch { throw recovery(); }
        break;
      }
      if (current?.state === "started" || current?.state === "unknown") throw recovery();
      const repair = current?.state === "invalid";
      // A transport refusal is terminal for this attempt. Only an invalid provider output can use the repair budget.
      if (repair && (!("errorCode" in current) || current.errorCode !== "SITE_AI_INVALID_RESPONSE")) throw recovery();
      if (repair && (current.generation !== 0 || envelope.run.repairUsed)) throw new SiteApiError("SITE_AI_INVALID_RESPONSE", 502);
      const { system, input, schema, requestHash } = requestFor(!!repair, version);
      if (system.length + input.length > 96000) throw new SiteApiError("SITE_CONTENT_TOO_LARGE", 413);
      if (plan.scope === "fresh") {
        const allowance = siteCreationBudget(plan.pageIds.length);
        // Bound by UTF-8 bytes, including structured output instructions and room for transport framing.
        // Reserve the entire output ceiling even if the answer eventually uses fewer tokens.
        const inputTokens = Buffer.byteLength(system) + Buffer.byteLength(input) + Buffer.byteLength(JSON.stringify(schema)) + 1024;
        const reserved = estimateAiGatewayCostMicroUsd(step.model, { inputTokens, outputTokens: step.maxOutputTokens });
        // A fixed share per admissible call bounds the sum across all pages, retries and process restarts.
        if (!allowance || !Number.isSafeInteger(reserved) || reserved > Math.floor(allowance.maxTextMicroUsd / maxCalls)) {
          throw new SiteApiError("SITE_CREATION_BUDGET_EXCEEDED", 422);
        }
      }
      await options.beforeCall(); options.signal.throwIfAborted();
      const remaining = Date.parse(envelope.run.deadlineAt) - Date.now(), timeoutMs = Math.min(step.timeoutMs, repair && !longForm ? 45000 : 110000, remaining - 1000);
      if (timeoutMs < 5000) throw new SiteApiError("SITE_TIMEOUT", 408);
      const begin = { contextHash, requestHash, model: step.model, outputTokens: step.maxOutputTokens, timeoutMs, repair };
      try { envelope = await options.store.stage(step.stage, "begin", begin); }
      catch { // A lost begin ACK is read-only: even an empty read cannot authorize a paid re-dispatch here.
        await options.store.stage(step.stage, "read").catch(() => undefined); throw recovery();
      }
      if (!envelope.dispatchAllowed) throw recovery();
      const started = envelope.stage;
      if (!started || started.contextHash !== contextHash || started.requestHash !== requestHash || started.model !== step.model || started.state !== "started"
        || started.generation !== (repair ? 1 : 0) || envelope.run.calls < 1 || envelope.run.reservedOutputTokens < step.maxOutputTokens) throw recovery();
      // Counters from the persisted marker include this request. The gateway also enforces its own shared local ceiling.
      budget.calls = envelope.run.calls - 1; budget.reservedOutputTokens = envelope.run.reservedOutputTokens - step.maxOutputTokens;
      let output: Record<string, unknown>;
      try {
        const raw = await aiGenerateJSON<Record<string, unknown>>({ feature: "sites.generate", accountId: options.accountId, model: step.model,
          budget, system, input, maxOutputTokens: step.maxOutputTokens, retries: 0, allowProviderFallback: false,
          timeoutMs, deadlineAt: Date.parse(envelope.run.deadlineAt), returnInvalidOutputToCaller: true,
          responseSchema: { name: `inrcy_sites_${step.stage}_${longForm ? "v2" : "v1"}`, strict: true, schema } });
        // The journal stores the exact accepted patch. Completed checkpoints above replay it verbatim.
        output = task.validate(task.limitBlockChange?.(raw) ?? raw, applyProgram, applyIdentity, applyProgramCopy, applyCover, applyDesignSystem, applyEditorialContent);
        if (version !== "legacy" && plan.scope === "fresh") task.reviewNewCreation?.(output);
      } catch (error) {
        const refusal = getSiteAiNonDispatchReason(error);
        if (refusal) {
          const failure = siteNonDispatchFailure(refusal);
          const marked = await options.store.stage(step.stage, "invalid", { contextHash, requestHash, errorCode: failure.code })
            .catch(() => options.store.stage(step.stage, "read"));
          const saved = marked.stage;
          if (!saved || saved.state !== "invalid" || saved.generation !== started.generation || saved.contextHash !== contextHash
            || saved.requestHash !== requestHash || !("errorCode" in saved) || saved.errorCode !== failure.code) throw recovery();
          throw failure;
        }
        if (invalidOutput(error)) {
          envelope = await options.store.stage(step.stage, "invalid", { contextHash, requestHash, errorCode: "SITE_AI_INVALID_RESPONSE" });
          if (repair) throw new SiteApiError("SITE_AI_INVALID_RESPONSE", 502);
          continue;
        }
        await options.store.stage(step.stage, "unknown", { contextHash, requestHash, errorCode: "SITE_AI_PIPELINE_RECOVERY_REQUIRED" }).catch(() => undefined);
        throw recovery();
      }
      const outputSerialized = JSON.stringify(output), outputHash = pipelineHash(outputSerialized);
      const checkpoint = { contextHash, requestHash, outputSerialized, outputHash };
      if (step === plan.stages[plan.stages.length - 1] && options.store.deferFinal) {
        // The parent assembles and validates the whole project before settling this last provider intent.
        // SQL saves both results in the same transaction, including if its acknowledgment is lost.
        options.store.deferFinal(step.stage, checkpoint);
        outputs[stage] = output;
        break;
      }
      try { envelope = await options.store.stage(step.stage, "complete", checkpoint); }
      catch {
        const observed = await options.store.stage(step.stage, "read").catch(() => null);
        if (!observed || observed.stage?.state !== "completed" || observed.stage.outputHash !== outputHash || observed.stage.requestHash !== requestHash) throw recovery();
        envelope = observed;
      }
      if (envelope.stage?.state !== "completed" || envelope.stage.outputHash !== outputHash) throw recovery();
      outputs[stage] = output; break;
    }
  }
  return outputs;
}
