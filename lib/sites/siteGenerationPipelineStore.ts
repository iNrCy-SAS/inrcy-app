import "server-only";
import { createHash } from "node:crypto";
import { siteAdminDatabase } from "./siteAdminDatabase";
import { SiteApiError } from "./access";
import { sitePipelineCandidates, type SitePipelineCheckpoint, type SitePipelineEnvelope, type SitePipelineIdentity, type SitePipelinePlan } from "./siteGenerationPipelineContracts";

export const pipelineHash = (value: string) => createHash("sha256").update(value).digest("hex");
const hash = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const bad = (): never => { throw new SiteApiError("SITE_AI_PIPELINE_RECOVERY_REQUIRED", 503); };
export function parseSitePipelineEnvelope(value: unknown, planHash: string, version: 1 | 2 = 1): SitePipelineEnvelope {
  if (!object(value) || !object(value.run) || value.run.planHash !== planHash || typeof value.dispatchAllowed !== "boolean") return bad();
  const run = value.run;
  if (![run.startedAt, run.deadlineAt].every(date => typeof date === "string" && Number.isFinite(Date.parse(date)))
    || Date.parse(String(run.deadlineAt)) <= Date.parse(String(run.startedAt)) || Date.parse(String(run.deadlineAt)) - Date.parse(String(run.startedAt)) > (version === 2 ? 660000 : 240000)
    || !Number.isSafeInteger(run.calls) || Number(run.calls) < 0 || Number(run.calls) > (version === 2 ? 11 : 4)
    || !Number.isSafeInteger(run.reservedOutputTokens) || Number(run.reservedOutputTokens) < 0 || Number(run.reservedOutputTokens) > (version === 2 ? 85000 : 54000) || typeof run.repairUsed !== "boolean") return bad();
  const step = value.stage;
  if (step !== null) {
    if (!object(step) || !(version === 2 ? /^(?:direction|seo|write_(?:home|services|service[23]|about|approach|area|faq|contact))$/u.test(String(step.stage)) : ["direction", "writing", "seo"].includes(String(step.stage))) || typeof step.generation !== "number" || ![0, 1].includes(step.generation)
      || !["started", "completed", "invalid", "unknown"].includes(String(step.state)) || !hash(step.contextHash) || !hash(step.requestHash)
      || typeof step.model !== "string") return bad();
    if (step.state === "completed") {
      if (typeof step.outputSerialized !== "string" || Buffer.byteLength(step.outputSerialized) > 500000 || !hash(step.outputHash) || pipelineHash(step.outputSerialized) !== step.outputHash) return bad();
      try { if (!object(JSON.parse(step.outputSerialized))) return bad(); } catch { return bad(); }
    } else if (step.outputSerialized !== null || step.outputHash !== null) return bad();
    if (value.dispatchAllowed && step.state !== "started") return bad();
  } else if (value.dispatchAllowed) return bad();
  return value as unknown as SitePipelineEnvelope;
}
export type SitePipelineFinalWrite = (projectSerialized: string, projectHash: string) => Promise<void>;
export interface SitePipelineStore {
  deferFinal?(stage: SitePipelineCheckpoint, payload: Record<string, unknown>): void;
  open(plan: SitePipelinePlan, historical?: SitePipelinePlan): Promise<SitePipelineEnvelope>;
  stage(stage: SitePipelineCheckpoint, event: "read" | "begin" | "complete" | "invalid" | "unknown", payload?: Record<string, unknown>): Promise<SitePipelineEnvelope>;
}
export function createSitePipelineStore(identity: SitePipelineIdentity, registerFinal?: (write: SitePipelineFinalWrite) => void): SitePipelineStore {
  let planHash = "", version: 1 | 2 = 1;
  const args = { p_account_id: identity.accountId, p_actor_id: identity.actorId, p_journal_id: identity.journalId,
    p_attempt: identity.attempt, p_worker_id: identity.workerId, p_fence: identity.fence, p_input_hash: identity.inputHash };
  const call = async (name: string, values: Record<string, unknown>, candidates?: SitePipelinePlan[]) => {
    // Saving a validated stage must outlive a disconnected browser, just like the parent journal.
    const result = await siteAdminDatabase.rpc(name, { ...args, ...values }).abortSignal(AbortSignal.timeout(30000));
    if (result.error) {
      if (result.error.message === "SITE_GENERATION_PIPELINE_ACCESS_DENIED") throw new SiteApiError("SITE_ACCESS_DENIED", 403);
      throw new SiteApiError("SITE_AI_PIPELINE_RECOVERY_REQUIRED", 503);
    }
    if (candidates && object(result.data) && object(result.data.run)) {
      const observed = result.data.run.planHash;
      const accepted = candidates.find(candidate => pipelineHash(JSON.stringify(candidate)) === observed);
      if (!accepted || typeof observed !== "string") return bad();
      planHash = observed;
      version = accepted.version;
    }
    return parseSitePipelineEnvelope(result.data, planHash, version);
  };
  return { deferFinal: registerFinal && ((stage, payload) => {
      registerFinal(async (projectSerialized, projectHash) => {
        const observed = await call("site_generation_pipeline_stage", { p_plan_hash: planHash, p_stage: stage, p_event: "complete",
          p_payload: { ...payload, projectSerialized, projectHash } });
        if (observed.stage?.stage !== stage || observed.stage.state !== "completed" || observed.stage.outputHash !== payload.outputHash) return bad();
      });
    }),
    open(plan, historical) { const serialized = JSON.stringify(plan); planHash = pipelineHash(serialized); version = plan.version;
    return call("site_generation_pipeline_open", { p_plan_serialized: serialized, p_plan_hash: planHash }, sitePipelineCandidates(plan, historical)); },
    stage(stage, event, payload = {}) { if (!planHash) return Promise.reject(new SiteApiError("SITE_INVALID_REQUEST"));
      return call("site_generation_pipeline_stage", { p_plan_hash: planHash, p_stage: stage, p_event: event, p_payload: payload }); } };
}
