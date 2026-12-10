import { catalogTranslator } from "../helpers/catalog-translator.mts";
import { userFacingErrorsFixture, aiMediaPublicErrorsFixture } from "../helpers/user-facing-errors-fixture.mts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { AI_MEDIA_INSPIRATION_MAX_COUNT, normalizeAiMediaGenerationRequest } from "../../lib/aiMediaGenerationContracts.ts";
import { assertStudioInspirationImageMetadata, StudioInspirationImageOnlyError } from "../../lib/studioInspirationImagePolicy.ts";
import { projectMediaExactDialogueRows } from "../../lib/mediaExactDialogueEditor.ts";
import { getAiMediaNativeDialogueDeliveryDecision, type AiMediaNativeDialogueQaClipResult } from "../../lib/aiMediaNativeDialogueQa.ts";

const read = (path: string) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const source = read("app/dashboard/_components/MediaFreeGenerator.tsx");
const parsed = ts.createSourceFile(
  "MediaFreeGenerator.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX,
);
const generationHook = ts.createSourceFile("useMediaGeneration.ts", read("app/dashboard/_hooks/useMediaGeneration.ts"), ts.ScriptTarget.Latest, true);
const generationErrorNames = ["MediaGenerationAccountChangedError", "MediaGenerationCancelledError"] as const;
const generationErrorClasses = (() => {
  const declarations = generationErrorNames.map(name => {
    const declaration = generationHook.statements.find(node => ts.isClassDeclaration(node) && node.name?.text === name);
    assert.ok(declaration, `Missing production error class: ${name}`);
    return declaration.getText(generationHook).replace(/^export\s+/, "");
  });
  const code = ts.transpileModule(declarations.join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  return new Function(`${code}; return { ${generationErrorNames.join(", ")} };`)() as Pick<
    typeof import("../../app/dashboard/_hooks/useMediaGeneration.ts"), typeof generationErrorNames[number]
  >;
})();

// Execute the actual UI handlers, with only their external closures stubbed.
// No network, provider call, React renderer or copy of production control flow.
function initializer(name: string) {
  let expression: ts.Expression | undefined;
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) {
      expression = node.initializer;
    }
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  assert.ok(expression, `Missing UI initializer: ${name}`);
  return expression;
}

