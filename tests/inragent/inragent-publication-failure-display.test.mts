import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import ts from "typescript";
import { aiMediaPublicErrorsFixture, userFacingErrorsFixture } from "../helpers/user-facing-errors-fixture.mts";
import { inrAgentEditorialPreparationState } from "../../app/dashboard/agent/_lib/agent.utils.ts";
import { inrAgentPublicationFailureMessageKey, inrAgentPublicationFailurePublicCode } from "../../lib/inrAgentPublicationFailureMessage.ts";
import { AI_MEDIA_PUBLIC_ERROR_CATALOG } from "../../lib/aiMediaGenerationPublicErrors.ts";
import { runtimeModules } from "./runtime-module-loader.mts";
import { canReviseInrAgentPublication } from "../../lib/inrAgentPublicationRevision.ts";
import { publicationReviewStates } from "../../lib/inrAgentPublicationReview.ts";

const { rowToInrAgentAction } = runtimeModules()<typeof import("../../lib/inrAgentActions.ts")>("lib/inrAgentActions.ts");

type ErrorAction = { status: string; lastError?: string | null; automationKey?: string | null; actionType?: string | null; executionPolicy?: string | null; validationRequired?: boolean; payload?: Record<string, unknown> };
const file = new URL("../../app/dashboard/agent/AgentClient.tsx", import.meta.url);
const source = ts.createSourceFile("AgentClient.tsx", readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = new Map<string, ts.FunctionDeclaration>();
let failureBinding: ts.Expression | undefined;
function visit(node: ts.Node) {
  if (ts.isFunctionDeclaration(node) && node.name) declarations.set(node.name.text, node);
  if (ts.isVariableDeclaration(node) && node.name.getText(source) === "publishFailureMessage") failureBinding = node.initializer;
  ts.forEachChild(node, visit);
}
visit(source);
for (const name of ["publicationFailureMessage", "PublicationFailureNotice", "isAgentActionAwaitingValidation"]) assert.ok(declarations.has(name), name);
assert.ok(failureBinding);
const javascript = ts.transpileModule([...declarations.entries()].filter(([name]) => ["publicationFailureMessage", "PublicationFailureNotice", "isAgentActionAwaitingValidation"].includes(name)).map(([, node]) => node.getText(source)).join("\n"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
}).outputText;
const { message, Notice, canReview } = new Function("getLocalizedErrorMessage", "inrAgentEditorialPreparationState", "styles", "React", "asRecord", "pendingActionStatuses", "inrAgentPublicationFailureMessageKey", "inrAgentPublicationFailurePublicCode", "getLocalizedAiMediaGenerationErrorMessage", javascript + ";return {message:publicationFailureMessage,Notice:PublicationFailureNotice,canReview:isAgentActionAwaitingValidation};")(
  userFacingErrorsFixture.getLocalizedErrorMessage, inrAgentEditorialPreparationState, { publishTextUrlError: "publication-error" }, { createElement },
  (value: unknown) => value && typeof value === "object" ? value : null, new Set(["prepared", "pending_validation", "pending"]),
  inrAgentPublicationFailureMessageKey, inrAgentPublicationFailurePublicCode, aiMediaPublicErrorsFixture.getLocalizedAiMediaGenerationErrorMessage,
) as {
  message: (action: ErrorAction | null, locale: string, translate?: (key: string) => string) => string | null;
  Notice: (props: { message: string | null }) => ReturnType<typeof createElement> | null;
  canReview: (action: ErrorAction & { validationRequired: boolean; payload: Record<string, unknown> }) => boolean;
};
const visible = new Function("isPublishView", "selectedPreparedAction", "locale", "publicationFailureMessage", "i18nT", "return (" + failureBinding.getText(source) + ");") as
  (view: boolean, action: ErrorAction | null, locale: string, format: typeof message) => string | null;
const mediaFailure = "Le média de cette publication n’a pas pu être préparé. Réessayez dans quelques instants.";
function render(value: string | null) { return renderToStaticMarkup(createElement(Notice, { message: value })); }
const editorialDraft = { automationKey: "publish", actionType: "publication", status: "draft", payload: { editorialPlan: { state: "draft" } } };
const readyAutomatic = { ...editorialDraft, status: "prepared", executionPolicy: "automatic_after_settings", validationRequired: false,
  payload: { editorialPlan: { state: "ready" } }, lastError: "TikTok attend la validation de ses paramètres avant programmation." };

test("the public editorial projection announces only a real retry and never leaks generation metadata", () => {
  const row = { id: "blocked-slot", automation_key: "publish", action_type: "publication", status: "draft",
    last_error: "AI_MEDIA_LOGO_NO_SAFE_PLACEMENT", validation_required: true, execution_policy: "manual_validation",
    payload: { editorialPlan: { state: "queued" } },
    metadata: { editorialPlan: true, editorialState: "retry", editorialRetryable: true,
      editorialNextRetryAt: "2026-12-04T18:15:00Z", editorialMediaGeneration: { idea: "private generation snapshot" }, secret: "private token" } };
  const retry = rowToInrAgentAction(row);
  assert.equal(inrAgentEditorialPreparationState(retry), "retry");
  assert.deepEqual(retry.payload.editorialPreparation, { state: "retry", retryable: true, retryAt: "2026-12-04T18:15:00Z" });
  assert.equal(Object.hasOwn(row.payload, "editorialPreparation"), false);
  assert.doesNotMatch(JSON.stringify(retry.payload), /private|secret|editorialMediaGeneration/);
  for (const metadata of [
    { ...row.metadata, editorialNextRetryAt: null },
    { ...row.metadata, editorialRetryable: false },
    { ...row.metadata, editorialState: "failed" },
  ]) {
    const stopped = rowToInrAgentAction({ ...row, metadata });
    assert.equal(inrAgentEditorialPreparationState(stopped), "failed");
    assert.equal(stopped.validationRequired, true);
    assert.equal(stopped.executionPolicy, "manual_validation");
    assert.ok(message(stopped, "fr-FR"), "A stopped preparation stays visible without an automatic retry promise");
    assert.equal(canReview(stopped), false);
  }
});

test("a permanently blocked calendar publication keeps its precise explanation localized in ten languages", () => {
  for (const code of ["AI_MEDIA_LOGO_NO_SAFE_PLACEMENT", "AI_MEDIA_IDEMPOTENCY_CONFLICT", "AI_MEDIA_NARRATION_VOICE_CONSENT_REQUIRED"] as const) {
    const action = rowToInrAgentAction({ id: "blocked-slot", automation_key: "publish", action_type: "publication", target_tool: "booster", status: "failed", scheduled_for: "2026-12-09T08:00:00Z",
      last_error: `${AI_MEDIA_PUBLIC_ERROR_CATALOG[code].reason} ${AI_MEDIA_PUBLIC_ERROR_CATALOG[code].action}`,
      payload: { editorialPlan: { state: "queued" } }, metadata: { editorialPlan: true, editorialState: "failed", editorialRetryable: false },
      validation_required: true, execution_policy: "manual_validation" });
    assert.equal(inrAgentEditorialPreparationState(action), "failed");
    for (const locale of ["fr-FR", "en-GB", "es-ES", "it-IT", "de-DE", "nl-NL", "pt-PT", "th-TH", "zh-CN", "tr-TR"]) {
      const copy = message(action, locale)!;
      assert.equal(copy, aiMediaPublicErrorsFixture.getLocalizedAiMediaGenerationErrorMessage(code, locale));
      assert.match(render(copy), /role="alert"/);
      assert.doesNotMatch(copy, /AI_MEDIA_|private|token=/);
    }
    assert.equal(canReview(action), false);
    assert.deepEqual(publicationReviewStates(action, Date.parse("2026-12-04T18:00:00Z")), ["failed"]);
    assert.equal(canReviseInrAgentPublication(action), true, "The blocked future publication remains available for an explicit correction");
    assert.equal(action.status, "failed");
  }
});

test("an existing media awaiting credit reconciliation asks for support in ten languages without promising an automatic retry", () => {
  const copy = "Le média déjà créé est conservé. Sa reprise nécessite une vérification par l’assistance.";
  for (const locale of ["fr-FR", "en-GB", "es-ES", "it-IT", "de-DE", "nl-NL", "pt-PT", "th-TH", "zh-CN", "tr-TR"]) {
    const catalog = JSON.parse(readFileSync(new URL(`../../messages/${locale}/agent.json`, import.meta.url), "utf8"));
    for (const lastError of [copy, "inr_agent_ai_media_credit_reconciliation_required"]) {
      assert.equal(inrAgentPublicationFailureMessageKey(lastError), "publication_preparation_credit_reconciliation_required");
      const action = { ...editorialDraft, status: "failed", lastError,
        payload: { ...editorialDraft.payload, editorialPreparation: { state: "failed", retryable: false, retryAt: null } } };
      assert.equal(inrAgentEditorialPreparationState(action), "failed");
      const localized = message(action, locale, key => catalog[key]);
      assert.equal(localized, catalog.publication_preparation_credit_reconciliation_required);
      assert.match(render(localized), /role="alert"/);
    }
  }
  assert.equal(inrAgentPublicationFailureMessageKey(`${copy} token=secret`), null);
});

test("le refus de sécurité de la publication du 8 décembre conserve son explication publique dans chaque langue", () => {
  const entry = AI_MEDIA_PUBLIC_ERROR_CATALOG.AI_MEDIA_CONTENT_POLICY_REJECTED;
  const lastError = `${entry.reason} ${entry.action}`;
  const action = { ...editorialDraft, id: "173cce72-0652-c3c0-25d9-15e834828ef8", status: "failed", scheduledFor: "2026-12-08T17:00:00.000Z", lastError,
    payload: { editorialPlan: { state: "queued", mediaKind: "video", videoDurationSeconds: 8 } } };
  for (const locale of ["fr-FR", "en-GB", "es-ES", "it-IT", "de-DE", "nl-NL", "pt-PT", "th-TH", "zh-CN", "tr-TR"]) {
    const catalog = JSON.parse(readFileSync(new URL(`../../messages/${locale}/agent.json`, import.meta.url), "utf8"));
    const translate = (key: string) => catalog[key];
    for (const reason of [lastError, "AI_MEDIA_CONTENT_POLICY_REJECTED"]) {
      const copy = message({ ...action, lastError: reason }, locale, translate);
      assert.equal(copy, catalog.publication_preparation_content_rejected);
      assert.notEqual(copy, userFacingErrorsFixture.getLocalizedErrorMessage(null, locale));
      assert.match(render(copy), /role="alert"/);
    }
    assert.equal(canReview({ ...action, validationRequired: true }), false);
    assert.equal(inrAgentPublicationFailureMessageKey(`${lastError} Authorization: Bearer private-secret`), null);
    assert.doesNotMatch(message({ ...action, lastError: `${lastError} Authorization: Bearer private-secret` }, locale, translate)!, /private-secret|Bearer/);
  }
});

test("seules les copies exactes du catalogue public ou ses codes sont reconnues", () => {
  for (const code of ["AI_MEDIA_CONTENT_POLICY_REJECTED", "AI_MEDIA_REFERENCE_POLICY_REJECTED", "AI_MEDIA_AUDIO_SAFETY_FILTERED", "AI_MEDIA_VIDEO_SAFETY_FILTERED"] as const) {
    const entry = AI_MEDIA_PUBLIC_ERROR_CATALOG[code];
    assert.equal(inrAgentPublicationFailureMessageKey(code), "publication_preparation_content_rejected");
    assert.equal(inrAgentPublicationFailureMessageKey(`${entry.reason} ${entry.action}`), "publication_preparation_content_rejected");
    assert.equal(inrAgentPublicationFailureMessageKey(`private diagnostic ${code} token=secret`), null);
  }
  assert.equal(inrAgentPublicationFailureMessageKey("une phrase inconnue"), null);
});

test("un rendu accepté en attente de récupération ne présente pas une fausse erreur", () => {
  const action: ErrorAction = { status: "draft", automationKey: "publish", actionType: "publication",
    payload: { editorialPlan: { state: "queued" } },
    lastError: "Le média est en cours de finalisation ou de récupération. Les fichiers déjà créés sont conservés." };
  assert.equal(message(action, "fr-FR"), null);
  assert.ok(message({ ...action, status: "failed" }, "fr-FR"), "Un échec terminal reste visible après la fin des reprises");
});

test("un contenu prêt dont la programmation est refusée ne redevient jamais une génération", () => {
  assert.equal(inrAgentEditorialPreparationState(readyAutomatic), "scheduling_retry");
  for (const changed of [
    { lastError: null }, { validationRequired: true }, { executionPolicy: "manual_validation" },
    { status: "scheduled" }, { automationKey: "grow" }, { actionType: "campaign" },
  ]) assert.equal(inrAgentEditorialPreparationState({ ...readyAutomatic, ...changed }), null);
  const copy = message({ ...readyAutomatic, lastError: "Authorization: Bearer private-diagnostic" }, "fr-FR");
  assert.ok(copy);
  assert.doesNotMatch(copy, /private|Bearer|Authorization/);
  for (const locale of ["fr-FR", "en-GB", "es-ES", "it-IT", "de-DE", "nl-NL", "pt-PT", "th-TH", "zh-CN", "tr-TR"]) {
    const catalog = JSON.parse(readFileSync(new URL(`../../messages/${locale}/agent.json`, import.meta.url), "utf8"));
    const translate = (key: string) => catalog[key];
    assert.equal(message(readyAutomatic, locale, translate), catalog.publication_scheduling_tiktok_review);
    assert.ok(catalog.publication_scheduling_retry);
    assert.notEqual(catalog.publication_scheduling_retry, catalog.publication_preparation_retry);
    assert.equal(message({ ...readyAutomatic, lastError: "Cette publication attend une validation manuelle." }, locale, translate), catalog.publication_scheduling_permission_review);
    assert.equal(message({ ...readyAutomatic, lastError: "Un canal sélectionné est vide ou attend sa validation." }, locale, translate), catalog.publication_scheduling_channel_review);
  }
  assert.equal(canReview({ ...readyAutomatic, payload: readyAutomatic.payload }), false);
});

test("l’attente, la génération et la reprise sont distinguées avec les seules données publiques", () => {
  assert.equal(inrAgentEditorialPreparationState(editorialDraft), "queued");
  assert.equal(message(editorialDraft, "fr-FR"), null);
  const retry = { ...editorialDraft, lastError: "deadline exceeded" };
  assert.equal(inrAgentEditorialPreparationState(retry), "retry");
  assert.match(message(retry, "fr-FR")!, /trop de temps/);
  assert.match(render(message(retry, "fr-FR")), /role="alert"/);
  assert.equal(inrAgentEditorialPreparationState({ ...retry, status: "executing" }), "generating");
  assert.equal(message({ ...retry, status: "executing" }, "fr-FR"), null);
  assert.equal(inrAgentEditorialPreparationState({ ...retry, status: "failed" }), "failed");
  for (const status of ["prepared", "pending_validation", "scheduled", "completed", "cancelled"]) {
    assert.equal(inrAgentEditorialPreparationState({ ...retry, status }), null);
    assert.equal(message({ ...retry, status }, "fr-FR"), null);
  }
  assert.equal(inrAgentEditorialPreparationState({ ...retry, payload: { editorialPlan: { state: "ready" } } }), null);
  assert.equal(inrAgentEditorialPreparationState({ ...retry, status: "executing", payload: { editorialPlan: { state: "ready" } } }), null);
  assert.equal(inrAgentEditorialPreparationState({ ...retry, actionType: "campaign" }), null);
  assert.equal(inrAgentEditorialPreparationState({ ...retry, automationKey: "grow" }), null);
  assert.equal(message({ ...retry, payload: {} }, "fr-FR"), null);
  assert.equal(canReview({ ...retry, validationRequired: true }), false);
});

test("l’aperçu affiche le motif média public réel pour une préparation échouée", () => {
  const action = { status: "failed", lastError: mediaFailure };
  const copy = visible(true, action, "fr-FR", message);
  assert.equal(copy, mediaFailure);
  const html = render(copy);
  assert.match(html, /role="alert"/);
  assert.match(html, /Le média de cette publication/);
  assert.equal(action.status, "failed");
  assert.equal(canReview({ ...action, validationRequired: true, payload: {} }), false);
});

test("les autres statuts et les autres outils ne présentent aucune alerte persistante", () => {
  assert.equal(message(null, "fr-FR"), null);
  for (const status of ["draft", "executing", "prepared", "pending_validation", "validated", "scheduled", "completed", "refused", "cancelled"]) {
    assert.equal(render(visible(true, { status, lastError: mediaFailure }, "fr-FR", message)), "");
  }
  assert.equal(render(visible(false, { status: "failed", lastError: mediaFailure }, "fr-FR", message)), "");
});

test("les causes connues de délai et de crédits gardent une explication exploitable", () => {
  assert.match(message({ status: "failed", lastError: "deadline exceeded" }, "fr-FR")!, /trop de temps/);
  assert.match(message({ status: "failed", lastError: "insufficient_credits" }, "fr-FR")!, /solde|crédits|recharge/);
  assert.ok(message({ status: "failed" }, "fr-FR"));
});

test("aucun diagnostic brut, token, HTML ou URL privée ne traverse l’affichage", () => {
  const diagnostics = [
    "Authorization: Bearer sensitive-example",
    "PGRST116: private database error",
    "Le média privé est introuvable https://private.example.test/storage/object?token=sensitive-example",
    "Erreur sur le chemin https://private.example.test/internal-path",
    "{\"error\":\"private-provider-response\",\"secret\":\"sensitive-example\"}",
    "<img src=x onerror=alert('sensitive-example')>",
    mediaFailure + " token=sensitive-example",
    "Une erreur inconnue contient sensitive-example.",
  ];
  for (const lastError of diagnostics) {
    const copy = message({ status: "failed", lastError }, "fr-FR");
    assert.ok(copy);
    assert.doesNotMatch(copy, /sensitive-example|private|PGRST|https?:|<img|token=|Bearer/i);
    assert.match(render(copy), /role="alert"/);
    const retryCopy = message({ ...editorialDraft, lastError }, "fr-FR");
    assert.ok(retryCopy);
    assert.doesNotMatch(retryCopy, /sensitive-example|private|PGRST|https?:|<img|token=|Bearer/i);
  }
  const html = render("<script>alert('test')</script>");
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
});

test("les diagnostics reconnus et le repli restent localisés dans les dix langues", () => {
  const locales = ["fr-FR", "en-GB", "es-ES", "it-IT", "de-DE", "nl-NL", "pt-PT", "th-TH", "zh-CN", "tr-TR"];
  const copies = locales.map(locale => message({ status: "failed", lastError: "deadline exceeded" }, locale));
  assert.equal(new Set(copies).size, locales.length);
  for (const locale of locales.slice(1)) {
    const copy = message({ status: "failed", lastError: mediaFailure }, locale)!;
    assert.ok(copy);
    assert.doesNotMatch(copy, /Le média de cette publication/);
    const retryCopy = message({ ...editorialDraft, lastError: "deadline exceeded" }, locale)!;
    assert.ok(retryCopy);
    assert.doesNotMatch(retryCopy, /trop de temps/);
  }
});

test("les dix langues décrivent la préparation sans heure de reprise inventée", () => {
  for (const locale of ["fr-FR", "en-GB", "es-ES", "it-IT", "de-DE", "nl-NL", "pt-PT", "th-TH", "zh-CN", "tr-TR"]) {
    const catalog = JSON.parse(readFileSync(new URL(`../../messages/${locale}/agent.json`, import.meta.url), "utf8"));
    const copies = ["publication_preparation_waiting", "publication_preparation_generating", "publication_preparation_retry"].map(key => catalog[key]);
    assert.equal(new Set(copies).size, 3);
    for (const copy of copies) {
      assert.equal(typeof copy, "string");
      assert.ok(copy.trim());
      assert.doesNotMatch(copy, /\d|cron|metadata|draft|executing|retryAt/i);
    }
  }
});
