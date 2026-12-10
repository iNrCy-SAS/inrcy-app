import type { SiteGeneratedProject, SiteGenerationResult } from "@/lib/sites/generationContracts";
import type { SiteCreationProjectAnswers } from "@/lib/sites/step4Contracts";
import type { WordPressPoolAssignment } from "@/lib/sites/poolContracts";
import type { SitePublication, SitePublicationReceipt, SitePublicationLiveBinding } from "@/lib/sites/publishingContracts";
import { parseGeneratedSite, parseSiteGenerationResult } from "@/lib/sites/generatedProject";
import { requestSiteJson, requestAdminPoolPreparation, SiteConnectionRequestError } from "./siteConnectionClient";
import { SITE_CREATION_PAGE_IDS } from "@/lib/sites/step4Contracts";
import type { SitePreflightDraft } from "@/lib/sites/preflightDraftContracts";
import { requestRecoverableSiteGeneration, type SiteGenerationRequestJournal } from "./siteGenerationRecoveryClient";

export type SiteGenerationRecoveryOptions = { intent: SiteLaunchIntent; previous?: SiteGenerationRequestJournal | null;
  persist: (journal: SiteGenerationRequestJournal) => void | Promise<void>; onWaiting?: () => void };
export type SiteRecoverableGenerationResult = SiteGenerationResult & { recoveryDraft?: SitePreflightDraft; generationJournal?: SiteGenerationRequestJournal };

function checkedInstructions(value: string | undefined, required = false): string {
  if (value === undefined && !required) return "";
  if (typeof value !== "string" || value.length > 1200 || required && !value.trim()) throw new SiteConnectionRequestError("SITE_INVALID_REQUEST");
  return value.trim();
}
export async function generatePreview({ accountId, dnaRevision, answers, instructions, signal, recovery }: {
  accountId: string; dnaRevision: string; answers: SiteCreationProjectAnswers; instructions?: string; signal: AbortSignal; recovery?: SiteGenerationRecoveryOptions;
}): Promise<SiteRecoverableGenerationResult> {
  const prompt = checkedInstructions(instructions);
  if (recovery) {
    const saved = await requestRecoverableSiteGeneration({ accountId, dnaRevision, preferences: answers, instruction: prompt, signal, operation: "generate", ...recovery });
    return { ...saved.result, recoveryDraft: saved.draft, generationJournal: saved.journal };
  }
  const value = await requestSiteJson<unknown>("/api/sites/generate", accountId, signal, "POST", { dnaRevision, answers, ...(prompt ? { instructions: prompt } : {}) });
  signal.throwIfAborted(); const parsed = parseSiteGenerationResult(value, accountId);
  if (!parsed) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE"); return parsed;
}
export async function refinePreview({ accountId, dnaRevision, answers, project, instructions, signal, recovery }: {
  accountId: string; dnaRevision: string; answers: SiteCreationProjectAnswers; project: SiteGeneratedProject; instructions: string; signal: AbortSignal; recovery?: SiteGenerationRecoveryOptions;
}): Promise<SiteRecoverableGenerationResult> {
  const current = parseGeneratedSite(project); if (!current) throw new SiteConnectionRequestError("SITE_INVALID_REQUEST");
  if (current.id.startsWith("import-")) throw new SiteConnectionRequestError("SITE_CONTENT_UNSUPPORTED");
  const instruction = checkedInstructions(instructions, true);
  if (recovery) {
    const saved = await requestRecoverableSiteGeneration({ accountId, dnaRevision, preferences: answers, instruction, project: current, signal, operation: "refine", ...recovery });
    if (saved.result.project.id !== current.id || JSON.stringify(saved.result.project.visuals) !== JSON.stringify(current.visuals) || JSON.stringify(saved.result.project.video) !== JSON.stringify(current.video)) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
    return { ...saved.result, recoveryDraft: saved.draft, generationJournal: saved.journal };
  }
  const value = await requestSiteJson<unknown>("/api/sites/refine", accountId, signal, "POST", { dnaRevision, answers, project: current, instruction });
  signal.throwIfAborted(); const parsed = parseSiteGenerationResult(value, accountId);
  if (!parsed || parsed.project.id !== current.id || JSON.stringify(parsed.project.visuals) !== JSON.stringify(current.visuals)
    || JSON.stringify(parsed.project.video) !== JSON.stringify(current.video)) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
  return parsed;
}

