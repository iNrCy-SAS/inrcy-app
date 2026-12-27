import assert from "node:assert/strict";
import test from "node:test";

import {
  inrAgentEditorialRetryDecision,
  inrAgentEditorialErrorCode,
  inrAgentEditorialPreparationError,
  inrAgentEditorialPublicErrorMessage,
  inrAgentEditorialRetryReason,
  isInrAgentEditorialQuotaLimitError,
  isTerminalInrAgentEditorialFailure,
  shouldRecoverInrAgentEditorialFailure,
  shouldResumeInrAgentMediaCreditFailure,
  shouldRearmLegacyInrAgentEditorialImage,
} from "../../lib/inrAgentEditorialRetryPolicy.ts";

test("only known future unapproved legacy image failures can receive the one versioned repair", () => {
  const args = { automationEnabled: true, status: "failed", scheduledFor: "2026-12-09T08:00:00Z",
    mediaKind: "image", nowMs: Date.parse("2026-12-04T18:00:00Z"), validatedAt: null, refusedAt: null,
    metadata: { editorialPlan: true, editorialState: "failed", editorialAttempts: 8, editorialRetryReason: "transient_error",
      editorialLastError: "Le média de cette publication n’a pas pu être préparé. Réessayez dans quelques instants.",
      editorialMediaGeneration: { signature: "legacy-signature", idea: "Le chantier", enginePolicyVersion: null } } };
  assert.equal(shouldRearmLegacyInrAgentEditorialImage(args), true);
  assert.equal(shouldRearmLegacyInrAgentEditorialImage({ ...args, metadata: { ...args.metadata,
    editorialLastErrorCode: "AI_MEDIA_LOGO_NO_SAFE_PLACEMENT", editorialLastError: "ai_media_logo_no_safe_placement" } }), true);
  for (const status of ["draft", "executing", "refused", "cancelled", "validated", "scheduled", "completed", "pending_validation"])
    assert.equal(shouldRearmLegacyInrAgentEditorialImage({ ...args, status }), false, status);
  for (const patch of [
    { automationEnabled: false }, { validatedAt: "2026-12-04T17:00:00Z" }, { refusedAt: "2026-12-04T17:00:00Z" },
    { mediaKind: "video" }, { scheduledFor: "2026-12-03T08:00:00Z" }, { scheduledFor: null },
  ]) assert.equal(shouldRearmLegacyInrAgentEditorialImage({ ...args, ...patch }), false);
  for (const metadata of [
    { ...args.metadata, editorialLegacyImageRepairVersion: 1 }, { ...args.metadata, editorialPlan: false },
    { ...args.metadata, editorialRetryable: false }, { ...args.metadata, editorialRetryReason: "quota" },
    { ...args.metadata, editorialRetryReason: "content_policy" }, { ...args.metadata, editorialRetryReason: "configuration" },
    { ...args.metadata, editorialRetryReason: "inr_agent_media_unreadable" },
    { ...args.metadata, editorialLastError: "another unknown error" },
    { ...args.metadata, editorialMediaGeneration: { ...args.metadata.editorialMediaGeneration, enginePolicyVersion: 2 } },
  ]) assert.equal(shouldRearmLegacyInrAgentEditorialImage({ ...args, metadata }), false);
  for (const editorialLastErrorCode of ["AI_MEDIA_NARRATION_VOICE_CONSENT_REQUIRED", "AI_MEDIA_ACCOUNT_ACCESS_DENIED", "AI_MEDIA_QUOTA_REACHED",
    "AI_MEDIA_CONTENT_POLICY_REJECTED", "AI_MEDIA_PROFILE_LOGO_UNAVAILABLE", "INR_AGENT_AI_MEDIA_CREDIT_RECONCILIATION_REQUIRED"]) {
    assert.equal(shouldRearmLegacyInrAgentEditorialImage({ ...args, metadata: { ...args.metadata, editorialLastErrorCode } }), false, editorialLastErrorCode);
  }
});

