import * as heygenRoute from "../../lib/aiMediaHeygenRoute.ts";
import { userFacingErrorsFixture, aiMediaPublicErrorsFixture } from "../helpers/user-facing-errors-fixture.mts";
import * as speechBudget from "../../lib/aiMediaVideoSpeechBudget.ts";
import * as inspirationImagePolicy from "../../lib/studioInspirationImagePolicy.ts";
import assert from "node:assert/strict";
import * as studioForm from "../../lib/inrAssistantStudioFormSelection.ts";
import * as exactDialogueEditor from "../../lib/mediaExactDialogueEditor.ts";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as React from "react";
import * as browserPopover from "../../lib/browserPopover.ts";
import * as tooltip from "../../lib/inrcyTooltip.ts";
import { IntlMessageFormat } from "intl-messageformat";
import * as models from "../../lib/aiMediaModelCatalog.ts";
import * as imageLogoPolicy from "../../lib/aiMediaImageLogoPolicy.ts";
import * as timeline from "../../lib/aiMediaVideoTimeline.ts";
import * as videoOptions from "../../lib/aiMediaVideoClientOptions.ts";
import * as contracts from "../../lib/aiMediaGenerationContracts.ts";
import * as voices from "../../lib/aiMediaNarrationVoices.ts";
import * as mediaRules from "../../lib/mediaRules.ts";
import * as characterVoices from "../../lib/aiMediaCharacterVoiceClient.ts";
import * as characterVoiceRules from "../../lib/aiMediaCharacterVoices.ts";
import { studioReferenceMemoryFixture, studioReferenceLibraryUploadFixture } from "../helpers/studio-reference-memory-fixture.mts";

