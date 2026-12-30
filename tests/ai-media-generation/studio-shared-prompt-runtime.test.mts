import * as heygenRoute from "../../lib/aiMediaHeygenRoute.ts";
import { userFacingErrorsFixture, aiMediaPublicErrorsFixture } from "../helpers/user-facing-errors-fixture.mts";
import { studioReferenceMemoryFixture, studioReferenceLibraryUploadFixture } from "../helpers/studio-reference-memory-fixture.mts";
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
import * as models from "../../lib/aiMediaModelCatalog.ts";
import * as imageLogoPolicy from "../../lib/aiMediaImageLogoPolicy.ts";
import * as contracts from "../../lib/aiMediaGenerationContracts.ts";
import * as timeline from "../../lib/aiMediaVideoTimeline.ts";
import * as videoOptions from "../../lib/aiMediaVideoClientOptions.ts";
import * as voices from "../../lib/aiMediaNarrationVoices.ts";
import * as rules from "../../lib/mediaRules.ts";
import * as policy from "../../lib/inrStudioModalPolicy.ts";
import * as workingDraft from "../../lib/inrStudioWorkingDraft.ts";
import * as characterVoices from "../../lib/aiMediaCharacterVoiceClient.ts";
import * as characterVoiceRules from "../../lib/aiMediaCharacterVoices.ts";
import * as elementStyleLock from "../../lib/elementStyleLock.ts";
import { inlineStyle } from "../helpers/inline-style.mts";

type Props = Record<string, unknown>;
type Element = { type: unknown; props: Props };
const jsx = (type: unknown, props: Props): Element => ({ type, props: props || {} });
const styles = { __esModule: true, default: new Proxy({}, { get: (_target, key) => key }) };
const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
function elements(tree: unknown): Element[] {
  if (Array.isArray(tree)) return tree.flatMap(elements);
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  return [tree as Element, ...elements((tree as Element).props.children)];
}
const find = (tree: unknown, predicate: (node: Element) => boolean) => {
  const node = elements(tree).find(predicate); assert.ok(node, "Expected rendered element"); return node;
};
const text = (tree: unknown): string => Array.isArray(tree) ? tree.map(text).join("") : typeof tree === "string" || typeof tree === "number" ? String(tree) : tree && typeof tree === "object" && "props" in tree ? text((tree as Element).props.children) : "";
const dnaCheckbox = (tree: unknown) => find(find(tree, node => node.type === "label" && text(node).includes("ai_generator_use_business_dna_label")), node => node.type === "input");

