import * as heygenRoute from "../../lib/aiMediaHeygenRoute.ts";
import * as inspirationImagePolicy from "../../lib/studioInspirationImagePolicy.ts";
import assert from "node:assert/strict";
import * as studioForm from "../../lib/inrAssistantStudioFormSelection.ts";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as models from "../../lib/aiMediaModelCatalog.ts";
import * as imageLogoPolicy from "../../lib/aiMediaImageLogoPolicy.ts";
import * as timeline from "../../lib/aiMediaVideoTimeline.ts";
import * as videoOptions from "../../lib/aiMediaVideoClientOptions.ts";
import * as contracts from "../../lib/aiMediaGenerationContracts.ts";
import * as speechBudget from "../../lib/aiMediaVideoSpeechBudget.ts";
import * as narration from "../../lib/aiMediaNarrationVoices.ts";
import * as rules from "../../lib/mediaRules.ts";
import * as voiceRules from "../../lib/aiMediaCharacterVoices.ts";
import * as localInterface from "../../lib/inrAssistantLocalInterface.ts";
import * as exactEditor from "../../lib/mediaExactDialogueEditor.ts";
import * as exactSelection from "../../lib/inrAssistantStudioExactDialogue.ts";
import * as voiceClient from "../../lib/aiMediaCharacterVoiceClient.ts";
import * as requestClient from "../../lib/mediaGenerationClientRequest.ts";
import * as browserPopover from "../../lib/browserPopover.ts";
import * as tooltipPosition from "../../lib/inrcyTooltip.ts";
import * as soundtracks from "../../lib/mediaSoundtrackSelection.ts";
import { quoteAiMediaCredits, type AiMediaCreditsQuoteInput } from "../../lib/aiMediaCreditsPricing.ts";
import type { MediaGenerationRequest } from "../../app/dashboard/_hooks/useMediaGeneration.ts";
import { userFacingErrorsFixture, aiMediaPublicErrorsFixture } from "../helpers/user-facing-errors-fixture.mts";
import { studioReferenceMemoryFixture, studioReferenceLibraryUploadFixture } from "../helpers/studio-reference-memory-fixture.mts";
import type { StudioReferenceDraft } from "../../lib/studioReferenceMemoryClient.ts";

type Props = Record<string, unknown>;
type Element = { type: unknown; props: Props; key?: string };
type Slot = { value?: unknown; setter?: (value: unknown) => void; deps?: unknown[]; cleanup?: () => void };
type NativeEntry = { snapshot: Props; handlers: Record<string, { invoke(value: string | null): unknown; matches(snapshot: unknown, value: string | null): boolean }>; enabled: boolean; locked: boolean };
const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const frenchMessages = JSON.parse(read("messages/fr-FR/media.json")) as Record<string, string>;

/** Exercise the actual hook's JSON transport, not a second hand-written request mapper. */
function realRequestBody(request: MediaGenerationRequest) {
  const source = read('app/dashboard/_hooks/useMediaGeneration.ts'), ast = ts.createSourceFile('useMediaGeneration.ts',source,ts.ScriptTarget.Latest,true);
  let body: ts.Expression | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(ast) === 'fetch' && node.arguments[0]?.getText(ast) === '"/api/media-generation/generate"') {
      const options=node.arguments[1]; assert.ok(options&&ts.isObjectLiteralExpression(options));
      const property=options.properties.find(item=>ts.isPropertyAssignment(item)&&item.name.getText(ast)==='body');assert.ok(property&&ts.isPropertyAssignment(property)&&ts.isCallExpression(property.initializer));body=property.initializer.arguments[0];
    }
    ts.forEachChild(node,visit);
  };visit(ast);assert.ok(body);
  const expression=ts.transpileModule(`(${body.getText(ast)})`,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText.trim().replace(/;$/,'');
  const helpers={hasAnimationSourceImage:requestClient.hasAnimationSourceImage,hasStrictIdentityReferences:requestClient.hasStrictIdentityReferences,normalizeMediaGenerationAiInstruction:requestClient.normalizeMediaGenerationAiInstruction,resolveMediaGenerationSceneMode:requestClient.resolveMediaGenerationSceneMode,resolveMediaGenerationConnectScenes:requestClient.resolveMediaGenerationConnectScenes,isProvidedCharacterVoice:voiceClient.isProvidedCharacterVoice};
  const serialize=new Function('request','requestId','idea','textMode','providedNarrator',...Object.keys(helpers),`return JSON.parse(JSON.stringify(${expression}));`) as (...args:unknown[])=>Record<string,unknown>;
  return serialize(request,'synthetic-independent-speech',request.idea,requestClient.resolveMediaGenerationTextMode(request),request.withNarration&&request.narrationVoiceMode==='provided',...Object.values(helpers));
}
const elements = (tree: unknown): Element[] => Array.isArray(tree) ? tree.flatMap(elements) : tree && typeof tree === "object" && "props" in tree ? [tree as Element, ...elements((tree as Element).props.children)] : [];
const find = (tree: unknown, predicate: (node: Element) => boolean) => { const node = elements(tree).find(predicate); assert.ok(node, "Expected real rendered control"); return node; };
const text = (tree: unknown): string => Array.isArray(tree) ? tree.map(text).join("") : typeof tree === "string" || typeof tree === "number" ? String(tree) : tree && typeof tree === "object" && "props" in tree ? text((tree as Element).props.children) : "";