type Element = { type: unknown; props: Record<string, unknown> };
type ControlsProps = Parameters<typeof import("../../app/dashboard/_components/MediaEngineCreditControls.tsx").default>[0];
type FreeProps = Parameters<typeof import("../../app/dashboard/_components/MediaFreeGenerator.tsx").default>[0];
type Reference = { id: string; mimeType: "image/png"; data: string; fromVideo: boolean; role?: "product" | "character"; usage?: "required" | "inspiration" };
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const messages = JSON.parse(read("messages/fr-FR/media.json")) as Record<string, string>;
const t = (key: string, values: Record<string, string | number> = {}) => String(new IntlMessageFormat(messages[key] || key, "fr-FR").format(values));
const jsx = (type: unknown, props: Record<string, unknown> | null): Element => ({ type, props: props || {} });
function elements(tree: unknown): Element[] {
  if (Array.isArray(tree)) return tree.flatMap(elements);
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  const node = tree as Element;
  return [node, ...elements(node.props.children)];
}
function text(tree: unknown): string {
  if (Array.isArray(tree)) return tree.map(text).join("");
  if (typeof tree === "string" || typeof tree === "number") return String(tree);
  return tree && typeof tree === "object" && "props" in tree ? text((tree as Element).props.children) : "";
}
function find(tree: unknown, predicate: (node: Element) => boolean) {
  const found = elements(tree).find(predicate); assert.ok(found, "Expected rendered control is missing"); return found;
}
function load<T>(path: string, modules: Map<string, unknown>): T {
  const output = ts.transpileModule(read(path), { fileName: path, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const record = { exports: {} as T };
  new Function("module", "exports", "require", output)(record, record.exports, (specifier: string) => {
    if (specifier === "react") return { ...React, ...modules.get("react") as object };
    if (specifier.endsWith(".module.css")) return styles;
    if (specifier === "./MediaGenerationWarning") return load("app/dashboard/_components/MediaGenerationWarning.tsx", modules);
    if (specifier === "./CompatiblePopover") return load("app/dashboard/_components/CompatiblePopover.tsx", modules);
    if (specifier === "@/lib/browserPopover") return browserPopover;
    if (specifier === "@/lib/inrcyTooltip") return tooltip;
    if (specifier.endsWith("useInrAssistantLocalInterface")) return { useInrAssistantLocalInterface() {} };
    if (specifier === "@/lib/userFacingErrors") return userFacingErrorsFixture;
    if (specifier === "@/lib/aiMediaGenerationPublicErrorI18n") return aiMediaPublicErrorsFixture;
    if (specifier === "@/lib/inrAssistantStudioFormSelection") return studioForm;
    if (specifier === "@/lib/browserAccountCache") return { getActiveBrowserUserId: () => null };
    if (specifier === "@/lib/studioInspirationImagePolicy") return inspirationImagePolicy;
    if (specifier === "@/lib/aiMediaVideoSpeechBudget") return speechBudget;
    assert.ok(modules.has(specifier), `Unexpected dependency: ${specifier}`); return modules.get(specifier);
  });
  return record.exports;
}
const styles = { __esModule: true, default: new Proxy({}, { get: (_target, key) => key }) };
const commonModules = new Map<string, unknown>([
  ["react/jsx-runtime", { jsx, jsxs: jsx, Fragment: "fragment" }],
  ["next-intl", { useLocale: () => "fr-FR", useTranslations: () => t }],
  ["@/lib/aiMediaModelCatalog", models], ["@/lib/aiMediaVideoTimeline", timeline],
  ["@/lib/aiMediaImageLogoPolicy", imageLogoPolicy], ["@/lib/aiMediaHeygenRoute", heygenRoute],
  ["@/lib/aiMediaVideoClientOptions", videoOptions], ["./MediaEngineCreditControls.module.css", styles],
]);

function controls(overrides: Partial<ControlsProps> = {}) {
  const effects: Array<() => void> = []; const changes: unknown[][] = [];
  const modules = new Map(commonModules);
  modules.set("react", { useId: () => "reason-controls", useRef: () => ({ current: null }), useState: (initial: unknown) => [initial, () => {}], useEffect: (callback: () => void) => effects.push(callback) });
  const component = load<{ default: (props: ControlsProps) => Element; isMediaVideoReferenceCompatible: (engine: models.AiMediaVideoEngine, count: number) => boolean }>("app/dashboard/_components/MediaEngineCreditControls.tsx", modules);
  const props: ControlsProps = { kind: "video", videoEngine: "omni", imageEngine: "openai", resolution: "720p", referenceCount: 0, brief: "Une baleine traverse les nuages.", disabled: false, durationSeconds: 8, sceneMode: "single", videoMaxDurationSeconds: 30,
    onVideoEngineChange: (...value) => changes.push(["engine", ...value]), onImageEngineChange: (...value) => changes.push(["image", ...value]), onResolutionChange: (...value) => changes.push(["resolution", ...value]), onDurationSceneChange: (...value) => changes.push(["duration", ...value]), ...overrides };
  const tree = component.default(props);
  return { tree, effects, changes, component, props };
}
const engineOption = (tree: unknown, value: string) => find(tree, (node) => node.type === "option" && node.props.value === value);
const selectEngine = (tree: unknown, value: string) => {
  const select = find(tree, (node) => node.type === "select" && String(node.props.id).endsWith("-engine"));
  (select.props.onChange as (event: { target: { value: string } }) => void)({ target: { value } });
};
const fieldWarning = (tree: unknown, target: string) => elements(tree).find(node => typeof node.type === "function" && node.type.name === "MediaGenerationWarning" && node.props.target === target);
const fieldMessage = (tree: unknown, target: string) => String(fieldWarning(tree, target)?.props.message ?? "");

test("the historical silent-character guard remains valid while the retired presenter selection becomes a non-actionable placeholder", () => {
  const issue = heygenRoute.getAiMediaHeygenRequiredCharacterIssue({ kind: "video", source: "studio", videoEngine: "heygen-avatar", teamVideoSpeechMode: "characters",
    inspirationImages: [{ role: "character", usage: "required", characterIndex: 1 }, { role: "character", usage: "required", characterIndex: 2 }],
    exactDialogue: [{ speaker: "character", characterIndex: 1 }] });
  assert.ok(issue);
  const reason = t("ai_generator_heygen_required_characters_exact");
  const runtime = controls({ videoEngine: "heygen-avatar", resolution: "720p", referenceCount: 2, hasCharacterReferences: true,
    videoAudioChoice: { creationMode: "free", teamVideoSpeechMode: "characters" },
    unavailableVideoEngineReasons: { "heygen-avatar": reason }, recommendation: { engine: "heygen-avatar", reason: "economy" } });
  const select = find(runtime.tree, node => node.type === "select" && String(node.props.id).endsWith("-engine"));
  assert.equal(select.props.value, ""); assert.equal(select.props.title, undefined);
  const placeholder=engineOption(runtime.tree, "");
  assert.equal(placeholder.props.disabled, true);
  assert.equal(text(placeholder),t("ai_generator_choose_engine"));
  assert.ok(!elements(select).some(node=>node.type === "option" && String(node.props.value).startsWith("heygen-avatar:")));
  assert.ok(fieldMessage(runtime.tree,"engine").includes(reason));
  assert.equal(engineOption(runtime.tree, "omni:720p").props.disabled, false);
  assert.equal(engineOption(runtime.tree, "grok:720p").props.disabled, false);
  selectEngine(runtime.tree, "heygen-avatar:720p"); runtime.effects.forEach(effect => effect());
  assert.deepEqual(runtime.changes, [], "the warning never picks another engine or submits a generation");
});

test("the only new HeyGen option preserves its explicit Cinematic incompatibility and cannot be selected through a forged presenter value",()=>{
  const issue=heygenRoute.getAiMediaHeygenCinematicAvatarIssue({kind:"video",videoEngine:"heygen-avatar",heygenVideoMode:"cinematic",format:"story",videoResolution:"720p",durationSeconds:8,
    inspirationImages:[{role:"character"}],withNarration:true});
  assert.equal(issue?.reason,"narration");
  const reason=t("ai_generator_heygen_cinematic_narration");
  const runtime=controls({videoEngine:"heygen-avatar",heygenVideoMode:"cinematic",includeHeygenCinematic:true,format:"story",resolution:"720p",referenceCount:1,hasCharacterReferences:true,
    videoAudioChoice:{creationMode:"free",teamVideoSpeechMode:"characters"},unavailableVideoVariantReasons:{"heygen-avatar:cinematic":reason},recommendation:{engine:"heygen-avatar",reason:"economy"}});
  const choice=engineOption(runtime.tree,"heygen-avatar:720p:cinematic");
  assert.equal(choice.props.disabled,true);assert.ok(text(choice).includes(reason));
  assert.ok(!text(choice).includes(t("ai_generator_model_recommended_short")));
  assert.ok(!elements(runtime.tree).some(node=>node.type === "option" && ["heygen-avatar:720p","heygen-avatar:1080p"].includes(String(node.props.value))));
  assert.equal(engineOption(runtime.tree,"omni:720p").props.disabled,false);
  for(const value of ["heygen-avatar:720p:cinematic","heygen-avatar:720p","heygen-avatar:1080p"])selectEngine(runtime.tree,value);
  runtime.effects.forEach(effect=>effect());assert.deepEqual(runtime.changes,[]);
});

test("a current engine excluded by provided voices remains visible and disabled without becoming another priced choice", () => {
  for (const resolution of models.getAiMediaVideoModel("omni").resolutions) {
    const runtime = controls({ videoEngine: "omni", resolution, referenceCount: 2, hasProvidedCharacterVoice: true,
      allowedVideoEngines: ["wan27", "kling"], allowedVideoEnginesReason: t("ai_generator_character_voice_engine_required") });
    const select = find(runtime.tree, node => node.type === "select" && String(node.props.id).endsWith("-engine"));
    assert.equal(select.props.value, `omni:${resolution}`);
    const selected = engineOption(runtime.tree, String(select.props.value));
    assert.equal(selected.props.disabled, true); assert.ok(text(selected).includes("Gemini Omni"));
    assert.ok(text(selected).includes(t("ai_generator_model_unavailable_short")));
    assert.ok(fieldMessage(runtime.tree, "engine").includes(t("ai_generator_character_voice_engine_required")));
    for (const option of elements(select).filter(node => node.type === "option" && !node.props.disabled)) assert.match(String(option.props.value), /^(?:wan27|kling):/);
    selectEngine(runtime.tree, `omni:${resolution}`); assert.deepEqual(runtime.changes, [], "an unavailable current value is not an actionable engine choice");
    selectEngine(runtime.tree, "wan27:1080p"); assert.deepEqual(runtime.changes, [["engine", "wan27", "1080p"]]);
  }
});

test("a saved Wan 2.7 quality stays selected and eligible when dedicated voices are restored", () => {
  const runtime = controls({ videoEngine: "wan27", resolution: "1080p", referenceCount: 2, hasProvidedCharacterVoice: true,
    allowedVideoEngines: ["wan27", "kling"], allowedVideoEnginesReason: t("ai_generator_character_voice_engine_required") });
  const select = find(runtime.tree, node => node.type === "select" && String(node.props.id).endsWith("-engine"));
  assert.equal(select.props.value, "wan27:1080p"); assert.equal(engineOption(runtime.tree, "wan27:1080p").props.disabled, false);
  assert.ok(!text(engineOption(runtime.tree, "wan27:1080p")).includes(t("ai_generator_character_voice_engine_required")));
  assert.equal(fieldWarning(runtime.tree, "engine"), undefined);
  assert.ok(!String(select.props.title || "").includes(t("ai_generator_character_voice_engine_required")));
  assert.deepEqual(runtime.changes, []);
});

test("a required engine reason is shown only while the current engine fails that requirement", () => {
  const reason = "Ce parcours nécessite Kling.";
  for (const videoEngine of ["omni", "kling"] as const) {
    const runtime = controls({ videoEngine, referenceCount: 1, requiredVideoEngine: "kling", requiredVideoEngineReason: reason });
    const select = find(runtime.tree, node => node.type === "select" && String(node.props.id).endsWith("-engine"));
    assert.equal(fieldMessage(runtime.tree, "engine").includes(reason), videoEngine !== "kling");
    assert.equal(select.props["aria-invalid"], videoEngine !== "kling" ? true : undefined);
    assert.equal(select.props["aria-describedby"], fieldWarning(runtime.tree, "engine")?.props.id);
    assert.equal(String(select.props.title || "").includes(reason), false, "the cause belongs to the explicit field popover rather than a second hover tooltip");
    assert.deepEqual(runtime.changes, []);
  }
});

test("Wan 2.6 est grisé sans référence avec une raison précise, indépendamment de la durée choisie", () => {
  for (const durationSeconds of [8, 20, 30]) {
    const runtime = controls({ durationSeconds });
    for (const resolution of ["720p", "1080p"]) {
      const option = engineOption(runtime.tree, `wan-flash:${resolution}`);
      assert.equal(option.props.disabled, true);
      assert.ok(text(option).includes(t("ai_generator_model_photo_required")));
      assert.ok(!text(option).includes(t("ai_generator_model_unavailable_short")));
      selectEngine(runtime.tree, `wan-flash:${resolution}`);
    }
    assert.deepEqual(runtime.changes, [], "Une sélection forcée ne contourne pas le besoin de photo.");
  }
});

test("une référence active Wan et le changement de moteur adapte ensuite la durée native", () => {
  const runtime = controls({ referenceCount: 1 });
  for (const resolution of ["720p", "1080p"]) assert.equal(engineOption(runtime.tree, `wan-flash:${resolution}`).props.disabled, false);
  selectEngine(runtime.tree, "wan-flash:720p");
  assert.deepEqual(runtime.changes, [["engine", "wan-flash", "720p"]], "La durée de huit secondes est déjà compatible avec Wan.");
  const thirtySeconds = controls({ referenceCount: 1, durationSeconds: 30 });
  selectEngine(thirtySeconds.tree, "wan-flash:720p");
  assert.deepEqual(thirtySeconds.changes, [["duration", 30, "multi"], ["engine", "wan-flash", "720p"]], "Trente secondes exigent deux scènes avec Wan.");
  const multiple = controls({ referenceCount: 5 });
  assert.equal(engineOption(multiple.tree, "wan-flash:720p").props.disabled, true, "The original five references cannot bypass the native single-photo limit.");
  assert.ok(text(engineOption(multiple.tree, "wan-flash:720p")).includes(t("ai_generator_model_reference_limit", { count: 1 })));
  selectEngine(multiple.tree, "wan-flash:720p"); assert.deepEqual(multiple.changes, []);
  const tooLong = controls({ referenceCount: 1, brief: "x".repeat(1501) });
  assert.equal(engineOption(tooLong.tree, "wan-flash:720p").props.disabled, true);
  assert.ok(text(engineOption(tooLong.tree, "wan-flash:720p")).includes(t("ai_generator_engine_brief_too_long")));
});

test("original reference counts keep affordable Grok available and migrate an expensive stored quality", () => {
  for (const referenceCount of [2, 5]) {
    const runtime = controls({ referenceCount });
    assert.equal(engineOption(runtime.tree, "grok:720p").props.disabled, false);
    assert.equal(elements(runtime.tree).some(node => node.type === "option" && node.props.value === "grok:1080p"), false);
    selectEngine(runtime.tree, "grok:720p"); assert.deepEqual(runtime.changes, [["engine", "grok", "720p"]]);
  }
  const automatic = controls({ videoEngine: "grok", resolution: "1080p", referenceCount: 2 });
  automatic.effects.forEach((effect) => effect()); assert.deepEqual(automatic.changes, [["resolution", "720p"]], "an expensive saved quality migrates within its existing engine");
  const compatible = controls({ videoEngine: "grok", resolution: "720p", referenceCount: 2 });
  compatible.effects.forEach((effect) => effect()); assert.deepEqual(compatible.changes, []);
  const locked = controls({ videoEngine: "grok", resolution: "1080p", referenceCount: 2, disabled: true });
  locked.effects.forEach((effect) => effect()); assert.deepEqual(locked.changes, [], "an in-flight generation keeps its original contract");
});

test("Studio offers one translated duration and upgrades old montage presets without changing their length", () => {
  const runtime = controls({ videoEngine: "wan3", resolution: "720p", automaticSceneMode: true, durationSeconds: 8, sceneMode: "multi" });
  const select = find(runtime.tree, (node) => node.type === "select" && String(node.props.id).endsWith("-duration"));
  const options = elements(select).filter((node) => node.type === "option");
  assert.equal(select.props.value, "8:single", "a legacy selection still displays its own duration during normalization");
  assert.equal(new Set(options.map((option) => String(option.props.value).split(":")[0])).size, options.length);
  assert.ok(options.every((option) => text(option) === t("ai_generator_duration_seconds", { seconds: Number(String(option.props.value).split(":")[0]) })));
  runtime.effects.forEach((effect) => effect());
  assert.deepEqual(runtime.changes, [["duration", 8, "single"]], "native length no longer starts two unnecessary paid clips");
  (select.props.onChange as (event: { target: { value: string } }) => void)({ target: { value: "30:single" } });
  assert.deepEqual(runtime.changes.at(-1), ["duration", 30, "single"], "Wan 3 uses its native 30-second clip");
  const legacyLong = controls({ videoEngine: "minimax-h3", resolution: "768p", automaticSceneMode: true, durationSeconds: 30, sceneMode: "single" });
  legacyLong.effects.forEach((effect) => effect());
  assert.deepEqual(legacyLong.changes, [["duration", 30, "multi"]], "old continuous presets become the same supported duration");
});

test("automatic duration respects account limits, locked jobs and callers retaining explicit scene choices", () => {
  const limited = controls({ videoEngine: "wan3", resolution: "720p", automaticSceneMode: true, videoMaxDurationSeconds: 15 });
  const select = find(limited.tree, (node) => node.type === "select" && String(node.props.id).endsWith("-duration"));
  assert.ok(elements(select).filter((node) => node.type === "option").every((node) => Number(String(node.props.value).split(":")[0]) <= 15));
  const locked = controls({ videoEngine: "wan3", resolution: "720p", automaticSceneMode: true, durationSeconds: 8, sceneMode: "multi", disabled: true });
  locked.effects.forEach((effect) => effect());
  assert.deepEqual(locked.changes, [], "an in-flight request is never edited by presentation cleanup");
  const guided = controls({ videoEngine: "wan3", resolution: "720p", durationSeconds: 8, sceneMode: "multi" });
  const guidedSelect = find(guided.tree, (node) => node.type === "select" && String(node.props.id).endsWith("-duration"));
  assert.equal(guidedSelect.props.value, "8:multi");
  for (const value of ["8:single", "8:multi"]) assert.ok(elements(guidedSelect).some((node) => node.type === "option" && node.props.value === value));
  guided.effects.forEach((effect) => effect());
  assert.deepEqual(guided.changes, []);
});

function freeEditor(options: { kind?: "image" | "video"; engine?: models.AiMediaVideoEngine; imageEngine?: models.AiMediaImageEngine; references?: Reference[]; prompt?: string; busy?: boolean; remaining?: number; quoteReady?: boolean } = {}) {
  const slots: unknown[] = []; let cursor = 0, arrayCursor = 0, generationCalls = 0;
  const modules = new Map(commonModules);
  modules.set("../_hooks/usePaidMediaAction", { __esModule: true, default: () => ({ paidActionsLocked: false, subscriptionLabel: "Mon abonnement", openSubscription() { assert.fail("Subscribed fixture must not open subscription"); } }) });
  modules.set("react", { useId: () => "reason-free", useRef: (value: unknown) => { const index = cursor++; if (!(index in slots)) slots[index] = { current: value }; return slots[index]; }, useEffect() {}, useLayoutEffect() {}, useCallback(callback: unknown, deps: unknown[]) {
    const index = cursor++;
    const slot = slots[index] as { callback: unknown; deps: unknown[] } | undefined;
    if (!slot || slot.deps.length !== deps.length || deps.some((value, at) => value !== slot.deps[at])) slots[index] = { callback, deps };
    return (slots[index] as { callback: unknown }).callback;
  }, useState: (initial: unknown) => {
    const index = cursor++;
    // Only the photo state receives reference fixtures; Exact rows and the
    // independent voice pool are separate empty arrays.
    const referenceState = Array.isArray(initial) && ++arrayCursor === 2;
    if (!(index in slots)) slots[index] = referenceState ? options.references || [] : typeof initial === "function" ? (initial as () => unknown)() : initial;
    return [slots[index], (next: unknown) => { slots[index] = typeof next === "function" ? (next as (current: unknown) => unknown)(slots[index]) : next; }];
  } });
  modules.set("@/app/dashboard/_hooks/useMediaGeneration", { __esModule: true, default: () => ({ quota: { accountId: "test-account", creditsReady: true, studioEnabled: true, credits: { remaining: options.remaining ?? 1000 }, videoMaxDurationSeconds: 30 }, quotaLoading: false, busy: options.busy ?? false, progress: 0, error: "", result: null, originChangedNotice: false, cancellable: false, cancellationPending: false, canRecover: false, loadQuota() {}, generate() { generationCalls++; assert.fail("These UI tests must never submit generation."); } }), MediaGenerationAccountChangedError: Error, MediaGenerationCancelledError: Error });
  modules.set("@/lib/multicompte/constants", { ACTIVE_INRCY_ACCOUNT_EVENT: "account-change" });
  modules.set("@/lib/aiMediaGenerationContracts", contracts); modules.set("@/lib/aiMediaNarrationVoices", voices); modules.set("@/lib/mediaRules", mediaRules);
  modules.set("@/lib/mediaGenerationReferenceClient", {});
  modules.set("@/lib/aiMediaCharacterVoiceClient", characterVoices);
  modules.set("@/lib/aiMediaCharacterVoices", characterVoiceRules);
  modules.set("@/lib/mediaExactDialogueEditor", exactDialogueEditor);
  modules.set("@/lib/studioReferenceMemoryClient", studioReferenceMemoryFixture);
  modules.set("@/lib/mediaLibraryUploadClient", studioReferenceLibraryUploadFixture);
  modules.set("./StudioExactDialogueEditor", { __esModule: true, default: "./StudioExactDialogueEditor" });
  for (const path of ["./MediaLibraryPickerModal", "./MediaSubjectVoiceButton", "./MediaQuotaSummary", "./MediaPromptHelp", "./MediaBusinessDnaHelp", "./MediaCharacterVoiceInput", "./StudioMusicLibrary", "./StudioVoicePool"]) modules.set(path, { __esModule: true, default: path });
  modules.set("./MediaGenerationCreationWorkspace", { __esModule: true, default: "preview", MediaGenerationSettingsTabs: "settings-tabs" });
  modules.set("./MediaGenerationCreationWorkspace.module.css", styles); modules.set("./MediaFreeGenerator.module.css", styles);
  modules.set("../_hooks/useMediaEnginePreference", { __esModule: true, default: () => ({ videoEngine: options.engine || "omni", imageEngine: options.imageEngine || "openai", videoResolution: "720p", update() {} }) });
  modules.set("../_hooks/useMediaCreditQuote", { __esModule: true, default: () => ({ ready: options.quoteReady !== false, insufficient: false, authorization: {}, quote: { totalCredits: 1 } }) });
  modules.set("@/lib/aiMediaModelRecommendation", { recommendAiMediaModel: () => null });
  modules.set("./MediaEngineCreditControls", { __esModule: true, default: "engine-controls", isMediaVideoReferenceCompatible: controls().component.isMediaVideoReferenceCompatible, MediaCreditQuoteSummary: "credit-summary", MediaGenerationActions: "actions" });
  const component = load<{ default: (props: FreeProps) => Element }>("app/dashboard/_components/MediaFreeGenerator.tsx", modules);
  const render = () => { cursor = 0; arrayCursor = 0; return component.default({ source: "studio", acceptMode: "library", mediaType: options.kind || "video", initialPrompt: options.prompt ?? "Une baleine traverse les nuages.", onAccepted() {} }); };
  return { render, generationCalls: () => generationCalls, openImages() { const tree = render(); const launcher = find(tree, node => node.props["data-media-role-add"] === "inspiration"); (launcher.props.onClick as () => void)(); return render(); } };
}
const reference = (id: number, role?: "product" | "character", usage?: "required" | "inspiration"): Reference => ({ id: `ref-${id}`, mimeType: "image/png", data: "A".repeat(64), fromVideo: false, role, usage });
const imagesLauncher = (tree: unknown) => find(tree, node => node.props["data-media-role-add"] === "inspiration");
const imagesWarning = (tree: unknown) => {
  const warning = fieldWarning(tree, "images");
  return String(warning?.props.message ?? "");
};
const promptError = (tree: unknown) => fieldMessage(tree, "prompt");

test("a single reference-field warning explains the engine's photo requirement without four identical role alerts", () => {
  for (const engine of ["wan-flash", "wan27"] as const) {
    const tree = freeEditor({ engine }).render();
    const message = imagesWarning(tree);
    assert.ok([t("ai_generator_model_photo_required"), t("ai_generator_reference_photo_needed", { model: models.getAiMediaVideoModel(engine).label })].includes(message), "the single Images field explanation retains the selected engine's photo requirement");
    const warnings = elements(tree).filter(node => typeof node.type === "function" && node.type.name === "MediaGenerationWarning" && node.props.target === "images");
    assert.equal(warnings.length, 1);
    assert.ok(warnings[0].props.id); assert.ok(warnings[0].props.label);
    assert.equal(elements(tree).some(node => node.props["data-reference-warning"] !== undefined || node.props["data-media-generation-warnings"] !== undefined), false, "the same cause has no always-visible paragraph or global footer duplicate");
    const launchers = elements(tree).filter(node => node.props["data-media-role-add"] !== undefined);
    assert.equal(launchers.length, 4);
    for (const launcher of launchers) {
      assert.equal(launcher.props["data-invalid"], undefined);
      assert.equal(elements(launcher).some(node => node.props.className === "referenceIconWarning"), false);
      assert.equal(launcher.props.disabled, false, "the required-photo warning never blocks a native import source");
    }
    assert.ok(String(find(tree, node => node.props["data-media-primary-action"] !== undefined).props["aria-describedby"]).split(" ").includes(String(warnings[0].props.id)), "the blocked action points to the one responsible field warning");
    assert.equal(promptError(tree), "");
  }
});

test("les lanceurs Images expliquent la photo obligatoire sous Wan et le détail natif ne la présente pas comme facultative", () => {
  const runtime = freeEditor({ engine: "wan-flash" });
  const dialog = find(runtime.openImages(), node => typeof node.type === "function" && node.type.name === "MediaSettingsDialog");
  assert.equal(dialog.props.addRole, "inspiration");
  assert.ok(!text(dialog).includes(t("ai_generator_free_optional")));
  assert.equal(find(dialog, node => node.type === "input" && node.props.type === "file").props.disabled, false, "the required-photo warning still leads to a usable native import");
  assert.equal(elements(dialog).some(node => node.props["data-reference-add-role"] !== undefined), false, "the chosen role is not requested twice");
  const ready = freeEditor({ engine: "wan-flash", references: [reference(1, "product", "required")] }).render();
  assert.equal(imagesWarning(ready), "");
});

test("les erreurs de références restent dans Images et Générer demande les autorisations sans RPC avant confirmation", () => {
  const incompleteRuntime = freeEditor({ references: [reference(1)] });
  const incomplete = incompleteRuntime.render();
  assert.equal(imagesWarning(incomplete), t("ai_generator_free_reference_criteria_required"));
  const blocked = find(incomplete, node => node.props["data-media-primary-action"] !== undefined);
  assert.equal(blocked.props.disabled, true);
  (blocked.props.onClick as () => void)(); assert.equal(incompleteRuntime.generationCalls(), 0, "hiding a criteria paragraph cannot bypass the actual generation guard");
  const exceeded = freeEditor({ references: [1, 2, 3, 4].map((id) => reference(id, "character", "required")) }).render();
  assert.equal(imagesWarning(exceeded), t("ai_generator_free_role_limit"));
  const flaggedRoles = elements(exceeded).filter(node => node.props["data-media-role-add"] !== undefined && node.props["data-invalid"]);
  assert.deepEqual(flaggedRoles.map(node => node.props["data-media-role-add"]), ["character"], "The person limit marks only the relevant role");
  const invalidThumbnail = find(incomplete, node => node.props.className === "mediaReferenceThumb");
  assert.equal(invalidThumbnail.props["data-invalid"], true, "An incomplete existing reference remains visibly marked");
  const thumbnailButton = find(invalidThumbnail, node => node.props["data-media-reference-open"] !== undefined);
  assert.equal(thumbnailButton.props["aria-describedby"], fieldWarning(incomplete, "images")?.props.id, "the incomplete photo remains linked to its responsible field explanation");
  assert.equal(String(thumbnailButton.props.title || "").includes(t("ai_generator_free_reference_criteria_required")), false, "the criterion is explained by explicit click rather than a second hover tooltip");
  const runtime = freeEditor({ engine: "kling", references: [reference(1, "character", "required"), reference(2, "character", "required")].map(item => ({ ...item, aiVoiceGender: "male" as const, aiVoiceVariant: "Orus" as const })) });
  let tree = runtime.render(); assert.equal(imagesWarning(tree), "", "L’autorisation manquante ne doit pas renvoyer vers Images");
  assert.equal(elements(tree).some(node => node.props["data-media-final-authorization"] !== undefined), false);
  const primary = find(tree, node => node.props["data-media-primary-action"] !== undefined);
  assert.equal(primary.props.disabled, false); (primary.props.onClick as () => void)();
  tree = runtime.render(); assert.equal(imagesWarning(tree), "");
  const authorization = find(tree, node => node.props["data-media-generation-authorization"] !== undefined);
  assert.ok(text(authorization).includes("chaque personne représentée est majeure")); assert.equal(runtime.generationCalls(), 0);
  (find(authorization, node => node.props["data-media-authorization-cancel"] !== undefined).props.onClick as () => void)();
  tree = runtime.render(); assert.equal(elements(tree).some(node => node.props["data-media-generation-authorization"] !== undefined), false);
  assert.equal(runtime.generationCalls(), 0); assert.equal(find(tree, node => node.props["data-media-primary-action"] !== undefined).props.disabled, false);
});

test("les avertissements du panneau unique distinguent les références, la consigne, les crédits et une génération en cours", () => {
  for (const kind of ["image", "video"] as const) {
    const baseline = controls({ kind });
    const warnings = { engineWarning: "Choisissez un moteur compatible.", durationWarning: "Choisissez une durée disponible." };
    const warned = controls({ kind, ...warnings });
    const choices = (tree: Element) => elements(tree).filter(node => node.type === "select").map(select => ({
      id: select.props.id, value: select.props.value, disabled: select.props.disabled,
      options: elements(select).filter(node => node.type === "option").map(option => [option.props.value, option.props.disabled, text(option)]),
    }));
    assert.deepEqual(choices(warned.tree), choices(baseline.tree), "warnings cannot alter the chosen value, catalogue or availability");
    assert.equal(elements(baseline.tree).filter(node => node.props["data-generation-warning-icon"] !== undefined).length, 0);
    for (const select of elements(baseline.tree).filter(node => node.type === "select")) assert.equal(select.props["aria-invalid"], undefined);
    const warningFields = elements(warned.tree).filter(node => typeof node.type === "function" && node.type.name === "MediaGenerationWarning");
    assert.equal(warningFields.length, kind === "video" ? 2 : 1);
    for (const field of kind === "video" ? ["engine", "duration"] : ["engine"]) {
      const select = find(warned.tree, node => node.type === "select" && String(node.props.id).endsWith(`-${field}`));
      const warningId = `${String(select.props.id)}-warning`;
      assert.equal(select.props["aria-invalid"], true);
      assert.ok(String(select.props["aria-describedby"]).split(" ").includes(warningId));
      const message = fieldWarning(warned.tree, field); assert.ok(message);
      assert.equal(message.props.id, warningId);
      assert.equal(message.props.message, field === "engine" ? warnings.engineWarning : warnings.durationWarning);
      assert.ok(message.props.label, "the real warning component receives its responsible field label");
      assert.equal(elements(warned.tree).filter(node => node.type === "p" && text(node) === message.props.message).length, 0, "parent controls do not duplicate the popover text in a paragraph");
      assert.equal(String(select.props["aria-describedby"]).includes("-image-logo-reference"), false, "the removed footer logo hint cannot leave an orphaned accessible description");
    }
    assert.deepEqual(warned.changes, [], "rendering a warning never selects or generates anything");
    assert.equal(elements(warned.tree).some(node => node.props["data-image-logo-reference-hint"] !== undefined), false, "the footer contains controls rather than a technical logo paragraph");
  }
  for (const options of [{ kind: "image" as const }, { quoteReady: false }, { remaining: 0 }]) {
    const tree = freeEditor(options).render(); assert.equal(imagesWarning(tree), ""); assert.equal(promptError(tree), "");
  }
  const empty = freeEditor({ prompt: "" }).render();
  assert.equal(find(empty, node => node.type === "textarea").props.value, "");
  assert.equal(find(empty, node => node.props["data-media-primary-action"] !== undefined).props.disabled, true, "une consigne vide ne peut pas lancer une génération");
  assert.equal(imagesWarning(empty), "", "une consigne vide ne devient pas une erreur de photo");
  const long = freeEditor({ engine: "wan-flash", references: [reference(1, "product", "required")], prompt: "x".repeat(501) }).render();
  assert.equal(promptError(long), t("ai_generator_video_brief_too_long", { max: 500 })); assert.equal(imagesWarning(long), "");
  const locked = freeEditor({ engine: "wan-flash", busy: true }).render(); assert.equal(promptError(locked), ""); assert.equal(imagesWarning(locked), ""); assert.equal(imagesLauncher(locked).props.disabled, true);
  const image = freeEditor({ kind: "image", imageEngine: "recraft", references: [reference(1, "product", "required")] }).render();
  assert.equal(imagesWarning(image), "", "an incompatible image engine is not presented as a missing or malformed reference");
  const imageEngine = find(image, node => node.type === "engine-controls");
  assert.equal(imageEngine.props.engineWarning, t("ai_generator_image_references_unavailable"));
  assert.ok(String(find(image, node => node.props["data-media-primary-action"] !== undefined).props["aria-describedby"]).split(" ").includes(String(imageEngine.props.engineWarningId)));
  assert.equal(find(image, node => node.props["data-media-primary-action"] !== undefined).props.disabled, true);
});

test("Veo with two original photos explains unsupported durations without silently changing another selected engine", () => {
  for (const durationSeconds of [5, 10]) {
    const runtime = controls({ videoEngine: "omni", referenceCount: 2, durationSeconds, automaticSceneMode: true });
    const option = engineOption(runtime.tree, "veo:720p");
    assert.equal(option.props.disabled, true);
    assert.ok(text(option).includes(t("ai_generator_model_reference_duration_available", { durations: `${t("ai_generator_duration_seconds", { seconds: 8 })} / ${t("ai_generator_duration_seconds", { seconds: 16 })}` })));
    selectEngine(runtime.tree, "veo:720p"); runtime.effects.forEach(effect => effect());
    assert.deepEqual(runtime.changes, [], "neither the duration nor engine changes for an incompatible alternative");
  }
  const active = controls({ videoEngine: "veo", referenceCount: 2, durationSeconds: 10, sceneMode: "multi", automaticSceneMode: true });
  const select = find(active.tree, node => node.type === "select" && String(node.props.id).endsWith("-duration"));
  assert.deepEqual(elements(select).filter(node => node.type === "option" && !node.props.disabled).map(node => node.props.value), ["8:single", "16:multi"]);
  assert.equal(select.props.value, "10:multi", "an old invalid duration remains visible until the professional chooses");
  assert.ok(fieldMessage(active.tree, "duration").includes("8 secondes / 16 secondes"));
  const activeDuration = find(active.tree, node => node.type === "select" && String(node.props.id).endsWith("-duration"));
  assert.equal(activeDuration.props["aria-invalid"], true);
  assert.equal(activeDuration.props["aria-describedby"], fieldWarning(active.tree, "duration")?.props.id);
  active.effects.forEach(effect => effect()); assert.deepEqual(active.changes, []);
  (select.props.onChange as (event: { target: { value: string } }) => void)({ target: { value: "8:single" } });
  assert.deepEqual(active.changes, [["duration", 8, "single"]]);
});