test("the HTTP cause survives while only allowlisted media explanations reach the action", () => {
  const error = inrAgentEditorialPreparationError({
    code: "AI_MEDIA_GENERATION_TIMEOUT", error: "private upstream token=secret", retryable: true,
  }, 504);
  assert.equal(error.code, "AI_MEDIA_GENERATION_TIMEOUT");
  assert.equal(error.status, 504);
  assert.equal(error.retryable, true);
  assert.equal(inrAgentEditorialErrorCode(error), "AI_MEDIA_GENERATION_TIMEOUT");
  assert.match(inrAgentEditorialPublicErrorMessage(error), /délai disponible/);
  assert.doesNotMatch(inrAgentEditorialPublicErrorMessage(error), /private|token|secret/);
  assert.doesNotMatch(inrAgentEditorialPublicErrorMessage(new Error("https://private.example?token=secret")), /https|private|secret/);
});

test("consent configuration access and permanent refusals stop even when transport suggests retrying", () => {
  for (const code of ["AI_MEDIA_NARRATION_VOICE_CONSENT_REQUIRED", "AI_MEDIA_PROFILE_LOGO_UNAVAILABLE",
    "AI_MEDIA_REFERENCE_REQUIRED", "AI_MEDIA_ACCOUNT_ACCESS_DENIED", "AI_MEDIA_GATEWAY_NOT_CONFIGURED",
    "AI_MEDIA_VIDEO_CONFIGURATION_REJECTED", "AI_MEDIA_IDEMPOTENCY_CONFLICT", "INR_AGENT_AI_MEDIA_ENGINE_SNAPSHOT_UNAVAILABLE"]) {
    const error = inrAgentEditorialPreparationError({ code, error: "temporary timeout", retryable: true }, 503);
    assert.equal(inrAgentEditorialRetryReason(error), "configuration", code);
    assert.deepEqual(inrAgentEditorialRetryDecision({ error, attempts: 1, nowMs: 0 }), { quotaLimited: false, retry: false, retryAt: null });
    const row = { status: "failed", editorialState: "failed", attempts: 1, error: "temporary timeout", errorCode: code, retryReason: "transient_error" };
    assert.equal(shouldRecoverInrAgentEditorialFailure(row), false, code);
    assert.equal(isTerminalInrAgentEditorialFailure(row), true, code);
  }
  for (const status of [400, 401, 403, 404, 422]) {
    assert.equal(inrAgentEditorialRetryDecision({ error: inrAgentEditorialPreparationError({}, status), attempts: 1, nowMs: 0 }).retry, false);
  }
  const stopped = inrAgentEditorialPreparationError({ error: "unknown failure", retryable: false }, 503);
  assert.equal(inrAgentEditorialRetryReason(stopped), "permanent_error");
  assert.equal(inrAgentEditorialRetryDecision({ error: stopped, attempts: 1, nowMs: 0 }).retry, false);
});

test("a failed quota check blocks generation but uses the bounded 15 minute retry", () => {
  const error = inrAgentEditorialPreparationError({
    code: "ai_quota_unavailable", error: "La protection de quota iNr’Agent est momentanément indisponible.",
  }, 503);
  assert.equal(isInrAgentEditorialQuotaLimitError(error), false);
  assert.equal(isInrAgentEditorialQuotaLimitError(error.message), false);
  assert.equal(inrAgentEditorialRetryReason(error), "transient_error");
  assert.match(inrAgentEditorialPublicErrorMessage(error), /quota IA.*indisponible/);
  assert.deepEqual(inrAgentEditorialRetryDecision({ error, attempts: 7, nowMs: 0 }),
    { quotaLimited: false, retry: true, retryAt: "1970-01-01T00:15:00.000Z" });
  assert.equal(inrAgentEditorialRetryDecision({ error, attempts: 8, nowMs: 0 }).retry, false);
  const row = { status: "failed", editorialState: "failed", error: "Erreur", errorCode: error.code, retryReason: "quota", attempts: 8 };
  assert.equal(isTerminalInrAgentEditorialFailure(row), true);
  assert.equal(shouldRecoverInrAgentEditorialFailure(row), false);
  for (const code of ["ai_quota_reached", "inr_agent_quota_reached"]) {
    assert.equal(inrAgentEditorialRetryReason({ code, status: 429 }), "quota");
  }
});