/** Execute the real Free editor, reusable voice input and engine controls; only external IO is mocked. */
function harness(kind: "video" | "image" = "video", initialEngine: models.AiMediaVideoEngine = "omni", sampleDurationSeconds = 2, options: { source?: "studio" | "booster"; initialPrompt?: string; initialWorkingPanel?: Props; locale?: string; realEnginePreference?: boolean; generationError?: Error; chooseCharacterGender?: boolean; durableVoiceSamples?: boolean; profileLogo?:boolean; preparedPhotoData?:string } = {}) {
  const parentSlots: Slot[] = []; const childSlots = new Map<string, Slot[]>();
  let slots = parentSlots; let cursor = 0; let dirty = false; let tree!: Element;
  const effects: Array<() => void> = []; const listeners = new Map<string, Set<() => void>>();
  const requests: MediaGenerationRequest[] = []; const quoteInputs: Props[] = []; const deleted: string[] = []; const uploads: FormData[] = [];
  const uploadedSamples: voiceRules.AiMediaCharacterVoiceSample[] = [];
  const sample: voiceRules.AiMediaCharacterVoiceSample = { path: `_studio-voice-references/2026-10-19/account-a__1792404000000__00000000-0000-4000-8000-000000000001.wav`, mimeType: "audio/wav", name: "ma-voix.wav", durationSeconds: sampleDurationSeconds, sizeBytes: sampleDurationSeconds * 32_000 + 44 };
  let uploadReply: (() => void) | undefined; let deferUpload = false; let voiceUploadError = false;
  let generationAuthorizationIntent = false;
  const react = {
    forwardRef: (render: unknown) => render,
    useId: () => "real-free-voice",
    useState(initial: unknown) {
      const bank = slots; const index = cursor++; const slot = bank[index] ||= { value: typeof initial === "function" ? (initial as () => unknown)() : initial };
      slot.setter ||= (value: unknown) => { const next = typeof value === "function" ? (value as (previous: unknown) => unknown)(slot.value) : value; if (!Object.is(next, slot.value)) { slot.value = next; dirty = true; } };
      return [slot.value, slot.setter];
    },
    useRef(initial: unknown) { const index = cursor++; return (slots[index] ||= { value: { current: initial } }).value; },
    useCallback(callback: unknown, deps: unknown[]) {
      const slot = slots[cursor++] ||= {};
      if (!slot.deps || slot.deps.length !== deps.length || deps.some((value, at) => value !== slot.deps![at])) {
        slot.deps = deps;
        slot.value = callback;
      }
      return slot.value;
    },
    useEffect(callback: () => void | (() => void), deps: unknown[]) {
      const slot = slots[cursor++] ||= {};
      if (!slot.deps || deps.some((value, at) => value !== slot.deps![at])) {
        slot.deps = deps;
        effects.push(() => { slot.cleanup?.(); slot.cleanup = callback() || undefined; });
      }
    },
    useLayoutEffect(callback: () => void | (() => void), deps: unknown[]) { react.useEffect(callback, deps); },
  };
  const jsx = (type: unknown, props: Props, key?: string): Element => ({ type, props: props || {}, key });
  const css = { __esModule: true, default: new Proxy({}, { get: (_target, key) => key }) };
  const quota = { accountId: "account-a", creditsReady: true, studioEnabled: true, unlimited: true, credits: { remaining: 1000 }, videoMaxDurationSeconds: 30,
    ...(options.profileLogo?{imageBranding:{hasProfileLogo:true,companyName:"Atelier"}}:{}) };
  type RecoveredResult = { item: { id: string; media_type: "video" | "image" }; format: MediaGenerationRequest["format"]; recovered: true };
  let failGenerationForRecovery = false; let recoveryFailure = false;
  const recoveredResult: RecoveredResult = { item: { id: "recovered-paid-result", media_type: kind }, format: kind === "video" ? "story" : "square", recovered: true };
  const hook = { quota, quotaLoading: false, busy: false, progress: 0, error: "", result: null as RecoveredResult | null, canRecover: false, recovering: false, canPauseRecovery: false,
    recoveryContext: null as { kind: "video" | "image"; format: MediaGenerationRequest["format"] } | null,
    loadQuota() {},
    pauseRecovery() { if (!hook.canPauseRecovery) return false; hook.busy = false; hook.recovering = false; hook.canPauseRecovery = false; hook.canRecover = true; return true; },
    generate: async (request: MediaGenerationRequest): Promise<void> => {
      requests.push(request);
      if (options.generationError) throw options.generationError;
      if (failGenerationForRecovery) { failGenerationForRecovery = false; hook.canRecover = true; hook.recoveryContext = { kind, format: request.format }; throw new Error("A paid generation needs recovery"); }
    },
    retryRecovery: async (): Promise<RecoveredResult> => {
      if (recoveryFailure) throw new Error("Recovery is temporarily unavailable");
      hook.canRecover = false; hook.recoveryContext = null; hook.result = recoveredResult; return recoveredResult;
    },
    cancelRecovery: async (): Promise<null> => {
      if (recoveryFailure) throw new Error("Abandon is temporarily unavailable");
      hook.canRecover = false; hook.recoveryContext = null; return null;
    },
  };
  const preference = { videoEngine: initialEngine, imageEngine: "openai" as models.AiMediaImageEngine, videoResolution: models.getAiMediaVideoModel(initialEngine).defaultResolution, update(patch: Props) { Object.assign(preference, patch); } };
  const preferenceKey = "inrcy:media-engines:v1:account-a";
  const storedPreferences = new Map([[preferenceKey, JSON.stringify({ videoEngine: initialEngine, imageEngine: preference.imageEngine, videoResolution: preference.videoResolution })]]);
  const localStorage = { getItem: (key: string) => storedPreferences.get(key) ?? null, setItem: (key: string, value: string) => { storedPreferences.set(key, value); } };
  const interfaces = new Map<string, Props>(), nativeEntries = new Map<string, NativeEntry>();
  const modules = new Map<string, unknown>([
    ["@/lib/userFacingErrors", userFacingErrorsFixture],
    ["@/lib/aiMediaGenerationPublicErrorI18n", aiMediaPublicErrorsFixture],
    ["@/lib/studioReferenceMemoryClient", studioReferenceMemoryFixture], ["@/lib/mediaLibraryUploadClient", studioReferenceLibraryUploadFixture],
    ["../_hooks/useInrAssistantLocalInterface", { useInrAssistantLocalInterface(id: string, snapshot: Props, handlers: NativeEntry["handlers"], enabled = true, locked = false) { interfaces.set(id, snapshot); nativeEntries.set(id, { snapshot, handlers, enabled, locked }); } }],
    ["@/lib/inrAssistantStudioFormSelection", studioForm],
    ["@/lib/browserPopover", browserPopover], ["@/lib/inrcyTooltip", tooltipPosition],
    ["react", react], ["react/jsx-runtime", { jsx, jsxs: jsx }],
    ["react-dom", { createPortal: (content: Element) => content }],
    ["next-intl", { useLocale: () => options.locale || "fr-FR", useTranslations: () => (key: string, values?: Record<string, string | number>) => {
      if (key.startsWith("ai_generator_video_") || key === "ai_generator_choose_engine" || key === "ai_generator_duration_estimated" || key === "ai_generator_avatar_duration_advisory" || key === "ai_generator_model_reference_duration_available" || key === "ai_generator_character_voice_engine_required" || key === "ai_generator_character_voice_kling_reference_limits") return (frenchMessages[key] || key).replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name] ?? `{${name}}`));
      if (key === "ai_generator_final_authorization_images_label" || key === "ai_generator_final_authorization_voices_label" || key.startsWith("ai_generator_heygen_scene_") || key.startsWith("ai_generator_heygen_required_characters_")) return frenchMessages[key].replace(/\{(\w+)\}/g,(_,name:string)=>String(values?.[name]??`{${name}}`));
      if (key === "ai_generator_final_authorization_short" || key === "ai_generator_final_authorization_details") return frenchMessages[key];
      return values?.credits ? `${key} ${values.credits}` : key;
    } }],
    ["@/app/dashboard/_hooks/useMediaGeneration", { __esModule: true, default: () => hook, MediaGenerationAccountChangedError: class extends Error {}, MediaGenerationCancelledError: class extends Error {} }],
    ["@/lib/multicompte/constants", { ACTIVE_INRCY_ACCOUNT_EVENT: "account-change" }],
    ["@/lib/aiMediaGenerationContracts", contracts], ["@/lib/aiMediaNarrationVoices", narration], ["@/lib/mediaRules", rules],
    ["@/lib/aiMediaVideoSpeechBudget", speechBudget],
    ["@/lib/aiMediaModelCatalog", models], ["@/lib/aiMediaVideoTimeline", timeline], ["@/lib/aiMediaVideoClientOptions", videoOptions],
    ["@/lib/aiMediaImageLogoPolicy", imageLogoPolicy], ["@/lib/aiMediaHeygenRoute", heygenRoute],
    ["@/lib/aiMediaCharacterVoices", voiceRules], ["@/lib/inrAssistantLocalInterface", localInterface], ["@/lib/mediaExactDialogueEditor",exactEditor], ["@/lib/inrAssistantStudioExactDialogue",exactSelection], ["@/lib/aiMediaCharacterVoiceClient", { ...voiceClient, deleteCharacterVoiceSample: async (value: voiceRules.AiMediaCharacterVoiceSample | undefined) => { if (value) deleted.push(value.path); } }],
    ["@/lib/mediaSoundtrackSelection", soundtracks],
    ["@/lib/aiMediaCharacterVoiceRecorderClient", { beginCharacterVoiceRecording() { assert.fail("These tests never activate a microphone"); }, CharacterVoiceRecorderUnavailableError: class extends Error {} }],
    ["@/lib/mediaGenerationReferenceClient", { prepareMediaGenerationImageReference: async (file: File) => ({ name: file.name, data: options.preparedPhotoData ?? Buffer.from("synthetic-photo").toString("base64"), mimeType: "image/png" }) }],
    ["@/lib/aiMediaModelRecommendation", { recommendAiMediaModel: () => null }],
    ["../_hooks/useMediaEnginePreference", { __esModule: true, default: () => preference }],
    ["../_hooks/usePaidMediaAction", { __esModule: true, default: () => ({ paidActionsLocked: false, subscriptionLabel: "Mon abonnement", subscriptionMessage: "Abonnement requis", openSubscription() { assert.fail("Subscribed fixture must not open subscription"); } }) }],
    ["../_hooks/useMediaCreditQuote", { __esModule: true, default: (input: Props, _quota: unknown, enabled: boolean) => { quoteInputs.push({ ...input, enabled }); const quote = options.realEnginePreference && enabled ? quoteAiMediaCredits(input as AiMediaCreditsQuoteInput) : { totalCredits: 88 }; return { ready: true, insufficient: false, authorization: { expectedCredits: quote.totalCredits }, quote }; } }],
    ["./MediaGenerationCreationWorkspace", { __esModule: true, default: "preview", MediaGenerationSettingsTabs: "settings-tabs" }],
  ]);
  for (const name of ["./MediaLibraryPickerModal", "./MediaSubjectVoiceButton", "./MediaPromptHelp", "./MediaBusinessDnaHelp", "./MediaQuotaSummary", "./MediaCharacterVoiceLibraryPicker"]) modules.set(name, { __esModule: true, default: name });
  class FakeElement { isConnected = true; focus() { document.activeElement = this; } click() {} pause() {} showModal() {} close() {} querySelector() { return null; } getBoundingClientRect() { return { left: 0, top: 0, right: 560, bottom: 560 }; } }
  const document = { body: {}, activeElement: null as FakeElement | null };
  const commitRefs = (child: Element) => { for (const node of elements(child)) if (typeof node.type === "string" && node.props.ref && typeof node.props.ref === "object") { const ref = node.props.ref as { current: unknown }; ref.current ||= new FakeElement(); } };
  const browser = { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), addEventListener(name: string, callback: () => void) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name)!.add(callback); }, removeEventListener(name: string, callback: () => void) { listeners.get(name)?.delete(callback); }, requestAnimationFrame() { return 1; }, setTimeout, clearTimeout, setInterval, clearInterval };
  let musicCatalogueMode: "ready" | "error" = "ready", musicCatalogueCalls = 0, musicPauses = 0, musicPlaybackDeferred = false;
  let finishMusicPlayback: (() => void) | undefined, musicAudioRef: { current: unknown } | undefined;
  const musicPlays: string[] = [];
  const musicTracks = ["piano-serein", "guitare-solaire"].map(id => ({ id, label: id, description: "Extrait local de test", durationSeconds: 24, audioPreview: `/api/booster/soundtracks/${id}/preview?v=24` }));
  class MusicAudio extends EventTarget {
    paused = true;
    src = "";
    currentTime = 0;
    duration = NaN;
    seeking = false;
    loop = false;
    pause() { musicPauses++; this.paused = true; }
    removeAttribute(name: string) { assert.equal(name, "src"); this.src = ""; }
    load() { this.currentTime = 0; this.duration = NaN; }
    play() {
      const track = musicTracks.find(track => track.audioPreview === this.src);
      assert.ok(track, "Only a catalogue preview can be played");
      this.duration = track.durationSeconds;
      this.dispatchEvent(new Event("loadedmetadata"));
      this.paused = false;
      musicPlays.push(this.src);
      return musicPlaybackDeferred ? new Promise<void>(resolve => { finishMusicPlayback = resolve; }) : Promise.resolve();
    }
  }
  const musicAudio = new MusicAudio();
  const fetch = async (_url: string, init: RequestInit = {}) => {
    if (_url === "/api/booster/soundtracks") { musicCatalogueCalls++; assert.equal(init.credentials, "same-origin"); return musicCatalogueMode === "error" ? Response.json({}, { status: 503 }) : Response.json({ ok: true, soundtracks: musicTracks }); }
    uploads.push(init.body as FormData);
    if (deferUpload) await new Promise<void>((resolve) => { uploadReply = resolve; });
    if (voiceUploadError) return Response.json({ ok: false, message: "Le vocal n’a pas pu être importé." }, { status: 503 });
    const uploadNumber = uploads.length;
    const uploadedSample = uploadNumber === 1 ? sample : {
      ...sample,
      path: sample.path.replace(/000000000001\.wav$/, `${String(uploadNumber).padStart(12, "0")}.wav`),
      name: `voix-${uploadNumber}.wav`,
    };
    if (options.durableVoiceSamples) uploadedSample.libraryMediaId = `11111111-1111-4111-8111-${String(uploadNumber).padStart(12, "0")}`;
    uploadedSamples.push(uploadedSample);
    return Response.json({ ok: true, sample: uploadedSample });
  };
  function load(file: string) {
    const output = ts.transpileModule(read(file), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    const record = { exports: {} as { default: (props: Props) => Element } };
    new Function("module", "exports", "require", "window", "fetch", "localStorage", "document", "HTMLElement", "ResizeObserver", output)(record, record.exports, (id: string) => { if (id === "@/lib/studioInspirationImagePolicy") return inspirationImagePolicy; if (id.endsWith(".module.css")) return css; assert.ok(modules.has(id), `Unexpected actual Free dependency ${id}`); return modules.get(id); }, browser, fetch, localStorage, document, FakeElement, class { observe() {} disconnect() {} });
    return record.exports;
  }
  const voice = load("app/dashboard/_components/MediaCharacterVoiceInput.tsx"); modules.set("./MediaCharacterVoiceInput", { __esModule: true, ...voice });
  modules.set("./SoundtrackExplorer", { __esModule: true, ...load("app/dashboard/_components/SoundtrackExplorer.tsx") });
  const music = load("app/dashboard/_components/StudioMusicLibrary.tsx"); modules.set("./StudioMusicLibrary", { __esModule: true, ...music });
  const exact = load("app/dashboard/_components/StudioExactDialogueEditor.tsx"); modules.set("./StudioExactDialogueEditor", { __esModule:true,...exact });
  const compatiblePopover = load("app/dashboard/_components/CompatiblePopover.tsx"); modules.set("./CompatiblePopover", { __esModule: true, ...compatiblePopover });
  const warning = load("app/dashboard/_components/MediaGenerationWarning.tsx"); modules.set("./MediaGenerationWarning", { __esModule: true, ...warning });
  const controls = load("app/dashboard/_components/MediaEngineCreditControls.tsx"); modules.set("./MediaEngineCreditControls", { __esModule: true, ...controls });
  if (options.realEnginePreference) modules.set("../_hooks/useMediaEnginePreference", { __esModule: true, ...load("app/dashboard/_hooks/useMediaEnginePreference.ts") });
  const free = load("app/dashboard/_components/MediaFreeGenerator.tsx");
  let workingPanel: Props | null = null;
  const props = { source: options.source || "studio", acceptMode: "library", mediaType: kind, initialPrompt: options.initialPrompt ?? "Le personnage présente son métier avec sa voix.", initialWorkingPanel: options.initialWorkingPanel,
    onWorkingPanelChange(_kind: string, panel: Props | null) { workingPanel = panel; }, onAccepted() {} };
  const render = () => {
    let count = 0;
    do { assert.ok(++count < 20); slots = parentSlots; cursor = 0; dirty = false; tree = free.default(props); if (kind === "video") { renderPool(); renderExact(); } for (const effect of effects.splice(0)) effect(); } while (dirty);
    return tree;
  };
  const renderChild = (id: string, component: { default: (props: Props) => Element }, input: Props, commit?: (child: Element) => void) => {
    slots = childSlots.get(id) || []; childSlots.set(id, slots); cursor = 0;
    const child = component.default(input); commit?.(child); for (const effect of effects.splice(0)) effect(); slots = parentSlots;
    return child;
  };
  const currentVideoDialog = () => elements(tree).find(node => typeof node.type === "function" && node.type.name === "MediaSettingsDialog");
  const closeSettings = () => { const dialog = currentVideoDialog(); if (dialog) { assert.equal(dialog.props.closeBlocked, false); (dialog.props.onClose as () => void)(); render(); } };
  const openSettings = (name: "images" | "audio" | "script") => {
    if (name === "audio" || name === "script") {
      assert.equal(kind, "video", "image creation has no voice settings");
      const tabName = name === "script" ? "script" : "voices";
      if (currentVideoDialog()?.props.kind !== "audio") {
        closeSettings();
        const button = find(tree, node => node.props[name === "script" ? "data-video-script-button" : "data-video-audio-button"] !== undefined);
        assert.equal(button.props.disabled, false); (button.props.onClick as () => void)(); render();
      }
      assert.equal(currentVideoDialog()?.props.kind, "audio", "both launchers open the same settings dialog");
      const tab = find(tree, node => node.props["data-media-speech-tab"] === tabName);
      if (!tab.props["aria-selected"]) { assert.equal(tab.props.disabled, false); (tab.props.onClick as () => void)(); render(); }
      assert.equal(find(tree, node => node.props["data-media-speech-tab"] === tabName).props["aria-selected"], true);
      return;
    }
    if (currentVideoDialog()?.props.kind === name) return;
    assert.ok(kind === "video" || name === "images", "image creation has no audio dialog");
    closeSettings();
    const button = find(tree, node => node.props["data-media-role-add"] === "inspiration");
    assert.equal(button.props.disabled, false); (button.props.onClick as () => void)(); render();
    assert.equal(currentVideoDialog()?.props.kind, name, "the real native launcher opens the requested settings dialog");
  };
  const chooseImportedCharacterGender = () => {
    if (options.chooseCharacterGender === false || kind !== "video") return;
    closeSettings();
    if (!(interfaces.get("studio_free_form")?.voiceReferences as unknown[] | undefined)?.length) return;
    openSettings("audio");
    for (const control of elements(tree).filter(node => node.type === "select" && node.props["data-character-ai-gender"] !== undefined && node.props["data-character-ai-gender"] !== "narration" && !node.props.value)) {
      assert.equal(control.props.disabled, false);
      (control.props.onChange as (event: unknown) => void)({ target: { value: "female" } }); render();
    }
    closeSettings();
  };
  const cards = () => {
    if (nativeEntries.get("studio_voice_pool")?.snapshot.open) closePool();
    let rendered = elements(tree).filter(node => node.props["data-reference-id"]);
    if (rendered.length) return rendered;
    closeSettings();
    const thumbnail = elements(tree).find(node => node.props["data-media-reference-open"] !== undefined);
    if (!thumbnail) return [];
    assert.equal(thumbnail.props.disabled, false); (thumbnail.props.onClick as () => void)(); render();
    rendered = elements(tree).filter(node => node.props["data-reference-id"]);
    return rendered;
  };
  let poolTree: Element | null = null, voiceTree: Element | null = null, exactTree: Element | null = null;
  let lastExactEntry: NativeEntry | undefined;
  let selectedVoiceInput = "narration";
  const voiceTrees = new Map<string, Element>();
  const unmountChild = (key: string) => { const bank = childSlots.get(key); if (!bank) return; for (const slot of bank) slot.cleanup?.(); childSlots.delete(key); };
  const renderExact=()=>{
    const node=elements(tree).find(item=>item.type===exact.default);
    if(node){exactTree=renderChild('exact',exact,node.props,commitRefs);lastExactEntry=nativeEntries.get('studio_exact_dialogue');}
    else {exactTree=null;if(lastExactEntry)lastExactEntry={...lastExactEntry,snapshot:{...lastExactEntry.snapshot,open:false},enabled:false};unmountChild('exact');nativeEntries.delete('studio_exact_dialogue');}
  };
  const closeExact=()=>{if(!exactTree)return;const dialog=elements(exactTree).find(node=>node.type==='dialog');if(!dialog){closeSettings();return;}(dialog.props.onCancel as(event:unknown)=>void)({preventDefault(){},stopPropagation(){}});render();};
  const openExact=()=>{openSettings('script');if(!exactTree){const menu=find(tree,node=>node.type==='select'&&String(node.props.id).endsWith('-spoken-script-mode'));assert.equal(menu.props.disabled,false);(menu.props.onChange as(event:unknown)=>void)({target:{value:'exact'}});render();}assert.ok(exactTree);if(nativeEntries.get('studio_exact_dialogue')?.snapshot.open)return;const button=elements(exactTree).find(node=>node.props['data-exact-dialogue-settings']!==undefined);if(button){assert.equal(button.props.disabled,false);(button.props.onClick as()=>void)();render();}};
  const setExactSpeaker=(index:number,value:string)=>{openExact();const select=elements(exactTree).filter(node=>node.type==='select')[index];assert.ok(select);assert.equal(select.props.disabled,false);(select.props.onChange as(event:unknown)=>void)({target:{value}});render();};
  const renderPool = () => {
    const mounted = new Set<string>();voiceTrees.clear();
    for (const child of elements(tree).filter(item=>item.type===voice.default)) {
      const wrapper=elements(tree).find(item=>item.props["data-character-voice-sample"]!==undefined&&elements(item).includes(child));
      const referenceId=wrapper?String(wrapper.props["data-character-voice-sample"]):"narration";
      const key=`direct-voice:${referenceId}`;mounted.add(key);
      voiceTrees.set(referenceId,renderChild(key,voice,child.props,commitRefs));
    }
    for(const key of [...childSlots.keys()].filter(key=>key.startsWith("direct-voice:")&&!mounted.has(key)))unmountChild(key);
    voiceTree=voiceTrees.get(selectedVoiceInput)??voiceTrees.get("narration")??null;
    poolTree=null;nativeEntries.delete("studio_voice_pool");return voiceTree;
  };
  const closePool = () => { const dialog = elements(poolTree).find(node => node.type === "dialog"); if(!dialog){closeSettings();return;}(dialog.props.onCancel as (event: unknown) => void)({ preventDefault() {}, stopPropagation() {} }); render(); };
  const selectVoicePerson = (referenceId: string) => {
    if (nativeEntries.get("studio_voice_pool")?.snapshot.open) closePool();
    openSettings("audio");
    const select = nativeEntries.get("studio_free_form")!.handlers.select;
    select.invoke(JSON.stringify({ field: "voiceReferenceId", value: referenceId })); render();
    openSettings("audio");
  };
  const chooseCharacterVoice = (referenceId: string, mode: "ai" | "provided") => {
    openSettings("audio");const select=find(tree,node=>node.type==="select"&&node.props["data-character-voice-mode"]===referenceId);
    assert.equal(select.props.disabled,false);(select.props.onChange as(event:unknown)=>void)({target:{value:mode}});render();
  };
  const chooseMainVoice = (mode: "ai" | "provided") => {
    openSettings("audio");const select=elements(tree).find(node=>node.type==="select"&&String(node.props.id).endsWith("-video-voice-mode"));
    if(select){assert.equal(select.props.disabled,false);(select.props.onChange as(event:unknown)=>void)({target:{value:mode}});render();return;}
    // Historical scenarios explicitly choose the same option on every person;
    // the product no longer exposes or simulates a global character source.
    const ids=elements(tree).filter(node=>node.type==="select"&&node.props["data-character-voice-mode"]!==undefined&&!node.props.disabled).map(node=>String(node.props["data-character-voice-mode"]));
    for(const id of ids)chooseCharacterVoice(id,mode);
  };
  const beginPoolImport = () => {
    openSettings("audio");render();assert.ok(voiceTree,"the selected real-source row mounts its own native vocal input");
  };
  const renderVoice = (index: number) => {
    const referenceId = String(cards()[index].props["data-reference-id"]);
    selectVoicePerson(referenceId);
    chooseCharacterVoice(referenceId,"provided");
    selectedVoiceInput=referenceId;render();const child=voiceTrees.get(referenceId);assert.ok(child);return child;
  };
  const flush = async () => { for (let at = 0; at < 5; at++) { await new Promise((resolve) => setImmediate(resolve)); render(); } };
  const authorizationDialog = () => elements(tree).find(node => node.props["data-media-generation-authorization"] !== undefined);
  const confirmAuthorization = async () => {
    const confirm=find(tree,node=>node.props["data-media-authorization-confirm"]!==undefined);
    assert.equal(confirm.props.disabled,false);(confirm.props.onClick as()=>void)();await flush();
  };
  const confirmRequestedAuthorization = async () => {
    if(!generationAuthorizationIntent||!authorizationDialog())return;
    generationAuthorizationIntent=false;await confirmAuthorization();
  };
  const renderMusic = () => {
    const node = find(tree, item => item.type === music.default);
    return renderChild("music", music, node.props, child => {
      const audio = elements(child).find(item => item.type === "audio");
      if (audio) { musicAudioRef = audio.props.ref as { current: unknown }; musicAudioRef.current = musicAudio; }
      else if (musicAudioRef) musicAudioRef.current = null;
    });
  };
  const flushMusic = async () => { for (let at = 0; at < 5; at++) { await new Promise(resolve => setImmediate(resolve)); render(); renderMusic(); } };
  const beginReferenceAddition = (role: string) => {
    if (nativeEntries.get("studio_voice_pool")?.snapshot.open) closePool();
    closeSettings(); const launcher = find(tree, node => node.props["data-media-role-add"] === role);
    assert.equal(launcher.props.disabled, false); (launcher.props.onClick as () => void)(); render();
    assert.equal(interfaces.get("studio_media_images")?.pendingReferenceRole, role, "the native role launcher captures the import role");
    assert.equal(elements(tree).some(node => node.props["data-reference-add-role"] !== undefined), false, "adding from a role icon does not ask for the role a second time");
  };
  const selectReferenceFiles = async (files: File[]) => {
    const input = find(tree, node => node.type === "input" && node.props.type === "file");
    (input.props.onClick as (() => void) | undefined)?.();
    (input.props.onChange as (event: unknown) => void)({ currentTarget: { files, value: "" }, target: { files, value: "" } });
    await flush();
  };
  render();
  return { cards, tree: () => tree, requests, quoteInputs, deleted, uploads, uploadedSamples, sample, render, flush,
    renderMusic, flushMusic, musicTracks, musicPlays, musicAudio,
    musicNative() { renderMusic(); return nativeEntries.get("studio_video_music")!; },
    musicReads: () => musicCatalogueCalls, musicPauseCount: () => musicPauses,
    setMusicCatalogue(mode: "ready" | "error") { musicCatalogueMode = mode; },
    setMusicLocked(locked: boolean) { hook.busy = locked; render(); renderMusic(); },
    changeMusicAccount(id: string) { quota.accountId = id; for (const callback of [...listeners.get("account-change") || []]) callback(); render(); renderMusic(); },
    deferMusicPlay() { musicPlaybackDeferred = true; }, finishMusicPlay() { finishMusicPlayback?.(); musicPlaybackDeferred = false; },
    mountedInterfaces: () => [...nativeEntries.keys()], workingPanel: () => workingPanel,
    storedEnginePreference: () => JSON.parse(localStorage.getItem(preferenceKey) || "null") as Props,
    renderVoice, poolTree: () => poolTree, voiceTree: () => voiceTree, closePool, exactTree:()=>exactTree,openExact,closeExact,setExactSpeaker,
    setExactCharacter(index:number,characterIndex:number) {openExact();const snapshot=nativeEntries.get('studio_exact_dialogue')!.snapshot;const character=(snapshot.characters as Array<{id:string,characterIndex:number}>).find(item=>item.characterIndex===characterIndex);assert.ok(character);setExactSpeaker(index,`character:${character.id}`);},
    addExactRow() {openExact();const button=find(exactTree,node=>node.props['data-exact-dialogue-add']!==undefined);assert.equal(button.props.disabled,false);(button.props.onClick as()=>void)();render();},
    setExactText(index:number,value:string) {openExact();const input=elements(exactTree).filter(node=>node.type==='textarea')[index];assert.ok(input);(input.props.onChange as(event:unknown)=>void)({target:{value}});render();},
    exactNative:()=>{const entry=nativeEntries.get('studio_exact_dialogue')??lastExactEntry;assert.ok(entry);return entry;},
    voiceProfiles: () => (interfaces.get("studio_video_audio")?.profiles??[]) as Array<{id:string;target:"narration"|{characterId:string}|null;gender:string}>,
    formNative: () => nativeEntries.get("studio_free_form")!,
    audioNative: () => nativeEntries.get("studio_video_audio")!,
    setVoiceUploadError(value: boolean) { voiceUploadError = value; },
    beginVocalImport() { selectedVoiceInput="narration";chooseMainVoice("provided");beginPoolImport(); },
    async selectVocalFile(file: File) { const input = find(voiceTree, node => node.type === "input" && node.props.type === "file"); (input.props.onChange as (event: unknown) => void)({ currentTarget: { files: [file], value: "" } }); await flush(); },
    setLocked(locked: boolean) { hook.busy = locked; render(); },
    setQuotaAccess(patch: Partial<typeof quota>) { Object.assign(quota, patch); render(); },
    removePoolVocal() { const remove = find(voiceTree, node => node.type === "button" && node.props["aria-label"] === "ai_generator_character_voice_remove"); assert.equal(remove.props.disabled, false); (remove.props.onClick as () => void)(); render(); },
    async importNarrator() {selectedVoiceInput="narration";chooseMainVoice("provided");beginPoolImport();const button=find(voiceTree,node=>node.type==="button"&&node.props.children==="ai_generator_character_voice_import");assert.equal(button.props.disabled,false);(button.props.onClick as()=>void)();const input = find(voiceTree, node => node.type === "input" && node.props.type === "file"); (input.props.onChange as (event: unknown) => void)({ currentTarget: { files: [new File(["wav-voice"], "narration.wav", { type: "audio/wav" })], value: "" } }); await flush();},
    narrationConsent(checked = true) {openSettings("audio");const label=find(tree,node=>node.type==="label"&&text(node).includes("ai_generator_narration_voice_consent"));const input=find(label,node=>node.type==="input"&&node.props.type==="checkbox");(input.props.onChange as(event:unknown)=>void)({target:{checked}});render();},
    renderEngines() { const node = find(tree, (item) => item.type === controls.default); return renderChild("engines", controls, node.props); },
    warningTrees() {
      const engineNode = elements(tree).find(node => node.type === controls.default);
      const quoteNode = elements(tree).find(node => typeof node.type === "function" && node.type.name === "MediaCreditQuoteSummary");
      const children = [tree, engineNode ? renderChild("engines", controls, engineNode.props) : null,
        quoteNode ? renderChild("credit-summary", { default: quoteNode.type as (props: Props) => Element }, quoteNode.props) : null];
      return children.flatMap(elements).filter(node => node.type === warning.default)
        .map(node => renderChild(`warning:${node.props.target}`, warning, node.props));
    },
    renderEngineInfo() { const node = find(tree, (item) => item.type === controls.default); let child = renderChild("engines", controls, node.props); (find(child, (item) => item.type === "button" && item.props["aria-haspopup"] === "dialog").props.onClick as () => void)(); child = renderChild("engines", controls, node.props); const info = find(child, (item) => typeof item.type === "function" && item.type.name === "MediaEngineInfoModal"); return renderChild("engine-info", { default: info.type as (props: Props) => Element }, info.props); },
    selectEngine(engine: models.AiMediaVideoEngine, resolution?: models.AiMediaVideoResolution) { const node = find(tree, (item) => item.type === controls.default); const child = renderChild("engines", controls, node.props); const menu = find(child, (item) => item.type === "select" && String(item.props.id).endsWith("-engine")); const effectiveResolution=resolution ?? (engine === "heygen-avatar" ? "720p" : models.getAiMediaVideoModelForCharacterVoice(engine,false).defaultResolution); (menu.props.onChange as (event: unknown) => void)({ target: { value: `${engine}:${effectiveResolution}${engine === "heygen-avatar" ? ":cinematic" : ""}` } }); render(); },
    selectHeygenMode(mode:"cinematic"|"presenter") { const node=find(tree,item=>item.type===controls.default);const child=renderChild("engines",controls,node.props);const menu=find(child,item=>item.type === "select" && String(item.props.id).endsWith("-engine"));const value=`heygen-avatar:720p${mode === "cinematic" ? ":cinematic" : ""}`;const option=find(menu,item=>item.type==="option"&&item.props.value===value);assert.equal(Boolean(option.props.disabled),false,"the requested variant must be selectable");(menu.props.onChange as (event:unknown)=>void)({target:{value}});render(); },
    selectImageEngine(engine: models.AiMediaImageEngine) { const node = find(tree, (item) => item.type === controls.default); const child = renderChild("engines", controls, node.props); const menu = find(child, (item) => item.type === "select" && String(item.props.id).endsWith("-engine")); (menu.props.onChange as (event: unknown) => void)({ target: { value: engine } }); render(); },
    changePreferredVideoEngine(engine: models.AiMediaVideoEngine) { preference.update({ videoEngine: engine, videoResolution: models.getAiMediaVideoModel(engine).defaultResolution }); render(); },
    changePreferredImageEngine(engine: models.AiMediaImageEngine) { preference.update({ imageEngine: engine }); render(); },
    openAudioSettings: () => openSettings("audio"), openScriptSettings: () => openSettings("script"), closeSettings,
    beginReferenceAddition, selectReferenceFiles,
    async addPhoto(name = "personnage.png", role = "inspiration") { beginReferenceAddition(role); await selectReferenceFiles([new File(["synthetic-photo"], name, { type: "image/png" })]); assert.equal(currentVideoDialog(), undefined, "only a successful import closes the add chooser"); chooseImportedCharacterGender(); },
    criteria(index: number, role: string, usage: string) { const menu = find(cards()[index], node => node.type === "select"); (menu.props.onChange as (event: unknown) => void)({ target: { value: role } }); render(); const toggle = find(cards()[index], node => node.props["data-reference-inspiration-toggle"] !== undefined); if (toggle.props["aria-pressed"] !== (usage === "inspiration")) (toggle.props.onClick as () => void)(); render(); chooseImportedCharacterGender(); },
    chooseVoice(index: number, mode: "ai" | "provided") { const id = String(cards()[index].props["data-reference-id"]); selectVoicePerson(id);chooseCharacterVoice(id,mode); },
    chooseMainVoice,
    voiceSnapshot: () => interfaces.get("studio_free_form") as Props & { voiceReferences: Array<{ id: string; name: string; voiceMode: string; referenceIndex: number }>; voiceMode: string; spokenScriptOpen: boolean; spokenScript: string },
    selectVoicePerson,
    async uploadVoice(index: number) { const child = renderVoice(index); const button = find(child, node => node.type === "button" && node.props.children === "ai_generator_character_voice_import"); assert.equal(button.props.disabled, false, "import requires a visible enabled source action"); (button.props.onClick as () => void)(); const input = find(child, (node) => node.type === "input" && node.props.type === "file"); (input.props.onChange as (event: unknown) => void)({ currentTarget: { files: [new File(["wav-voice"], "vocal.wav", { type: "audio/wav" })], value: "" } }); await flush(); },
    // Test interaction intent is consumed only by clicking the real confirmation.
    consent(checked = true) { generationAuthorizationIntent=checked; },
    regenerationConsent(checked: boolean) { generationAuthorizationIntent=checked; },
    authorizationDialog, confirmAuthorization,
    async cancelAuthorization() {const cancel=find(tree,node=>node.props["data-media-authorization-cancel"]!==undefined);assert.equal(cancel.props.disabled,false);(cancel.props.onClick as()=>void)();await flush();},
    authorizationConfirmation() {return find(tree,node=>node.props["data-media-authorization-confirm"]!==undefined).props.onClick as()=>void;},
    failNextGenerationForRecovery() { failGenerationForRecovery = true; },
    beginRecoveryChecking() { hook.busy = true; hook.recovering = true; hook.canRecover = true; hook.canPauseRecovery = true; hook.recoveryContext = { kind, format: "story" }; render(); },
    pauseRecoveryChecking() { (find(tree, node => node.type === "preview").props.handlePauseRecovery as () => void)(); render(); },
    clearRecoveryState() { hook.busy = false; hook.recovering = false; hook.canRecover = false; hook.canPauseRecovery = false; hook.recoveryContext = null; render(); },
    setRecoveryFailure(value: boolean) { recoveryFailure = value; },
    editRecovered() { (find(tree, (node) => node.type === "preview").props.handleEditCriteria as () => void)(); render(); },
    async abandonRecovery() { (find(tree, (node) => node.type === "preview").props.handleConfirmGenerationStop as () => void)(); await flush(); },
    removePhoto(index: number) { (find(cards()[index], (node) => node.type === "button").props.onClick as () => void)(); render(); },
    setSound(value: string) {
      openSettings("script");
      const silent=find(tree,node=>node.props["data-media-silent"]!==undefined);
      if(Boolean(silent.props.checked)!==(value==="silent")){(silent.props.onChange as(event:unknown)=>void)({target:{checked:value==="silent"}});render();}
      openSettings("audio");
      const narrator=elements(tree).find(node=>node.type==="select"&&String(node.props.id).endsWith("-video-voice-mode"));
      const hasCharacters=Boolean((interfaces.get("studio_free_form")?.voiceReferences as unknown[] | undefined)?.length);
      const next=value==="voiceover"&&narrator?.props.value==="off"?"ai":value==="characters"&&hasCharacters?"off":null;
      if(next&&narrator&&narrator.props.value!==next){assert.equal(narrator.props.disabled,false);(narrator.props.onChange as(event:unknown)=>void)({target:{value:next}});render();}
      openSettings("script");
    },
    enterPrompt(value: string) { const input = find(tree, (node) => node.type === "textarea" && String(node.props.id).endsWith("-prompt")); (input.props.onChange as (event: unknown) => void)({ target: { value } }); render(); },
    setDuration(seconds: number, mode: "single" | "multi" = "single") { const node = find(tree, (item) => item.type === controls.default); (node.props.onDurationSceneChange as (seconds: number, mode: string) => void)(seconds, mode); render(); },
    async invokeGenerateCallback() { await (find(tree, node => node.type === "preview").props.handleGenerate as () => Promise<void>)(); await flush();await confirmRequestedAuthorization(); },
    async invokeUntrustedGenerate(value: unknown) { await (find(tree,node=>node.type==="preview").props.handleGenerate as (value:unknown)=>Promise<void>)(value);await flush(); },
    addSpeech() {openSettings("script");const menu = find(tree, (node) => node.type === "select" && String(node.props.id).endsWith("-spoken-script-mode")); if (!menu.props.disabled) (menu.props.onChange as (event: unknown) => void)({ target: { value: "exact" } }); render();},
    enterSpeech(value: string) {
      openExact();
      const input = find(exactTree, (node) => node.type === 'textarea'); assert.equal(input.props.disabled, false); (input.props.onChange as (event: unknown) => void)({ target: { value } }); render();
    },
    removeSpeech() {openSettings("script");const menu = find(tree, (node) => node.type === "select" && String(node.props.id).endsWith("-spoken-script-mode")); (menu.props.onChange as (event: unknown) => void)({ target: { value: "automatic" } }); render();},
    setSubtitles(checked: boolean) {openSettings("script");const input = find(tree, (node) => node.props["data-media-subtitles"] !== undefined); if (!input.props.disabled) (input.props.onChange as (event: unknown) => void)({ target: { checked } }); render();},
    async generate() {if(authorizationDialog()){await confirmRequestedAuthorization();return;}if(currentVideoDialog()&&!currentVideoDialog()!.props.closeBlocked)closeSettings();const button = find(tree, (node) => node.props["data-media-primary-action"] !== undefined); if (button.props.disabled) return; (button.props.onClick as () => void)(); await flush();await confirmRequestedAuthorization();},
    deferVoiceUpload() { deferUpload = true; }, finishVoiceUpload() { uploadReply?.(); },
    changeAccount() { for (const callback of [...listeners.get("account-change") || []]) callback(); render(); },
    dispose() { for (const bank of [parentSlots, ...childSlots.values()]) for (const slot of bank) slot.cleanup?.(); },
  };
}

