import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as React from "react";
import * as browserPopover from "../../lib/browserPopover.ts";
import * as tooltip from "../../lib/inrcyTooltip.ts";
import { IntlMessageFormat } from "intl-messageformat";
import * as models from "../../lib/aiMediaModelCatalog.ts";
import * as timeline from "../../lib/aiMediaVideoTimeline.ts";
import * as videoOptions from "../../lib/aiMediaVideoClientOptions.ts";
import { getAiMediaHeygenCinematicAvatarIssue } from "../../lib/aiMediaHeygenRoute.ts";

type Element = { type: unknown; props: Record<string, unknown> };
type ControlsProps = Parameters<typeof import("../../app/dashboard/_components/MediaEngineCreditControls.tsx").default>[0];
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const jsx = (type: unknown, props: Record<string, unknown> | null): Element => ({ type, props: props || {} });
const elements = (tree: unknown): Element[] => Array.isArray(tree) ? tree.flatMap(elements) : tree && typeof tree === "object" && "props" in tree ? [tree as Element, ...elements((tree as Element).props.children)] : [];
const text = (tree: unknown): string => Array.isArray(tree) ? tree.map(text).join("") : typeof tree === "string" || typeof tree === "number" ? String(tree) : tree && typeof tree === "object" && "props" in tree ? text((tree as Element).props.children) : "";
function find(tree: unknown, predicate: (element: Element) => boolean) {
  const element = elements(tree).find(predicate);
  assert.ok(element, "Expected rendered control is missing");
  return element;
}