test("temporary provider and finalization failures retain bounded retries and quotas retain their slower limit", () => {
  for (const code of ["AI_MEDIA_GENERATION_TIMEOUT", "AI_MEDIA_CONNECTION_INTERRUPTED", "INR_AGENT_AI_MEDIA_FINALIZATION_PENDING"]) {
    const error = inrAgentEditorialPreparationError({ code, retryable: true }, 503);
    assert.equal(inrAgentEditorialRetryDecision({ error, attempts: 7, nowMs: 0 }).retryAt, "1970-01-01T00:15:00.000Z");
    assert.equal(inrAgentEditorialRetryDecision({ error, attempts: 8, nowMs: 0 }).retry, false);
  }
  const pending = inrAgentEditorialPreparationError({ code: "INR_AGENT_AI_MEDIA_FINALIZATION_PENDING" }, 503);
  assert.equal(inrAgentEditorialRetryReason(pending), "finalization_pending");
  assert.match(inrAgentEditorialPublicErrorMessage(pending), /fichiers déjà créés sont conservés/);
  assert.equal(shouldRecoverInrAgentEditorialFailure({ status: "failed", editorialState: "failed", attempts: 2,
    error: "pending", retryReason: "finalization_pending" }), true);
  for (const quota of [inrAgentEditorialPreparationError({}, 429), inrAgentEditorialPreparationError({ code: "AI_MEDIA_QUOTA_REACHED" }, 403)]) {
    assert.deepEqual(inrAgentEditorialRetryDecision({ error: quota, attempts: 11, nowMs: 0 }), { quotaLimited: true, retry: true, retryAt: "1970-01-01T06:00:00.000Z" });
    assert.equal(inrAgentEditorialRetryDecision({ error: quota, attempts: 12, nowMs: 0 }).retry, false);
  }
  assert.equal(inrAgentEditorialRetryDecision({ error: { code: "AI_MEDIA_PROVIDER_BALANCE_INSUFFICIENT" }, attempts: 1, nowMs: 0 }).retry, false);
});

test("les avances reprennent uniquement les futurs créneaux bloqués par les crédits médias", () => {
  const args = {status:"failed",editorialPlan:true,scheduledFor:"2026-10-20T12:00:00Z",error:"Le quota de médias est insuffisant pour terminer cette publication. Les médias déjà préparés sont conservés pour la reprise.",nowMs:Date.parse("2026-10-16T12:00:00Z")};
  assert.equal(shouldResumeInrAgentMediaCreditFailure(args),true);
  assert.equal(shouldResumeInrAgentMediaCreditFailure({...args,status:"draft"}),true);
  for(const status of ["executing","cancelled","refused","published","pending_validation","scheduled"])
    assert.equal(shouldResumeInrAgentMediaCreditFailure({...args,status}),false);
  for(const error of ["Quota IA atteint","Too many requests 429","AI_GATEWAY_ACCOUNT_LIMIT_REACHED","Provider quota reached","Le JSON généré est invalide."])
    assert.equal(shouldResumeInrAgentMediaCreditFailure({...args,error}),false);
  assert.equal(shouldResumeInrAgentMediaCreditFailure({...args,refusedAt:"2026-10-15T12:00:00Z"}),false);
  assert.equal(shouldResumeInrAgentMediaCreditFailure({...args,editorialPlan:false}),false);
  assert.equal(shouldResumeInrAgentMediaCreditFailure({...args,scheduledFor:"2026-10-10T12:00:00Z"}),false);
  assert.equal(shouldResumeInrAgentMediaCreditFailure({...args,scheduledFor:null}),false);
});