function businessDnaCheckbox(h: ReturnType<typeof harness>) {
  const label = find(h.tree(), node => node.type === "label" && text(node).includes("ai_generator_use_business_dna_label"));
  return find(label, node => node.type === "input" && node.props.type === "checkbox");
}

function assertGenerationWarning(h: ReturnType<typeof harness>, target: string, expected: boolean) {
  const warnings = h.warningTrees();
  const messages = warnings.flatMap(elements).filter(node => node.props["data-generation-warning-target"] === target);
  const triggers = warnings.flatMap(elements).filter(node => node.props["data-generation-warning-trigger"] === target);
  assert.equal(messages.length, expected ? 1 : 0, `${target}: each field owns one warning explanation`);
  assert.equal(triggers.length, expected ? 1 : 0, `${target}: the explanation has one clickable warning triangle`);
  assert.equal(elements(h.tree()).some(node => node.props["data-media-generation-warnings"] !== undefined), false, "blocking criteria never add a footer warning row");
  if (expected) {
    assert.ok(text(messages[0]).trim(), `${target}: the warning explains the missing choice`);
    assert.equal(triggers[0].props.type, "button");
    assert.equal(triggers[0].props["aria-expanded"], false, `${target}: the message starts closed`);
    assert.ok(triggers[0].props["aria-controls"]);
    assert.ok(elements(triggers[0]).some(node => node.props["data-generation-warning-icon"] !== undefined));
  }
}

function assertMissingCharacterGender(h: ReturnType<typeof harness>, ids: string[]) {
  h.openAudioSettings();
  const errors = elements(h.tree()).filter(node => node.props["data-character-ai-gender-error"] !== undefined);
  assert.deepEqual(errors.map(node => node.props["data-character-ai-gender-error"]).sort(), [...ids].sort());
  for (const id of ids) {
    const row = find(h.tree(), node => node.props["data-voice-row"] === id);
    const select = find(row, node => node.props["data-character-ai-gender"] === id);
    const error = find(row, node => node.props["data-character-ai-gender-error"] === id);
    assert.equal(row.props["data-voice-row-invalid"], true);
    assert.equal(select.props.required, true); assert.equal(select.props["aria-invalid"], true);
    assert.ok(String(select.props["aria-describedby"]).split(/\s+/).includes(String(error.props.id)));
    assert.ok(text(error).trim());
  }
  const launcher = find(h.tree(), node => node.props["data-video-audio-button"] !== undefined);
  assert.equal(launcher.props["data-character-ai-gender-count"], ids.length || undefined);
  assert.equal(launcher.props["data-generation-warning-marker"], ids.length ? "voices" : undefined);
  assertGenerationWarning(h, "voices", ids.length > 0);
}

test("the real Free generation catch preserves reviewed QA copy even before the hook error state is rendered", async () => {
  const code = "AI_MEDIA_VIDEO_SPEECH_MISMATCH";
  const failure = aiMediaPublicErrorsFixture.createClientAiMediaGenerationError({ code, error: "PRIVATE_TRANSCRIPT sk_live_hidden" });
  const h = harness("image", "omni", 2, { initialPrompt: "Un jardin au soleil.", generationError: failure });
  await h.generate();
  assert.equal(h.requests.length, 1);
  const preview = find(h.tree(), node => node.type === "preview");
  assert.equal(preview.props.actionError, failure.message);
  assert.doesNotMatch(String(preview.props.actionError), /PRIVATE|sk_live/); h.dispose();
});

test("new Studio image and video creations visibly select business DNA and submit the selected default", async () => {
  for (const kind of ["image", "video"] as const) {
    const h = harness(kind);
    try {
      assert.equal(businessDnaCheckbox(h).props.checked, true);
      assert.equal(h.formNative().snapshot.useBusinessDna, true);
      h.enterPrompt("Une scène de montagne au lever du soleil.");
      for (const blocked of [{ studioEnabled: false }, { creditsReady: false }, { unlimited: false, credits: { remaining: 0 } }]) {
        h.setQuotaAccess(blocked);
        assertGenerationWarning(h, "credits", true);
        assert.equal(find(h.tree(), node => node.props["data-media-primary-action"] !== undefined).props.disabled, true);
        await h.invokeGenerateCallback(); assert.equal(h.requests.length, 0, `${kind}: access and quota blockers cannot reach generation`);
        h.setQuotaAccess({ studioEnabled: true, creditsReady: true, unlimited: true, credits: { remaining: 1000 } });
        assertGenerationWarning(h, "credits", false);
      }
      await h.generate();
      assert.equal(h.requests.length, 1);
      assert.equal(h.requests[0].useBusinessDna, true);
    } finally { h.dispose(); }
  }
});

test("an explicit unchecked business DNA choice survives prompt changes, native prefills and recovered draft editing", async () => {
  for (const kind of ["image", "video"] as const) {
    const h = harness(kind);
    try {
      (businessDnaCheckbox(h).props.onChange as (event: unknown) => void)({ target: { checked: false } });
      h.render();
      h.enterPrompt("Une scène de montagne au lever du soleil.");
      h.setLocked(true); h.setLocked(false);
      const entry = h.formNative();
      const encoded = JSON.stringify({ field: "prompt", value: "Une scène libre au bord de la mer." });
      entry.handlers.select.invoke(encoded); h.render();
      assert.equal(entry.handlers.select.matches(h.formNative().snapshot, encoded), true);
      assert.equal(businessDnaCheckbox(h).props.checked, false);
      assert.equal(h.formNative().snapshot.useBusinessDna, false);
      h.failNextGenerationForRecovery();
      await h.generate();
      assert.equal(h.requests.length, 1);
      assert.equal(h.requests[0].useBusinessDna, false);
      await h.generate(); h.editRecovered();
      assert.equal(h.requests.length, 1, "recovery resumes the original request instead of changing its DNA choice");
      assert.equal(businessDnaCheckbox(h).props.checked, false);
      assert.equal(h.formNative().snapshot.useBusinessDna, false);
    } finally { h.dispose(); }
  }
});

test("native Studio prefills preserve the current DNA choice unless that exact checkbox is explicitly selected", () => {
  for (const kind of ["image", "video"] as const) {
    const h = harness(kind);
    try {
      const prefill = JSON.stringify({ field: "prompt", value: "Un paysage sous la neige." });
      h.formNative().handlers.select.invoke(prefill); h.render();
      assert.equal(businessDnaCheckbox(h).props.checked, true, "an unrelated field cannot supply an absent false default");
      const off = JSON.stringify({ field: "useBusinessDna", value: false });
      const select = h.formNative().handlers.select;
      select.invoke(off); h.render();
      assert.equal(select.matches(h.formNative().snapshot, off), true);
      h.formNative().handlers.select.invoke(prefill); h.render();
      assert.equal(businessDnaCheckbox(h).props.checked, false, "an explicit restored/native value remains authoritative");
    } finally { h.dispose(); }
  }
});

test("a new account or a newly mounted creation resets DNA to checked while the current creation keeps its explicit choice", () => {
  for (const kind of ["image", "video"] as const) {
    const h = harness(kind);
    try {
      (businessDnaCheckbox(h).props.onChange as (event: unknown) => void)({ target: { checked: false } }); h.render();
      h.render();
      assert.equal(businessDnaCheckbox(h).props.checked, false);
      const nextCreation = harness(kind);
      try {
        assert.equal(businessDnaCheckbox(nextCreation).props.checked, true);
        assert.equal(businessDnaCheckbox(h).props.checked, false);
      } finally { nextCreation.dispose(); }
      h.changeAccount();
      assert.equal(businessDnaCheckbox(h).props.checked, true);
      assert.equal(h.formNative().snapshot.useBusinessDna, true);
      assert.equal(h.requests.length, 0);
    } finally { h.dispose(); }
  }
});

test("the real Studio music library binds catalogue choices, confirms preview and preserves Auto Off and account scope without generation", async () => {
  const h = harness();
  try {
    const closed = h.musicNative(); closed.handlers.open.invoke(null); await h.flushMusic();
    let entry = h.musicNative(); assert.equal(entry.snapshot.open, true); assert.equal(entry.snapshot.ready, true);
    assert.deepEqual(entry.snapshot.catalogue, h.musicTracks.map(track => track.id));
    assert.equal(h.musicReads(), 1);
    const previewId = h.musicTracks[1].id;
    await entry.handlers.play.invoke(previewId); await h.flushMusic(); entry = h.musicNative();
    assert.equal(entry.snapshot.withMusic, true); assert.equal(entry.snapshot.soundtrackId, null, "previewing an unselected track never changes the default Auto choice");
    assert.equal(entry.snapshot.playingId, previewId); assert.equal(entry.snapshot.playbackActive, true);
    assert.equal(entry.handlers.play.matches(entry.snapshot, previewId), true);
    assert.equal(h.musicPlays.at(-1), h.musicTracks[1].audioPreview);
    entry.handlers.stop.invoke(null); await h.flushMusic(); entry = h.musicNative();
    assert.equal(entry.handlers.stop.matches(entry.snapshot, null), true); assert.equal(h.musicAudio.paused, true);
    const trackId = h.musicTracks[0].id, select = entry.handlers.select;
    select.invoke(trackId); assert.equal(select.matches(entry.snapshot, trackId), false); await h.flushMusic(); entry = h.musicNative();
    assert.equal(select.matches(entry.snapshot, trackId), true); assert.equal(entry.snapshot.soundtrackId, trackId); assert.equal(entry.snapshot.withMusic, true);
    entry.handlers.select.invoke("auto"); await h.flushMusic(); entry = h.musicNative();
    assert.equal(entry.snapshot.withMusic, true); assert.equal(entry.snapshot.soundtrackId, null); assert.equal(entry.handlers.select.matches(entry.snapshot, "auto"), true);
    entry.handlers.select.invoke("off"); await h.flushMusic(); entry = h.musicNative();
    assert.equal(entry.snapshot.withMusic, false); assert.equal(entry.snapshot.soundtrackId, null); assert.equal(entry.handlers.select.matches(entry.snapshot, "off"), true);
    entry.handlers.select.invoke(trackId); await h.flushMusic(); entry = h.musicNative();
    await entry.handlers.play.invoke(null); await h.flushMusic(); assert.equal(h.musicAudio.paused, false);
    const beforeClose = h.musicPauseCount(); h.musicNative().handlers.close.invoke(null); await h.flushMusic(); entry = h.musicNative();
    assert.equal(entry.snapshot.open, false); assert.equal(h.musicAudio.paused, true); assert.equal(h.musicAudio.src, ""); assert.ok(h.musicPauseCount() > beforeClose, "closing pauses the captured audio even after its dialog ref is cleared");
    const old = entry; h.changeMusicAccount("account-b"); await h.flushMusic(); entry = h.musicNative();
    assert.equal(entry.snapshot.scopeKey, "account-b"); assert.equal(entry.snapshot.withMusic, true); assert.equal(entry.snapshot.soundtrackId, null, "another account starts with Auto rather than the previous selected track");
    assert.equal(old.handlers.select.matches(entry.snapshot, trackId), false, "another account cannot acknowledge the previous selection");
    assert.equal(h.mountedInterfaces().some(id => id.startsWith("publication_soundtrack_")), false);
    assert.equal(h.requests.length, 0); assert.equal(h.uploads.length, 0);
  } finally { h.dispose(); }
});

test("Studio music controls reject unavailable tracks and stale playback while locked and retry only the current account catalogue", async () => {
  const h = harness();
  try {
    h.setMusicCatalogue("error"); h.musicNative().handlers.open.invoke(null); await h.flushMusic();
    let entry = h.musicNative(); assert.equal(entry.snapshot.ready, false); assert.throws(() => entry.handlers.select.invoke("unavailable-track"));
    const retry = entry.handlers.retry; h.setMusicCatalogue("ready"); retry.invoke(null); assert.equal(retry.matches(entry.snapshot, null), false);
    await h.flushMusic(); entry = h.musicNative(); assert.equal(entry.snapshot.ready, true); assert.equal(retry.matches(entry.snapshot, null), true); assert.equal(h.musicReads(), 2);
    assert.throws(() => entry.handlers.select.invoke("https://foreign.test/audio.mp3"));
    h.setMusicLocked(true); entry = h.musicNative(); assert.equal(entry.locked, true);
    for (const action of [() => entry.handlers.open.invoke(null), () => entry.handlers.close.invoke(null), () => entry.handlers.select.invoke("off"), () => entry.handlers.play.invoke(h.musicTracks[0].id), () => entry.handlers.retry.invoke(null)]) {
      await assert.rejects(async () => { await action(); });
    }
    h.setMusicLocked(false); entry = h.musicNative(); h.deferMusicPlay();
    const pending = entry.handlers.play.invoke(h.musicTracks[0].id) as Promise<unknown>;
    h.changeMusicAccount("account-c"); h.finishMusicPlay(); await assert.rejects(pending); await h.flushMusic(); entry = h.musicNative();
    assert.equal(entry.snapshot.scopeKey, "account-c"); assert.equal(entry.snapshot.playingId, null); assert.equal(entry.snapshot.playbackActive, false); assert.equal(h.musicAudio.paused, true);
    assert.equal(h.requests.length, 0); assert.equal(h.uploads.length, 0);
  } finally { h.dispose(); }
});


test("the two Voice and Script launchers open the matching tab of one dialog and preserve both drafts", async () => {
  const h = harness("video", "heygen-avatar", 7);
  try {
    assert.equal(elements(h.tree()).filter(node => node.props["data-video-audio-button"] !== undefined).length, 1);
    assert.equal(elements(h.tree()).filter(node => node.props["data-video-script-button"] !== undefined).length, 1);
    h.openScriptSettings();
    const dialogId = find(h.tree(), node => typeof node.type === "function" && node.type.name === "MediaSettingsDialog").props.id;
    assert.equal(find(h.tree(), node => node.type === "select" && String(node.props.id).endsWith("-spoken-script-mode")).props.value, "automatic");
    h.closeSettings(); await h.addPhoto("portrait.png", "character");
    const person = h.voiceSnapshot().voiceReferences[0];
    changeAiVoiceControl(h, "gender", person.id, "male");
    changeAiVoiceControl(h, "variant", person.id, "Orus");
    h.enterSpeech("Bonjour, bienvenue chez nous."); h.setExactCharacter(0, 1);
    for (let count = 0; count < 2; count++) {
      h.openAudioSettings();
      assert.equal(find(h.tree(), node => node.props["data-character-ai-gender"] === person.id).props.value, "male");
      assert.equal(find(h.tree(), node => node.props["data-character-ai-variant"] === person.id).props.value, "Orus");
      h.openScriptSettings();
      assert.equal(find(h.exactTree(), node => node.type === "textarea").props.value, "Bonjour, bienvenue chez nous.");
      const dialogs = elements(h.tree()).filter(node => typeof node.type === "function" && node.type.name === "MediaSettingsDialog");
      assert.equal(dialogs.length, 1); assert.equal(dialogs[0].props.id, dialogId);
      h.closeSettings();
    }
    h.openScriptSettings();
    assert.equal(find(h.exactTree(), node => node.type === "textarea").props.value, "Bonjour, bienvenue chez nous.");
    assert.equal(h.requests.length, 0, "opening tabs never starts generation");
  } finally { h.dispose(); }
  const image = harness("image");
  try { assert.equal(elements(image.tree()).some(node => node.props["data-video-audio-button"] !== undefined || node.props["data-video-script-button"] !== undefined), false); }
  finally { image.dispose(); }
});

test("shared voice and script settings keep individual real and AI sources with ordered dialogue in the actual request", async () => {
  const h=harness("video","kling",7);
  try {
    assert.equal(elements(h.tree()).filter(node=>node.props["data-video-speech-inline"]!==undefined).length,0);
    assert.equal(elements(h.tree()).filter(node=>node.props["data-video-audio-button"]!==undefined).length,1);
    assert.equal(elements(h.tree()).filter(node=>node.props["data-video-script-button"]!==undefined).length,1);
    assert.equal(elements(h.tree()).some(node=>node.type==="select"&&String(node.props.id).endsWith("-video-speech-mode")),false);
    await h.addPhoto("Alice.png","character");await h.addPhoto("Bob.png","character");h.setSound("characters");h.setDuration(16);
    const [alice,bob]=h.voiceSnapshot().voiceReferences;
    h.chooseVoice(0,"provided");await h.uploadVoice(0);
    changeAiVoiceControl(h,"gender",bob.id,"male");changeAiVoiceControl(h,"variant",bob.id,"Orus");
    assert.equal(elements(h.tree()).filter(node=>typeof node.type==="function"&&node.type.name==="MediaSettingsDialog").length,1);
    assert.equal(h.mountedInterfaces().includes("studio_voice_pool"),false);
    assert.equal(elements(h.tree()).some(node=>node.props["data-voice-pool-settings"]!==undefined),false);
    assert.deepEqual(h.voiceSnapshot().voiceReferences.map(reference=>[reference.id,reference.voiceMode]),[[alice.id,"provided"],[bob.id,"ai"]]);
    h.enterSpeech("Bonjour, bienvenue dans notre atelier.");h.setExactCharacter(0,1);
    h.addExactRow();h.setExactText(1,"Découvrez notre travail.");h.setExactCharacter(1,2);
    const expected=[{speaker:"character",characterIndex:1,text:"Bonjour, bienvenue dans notre atelier."},{speaker:"character",characterIndex:2,text:"Découvrez notre travail."}];
    assert.deepEqual(h.quoteInputs.at(-1)!.exactDialogue,expected);
    h.consent();await h.generate();assert.equal(h.requests.length,1);
    const body=realRequestBody(h.requests[0]),photos=body.inspirationImages as Props[];
    assert.equal(photos[0].voiceMode,"provided");assert.equal((photos[0].voiceSample as Props).path,h.sample.path);
    assert.equal(photos[0].aiVoiceGender,undefined);assert.equal(photos[1].voiceMode,"ai");
    assert.equal(photos[1].aiVoiceGender,"male");assert.equal(photos[1].aiVoiceVariant,"Orus");assert.equal(photos[1].voiceSample,undefined);
    assert.deepEqual(body.exactDialogue,expected);assert.equal(body.withNarration,false);
  } finally {h.dispose();}
});


test("replacing one person's real vocal preserves the other source and stable photo assignment", async () => {
  const h=harness("video","wan27",8);
  try {
    await h.addPhoto("Alice.png","character");await h.addPhoto("Bob.png","character");h.setSound("characters");
    await h.uploadVoice(0);await h.uploadVoice(1);
    const before=h.voiceProfiles(),paths=h.uploadedSamples.map(sample=>sample.path);
    h.renderVoice(0);h.removePoolVocal();
    await h.uploadVoice(0);
    assert.equal(h.voiceProfiles().length,2);assert.deepEqual(h.voiceProfiles().map(profile=>JSON.stringify(profile.target)).sort(),before.map(profile=>JSON.stringify(profile.target)).sort());
    h.consent();await h.generate();assert.equal(h.requests.length,1);
    assert.deepEqual(h.requests[0].inspirationImages!.map(reference=>reference.voiceSample?.path),[h.uploadedSamples[2].path,paths[1]]);
    assert.ok(h.deleted.includes(paths[0]));assert.ok(!h.deleted.includes(paths[1]));
  }finally{h.dispose();}
});