function evaluate(expression: ts.Expression, context: Record<string, unknown>) {
  context.getSafeClientErrorMessage ??= userFacingErrorsFixture.getClientUserFacingErrorMessage;
  context.getClientAiMediaGenerationErrorMessage ??= aiMediaPublicErrorsFixture.getClientAiMediaGenerationErrorMessage;
  context.MediaGenerationAccountChangedError ??= generationErrorClasses.MediaGenerationAccountChangedError;
  context.MediaGenerationCancelledError ??= generationErrorClasses.MediaGenerationCancelledError;
  const code = ts.transpileModule(`const run = ${expression.getText(parsed)};`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  return new Function(...Object.keys(context), `${code}; return run;`)(
    ...Object.values(context),
  );
}

function handler(name: string, context: Record<string, unknown>) {
  context.paidActionsLocked ??= false;
  context.openSubscription ??= () => assert.fail("Subscribed fixture must not open subscription");
  if (name === "handleGenerate") {
    // Evaluate the real optional-mode bindings instead of masking the new
    // closure dependency with a hard-coded request mode or guard result.
    context.kind ??= undefined;
    context.source ??= undefined;
    context.heygenModeSelection ??= null;
    for (const binding of ["preferredHeygenVideoMode", "heygenVideoMode"]) {
      if (!(binding in context)) context[binding] = evaluate(initializer(binding), context);
    }
    if (!("generationReferences" in context)) {
      context.projectedReferences ??= context.references ?? [];
      context.generationReferences = evaluate(initializer("generationReferences"), context);
    }
  }
  return evaluate(initializer(name), context) as () => Promise<void>;
}

function audioControls(kind: "image" | "video", speechMode: "voiceover" | "characters" | "silent", options: {
  exactRows?: Array<{ speaker: "ai_voice" | "provided_voice" | "character"; text: string }>;
  narrationVoiceMode?: "ai" | "provided";
  includeVoiceover?: boolean;
} = {}) {
  const context: Record<string, unknown> = { kind, speechMode, spokenScriptOpen: options.exactRows !== undefined,
    exactRows: options.exactRows?.map((row, index) => ({ id: `isolation-line-${index}`, ...row })) ?? [],
    voiceReferences: speechMode === "characters" ? [{ id: "isolation-character", voiceMode: "ai" }] : [], voiceReferenceId: null,
    includeVoiceover: options.includeVoiceover ?? false, voiceSourcePreference: options.narrationVoiceMode ?? "ai", projectMediaExactDialogueRows };
  for (const name of ["narrationVoiceMode", "exactSpeechEditorVisible", "exactSpeechActive", "explicitlyEmptySpokenScript", "voiceConfigurationMode", "selectedVoiceReference", "selectedVoiceMode", "effectiveExactRows", "exactHasCharacters", "exactHasAiNarrator", "exactHasProvidedNarrator", "speakingCharacterIds"]) {
    context[name] = evaluate(initializer(name), context);
  }
  context.showNarratorRow = evaluate(initializer("showNarratorRow"), context);
  context.requestSpeechMode = evaluate(initializer("requestSpeechMode"), context);
  return {
    ...context,
    selectedVoiceMode: context.selectedVoiceMode as "ai" | "provided",
    effectiveWithNarration: evaluate(initializer("effectiveWithNarration"), context) as boolean,
    requestSpeechMode: context.requestSpeechMode as "voiceover" | "characters",
    withCharacterVoiceover: evaluate(initializer("withCharacterVoiceover"), context) as boolean,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function resultContext() {
  const events: string[] = [];
  const sequence = { current: 0 };
  const operationInFlight = { current: false };
  const result = { draft: true, item: { id: "draft-for-account-a" } };
  const consents = { identity: true, team: true };
  return {
    events, sequence, operationInFlight, result,
    consents,
    setIdentityConsent: (value: boolean) => { consents.identity = value; },
    setTeamConsent: (value: boolean) => { consents.team = value; },
    operationLocked: false,
    generationAuthorizationOpen: false, authorizationRequired: false,
    generationEligibilityRef: { current: true }, generationAuthorizationContextRef: { current: [] as unknown[] },
    busy: false,
    canRecover: false,
    recoveryIncompatible: false,
    instanceId: "free-test",
    setActiveSettingsTab: (value: string) => { events.push(`tab:${value}`); },
    setActiveAttempt: () => { events.push("attempt-snapshot"); },
    window: { requestAnimationFrame(callback: () => void) { callback(); } },
    document: { getElementById(id: string) { return { focus() { events.push(`focus:${id}`); } }; } },
    creditQuote: { authorization: { expectedCredits: 160, creditTariffVersion: "test", creditQuoteId: "confirmed" } },
    enginePreference: { videoEngine: "omni", imageEngine: "openai" },
    selectedVideoEngine: "omni",
    identityMode: "auto",
    videoResolution: "720p",
    useBusinessDna: false,
    publicationSubject: undefined,
    hasSpokenScript: false,
    spokenScript: "",
    spokenScriptOpen: false,
    exactSpeechEditorVisible: false, exactSpeechActive: false, exactHasCharacters: false, exactHasAiNarrator: false, exactCharacters: [], speakingCharacterIds: new Set<string>(),
    voiceReferences: [], characterVoiceGender: "female", characterVoiceVariant: "Kore",
    soundtrackId: null, projectedReferences: [], submittedVoicePaths: { current: new Set<string>() },
    providedNarrationVoiceActive: false, narrationVoiceSample: undefined, narrationVoiceMode: "ai", narrationVoiceConsent: false, activeNarrationProfile: undefined,
    effectiveWithSubtitles: false, withCharacterVoiceover: false,
    withTextOverlay: false, overlayText: "", overlayTextPosition: "bottom",
    videoModel: { provider: "google" },
    setCreationScreen: (value: boolean) => { events.push(`creation:${value}`); },
    setFinishing: (value: boolean) => { events.push(`finishing:${value}`); },
    setSavingToLibrary: (value: boolean) => { events.push(`saving:${value}`); },
    setActionError: (value: string) => { events.push(`error:${value}`); },
    onResultChange: () => { events.push("result-parent"); },
    onAccepted: async () => { events.push("accepted-parent"); },
    reset: () => { events.push("reset"); },
    ...generationErrorClasses,
    t: catalogTranslator("media"),
  };
}

test("le parcours unique garde ses brouillons image/vidéo et ne lit aucun réglage Guidé", () => {
  const modal = read("app/dashboard/_components/MediaGeneratorModal.tsx");
  assert.match(source, /const \[localPrompt, setLocalPrompt\] = useState\(initialPrompt\)/);
  assert.match(source, /const prompt = sharedPrompt \?\? localPrompt/);
  assert.match(source, /const setPrompt = useCallback\(\(value: string\) => \{\s*setLocalPrompt\(value\);\s*onSharedPromptChange\?\.\(value\);/);
  assert.match(source, /const effectivePrompt = \[prompt\.trim\(\), requiredPromptSuffix\.trim\(\)\]/);
  assert.match(source, /const \[references, setReferences\] = useState<Reference\[\]>\(initialWorkingPanel\?\.references \?\? \[\]\)/);
  assert.doesNotMatch(source, /localStorage|sessionStorage|loadPreferences|savePreferences|publicationBrief|from ["']\.\/MediaGenerator["']/);
  assert.match(source, /useMediaGeneration\(\)/);
  assert.match(source, /void loadQuota\(\)/);
  assert.doesNotMatch(modal, /<MediaGenerator\s|creationModeTabs|requestCreationMode/);
  assert.match(modal, /visitedFreeTypes\.map\(\(kind\) =>/);
  assert.match(modal, /<Activity key=\{kind\} mode=\{freeMediaType === kind/);
  assert.match(modal, /<MediaFreeGenerator[\s\S]*?mediaType=\{kind\}/);
  assert.match(modal, /sharedPrompt=\{generationPrompt\}[\s\S]*?onSharedPromptChange=\{handleGenerationPromptChange\}/);
});

test("un changement de compte invalide aussi les formulaires Libre masqués", () => {
  const modal = read("app/dashboard/_components/MediaGeneratorModal.tsx");
  const accountReset = modal.slice(modal.indexOf("const resetGenerationSession"), modal.indexOf("const handleResultChange"));
  assert.match(accountReset, /setGenerationSession\(\(value\) => value \+ 1\)/);
  assert.match(accountReset, /setVisitedFreeTypes\(\[initialFreeMediaType\]\)/);
  assert.match(accountReset, /ACTIVE_INRCY_ACCOUNT_EVENT/);
  assert.match(accountReset, /setGenerationPanels\(\{\}\)/);
  assert.match(accountReset, /workingDraftScopeInvalidated\.current = true/);
  assert.match(modal, /<div key=\{generationSession\}/);
  const localReset = source.slice(source.indexOf("const clearAccountState"), source.indexOf("const resetConsent"));
  assert.match(localReset, /sequence\.current \+= 1/);
  for (const call of ['setPrompt("")', "setUseBusinessDna(true)", "setReferences([])", "setIdentityConsent(false)", "setTeamConsent(false)", 'setSpeechMode("voiceover")', 'setWithTextOverlay(false)', 'setOverlayText("")', 'setOverlayTextPosition("bottom")']) {
    assert.ok(localReset.includes(call), `Le changement de compte doit effacer ${call}`);
  }
  assert.match(localReset, /return \(\) => \{\s*sequence\.current \+= 1/);
});

test("un résultat accepté tardivement ne revient pas dans un autre compte ou une session fermée", async () => {
  const context = resultContext();
  const pending = deferred<typeof context.result>();
  const run = handler("handleAccept", { ...context, acceptDraft: () => pending.promise });
  const request = run();
  assert.equal(context.operationInFlight.current, true);
  context.sequence.current += 1; // Account event or Activity/unmount cleanup.
  context.events.length = 0;
  pending.resolve(context.result);
  await request;
  assert.deepEqual(context.events, []);
});

test("une erreur de validation obsolète ne pollue pas la nouvelle session", async () => {
  const context = resultContext();
  const pending = deferred<typeof context.result>();
  const run = handler("handleAccept", { ...context, acceptDraft: () => pending.promise });
  const request = run();
  context.sequence.current += 1;
  context.events.length = 0;
  pending.reject(new Error("ancienne requête"));
  await request;
  assert.deepEqual(context.events, []);
});

test("éditer après un résultat conserve le brouillon et n'engage aucune génération", async () => {
  const context = resultContext();
  const run = handler("handleEdit", { ...context,
    discardDraft: () => assert.fail("Changer d'onglet ne doit pas supprimer le média"),
    generate: () => assert.fail("Changer d'onglet ne doit pas lancer la génération"),
  });
  await run();
  assert.deepEqual(context.events, ["tab:prompt", "focus:free-test-prompt"]);
  assert.equal(context.result.item.id, "draft-for-account-a");
  assert.equal(context.operationInFlight.current, false);
});

test("éditer le prompt pendant une opération verrouillée ne change ni onglet ni résultat", async () => {
  const context = resultContext();
  const run = handler("handleEdit", { ...context, operationLocked: true });
  await run();
  assert.deepEqual(context.events, []);
  assert.equal(context.result.item.id, "draft-for-account-a");
  assert.equal(context.operationInFlight.current, false);
});

test("un arrêt refusé pendant finalisation ne masque pas l'écran partagé", async () => {
  for (const cancelled of [false, true]) {
    const context = resultContext();
    const run = handler("handleConfirmGenerationStop", {
      ...context,
      setStopConfirmOpen: (open: boolean) => context.events.push(`stop-dialog:${open}`),
      cancelGeneration: () => cancelled,
    });
    await run();
    assert.deepEqual(context.events, cancelled ? ["stop-dialog:false", "error:", "creation:false"] : ["stop-dialog:false"]);
  }
});

test("récupérer Libre ne dépend pas d'un devis et ne supprime ni ne régénère le média", async () => {
  const context = resultContext();
  const run = handler("handleRecoverResult", {
    ...context, canRecover: true, canGenerate: false,
    retryRecovery: async () => { context.events.push("recover-existing-request"); return context.result; },
    generate: () => assert.fail("La récupération ne doit pas générer"),
    discardDraft: () => assert.fail("La récupération ne doit pas supprimer"),
  });
  await run();
  assert.deepEqual(context.events, ["error:", "recover-existing-request"]);
  assert.deepEqual(context.consents, { identity: false, team: false });
  assert.equal(context.operationInFlight.current, false);
});

test("une récupération Libre devenue obsolète ne modifie pas le nouveau compte", async () => {
  const context = resultContext();
  const pending = deferred<typeof context.result>();
  const run = handler("handleRecoverResult", { ...context, canRecover: true, retryRecovery: () => pending.promise });
  const request = run();
  context.sequence.current += 1;
  context.events.length = 0;
  pending.reject(new Error("Ancienne récupération"));
  await request;
  assert.deepEqual(context.events, []);
});

test("abandonner Libre clôture seulement une tentative absente et conserve un résultat engagé", async () => {
  for (const recovered of [null, { draft: true, item: { id: "engaged-draft" } }]) {
    const context = resultContext();
    const run = handler("handleAbandonRecovery", {
      ...context, canRecover: true,
      cancelRecovery: async () => { context.events.push("cancel-existing-request"); return recovered; },
      generate: () => assert.fail("Abandonner ne doit pas générer"),
      discardDraft: () => assert.fail("Abandonner ne doit pas supprimer un média"),
    });
    await run();
    assert.deepEqual(context.events, recovered ? ["error:", "cancel-existing-request"] : ["error:", "cancel-existing-request", "creation:false"]);
    assert.deepEqual(context.consents, { identity: false, team: false });
    assert.equal(context.operationInFlight.current, false);
  }
});

test("un résultat incompatible ne peut être récupéré ni abandonné depuis ce contexte", async () => {
  for (const name of ["handleRecoverResult", "handleAbandonRecovery"]) {
    const context = resultContext();
    const run = handler(name, {
      ...context, canRecover: true, recoveryIncompatible: true,
      retryRecovery: () => assert.fail("La récupération incompatible appartient au Studio général"),
      cancelRecovery: () => assert.fail("Un contexte incompatible ne doit pas abandonner la tentative"),
      generate: () => assert.fail("Le média ne doit pas être régénéré"),
      discardDraft: () => assert.fail("Le brouillon payé doit être conservé"),
    });
    await run();
    assert.deepEqual(context.events, []);
    assert.equal(context.operationInFlight.current, false);
    assert.equal(context.result.item.id, "draft-for-account-a");
  }
});

test("le double clic Accepter ne promeut le média et ne rappelle le parent qu’une fois", async () => {
  const context = resultContext();
  const pending = deferred<typeof context.result>();
  let accepts = 0;
  const run = handler("handleAccept", {
    ...context, acceptDraft: () => { accepts += 1; return pending.promise; },
  });
  const request = run();
  await run();
  pending.resolve(context.result);
  await request;
  assert.equal(accepts, 1);
  assert.deepEqual(context.events, ["finishing:true", "error:", "result-parent", "accepted-parent", "finishing:false"]);
  assert.equal(context.operationInFlight.current, false);
});

test("Libre peut enregistrer un média sans le renvoyer vers le flux d’insertion", async () => {
  const context = resultContext();
  const pending = deferred<typeof context.result>();
  const run = handler("handleSaveToLibrary", {
    ...context,
    acceptDraft: () => pending.promise,
  });

  const request = run();
  assert.equal(context.operationInFlight.current, true);
  pending.resolve(context.result);
  await request;

  assert.deepEqual(context.events, [
    "finishing:true",
    "saving:true",
    "error:",
    "result-parent",
    "saving:false",
    "finishing:false",
  ]);
  assert.equal(context.operationInFlight.current, false);
});

test("Libre reprend le rôle du lancement et son usage sans imposer un personnage ni migrer les références", async () => {
  assert.match(source, /const ROLES = \["character", "environment", "product", "inspiration"\] as const/);
  for (const role of ["inspiration", "character", "environment", "product"] as const) {
    const existing = { id: "existing-image", role: "inspiration", usage: "required", mimeType: "image/png", data: "A".repeat(64) };
    let references: Array<Record<string, unknown>> = [existing];
    let closes = 0, resets = 0;
    let voiceReferenceId: string | null = null;
    const run = evaluate(initializer("addFiles"), {
      locked: false, operationInFlight: { current: false }, recoveryPending: false,
      pendingReferenceRole: role, sequence: { current: 0 }, references, voiceReferences: [],
      AI_MEDIA_INSPIRATION_MAX_COUNT, assertStudioInspirationImageMetadata, StudioInspirationImageOnlyError,
      prepareMediaGenerationImageReference: async (file: { name: string }) => ({ name: file.name, mimeType: "image/png", data: "A".repeat(64) }),
      setReferences: (update: (current: typeof references) => typeof references) => { references = update(references); },
      setVoiceReferenceId: (id: string) => { voiceReferenceId = id; },
      setReferencesBusy() {}, setActionError(message: string) { assert.equal(message, ""); },
      resetConsent: () => { resets++; },
      setMediaSettingsDialog: (dialog: null) => { assert.equal(dialog, null); closes++; },
      t: (key: string) => key,
    }) as (files: Array<{ name: string; type: string }>) => Promise<boolean>;
    assert.equal(await run([{ name: "local-reference.png", type: "image/png" }]), true);
    assert.equal(references.length, 2);
    assert.equal(references[0], existing, "Importing a new role never migrates an existing generic required Image.");
    assert.equal(references[1].role, role);
    assert.equal(references[1].usage, role === "inspiration" ? "inspiration" : "required");
    assert.equal(voiceReferenceId, role === "character" ? references[1].id : null,
      "Only the newly imported character becomes the voice editing target; other roles do not change it.");
    assert.equal(closes, 1, "Successful preparation closes the add dialog.");
    assert.equal(resets, 1, "Every new reference invalidates earlier consent.");
  }
  assert.match(source, /const referenceCriteriaIncomplete = references\.some\(/);
  assert.match(source, /addGenerationIssue\("images", referenceCriteriaIncomplete,/);
  assert.match(initializer("canGenerate").getText(parsed), /generationIssues\.length === 0/);
  const eligibility = { operationLocked: false, exactDialogueOpen: false, reviewingRecovery: false,
    quota: {}, quotaLoading: false, creditQuote: { ready: true }, generationIssues: [] as Array<{ target: string; message: string }> };
  assert.equal(evaluate(initializer("canGenerate"), eligibility), true);
  eligibility.generationIssues.push({ target: "images", message: "ai_generator_free_reference_criteria_required" });
  assert.equal(evaluate(initializer("canGenerate"), eligibility), false, "centralized reference issues still block a confirmed generation quote");
  assert.match(source, /ai_generator_free_reference_role_placeholder/);
  assert.match(source, /data-reference-inspiration-toggle=\{reference\.id\}/);
  assert.match(source, /aria-pressed=\{reference\.usage === "inspiration"\}/);
  assert.match(source, /reference\.role === "character" && reference\.usage === "required"/);
  assert.match(initializer("handleGenerate").getText(parsed), /confirmation === pending\.token && isGenerationAuthorizationCurrent\(pending\)/);
  assert.match(source, /identityConsent: identityRequired && \(confirmedAuthorization \|\| identityConsent\)/);
  assert.match(source, /teamVideoProviderConsent: teamConsentRequired && \(confirmedAuthorization \|\| teamConsent\)/);
  assert.match(source, /onBusyChange=\{setVoiceBusy\}/);
  assert.match(source, /readOnly=\{voiceBusy\}/);
  assert.match(source, /maxLength=\{maxUserPromptLength\}/);
});

test("les commandes UI Libre transmettent le son choisi sans fuite des paramètres voix off", async () => {
  for (const sound of ["voiceover", "characters", "silent"] as const) for (const withMusic of [false, true]) {
    const context = resultContext();
    const requests: Record<string, unknown>[] = [];
    const references = [{ role: "product", usage: "inspiration", data: "A".repeat(64), mimeType: "image/png" }];
    const run = handler("handleGenerate", {
      ...context, result: null, canGenerate: true,
      setStopConfirmOpen() {}, setIdentityConsent() {}, setTeamConsent() {},
      generate: async (request: Record<string, unknown>) => { requests.push(request); },
      discardDraft: async () => {},
      prompt: "  Mon scénario libre  ", effectivePrompt: "Mon scénario libre", source: "studio", kind: "video", format: "story", fixedFormat: undefined, duration: 16, sceneMode: "single",
      withMusic, ...audioControls("video", sound), voice: "male", voiceVariant: "Charon",
      references, projectedReferences: references, referencesForRequest: (value: unknown) => value,
      personReferences: [], identityRequired: false, identityConsent: false,
      teamConsentRequired: false, teamConsent: false, referenceSetId: { current: "refs-session-a" },
    });
    await run();
    assert.ok(context.events.includes("creation:true"));
    assert.equal(context.events.includes("creation:false"), false);
    assert.equal(requests.length, 1);
    const request = requests[0];
    assert.equal(request.creationMode, "free");
    assert.equal(request.requireExplicitCharacterVoiceGender, true);
    assert.equal(request.freePrompt, "Mon scénario libre");
    assert.equal(request.teamVideoSpeechMode, sound === "characters" ? "characters" : "voiceover");
    assert.equal(request.withNarration, sound === "voiceover");
    assert.equal(request.narrationVoice, sound === "voiceover" ? "male" : undefined);
    assert.equal(request.narrationVoiceVariant, sound === "voiceover" ? "Charon" : undefined);
    assert.equal(request.withMusic, withMusic);
    assert.deepEqual(request.inspirationImages, references);
    assert.equal((request.inspirationImages as unknown[])[0], references[0], "Audio projection preserves the unrelated product reference.");
    assert.equal(request.durationSeconds, 16);
    // The hook adds this opaque ID; all sound fields below are the real UI payload.
    const normalized = normalizeAiMediaGenerationRequest({ ...request, requestId: `ui-audio-${sound}-${withMusic}` });
    assert.equal(normalized.teamVideoSpeechMode, request.teamVideoSpeechMode);
    assert.equal(normalized.withNarration, sound === "voiceover");
    assert.equal(normalized.requireExplicitCharacterVoiceGender, true);
    assert.equal(normalized.withMusic, withMusic);
    assert.equal(normalized.narrationVoice, sound === "voiceover" ? "male" : null);
    assert.equal(normalized.narrationVoiceVariant, sound === "voiceover" ? "Charon" : null);
  }
});

test("the actual Image handler sends only an explicitly enabled exact inscription and keeps the OFF position marker without leaking its saved words", async () => {
  const exact = 'OFFRE ÉTÉ\n99 €';
  for (const enabled of [false, true]) for (const position of ['top', 'center', 'bottom']) {
    const context = resultContext(), requests: Record<string, unknown>[] = [];
    const run = handler('handleGenerate', {
      ...context, result: null, canGenerate: true, source: 'studio', kind: 'image', format: 'square', fixedFormat: undefined,
      setStopConfirmOpen() {}, setIdentityConsent() {}, setTeamConsent() {},
      generate: async (request: Record<string, unknown>) => { requests.push(request); }, discardDraft: async () => {},
      prompt: 'Une vitrine lumineuse.', effectivePrompt: 'Une vitrine lumineuse.', duration: 8, sceneMode: 'single',
      withMusic: false, ...audioControls('image', 'voiceover'), voice: 'female', voiceVariant: 'Kore',
      references: [], projectedReferences: [], referencesForRequest: (value: unknown) => value, personReferences: [],
      identityRequired: false, identityConsent: false, teamConsentRequired: false, teamConsent: false, referenceSetId: { current: '' },
      withTextOverlay: enabled, overlayText: exact, overlayTextPosition: position,
    });
    await run(); assert.equal(requests.length, 1);
    const request = requests[0];
    assert.equal(request.kind, 'image'); assert.equal(request.textMode, enabled ? 'exact' : 'none'); assert.equal(request.withText, enabled);
    assert.equal(request.exactText, enabled ? exact : ''); assert.equal(request.imageTextPosition, position);
    assert.equal(request.videoTextPosition, undefined, 'Image never sends the Video-specific overlay position');
    const normalized = normalizeAiMediaGenerationRequest({ ...request, requestId: `image-text-${position}-${enabled}` });
    assert.equal(normalized.textMode, enabled ? 'exact' : 'none'); assert.equal(normalized.withText, enabled);
    assert.equal(normalized.imageTextPosition, position);
  }
  let requests = 0;
  await handler('handleGenerate', { ...resultContext(), result: null, canGenerate: false, generationEligibilityRef: { current: false },
    kind: 'image', withTextOverlay: true, overlayText: '', overlayTextPosition: 'center', generate: async () => { requests++; } })();
  assert.equal(requests, 0, 'An empty enabled Image inscription cannot reach the generation hook even through a stale direct callback');
});

test("les lignes de voix sont indépendantes, Sans paroles conserve le brouillon et le routage historique suit les photos", () => {
  const nodes: ts.Node[] = [];
  const visit = (node: ts.Node) => { nodes.push(node); ts.forEachChild(node, visit); }; visit(parsed);
  const attribute = (node: ts.JsxSelfClosingElement | ts.JsxOpeningElement, name: string) => {
    const item = node.attributes.properties.find((property): property is ts.JsxAttribute => ts.isJsxAttribute(property) && property.name.getText(parsed) === name);
    assert.ok(item?.initializer && ts.isJsxExpression(item.initializer) && item.initializer.expression, name);
    return item.initializer.expression;
  };
  const openings = nodes.filter((node): node is ts.JsxOpeningElement | ts.JsxSelfClosingElement => ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node));
  assert.equal(openings.some(node => node.getText(parsed).includes("data-video-speech-inline")), false, "Voice and Script editors leave the main panel compact.");
  for (const name of ["data-video-audio-button", "data-video-script-button"]) {
    assert.equal(openings.filter(node => node.tagName.getText(parsed) === "button" && node.attributes.properties.some(property => ts.isJsxAttribute(property) && property.name.getText(parsed) === name)).length, 1);
  }
  const tab = openings.find(node => node.tagName.getText(parsed) === "button" && node.attributes.properties.some(property => ts.isJsxAttribute(property) && property.name.getText(parsed) === "data-video-audio-tab"));
  assert.ok(tab, "Both sections use the shared tab control");
  for (const section of ["voices", "script"]) assert.equal(evaluate(attribute(tab, "data-video-audio-tab"), { section }), section);
  assert.equal(openings.some(node => node.tagName.getText(parsed) === "select" && node.getText(parsed).includes("-video-speech-mode")), false);
  const silent = openings.find(node => node.tagName.getText(parsed) === "input" && node.getText(parsed).includes("data-media-silent"));
  const person = openings.find(node => node.tagName.getText(parsed) === "select" && node.getText(parsed).includes("data-character-voice-mode"));
  const narrator = openings.find(node => node.tagName.getText(parsed) === "select" && node.getText(parsed).includes("-video-voice-mode"));
  assert.ok(silent && person && narrator);
  for (const locked of [false, true]) assert.equal(evaluate(attribute(silent, "disabled"), { locked }), locked);
  const references = [{ id: "alice", voiceMode: "ai" }, { id: "bob", voiceMode: "provided" }];
  let editingTarget = "", resets = 0;
  const changePerson = evaluate(attribute(person, "onChange"), { reference: references[0], setVoiceReferenceId: (id: string) => { editingTarget = id; },
    updateReference: (id: string, patch: { voiceMode: string }) => { Object.assign(references.find(item => item.id === id)!, patch); },
    setVoiceSourcePreference: () => assert.fail("A character cannot change narration.") }) as (event: { target: { value: string } }) => void;
  changePerson({ target: { value: "provided" } }); assert.equal(editingTarget, "alice");
  assert.deepEqual(references.map(reference => reference.voiceMode), ["provided", "provided"]);
  changePerson({ target: { value: "ai" } }); assert.deepEqual(references.map(reference => reference.voiceMode), ["ai", "provided"]);
  const savedRows = [{ id: "one", speaker: "character", characterId: "alice", text: "Bonjour." }, { id: "two", speaker: "ai_voice", text: "Bienvenue." }];
  const voiceSelectionRevision = { current: 0 };
  let rows = structuredClone(savedRows), narrationVoiceMode = "ai", narrationConsent = true, includeVoiceover = false, narratorSpeechMode = "characters";
  const changeNarrator = evaluate(attribute(narrator, "onChange"), { voiceReferences: references, voiceSelectionRevision,
    setIncludeVoiceover: (value: boolean) => { includeVoiceover = value; }, setSpeechMode: (value: string) => { narratorSpeechMode = value; },
    setVoiceSourcePreference: (value: string) => { narrationVoiceMode = value; },
    setNarrationVoiceConsent: (value: boolean) => { narrationConsent = value; }, setExactRows: (change: (rows: typeof savedRows) => typeof savedRows) => { rows = change(rows); }, resetConsent: () => { resets++; } }) as (event: { target: { value: string } }) => void;
  changeNarrator({ target: { value: "provided" } }); assert.equal(narrationVoiceMode, "provided"); assert.equal(narrationConsent, false);
  assert.equal(includeVoiceover, true); assert.equal(narratorSpeechMode, "characters");
  assert.deepEqual(rows[0], savedRows[0]); assert.equal(rows[1].speaker, "provided_voice"); assert.deepEqual(rows.map(row => row.text), savedRows.map(row => row.text));
  changeNarrator({ target: { value: "off" } });
  assert.equal(includeVoiceover, false); assert.equal(narratorSpeechMode, "characters");
  assert.deepEqual(rows[0], savedRows[0]); assert.equal(rows[1].speaker, "unassigned"); assert.deepEqual(rows.map(row => row.text), savedRows.map(row => row.text));
  const beforeMuteRevision = voiceSelectionRevision.current, beforeMuteReset = resets; let withMusic = true;
  for (const count of [0, 1, 2]) for (const preference of ["voiceover", "characters", "silent"]) {
    const voiceReferences = references.slice(0, count);
    const derived = evaluate(initializer("speechMode"), { speechModePreference: preference, voiceReferences });
    assert.equal(derived, preference === "silent" ? "silent" : count ? "characters" : "voiceover");
    let nextMode = derived;
    const mute = evaluate(attribute(silent, "onChange"), { voiceReferences, voiceSelectionRevision, setSpeechMode: (mode: string) => { nextMode = mode; },
      resetConsent: () => { resets++; }, setExactRows: () => assert.fail("Mute cannot erase dialogue."), setVoiceSourcePreference: () => assert.fail("Mute cannot replace a voice."),
      setWithMusic: () => assert.fail("Mute cannot change music."), generate: () => assert.fail("Mute cannot generate.") }) as (event: { target: { checked: boolean } }) => void;
    mute({ target: { checked: true } }); assert.equal(nextMode, "silent");
    mute({ target: { checked: false } }); assert.equal(nextMode, count ? "characters" : "voiceover");
    assert.deepEqual(savedRows.map(row => row.text), ["Bonjour.", "Bienvenue."]); assert.equal(withMusic, true);
  }
  assert.equal(voiceSelectionRevision.current - beforeMuteRevision, 18, "each explicit mute choice defeats late saved defaults"); assert.equal(resets - beforeMuteReset, 18);
  const music = openings.find(node => node.tagName.getText(parsed) === "StudioMusicLibrary"); assert.ok(music); let soundtrackId: string | null = null;
  for (const locked of [false, true]) assert.equal(evaluate(attribute(music, "disabled"), { locked }), locked);
  const changeMusic = evaluate(attribute(music, "onChange"), { setWithMusic: (value: boolean) => { withMusic = value; }, setSoundtrackId: (value: string | null) => { soundtrackId = value; } }) as (enabled: boolean, id: string | null) => void;
  for (const [enabled, id] of [[false, null], [true, null], [true, "piano-serein"]] as const) { changeMusic(enabled, id); assert.equal(withMusic, enabled); assert.equal(soundtrackId, id); }
  for (const mode of ["voiceover", "characters", "silent"] as const) assert.equal(audioControls("image", mode).effectiveWithNarration, false);
});

test("l'ADN facultatif transmet uniquement le choix explicite pour les images et vidéos", async () => {
  for (const kind of ["image", "video"] as const) {
    for (const useBusinessDna of [false, true]) {
      const requests: Record<string, unknown>[] = [];
      const context = resultContext();
      await handler("handleGenerate", {
        ...context, result: null, canGenerate: true, useBusinessDna,
        setStopConfirmOpen() {}, setIdentityConsent() {}, setTeamConsent() {},
        generate: async (request: Record<string, unknown>) => { requests.push(request); },
        discardDraft: async () => {},
        effectivePrompt: "Mon scénario libre", source: "studio", kind,
        format: "square", fixedFormat: undefined, duration: 8, sceneMode: "single",
        withMusic: false, ...audioControls(kind, "silent"), voice: "female", voiceVariant: "Kore",
        references: [], referencesForRequest: (value: unknown) => value,
        personReferences: [], identityRequired: false, identityConsent: false,
        teamConsentRequired: false, teamConsent: false, referenceSetId: { current: "" },
      })();
      assert.equal(requests.length, 1);
      assert.equal(requests[0].useBusinessDna, useBusinessDna);
      assert.equal(requests[0].freePrompt, "Mon scénario libre");
      assert.equal(requests[0].creationMode, "free");
      assert.equal(requests[0].requireExplicitCharacterVoiceGender, kind === "video" ? true : undefined);
      assert.equal(requests[0].useBrandColors, false);
      assert.equal(requests[0].logoMode, "none");
      assert.deepEqual(requests[0].textKeywords, []);
    }
  }
});

test("chaque tentative Libre confirme ses autorisations sans RPC à l’ouverture ni réutilisation après annulation", async () => {
  for (const shouldFail of [true, false]) {
    const context = resultContext(), consentChanges: string[] = [];
    const pending = { current: null as { token: symbol; context: readonly unknown[]; sequence: number; referenceSetId: string } | null };
    const referenceSetId = { current: "same-references" }, currentContext = { current: [] as unknown[] };
    let open = false, calls = 0;
    const shared = { ...context, authorizationRequired: true, pendingGenerationAuthorization: pending, referenceSetId,
      generationAuthorizationContextRef: currentContext, generationEligibilityRef: { current: true },
      setGenerationAuthorizationOpen: (value: boolean) => { open = value; },
      setIdentityConsent: (value: boolean) => { consentChanges.push(`identity:${value}`); },
      setTeamConsent: (value: boolean) => { consentChanges.push(`team:${value}`); } };
    const isCurrent = evaluate(initializer("isGenerationAuthorizationCurrent"), { ...shared, useCallback: (callback: unknown) => callback });
    const run = handler("handleGenerate", {
      ...shared, isGenerationAuthorizationCurrent: isCurrent, result: null, canGenerate: true, setStopConfirmOpen() {},
      generate: async (request: Record<string, unknown>) => { calls++; assert.equal(request.identityConsent, true); if (shouldFail) throw new Error("Contrôle audio refusé"); },
      discardDraft: async () => {}, effectivePrompt: "Une scène avec des personnages qui parlent", source: "studio", kind: "video", format: "story", fixedFormat: undefined,
      duration: 16, sceneMode: "single", withMusic: false, ...audioControls("video", "characters"), voice: "female", voiceVariant: "Kore",
      references: [{ role: "character", usage: "required", data: "test", mimeType: "image/png" }], referencesForRequest: (value: unknown) => value,
      personReferences: [{ role: "character", usage: "required" }], identityRequired: true, identityConsent: false, teamConsentRequired: false, teamConsent: false,
    }) as (confirmation?: unknown) => Promise<void>;
    await run({ confirmed: true }); assert.equal(calls, 0); assert.equal(open, true); assert.deepEqual(consentChanges, []);
    const firstToken = pending.current!.token;
    const cancel = handler("handleCancelGenerationAuthorization", shared);
    const confirm = handler("handleConfirmGenerationAuthorization", { ...shared, generationAuthorizationOpen: true,
      canGenerate: true, isGenerationAuthorizationCurrent: isCurrent, handleGenerate: run, handleCancelGenerationAuthorization: cancel }) as (token: symbol) => Promise<void>;
    await confirm(firstToken); assert.equal(calls, 1); assert.equal(open, false); assert.equal(pending.current, null);
    assert.deepEqual(consentChanges, shouldFail ? ["identity:true", "team:true"] : ["identity:true", "team:true", "identity:false", "team:false"]);
    await run(); assert.equal(calls, 1); assert.equal(open, true); assert.notEqual(pending.current!.token, firstToken);
    await confirm(firstToken); assert.equal(calls, 1, "an older confirmation cannot approve a reopened identical draft");
    await cancel(); assert.equal(open, false); assert.equal(pending.current, null); assert.equal(calls, 1);
    assert.equal(context.operationInFlight.current, false);
    if (shouldFail) assert.ok(!context.events.includes("error:Contrôle audio refusé"), "unknown backend wording stays private");
  }
});

test("la voix native est livrée sans QA et les avis historiques restent nonbloquants sans transcript", () => {
  const route = read("app/api/media-generation/generate/route.ts");
  const publicErrors = read("lib/aiMediaGenerationPublicErrors.ts");
  const server = read("lib/aiMediaGenerationServer.ts");
  assert.match(route, /classifyAiMediaGenerationError/);
  assert.match(publicErrors, /AI_MEDIA_VIDEO_NATIVE_SPEECH_REJECTED/);
  assert.match(publicErrors, /spoken_dialogue_missing/);
  assert.match(publicErrors, /spoken_dialogue_repeated/);
  assert.match(publicErrors, /spoken_dialogue_incomplete/);
  assert.match(publicErrors, /spoken_dialogue_mismatch/);
  assert.doesNotMatch(server, /aiMediaNativeDialogueQa|verifyAiMediaNativeDialogue|nativeDialogueQa/);
  for (const status of ["rejected", "unavailable"] as const) {
    const issue = status === "rejected" ? "spoken_dialogue_mismatch" : "transcription_inconclusive";
    const clip: AiMediaNativeDialogueQaClipResult & { transcript: string } = { sceneIndex: 0, status, issues: [issue],
      metrics: { expectedTokenCount: 5, detectedTokenCount: 4, expectedCoverage: 0.8, bestWindowSimilarity: 0.8, extraTokenCount: 0, repeatCount: 0 },
      transcript: "PRIVATE_AUDIO_TRANSCRIPT https://private.invalid/?token=secret",
    };
    const decision = getAiMediaNativeDialogueDeliveryDecision({ version: 1, status, elapsedMs: 10, clips: [clip] });
    assert.deepEqual(decision, { version: 1, status: "warning", code: "native_speech_review_recommended", issues: [issue], sceneIndexes: [0] });
    assert.doesNotMatch(JSON.stringify(decision), /PRIVATE_|private\.invalid|secret|"transcript"|"metrics"/);
  }
});
