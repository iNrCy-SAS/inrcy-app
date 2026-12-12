import "server-only";
import { aiGenerateJSON, getSiteAiNonDispatchReason } from "@/lib/aiGatewayClient";
import { createAiOperationBudget } from "@/lib/aiGatewayPolicy";
import { estimateAiGatewayCostMicroUsd } from "@/lib/aiGatewayEconomics";
import { siteCreationBudget } from "./siteCreationBudget";
import { SITE_CREATION_EDITORIAL_BRIEF } from "./siteEditorialReview";
import { SiteApiError } from "./access";
import { siteNonDispatchFailure } from "./siteGenerationNonDispatch";
import { pipelineHash, type SitePipelineStore } from "./siteGenerationPipelineStore";
import type { SitePipelinePlan, SitePipelineStage } from "./siteGenerationPipelineContracts";

export type SitePipelineTask = { stage: SitePipelineStage; context: unknown; system: string; input: string; schema: Record<string, unknown>;
  previousSchema?: Record<string, unknown>; guidance?: string; programGuidance?: string; identityGuidance?: string; programCopyGuidance?: string;
  reviewNewCreation?(output: Record<string, unknown>): void;
  validate(value: unknown, applyProgram: boolean, applyIdentity: boolean, applyProgramCopy: boolean): Record<string, unknown> };
type PromptVersion = "editorial" | "identity" | "program" | "release" | "legacy";
const invalidOutput = (error: unknown) => !!error && typeof error === "object" && "code" in error
  && (error.code === "SITE_AI_INVALID_RESPONSE" || error.code === "ai_gateway_invalid_output");