test("moving a narrator vocal to Alice then importing or removing narration preserves both character bindings and valid remembered media", async () => {
  const h=harness("video","wan27",8,{durableVoiceSamples:true});
  try {
    await h.addPhoto("Alice.png","character");await h.addPhoto("Bob.png","character");h.setSound("characters");
    const [alice,bob]=h.voiceSnapshot().voiceReferences;
    await h.uploadVoice(1);const bobPath=h.uploadedSamples[0].path;
    await h.importNarrator();const alicePath=h.uploadedSamples[1].path;
    h.narrationConsent(true);
    const narrator=h.voiceProfiles().find(profile=>profile.target==="narration")!;assert.ok(narrator);
    h.chooseVoice(0,"provided");
    const aliceRow=find(h.tree(),node=>node.props["data-character-voice-sample"]===alice.id);
    const assignment=find(aliceRow,node=>node.type==="select"&&node.props["aria-label"]==="ai_generator_character_voice_label");
    assert.equal(assignment.props.disabled,false);(assignment.props.onChange as(event:unknown)=>void)({target:{value:narrator.id}});h.render();
    const before=structuredClone(h.voiceProfiles());
    const expectCharactersIntact=()=>{
      const panel=h.workingPanel() as unknown as StudioReferenceDraft;
      assert.deepEqual(panel.references.map(reference=>[reference.id,reference.voiceMode,reference.voiceSample?.path]),[[alice.id,"provided",alicePath],[bob.id,"provided",bobPath]]);
      for(const profile of before) assert.deepEqual(h.voiceProfiles().find(current=>current.id===profile.id),profile);
      assert.ok(!h.deleted.includes(alicePath));assert.ok(!h.deleted.includes(bobPath));assert.equal(h.requests.length,0);
    };
    const expectRememberedLinks=async()=>{
      const panel=h.workingPanel() as unknown as StudioReferenceDraft;
      const memory=await studioReferenceMemoryFixture.prepareStudioReferenceMemory({references:panel.references,voices:panel.voices,activeNarrationVoiceId:panel.activeNarrationVoiceId},
        {accountId:"account-a",signal:new AbortController().signal,isCurrent:()=>true},async()=>globalThis.crypto.randomUUID(),()=>{});
      for(const id of [alice.id,bob.id]) assert.equal(memory.voices.filter(voice=>voice.target&&typeof voice.target==="object"&&voice.target.referenceId===id).length,1);
      assert.equal(memory.activeNarrationVoiceId,panel.activeNarrationVoiceId);
    };
    assert.equal((h.workingPanel() as Props).activeNarrationVoiceId,null,"moving the active narrator clears its former editing identity");
    expectCharactersIntact();await expectRememberedLinks();
    await h.importNarrator();expectCharactersIntact();await expectRememberedLinks();
    const newNarrator=h.voiceProfiles().find(profile=>profile.target==="narration")!;assert.ok(newNarrator);assert.notEqual(newNarrator.id,narrator.id);
    const consent=find(h.tree(),node=>node.type==="label"&&text(node).includes("ai_generator_narration_voice_consent"));
    assert.equal(find(consent,node=>node.type==="input").props.checked,false,"assigning and reimporting a voice never carries previous narration consent");
    h.removePoolVocal();expectCharactersIntact();await expectRememberedLinks();
    assert.equal((h.workingPanel() as Props).activeNarrationVoiceId,null);assert.equal(h.voiceProfiles().length,2);
  }finally{h.dispose();}
});

test("the unified voiceover row accepts a real vocal without a photo and preserves Exact words subtitles and explicit consent", async () => {
  for(const speech of ["auto","exact"]){
    const h=harness("video","minimax-h3",8);
    try{
      h.chooseMainVoice("provided");assert.equal(h.audioNative().enabled,true,"the same Settings entry remains available for a real narrator");
      await h.importNarrator();assert.equal(h.voiceProfiles().length,1);assert.equal(h.quoteInputs.at(-1)!.enabled,false);
      assert.equal(h.voiceSnapshot().voiceMode,"provided");assert.deepEqual(h.voiceSnapshot().voiceReferences,[]);
      await h.invokeGenerateCallback();assert.equal(h.requests.length,0,"upload alone never grants cloning consent");
      h.enterSpeech("");assert.equal(h.quoteInputs.at(-1)!.enabled,false);await h.invokeGenerateCallback();assert.equal(h.requests.length,0);
      if(speech==="auto")h.removeSpeech();else h.enterSpeech("Bonjour, bienvenue dans notre atelier.");
      h.setSubtitles(true);h.narrationConsent();assert.equal(h.quoteInputs.at(-1)!.enabled,true);
      await h.generate();assert.equal(h.requests.length,1);
      const request=h.requests[0];assert.equal(request.narrationVoiceMode,"provided");assert.equal(request.narrationVoiceSample!.path,h.sample.path);
      assert.equal(request.narrationVoiceConsent,true);assert.equal(request.narrationVoiceGender,"auto");
      assert.equal(request.withNarration,true);assert.equal(request.withSubtitles,true);assert.equal(request.inspirationImages?.length??0,0);
      assert.equal(Object.hasOwn(request,"exactDialogue"),speech==="exact");if(speech==="exact")assert.deepEqual(request.exactDialogue,[{speaker:"provided_voice",text:"Bonjour, bienvenue dans notre atelier."}]);
      assert.deepEqual(h.deleted,[]);
    }finally{h.dispose();}
  }
});

test("the real direct vocal importer keeps invalid format and upload errors visible without adding a source or generating", async () => {
  const h = harness("video", "wan27", 8);
  try {
    h.beginVocalImport(); assert.equal(h.audioNative().snapshot.open, true);
    await h.selectVocalFile(new File(["not-audio"], "video.mp4", { type: "video/mp4" }));
    assert.equal(h.uploads.length, 0); assert.equal(h.audioNative().snapshot.open, true); assert.match(text(find(h.voiceTree(), node => node.props.role === "alert")), /file_error/);
    h.setVoiceUploadError(true); await h.selectVocalFile(new File(["wav"], "vocal.wav", { type: "audio/wav" }));
    assert.equal(h.uploads.length, 1); assert.equal(h.audioNative().snapshot.open, true); assert.match(text(find(h.voiceTree(), node => node.props.role === "alert")), /n’a pas pu être importé/);
    assert.deepEqual(h.voiceProfiles(), []); assert.equal(h.requests.length, 0);
    h.setVoiceUploadError(false); await h.selectVocalFile(new File(["wav"], "vocal.wav", { type: "audio/wav" }));
    assert.equal((h.voiceProfiles() as unknown[]).length, 1); assert.equal(elements(h.voiceTree()).some(node => node.props.role === "alert"), false);
  } finally { h.dispose(); }
});

test("each person's real or AI source is selected independently without lending another person's sample",async()=>{
  const h=harness("video","wan27");
  try{
    await h.addPhoto("Alice.png","character");await h.addPhoto("Bob.png","character");h.setSound("characters");
    const [alice,bob]=h.voiceSnapshot().voiceReferences;
    h.chooseVoice(1,"provided");assert.deepEqual(h.voiceSnapshot().voiceReferences.map(reference=>reference.voiceMode),["ai","provided"]);
    assert.equal(h.quoteInputs.at(-1)!.enabled,false);await h.uploadVoice(1);
    assert.deepEqual(h.voiceSnapshot().voiceReferences.map(reference=>reference.voiceMode),["ai","provided"]);
    assert.equal(h.quoteInputs.at(-1)!.enabled,true,"one supplied voice may coexist with a configurable AI character");
    assert.equal(h.voiceProfiles()[0].target&&typeof h.voiceProfiles()[0].target==="object"?(h.voiceProfiles()[0].target as {characterId:string}).characterId:null,bob.id);
    h.chooseVoice(0,"provided");assert.equal(h.quoteInputs.at(-1)!.enabled,false,"Alice explicitly asks for a real source and cannot borrow Bob's");
    h.chooseVoice(0,"ai");assert.equal(h.quoteInputs.at(-1)!.enabled,true);
    assert.equal(h.voiceSnapshot().voiceReferences.find(reference=>reference.id===alice.id)!.voiceMode,"ai");
    assert.equal(h.voiceSnapshot().voiceReferences.find(reference=>reference.id===bob.id)!.voiceMode,"provided");
    assert.equal(h.uploads.length,1);assert.deepEqual(h.deleted,[]);assert.equal(h.requests.length,0);
  }finally{h.dispose();}
});

test("provided voice with Exact empty preserves its photo and blocks spending until Auto or a complete targeted line is chosen", async () => {
  for(const resolution of ['auto','exact']){const h=harness('video','minimax-h3',2,{realEnginePreference:true});try{
    await h.addPhoto('Moi.png','character');h.chooseVoice(0,'provided');await h.uploadVoice(0);h.enterSpeech('');h.setExactCharacter(0,1);
    assert.equal(h.exactNative().snapshot.open,true);assert.equal((h.exactNative().snapshot.rows as exactEditor.MediaExactDialogueRow[])[0].text,'');assert.equal(h.quoteInputs.at(-1)!.enabled,false);
    h.openExact();assert.ok(elements(h.exactTree()).some(node=>node.props.role==='alert'&&text(node).includes('ai_generator_voice_exact_script_needed')));h.closeExact();h.consent();await h.invokeGenerateCallback();assert.equal(h.requests.length,0);assert.equal(h.uploads.length,1);
    assert.equal(h.quoteInputs.at(-1)!.videoEngine,models.restoreAiMediaVideoPreference('minimax-h3','768p').videoEngine,'Exact keeps the canonical restored preference rather than selecting a supplied-voice fallback');assert.equal(h.storedEnginePreference().videoEngine,'minimax-h3');
    if(resolution==='auto')h.removeSpeech();else h.enterSpeech('Bonjour, bienvenue chez nous.');
    assert.equal(h.quoteInputs.at(-1)!.enabled,false,'Auto/Exact cannot replace an incompatible engine');h.selectEngine('wan27');
    assert.equal(h.quoteInputs.at(-1)!.enabled,true);assert.equal(h.voiceSnapshot().voiceReferences[0].voiceMode,'provided');h.consent();await h.generate();assert.equal(h.requests.length,1);assert.equal(h.requests[0].withNarration,false);assert.equal(h.requests[0].inspirationImages![0].voiceSample!.path,h.sample.path);
    assert.equal(Object.hasOwn(h.requests[0],'spokenScript'),false);assert.equal(Object.hasOwn(h.requests[0],'exactDialogue'),resolution==='exact');
  }finally{h.dispose();}}
});

test("a photo's real voice choice survives dialogue and silence while the independent narrator stays AI",async()=>{
  const h=harness("video","wan27");
  try{
    await h.addPhoto("Moi.png","character");await h.uploadVoice(0);const path=h.sample.path;
    h.setSound("silent");h.setSound("voiceover");h.openAudioSettings();assert.equal(find(h.tree(),node=>node.type==="select"&&String(node.props.id).endsWith("-video-voice-mode")).props.value,"ai","narration has its own source selection");
    h.setSound("characters");assert.equal(h.voiceSnapshot().voiceReferences[0].voiceMode,"provided");
    h.consent();await h.generate();assert.equal(h.requests.length,1);assert.equal(h.requests[0].inspirationImages![0].voiceSample!.path,path);assert.deepEqual(h.deleted,[]);
  }finally{h.dispose();}
});

test("native role launchers make Inspiration optional and Personne Decor Produit required without migrating existing references", async () => {
  for (const kind of ["image", "video"] as const) {
    const h = harness(kind, "wan27");
    for (const [index, role] of ["inspiration", "character", "environment", "product"].entries()) {
      await h.addPhoto(`${role}.png`, role);
      const card = h.cards()[index];
      assert.equal(find(card, node => node.type === "select").props.value, role);
      assert.equal(find(card, node => node.props["data-reference-inspiration-toggle"] !== undefined).props["aria-pressed"], role === "inspiration", `${kind}/${role}: only the Inspiration launcher defaults to optional`);
      assert.equal(h.requests.length, 0, "adding or classifying a photo cannot generate a media");
      h.criteria(index, role, "inspiration");
      assert.equal(find(h.cards()[index], node => node.props["data-reference-inspiration-toggle"] !== undefined).props["aria-pressed"], true);
      h.criteria(index, role, "required");
      assert.equal(find(h.cards()[index], node => node.props["data-reference-inspiration-toggle"] !== undefined).props["aria-pressed"], false, "the same explicit toggle restores a required reference");
    }
    assert.equal(h.quoteInputs.at(-1)!.identityMode, "professional", "a required person retains the native image rights gate");
    h.criteria(3, "", "required");
    assertGenerationWarning(h, "images", true);
    assert.equal(find(h.tree(), node => node.props["data-media-primary-action"] !== undefined).props.disabled, true);
    await h.invokeGenerateCallback(); assert.equal(h.requests.length, 0);
    h.criteria(3, "product", "required");
    assertGenerationWarning(h, "images", false);
    await h.generate(); assert.equal(h.requests.length, 0, "the untouched human authorization still blocks generation");
    h.dispose();
  }
});

test("the native add chooser preserves the draft on file cancellation and shows a refused file error inside the open dialog", async () => {
  for (const kind of ["image", "video"] as const) {
    const h = harness(kind, "wan27"); h.beginReferenceAddition("character");
    await h.selectReferenceFiles([]);
    let dialog = find(h.tree(), node => typeof node.type === "function" && node.type.name === "MediaSettingsDialog");
    assert.equal(dialog.props.addRole, "character");
    assert.equal(h.quoteInputs.at(-1)!.inspirationImagesCount, 0);
    await h.selectReferenceFiles([new File(["video"], "ref.mp4", { type: "video/mp4" })]);
    dialog = find(h.tree(), node => typeof node.type === "function" && node.type.name === "MediaSettingsDialog");
    assert.ok(elements(dialog).some(node => node.props.role === "alert" && text(node).includes("ai_generator_inspiration_images_only")), "a refusal is readable inside the active chooser");
    assert.equal(h.quoteInputs.at(-1)!.inspirationImagesCount, 0); assert.equal(h.requests.length, 0);
    assert.deepEqual(h.deleted, []); assert.equal(h.uploads.length, 0);
    h.dispose();
  }
});

test("video visual brief accepts 500 characters and preserves oversized historical drafts before blocking the real callback", async () => {
  const h = harness("video", "wan3", 2, { initialPrompt: "x".repeat(501) });
  const visual = () => find(h.tree(), node => node.type === "textarea" && String(node.props.id).endsWith("-prompt"));
  assert.equal(visual().props.value, "x".repeat(501));
  assert.equal(visual().props.maxLength, undefined);
  assert.equal(visual().props["aria-invalid"], true);
  assert.match(text(h.tree()), /Consignes visuelles|200 à 300/);
  assert.ok(elements(h.tree()).some(node => node.props["data-video-script-button"] !== undefined));
  assertGenerationWarning(h, "prompt", true);
  await h.invokeGenerateCallback(); assert.equal(h.requests.length, 0);
  h.enterPrompt("x".repeat(500));
  assertGenerationWarning(h, "prompt", false);
  await h.invokeGenerateCallback(); assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].freePrompt, "x".repeat(500));
  (businessDnaCheckbox(h).props.onChange as (event: unknown) => void)({ target: { checked: false } }); h.render();
  h.enterPrompt(""); assertGenerationWarning(h, "prompt", true);
  await h.invokeGenerateCallback(); assert.equal(h.requests.length, 1, "an empty non-DNA brief cannot submit another request");
  h.enterPrompt("Un atelier lumineux."); assertGenerationWarning(h, "prompt", false);
  h.dispose();
});

test("video speech estimates remain visible without blocking valid Exact copy when duration and engine change", async()=>{
 const h=harness('video','wan3');try{h.setDuration(4);const script='un deux trois quatre cinq six sept';h.enterSpeech(script);assert.match(text(h.exactTree()),/7 \/ 6 mots/);await h.invokeGenerateCallback();assert.equal(h.requests.length,1);
 h.setDuration(8);h.changePreferredVideoEngine('veo');assert.equal((h.exactNative().snapshot.rows as exactEditor.MediaExactDialogueRow[])[0].text,script);assert.match(text(h.exactTree()),/7 \/ 14 mots/);await h.invokeGenerateCallback();assert.equal(h.requests.length,2);assert.deepEqual(h.requests[1].exactDialogue,[{speaker:'ai_voice',text:script}]);assert.equal(h.requests[1].withNarration,true);assert.equal(h.requests[1].teamVideoSpeechMode,'voiceover');
 }finally{h.dispose();}
});

test("CJK exact speech retains its full live duration budget without truncating input",async()=>{
 const h=harness('video','wan3',2,{locale:'zh-CN'});try{h.setDuration(8,'multi');const script='你'.repeat(37);h.enterSpeech(script);assert.match(text(h.exactTree()),/37 \/ 36 caractères prononcés/);await h.invokeGenerateCallback();assert.equal(h.requests.length,1);h.setDuration(30);await h.invokeGenerateCallback();assert.equal(h.requests.length,2);assert.deepEqual(h.requests[1].exactDialogue,[{speaker:'ai_voice',text:script}]);}finally{h.dispose();}
});

test("oral instructions in the visual frame require complete explicit dialogue while visible slogans stay visual",async()=>{
 const h=harness();try{const prompt='Le personnage dit : « Bonjour, notre atelier vous accueille. »';h.enterPrompt(prompt);assert.match(text(h.tree()),/Vous avez écrit des paroles dans les consignes visuelles/);await h.invokeGenerateCallback();assert.equal(h.requests.length,0);h.enterSpeech('');await h.invokeGenerateCallback();assert.equal(h.requests.length,0,'an unfinished row cannot spend credits');h.enterSpeech('Bonjour, notre atelier vous accueille.');await h.invokeGenerateCallback();assert.equal(h.requests.length,1);assert.equal(h.requests[0].freePrompt,prompt);assert.deepEqual(h.requests[0].exactDialogue,[{speaker:'ai_voice',text:'Bonjour, notre atelier vous accueille.'}]);}finally{h.dispose();}
 const visual=harness();try{visual.enterPrompt('Un panneau affiche le slogan « Bienvenue au jardin ».');await visual.invokeGenerateCallback();assert.equal(visual.requests.length,1);assert.equal(Object.hasOwn(visual.requests[0],'exactDialogue'),false);}finally{visual.dispose();}
});

test("image creation keeps its original 4000-character brief and never gains video frames", async () => {
  const h = harness("image", "omni", 2, { initialPrompt: "x".repeat(2500) });
  const input = find(h.tree(), node => node.type === "textarea" && String(node.props.id).endsWith("-prompt"));
  assert.equal(input.props.maxLength, 4000);
  assert.equal(elements(h.tree()).some(node => node.props["data-video-brief-frame"] === true || node.props["data-video-speech-frame"] === true), false);
  await h.invokeGenerateCallback(); assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].freePrompt, "x".repeat(2500));
  h.dispose();
});

test("the compact Free editor retains both Personne usages and opens the real independent vocal actions", async () => {
  for (const usage of ["required", "inspiration"]) {
    const h = harness(); await h.addPhoto(); h.criteria(0, "character", usage);
    h.chooseVoice(0, "provided");
    assert.equal(find(h.tree(), node => node.type === "select" && node.props["data-character-voice-mode"]===h.voiceSnapshot().voiceReferences[0].id).props.value,"provided");
    assert.equal(find(h.cards()[0], node => node.props["data-reference-inspiration-toggle"] !== undefined).props["aria-pressed"], usage === "inspiration", "only the explicit inspiration toggle makes the reference optional");
    const directActions = elements(h.renderVoice(0)).filter((node) => node.type === "button").map((node) => node.props.children);
    for (const action of ["import", "record", "library"]) assert.ok(directActions.includes(`ai_generator_character_voice_${action}`));
    assert.equal(directActions.includes("ai_generator_character_voice_upload"), false);
    assert.equal(elements(h.renderVoice(0)).some(node => node.type === "select"), false, "the pool input does not duplicate the main AI/Real choice");
    assert.equal(h.uploads.length, 0); assert.equal(h.requests.length, 0); h.dispose();
  }
  const image = harness("image"); await image.addPhoto(); image.criteria(0, "character", "required");
  assert.equal(elements(image.cards()[0]).some((node) => typeof node.type === "function" && String(node.type).includes("MediaCharacterVoiceInput")), false); image.dispose();
});

test("the actual ordered dialogue editor keeps exact words separate from the brief in both quote and generation",async()=>{
 const h=harness();try{h.openScriptSettings();const menu=find(h.tree(),node=>node.type==='select'&&String(node.props.id).endsWith('-spoken-script-mode'));assert.equal(menu.props.value,'automatic');assert.equal(elements(h.tree()).some(node=>node.type==='textarea'&&String(node.props.id).endsWith('-spoken-script')),false);assert.equal(Object.hasOwn(h.quoteInputs.at(-1)!,'exactDialogue'),false);
 h.changePreferredVideoEngine('veo');const script='  Bonjour, je suis Océane.\n« iNrCy », notre application.  ';h.enterSpeech(script);h.openExact();const input=find(h.exactTree(),node=>node.type==='textarea');assert.equal(input.props.maxLength,undefined);assert.equal(input.props.value,script);h.closeExact();assert.deepEqual(h.quoteInputs.at(-1)!.exactDialogue,[{speaker:'ai_voice',text:script}]);assert.equal(Object.hasOwn(h.quoteInputs.at(-1)!,'spokenScript'),false);
 h.openAudioSettings();assert.equal(h.audioNative().snapshot.open,true);h.closeSettings();assert.equal((h.exactNative().snapshot.rows as exactEditor.MediaExactDialogueRow[])[0].text,script);await h.generate();assert.equal(h.requests.length,1);assert.deepEqual(h.requests[0].exactDialogue,[{speaker:'ai_voice',text:script}]);assert.equal(h.requests[0].freePrompt,'Le personnage présente son métier avec sa voix.');assert.equal(h.requests[0].teamVideoSpeechMode,'voiceover');
 }finally{h.dispose();}
});

test("an unfinished Exact row remains editable and blocks spending instead of submitting empty dialogue",async()=>{
 for(const script of ['',' \n\t ']){const h=harness();try{
  assert.equal(Object.hasOwn(h.quoteInputs.at(-1)!,'exactDialogue'),false);h.enterSpeech(script);assert.equal(h.quoteInputs.at(-1)!.enabled,false);
  assertGenerationWarning(h, "script", true);
  const launcher = find(h.tree(), node => node.props["data-video-script-button"] !== undefined);
  assert.equal(launcher.props["data-generation-warning-marker"], "script");
  h.openExact();assert.equal(find(h.exactTree(),node=>node.type==='textarea').props.value,script);h.closeExact();h.openScriptSettings();
  const settings=find(h.tree(),node=>typeof node.type==='function'&&node.type.name==='MediaSettingsDialog');assert.ok(elements(settings).some(node=>node.type==='select'&&String(node.props.id).endsWith('-spoken-script-mode')));assert.ok(elements(settings).some(node=>node.props['data-media-silent']!==undefined));
  h.closeSettings();await h.invokeGenerateCallback();assert.equal(h.requests.length,0);h.removeSpeech();
  assertGenerationWarning(h, "script", false);
  assert.equal(find(h.tree(), node => node.props["data-video-script-button"] !== undefined).props["data-generation-warning-marker"], undefined);
  assert.equal(Object.hasOwn(h.quoteInputs.at(-1)!, 'exactDialogue'),false);assert.equal(h.quoteInputs.at(-1)!.enabled,true);
 }finally{h.dispose();}}
});