function controls(overrides: Partial<ControlsProps> = {}, locale = "fr-FR") {
  const messages = JSON.parse(read(`messages/${locale}/media.json`)) as Record<string, string>;
  const t = (key: string, values: Record<string, string | number> = {}) => {
    assert.equal(typeof messages[key], "string", `Missing ${locale} translation: ${key}`);
    return String(new IntlMessageFormat(messages[key], locale).format(values));
  };
  const states: unknown[] = []; let cursor = 0;
  const changes: unknown[][] = [];
  const modules = new Map<string, unknown>([
    ["react", { ...React, useId: () => "heygen-controls", useRef: () => ({ current: null }), useEffect() {}, useState(initial: unknown) {
      const index = cursor++;
      if (!(index in states)) states[index] = initial;
      return [states[index], (value: unknown) => { states[index] = typeof value === "function" ? (value as (current: unknown) => unknown)(states[index]) : value; }];
    } }],
    ["react/jsx-runtime", { jsx, jsxs: jsx, Fragment: "fragment" }],
    ["next-intl", { useLocale: () => locale, useTranslations: () => t }],
    ["@/lib/aiMediaModelCatalog", models], ["@/lib/aiMediaVideoTimeline", timeline],
    ["@/lib/aiMediaVideoClientOptions", videoOptions],
    ["@/lib/browserPopover", browserPopover], ["@/lib/inrcyTooltip", tooltip],
    ["./MediaEngineCreditControls.module.css", { __esModule: true, default: new Proxy({}, { get: (_target, key) => key }) }],
  ]);
  function load<T>(file: string): T {
    const output = ts.transpileModule(read(file), { fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    const record = { exports: {} as T };
    new Function("module", "exports", "require", output)(record, record.exports, (name: string) => {
      if (name === "./MediaGenerationWarning") return load("app/dashboard/_components/MediaGenerationWarning.tsx");
      if (name === "./CompatiblePopover") return load("app/dashboard/_components/CompatiblePopover.tsx");
      if (name.endsWith(".module.css")) return { __esModule: true, default: new Proxy({}, { get: (_target, key) => key }) };
      assert.ok(modules.has(name), `Unexpected UI dependency: ${name}`);
      return modules.get(name);
    });
    return record.exports;
  }
  const component = load<{ default: (props: ControlsProps) => Element }>("app/dashboard/_components/MediaEngineCreditControls.tsx");
  const props: ControlsProps = { kind: "video", videoEngine: "omni", imageEngine: "openai", resolution: "720p", referenceCount: 0, brief: "Une personne salue devant son atelier.", disabled: false, durationSeconds: 8, sceneMode: "single", videoMaxDurationSeconds: 30,
    onVideoEngineChange: (...value) => changes.push(["engine", ...value]), onImageEngineChange: (...value) => changes.push(["image", ...value]), onResolutionChange: (...value) => changes.push(["resolution", ...value]), onDurationSceneChange: (...value) => changes.push(["duration", ...value]), ...overrides };
  const render = () => { cursor = 0; return component.default(props); };
  const renderInfo = () => {
    const opened = render();
    const modal = find(opened, (element) => typeof element.type === "function" && element.type.name === "MediaEngineInfoModal");
    return (modal.type as (props: Record<string, unknown>) => Element)(modal.props);
  };
  return { render, renderInfo, changes, t, openInfo() {
    const trigger = find(render(), (element) => element.props["aria-haspopup"] === "dialog");
    (trigger.props.onClick as () => void)();
    const opened = render();
    assert.equal(find(opened, (element) => element.props["aria-haspopup"] === "dialog").props["aria-expanded"], true);
    return renderInfo();
  } };
}

test("new HeyGen choices expose Cinematic only and retired or standard routes stay absent, including supplied voices", () => {
  for (const hasProvidedCharacterVoice of [false, true]) {
    const tree = controls({ hasProvidedCharacterVoice, includeHeygenCinematic: true, format: "story", referenceCount: 1, hasCharacterReferences: true }).render();
    const choices = elements(tree).filter(element => element.type === "option" && String(element.props.value).startsWith("heygen-avatar:"));
    assert.deepEqual(choices.map(element => element.props.value), ["heygen-avatar:720p:cinematic"]);
    assert.ok(!elements(tree).some((element) => element.type === "option" && String(element.props.value).startsWith("heygen:")));
  }
  assert.equal(elements(controls().render()).some(element => element.type === "option" && String(element.props.value).startsWith("heygen-avatar:")), false);
});

test("a historical HeyGen selection is a disabled placeholder until an explicit Cinematic choice, even at the same engine and quality", () => {
  const common: Partial<ControlsProps> = {videoEngine:"heygen-avatar",resolution:"720p",format:"story",referenceCount:1,hasCharacterReferences:true,
    includeHeygenCinematic:true,videoAudioChoice:{teamVideoSpeechMode:"characters"}};
  const runtime=controls(common),tree=runtime.render();
  const select=find(tree,node=>node.type === "select" && String(node.props.id).endsWith("-engine"));
  const values=elements(select).filter(node=>node.type === "option").map(node=>node.props.value);
  assert.equal(new Set(values).size,values.length);
  assert.equal(select.props.value, "");
  const placeholder=find(select,node=>node.type === "option" && node.props.value === "");
  assert.equal(placeholder.props.disabled,true);assert.equal(text(placeholder),runtime.t("ai_generator_choose_engine"));
  const option=find(select,node=>node.type === "option" && node.props.value === "heygen-avatar:720p:cinematic");
  assert.equal(option.props.disabled,false);assert.ok(text(option).includes("HeyGen Avatar Cinematic"));
  assert.equal(elements(tree).some(node=>node.props["data-media-heygen-mode"]!==undefined),false);
  for(const value of ["heygen-avatar:720p","heygen-avatar:1080p","heygen-avatar:1080p:cinematic","heygen-avatar:720p:cinematic:extra"]){
    assert.equal(values.includes(value),false);
    (select.props.onChange as (event:{target:{value:string}})=>void)({target:{value}});
    assert.deepEqual(runtime.changes,[],"a parsed historical or absent choice cannot bypass the actual menu");
  }
  (select.props.onChange as (event:{target:{value:string}})=>void)({target:{value:"heygen-avatar:720p:cinematic"}});
  assert.deepEqual(runtime.changes,[["engine","heygen-avatar","720p","cinematic"]]);
  const cinematic=controls({...common,heygenVideoMode:"cinematic"}),cinematicSelect=find(cinematic.render(),node=>node.type === "select" && String(node.props.id).endsWith("-engine"));
  assert.equal(cinematicSelect.props.value,"heygen-avatar:720p:cinematic");
  (cinematicSelect.props.onChange as (event:{target:{value:string}})=>void)({target:{value:"heygen-avatar:720p"}});
  assert.deepEqual(cinematic.changes,[],"the removed standard route cannot be selected from a forged native event");
  (cinematicSelect.props.onChange as (event:{target:{value:string}})=>void)({target:{value:"heygen-avatar:720p:cinematic"}});
  assert.deepEqual(cinematic.changes,[["engine","heygen-avatar","720p","cinematic"]]);
  const twoPeople=controls({...common,referenceCount:2,unavailableVideoVariantReasons:{"heygen-avatar":"Présentateur Auto incompatible"}}).render();
  assert.equal(elements(twoPeople).some(node=>node.type === "option" && node.props.value === "heygen-avatar:720p"),false);
  assert.equal(find(twoPeople,node=>node.type === "option" && node.props.value === "heygen-avatar:720p:cinematic").props.disabled,false);
  const incompatible=controls({...common,unavailableVideoVariantReasons:{"heygen-avatar:cinematic":"Voix off distincte incompatible"}}).render();
  assert.equal(find(incompatible,node=>node.type === "option" && node.props.value === "heygen-avatar:720p:cinematic").props.disabled,true);
  assert.equal(find(incompatible,node=>node.type === "option" && node.props.value === "omni:720p").props.disabled,false);
});

test("the central choice parser preserves legacy API engines and accepts only the native cinematic quality",()=>{
  assert.deepEqual(videoOptions.parseMediaVideoChoice("heygen-avatar:1080p"),{engine:"heygen-avatar",resolution:"1080p"});
  assert.deepEqual(videoOptions.parseMediaVideoChoice("heygen-avatar:720p:cinematic"),{engine:"heygen-avatar",resolution:"720p",heygenVideoMode:"cinematic"});
  for(const value of ["heygen-avatar:1080p:cinematic","wan27:720p:cinematic","heygen-avatar:720p:cinematic:extra","missing:720p","heygen-avatar:720p:",null])assert.equal(videoOptions.parseMediaVideoChoice(value),null);
});

test("the information guide lists Cinematic alone with its own native rate and duration, while a historical standard selection stays inactive",()=>{
  const audioChoice: models.AiMediaVideoAudioChoice={creationMode:"free",teamVideoSpeechMode:"characters",heygenVideoMode:"cinematic"};
  const common: Partial<ControlsProps>={videoEngine:"heygen-avatar",resolution:"720p",includeHeygenCinematic:true,format:"story",referenceCount:1,hasCharacterReferences:true,videoAudioChoice:audioChoice};
  const runtime=controls({...common,heygenVideoMode:"cinematic"}),info=runtime.openInfo();
  const choices=elements(info).filter(node=>node.props["data-media-engine-info-choice"]!==undefined);
  const ids=choices.map(node=>node.props["data-media-engine-info-choice"]);assert.equal(ids.length,new Set(ids).size);
  assert.equal(ids.includes("heygen-avatar"),false);assert.equal(ids.includes("heygen"),false);
  assert.equal(find(info,node=>node.props["data-media-engine-info-choice"]==="heygen-avatar:cinematic").props["aria-pressed"],true);
  const card=find(info,node=>node.props["data-media-engine-info-variant"]==="heygen-avatar:cinematic");
  assert.equal(card.props["data-active"],true);assert.ok(text(card).includes(runtime.t("ai_generator_heygen_cinematic_hint")));
  assert.match(text(card), /Pour chaque personnage, choisissez une voix IA ou ajoutez un vocal/);
  assert.match(text(card), /1 à 10 secondes, 3 Mo maximum/);
  assert.match(text(card), /échantillon de voix ; le Script ou le dialogue Exact définit les paroles à prononcer/);
  assert.ok(text(card).includes(runtime.t("ai_generator_engine_info_max_duration",{seconds:"15"})));
  assert.ok(text(card).includes(runtime.t("ai_generator_model_credit_rate_short",{credits:String(models.getAiMediaVideoCreditRate("heygen-avatar","720p",audioChoice))})));
  assert.ok(text(card).includes("720p"));assert.doesNotMatch(text(card),/1080p/);
  assert.equal(text(info).includes(runtime.t("ai_generator_heygen_presenter_hint")),false);
  const historical=controls(common);let oldInfo=historical.openInfo();
  assert.equal(elements(oldInfo).some(node=>node.props["data-media-engine-info-choice"]==="heygen-avatar"),false);
  (find(oldInfo,node=>node.props["data-media-engine-info-choice"]==="heygen-avatar:cinematic").props.onClick as ()=>void)();oldInfo=historical.renderInfo();
  assert.equal(find(oldInfo,node=>node.props["data-media-engine-info-variant"]==="heygen-avatar:cinematic").props["data-active"],false);
  assert.deepEqual(historical.changes,[],"reading Cinematic information never upgrades an old selection");
});

test("the compact video list keeps the selected engine, prioritizes native quality and expands without changing the quote", () => {
  const runtime = controls({ videoEngine: "omni", resolution: "720p", format: "landscape" });
  const visible = () => elements(runtime.render()).filter(node => node.type === "optgroup" && !node.props.hidden)
    .flatMap(group => elements(group).filter(node => node.type === "option").map(node => node.props.value));
  const toggle = () => find(runtime.render(), node => node.type === "button" && node.props["aria-controls"] === "heygen-controls-engine");
  assert.equal(toggle().props["aria-expanded"], false);
  assert.equal(text(toggle()), "Tous");
  assert.equal(visible().length, 4);
  assert.equal(visible()[0], "veo:1080p");
  assert.ok(visible().includes("omni:720p"));
  (toggle().props.onClick as () => void)();
  assert.equal(toggle().props["aria-expanded"], true);
  assert.equal(text(toggle()), "Sélection");
  assert.deepEqual(visible().sort(), videoOptions.getMediaVideoEngineQualityChoices().map(item => item.value).sort());
  (toggle().props.onClick as () => void)();
  assert.equal(visible().length, 4);
  assert.deepEqual(runtime.changes, []);
});

test("shortlist respects duration, required references, explicit choices and pricing intent", () => {
  const visible = (overrides: Partial<ControlsProps>) => elements(controls(overrides).render())
    .filter(node => node.type === "optgroup" && !node.props.hidden)
    .flatMap(group => elements(group).filter(node => node.type === "option").map(node => node.props.value));
  const short = visible({ durationSeconds: 6 });
  assert.ok(short.includes("veo:720p"));
  assert.ok(!short.includes("veo:1080p"));
  assert.ok(visible({ videoEngine: "grok", resolution: "720p" }).includes("grok:720p"));
  assert.ok(visible({ brief: "Une vidéo à petit budget" }).includes("grok-lite:720p"));
  assert.equal(visible({ includeHeygenCinematic: true, format: "story", referenceCount: 1, hasCharacterReferences: true })[0], "heygen-avatar:720p:cinematic");
  assert.ok(!visible({ includeHeygenCinematic: true, format: "story" }).includes("heygen-avatar:720p:cinematic"));
});

test("available engine and quality choices continue to reach the selection callback", () => {
  const runtime = controls({ videoEngine: "omni", resolution: "720p" });
  const tree = runtime.render();
  const select = find(tree, (element) => element.type === "select" && String(element.props.id).endsWith("-engine"));
  assert.equal(elements(select).filter((element) => element.type === "option").length, videoOptions.getMediaVideoEngineQualityChoices().length);
  assert.equal(elements(select).some(element => element.type === "option" && String(element.props.value).startsWith("wan3:")), false);
  const option = find(select, (element) => element.type === "option" && element.props.value === "grok-lite:1080p");
  assert.equal(option.props.disabled, false);
  (select.props.onChange as (event: { target: { value: string } }) => void)({ target: { value: "grok-lite:1080p" } });
  assert.deepEqual(runtime.changes, [["engine", "grok-lite", "1080p"]]);
  assert.equal(find(controls().render(), (element) => element.type === "select" && String(element.props.id).endsWith("-engine")).props.value, "omni:720p");
});

test("personal character voices offer only engines at most sixteen credits per second with an explicit choice", () => {
  const runtime = controls({ videoEngine: "wan27", referenceCount: 2, hasProvidedCharacterVoice: true,
    allowedVideoEngines: ["wan27", "kling"], allowedVideoEnginesReason: "Moteur avec voix fournie" });
  const select = find(runtime.render(), element => element.type === "select" && String(element.props.id).endsWith("-engine"));
  const options = elements(select).filter(element => element.type === "option");
  assert.deepEqual([...new Set(options.map(option => String(option.props.value).split(":")[0]))].sort(), ["kling", "wan27"]);
  assert.ok(options.every(option => option.props.disabled === false));
  (select.props.onChange as (event: {target:{value:string}}) => void)({target:{value:"kling:1080p"}});
  assert.deepEqual(runtime.changes, [], "a forced expensive option cannot trigger a selection");
  (select.props.onChange as (event: {target:{value:string}}) => void)({target:{value:"kling:720p"}});
  assert.deepEqual(runtime.changes, [["engine", "kling", "720p"]]);
  runtime.changes.length = 0;
  (select.props.onChange as (event: {target:{value:string}}) => void)({target:{value:"wan27:1080p"}});
  assert.deepEqual(runtime.changes, [["resolution", "1080p"]]);
});

test("the information guide excludes retired HeyGen at every account duration and remains closable", () => {
  for (const maximum of [15, 20, 30]) {
    const runtime = controls({ videoMaxDurationSeconds: maximum, disabled: true });
    const tree = runtime.render();
    assert.ok(!find(tree, (element) => element.type === "fieldset").props.disabled, "The information button must remain available during generation");
    assert.ok(elements(tree).filter((element) => element.type === "select").every((element) => element.props.disabled === true), "Generation settings remain locked");
    assert.ok(!find(tree, (element) => element.props["aria-haspopup"] === "dialog").props.disabled);
    const dialog = runtime.openInfo();
    assert.equal(dialog.type, "dialog");
    assert.doesNotMatch(text(dialog), /HeyGen Video/i);
    assert.deepEqual(elements(dialog).filter((element) => element.type === "h3").map(text), [models.getAiMediaVideoModel("omni").label]);
    assert.ok(text(dialog).includes(runtime.t("ai_generator_engine_info_cost_note")), "The guide still explains what the displayed Studio cost covers");
    assert.doesNotMatch(text(dialog), /50\s*%|\$|USD|31 octobre/, "Wholesale promotions must not imply a permanent client discount");
    const close = find(dialog, (element) => element.type === "button" && element.props["aria-label"] === runtime.t("ai_generator_engine_info_close"));
    (close.props.onClick as () => void)();
    assert.equal(find(runtime.render(), (element) => element.props["aria-haspopup"] === "dialog").props["aria-expanded"], false);
  }
});

test("the compact guide keeps every model accessible while showing one translated detail without changing the generation engine", () => {
  for (const locale of ["fr-FR", "en-GB", "es-ES", "it-IT", "de-DE", "nl-NL", "pt-PT", "th-TH", "zh-CN"]) {
    for (const kind of ["video", "image"] as const) {
      const runtime = controls({ kind, includeHeygenCinematic: true, format: "story", referenceCount: 1, hasCharacterReferences: true }, locale);
      let dialog = runtime.openInfo();
      const catalogue = kind === "video" ? models.AI_MEDIA_AVAILABLE_VIDEO_MODELS.map(model => model.id === "heygen-avatar" ? models.AI_MEDIA_HEYGEN_CINEMATIC_AVATAR_MODEL : model) : models.AI_MEDIA_IMAGE_MODELS;
      for (const model of catalogue) {
        const choices = elements(dialog).filter((element) => element.type === "button" && "aria-pressed" in element.props);
        assert.equal(choices.length, catalogue.length, `${locale}: all ${kind} choices remain available`);
        const choice = choices.find((element) => text(element).includes(model.label));
        assert.ok(choice, `${locale}: ${model.label}`);
        (choice.props.onClick as () => void)();
        dialog = runtime.renderInfo();
        const headings = elements(dialog).filter((element) => element.type === "h3");
        assert.deepEqual(headings.map(text), [model.label], "Only the viewed model has a detailed card");
        const cinematic = kind === "video" && model.id === "heygen-avatar";
        assert.ok(text(dialog).includes(runtime.t(cinematic ? "ai_generator_heygen_mode_cinematic" : `ai_generator_engine_info_${kind}_use_${model.id}`)), locale);
        assert.ok(text(dialog).includes(runtime.t(cinematic ? "ai_generator_heygen_cinematic_settings" : `ai_generator_engine_info_${kind}_limits_${model.id}`)), locale);
        assert.equal(text(dialog).includes(runtime.t("ai_generator_heygen_cinematic_voice_hint")), cinematic, `${locale}: character voice help belongs only to Cinematic`);
        if (kind === "video") assert.doesNotMatch(text(dialog), /HeyGen Video/i);
        assert.doesNotMatch(text(dialog), /ai_generator_|\{seconds\}/);
      }
      assert.deepEqual(runtime.changes, [], "Browsing information must not alter generation settings");
    }
  }
});

test("historical canvases and speech modes never restore a standard choice; Cinematic remains bounded by the real shared preflight", () => {
  for (const format of ["square", "portrait", "story", "landscape"] as const) for (const hasCharacterReferences of [false, true]) for (const teamVideoSpeechMode of ["voiceover", "characters"] as const) {
    const issue=getAiMediaHeygenCinematicAvatarIssue({kind:"video",videoEngine:"heygen-avatar",heygenVideoMode:"cinematic",format,videoResolution:"720p",durationSeconds:8,
      inspirationImages:hasCharacterReferences?[{role:"character"}]:[],withNarration:teamVideoSpeechMode === "voiceover"});
    const tree = controls({ format, videoEngine: "heygen-avatar", resolution: "1080p", referenceCount: hasCharacterReferences ? 1 : 0,
      includeHeygenCinematic:true,hasCharacterReferences,unavailableVideoVariantReasons:issue?{"heygen-avatar:cinematic":issue.message}:undefined,
      videoAudioChoice: { creationMode: "free", teamVideoSpeechMode, withNarration: teamVideoSpeechMode === "voiceover" } }).render();
    const select = find(tree, node => node.type === "select" && String(node.props.id).endsWith("-engine"));
    assert.equal(select.props.value, "");
    assert.equal(find(select,node=>node.type === "option" && node.props.value === "").props.disabled,true);
    assert.deepEqual(elements(select).filter(node=>node.type === "option" && String(node.props.value).startsWith("heygen-avatar:")).map(node=>node.props.value),["heygen-avatar:720p:cinematic"]);
    assert.equal(find(select,node=>node.type === "option" && node.props.value === "heygen-avatar:720p:cinematic").props.disabled,Boolean(issue));
  }
  assert.deepEqual(models.getAiMediaVideoModel("heygen-avatar").resolutions,["720p","1080p"],"historical metadata keeps its readable provider catalogue");
});
