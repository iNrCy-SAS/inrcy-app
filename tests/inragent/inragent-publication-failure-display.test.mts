import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import ts from "typescript";
import { aiMediaPublicErrorsFixture, userFacingErrorsFixture } from "../helpers/user-facing-errors-fixture.mts";
import { inrAgentEditorialPreparationState } from "../../app/dashboard/agent/_lib/agent.utils.ts";
import { inrAgentPublicationFailureMessageKey, inrAgentPublicationFailurePublicCode } from "../../lib/inrAgentPublicationFailureMessage.ts";
import { automaticScheduleFailure, inrAgentEditorialMediaRefusal } from "../../lib/inrAgentEditorialRetryPolicy.ts";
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
const visible = new Function("isPublishView", "selectedPreparedAction", "locale", "publicationFailureMessage", "i18nT",
  "editorialRestoreError", "reviewHint", "canRestoreEditorialPreparation", "return (" + failureBinding.getText(source) + ");") as
  (view: boolean, action: ErrorAction | null, locale: string, format: typeof message, translate?: unknown,
    restoreError?: unknown, hint?: string, canRestore?: boolean) => string | null;

test("la reprise remplace le diagnostic de génération par une indication à jour et respecte les changements de version", () => {
  const action = { id: "a", updatedAt: "v2", status: "failed" };
  const failure = { id: "a", version: "v2", message: "Vérifiez les connexions." };
  const old = () => "Tentatives épuisées.";
  assert.equal(visible(true, action, "fr-FR", old, undefined, failure, "Ajoutez un média.", true), failure.message);
  assert.equal(visible(true, action, "fr-FR", old, undefined, { ...failure, version: "v1" }, "Ajoutez un média.", true), "Ajoutez un média.");
  assert.equal(visible(true, action, "fr-FR", old, undefined, { ...failure, id: "b" }, undefined, true), null);
});
const mediaFailure = "Le média de cette publication n’a pas pu être préparé. Réessayez dans quelques instants.";
function render(value: string | null) { return renderToStaticMarkup(createElement(Notice, { message: value })); }
const editorialDraft = { automationKey: "publish", actionType: "publication", status: "draft", payload: { editorialPlan: { state: "draft" } } };
const readyAutomatic = { ...editorialDraft, status: "prepared", executionPolicy: "automatic_after_settings", validationRequired: false,
  payload: { editorialPlan: { state: "ready" } }, lastError: "TikTok attend la validation de ses paramètres avant programmation." };