test("Exact starts with the configured offscreen voice without inventing a missing character",()=>{
 const h=harness();try{
  h.setSubtitles(true);h.enterSpeech('');assert.equal(h.quoteInputs.at(-1)!.enabled,false);assert.equal(h.quoteInputs.at(-1)!.withSubtitles,false);
  assert.equal(elements(h.tree()).some(node=>node.type==='select'&&String(node.props.id).endsWith('-video-speech-mode')),false);
  h.openAudioSettings();assert.equal(elements(h.tree()).filter(node=>node.props['data-voice-row']!==undefined).length,1);
  h.enterSpeech('Bienvenue chez nous.');assert.equal(h.quoteInputs.at(-1)!.withSubtitles,true);assert.equal(h.quoteInputs.at(-1)!.teamVideoSpeechMode,'voiceover');assert.equal(h.quoteInputs.at(-1)!.enabled,true);
  assert.deepEqual(h.quoteInputs.at(-1)!.exactDialogue,[{speaker:'ai_voice',text:'Bienvenue chez nous.'}]);
  h.setSound('silent');assert.equal(h.quoteInputs.at(-1)!.withSubtitles,false);assert.equal(Object.hasOwn(h.quoteInputs.at(-1)!,'exactDialogue'),false);
  h.setSound('voiceover');assert.deepEqual(h.quoteInputs.at(-1)!.exactDialogue,[{speaker:'ai_voice',text:'Bienvenue chez nous.'}]);
 }finally{h.dispose();}
});

test("the real subtitle checkbox keeps its explicit preference visible and editable while Exact is empty without enabling empty captions", async () => {
  for (const selected of [true, false]) {
    const h = harness();
    try {
      h.setSound("voiceover"); h.setSubtitles(true); h.addSpeech();
      const control = () => {h.openScriptSettings();return find(h.tree(), node => node.props["data-media-subtitles"] !== undefined);};
      assert.equal(control().props.checked, true, "temporarily empty Exact cannot disguise the stored subtitle preference");
      assert.equal(control().props.disabled, false, "the professional can turn subtitles off before writing speech");
      h.setSubtitles(selected);
      assert.equal(control().props.checked, selected);
      for (const value of [!selected, selected]) {
        const entry = h.formNative(); const action = entry.handlers.select;
        const encoded = JSON.stringify({ field: "withSubtitles", value });
        action.invoke(encoded); h.render();
        assert.equal(control().props.checked, value);
        assert.equal(h.formNative().snapshot.withSubtitles, value, "the assistant reads the same stored preference as the visible checkbox");
        assert.equal(action.matches(h.formNative().snapshot, encoded), true, "the actual native handler acknowledges the preference while Exact is empty");
        assert.equal(h.quoteInputs.at(-1)!.withSubtitles, false);
      }
      assert.equal(h.quoteInputs.at(-1)!.withSubtitles, false);
      await h.generate();
      assert.equal(h.requests.length, 0, "empty rows never launch generation");
      assert.equal(h.quoteInputs.at(-1)!.withSubtitles, false, "no captions are budgeted without speech even when the preference is on");
      h.enterSpeech("Bienvenue chez nous.");
      assert.equal(control().props.checked, selected);
      assert.equal(h.quoteInputs.at(-1)!.withSubtitles, selected);
      await h.generate();
      assert.equal(h.requests.length, 1); assert.equal(h.requests[0].withSubtitles, selected);
      assert.deepEqual(h.requests[0].exactDialogue, [{speaker:"ai_voice",text:"Bienvenue chez nous."}]);
      h.openScriptSettings();h.setLocked(true); assert.equal(control().props.disabled, true);
      h.setSubtitles(!selected); assert.equal(control().props.checked, selected, "the existing operation lock still protects the preference");
    } finally { h.dispose(); }
  }
});

test("Auto and silence omit Exact speech while shared settings preserve its draft for an explicit return",async()=>{
  const h=harness();
  try{
    h.enterSpeech("Bonjour, bienvenue chez nous.");assert.deepEqual(h.quoteInputs.at(-1)!.exactDialogue,[{speaker:"ai_voice",text:"Bonjour, bienvenue chez nous."}]);
    h.setSound("silent");assert.equal(h.quoteInputs.at(-1)!.withNarration,false);assert.equal(Object.hasOwn(h.quoteInputs.at(-1)!,"exactDialogue"),false);
    assert.equal(elements(h.tree()).some(node=>node.props["data-video-script-button"]!==undefined),true);
    assert.equal(find(h.tree(),node=>node.type==="select"&&String(node.props.id).endsWith("-spoken-script-mode")).props.disabled,true);
    await h.generate();assert.equal(h.requests.length,1);assert.equal(Object.hasOwn(h.requests[0],"exactDialogue"),false);
    h.setSound("voiceover");h.openExact();assert.equal((h.exactNative().snapshot.rows as exactEditor.MediaExactDialogueRow[])[0].text,"Bonjour, bienvenue chez nous.");
    h.removeSpeech();assert.equal(Object.hasOwn(h.quoteInputs.at(-1)!,"exactDialogue"),false);assert.equal(h.quoteInputs.at(-1)!.withNarration,true);
  }finally{h.dispose();}
});

test("account changes erase speech and image creation never offers or submits it", async () => {
  const h = harness(); h.addSpeech(); h.enterSpeech("Un texte privé du compte A.");
  h.changeAccount();
  assert.equal(Object.hasOwn(h.quoteInputs.at(-1)!, "spokenScript"), false);
  assert.equal(elements(h.tree()).some(node=>String(node.props.id).endsWith("-spoken-script-panel")), false);
  h.addSpeech();
  assert.equal((h.exactNative().snapshot.rows as exactEditor.MediaExactDialogueRow[])[0].text, "");
  h.dispose();
  const image = harness("image");
  assert.equal(elements(image.tree()).some((node) => String(node.props.id).includes("spoken-script")), false);
  assert.equal(Object.hasOwn(image.quoteInputs.at(-1)!, "spokenScript"), false);
  assert.match(text(image.tree()), /ai_generator_free_prompt_help/);
  await image.generate();
  assert.equal(image.requests.length, 1);
  assert.equal(Object.hasOwn(image.requests[0], "spokenScript"), false);
  image.dispose();
});

test("video subtitles default off and the same explicit choice reaches quote and generation", async () => {
  const defaultVideo = harness();
  defaultVideo.openScriptSettings();
  const control = find(defaultVideo.tree(), (node) => node.props["data-media-subtitles"] !== undefined);
  assert.equal(control.props.type, "checkbox");
  assert.equal(control.props.checked, false);
  assert.equal(control.props.disabled, false);
  assert.equal(defaultVideo.quoteInputs.at(-1)!.withSubtitles, false);
  await defaultVideo.generate();
  assert.equal(defaultVideo.requests[0].withSubtitles, false);
  defaultVideo.dispose();
  for (const mode of ["voiceover", "characters"]) {
    const h = harness(); if(mode==="characters") await h.addPhoto("speaker.png","character"); h.openAudioSettings(); h.setSound(mode); h.setSubtitles(true);
    h.closeSettings();
    if (mode === "voiceover") h.openScriptSettings();
    else {
      assert.equal(h.audioNative().enabled, true);
      assert.equal(elements(h.tree()).some(node => node.props["data-video-audio-button"] !== undefined), true, "voice Settings remains available with no reference photo");
      h.openScriptSettings();
    }
    assert.equal(find(h.tree(), (node) => node.props["data-media-subtitles"] !== undefined).props.checked, true);
    assert.equal(h.quoteInputs.at(-1)!.withSubtitles, true);
    if(mode==="characters") h.consent();
    await h.generate();
    assert.equal(h.requests[0].withSubtitles, true);
    assert.equal(h.requests[0].teamVideoSpeechMode, mode === "characters" ? "characters" : "voiceover");
    h.dispose();
  }
});

function openTextSettings(h: ReturnType<typeof harness>) {
  const button = find(h.tree(), node => node.props["data-video-text-button"] !== undefined);
  assert.equal(button.props.disabled, false); (button.props.onClick as () => void)(); h.render();
}
function changeVideoText(h: ReturnType<typeof harness>, attribute: string, value: unknown) {
  const control = find(h.tree(), node => node.props[attribute] !== undefined);
  (control.props.onChange as (event: unknown) => void)({ target: attribute === "data-media-text-enabled" ? { checked: value } : { value } }); h.render();
}

test("the Texts button opens its shared tab and blocks blank enabled text before submitting exact display text independently of speech", async () => {
  const h = harness();
  try {
    openTextSettings(h);
    assert.equal(find(h.tree(), node => node.props["data-media-speech-tab"] === "texts").props["aria-selected"], true);
    assert.equal(find(h.tree(), node => node.props["data-media-text-enabled"] !== undefined).props.checked, false);
    changeVideoText(h, "data-media-text-enabled", true);
    assertGenerationWarning(h, "texts", true);
    await h.invokeGenerateCallback(); assert.equal(h.requests.length, 0);
    changeVideoText(h, "data-media-text-value", "Offre <&> 29 € — Réservez !");
    changeVideoText(h, "data-media-text-position", "top");
    assertGenerationWarning(h, "texts", false);
    h.openScriptSettings(); h.openAudioSettings(); openTextSettings(h);
    assert.equal(find(h.tree(), node => node.props["data-media-text-value"] !== undefined).props.value, "Offre <&> 29 € — Réservez !");
    h.closeSettings(); await h.generate();
    const body = realRequestBody(h.requests[0]);
    assert.equal(body.textMode, "exact"); assert.equal(body.withText, true);
    assert.equal(body.exactText, "Offre <&> 29 € — Réservez !"); assert.equal(body.videoTextPosition, "top");
    assert.equal(Object.hasOwn(body, "exactDialogue"), false); assert.equal(body.withNarration, true);
  } finally { h.dispose(); }
});

test("video display text persists in the working draft and disabling it preserves the draft but sends no overlay", async () => {
  const h = harness(); let saved: Props;
  try {
    openTextSettings(h); changeVideoText(h, "data-media-text-enabled", true);
    changeVideoText(h, "data-media-text-value", "Notre nouvelle offre"); changeVideoText(h, "data-media-text-position", "center");
    saved = h.workingPanel()!; assert.equal(saved.videoText, "Notre nouvelle offre"); assert.equal(saved.withVideoText, true);
  } finally { h.dispose(); }
  const restored = harness("video", "omni", 2, { initialWorkingPanel: saved! });
  try {
    openTextSettings(restored);
    assert.equal(find(restored.tree(), node => node.props["data-media-text-position"] !== undefined).props.value, "center");
    changeVideoText(restored, "data-media-text-enabled", false);
    assertGenerationWarning(restored, "texts", false); restored.closeSettings(); await restored.generate();
    const body = realRequestBody(restored.requests[0]); assert.equal(body.textMode, "none"); assert.equal(body.withText, false);
    assert.equal(restored.workingPanel()!.videoText, "Notre nouvelle offre");
  } finally { restored.dispose(); }
});

function changeAiVoiceControl(h: ReturnType<typeof harness>, kind: "gender" | "variant" | "person", id: string, value: string) {
  h.openAudioSettings();
  const control = find(h.tree(), node => node.type === "select" && node.props[`data-character-ai-${kind}`] === id);
  assert.equal(control.props.disabled, false);
  (control.props.onChange as (event: unknown) => void)({ target: { value } }); h.render();
}

test("new video creation keeps Auto in shared settings and requires an explicit gender for every speaking AI photo", async () => {
  const h=harness("video","wan27",7,{chooseCharacterGender:false});
  try {
    h.openScriptSettings();
    assert.equal(find(h.tree(),node=>node.type==="select"&&String(node.props.id).endsWith("-spoken-script-mode")).props.value,"automatic");
    h.closeSettings();
    const format=find(h.tree(),node=>node.props["data-media-footer-format"]!==undefined);
    assert.ok(elements(find(h.tree(),node=>node.props["data-media-footer"]!==undefined)).includes(format));
    assert.equal(elements(h.tree()).filter(node=>node.type==="select"&&String(node.props.id).endsWith("-media-format")).length,1);
    assert.equal(elements(h.tree()).some(node=>node.props["data-video-audio-button"]!==undefined),true);
    await h.addPhoto("first.png","character");
    h.openAudioSettings();
    const first=h.voiceSnapshot().voiceReferences[0].id;
    const gender=()=>find(h.tree(),node=>node.props["data-character-ai-gender"]===first);
    assert.equal(gender().props.value,"");
    assert.equal(find(h.tree(),node=>node.props["data-character-ai-variant"]===first).props.disabled,true);
    assertMissingCharacterGender(h, [first]);
    assert.equal(h.quoteInputs.at(-1)!.enabled,false);
    h.closeSettings(); assert.equal(find(h.tree(), node => node.props["data-media-primary-action"] !== undefined).props.disabled, true);
    h.consent();await h.invokeGenerateCallback();assert.equal(h.requests.length,0); assert.equal(h.authorizationDialog(), undefined);
    changeAiVoiceControl(h,"gender",first,"male");assert.equal(h.quoteInputs.at(-1)!.enabled,true);
    assertMissingCharacterGender(h, []);
    await h.addPhoto("second.png","character");const second=h.voiceSnapshot().voiceReferences[1].id;
    h.openAudioSettings();
    assert.equal(find(h.tree(),node=>node.props["data-character-ai-gender"]===second).props.value,"");
    assert.equal(gender().props.value,"male");assert.equal(h.quoteInputs.at(-1)!.enabled,false);
    assertMissingCharacterGender(h, [second]);
    const invalidQuotes = h.quoteInputs.length;
    h.closeSettings(); await h.invokeGenerateCallback(); assert.equal(h.requests.length, 0); assert.equal(h.authorizationDialog(), undefined);
    assert.ok(h.quoteInputs.slice(invalidQuotes).every(quote => quote.enabled === false), "no enabled quote is requested while the second person remains unconfigured");
    changeAiVoiceControl(h,"gender",second,"female"); assertMissingCharacterGender(h, []);
    h.closeSettings(); assert.equal(find(h.tree(), node => node.props["data-media-primary-action"] !== undefined).props.disabled, false);
    h.consent();await h.generate();assert.equal(h.requests.length,1);
    const body=realRequestBody(h.requests[0]);assert.equal(body.requireExplicitCharacterVoiceGender,true);
    assert.deepEqual((body.inspirationImages as Props[]).map(image=>image.aiVoiceGender),["male","female"]);
    assert.equal(Object.hasOwn(body,"exactDialogue"),false);
  } finally { h.dispose(); }
});

test("a real vocal and a silent video do not require an invented AI gender", async () => {
  const h=harness("video","heygen-avatar",7,{chooseCharacterGender:false});
  try {
    await h.addPhoto("person.png","character");h.chooseVoice(0,"provided");await h.uploadVoice(0);
    h.selectHeygenMode("cinematic");
    assertMissingCharacterGender(h, []);
    assert.equal(h.quoteInputs.at(-1)!.enabled,true);h.consent();await h.generate();assert.equal(h.requests.length,1);
    h.chooseVoice(0,"ai");assert.equal(h.quoteInputs.at(-1)!.enabled,false);
    const id=h.voiceSnapshot().voiceReferences[0].id;assert.equal(find(h.tree(),node=>node.props["data-character-ai-gender"]===id).props.value,"");
    h.setSound("silent");assert.equal(h.quoteInputs.at(-1)!.enabled,true);h.consent();await h.generate();assert.equal(h.requests.length,2);
    assertMissingCharacterGender(h, []);
    assert.equal(find(h.tree(),node=>node.props["data-character-ai-gender"]===id).props["aria-invalid"], undefined);
    assert.equal(h.requests[1].withNarration,false);assert.ok(h.requests[1].inspirationImages!.every(image=>!image.voiceSample&&!image.aiVoiceGender));
    h.setSound("characters");assert.equal(h.quoteInputs.at(-1)!.enabled,false);
    assertMissingCharacterGender(h, [id]);
  } finally { h.dispose(); }
});

test("Exact validates only AI characters that actually have a spoken turn", async () => {
  const h=harness("video","kling",7,{chooseCharacterGender:false});
  try {
    await h.addPhoto("speaker.png","character");await h.addPhoto("silent-person.png","character");
    const [first,second]=h.voiceSnapshot().voiceReferences;
    changeAiVoiceControl(h,"gender",first.id,"male");assert.equal(h.quoteInputs.at(-1)!.enabled,false);
    h.setDuration(16);h.enterSpeech("Bonjour, bienvenue chez nous.");h.setExactCharacter(0,1);
    h.openAudioSettings();
    assert.equal(find(h.tree(),node=>node.props["data-character-ai-gender"]===second.id).props.value,"");
    assertMissingCharacterGender(h, []);
    assert.equal(find(h.tree(),node=>node.props["data-character-ai-gender"]===second.id).props["aria-invalid"], undefined);
    assert.equal(h.quoteInputs.at(-1)!.enabled,true);h.consent();await h.generate();assert.equal(h.requests.length,1);
    const body=realRequestBody(h.requests[0]);assert.equal(body.requireExplicitCharacterVoiceGender,true);
    assert.deepEqual(body.exactDialogue,[{speaker:"character",characterIndex:1,text:"Bonjour, bienvenue chez nous."}]);
    assert.doesNotThrow(()=>contracts.normalizeAiMediaGenerationRequest({...body,requestId:"explicit-active-only",inspirationImages:(body.inspirationImages as Props[]).map(image=>({...image,data:"A".repeat(64)}))}));
  } finally { h.dispose(); }
});

test("one AI character uses shared settings in Auto and Exact and submits its selected male voice and style", async () => {
  const h = harness("video", "heygen-avatar");
  try {
    await h.addPhoto("MCD.png", "character"); h.setSound("characters");
    h.selectHeygenMode("cinematic");
    const character = h.voiceSnapshot().voiceReferences[0];
    assert.equal(h.audioNative().enabled, true);
    changeAiVoiceControl(h, "gender", character.id, "male");
    changeAiVoiceControl(h, "variant", character.id, "Orus");
    h.closeSettings(); h.enterSpeech("Bonjour, voici mon activité professionnelle.");
    h.openAudioSettings(); assert.equal(h.audioNative().snapshot.open, true);
    assert.equal(find(h.tree(), n => n.props["data-character-ai-gender"] === character.id).props.value, "male");
    h.closeSettings(); h.consent(); await h.generate();
    assert.equal(h.requests.length, 1);
    const body = realRequestBody(h.requests[0]);
    const photo = (body.inspirationImages as Props[])[0];
    assert.equal(photo.aiVoiceGender, "male"); assert.equal(photo.aiVoiceVariant, "Orus");
    assert.equal(body.withNarration, false);
  } finally { h.dispose(); }
});

test("AI voice rows explicitly reassign two independent choices and preserve them across Real and AI", async () => {
  const h = harness();
  try {
    await h.addPhoto("Alice.png", "character"); await h.addPhoto("Bob.png", "character"); h.setSound("characters");
    const [alice, bob] = h.voiceSnapshot().voiceReferences;
    changeAiVoiceControl(h, "gender", alice.id, "male"); changeAiVoiceControl(h, "variant", alice.id, "Puck");
    changeAiVoiceControl(h, "variant", bob.id, "Sulafat");
    changeAiVoiceControl(h, "person", alice.id, bob.id);
    const rows = elements(h.tree()).filter(n => n.props["data-character-ai-voice"] !== undefined);
    assert.deepEqual(rows.map(n => n.props["data-character-ai-voice"]), [bob.id, alice.id]);
    h.closeSettings(); for(const index of [0,1])h.chooseVoice(index,"provided"); for(const index of [0,1])h.chooseVoice(index,"ai");
    h.consent(); await h.generate(); assert.equal(h.requests.length, 1);
    const photos = (realRequestBody(h.requests[0]).inspirationImages as Props[]);
    assert.deepEqual(photos.map(p => [p.aiVoiceGender, p.aiVoiceVariant]), [["female", "Sulafat"], ["male", "Puck"]]);
  } finally { h.dispose(); }
});

test("without inserted characters one independent offscreen row owns its AI voice and style", async () => {
 const h=harness();try{
  h.openAudioSettings();assert.equal(elements(h.tree()).filter(node=>node.props['data-voice-row']!==undefined).length,1);
  assert.equal(elements(h.tree()).some(node=>node.props['data-add-voiceover']!==undefined),false);
  changeAiVoiceControl(h,'gender','narration','male');changeAiVoiceControl(h,'variant','narration','Puck');
  h.closeSettings();await h.generate();assert.equal(h.requests.length,1);
  const body=realRequestBody(h.requests[0]);assert.equal(body.narrationVoice,'male');assert.equal(body.narrationVoiceVariant,'Puck');assert.equal(body.characterVoiceGender,undefined);
  h.openAudioSettings();assert.equal(find(h.tree(),node=>node.props['data-character-ai-gender']==='narration').props.value,'male');
 }finally{h.dispose();}
});