test("la limite de sécurité IA est traitée comme un quota temporaire", () => {
  const message =
    "La limite quotidienne de sécurité IA (coût de sécurité) de ce compte est atteinte. Réessayez plus tard.";
  assert.equal(isInrAgentEditorialQuotaLimitError(message), true);
  assert.deepEqual(
    inrAgentEditorialRetryDecision({
      error: message,
      attempts: 4,
      nowMs: Date.parse("2026-09-18T12:00:00.000Z"),
    }),
    {
      quotaLimited: true,
      retry: true,
      retryAt: "2026-09-18T18:00:00.000Z",
    },
  );
});

test("seul l'échec définitif relâche le sujet, y compris après un quota", () => {
  const transient = {
    status: "failed", editorialState: "failed", retryReason: "transient_error",
    error: "Préparation refusée (500).",
  };
  assert.equal(isTerminalInrAgentEditorialFailure({ ...transient, attempts: 7 }), false);
  assert.equal(isTerminalInrAgentEditorialFailure({ ...transient, attempts: 8 }), true);
  assert.equal(isTerminalInrAgentEditorialFailure({ ...transient, status: "draft", attempts: 8 }), false);

  const quota = { ...transient, retryReason: "quota", error: "Quota IA atteint" };
  assert.equal(isTerminalInrAgentEditorialFailure({ ...quota, attempts: 8 }), false);
  assert.equal(isTerminalInrAgentEditorialFailure({ ...quota, attempts: 11 }), false);
  assert.equal(isTerminalInrAgentEditorialFailure({ ...quota, attempts: 12 }), true);
  assert.equal(isTerminalInrAgentEditorialFailure({ ...transient, error: "Limite de sécurité IA atteinte", attempts: 8 }), false);
});

test("un ancien échec terminal de quota est remis dans la file", () => {
  assert.equal(
    shouldRecoverInrAgentEditorialFailure({
      status: "failed",
      editorialState: "failed",
      attempts: 4,
      error:
        "La limite mensuelle de sécurité IA (appels) de ce compte est atteinte.",
      retryReason: "quota",
    }),
    true,
  );
  assert.equal(
    shouldRecoverInrAgentEditorialFailure({
      status: "failed",
      editorialState: "failed",
      attempts: 4,
      error: "Le JSON généré est invalide.",
      retryReason: "invalid_payload",
    }),
    false,
  );
});

test("un échec 500 générique reste transitoire au-delà de quatre essais", () => {
  assert.equal(
    shouldRecoverInrAgentEditorialFailure({
      status: "failed",
      editorialState: "failed",
      attempts: 4,
      error: "Préparation éditoriale refusée (500).",
      retryReason: "transient_error",
    }),
    true,
  );
  assert.equal(
    shouldRecoverInrAgentEditorialFailure({
      status: "failed",
      editorialState: "failed",
      attempts: 8,
      error: "Préparation éditoriale refusée (500).",
      retryReason: "transient_error",
    }),
    false,
  );
});

test("a content refusal stops identical retries immediately without confusing account safety quotas", () => {
  const error = Object.assign(new Error("Le moteur a refusé le rendu."), { code: "AI_MEDIA_CONTENT_POLICY_REJECTED" });
  assert.deepEqual(inrAgentEditorialRetryDecision({ error, attempts: 1, nowMs: 0 }), { quotaLimited: false, retry: false, retryAt: null });
  const row = { status: "failed", editorialState: "failed", attempts: 1, error: error.message, retryReason: "content_policy" };
  assert.equal(shouldRecoverInrAgentEditorialFailure(row), false);
  assert.equal(isTerminalInrAgentEditorialFailure(row), true);
  const legacy = { ...row, error: "Your request was rejected by the safety system", retryReason: "transient_error" };
  assert.equal(shouldRecoverInrAgentEditorialFailure(legacy), false);
  assert.equal(isTerminalInrAgentEditorialFailure(legacy), true);
  assert.equal(inrAgentEditorialRetryDecision({ error: "La limite quotidienne de sécurité IA est atteinte.", attempts: 1, nowMs: 0 }).quotaLimited, true);
});