export type SiteLaunchStage = "preparing" | "queued" | "wordpress" | "ready" | "error";
export type SiteLaunchIntent = {
  version: 1; accountId: string; prepareKey: string; publicationKey?: string; publicationExpectedVersion?:number|null;
  preparation?: { requestId: string | null; hash: string; project: SiteGeneratedProject } | null;
  publication: { key: string; hash: string; expectedVersion: number; project: SiteGeneratedProject | null; id: string | null; status: "prepared" | "submitting" | "applied" | "needs_attention" } | null;
};
export class SiteLaunchClientError extends SiteConnectionRequestError {
  constructor(code: string, readonly intent: SiteLaunchIntent) { super(code); }
}
const uuid = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(value);
const hash = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
async function projectHash(project: SiteGeneratedProject): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(project)));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
export function createSiteLaunchIntent(accountId: string): SiteLaunchIntent {
  const key = crypto.randomUUID();
  return { version: 1, accountId, prepareKey:key, publicationKey:key,publicationExpectedVersion:null, preparation: null, publication: null };
}
export function parseSiteLaunchIntent(value: unknown, accountId: string): SiteLaunchIntent | null {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value as SiteLaunchIntent : null;
  if (!source || source.version !== 1 || source.accountId !== accountId || !uuid(source.prepareKey) || source.publicationKey !== undefined && !uuid(source.publicationKey)) return null;
  const p = source.publication;
  const publicationExpectedVersion=source.publicationExpectedVersion??p?.expectedVersion??null;
  if(publicationExpectedVersion!==null&&(!Number.isSafeInteger(publicationExpectedVersion)||publicationExpectedVersion<0||publicationExpectedVersion>=2147483647))return null;
  const preparation = source.preparation ?? null;
  if (preparation && (!hash(preparation.hash) || preparation.requestId !== null && !uuid(preparation.requestId) || !parseGeneratedSite(preparation.project))) return null;
  if (p !== null && (!p || !uuid(p.key) || !hash(p.hash) || !Number.isSafeInteger(p.expectedVersion) || p.expectedVersion < 0 || p.expectedVersion >= 2147483647
    || p.id !== null && !uuid(p.id) || !["prepared", "submitting", "applied", "needs_attention"].includes(p.status) || p.project !== null && !parseGeneratedSite(p.project))) return null;
  return { version: 1, accountId, prepareKey: source.prepareKey, publicationKey:source.publicationKey ?? source.prepareKey,publicationExpectedVersion, preparation: preparation ? { requestId: preparation.requestId, hash: preparation.hash, project: parseGeneratedSite(preparation.project)! } : null, publication: p ? { key: p.key, hash: p.hash, expectedVersion: p.expectedVersion,
    id: p.id, status: p.status, project: p.project ? parseGeneratedSite(p.project) : null } : null };
}
function safeTechnicalUrl(value: unknown): value is string {
  try { const url = new URL(String(value)); return typeof value === "string" && url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash; } catch { return false; }
}
export function parseSitePublicationLiveBinding(value: unknown, expectedHash: string): SitePublicationLiveBinding | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as SitePublicationLiveBinding;
  if (!uuid(raw.operationId) || !uuid(raw.assignmentId) || !hash(raw.projectHash) || raw.projectHash !== expectedHash || !safeTechnicalUrl(raw.publicUrl)) return null;
  const url = new URL(raw.publicUrl);
  if (url.pathname !== "/" || raw.publicUrl !== url.origin + "/") return null;
  return { operationId: raw.operationId, assignmentId: raw.assignmentId, publicUrl: raw.publicUrl, projectHash: raw.projectHash };
}
function checkedApplied(publication: SitePublication): SitePublication {
  const receipt = publication?.receipt;
  const binding = receipt?.noindex === false ? parseSitePublicationLiveBinding(publication.liveBinding, publication.projectHash) : null;
  const publicOrigin = binding ? new URL(binding.publicUrl).origin : safeTechnicalUrl(publication?.technicalUrl) ? new URL(publication.technicalUrl).origin : null;
  if (publication?.status !== "applied" || !uuid(publication.id) || !uuid(publication.idempotencyKey) || !hash(publication.projectHash)
    || !safeTechnicalUrl(publication.technicalUrl) || !receipt || typeof receipt.noindex !== "boolean" || receipt.noindex === false && !binding
    || receipt.noindex === true && publication.liveBinding != null || receipt.projectHash !== publication.projectHash
    || receipt.version !== publication.expectedVersion + 1 || receipt.lastOperation?.id !== publication.idempotencyKey
    || receipt.lastOperation.status !== "applied" || receipt.lastOperation.projectHash !== publication.projectHash
    || !Array.isArray(receipt.pages) || receipt.pages.length < 3 || receipt.pages.length > 6 || new Set(receipt.pages.map(page => page.key)).size !== receipt.pages.length
    || !["home", "services", "contact"].every(key => receipt.pages.some(page => page.key === key))
    || receipt.pages.some(page => !(SITE_CREATION_PAGE_IDS as readonly string[]).includes(page.key) || page.owned !== true || !safeTechnicalUrl(page.url) || new URL(page.url).origin !== publicOrigin)) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
  return publication;
}
type PoolDemand = { id: string; status: "waiting" | "reserved"; projectHash: string; assignmentId: string | null; project?:SiteGeneratedProject|null; idempotencyKey?:string; publicationKey?:string|null;publicationExpectedVersion?:number|null };
type PoolState = { assignment: WordPressPoolAssignment | null; existingConnection?: boolean; request?: PoolDemand | null };
function checkedPoolDemand(value: PoolDemand | null | undefined, expectedHash: string): PoolDemand | null {
  if (value == null) return null;
  if (!uuid(value.id) || !["waiting", "reserved"].includes(value.status) || value.projectHash !== expectedHash || !hash(value.projectHash)
    || value.status === "waiting" && value.assignmentId !== null || value.status === "reserved" && !uuid(value.assignmentId)) throw new SiteConnectionRequestError("SITE_POOL_CONFLICT");
  return value;
}
/** Recover only an account-scoped, hash-checked server snapshot, without starting publication. */
export async function readSavedSiteLaunch(accountId: string, signal: AbortSignal): Promise<{project:SiteGeneratedProject;intent:SiteLaunchIntent;publicationRequested:boolean}|null> {
  const pool = await requestSiteJson<PoolState & {accountId:string}>("/api/sites/pool",accountId,signal);
  signal.throwIfAborted(); if(pool.accountId!==accountId)throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
  const demand=pool.request,project=parseGeneratedSite(demand?.project);
  if(!demand||!project)return null;
  checkedPoolDemand(demand,await projectHash(project));
  if(!uuid(demand.idempotencyKey)||demand.publicationKey!=null&&!uuid(demand.publicationKey))throw new SiteConnectionRequestError("SITE_POOL_CONFLICT");
  if(demand.publicationKey&&(!Number.isSafeInteger(demand.publicationExpectedVersion)||Number(demand.publicationExpectedVersion)<0||Number(demand.publicationExpectedVersion)>=2147483647))throw new SiteConnectionRequestError("SITE_POOL_CONFLICT");
  return {project,intent:{version:1,accountId,prepareKey:demand.idempotencyKey,publicationKey:demand.publicationKey??demand.idempotencyKey,publicationExpectedVersion:demand.publicationExpectedVersion??null,preparation:{requestId:demand.id,hash:demand.projectHash,project},publication:null},publicationRequested:!!demand.publicationKey};
}
function waitForPool(signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); signal.removeEventListener("abort", abort); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, 20000);
    signal.addEventListener("abort", abort, { once: true }); if (signal.aborted) abort();
  });
}
/** Called only by the explicit final publish button. Never generates text or changes a domain. */
export async function launchWordPress({ accountId, project, intent: saved, signal, persistIntent, onStage, waitForPreparation = waitForPool }: {
  accountId: string; project: SiteGeneratedProject; intent?: SiteLaunchIntent | null; signal: AbortSignal;
  persistIntent: (intent: SiteLaunchIntent) => void | boolean | Promise<void | boolean>;
  onStage?: (stage: SiteLaunchStage) => void;
  waitForPreparation?: (signal: AbortSignal) => Promise<void>;
}): Promise<{ publication: SitePublication; technicalUrl: string; intent: SiteLaunchIntent; resumed: boolean; projectMatchesPublication: boolean }> {
  let intent = saved ? parseSiteLaunchIntent(saved, accountId) : createSiteLaunchIntent(accountId);
  if (!intent) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
  const currentProject = parseGeneratedSite(project); if (!currentProject) throw new SiteLaunchClientError("SITE_INVALID_REQUEST", intent);
  if(intent.publication?.status==="applied"&&intent.publication.hash!==await projectHash(currentProject))intent=createSiteLaunchIntent(accountId);
  const preparationProject = intent.preparation?.project ?? currentProject, preparationHash = await projectHash(preparationProject);
  if (intent.preparation && intent.preparation.hash !== preparationHash) throw new SiteLaunchClientError("SITE_POOL_CONFLICT", intent);
  let resumed = false,serverCheckpoint = false,capacityWaits = 0;
  const persist = async () => { signal.throwIfAborted(); let accepted: boolean | void; try { accepted = await persistIntent(copy(intent!)); } catch { throw new SiteConnectionRequestError("SITE_CREATE_STORAGE_UNAVAILABLE"); } if (accepted === false) throw new SiteConnectionRequestError("SITE_CREATE_STORAGE_UNAVAILABLE"); signal.throwIfAborted(); };
  const request = async <T>(endpoint: string, method = "GET", body?: unknown): Promise<T> => {
    signal.throwIfAborted(); const response = await requestSiteJson<T & { accountId?: string }>(endpoint, accountId, signal, method, body); signal.throwIfAborted();
    if (response.accountId !== accountId) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED"); return response;
  };
  const rememberPreparation = async () => { try { await persist(); } catch (issue) { if (!(issue instanceof SiteConnectionRequestError) || issue.code !== "SITE_CREATE_STORAGE_UNAVAILABLE") throw issue; /* The prepare POST saves this exact intent on the server before any WordPress write. */ } };
  const preparationRequest = async <T>(method = "GET",body?:unknown):Promise<T> => {
    for (;;) {
      try { return await request<T>(method === "GET" ? `/api/sites/pool?idempotencyKey=${encodeURIComponent(intent!.prepareKey)}` : "/api/sites/pool",method,body); }
      catch (issue) {
        if (signal.aborted || !(issue instanceof SiteConnectionRequestError) || !["SITE_REQUEST_FAILED","SITE_POOL_STORAGE_UNAVAILABLE","SITE_POOL_UNAVAILABLE","SITE_POOL_NOT_READY","SITE_POOL_RECONCILIATION_REQUIRED","SITE_POOL_RESERVATION_EXPIRED","SITE_TIMEOUT","SITE_NETWORK_UNAVAILABLE","SITE_TLS_FAILED","SITE_REST_UNAVAILABLE","SITE_UNAVAILABLE"].includes(issue.code)) throw issue;
        onStage?.("queued"); await waitForPreparation(signal); signal.throwIfAborted();
      }
    }
  };
  const publicationStateRequest = async <T>():Promise<T> => {
    for (;;) {
      try { return await request<T>("/api/sites/publication"); }
      catch (issue) {
        if (signal.aborted || !(issue instanceof SiteConnectionRequestError) || !["SITE_REQUEST_FAILED","SITE_PUBLISH_UNAVAILABLE","SITE_PUBLISH_RECONCILIATION_REQUIRED","SITE_UNAVAILABLE","SITE_TIMEOUT","SITE_NETWORK_UNAVAILABLE"].includes(issue.code)) throw issue;
        onStage?.("queued"); await waitForPreparation(signal); signal.throwIfAborted();
      }
    }
  };
  const remember = async (p: SitePublication) => {
    if (!uuid(p?.id) || !uuid(p.idempotencyKey) || !hash(p.projectHash) || !Number.isSafeInteger(p.expectedVersion) || p.expectedVersion < 0 || !safeTechnicalUrl(p.technicalUrl)) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
    const same = intent!.publication?.key === p.idempotencyKey;
    intent!.preparation = null; intent!.publication = { key: p.idempotencyKey, hash: p.projectHash, expectedVersion: p.expectedVersion, id: p.id, status: p.status === "applied" ? "applied" : "needs_attention", project: same ? intent!.publication!.project : null }; await rememberPreparation();
  };
  const finish = async (p: SitePublication) => { checkedApplied(p); await remember(p); onStage?.("ready"); return { publication: p, technicalUrl: p.technicalUrl, intent: copy(intent!), resumed, projectMatchesPublication: await projectHash(currentProject) === p.projectHash }; };
  const waitPublication = async (initial:SitePublication):Promise<Awaited<ReturnType<typeof finish>>> => {
    if(initial.status==="applied")return finish(initial);
    if(!["pending","needs_attention"].includes(initial.status))throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
    await remember(initial);onStage?.("queued");
    for(;;){
      await waitForPreparation(signal);signal.throwIfAborted();
      let state:{publication:SitePublication|null};
      try{state=await request<{publication:SitePublication|null}>("/api/sites/publication");}
      catch(issue){if(signal.aborted||!(issue instanceof SiteConnectionRequestError)||!["SITE_REQUEST_FAILED","SITE_PUBLISH_UNAVAILABLE","SITE_PUBLISH_RECONCILIATION_REQUIRED","SITE_UNAVAILABLE","SITE_TIMEOUT","SITE_NETWORK_UNAVAILABLE"].includes(issue.code))throw issue;continue;}
      const current=state.publication;if(!current)continue;
      if(current.id!==initial.id||current.idempotencyKey!==initial.idempotencyKey||current.projectHash!==initial.projectHash||current.expectedVersion!==initial.expectedVersion||current.technicalUrl!==initial.technicalUrl)throw new SiteConnectionRequestError("SITE_PUBLISH_RECONCILIATION_REQUIRED");
      if(current.status==="applied")return finish(current);
      if(!["pending","needs_attention"].includes(current.status))throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
      onStage?.("queued");
    }
  };
  const resume = async (p: SitePublication) => { resumed = true;if(p.status==="pending")return waitPublication(p);await remember(p); onStage?.("wordpress"); const result = await request<{ publication: SitePublication }>("/api/sites/publication", "POST", { action: "resume", id: p.id }); return waitPublication(result.publication); };
  try {
    signal.throwIfAborted(); onStage?.("preparing");
    let pool = await preparationRequest<PoolState>();
    const acceptDemand = (value: PoolState) => {
      if (value.request && value.request.idempotencyKey !== intent!.prepareKey) throw new SiteConnectionRequestError("SITE_POOL_CONFLICT");
      // An existing publication keeps its accepted snapshot even if the editor
      // now shows another preview. A fresh preparation always uses its own hash.
      const expectedHash = value.assignment?.status === "assigned" && !intent!.preparation && intent!.publication ? intent!.publication.hash : preparationHash;
      const demand = checkedPoolDemand(value.request, expectedHash);
      if (demand && intent!.preparation?.requestId && demand.id !== intent!.preparation.requestId) throw new SiteConnectionRequestError("SITE_POOL_CONFLICT");
      if (demand && value.assignment && demand.assignmentId !== value.assignment.id) throw new SiteConnectionRequestError("SITE_POOL_CONFLICT");
      return demand;
    };
    acceptDemand(pool);
    const stored=pool.request;
    if(stored?.idempotencyKey===intent.prepareKey&&stored.projectHash===preparationHash&&stored.publicationKey===(intent.publicationKey??intent.prepareKey)){
      const expected=stored.publicationExpectedVersion;
      if(!Number.isSafeInteger(expected)||Number(expected)<0||Number(expected)>=2147483647||intent.publicationExpectedVersion!=null&&intent.publicationExpectedVersion!==expected)throw new SiteConnectionRequestError("SITE_POOL_CONFLICT");
      intent.publicationExpectedVersion=Number(expected);
    }
    if (!pool.assignment && pool.existingConnection) throw new SiteConnectionRequestError("SITE_POOL_CONFLICT");
    if(pool.assignment?.status==="assigned"&&intent.publicationExpectedVersion==null){
      intent.preparation??={requestId:null,hash:preparationHash,project:preparationProject};
      if(stored?.idempotencyKey!==intent.prepareKey||stored.projectHash!==preparationHash||!stored.project){
        await rememberPreparation();pool=await preparationRequest<PoolState>("POST",{action:"prepare",idempotencyKey:intent.prepareKey,projectHash:preparationHash,project:preparationProject});acceptDemand(pool);
      }
      for(;;){
        const observed=await publicationStateRequest<{publication:SitePublication|null;remote:SitePublicationReceipt|null}>();
        if(observed.publication&&observed.publication.status!=="applied")return resume(observed.publication);
        const remoteVersion=observed.remote?.version;
        if(Number.isSafeInteger(remoteVersion)&&Number(remoteVersion)>=0&&Number(remoteVersion)<2147483647){intent.publicationExpectedVersion=Number(remoteVersion);break;}
        if(observed.publication?.status==="applied"){checkedApplied(observed.publication);intent.publicationExpectedVersion=observed.publication.receipt!.version;break;}
        onStage?.("queued");await waitForPreparation(signal);signal.throwIfAborted();
      }
      await rememberPreparation();
    }
    if(pool.assignment?.status!=="assigned"&&intent.publicationExpectedVersion==null)intent.publicationExpectedVersion=0;
    if (!pool.assignment || ["reserved","released","needs_attention"].includes(pool.assignment.status) || !intent.publication) {
      intent.preparation ??= { requestId: null, hash: preparationHash, project: preparationProject };
      for (;;) {
        await rememberPreparation(); pool = await preparationRequest<PoolState>("POST", { action: "prepare", idempotencyKey: intent!.prepareKey, projectHash: preparationHash,project:preparationProject,publicationKey:intent!.publicationKey??intent!.prepareKey,publicationExpectedVersion:intent!.publicationExpectedVersion });
        const demand = acceptDemand(pool);
        if(demand?.project&&uuid(demand.idempotencyKey)&&demand.idempotencyKey===intent.prepareKey&&demand.publicationKey===(intent.publicationKey??intent.prepareKey)&&demand.publicationExpectedVersion===intent.publicationExpectedVersion&&await projectHash(parseGeneratedSite(demand.project)!)===preparationHash)serverCheckpoint=true;
        if (pool.assignment?.status === "assigned") break;
        if (!demand || demand.status !== "waiting") throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
        intent.preparation.requestId = demand.id; await rememberPreparation(); onStage?.("queued");
        // The persisted demand is the sole authority for the admin runner.
        // No account, slot, authority or publication identifier comes from this body.
        const preparationStatus = await requestAdminPoolPreparation(accountId, signal);
        capacityWaits = preparationStatus === "waiting_capacity" ? Math.min(3,capacityWaits+1) : 0;
        // Keep the same durable intent while the private cron can finish it.
        // Back off to 20/40/60s; cancellation never submits another generation.
        for (let wait=0;wait<Math.max(1,capacityWaits);wait++) await waitForPreparation(signal);
        signal.throwIfAborted();
        pool = await preparationRequest<PoolState>(); acceptDemand(pool);
        if (pool.assignment?.status === "assigned") break;
      }
    }
    if (pool.assignment?.status !== "assigned" || pool.assignment.publicationAllowed !== true || !safeTechnicalUrl(pool.assignment.technicalUrl)) throw new SiteConnectionRequestError("SITE_POOL_NOT_READY");
    const state = await publicationStateRequest<{ publication: SitePublication | null; remote: SitePublicationReceipt | null; liveBinding?: SitePublicationLiveBinding | null }>();
    if (state.publication && state.publication.status !== "applied") return await resume(state.publication);
    let retained = intent!.publication;
    if (state.publication?.status === "applied" && (state.publication.projectHash === await projectHash(currentProject) || intent.preparation && state.publication.projectHash === preparationHash
      || state.publication.idempotencyKey === retained?.key && retained.status !== "applied")) { resumed = true; return await finish(state.publication); }
    if (retained?.status === "applied") { intent!.publication = null; retained = null; }
    if (!state.remote || !Number.isSafeInteger(state.remote.version) || state.remote.version < 0 || typeof state.remote.noindex !== "boolean"
      || state.remote.noindex === false && !parseSitePublicationLiveBinding(state.liveBinding, state.remote.projectHash)) throw new SiteConnectionRequestError("SITE_PUBLISH_UNAVAILABLE");
    if (!retained) {
      if(intent!.publicationExpectedVersion==null)throw new SiteConnectionRequestError("SITE_PUBLISH_RECONCILIATION_REQUIRED");
      intent!.publication = { key:intent!.publicationKey??intent!.prepareKey, hash: preparationHash, expectedVersion:intent!.publicationExpectedVersion, project: preparationProject, id: null, status: "prepared" }; intent.preparation = null;
      if(serverCheckpoint)await rememberPreparation();else await persist();
    }
    const operation = intent!.publication!;
    if (!operation.project || await projectHash(operation.project) !== operation.hash || operation.expectedVersion !== state.remote.version || operation.status === "applied") throw new SiteConnectionRequestError("SITE_PUBLISH_RECONCILIATION_REQUIRED");
    operation.status = "submitting"; if(serverCheckpoint)await rememberPreparation();else await persist(); onStage?.("wordpress");
    const result = await request<{ publication: SitePublication }>("/api/sites/publication", "POST", { idempotencyKey: operation.key, expectedVersion: operation.expectedVersion, project: operation.project });
    if (result.publication?.idempotencyKey !== operation.key || result.publication.projectHash !== operation.hash) throw new SiteConnectionRequestError("SITE_PUBLISH_RECONCILIATION_REQUIRED");
    return await waitPublication(result.publication);
  } catch (issue) {
    if (!signal.aborted) onStage?.("error");
    throw new SiteLaunchClientError(issue instanceof SiteConnectionRequestError ? issue.code : "SITE_REQUEST_FAILED", copy(intent));
  }
}