test("silent video disables subtitles without blocking generation; account reset clears the choice and images omit it", async () => {
  const h = harness(); h.setSubtitles(true); h.setSound("silent");
  assert.equal(elements(h.tree()).some(node => node.props["data-video-script-button"] !== undefined),true,"silent mode retains its Script entry so speech can be restored");
  assert.equal(find(h.tree(), node => node.props["data-media-subtitles"] !== undefined).props.disabled, true, "the visible subtitle checkbox remains disabled in silent mode");
  assert.equal(h.quoteInputs.at(-1)!.withSubtitles, false);
  await h.generate(); assert.equal(h.requests.length, 1); assert.equal(h.requests[0].withSubtitles, false);
  h.setSound("voiceover");
  h.openScriptSettings();
  const control = find(h.tree(), (node) => node.props["data-media-subtitles"] !== undefined);
  assert.equal(control.props.checked, true, "returning to speech retains the professional’s subtitle choice");
  h.changeAccount();
  h.openScriptSettings();
  assert.equal(find(h.tree(), (node) => node.props["data-media-subtitles"] !== undefined).props.checked, false);
  assert.equal(h.quoteInputs.at(-1)!.withSubtitles, false); h.dispose();
  const fresh = harness();
  fresh.openScriptSettings();
  assert.equal(find(fresh.tree(), (node) => node.props["data-media-subtitles"] !== undefined).props.checked, false, "a newly mounted form starts without subtitles"); fresh.dispose();
  const image = harness("image");
  assert.equal(elements(image.tree()).some((node) => node.props["data-media-subtitles"] !== undefined), false);
  assert.equal(Object.hasOwn(image.quoteInputs.at(-1)!, "withSubtitles"), false);
  await image.generate();
  assert.equal(Object.hasOwn(image.requests[0], "withSubtitles"), false); image.dispose();
});

test("the real Free voice import enables only supported engines and aligns quote and payload with inspiration voices", async () => {
  const h = harness(); await h.addPhoto("premier.png"); await h.addPhoto("deuxieme.png");
  h.criteria(0, "character", "inspiration"); h.criteria(1, "character", "required"); h.chooseVoice(0, "provided");
  assert.equal(h.voiceSnapshot().speechMode,"characters");
  assert.equal(h.quoteInputs.at(-1)!.videoEngine, "omni", "the selected incompatible provider is preserved rather than replaced");
  assert.equal(h.quoteInputs.at(-1)!.enabled, false); await h.generate(); assert.equal(h.requests.length,0);
  const incompatibleMenu=find(h.renderEngines(),node=>node.type==='select'&&String(node.props.id).endsWith('-engine'));
  assert.equal(String(incompatibleMenu.props.value).split(':')[0],'omni');
  assertGenerationWarning(h, "engine", true); assertGenerationWarning(h, "images", false);
  const engineWarning = find(h.warningTrees(), node => node.props["data-generation-warning-popover"] === "engine");
  assert.match(text(engineWarning), /Voix fournie.*Wan 2\.7/);
  assert.equal(incompatibleMenu.props["aria-describedby"], engineWarning.props.id);
  assert.equal(elements(h.tree()).some(node => node.props["data-reference-warning"] !== undefined), false, "a voice engine problem is never repeated above the images");
  h.selectEngine('wan27');
  assertGenerationWarning(h, "engine", false);
  const quote = h.quoteInputs.at(-1)!; assert.equal(quote.videoEngine, "wan27"); assert.equal(quote.withNarration, false); assert.equal(quote.teamVideoSpeechMode, "characters");
  const engines = h.renderEngines(); const engineMenu = find(engines, (node) => node.type === "select" && String(node.props.id).endsWith("-engine"));
  const options = elements(engineMenu).filter((node) => node.type === "option");
  for (const option of options) assert.equal(option.props.disabled, !voiceRules.isAiMediaCharacterVoiceEngine(String(option.props.value).split(":")[0]));
  const activeVoiceEngines = voiceRules.AI_MEDIA_CHARACTER_VOICE_VIDEO_ENGINES.filter(models.isAiMediaVideoEngineAvailable);
  assert.deepEqual(activeVoiceEngines, ["wan27", "heygen-avatar", "kling"], "recommend only current engines while historical capability metadata stays intact");
  assert.deepEqual([...new Set(options.filter(option => !option.props.disabled).map(option => String(option.props.value).split(":")[0]))].sort(), [...activeVoiceEngines].sort(), "the real menu offers exactly the current supported engines");
  assert.deepEqual(voiceRules.AI_MEDIA_CHARACTER_VOICE_VIDEO_ENGINES, ["wan27", "wan3", "heygen", "heygen-avatar", "kling"]);
  const status = elements(engines).filter(node => node.props.role === "status").map(text).find(value => value.includes("Voix fournie"));
  assert.equal(status, undefined, "the compatible current engine does not repeat the supplied-voice engine advice");
  assert.ok(!String(engineMenu.props.title || "").includes(frenchMessages.ai_generator_character_voice_engine_required), "the compatible engine title does not show an unmet restriction");
  for (const option of options.filter(option => option.props.disabled)) {
    assert.match(text(option), /Wan 2\.7/, "each disabled option points to the current supplied-voice engine");
    assert.doesNotMatch(text(option), /Wan 3|HeyGen Video/i);
  }
  for (const locale of ["de-DE", "en-GB", "es-ES", "fr-FR", "it-IT", "nl-NL", "pt-PT", "th-TH", "zh-CN"]) {
    const hint = (JSON.parse(read(`messages/${locale}/media.json`)) as Record<string, string>).ai_generator_character_voice_engine_required;
    assert.match(hint, /Wan 2\.7/, locale);
    assert.match(hint, /Kling/, locale);
    assert.doesNotMatch(hint, /Wan 3|HeyGen Video/i, locale);
  }
  await h.generate(); assert.equal(h.requests.length, 0, "a selected supplied voice without a vocal cannot generate");
  await h.uploadVoice(0); assert.equal(h.uploads.length, 1); assert.equal(h.uploads[0].get("file") instanceof File, true);
  assert.equal(h.quoteInputs.at(-1)!.enabled,true,'the other person retains their explicitly selected AI voice');h.chooseVoice(1,"provided");assert.equal(h.quoteInputs.at(-1)!.enabled,false,'a person explicitly switched to Real cannot borrow the first vocal');await h.uploadVoice(1);assert.equal(h.uploads.length,2);
  await h.generate(); assert.equal(h.requests.length, 0, "the real consent checkbox still gates generation");
  h.consent(); await h.generate(); assert.equal(h.requests.length, 1);
  const request = h.requests[0]; assert.equal(request.videoEngine, "wan27"); assert.equal(request.identityConsent, true); assert.equal(request.withNarration, false);
  assert.equal(request.inspirationImages![0].usage, "inspiration"); assert.equal(request.inspirationImages![0].characterIndex, 1); assert.equal(request.inspirationImages![1].characterIndex, 2);
  assert.equal(request.inspirationImages![0].voiceMode, "provided"); assert.equal(request.inspirationImages![0].voiceSample?.path, h.sample.path);
  assert.doesNotMatch(JSON.stringify(request.inspirationImages![0].voiceSample), /base64|blob:|audio\/webm|data:audio/);
  assert.equal("id" in request.inspirationImages![0], false); h.dispose();
});

test("Free Studio blocks a short Kling voice with an actionable hint while retaining Wan's shorter-sample support", async () => {
  const h = harness("video", "kling", 3); await h.addPhoto(); h.criteria(0, "character", "required");
  h.chooseVoice(0, "provided"); await h.uploadVoice(0); h.consent();
  await h.generate(); assert.equal(h.requests.length, 0);
  assert.match(text(h.tree()), /Pour Kling.*5.*10 secondes/);
  h.selectEngine("wan27"); h.consent(); await h.generate();
  assert.equal(h.requests.length, 1); assert.equal(h.requests[0].videoEngine, "wan27"); h.dispose();
});

test("new cinematic forms carry the explicit mode through quote and the real JSON request without replacing either voice",async()=>{
  const h=harness("video","heygen-avatar",2,{preparedPhotoData:"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL1AAAAAElFTkSuQmCC"});try{
    await h.addPhoto("Alice.png","character");await h.addPhoto("Bob.png","character");
    await h.uploadVoice(0);await h.uploadVoice(1);h.closeSettings();
    assert.equal(h.quoteInputs.at(-1)!.heygenVideoMode,undefined,"a stored API engine alone does not choose the new mode");assert.equal(h.quoteInputs.at(-1)!.enabled,false);
    assert.equal(find(h.renderEngines(),node=>node.type === "select"&&String(node.props.id).endsWith("-engine")).props.value,"");
    await h.invokeGenerateCallback();assert.equal(h.requests.length,0);h.selectHeygenMode("cinematic");
    const quote=h.quoteInputs.at(-1)!;assert.equal(quote.heygenVideoMode,"cinematic");assert.equal(quote.videoResolution,"720p");assert.equal(quote.enabled,true);
    const duration=find(h.renderEngines(),node=>node.type==="select"&&String(node.props.id).endsWith("-duration"));
    const seconds=elements(duration).filter(node=>node.type==="option").map(node=>Number(String(node.props.value).split(":")[0]));
    assert.ok(seconds.length>0&&seconds.every(value=>value>=5&&value<=15));
    await h.generate();const copy=text(h.authorizationDialog());assert.match(copy,/HeyGen/);assert.doesNotMatch(copy,/FLUX|OpenAI/);
    await h.cancelAuthorization();h.consent();await h.generate();assert.equal(h.requests.length,1);
    const request=h.requests[0],body=realRequestBody(request),normalized=contracts.normalizeAiMediaGenerationRequest(body);
    assert.equal(request.heygenVideoMode,"cinematic");assert.equal(body.heygenVideoMode,"cinematic");assert.equal(normalized.heygenVideoMode,"cinematic");
    assert.deepEqual(normalized.inspirationImages.map(image=>image.voiceSample?.path),h.uploadedSamples.map(sample=>sample.path));
  }finally{h.dispose();}
  const legacy=harness("video","heygen-avatar",2,{initialWorkingPanel:{}});try{
    await legacy.addPhoto("ancienne-photo.png","character");legacy.setSound("characters");
    assert.equal(legacy.quoteInputs.at(-1)!.heygenVideoMode,undefined,"a historical panel without the field stays Presenter");
    assert.equal(legacy.quoteInputs.at(-1)!.enabled,false);assert.equal(find(legacy.tree(),node=>node.props["data-media-primary-action"]!==undefined).props.disabled,true);
    assert.equal(find(legacy.renderEngines(),node=>node.type === "select" && String(node.props.id).endsWith("-engine")).props.value,"");
    await legacy.invokeGenerateCallback();assert.equal(legacy.requests.length,0,"imperative and keyboard entry cannot submit a retired standard draft");
    legacy.selectHeygenMode("cinematic");assert.equal(legacy.quoteInputs.at(-1)!.heygenVideoMode,"cinematic");
    assert.equal(legacy.quoteInputs.at(-1)!.enabled,true);assert.equal(legacy.cards().length,1);
  }finally{legacy.dispose();}
});

test("available supplied-voice engines remain selected or can be selected with the corresponding quote and request", async () => {
  for (const engine of voiceRules.AI_MEDIA_CHARACTER_VOICE_VIDEO_ENGINES.filter(models.isAiMediaVideoEngineAvailable)) {
    const preserved = harness("video", engine); await preserved.addPhoto(); preserved.criteria(0, "character", "inspiration"); preserved.chooseVoice(0, "provided");
    assert.equal(preserved.quoteInputs.at(-1)!.videoEngine, engine, "an already supported preferred engine must be preserved"); preserved.dispose();
    const h = harness("video", "omni", engine === "kling" ? 5 : 2); await h.addPhoto(); h.criteria(0, "character", "inspiration"); h.chooseVoice(0, "provided"); await h.uploadVoice(0);
    h.selectEngine(engine); assert.equal(h.quoteInputs.at(-1)!.videoEngine, engine); assert.equal(h.quoteInputs.at(-1)!.hasProvidedCharacterVoice, true);
    assert.equal(h.quoteInputs.at(-1)!.videoResolution, models.getAiMediaVideoModelForCharacterVoice(engine, true,{heygenVideoMode:h.quoteInputs.at(-1)!.heygenVideoMode as "cinematic"|undefined}).defaultResolution);
    const menu = find(h.renderEngines(), (node) => node.type === "select" && String(node.props.id).endsWith("-engine"));
    assert.equal(String(menu.props.value).split(":")[0], engine);
    h.consent(); await h.generate(); assert.equal(h.requests.length, 1); assert.equal(h.requests[0].videoEngine, engine); assert.equal(h.requests[0].teamVideoSpeechMode, "characters");
    assert.equal(h.requests[0].inspirationImages![0].voiceSample?.path, h.sample.path); h.dispose();
  }
});

test("an incompatible hydrated preference stays unchanged until an explicit compatible engine choice with matching quote and request", async () => {
  const script = "Bonjour, nous prenons soin de votre jardin.";
  const h = harness("video", "minimax-h3", 8.4, { realEnginePreference: true, initialPrompt: "Le jardinier présente son jardin. Lumière naturelle." });
  assert.equal(h.storedEnginePreference().videoEngine, "minimax-h3");
  assert.equal(h.storedEnginePreference().videoResolution, "768p");
  await h.addPhoto("photo-jim.png"); h.criteria(0, "character", "required"); h.chooseVoice(0, "provided"); await h.uploadVoice(0);
  assert.equal(h.quoteInputs.at(-1)!.videoEngine, models.restoreAiMediaVideoPreference('minimax-h3','768p').videoEngine);
  assert.equal(h.quoteInputs.at(-1)!.enabled,false);await h.generate();assert.equal(h.requests.length,0);
  assert.equal(h.storedEnginePreference().videoEngine, "minimax-h3", "a voice choice must not overwrite a saved provider");
  h.enterSpeech(script); h.setExactCharacter(0,1); h.setDuration(10);
  assert.equal(h.authorizationDialog(), undefined, "ineligible engines cannot ask for generation permission");
  h.selectEngine("wan27", "1080p"); await h.flush();
  assert.equal(h.storedEnginePreference().videoEngine, "wan27");
  assert.equal(h.storedEnginePreference().videoResolution, "1080p");
  assert.equal(find(h.renderEngines(), node => node.type === "select" && String(node.props.id).endsWith("-engine")).props.value, "wan27:1080p");
  await h.generate(); assert.equal(h.requests.length, 0);
  assert.ok(h.authorizationDialog(), "the compatible engine asks for its own explicit permission");
  const staleConfirmation = h.authorizationConfirmation();
  h.setDuration(8); h.setDuration(10); await h.flush();
  assert.equal(h.authorizationDialog(), undefined, "editing the duration dismisses pending authorization");
  staleConfirmation(); await h.flush(); assert.equal(h.requests.length, 0, "an old confirmation cannot authorize the edited request");
  const quote = h.quoteInputs.at(-1)!;
  assert.equal(quote.videoEngine, "wan27"); assert.equal(quote.videoResolution, "1080p");
  assert.equal(quote.durationSeconds, 10); assert.deepEqual(quote.exactDialogue, [{speaker:"character",characterIndex:1,text:script}]); assert.equal(quote.hasProvidedCharacterVoice, true);
  assert.equal(quoteAiMediaCredits(quote as AiMediaCreditsQuoteInput).totalCredits, 157);
  h.consent(); await h.generate();
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].videoEngine, "wan27"); assert.equal(h.requests[0].videoResolution, "1080p");
  assert.equal(h.requests[0].expectedCredits, 157); assert.deepEqual(h.requests[0].exactDialogue, [{speaker:"character",characterIndex:1,text:script}]);
  assert.equal(h.requests[0].inspirationImages![0].voiceSample?.path, h.sample.path);
  assert.equal(h.requests[0].identityConsent, true);
  h.dispose();
});

test("the actual Free callbacks retain submitted voice samples through recovery edits and pause without relaunching the paid request", async () => {
  for (const phase of ["checking", "paused", "resolved"] as const) for (const change of ["role", "voice", "remove", "replace"] as const) {
    const h = harness("video", "wan27");
    await h.addPhoto(); h.criteria(0, "character", "required"); h.chooseVoice(0, "provided"); await h.uploadVoice(0); h.consent(); await h.generate();
    assert.equal(h.requests.length, 1, "one explicitly authorized submission captures its original sample paths");
    const submittedPath = h.requests[0].inspirationImages![0].voiceSample!.path;
    assert.equal(submittedPath, h.sample.path);
    h.beginRecoveryChecking();
    if (phase !== "checking") h.pauseRecoveryChecking();
    if (phase === "resolved") h.clearRecoveryState();
    if (change === "role") h.criteria(0, "environment", "inspiration");
    else if (change === "voice") h.chooseVoice(0, "ai");
    else if (change === "remove") h.removePhoto(0);
    else {
      h.renderVoice(0);h.removePoolVocal();
      assert.deepEqual(h.deleted, [], `${phase}/replace: removing the draft assignment cannot release submitted audio`);
      await h.uploadVoice(0);
    }
    assert.deepEqual(h.deleted, [], `${phase}/${change}: original submitted audio is retained for existing expiry`);
    assert.equal(h.requests.length, 1, "editing or pausing never starts another request");
    assert.equal(h.requests[0].inspirationImages![0].voiceSample!.path, submittedPath, "the submitted request keeps its own immutable audio association");
    h.dispose();
  }
});

test("Free recovery hydration and ordinary AI changes preserve the independent vocal until its explicit removal", async () => {
  for (const pending of [true, false]) {
    const h = harness("video", "wan27"); await h.addPhoto(); h.criteria(0, "character", "required"); h.chooseVoice(0, "provided"); await h.uploadVoice(0);
    if (pending) { h.beginRecoveryChecking(); h.pauseRecoveryChecking(); }
    h.chooseVoice(0, "ai");
    assert.deepEqual(h.deleted, [], "AI only makes the reusable source inactive");
    assert.ok((h.voiceProfiles() as Array<{ target: unknown }>)[0].target, 'the photo binding survives the source toggle');
    h.chooseVoice(0,"provided");h.renderVoice(0);h.removePoolVocal();
    assert.deepEqual(h.deleted, pending ? [] : [h.sample.path], "only explicit source removal releases an unsubmitted vocal");
    assert.equal(h.requests.length, 0);
    h.dispose();
  }
});

test("two row-assigned real voices enable automatic dialogue without requiring an active editing cursor",async()=>{
  for(const engine of ["wan27","kling"] as const){
    const h=harness("video",engine,8);
    try{
      await h.addPhoto("Alice.png","character");await h.addPhoto("Bob.png","character");await h.uploadVoice(0);await h.uploadVoice(1);
      h.closeSettings();assert.deepEqual(h.voiceSnapshot().voiceReferences.map(reference=>reference.voiceMode),["provided","provided"]);
      await h.generate();assert.equal(h.requests.length,0,"assigning real sources never grants permission");
      h.consent();await h.generate();assert.equal(h.requests.length,1);
      assert.deepEqual(h.requests[0].inspirationImages!.map(reference=>reference.voiceSample?.path),h.uploadedSamples.map(sample=>sample.path));
      assert.equal(h.requests[0].videoEngine,engine);assert.equal(h.requests[0].spokenScript,undefined);
    }finally{h.dispose();}
  }
});

test("native voice selection applies only to the explicitly selected photo and cannot alter the other character", async () => {
  const h=harness("video","kling",7);
  try {
    await h.addPhoto("Alice.png","character");await h.addPhoto("Bob.png","character");h.setSound("characters");
    const [alice,bob]=h.voiceSnapshot().voiceReferences;
    h.selectVoicePerson(alice.id);let entry=h.formNative();
    const select=JSON.stringify({field:"voiceMode",value:"provided"});
    entry.handlers.select.invoke(select);h.render();
    assert.deepEqual(h.voiceSnapshot().voiceReferences.map(reference=>reference.voiceMode),["provided","ai"]);
    await h.uploadVoice(0);const profiles=structuredClone(h.voiceProfiles());
    h.selectVoicePerson(bob.id);entry=h.formNative();entry.handlers.select.invoke(JSON.stringify({field:"voiceMode",value:"ai"}));h.render();
    assert.deepEqual(h.voiceSnapshot().voiceReferences.map(reference=>reference.voiceMode),["provided","ai"]);
    assert.deepEqual(h.voiceProfiles(),profiles);assert.deepEqual(h.deleted,[]);assert.equal(h.requests.length,0);
  }finally{h.dispose();}
});

test("individual real and AI selections persist in shared settings without changing photo identities", async () => {
  const h=harness("video","heygen-avatar",7);
  try {
    await h.addPhoto("Alice.png","character");await h.addPhoto("Bob.png","character");h.setSound("characters");
    const ids=h.voiceSnapshot().voiceReferences.map(reference=>reference.id);
    await h.uploadVoice(0);changeAiVoiceControl(h,"gender",ids[1],"male");changeAiVoiceControl(h,"variant",ids[1],"Puck");
    const profiles=structuredClone(h.voiceProfiles());h.closeSettings();h.openAudioSettings();
    assert.deepEqual(h.voiceSnapshot().voiceReferences.map(reference=>reference.id),ids);
    assert.deepEqual(h.voiceSnapshot().voiceReferences.map(reference=>reference.voiceMode),["provided","ai"]);
    assert.deepEqual(h.voiceProfiles(),profiles);
    assert.equal(find(h.tree(),node=>node.props["data-character-ai-gender"]===ids[1]).props.value,"male");
    assert.equal(find(h.tree(),node=>node.props["data-character-ai-variant"]===ids[1]).props.value,"Puck");
    assert.equal(h.uploads.length,1);assert.deepEqual(h.deleted,[]);
  }finally{h.dispose();}
});

test("one explicit generation dialog authorizes required people and their distinct voices on every supported engine",async()=>{
 for(const engine of voiceRules.AI_MEDIA_CHARACTER_VOICE_VIDEO_ENGINES.filter(models.isAiMediaVideoEngineAvailable)){
  const h=harness('video',engine,engine==='kling'?5:2);try{
   await h.addPhoto('moi.png','character');await h.addPhoto('mon-epouse.png','character');await h.uploadVoice(0);await h.uploadVoice(1);
   if(engine==='heygen-avatar'){h.enterSpeech('Bonjour de notre atelier.');h.setExactCharacter(0,1);h.addExactRow();h.setExactText(1,'Bienvenue à tous.');h.setExactCharacter(1,2);h.closeExact();h.closeSettings();}
   if(engine==='heygen-avatar')h.selectHeygenMode('cinematic');
   assert.equal(elements(h.tree()).some(node=>node.props['data-media-final-authorization']!==undefined),false);
   assert.equal(find(h.tree(),node=>node.type==='preview').props.regenerationConsents,undefined);
   assert.equal(h.authorizationDialog(),undefined);await h.generate();assert.equal(h.requests.length,0);assert.ok(h.authorizationDialog());
   const label='ai_generator_final_authorization_voices_label';
   const expected=frenchMessages[label].replace(/\{provider\}/g,models.getAiMediaVideoModelForCharacterVoice(engine,true).providerLabel).replace(/\{preparationProvider\}/g,"FLUX.2 Pro");
   assert.ok(text(h.authorizationDialog()).includes(expected));assert.equal(elements(h.authorizationDialog()).some(node=>node.type==='input'&&node.props.type==='checkbox'),false);
   await h.cancelAuthorization();assert.equal(h.requests.length,0);assert.equal(h.authorizationDialog(),undefined);
   h.consent();await h.generate();assert.equal(h.requests.length,1);
   const request=h.requests[0];assert.equal(request.videoEngine,engine);assert.equal(request.identityMode,'reference_team');assert.equal(request.identityConsent,true);assert.equal(request.teamVideoProviderConsent,engine);assert.equal(request.withNarration,false);
   if(engine==='heygen-avatar')assert.equal(request.heygenVideoMode,'cinematic');
   for(const[index,name]of['moi.png','mon-epouse.png'].entries()){const ref=request.inspirationImages![index];assert.equal(ref.name,name);assert.equal(ref.characterIndex,index+1);assert.equal(ref.voiceMode,'provided');assert.equal(ref.voiceSample?.path,h.uploadedSamples[index].path);}
  }finally{h.dispose();}
 }
});