const recovery = () => new SiteApiError("SITE_AI_PIPELINE_RECOVERY_REQUIRED", 503);
const repairInstruction = "\nCorrige uniquement cette étape refusée. Repars de ses sources autoritatives et de son schéma strict ; les étapes précédentes validées restent immuables. N'ajoute aucun fait et respecte les limites de champs de cette étape.";
/** Durable begin BEFORE each paid request. An ambiguous request or marker never opens a second model call. */
export async function executeSitePipeline(options: {
  accountId: string; plan: SitePipelinePlan; store: SitePipelineStore; signal: AbortSignal;
  beforeCall(): Promise<void>; task(stage: SitePipelineStage, outputs: Partial<Record<SitePipelineStage, Record<string, unknown>>>): SitePipelineTask;
}): Promise<Partial<Record<SitePipelineStage, Record<string, unknown>>>> {
  let envelope = await options.store.open(options.plan);
  const outputs: Partial<Record<SitePipelineStage, Record<string, unknown>>> = {}, budget = createAiOperationBudget("sites.generate", { maxCalls: 4, maxReservedOutputTokens: 54000, maxDurationMs: 240000 });
  budget.startedAt = Date.parse(envelope.run.startedAt);
  for (const step of options.plan.stages) {
    const task = options.task(step.stage, outputs), contextHash = pipelineHash(JSON.stringify(task.context));
    if (task.stage !== step.stage || task.system.length + task.input.length > 96000) throw new SiteApiError("SITE_CONTENT_TOO_LARGE", 413);
    envelope = await options.store.stage(step.stage, "read");
    for (;;) {
      const current = envelope.stage;
      if (current && (current.contextHash !== contextHash || current.model !== step.model)) throw recovery();
      const requestFor = (repair: boolean, version: PromptVersion) => {
        const fresh = options.plan.scope === "fresh";
        const previous = version === "legacy";
        const guidance = previous ? "" : (task.guidance ?? "") + (fresh ? "\n" + SITE_CREATION_EDITORIAL_BRIEF[step.stage] : "");
        const schema = previous ? task.previousSchema ?? task.schema : task.schema;
        const program = version === "program" || version === "identity" || version === "editorial" ? task.programGuidance ?? "" : "";
        const identity = version === "identity" || version === "editorial" ? task.identityGuidance ?? "" : "";
        const editorial = version === "editorial" ? task.programCopyGuidance ?? "" : "";
        const system = task.system + guidance + program + identity + editorial + (repair ? repairInstruction : "");
        return { system, schema, requestHash: pipelineHash(JSON.stringify({ system, input: task.input, schema, model: step.model, maxOutputTokens: step.maxOutputTokens })) };
      };
      const versions: PromptVersion[] = ["release", "legacy"];
      if (task.programGuidance) versions.unshift("program");
      if (task.identityGuidance) versions.unshift("identity");
      if (task.programCopyGuidance) versions.unshift("editorial");
      // The exact stored fingerprint governs validation and retries. A historical
      // direction checkpoint never acquires the new composition or its marker.
      const version = current ? versions.find(item => requestFor(current.generation === 1, item).requestHash === current.requestHash) : versions[0];
      if (!version) throw recovery();
      const applyProgramCopy = version === "editorial";
      const applyIdentity = version === "identity" || applyProgramCopy && Boolean(task.identityGuidance);
      const applyProgram = version === "program" || applyIdentity || applyProgramCopy;
      if (current?.state === "completed") {
        try { outputs[step.stage] = task.validate(JSON.parse(current.outputSerialized!), applyProgram, applyIdentity, applyProgramCopy); } catch { throw recovery(); }
        break;
      }
      if (current?.state === "started" || current?.state === "unknown") throw recovery();
      const repair = current?.state === "invalid";
      // A transport refusal is terminal for this attempt. Only an invalid provider output can use the repair budget.
      if (repair && (!("errorCode" in current) || current.errorCode !== "SITE_AI_INVALID_RESPONSE")) throw recovery();
      if (repair && (current.generation !== 0 || envelope.run.repairUsed)) throw new SiteApiError("SITE_AI_INVALID_RESPONSE", 502);
      const { system, schema, requestHash } = requestFor(!!repair, version);
      if (system.length + task.input.length > 96000) throw new SiteApiError("SITE_CONTENT_TOO_LARGE", 413);
      if (options.plan.scope === "fresh") {
        const allowance = siteCreationBudget(options.plan.pageIds.length);
        // Bound by UTF-8 bytes, including structured output instructions and room for transport framing.
        // Reserve the entire output ceiling even if the answer eventually uses fewer tokens.
        const inputTokens = Buffer.byteLength(system) + Buffer.byteLength(task.input) + Buffer.byteLength(JSON.stringify(schema)) + 1024;
        const reserved = estimateAiGatewayCostMicroUsd(step.model, { inputTokens, outputTokens: step.maxOutputTokens });
        if (!allowance || !Number.isSafeInteger(reserved) || reserved > allowance.maxModelCallMicroUsd) {
          throw new SiteApiError("SITE_CREATION_BUDGET_EXCEEDED", 422);
        }
      }
      await options.beforeCall(); options.signal.throwIfAborted();
      const remaining = Date.parse(envelope.run.deadlineAt) - Date.now(), timeoutMs = Math.min(step.timeoutMs, repair ? 45000 : 110000, remaining - 1000);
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
          budget, system, input: task.input, maxOutputTokens: step.maxOutputTokens, retries: 0, allowProviderFallback: false,
          timeoutMs, deadlineAt: Date.parse(envelope.run.deadlineAt), returnInvalidOutputToCaller: true,
          responseSchema: { name: `inrcy_sites_${step.stage}_v1`, strict: true, schema } });
        output = task.validate(raw, applyProgram, applyIdentity, applyProgramCopy);
        if (version !== "legacy" && options.plan.scope === "fresh") task.reviewNewCreation?.(output);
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
      if (step === options.plan.stages[options.plan.stages.length - 1] && options.store.deferFinal) {
        // The parent assembles and validates the whole project before settling this last provider intent.
        // SQL saves both results in the same transaction, including if its acknowledgment is lost.
        options.store.deferFinal(step.stage, checkpoint);
        outputs[step.stage] = output;
        break;
      }
      try { envelope = await options.store.stage(step.stage, "complete", checkpoint); }
      catch {
        const observed = await options.store.stage(step.stage, "read").catch(() => null);
        if (!observed || observed.stage?.state !== "completed" || observed.stage.outputHash !== outputHash || observed.stage.requestHash !== requestHash) throw recovery();
        envelope = observed;
      }
      if (envelope.stage?.state !== "completed" || envelope.stage.outputHash !== outputHash) throw recovery();
      outputs[step.stage] = output; break;
    }
  }
  return outputs;
}