/** Load the real shared warning and popover; its interactions have their own runtime/browser coverage. */
function warningModule() {
  const cache = new Map<string, { exports: Props }>();
  const load = (file: string): Props => {
    const previous = cache.get(file); if (previous) return previous.exports;
    const record = { exports: {} as Props }; cache.set(file, record);
    const output = ts.transpileModule(read(file), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    new Function("module", "exports", "require", output)(record, record.exports, (name: string) => {
      if (name === "react") return React;
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
      if (name === "next-intl") return { useTranslations: () => (key: string) => key };
      if (name.endsWith(".module.css")) return styles;
      if (name === "@/lib/browserPopover") return browserPopover;
      if (name === "@/lib/inrcyTooltip") return tooltip;
      if (name === "./CompatiblePopover") return load("app/dashboard/_components/CompatiblePopover.tsx");
      assert.fail(`Unexpected warning dependency: ${name}`);
    });
    return record.exports;
  };
  return load("app/dashboard/_components/MediaGenerationWarning.tsx");
}

/** Execute the real hook's balance derivations without timers, HTTP or a copied pricing rule. */
function confirmedQuoteInsufficient(quota: { unlimited?: boolean; credits: { remaining: number } }, quote: { totalCredits: number }) {
  const parsed = ts.createSourceFile("useMediaCreditQuote.ts", read("app/dashboard/_hooks/useMediaCreditQuote.ts"), ts.ScriptTarget.Latest, true);
  const expressions = new Map<string, ts.Expression>();
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ["remaining", "insufficient"].includes(node.name.text))
      expressions.set(node.name.text, node.initializer);
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  const body = ["remaining", "insufficient"].map(name => {
    const expression = expressions.get(name); assert.ok(expression, `Missing real quote derivation: ${name}`);
    return `const ${name} = ${expression.getText(parsed)};`;
  }).join("\n");
  const output = ts.transpileModule(`${body}\nreturn insufficient;`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return new Function("quota", "matching", "state", "quote", "estimate", output)(quota, true, {}, quote, null) as boolean;
}

/** Separate hook slots for each real component/Activity; no provider or browser requests. */
function runtime(file: string, dependencies: Map<string, unknown>) {
  const slots: Array<{ value?: unknown; deps?: unknown[]; cleanup?: () => void }> = [];
  let cursor = 0; let dirty = false; const effects: Array<() => void> = [];
  const listeners = new Map<string, Set<() => void>>();
  const react = {
    Activity: "activity", useId: () => "shared-prompt-ui",
    useState(initial: unknown) { const index = cursor++; const slot = slots[index] ||= { value: typeof initial === "function" ? initial() : initial }; return [slot.value, (value: unknown) => { const next = typeof value === "function" ? value(slot.value) : value; if (!Object.is(next, slot.value)) { slot.value = next; dirty = true; } }]; },
    useRef(initial: unknown) { const index = cursor++; return (slots[index] ||= { value: { current: initial } }).value; },
    useCallback(value: unknown, deps: unknown[]) { const index = cursor++; const slot = slots[index] ||= {}; if (!slot.deps || deps.some((item, i) => item !== slot.deps![i])) { slot.deps = deps; slot.value = value; } return slot.value; },
    useEffect(effect: () => void | (() => void), deps: unknown[]) { const index = cursor++; const slot = slots[index] ||= {}; if (!slot.deps || deps.some((item, i) => item !== slot.deps![i])) { slot.deps = deps; effects.push(() => { slot.cleanup?.(); slot.cleanup = effect() || undefined; }); } },
    useLayoutEffect(effect: () => void | (() => void), deps: unknown[]) { react.useEffect(effect, deps); },
  };
  const modules = new Map(dependencies);
  modules.set("../_hooks/usePaidMediaAction", { __esModule: true, default: () => ({ paidActionsLocked: false, subscriptionLabel: "Mon abonnement", openSubscription() { assert.fail("Subscribed fixture must not open subscription"); } }) });
  modules.set("@/lib/userFacingErrors", userFacingErrorsFixture);
  modules.set("@/lib/aiMediaGenerationPublicErrorI18n", aiMediaPublicErrorsFixture);
  modules.set("@/lib/studioReferenceMemoryClient", studioReferenceMemoryFixture);
  modules.set("@/lib/mediaLibraryUploadClient", studioReferenceLibraryUploadFixture);
  modules.set("react", react); modules.set("react/jsx-runtime", { jsx, jsxs: jsx });
  modules.set("./DashboardAssistantTrigger", { __esModule: true, default: "assistant-trigger" });
  modules.set("./DashboardAssistantScreenContext", { useInrAssistantScreen() {} });
  modules.set("../_hooks/useInrAssistantLocalInterface", { useInrAssistantLocalInterface() {} });
  modules.set("./DashboardUnsavedNavigationProvider", { useDashboardUnsavedNavigation: () => ({ registerGuard: () => () => {} }) });
  modules.set("@/lib/inrAssistantStudioFormSelection", studioForm);
  modules.set("@/lib/mediaExactDialogueEditor", exactDialogueEditor);
  modules.set("./StudioExactDialogueEditor", { __esModule: true, default: "./StudioExactDialogueEditor" });
  modules.set("@/lib/elementStyleLock", elementStyleLock);
  modules.set("@/lib/browserAccountCache", { getActiveBrowserUserId: () => null });
  modules.set("next-intl", { useLocale: () => "fr-FR", useTranslations: () => (key: string) => key });
  modules.set("@/lib/multicompte/constants", { ACTIVE_INRCY_ACCOUNT_EVENT: "account-change" });
  const output = ts.transpileModule(read(file), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const record = { exports: {} as Props };
  new Function("module", "exports", "require", "window", "document", "HTMLElement", "ResizeObserver", output)(record, record.exports, (name: string) => {
    if (name.endsWith(".module.css")) return styles;
    if (name === "./MediaGenerationWarning") return warningModule();
    if (name === "@/lib/studioInspirationImagePolicy") return inspirationImagePolicy;
    if (name === "@/lib/aiMediaVideoSpeechBudget") return speechBudget;
    assert.ok(modules.has(name), `Unexpected UI dependency: ${name}`); return modules.get(name);
  }, {
    location: { href: "https://fixture.invalid/dashboard/generer-media" }, history: { state: {}, pushState() {} },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    addEventListener(name: string, listener: () => void) { const list = listeners.get(name) || new Set(); list.add(listener); listeners.set(name, list); },
    removeEventListener(name: string, listener: () => void) { listeners.get(name)?.delete(listener); },
    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
  }, { activeElement: null, body: { style: inlineStyle(), children: [] }, documentElement: { style: inlineStyle() } }, class {}, class { observe() {} disconnect() {} });
  return {
    render(props: Props) { let tree: unknown; let count = 0; do { assert.ok(++count < 20, "UI effects settle"); dirty = false; cursor = 0; tree = (record.exports.default as (props: Props) => unknown)(props); for (const effect of effects.splice(0)) effect(); } while (dirty); return tree; },
    emit(name: string) { for (const listener of [...listeners.get(name) || []]) listener(); },
    dispose() { for (const slot of slots) slot.cleanup?.(); },
  };
}

function fixture(extra: Props = {}) {
  let generations = 0;
  let generationHandler: ((input: Props) => void) | undefined;
  const discards: Array<{ mediaId: string; scope: { accountId: string | null; kind: string; isCurrent: () => boolean } }> = [];
  let discardHandler: () => Promise<boolean> = async () => true;
  const hookState = {
    quota: { accountId: "account-a", creditsReady: true, credits: { remaining: 697 }, videoMaxDurationSeconds: 30 } as { accountId: string; creditsReady: boolean; unlimited?: boolean; credits: { remaining: number }; videoMaxDurationSeconds: number } | null,
    quotaLoading: false,
    canRecover: false, recoveryContext: null, result: null,
    busy: false, progress: 0, error: "", loadQuota() {}, reset() {},
    generate(input: Props) { generations++; if (generationHandler) return generationHandler(input); assert.fail("Editing or inserting a prompt cannot generate media"); },
  };
  const hookModule = { __esModule: true, default: () => hookState, async discardMediaGenerationDraft(mediaId: string, scope: { accountId: string | null; kind: string; isCurrent: () => boolean }) { discards.push({ mediaId, scope }); return discardHandler(); }, MediaGenerationAccountChangedError: Error, MediaGenerationCancelledError: Error };
  const common = new Map<string, unknown>([
    ["./DashboardMobileSelect", { __esModule: true, default: "mobile-select" }],
    ["@/lib/aiMediaModelCatalog", models], ["@/lib/aiMediaGenerationContracts", contracts],
    ["@/lib/aiMediaImageLogoPolicy", imageLogoPolicy], ["@/lib/aiMediaHeygenRoute", heygenRoute],
    ["@/lib/aiMediaVideoTimeline", timeline], ["@/lib/aiMediaVideoClientOptions", videoOptions],
    ["@/app/dashboard/_hooks/useMediaGeneration", hookModule],
  ]);
  const modalModules = new Map(common);
  modalModules.set("@/lib/inrStudioModalPolicy", policy);
  modalModules.set("@/lib/inrStudioWorkingDraft", workingDraft);
  modalModules.set("react-dom", { createPortal: (tree: unknown) => tree });
  for (const name of ["next/link", "./MediaModifier", "./MediaFreeGenerator", "./MediaRetoucher", "./MediaVideoRetoucher"]) modalModules.set(name, { __esModule: true, default: name });
  const modal = runtime("app/dashboard/_components/MediaGeneratorModal.tsx", modalModules);
  let replacement: (() => Promise<boolean>) | null = null;
  let state: { busy: boolean; hasDraft: boolean } | null = null;
  const props = {
    open: true, source: "studio", origin: "menu", acceptMode: "library", onClose() {}, onAccepted() {},
    onWorkspaceStateChange(value: { busy: boolean; hasDraft: boolean }) { state = value; },
    registerDraftReplacementRequest(value: (() => Promise<boolean>) | null) { replacement = value; },
    ...extra,
  };
  const freeModules = new Map(common);
  freeModules.set("@/lib/aiMediaNarrationVoices", voices); freeModules.set("@/lib/mediaRules", rules);
  freeModules.set("@/lib/mediaGenerationReferenceClient", {});
  freeModules.set("@/lib/aiMediaCharacterVoiceClient", characterVoices);
  freeModules.set("@/lib/aiMediaCharacterVoices", characterVoiceRules);
  freeModules.set("@/lib/aiMediaModelRecommendation", { recommendAiMediaModel: () => null });
  const preference = { imageEngine: "recraft", videoEngine: "omni", videoResolution: "720p", update() {} };
  const quote = { ready: true, insufficient: false, quote: { totalCredits: 4 }, authorization: {} };
  freeModules.set("../_hooks/useMediaEnginePreference", { __esModule: true, default: () => preference });
  freeModules.set("../_hooks/useMediaCreditQuote", { __esModule: true, default: () => quote });
  for (const name of ["./MediaLibraryPickerModal", "./MediaSubjectVoiceButton", "./MediaPromptHelp", "./MediaBusinessDnaHelp", "./MediaQuotaSummary", "./MediaCharacterVoiceInput", "./StudioMusicLibrary", "./StudioVoicePool"]) freeModules.set(name, { __esModule: true, default: name });
  freeModules.set("./MediaGenerationCreationWorkspace", { __esModule: true, default: "preview", MediaGenerationSettingsTabs: "settings" });
  freeModules.set("./MediaEngineCreditControls", { __esModule: true, default: "engines", isMediaVideoReferenceCompatible: () => true, MediaCreditQuoteSummary: "new-quote", MediaRecoveredCreditSummary: "recorded-cost", MediaGenerationActions: "actions" });
  const panels: ReturnType<typeof runtime>[] = [];
  return {
    modal, props, hookState, quote, discards,
    setGenerationHandler(handler: (input: Props) => void) { generationHandler = handler; },
    setDiscardHandler(handler: () => Promise<boolean>) { discardHandler = handler; },
    render(overrides: Props = {}) { return modal.render({ ...props, ...overrides }); },
    panel(tree: unknown) { return find(find(tree, node => node.type === "activity" && node.props.mode === "visible"), node => node.type === "./MediaFreeGenerator"); },
    createPanel() { const panel = runtime("app/dashboard/_components/MediaFreeGenerator.tsx", freeModules); panels.push(panel); return panel; },
    replacement() { assert.ok(replacement); return replacement(); },
    get state() { return state; },
    get generations() { return generations; },
    dispose() { for (const panel of panels) panel.dispose(); modal.dispose(); },
  };
}
const click = (node: Element) => (node.props.onClick as () => void)();
const mediaRadio = (tree: unknown, kind: "image" | "video") => find(tree, node => node.props.role === "radio" && text(node).includes(kind === "image" ? "image_50e19fda" : "video_304f6ca4"));
const resetAction = (tree: unknown, key: string) => find(tree, node => node.type === "button" && text(node) === key);
const settle = () => new Promise<void>(resolve => setImmediate(resolve));
/** Modal-only tests acknowledge the child's completed account/recovery hydration. */
function ready(f: ReturnType<typeof fixture>) {
  const tree = f.render();
  (f.panel(tree).props.onPendingRecoveryChange as (pending: boolean) => void)(false);
  return f.render();
}

test("the Booster handoff preserves the editable subject but identifies its editorial role only for the inherited prompt", () => {
  const topic = "Préparer la terrasse avant les beaux jours";
  const f = fixture({ origin: "booster", publicationBrief: topic });
  const inherited = f.panel(f.render()).props;
  assert.equal(inherited.initialPrompt, topic);
  assert.equal(inherited.publicationSubject, topic);
  (inherited.onSharedPromptChange as (value: string) => void)("Une autre création, sans rapport avec la terrasse");
  assert.equal(f.panel(f.render()).props.publicationSubject, undefined, "an edited or reset brief must not inherit stale Booster context");
  f.dispose();
  for (const extra of [{ origin: "menu", publicationBrief: topic }, { origin: "booster", publicationBrief: topic, initialFreePrompt: "Une consigne explicite de l'assistant" }]) {
    const other = fixture(extra);
    assert.equal(other.panel(other.render()).props.publicationSubject, undefined);
    other.dispose();
  }
});

test("generating an inherited Booster image sends editorial context with the unmodified user subject", async () => {
  const topic = "Comment préparer sa terrasse pour l'été ?";
  const f = fixture({ origin: "booster", publicationBrief: topic });
  let sent: Props | undefined;
  f.setGenerationHandler(input => { sent = input; });
  const image = f.createPanel();
  const tree = image.render(f.panel(f.render()).props);
  const primary = find(tree, node => node.props["data-media-primary-action"] !== undefined);
  assert.equal(primary.props.disabled, false);
  await (primary.props.onClick as () => Promise<void>)();
  assert.ok(sent);
  const normalized = contracts.normalizeAiMediaGenerationRequest({ ...sent, requestId: "booster-image-subject-runtime" });
  assert.equal(normalized.freePrompt, topic);
  assert.equal(normalized.publicationSubject, topic);
  assert.equal(normalized.kind, "image");
  assert.equal(normalized.withText, false, "no legacy automatic text composition is enabled");
  f.dispose();
});

test("zero and insufficient Studio balances show an accessible generation warning without permitting a paid request", () => {
  for (const mediaType of ["image", "video"] as const) {
    for (const remaining of [0, 2]) {
      const f = fixture({ initialFreePrompt: "Une création pour mon entreprise", initialMediaType: mediaType });
      assert.ok(f.hookState.quota);
      f.hookState.quota.credits.remaining = remaining;
      f.quote.insufficient = confirmedQuoteInsufficient(f.hookState.quota, f.quote.quote);
      assert.equal(f.quote.insufficient, true);
      f.quote.ready = true;
      const panel = f.createPanel();
      const props = f.panel(f.render()).props;
      let tree = panel.render(props);
      const warning = find(tree, node => node.type === "new-quote");
      assert.match(String(warning.props.warning), /ai_generator_video_credit_insufficient/);
      assert.ok(warning.props.warningId, "the quote passes the real parent warning ID to the shared field popover");
      assert.equal(elements(tree).some(node => node.props["data-media-generation-warnings"] !== undefined), false, "criteria are no longer duplicated in a global footer list");
      const balance = find(tree, (node) => node.type === "./MediaQuotaSummary");
      assert.equal((balance.props.counter as { remaining: number }).remaining, remaining);
      assert.equal(balance.props.creditsReady, true);
      assert.equal(find(tree, (node) => node.type === "new-quote").props.status, f.quote);
      const primary = find(tree, (node) => node.props["data-media-primary-action"] !== undefined);
      assert.equal(primary.props.disabled, true, "a confirmed quote alone cannot authorize an insufficient balance");
      assert.ok(String(primary.props["aria-describedby"]).split(" ").includes(String(warning.props.warningId)));
      click(primary);
      assert.equal(f.generations, 0);

      f.hookState.error = "Une erreur serveur doit rester visible";
      tree = panel.render(props);
      assert.equal(find(tree, (node) => node.type === "preview").props.error, f.hookState.error);

      f.hookState.quota.credits.remaining = 697;
      f.hookState.error = "";
      f.quote.insufficient = confirmedQuoteInsufficient(f.hookState.quota, f.quote.quote);
      f.quote.ready = true;
      tree = panel.render(props);
      assert.equal(find(tree, node => node.type === "new-quote").props.warning, undefined);
      assert.equal(find(tree, (node) => node.props["data-media-primary-action"] !== undefined).props.disabled, false, "a funded confirmed quote keeps the existing generation action available");
      assert.equal(f.generations, 0);
      f.dispose();
    }
  }
  for (const mediaType of ["image", "video"] as const) {
    const f = fixture({ initialFreePrompt: "Une création pour mon entreprise", initialMediaType: mediaType });
    assert.ok(f.hookState.quota);
    f.hookState.quota.credits.remaining = 0; f.hookState.quota.unlimited = true;
    f.quote.insufficient = confirmedQuoteInsufficient(f.hookState.quota, f.quote.quote);
    assert.equal(f.quote.insufficient, false, "the real hook exempts unlimited accounts from finite credit comparisons");
    const tree = f.createPanel().render(f.panel(f.render()).props);
    assert.equal(find(tree, node => node.type === "new-quote").props.warning, undefined);
    assert.equal(find(tree, node => node.props["data-media-primary-action"] !== undefined).props.disabled, false);
    assert.equal(f.generations, 0); f.dispose();
  }
});

test("a shared generation brief follows Image/Video Activities and dictation while their criteria stay separate", () => {
  const f = fixture({ initialFreePrompt: "Brief de départ", initialMediaType: "image" });
  let modalTree = f.render(); const image = f.createPanel();
  let imageTree = image.render(f.panel(modalTree).props);
  assert.equal(find(imageTree, node => node.type === "textarea").props.value, "Brief de départ");
  assert.equal(dnaCheckbox(imageTree).props.checked, true, "an assistant-prefilled image starts with DNA selected");
  (dnaCheckbox(imageTree).props.onChange as (event: unknown) => void)({ target: { checked: false } });
  (find(imageTree, node => node.type === "textarea").props.onChange as (event: unknown) => void)({ target: { value: "Un flyer pour mon atelier" } });
  modalTree = f.render(); assert.deepEqual(f.state, { busy: false, hasDraft: true });
  click(mediaRadio(modalTree, "video")); modalTree = f.render();
  const video = f.createPanel(); let videoTree = video.render(f.panel(modalTree).props);
  assert.equal(dnaCheckbox(videoTree).props.checked, true, "a newly visited video form has its own selected default");
  assert.equal(find(videoTree, node => node.type === "textarea").props.value, "Un flyer pour mon atelier");
  assert.equal(find(videoTree, node => node.type === "select" && String(node.props.id).endsWith("-media-format")).props.value, "story");
  (find(videoTree, node => node.type === "./MediaSubjectVoiceButton").props.onChange as (value: string) => void)("Un flyer dicté pour mon atelier");
  modalTree = f.render(); click(mediaRadio(modalTree, "image")); modalTree = f.render();
  imageTree = image.render(f.panel(modalTree).props);
  assert.equal(dnaCheckbox(imageTree).props.checked, false, "returning to the image Activity preserves the explicit unchecked choice");
  assert.equal(find(imageTree, node => node.type === "textarea").props.value, "Un flyer dicté pour mon atelier");
  assert.equal(find(imageTree, node => node.type === "select" && String(node.props.id).endsWith("-media-format")).props.value, "square");
  (find(imageTree, node => node.type === "select" && String(node.props.id).endsWith("-media-format")).props.onChange as (event: unknown) => void)({ target: { value: "landscape" } });
  imageTree = image.render(f.panel(modalTree).props);
  assert.equal(find(imageTree, node => node.type === "select" && String(node.props.id).endsWith("-media-format")).props.value, "landscape");
  click(mediaRadio(f.render(), "video")); modalTree = f.render(); videoTree = video.render(f.panel(modalTree).props);
  assert.equal(dnaCheckbox(videoTree).props.checked, true, "the image choice cannot silently override the video form");
  assert.equal(find(videoTree, node => node.type === "select" && String(node.props.id).endsWith("-media-format")).props.value, "story");
  assert.equal(f.generations, 0); f.dispose();
});

test("standalone saving preserves both the working brief and its settings, then exits without discarding a saved result", async () => {
  for (const kind of ["image", "video"]) {
    const exits: Array<string | undefined> = [];
    const f = fixture({ initialFreePrompt: "Mon brief", initialMediaType: kind, workingDraftKey: "account-a",
      onAccepted() { assert.fail("Unexpected handoff"); }, onClose(destination?: string) { exits.push(destination); } });
    let tree = ready(f);
    const settings = { format: "landscape", useBusinessDna: false };
    const result = { item: { id: "media-a", media_type: kind }, draft: true, quota: { accountId: "account-a" } };
    (f.panel(tree).props.onWorkingPanelChange as (kind: string, value: unknown) => void)(kind, settings);
    (f.panel(tree).props.onResultChange as (value: unknown) => void)(result);
    tree = f.render();
    assert.equal(mediaRadio(tree, "video").props.disabled, true);
    const saved = { ...result, draft: false };
    (f.panel(tree).props.onResultChange as (value: unknown) => void)(saved);
    await (f.panel(tree).props.onAccepted as (value: unknown) => Promise<void>)(saved);
    tree = f.render();
    assert.deepEqual(exits, []);
    assert.equal(f.panel(tree).props.sharedPrompt, "Mon brief");
    assert.deepEqual(f.panel(tree).props.initialWorkingPanel, settings);
    assert.equal(mediaRadio(tree, "video").props.disabled, false);
    click(find(tree, node => node.type === "button" && node.props["aria-label"] === "mediatheque_inrcy_a885e19e"));
    tree = f.render();
    assert.deepEqual(exits, []);
    if (kind === "image") {
      click(resetAction(tree, "continuer_l_edition_0f0075bb"));
      tree = f.render();
      assert.equal(f.panel(tree).props.sharedPrompt, "Mon brief");
      click(find(tree, node => node.type === "button" && node.props["aria-label"] === "fermer_5ab4ec64"));
    }
    tree = f.render();
    click(resetAction(tree, "ai_studio_working_exit_leave"));
    await settle();
    assert.deepEqual(exits, [kind === "video" ? "library" : undefined]);
    assert.deepEqual(f.discards, []);
    assert.equal(f.generations, 0);
    f.dispose();
  }
});

test("only explicit reset clears the shared brief and old dictation callbacks cannot restore it", async () => {
  const f = fixture({ initialFreePrompt: "Mon brief", initialMediaType: "video" });
  let tree = ready(f); const oldPromptChange = f.panel(tree).props.onSharedPromptChange as (value: string) => void;
  const panel = f.createPanel();
  let formTree = panel.render(f.panel(tree).props);
  (dnaCheckbox(formTree).props.onChange as (event: unknown) => void)({ target: { checked: false } });
  (f.panel(tree).props.onReset as () => void)(); tree = f.render();
  click(resetAction(tree, "ai_generator_workspace_reset_cancel")); tree = f.render();
  assert.equal(f.panel(tree).props.sharedPrompt, "Mon brief");
  formTree = panel.render(f.panel(tree).props);
  assert.equal(dnaCheckbox(formTree).props.checked, false, "cancelling Reset preserves the draft's explicit DNA setting");
  (f.panel(tree).props.onReset as () => void)(); tree = f.render();
  click(resetAction(tree, "ai_generator_workspace_reset_action")); await settle(); tree = f.render();
  assert.equal(f.panel(tree).props.sharedPrompt, "");
  const newPanel = f.createPanel();
  assert.equal(dnaCheckbox(newPanel.render(f.panel(tree).props)).props.checked, true, "the reset generationSession mounts a new creation with DNA selected");
  oldPromptChange("Une dictée terminée après Réinitialiser"); tree = f.render();
  assert.equal(f.panel(tree).props.sharedPrompt, "");
  (f.panel(tree).props.onSharedPromptChange as (value: string) => void)("Nouveau brief");
  assert.equal(f.panel(f.render()).props.sharedPrompt, "Nouveau brief");
  assert.equal(f.generations, 0); f.dispose();
});

test("account changes and closing invalidate old briefs and reopen seeds the requested media tab", () => {
  const f = fixture({ initialFreePrompt: "Compte A" }); let tree = ready(f);
  const old = f.panel(tree).props.onSharedPromptChange as (value: string) => void;
  f.modal.emit("account-change"); tree = f.render(); old("Ancien compte"); tree = f.render();
  assert.equal(f.panel(tree).props.sharedPrompt, ""); assert.deepEqual(f.state, { busy: true, hasDraft: false });
  tree = ready(f); assert.deepEqual(f.state, { busy: false, hasDraft: false });
  const beforeClose = f.panel(tree).props.onSharedPromptChange as (value: string) => void;
  f.render({ open: false }); beforeClose("Dictée après fermeture");
  tree = f.render({ initialFreePrompt: "Prompt vidéo préparé", initialMediaType: "video", initialTab: "generate" });
  assert.equal(f.panel(tree).props.mediaType, "video"); assert.equal(f.panel(tree).props.sharedPrompt, "Prompt vidéo préparé");
  beforeClose("Dictée de la session fermée");
  assert.equal(f.panel(f.render({ initialFreePrompt: "Prompt vidéo préparé", initialMediaType: "video" })).props.sharedPrompt, "Prompt vidéo préparé");
  assert.equal(f.generations, 0); f.dispose();
});

test("assistant replacement asks the native reset confirmation and respects cancel, account scope and active work", async () => {
  const f = fixture({ initialFreePrompt: "Brouillon à conserver" }); let tree = ready(f);
  let pending = f.replacement(); tree = f.render();
  click(resetAction(tree, "ai_generator_workspace_reset_cancel")); assert.equal(await pending, false);
  tree = f.render(); assert.equal(f.panel(tree).props.sharedPrompt, "Brouillon à conserver");
  (f.panel(tree).props.onBusyChange as (busy: boolean) => void)(true); tree = f.render();
  assert.deepEqual(f.state, { busy: true, hasDraft: true }); assert.equal(await f.replacement(), false);
  assert.equal(mediaRadio(tree, "video").props.disabled, true);
  (f.panel(tree).props.onBusyChange as (busy: boolean) => void)(false); tree = f.render();
  (f.panel(tree).props.onPendingRecoveryChange as (busy: boolean) => void)(true); tree = f.render();
  assert.deepEqual(f.state, { busy: true, hasDraft: true }); assert.equal(await f.replacement(), false);
  (f.panel(tree).props.onPendingRecoveryChange as (busy: boolean) => void)(false); f.render();
  pending = f.replacement(); tree = f.render();
  (f.panel(tree).props.onPendingRecoveryChange as (busy: boolean) => void)(true); tree = f.render();
  click(resetAction(tree, "ai_generator_workspace_reset_action")); assert.equal(await pending, false); tree = f.render();
  assert.equal(f.panel(tree).props.sharedPrompt, "Brouillon à conserver", "A recovery discovered during confirmation preserves the owning workspace");
  (f.panel(tree).props.onPendingRecoveryChange as (busy: boolean) => void)(false); f.render();
  pending = f.replacement(); f.render(); f.modal.emit("account-change"); assert.equal(await pending, false);
  tree = ready(f); (f.panel(tree).props.onSharedPromptChange as (value: string) => void)("Nouveau compte"); f.render();
  pending = f.replacement(); tree = f.render();
  click(resetAction(tree, "ai_generator_workspace_reset_action")); assert.equal(await pending, true); tree = f.render();
  assert.equal(f.panel(tree).props.sharedPrompt, ""); assert.deepEqual(f.state, { busy: true, hasDraft: false });
  tree = ready(f); assert.deepEqual(f.state, { busy: false, hasDraft: false });
  assert.equal(await f.replacement(), true, "A verified empty workspace needs no reset confirmation");
  (f.panel(tree).props.onSharedPromptChange as (value: string) => void)("Brief avant fermeture"); f.render();
  pending = f.replacement(); f.render(); f.render({ open: false }); assert.equal(await pending, false);
  assert.equal(f.generations, 0); f.dispose();
  const embedded = fixture({ initialFreePrompt: "Campagne publication", handoffOriginLabel: "Booster", onAbandonHandoff() {} });
  embedded.render(); assert.equal(await embedded.replacement(), false); embedded.dispose();
});

test("the real generation form reports unresolved paid recovery separately from busy operations", () => {
  const f = fixture(); let tree = f.render(); const panel = f.createPanel();
  f.hookState.canRecover = true;
  panel.render(f.panel(tree).props); tree = f.render();
  assert.deepEqual(f.state, { busy: true, hasDraft: false });
  f.hookState.canRecover = false;
  panel.render(f.panel(tree).props); f.render();
  assert.deepEqual(f.state, { busy: false, hasDraft: false });
  assert.equal(f.generations, 0); f.dispose();
});

test("a paid recovery keeps replacement guarded while the native Studio Close remains available", async () => {
  let closes = 0;
  const f = fixture({ onClose() { closes++; } }); let tree = f.render(); const panel = f.createPanel();
  f.hookState.canRecover = true;
  panel.render(f.panel(tree).props); tree = f.render();
  assert.equal(await f.replacement(), false, "An incoming assistant brief must wait for scoped recovery hydration");
  const close = find(tree, node => node.type === "button" && node.props["aria-label"] === "fermer_5ab4ec64");
  assert.equal(close.props.disabled, false);
  click(close);
  assert.equal(closes, 1);
  assert.equal(f.hookState.canRecover, true, "Closing never cancels or clears the paid attempt");
  assert.equal(f.generations, 0);
  f.dispose();
});

test("replacement stays blocked from the first mount until the scoped quota and recovery pointer have hydrated", async () => {
  const f = fixture({ initialFreePrompt: "Prompt gratuit de l’assistant" }); let tree = f.render();
  assert.deepEqual(f.state, { busy: true, hasDraft: true }); assert.equal(await f.replacement(), false);
  const panel = f.createPanel(); const quota = f.hookState.quota;
  f.hookState.quota = null; f.hookState.quotaLoading = true;
  panel.render(f.panel(tree).props); tree = f.render();
  assert.deepEqual(f.state, { busy: true, hasDraft: true }); assert.equal(await f.replacement(), false);
  f.hookState.quota = quota; f.hookState.quotaLoading = false; f.hookState.canRecover = true;
  panel.render(f.panel(tree).props); tree = f.render();
  assert.deepEqual(f.state, { busy: true, hasDraft: true }); assert.equal(await f.replacement(), false);
  f.hookState.canRecover = false;
  panel.render(f.panel(tree).props); f.render();
  assert.deepEqual(f.state, { busy: false, hasDraft: true });
  assert.equal(f.generations, 0); f.dispose();
});

test("native reset scopes draft deletion to the returned media and invalidates late account acknowledgements", async () => {
  const f = fixture({ initialFreePrompt: "Brief du compte A", initialMediaType: "video" }); let tree = ready(f);
  let finishDiscard!: (confirmed: boolean) => void;
  f.setDiscardHandler(() => new Promise<boolean>(resolve => { finishDiscard = resolve; }));
  (f.panel(tree).props.onResultChange as (result: unknown) => void)({ item: { id: "media-before", media_type: "video" }, draft: true, quota: { accountId: "account-a" } });
  tree = f.render(); (f.panel(tree).props.onReset as () => void)(); tree = f.render();
  click(resetAction(tree, "ai_generator_workspace_reset_action"));
  assert.equal(f.discards.length, 1); assert.equal(f.discards[0].mediaId, "media-before");
  assert.equal(f.discards[0].scope.accountId, "account-a"); assert.equal(f.discards[0].scope.kind, "video");
  assert.equal(f.discards[0].scope.isCurrent(), true);
  f.modal.emit("account-change"); tree = ready(f);
  (f.panel(tree).props.onSharedPromptChange as (value: string) => void)("Brief privé du compte B"); f.render();
  assert.equal(f.discards[0].scope.isCurrent(), false);
  finishDiscard(true); await settle(); tree = f.render();
  assert.equal(f.panel(tree).props.sharedPrompt, "Brief privé du compte B");
  assert.equal(f.generations, 0); f.dispose();
});