test("the Cinematic choice authorizes original photos directly to HeyGen while retired standard drafts cannot create new requests",async()=>{
 for(const providedVoice of [false,true]){
  const h=harness('video','heygen-avatar',5);try{
   await h.addPhoto('portrait.png','character');h.setSound('characters');if(providedVoice)await h.uploadVoice(0);
   h.selectHeygenMode('cinematic');
   await h.generate();assert.equal(h.requests.length,0);const copy=text(h.authorizationDialog());
   assert.match(copy,/photos.*HeyGen/);assert.doesNotMatch(copy,/FLUX|OpenAI|\{(?:provider|preparationProvider)\}/);
   if(providedVoice)assert.match(copy,/vocaux/);else assert.doesNotMatch(copy,/vocaux/);
   assert.equal(elements(h.authorizationDialog()).some(node=>node.type==='input'&&node.props.type==='checkbox'),false,'the existing single authorization is preserved');
   await h.cancelAuthorization();assert.equal(h.requests.length,0);
   h.consent();await h.generate();assert.equal(h.requests.length,1);assert.equal(h.requests[0].identityConsent,true);
   assert.equal(h.requests[0].teamVideoProviderConsent,undefined,'the existing single-person consent protocol is unchanged');
  }finally{h.dispose();}
 }
 for(const [source,speech]of [['booster','characters'],['studio','voiceover']] as const){
  const h=harness('video','heygen-avatar',5,{source,initialWorkingPanel:{}});try{
   await h.addPhoto('portrait.png','character');h.setSound(speech);
   if(speech==='voiceover'){h.enterSpeech('Bonjour, bienvenue.');h.setExactSpeaker(0,'ai_voice');}
   await h.generate();
   assert.equal(h.quoteInputs.at(-1)!.enabled,false);assert.equal(h.quoteInputs.at(-1)!.heygenVideoMode,undefined);
   assert.equal(h.authorizationDialog(),undefined);await h.invokeGenerateCallback();assert.equal(h.requests.length,0);
   assert.equal(h.cards().length,1);assert.equal(elements(h.renderEngines()).some(node=>node.type === 'option' && /^heygen-avatar:\d+p$/.test(String(node.props.value))),false);
  }finally{h.dispose();}
 }
});

test("scene preparation recipients are translated while standard consent copy stays available",()=>{
 for(const locale of ['fr-FR','en-GB','de-DE','es-ES','it-IT','nl-NL','pt-PT','th-TH','zh-CN']){
  const catalog=JSON.parse(read(`messages/${locale}/media.json`)) as Record<string,string>;
  for(const key of ['ai_generator_heygen_scene_images_label','ai_generator_heygen_scene_voices_label','ai_generator_heygen_scene_hint']){
   assert.match(catalog[key],/\{preparationProvider\}/);assert.match(catalog[key],/\{provider\}/);
  }
  assert.doesNotMatch(catalog.ai_generator_final_authorization_images_label,/FLUX/);
  assert.doesNotMatch(catalog.ai_generator_final_authorization_voices_label,/FLUX/);
 }
 const guided=read('app/dashboard/_components/MediaGenerator.tsx');
 assert.match(guided,/const heygenScenePreparation = kind === "video" && source === "studio" && selectedVideoEngine === "heygen-avatar" && !heygenVideoMode && teamVideoSpeechMode === "characters" && hasCharacterReferences;/);
 const hint=guided.slice(guided.indexOf('<small id="ai-media-footer-consent-hint">'),guided.indexOf('</small>',guided.indexOf('<small id="ai-media-footer-consent-hint">')));
 assert.match(hint,/heygenScenePreparation\s*\|\|\s*brandScenePreparation\s*\? "ai_generator_heygen_scene_hint"/);
 assert.match(hint,/preparationProvider:\s*heygenScenePreparation\s*\? "FLUX\.2 Pro" : "OpenAI"/);
 assert.match(hint,/ai_generator_identity_consent_hint_team_video_cinematic/);assert.match(hint,/ai_generator_identity_consent_hint_image/);assert.match(hint,/ai_generator_identity_consent_hint_video/);
});

test("Studio photo consent names OpenAI only when its requested profile-logo scene requires that image recipient",async()=>{
  for(const engine of ["omni","kling-flash"] as const){
    const h=harness("video",engine,2,{profileLogo:true,initialPrompt:"Une personne marche dans un jardin."});try{
      await h.addPhoto("personne.png","character");h.setSound("characters");
      await h.generate();assert.equal(h.requests.length,0);const copy=text(h.authorizationDialog());
      assert.doesNotMatch(copy,/\{(?:provider|preparationProvider)\}/);
      if(engine==="omni"){
        assert.match(copy,/photos à OpenAI/);assert.match(copy,/scène.*Google/);assert.doesNotMatch(copy,/FLUX/);
        await h.cancelAuthorization();
        (businessDnaCheckbox(h).props.onChange as (event:unknown)=>void)({target:{checked:false}});h.render();
        await h.generate();assert.equal(h.requests.length,0);assert.doesNotMatch(text(h.authorizationDialog()),/OpenAI|FLUX/);
      }else{assert.match(copy,/photos à Kling/);assert.doesNotMatch(copy,/OpenAI|FLUX/);}
    }finally{h.dispose();}
  }
});

test("photo-only authorization is requested at Generate and keeps adult image rights and provider permission",async()=>{
 const empty=harness('image');try{await empty.generate();assert.equal(empty.requests.length,1);assert.equal(empty.authorizationDialog(),undefined);}finally{empty.dispose();}
 for(const kind of ['image','video'] as const){const h=harness(kind,'wan27');try{
  await h.addPhoto('portrait.png','character');assert.equal(elements(h.tree()).some(node=>node.props['data-media-final-authorization']!==undefined),false);
  await h.generate();assert.equal(h.requests.length,0);const provider=kind==='video'?models.getAiMediaVideoModel('wan27').providerLabel:models.getAiMediaImageModel('openai').providerLabel;
  assert.ok(text(h.authorizationDialog()).includes('J’autorise l’envoi des photos à '+provider+' pour cette génération.'));assert.ok(text(h.authorizationDialog()).includes('chaque personne représentée est majeure'));assert.doesNotMatch(text(h.authorizationDialog()),/sa voix|vocaux/);
  h.consent();await h.generate();assert.equal(h.requests.length,1);assert.equal(h.requests[0].identityConsent,true);assert.equal(h.requests[0].teamVideoProviderConsent,undefined);
 }finally{h.dispose();}}
});

test("changed context invalidates pending person authorization and stale confirmation cannot generate",async()=>{
 for(const mutation of ['photo','voice','role','engine','prompt','account','missing-gender','video-text','video-text-position','video-text-enabled'] as const){const h=harness('video','wan27',7,{chooseCharacterGender:mutation!=='missing-gender'});try{
  await h.addPhoto('portrait.png','character');if(mutation==='missing-gender')changeAiVoiceControl(h,'gender',h.voiceSnapshot().voiceReferences[0].id,'male');
  let textMutation: ((event: unknown) => void) | undefined;
  if(mutation.startsWith('video-text')){
   openTextSettings(h);changeVideoText(h,'data-media-text-enabled',true);changeVideoText(h,'data-media-text-value','Offre — 39,90 €');
   const attribute=mutation==='video-text-position'?'data-media-text-position':mutation==='video-text-enabled'?'data-media-text-enabled':'data-media-text-value';
   textMutation=find(h.tree(),node=>node.props[attribute]!==undefined).props.onChange as (event:unknown)=>void;
   h.closeSettings();
  }
  await h.generate();assert.ok(h.authorizationDialog());const stale=h.authorizationConfirmation();
  if(mutation==='photo')await h.addPhoto('decor.png','environment');else if(mutation==='voice')await h.uploadVoice(0);else if(mutation==='role')h.criteria(0,'character','inspiration');else if(mutation==='engine')h.changePreferredVideoEngine('heygen-avatar');else if(mutation==='prompt')h.enterPrompt('Un autre scénario dans notre atelier.');else if(mutation==='missing-gender'){
   await h.addPhoto('new-speaker.png','character');
   assert.equal(h.authorizationDialog(),undefined,'a new unconfigured speaker dismisses the pending authorization');
   assert.equal(h.quoteInputs.at(-1)!.enabled,false);assertMissingCharacterGender(h,[h.voiceSnapshot().voiceReferences[1].id]);
  }else if(textMutation){
   // Invoke the captured real input callback without closing/reopening a modal:
   // the text change itself must invalidate the outstanding authorization.
   textMutation({target:mutation==='video-text-enabled'?{checked:false}:{value:mutation==='video-text-position'?'top':'Nouvelle offre — 49,90 €'}});h.render();
   assert.equal(h.authorizationDialog(),undefined,mutation+': changing display text invalidates pending consent');
  }else h.changeAccount();
  await Promise.resolve(stale()).catch(()=>{});await h.flush();assert.equal(h.requests.length,0,mutation+': an old dialog cannot grant the new request');
 }finally{h.dispose();}}
 const h=harness('video','wan27');try{await h.addPhoto('portrait.png','character');for(const forged of [true,{isTrusted:true},{confirmed:true}]){await h.invokeUntrustedGenerate(forged);assert.equal(h.requests.length,0);assert.ok(h.authorizationDialog());await h.cancelAuthorization();}
  await h.generate();const cancelled=h.authorizationConfirmation();await h.cancelAuthorization();await h.generate();await Promise.resolve(cancelled()).catch(()=>{});await h.flush();assert.equal(h.requests.length,0,'a cancelled button cannot approve a later dialog for the same draft');
  const confirm=h.authorizationConfirmation();confirm();confirm();await h.flush();assert.equal(h.requests.length,1,'double confirmation submits exactly one request');
 }finally{h.dispose();}
});

test("regeneration uses the same explicit authorization dialog and supplies both server consent fields",async()=>{
 const h=harness('video','wan27');try{await h.addPhoto('premier.png','character');await h.addPhoto('second.png','character');
  h.regenerationConsent(true);await h.invokeGenerateCallback();assert.equal(h.requests.length,1);assert.equal(h.requests[0].identityConsent,true);assert.equal(h.requests[0].teamVideoProviderConsent,'wan27');
  assert.equal(find(h.tree(),node=>node.type==='preview').props.regenerationConsents,undefined);await h.invokeGenerateCallback();assert.equal(h.requests.length,1);assert.ok(h.authorizationDialog());await h.cancelAuthorization();assert.equal(h.requests.length,1);
 }finally{h.dispose();}
});

test("a failed recovery keeps its explicit attempt authorization while completed recovery or abandonment revokes it for a new generation",async()=>{
 for(const action of ['recover','abandon']){const h=harness('video','wan27');try{await h.addPhoto('premier.png','character');await h.addPhoto('second.png','character');h.consent();h.failNextGenerationForRecovery();await h.generate();assert.equal(h.requests.length,1);assert.equal(h.requests[0].identityConsent,true);assert.equal(h.authorizationDialog(),undefined);
  h.setRecoveryFailure(true);if(action==='recover')await h.generate();else await h.abandonRecovery();assert.equal(h.requests.length,1);assert.equal(h.authorizationDialog(),undefined);
  h.setRecoveryFailure(false);if(action==='recover'){await h.generate();h.editRecovered();await h.invokeGenerateCallback();}else {await h.abandonRecovery();await h.generate();}assert.equal(h.requests.length,1);assert.ok(h.authorizationDialog(),action+': a fresh generation must request a new explicit authorization');await h.cancelAuthorization();assert.equal(h.requests.length,1,'recovery and cancellation never resubmit a paid generation');
 }finally{h.dispose();}}
});

test("retired HeyGen is absent from regular and supplied-voice menus and their information guide", async () => {
  const h = harness("video", "wan27"); await h.addPhoto(); h.criteria(0, "character", "inspiration"); h.chooseVoice(0, "provided");
  let menu = find(h.renderEngines(), (node) => node.type === "select" && String(node.props.id).endsWith("-engine"));
  assert.ok(!elements(menu).some((node) => node.type === "option" && String(node.props.value).startsWith("heygen:")));
  assert.doesNotMatch(text(h.renderEngineInfo()), /HeyGen Video/i);
  h.chooseVoice(0, "ai"); menu = find(h.renderEngines(), (node) => node.type === "select" && String(node.props.id).endsWith("-engine"));
  assert.ok(!elements(menu).some((node) => node.type === "option" && String(node.props.value).startsWith("heygen:")));
  assert.doesNotMatch(text(h.renderEngineInfo()), /HeyGen Video/i); h.dispose();
});

test("Wan2.7 keeps two independent eight-second supplied voices without the retired Wan3 shared cap", async () => {
  const h = harness("video", "wan27", 8);
  try {
    await h.addPhoto("premier.png"); await h.addPhoto("deuxieme.png");
    for (let index = 0; index < 2; index++) { h.criteria(index, "character", "inspiration"); h.chooseVoice(index, "provided"); await h.uploadVoice(index); }
    assert.equal(h.quoteInputs.at(-1)!.videoEngine, "wan27");
    assert.equal(h.uploadedSamples.reduce((total, sample) => total + sample.durationSeconds, 0), 16);
    const menu = find(h.renderEngines(), node => node.type === "select" && String(node.props.id).endsWith("-engine"));
    for (const quality of ["720p", "1080p"]) assert.equal(find(menu, node => node.type === "option" && node.props.value === `wan27:${quality}`).props.disabled, false);
    assert.equal(elements(menu).some(node => node.type === "option" && String(node.props.value).startsWith("wan3:")), false);
    assert.equal(text(h.tree()).includes("ai_generator_character_voice_wan3_duration_limit"), false);
    await h.generate(); assert.equal(h.requests.length, 0, "supplied voices still require explicit authorization");
    h.consent(); await h.generate(); assert.equal(h.requests.length, 1); assert.equal(h.requests[0].videoEngine, "wan27");
    assert.deepEqual(h.requests[0].inspirationImages!.map(image => image.voiceSample?.path), h.uploadedSamples.map(sample => sample.path));
    assert.deepEqual(h.deleted, []);
  } finally { h.dispose(); }
});

test("retired Wan3 selector and stale native payloads cannot partially alter people voices or consent", async () => {
  const h = harness("video", "wan27", 8);
  try {
    await h.addPhoto("premier.png"); await h.addPhoto("deuxieme.png");
    for (let index = 0; index < 2; index++) { h.criteria(index, "character", "required"); h.chooseVoice(index, "provided"); await h.uploadVoice(index); }
    assert.equal(h.authorizationDialog(),undefined);
    const selected = JSON.stringify(h.formNative().snapshot);
    h.selectEngine("wan3");
    assert.equal(h.formNative().snapshot.videoEngine, "wan27");
    assert.equal(JSON.stringify(h.formNative().snapshot), selected, "a forged old engine selector event cannot apply a partial change");
    assert.equal(h.authorizationDialog(),undefined,"a rejected selector event cannot grant human authorization");
    h.changePreferredVideoEngine("wan3");
    assert.equal(h.authorizationDialog(),undefined,"an external effective-engine change cannot grant human authorization");
    const stale = h.formNative(), before = JSON.stringify(stale.snapshot);
    assert.equal(stale.snapshot.videoEngine, "wan3");
    const person = (stale.snapshot.voiceReferences as Array<{ id: string }>)[0].id;
    for (const selection of [{ field: "voiceReferenceId", value: person }, { field: "withSubtitles", value: false }]) {
      const encoded = JSON.stringify(selection);
      assert.throws(() => stale.handlers.select.invoke(encoded), /studio_form_unavailable/);
      h.render(); assert.equal(JSON.stringify(h.formNative().snapshot), before);
      assert.equal(stale.handlers.select.matches(h.formNative().snapshot, encoded), false);
    }
    assert.equal(h.requests.length, 0); assert.equal(h.uploads.length, 2); assert.deepEqual(h.deleted, []);
    h.selectEngine("wan27"); h.consent(); await h.generate();
    assert.equal(h.requests.length, 1); assert.equal(h.requests[0].videoEngine, "wan27");
    assert.deepEqual(h.requests[0].inspirationImages!.map(image => image.voiceSample?.path), h.uploadedSamples.map(sample => sample.path));
  } finally { h.dispose(); }
});

test("voice Inspiration retains permission and its reusable source while silent requests omit inactive character voices", async () => {
  const h = harness('video','wan27'); await h.addPhoto(); h.criteria(0, "character", "inspiration"); h.chooseVoice(0, "provided"); await h.uploadVoice(0);
  assert.equal(h.quoteInputs.at(-1)!.identityMode, "auto"); await h.generate();assert.equal(h.requests.length,0);assert.match(text(h.authorizationDialog()), /son image et sa voix/);await h.cancelAuthorization();
  h.consent(); h.setSound("silent"); await h.generate(); assert.equal(h.requests.length, 1); assert.equal(h.requests[0].inspirationImages![0].voiceSample, undefined); assert.deepEqual(h.deleted, []);
  h.setSound("characters"); h.consent(); await h.generate(); assert.equal(h.requests[1].identityMode, "auto"); assert.equal(h.requests[1].identityConsent, true); assert.equal(h.requests[1].inspirationImages![0].voiceSample!.path, h.sample.path); h.dispose();
});

test("switching back to AI restores regular engines, and pending voice uploads lock the actual Free editor and clear on account change", async () => {
  const h = harness(); await h.addPhoto(); h.criteria(0, "character", "inspiration"); h.chooseVoice(0, "provided"); await h.uploadVoice(0); h.chooseVoice(0, "ai");
  assert.equal(h.quoteInputs.at(-1)!.videoEngine, "omni"); assert.equal(h.deleted.length, 0); assert.equal((h.voiceProfiles() as unknown[]).length, 1);
  h.chooseVoice(0, "provided");
  await h.addPhoto("nouveau-personnage.png", "character");
  assert.equal((h.voiceProfiles() as unknown[]).length, 1, "a pending import for another person preserves the existing source");
  assert.equal(h.deleted.length, 0);
  h.deferVoiceUpload(); const pending = h.uploadVoice(1); await h.flush();
  assert.equal(find(h.tree(), (node) => node.type === "textarea").props.disabled, true);
  h.changeAccount(); assert.equal(h.cards().length, 0); h.finishVoiceUpload(); await pending;
  assert.equal(h.cards().length, 0); assert.equal(h.requests.length, 0);
  assert.ok(!h.deleted.includes(h.sample.path), "account invalidation never deletes the other person's existing reusable vocal");h.dispose();
});


test("two supplied voices follow stable photos when Exact starts from the explicit character choice",async()=>{
 const h=harness('video','kling',7,{initialPrompt:'Deux personnes entretiennent un jardin.'});try{
 await h.addPhoto('homme.png','character');await h.addPhoto('femme.png','character');h.chooseVoice(0,'provided');await h.uploadVoice(0);h.chooseVoice(1,'provided');await h.uploadVoice(1);h.closePool();h.selectEngine('kling','720p');h.setDuration(16);h.setSound('characters');
 const first='Les feuilles tombent et votre jardin a besoin d’entretien',second='Nous sommes là pour vous donner un coup de main !';h.enterSpeech(first);h.setExactCharacter(0,1);h.addExactRow();h.setExactText(1,second);h.setExactCharacter(1,2);
 const expected=[{speaker:'character',characterIndex:1,text:first},{speaker:'character',characterIndex:2,text:second}];assert.equal(h.quoteInputs.at(-1)!.enabled,true,'the same canonical photo slots pass the actual speech preflight');assert.equal(h.quoteInputs.at(-1)!.withNarration,false);assert.equal(h.quoteInputs.at(-1)!.hasProvidedCharacterVoice,true);assert.deepEqual(h.quoteInputs.at(-1)!.exactDialogue,expected);assert.deepEqual(h.quoteInputs.at(-1)!.inspirationImages,[{role:'character',usage:'required',characterIndex:1,characterName:undefined},{role:'character',usage:'required',characterIndex:2,characterName:undefined}]);assert.equal(h.voiceSnapshot().speechMode,'characters','Exact retains the selected global speech mode');h.consent();await h.generate();assert.equal(h.requests.length,1);
 const actual=h.requests[0];assert.deepEqual(actual.exactDialogue,expected);assert.equal(Object.hasOwn(actual,'spokenScript'),false);assert.equal(actual.withNarration,false);assert.equal(actual.teamVideoSpeechMode,'characters');assert.equal(actual.videoEngine,'kling');assert.equal(actual.videoResolution,'720p');assert.equal(actual.durationSeconds,16);assert.deepEqual(actual.inspirationImages!.map(image=>[image.characterIndex,image.voiceSample!.path]),[[1,h.uploadedSamples[0].path],[2,h.uploadedSamples[1].path]]);
 const normalized=contracts.normalizeAiMediaGenerationRequest({...actual,requestId:'synthetic-structured-parent',inspirationImages:actual.inspirationImages!.map(image=>({...image,data:'A'.repeat(64)}))});assert.deepEqual(normalized.exactDialogue,expected);assert.equal(normalized.withNarration,false);
 }finally{h.dispose();}
});