test("manual scheduling renders only trusted local image and text advice in notices and the scheduling modal", async () => {
  const marker = source.statements.find(node => ts.isClassDeclaration(node) && node.name?.text === "PublicationScheduleValidationError");
  assert.ok(marker);
  const functions = [marker, declarations.get("publicationValidationError")!, declarations.get("persistScheduledPreparedAction")!, declarations.get("publicationScheduleFailure")!];
  const code = ts.transpileModule(functions.map(node => node.getText(source)).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const create = new Function("i18nT", "readAgentApiJson", "fetch", "apiChannelToUi", "agentChannelLabel", "runtimeT", code +
    ";return {save:persistScheduledPreparedAction, notice:publicationScheduleFailure, modal:PublicationScheduleValidationError.localizedMessage};");
  for (const locale of ["fr-FR", "en-GB", "es-ES", "it-IT", "de-DE", "nl-NL", "pt-PT", "th-TH", "zh-CN", "tr-TR"]) {
    const catalog = JSON.parse(readFileSync(new URL(`../../messages/${locale}/agent.json`, import.meta.url), "utf8"));
    for (const reason of ["FORMAT", "UNAVAILABLE", "INCOMPLETE"]) {
      const ui = create(
        (key: string, values?: { channels: string }) => catalog[key].replace("{channels}", values?.channels || ""),
        async () => ({ code: reason === "INCOMPLETE" ? "INR_AGENT_EDITORIAL_INCOMPLETE" : "INR_AGENT_SCHEDULE_IMAGE_" + reason,
          error: "private diagnostic", channels: ["instagram", "private path", "__proto__"] }),
        async () => ({ ok: false }), { instagram: "instagram" }, (key: string) => key === "instagram" ? "Instagram" : key, null,
      );
      await assert.rejects(ui.save({}), (failure: unknown) => {
        const expected = catalog[reason === "INCOMPLETE" ? "publication_preparation_incomplete"
          : "publication_schedule_image_" + reason.toLowerCase()].replace("{channels}", "Instagram");
        assert.match(expected, /Instagram/);
        if (reason === "FORMAT") assert.match(expected, /4:5.*9:16/);
        assert.equal(ui.notice(failure), expected);
        assert.equal(ui.modal(failure), expected);
        assert.equal(ui.modal(new Error("private diagnostic")), undefined);
        return true;
      });
    }
    const ui = create(
      (key: string, values?: { count: number; limit: number; channel?: string }) => catalog[key].replace("{count}", String(values?.count)).replace("{limit}", String(values?.limit)).replace("{channel}", String(values?.channel)),
      async () => ({ code: "INR_AGENT_SCHEDULE_TEXT_TOO_LONG", error: "private diagnostic", issues: [
        { channel: "x", field: "post", length: 1820, limit: 280 },
        { channel: "pinterest", field: "title", length: 101, limit: 100 },
        { channel: "pinterest", field: "description", length: 1756, limit: 800 },
        { channel: "instagram", field: "caption", length: 2301, limit: 2200 },
        { channel: "tiktok", field: "title", length: 91, limit: 90 },
        { channel: "tiktok", field: "caption", length: 2238, limit: 2200 },
      ] }),
      async () => ({ ok: false }), {}, null, null,
    );
    await assert.rejects(ui.save({}), (failure: unknown) => {
      const notice = ui.notice(failure);
      assert.match(notice, /1820\/280/);
      assert.match(notice, /101\/100/);
      assert.match(notice, /1756\/800/);
      assert.match(notice, /Instagram/);
      assert.match(notice, /2301\/2200/);
      assert.match(notice, /TikTok/);
      assert.match(notice, /91\/90/);
      assert.match(notice, /2238\/2200/);
      assert.doesNotMatch(notice, /private|diagnostic/);
      assert.equal(ui.modal(failure), notice);
      return true;
    });
  }
});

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

test("editing one channel keeps the failed preparation visible through the revision RPC and a dashboard reload", async () => {
  const code = "AI_MEDIA_VIDEO_INSTRUCTION_TOO_COMPLEX";
  const metadata = { editorialPlan: true, editorialState: "failed", editorialLastErrorCode: code,
    editorialLastError: "provider diagnostic token=private", editorialMediaGeneration: { idea: "private" } };
  const original = { id: "action", automation_key: "publish", action_type: "publication", target_tool: "booster",
    status: "failed", updated_at: "revision-one", last_error: code, validation_required: true,
    execution_policy: "manual_validation", target_channels: ["facebook", "instagram"],
    payload: { editorialPlan: { state: "queued" }, postByChannel: { facebook: { content: "Original" }, instagram: { content: "Autre texte" } } } };
  type Row = Record<string, unknown>;
  let row: Row = original;
  const calls: string[] = [];
  const source = readFileSync(new URL("../../app/api/agent/actions/route.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("route.ts", source, ts.ScriptTarget.Latest, true);
  const stubs: Row = {};
  for (const declaration of ast.statements) if (ts.isImportDeclaration(declaration)) stubs[(declaration.moduleSpecifier as ts.StringLiteral).text] = {};
  for (const pure of ["./actionPublishDraft.foundations", "@/lib/inrAgentActions", "@/lib/inrAgentPublicationRevisionServer",
    "@/lib/inrAgentPublicationRevision", "@/lib/inrAgentPublicationChannelSelection", "@/lib/inrAgentPublicationHistory",
    "@/lib/premiumSocialTypes", "@/lib/boosterCtaActions", "@/lib/mediaRules"]) delete stubs[pure];
  const supabaseAdmin = {
    from(table: string) {
      assert.equal(table, "inr_agent_actions");
      return {
        select(columns: string) {
          assert.match(columns, /editorial_state:metadata->>editorialState/);
          assert.match(columns, /editorial_last_error_code:metadata->>editorialLastErrorCode/);
          assert.match(columns, /editorial_last_error:metadata->>editorialLastError/);
          return this;
        },
        eq() { return this; }, gte() { return this; }, order() { return this; },
        single() { return { data: row }; }, range() { return { data: [] }; },
        limit() { return { data: [{ ...row, editorial_state: metadata.editorialState,
          editorial_last_error_code: metadata.editorialLastErrorCode, editorial_last_error: metadata.editorialLastError }] }; },
      };
    },
    rpc(name: string, args: Row) {
      calls.push(name);
      assert.equal(args.p_user_id, "account");
      assert.equal(args.p_expected_updated_at, "revision-one");
      row = { ...row, payload: args.p_payload, last_error: null, updated_at: "revision-two" };
      return { data: { outcome: "saved", action: { ...row, metadata } } };
    },
  };
  const route = runtimeModules({ ...stubs,
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    "@/lib/requireUser": { requireUser: async () => ({ authUserId: "owner", activeUserId: "account" }) },
    "@/lib/dashboardEditionServer": { getDashboardEditionForAuthUser: async () => "premium" },
    "@/lib/supabaseAdmin": { supabaseAdmin },
    "@/lib/inrAgentMediaPreview": { refreshImageAssetUrls: async (assets: unknown) => assets,
      refreshPublishPayloadMediaUrls: async (payload: unknown) => payload },
  })<typeof import("../../app/api/agent/actions/route.ts")>("app/api/agent/actions/route.ts");
  const save = () => route.PATCH(new Request("https://fixture.invalid/api/agent/actions", { method: "PATCH",
    body: JSON.stringify({ actionId: "action", editType: "publish_channel_text", channel: "facebook",
      content: "Texte corrigé", expectedUpdatedAt: "revision-one" }) }));
  const edited = await save();
  assert.equal(edited?.status, 200);
  const refreshed = await route.GET();
  assert.equal(refreshed?.status, 200);
  for (const action of [(await edited!.json()).action, (await refreshed!.json()).actions[0]]) {
    assert.equal(action.payload.postByChannel.facebook.content, "Texte corrigé");
    assert.equal(action.payload.postByChannel.facebook.editedByUser, true);
    assert.equal(action.payload.postByChannel.instagram.content, "Autre texte");
    assert.equal(action.status, "failed");
    assert.equal(action.lastError, code);
    assert.equal(message(action, "fr-FR"), aiMediaPublicErrorsFixture.getLocalizedAiMediaGenerationErrorMessage(code, "fr-FR"));
    assert.equal(canReview(action), false);
    assert.equal(canReviseInrAgentPublication(action), true);
    assert.doesNotMatch(JSON.stringify(action), /private|diagnostic|editorialLastError/);
  }
  assert.equal((await save())?.status, 409, "a stale edit must not overwrite the saved revision");
  assert.deepEqual(calls, ["inrcy_save_publication_revision"]);
});

test("only a current and reviewed preparation error can replace a cleared reason", () => {
  const blocked = { automation_key: "publish", action_type: "publication", target_tool: "booster", status: "failed",
    metadata: { editorialPlan: true, editorialState: "failed", editorialLastError: mediaFailure, secret: "private" } };
  assert.equal(rowToInrAgentAction(blocked).lastError, mediaFailure);
  assert.doesNotMatch(JSON.stringify(rowToInrAgentAction(blocked)), /private|secret/);
  assert.equal(rowToInrAgentAction({ ...blocked, last_error: "newer error" }).lastError, "newer error");
  for (const override of [{ status: "prepared" }, { status: "draft" }, { action_type: "campaign" }, { validated_at: "yesterday" },
    { completed_at: "yesterday" }, { metadata: { ...blocked.metadata, editorialState: "ready" } },
    { metadata: { ...blocked.metadata, editorialLastErrorCode: "unknown", editorialLastError: "private" } }]) {
    assert.equal(rowToInrAgentAction({ ...blocked, ...override }).lastError, null);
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

test("les refus de création et de programmation restent explicites dans les dix langues sans exposer de diagnostic", () => {
  const media = [
    ["INR_AGENT_MEDIA_ENGINE_UNAVAILABLE", "publication_preparation_engine_unavailable"],
    ["INR_AGENT_AI_MEDIA_RETRY_EXHAUSTED", "publication_preparation_attempts_exhausted"],
    ["INR_AGENT_AI_MEDIA_EXPIRED_REQUIRES_REVIEW", "publication_preparation_reservation_expired"],
  ] as const;
  const schedule = [
    ["INR_AGENT_TIKTOK_SETTINGS_REQUIRED", "publication_scheduling_tiktok_review"],
    ["INR_AGENT_ADMIN_AUTOMATIC_PUBLISH_FORBIDDEN", "publication_scheduling_permission_review"],
    ["INR_AGENT_CHANNEL_REVIEW_REQUIRED", "publication_scheduling_channel_review"],
    ["INR_AGENT_DAILYMOTION_SETTINGS_REQUIRED", "publication_scheduling_dailymotion_review"],
    ["INR_AGENT_SCHEDULE_IMAGE_FORMAT", "publication_scheduling_format_review"],
    ["INR_AGENT_SCHEDULE_IMAGE_UNAVAILABLE", "publication_scheduling_image_review"],
    ["INR_AGENT_SCHEDULE_TEXT_TOO_LONG", "publication_scheduling_text_review"],
    ["INR_AGENT_SCHEDULE_MEDIA_REQUIRED", "publication_scheduling_media_required"],
    ["INR_AGENT_EDITORIAL_DATE_MISSING", "publication_scheduling_date_missing"],
    ["INR_AGENT_SCHEDULE_DUPLICATE", "publication_scheduling_duplicate"],
    ["INR_AGENT_SCHEDULE_INPUT_REQUIRED", "publication_scheduling_input_required"],
  ] as const;
  const cases: Array<{ action: ErrorAction; key: string; reasons: string[] }> = [];
  for (const [code, key] of media) {
    const refusal = inrAgentEditorialMediaRefusal(code);
    assert.ok(refusal);
    cases.push({ action: { ...editorialDraft, status: "failed" }, key, reasons: [code, code.toLowerCase(), refusal.message] });
  }
  for (const [code, key] of schedule) {
    const failure = automaticScheduleFailure(422, code, 1, 0);
    assert.equal(failure.retryAt, null);
    if (["INR_AGENT_SCHEDULE_IMAGE_FORMAT", "INR_AGENT_SCHEDULE_IMAGE_UNAVAILABLE", "INR_AGENT_SCHEDULE_TEXT_TOO_LONG"].includes(code)) {
      assert.deepEqual(publicationReviewStates({ ...readyAutomatic, lastError: failure.message }), ["pending"]);
    }
    cases.push({ action: readyAutomatic, key, reasons: [code, failure.message] });
  }
  for (const status of [0, 503]) {
    const pending = automaticScheduleFailure(status, null, 1, 0);
    const exhausted = automaticScheduleFailure(status, null, 5, 0);
    assert.equal(pending.errorCode, exhausted.errorCode);
    assert.equal(inrAgentPublicationFailureMessageKey(exhausted.errorCode), null);
    cases.push({ action: readyAutomatic, key: "publication_scheduling_retry_pending", reasons: [pending.message] },
      { action: readyAutomatic, key: "publication_scheduling_attempts_exhausted", reasons: [exhausted.message] });
  }
  for (const locale of ["fr-FR", "en-GB", "es-ES", "it-IT", "de-DE", "nl-NL", "pt-PT", "th-TH", "zh-CN", "tr-TR"]) {
    const catalog = JSON.parse(readFileSync(new URL(`../../messages/${locale}/agent.json`, import.meta.url), "utf8"));
    const translate = (key: string) => catalog[key];
    for (const { action, key, reasons } of cases) {
      assert.ok(catalog[key]?.trim(), `${locale}: ${key}`);
      for (const lastError of reasons) {
        assert.equal(inrAgentPublicationFailureMessageKey(lastError), key);
        assert.equal(message({ ...action, lastError }, locale, translate), catalog[key]);
        const diagnostic = `${lastError} Authorization: Bearer private-token`;
        assert.equal(inrAgentPublicationFailureMessageKey(diagnostic), null);
        assert.doesNotMatch(message({ ...action, lastError: diagnostic }, locale, translate)!, /private-token|Bearer/);
      }
    }
  }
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