test("mixed offscreen AI and a character preserve ordered targets and removed photos cannot be replaced implicitly",async()=>{
 const h=harness('video','kling',7,{initialPrompt:'Un jardin en automne.'});try{await h.addPhoto('premiere.png','character');await h.addPhoto('seconde.png','character');h.setSound('characters');h.setDuration(16);h.setSound('voiceover');h.enterSpeech('Bienvenue dans notre jardin.');h.setExactSpeaker(0,'ai_voice');h.addExactRow();h.setExactText(1,'Les feuilles sont magnifiques.');h.setExactCharacter(1,2);const expected=[{speaker:'ai_voice',text:'Bienvenue dans notre jardin.'},{speaker:'character',characterIndex:2,text:'Les feuilles sont magnifiques.'}];assert.deepEqual(h.quoteInputs.at(-1)!.exactDialogue,expected);assert.equal(h.quoteInputs.at(-1)!.withNarration,false);assert.equal(h.quoteInputs.at(-1)!.enabled,true);h.consent();await h.generate();assert.equal(h.requests.length,1);assert.deepEqual(h.requests[0].exactDialogue,expected);assert.equal(h.requests[0].withNarration,false);h.removePhoto(1);assert.equal(h.quoteInputs.at(-1)!.enabled,false);h.consent();await h.invokeGenerateCallback();assert.equal(h.requests.length,1);assert.equal((h.exactNative().snapshot.rows as exactEditor.MediaExactDialogueRow[])[1].speaker,'character','the missing stable target remains visible for explicit repair');}finally{h.dispose();}
});

test('explicit per-person voice and Auto/Exact choices preserve both bindings and align the actual JSON request, preflight and credit quote',async()=>{
 const h=harness('video','kling',7,{realEnginePreference:true,initialPrompt:'Deux personnes présentent un jardin.'});
 try{
  await h.addPhoto('David.png','character');await h.addPhoto('Kathia.png','character');h.chooseVoice(0,'provided');await h.uploadVoice(0);await h.uploadVoice(1);h.closePool();h.selectEngine('kling','1080p');h.setDuration(16);
  const profiles=structuredClone(h.voiceProfiles()),paths=h.uploadedSamples.map(sample=>sample.path),preference=structuredClone(h.storedEnginePreference());
  h.enterSpeech('Bonjour de David.');assert.equal((h.exactNative().snapshot.rows as exactEditor.MediaExactDialogueRow[])[0].characterId,h.voiceSnapshot().voiceReferences[1].id,'first Exact line respects the actual current editing target');
  h.setExactCharacter(0,1);h.addExactRow();h.setExactText(1,'Bonjour de Kathia.');h.setExactCharacter(1,2);
  const rows=structuredClone(h.exactNative().snapshot.rows);
  const keys=new Map<string,string>();
  for(const exact of [false,true])for(const source of ['provided','ai','provided'] as const){
   if(exact)h.addSpeech();else h.removeSpeech();for(const index of [0,1])h.chooseVoice(index,source);
   assert.equal(h.voiceSnapshot().voiceMode,source);assert.deepEqual(h.voiceSnapshot().voiceReferences.map(reference=>reference.voiceMode),[source,source]);
   assert.deepEqual(h.voiceProfiles(),profiles);assert.equal(h.uploads.length,2);assert.deepEqual(h.storedEnginePreference(),preference);
   const quote=h.quoteInputs.at(-1)!;assert.equal(quote.enabled,true);assert.equal(quote.videoEngine,'kling');assert.equal(quote.hasProvidedCharacterVoice,source==='provided');
   if(exact)assert.deepEqual(quote.exactDialogue,[{speaker:'character',characterIndex:1,text:'Bonjour de David.'},{speaker:'character',characterIndex:2,text:'Bonjour de Kathia.'}]);else assert.equal(Object.hasOwn(quote,'exactDialogue'),false);
   h.consent();await h.generate();const client=h.requests.at(-1)!;assert.equal(client.expectedCredits,quoteAiMediaCredits(quote as AiMediaCreditsQuoteInput).totalCredits);
   const body=realRequestBody(client);const normalized=contracts.normalizeAiMediaGenerationRequest({...body,inspirationImages:(body.inspirationImages as Array<Record<string,unknown>>).map(image=>({...image,data:'A'.repeat(64)}))});
   assert.equal(normalized.teamVideoSpeechMode,'characters');assert.equal(normalized.videoEngine,'kling');assert.equal(normalized.withNarration,false);assert.equal(Object.hasOwn(body,'exactDialogue'),exact);
   assert.deepEqual(normalized.inspirationImages.map(image=>image.voiceSample?.path),source==='provided'?paths:[undefined,undefined]);
   assert.equal(voiceRules.hasProvidedAiMediaCharacterVoice(normalized.inspirationImages),source==='provided');
   const key=requestClient.buildGenerationAttemptKey({...client,identityReferenceSetId:'synthetic-stable-reference-set'},client.idea),label=`${exact}:${source}`;
   if(keys.has(label))assert.equal(key,keys.get(label),'at a constant authorization context, the restored vocal intent has the same fingerprint');else keys.set(label,key);
  }
  assert.notEqual(keys.get('true:provided'),keys.get('true:ai'));assert.notEqual(keys.get('false:provided'),keys.get('false:ai'));
  assert.deepEqual(h.exactNative().snapshot.rows,rows);assert.deepEqual(h.deleted,[]);
  h.setSound('silent');const silentQuote=h.quoteInputs.at(-1)!;assert.equal(silentQuote.withNarration,false);assert.equal(silentQuote.hasProvidedCharacterVoice,false);assert.equal(Object.hasOwn(silentQuote,'exactDialogue'),false);
  h.consent();await h.generate();const silent=realRequestBody(h.requests.at(-1)!);assert.equal(Object.hasOwn(silent,'exactDialogue'),false);assert.equal(silent.withNarration,false);assert.ok((silent.inspirationImages as Array<{voiceSample?:unknown}>).every(image=>!image.voiceSample));
  h.setSound('characters');assert.equal(h.voiceSnapshot().voiceMode,'provided');assert.deepEqual(h.exactNative().snapshot.rows,rows);assert.deepEqual(h.voiceProfiles(),profiles);
 }finally{h.dispose();}
});

test('adding or removing an offscreen voice preserves each real character and every ordered word',async()=>{
 const h=harness('video','kling',7,{initialPrompt:'Deux personnes dans un jardin.'});try{
  await h.addPhoto('David.png','character');await h.addPhoto('Kathia.png','character');await h.uploadVoice(0);await h.uploadVoice(1);h.setDuration(16);
  h.enterSpeech('Bonjour David.');h.setExactCharacter(0,1);h.addExactRow();h.setExactText(1,'Bonjour Kathia.');h.setExactCharacter(1,2);
  const before=structuredClone(h.exactNative().snapshot.rows),profiles=structuredClone(h.voiceProfiles());
  h.setSound('voiceover');assert.deepEqual(h.exactNative().snapshot.rows,before);h.chooseMainVoice('provided');assert.deepEqual(h.exactNative().snapshot.rows,before);
  h.addExactRow();h.setExactText(2,'Bienvenue à tous.');h.setExactSpeaker(2,'provided_voice');assert.equal(h.quoteInputs.at(-1)!.enabled,false,'unsupported real narration cannot borrow a character sample');
  h.chooseMainVoice('ai');h.openScriptSettings();assert.equal((h.exactNative().snapshot.rows as exactEditor.MediaExactDialogueRow[])[2].speaker,'ai_voice');assert.deepEqual((h.exactNative().snapshot.rows as exactEditor.MediaExactDialogueRow[]).slice(0,2),before);
  assert.equal(h.quoteInputs.at(-1)!.hasProvidedCharacterVoice,true);assert.equal(h.quoteInputs.at(-1)!.withNarration,false);assert.equal(h.quoteInputs.at(-1)!.enabled,true);
  h.consent();await h.generate();assert.equal(h.requests.length,1);assert.deepEqual(h.requests[0].exactDialogue,[{speaker:'character',characterIndex:1,text:'Bonjour David.'},{speaker:'character',characterIndex:2,text:'Bonjour Kathia.'},{speaker:'ai_voice',text:'Bienvenue à tous.'}]);
  h.setSound('characters');const rows=h.exactNative().snapshot.rows as exactEditor.MediaExactDialogueRow[];assert.equal(rows[2].speaker,'unassigned');assert.equal(rows[2].text,'Bienvenue à tous.');assert.deepEqual(rows.slice(0,2),before);assert.equal(h.quoteInputs.at(-1)!.enabled,false);
  h.setExactCharacter(2,1);assert.equal(h.quoteInputs.at(-1)!.enabled,true);assert.deepEqual(h.voiceProfiles(),profiles);assert.deepEqual(h.deleted,[]);
 }finally{h.dispose();}
});


test("Free quotes receive the effective brief used for video speech or image logo compatibility", async () => {
  const brief='David présente notre entreprise dans un jardin lumineux.';
  const h=harness('video','heygen-avatar',8,{initialPrompt:brief,realEnginePreference:true});
  try {
    await h.addPhoto('David.png','character');h.setSound('characters');h.enterSpeech('Bienvenue dans notre jardin.');h.setExactCharacter(0,1);
    h.selectHeygenMode('cinematic');
    const quote=h.quoteInputs.at(-1)!;assert.equal(quote.freePrompt,brief);assert.equal(quote.enabled,true);
    h.consent();await h.generate();assert.equal(h.requests.length,1);
    const body=realRequestBody(h.requests[0]);assert.equal(body.freePrompt,quote.freePrompt);
    assert.equal(h.requests[0].expectedCredits,quoteAiMediaCredits(quote as AiMediaCreditsQuoteInput).totalCredits);
    h.enterPrompt('David accueille les clients dans le jardin au soleil.');
    assert.equal(h.quoteInputs.at(-1)!.freePrompt,'David accueille les clients dans le jardin au soleil.');
  } finally {h.dispose();}
  const imageBrief='Éclaircir ma photo sans logo.';
  const image=harness('image','wan27',8,{initialPrompt:imageBrief});try {
    assert.equal(image.quoteInputs.at(-1)!.freePrompt,imageBrief);
    assert.equal(image.quoteInputs.at(-1)!.officialLogoIncluded,false);
  }finally{image.dispose();}
});

test("legacy narrow-canvas quality remains represented without offering an active standard selection or converting its narrator", async () => {
  for (const format of ["square", "portrait"]) {
    const h = harness("video", "heygen-avatar", 8, { initialPrompt: "Un atelier de jardinage lumineux.", realEnginePreference: true,initialWorkingPanel:{} });
    try {
      const before = h.quoteInputs.length;
      h.formNative().handlers.select.invoke(JSON.stringify({ field: "format", value: format })); h.render();
      assert.ok(h.quoteInputs.slice(before).every(quote => quote.videoResolution === "720p"), "no unavailable 1080p quote can precede the preference update");
      assert.equal(h.quoteInputs.at(-1)!.videoResolution, "720p");
      assert.equal(h.storedEnginePreference().videoResolution, "720p");
      await h.addPhoto("David.png", "character"); h.setSound("characters");h.selectEngine("heygen-avatar", "1080p");
      assert.equal(h.quoteInputs.at(-1)!.videoResolution, "720p");assert.equal(h.quoteInputs.at(-1)!.heygenVideoMode,undefined);
      assert.equal((h.quoteInputs.at(-1)!.inspirationImages as Array<{ role: string }>)[0].role, "character");
      const returning = h.quoteInputs.length;
      h.setSound("voiceover");
      assert.ok(h.quoteInputs.slice(returning).every(quote => quote.videoResolution === "720p" && quote.enabled === false), "a narrator does not silently activate a new cinematic mode");
      assert.equal(h.storedEnginePreference().videoResolution, "720p");
      h.removePhoto(0);assert.equal(h.quoteInputs.at(-1)!.videoResolution,"720p");
      assert.equal(h.requests.length, 0, "the proof uses only local pricing without generating a video");
    } finally { h.dispose(); }
  }
});

test("retired Avatar drafts keep their 149-character exact script and indicative counter but require a new explicit engine before generating", async () => {
  const script = 'Commencez par retirer les meubles et les objets inutiles. Vous retrouverez de l’espace sans dépenser un euro. Même votre aspirateur vous dira merci !';
  assert.equal(script.length, 149);
  for (const duration of [10, 15]) for (const voiceMode of ['ai', 'provided'] as const) {
    const h = harness('video', 'heygen-avatar', 8,{initialWorkingPanel:{}});
    try {
      await h.addPhoto('portrait.png', 'character'); h.setSound('characters');h.setDuration(duration);
      h.enterSpeech(script); h.setExactCharacter(0, 1);
      if (voiceMode === 'provided') { h.chooseVoice(0, 'provided'); await h.uploadVoice(0); }
      h.openScriptSettings();
      const budget = find(h.exactTree(), node => node.props['data-exact-dialogue-budget'] !== undefined);
      assert.equal(budget.props['data-estimate'], true); assert.equal(budget.props['data-invalid'], undefined);
      assert.match(text(budget), /24 mots · 149 caractères/); assert.doesNotMatch(text(budget), /24\s*\/|149\s*\//);
      assert.equal(elements(h.tree()).filter(node => node.props['data-avatar-duration-advisory'] !== undefined).length, 1);
      assert.equal(text(find(h.renderEngines(), node => node.type === 'label' && String(node.props.htmlFor).endsWith('-duration'))), 'Durée estimée');
      assert.equal(find(h.tree(), node => node.props['data-media-primary-action'] !== undefined).props.disabled, true);
      assert.equal(h.quoteInputs.at(-1)!.enabled, false); assert.equal(h.quoteInputs.at(-1)!.durationSeconds, duration);assert.equal(h.quoteInputs.at(-1)!.heygenVideoMode,undefined);
      assert.equal(find(h.exactTree(), node => node.type === 'textarea').props.value, script);
      await h.invokeGenerateCallback();assert.equal(h.requests.length, 0, 'legacy content remains readable but cannot submit a new standard video');
    } finally { h.dispose(); }
  }
});

test("native Avatar estimates keep the 4000-character hard cap while cinematic HeyGen and other engines retain their original presentation", async () => {
  const avatar = harness('video', 'heygen-avatar', 8);
  try {
    await avatar.addPhoto('portrait.png', 'character'); avatar.setSound('characters'); avatar.enterSpeech('x'.repeat(4001)); avatar.setExactCharacter(0, 1);
    assert.equal(find(avatar.exactTree(), node => node.props['data-exact-dialogue-budget'] !== undefined).props['data-invalid'], true);
    assert.equal(find(avatar.tree(), node => node.props['data-media-primary-action'] !== undefined).props.disabled, true);
    assert.equal(avatar.quoteInputs.at(-1)!.enabled, false); assert.equal(avatar.requests.length, 0);
    assert.ok(elements(avatar.exactTree()).some(node => node.props.role === 'alert'));
  } finally { avatar.dispose(); }
  for (const [engine, character] of [['heygen-avatar', false], ['kling', true]] as const) {
    const h = harness('video', engine, 8);
    try {
      if (character) { await h.addPhoto('portrait.png', 'character'); h.setSound('characters'); }
      h.setDuration(10); h.enterSpeech('mot '.repeat(24).trim()); if (character) h.setExactCharacter(0, 1);
      const budget = find(h.exactTree(), node => node.props['data-exact-dialogue-budget'] !== undefined);
      assert.equal(budget.props['data-estimate'], undefined); assert.equal(budget.props['data-invalid'], true);
      assert.equal(elements(h.tree()).filter(node => node.props['data-avatar-duration-advisory'] !== undefined).length, 0);
      assert.equal(text(find(h.renderEngines(), node => node.type === 'label' && String(node.props.htmlFor).endsWith('-duration'))), 'ai_generator_free_duration_label');
      assert.equal(h.requests.length, 0);
    } finally { h.dispose(); }
  }
});
test("Veo original-photo timing blocks the quote visibly until an explicit compatible duration is chosen", async () => {
  const h = harness("video", "omni", 8, { initialPrompt: "Une visite dans un jardin fleuri." });
  try {
    await h.addPhoto("premiere.png", "inspiration"); await h.addPhoto("seconde.png", "environment"); h.setDuration(10);
    h.selectEngine("veo", "720p");
    assert.equal(h.quoteInputs.at(-1)!.videoEngine, "omni"); assert.equal(h.quoteInputs.at(-1)!.durationSeconds, 10);
    h.changePreferredVideoEngine("veo");
    assert.equal(h.quoteInputs.at(-1)!.videoEngine, "veo"); assert.equal(h.quoteInputs.at(-1)!.durationSeconds, 10);
    assert.equal(h.quoteInputs.at(-1)!.enabled, false, "no impossible 6+4-second quote can be requested");
    const engines = h.renderEngines();
    assert.ok(text(engines).includes("Avec plusieurs photos, durées disponibles :"));
    assert.equal(h.quoteInputs.at(-1)!.durationSeconds, 10, "rendering does not silently alter the professional's duration");
    const duration = find(engines, node => node.type === "select" && String(node.props.id).endsWith("-duration"));
    (duration.props.onChange as (event: { target: { value: string } }) => void)({ target: { value: "8:single" } }); h.render();
    assert.equal(h.quoteInputs.at(-1)!.durationSeconds, 8); assert.equal(h.quoteInputs.at(-1)!.enabled, true);
    assert.equal(h.requests.length, 0);
  } finally { h.dispose(); }
});


test("a retired two-character draft keeps all exact words and photos until an explicit current engine is chosen", async () => {
  const h = harness("video", "heygen-avatar", 8, { realEnginePreference: true,initialWorkingPanel:{} });
  try {
    await h.addPhoto("Alice.png", "character"); h.setSound("characters");
    h.enterSpeech("Bonjour, bienvenue chez nous."); h.setExactCharacter(0, 1); h.closeExact(); h.closeSettings();
    assert.equal(h.quoteInputs.at(-1)!.enabled, false, "even a valid historical portrait needs an explicit new engine for another generation");
    await h.addPhoto("Bob.png", "character");
    const quote = h.quoteInputs.at(-1)!;
    assert.equal(quote.source, "studio"); assert.equal(quote.enabled, false);
    assert.equal(quote.videoEngine, "heygen-avatar");
    assert.deepEqual(quote.exactDialogue, [{ speaker: "character", characterIndex: 1, text: "Bonjour, bienvenue chez nous." }]);
    assert.deepEqual((quote.inspirationImages as Props[]).map(image => [image.role, image.usage, image.characterIndex]), [["character", "required", 1], ["character", "required", 2]]);
    assert.equal(h.cards().length, 2); h.closeSettings();
    assert.equal(find(h.tree(), node => node.props["data-media-primary-action"] !== undefined).props.disabled, true);
    const controls = h.renderEngines();
    assert.equal(elements(controls).some(node=>node.type === "option" && /^heygen-avatar:\d+p$/.test(String(node.props.value))),false);
    const placeholder=find(controls,node=>node.type === "option" && node.props.value === "");assert.equal(placeholder.props.disabled,true);assert.ok(text(placeholder).includes("Choisir un moteur"));
    assert.equal(find(controls,node=>node.type === "option" && node.props.value === "heygen-avatar:720p:cinematic").props.disabled,false,"the explicit scene model remains reachable for both required characters");
    for (const engine of ["omni", "grok"]) assert.ok(elements(controls).some(node => node.type === "option" && String(node.props.value).startsWith(engine + ":") && !node.props.disabled), engine + " remains an explicit alternative");
    h.consent(); await h.invokeGenerateCallback(); assert.equal(h.requests.length, 0);
    assert.equal(h.storedEnginePreference().videoEngine, "heygen-avatar", "the guard never swaps the engine");
    h.addExactRow(); h.setExactText(1, "Découvrez notre atelier."); h.setExactCharacter(1, 2); h.closeExact(); h.closeSettings();
    assert.equal(h.quoteInputs.at(-1)!.enabled, false, "editing legacy words does not silently convert its engine");
    h.selectHeygenMode("cinematic");assert.equal(h.quoteInputs.at(-1)!.enabled,true);assert.equal(h.quoteInputs.at(-1)!.heygenVideoMode,"cinematic");
    assert.equal(find(h.tree(), node => node.props["data-media-primary-action"] !== undefined).props.disabled, false);
    assert.ok(elements(h.renderEngines()).some(node => node.type === "option" && String(node.props.value).startsWith("heygen-avatar:") && !node.props.disabled));
    assert.equal(h.cards().length, 2); assert.equal(h.requests.length, 0);
    h.removeSpeech(); h.closeSettings();
    assert.equal(h.quoteInputs.at(-1)!.enabled, true, "the explicitly selected cinematic scene supports automatic multi-character action");
    assert.equal(h.cards().length, 2); assert.equal(h.requests.length, 0);
  } finally { h.dispose(); }
});

test("retired standard choices are inactive in Studio and Booster without altering remembered photos or legacy mode", async () => {
  for (const source of ["studio", "booster"] as const) {
    const h = harness("video", "heygen-avatar", 8, { source, realEnginePreference: true });
    try {
      await h.addPhoto("scene.png", "environment"); await h.addPhoto("product.png", "product");
      assert.equal(h.quoteInputs.at(-1)!.source, source); assert.equal(h.quoteInputs.at(-1)!.enabled, false);assert.equal(h.quoteInputs.at(-1)!.heygenVideoMode,undefined);
      assert.equal(elements(h.renderEngines()).some(node => node.type === "option" && String(node.props.value).startsWith("heygen-avatar:") && !node.props.disabled),false);
      assert.equal(h.cards().length,2);await h.invokeGenerateCallback();assert.equal(h.authorizationDialog(),undefined);
      h.selectEngine("omni");assert.equal(h.quoteInputs.at(-1)!.enabled,true);assert.equal(h.cards().length,2);
      assert.equal(h.requests.length, 0);
    } finally { h.dispose(); }
  }
  const legacy = harness("video", "heygen-avatar", 8, { source: "booster", realEnginePreference: true });
  try {
    await legacy.addPhoto("Alice.png", "character"); await legacy.addPhoto("Bob.png", "character"); legacy.setSound("characters"); legacy.closeSettings();
    assert.equal(legacy.quoteInputs.at(-1)!.enabled, false);await legacy.invokeGenerateCallback();assert.equal(legacy.authorizationDialog(),undefined);
    assert.equal(legacy.cards().length, 2); assert.equal(legacy.requests.length, 0);
  } finally { legacy.dispose(); }
});
