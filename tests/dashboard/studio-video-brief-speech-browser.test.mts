import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { chromium, webkit, type Page } from "@playwright/test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const taskRoot = path.resolve(repo, "../..");
const read = (file: string) => readFileSync(path.join(repo, file), "utf8");
const compile = (source: string) => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
const sources: Record<string, string> = {};
for (const [name, file] of [["react", "react.production.js"], ["react/jsx-runtime", "react-jsx-runtime.production.js"], ["react-dom", "react-dom.production.js"], ["react-dom/client", "react-dom-client.production.js"], ["scheduler", "scheduler.production.js"]]) {
  const packageName = name.startsWith("react-dom") ? "react-dom" : name.startsWith("react") ? "react" : name;
  sources[name] = readFileSync(path.join(path.dirname(require.resolve(`${packageName}/package.json`)), "cjs", file), "utf8");
}
const stubNames = new Set(["next-intl", "@/app/dashboard/_hooks/useMediaGeneration", "../_hooks/useMediaGeneration", "../_hooks/useMediaEnginePreference", "../_hooks/useMediaCreditQuote", "../_hooks/useInrAssistantLocalInterface", "@/lib/mediaGenerationReferenceClient", "./MediaLibraryPickerModal", "./MediaSubjectVoiceButton", "./MediaBusinessDnaHelp", "./MediaQuotaSummary", "./MediaCharacterVoiceLibraryPicker", "./MediaGenerationCreationWorkspace"]);
for (const name of ["next/image", "@/app/dashboard/_hooks/useMediaResultReveal", "@/lib/browserAccountCache", "./MediaResultViewer", "./DashboardMobileSelect"]) stubNames.add(name);
stubNames.add("./VideoCreditRecharge");
stubNames.add("hls.js");
stubNames.add("../_hooks/usePaidMediaAction");
stubNames.add("@/lib/mediaLibraryUploadClient");
function add(file: string) {
  if (sources[file]) return;
  sources[file] = "";
  sources[file] = compile(read(file)).replace(/\brequire\("([^"\n]+)"\)/g, (original, name: string) => {
    if (stubNames.has(name) || sources[name] && !name.startsWith("lib/")) return original;
    if (name.endsWith(".css")) return `require(${JSON.stringify(name)})`;
    const base = name.startsWith("@/") ? name.slice(2) : name.startsWith(".") ? path.posix.join(path.posix.dirname(file), name) : null;
    assert.ok(base, `Unexpected browser dependency ${name}`);
    const resolved = /\.tsx?$/.test(base) ? base : existsSync(path.join(repo, `${base}.ts`)) ? `${base}.ts` : `${base}.tsx`;
    assert.ok(resolved.startsWith("lib/") || resolved.startsWith("app/dashboard/_components/") ||
      resolved === "app/dashboard/mediatheque/MediaLibraryVideo.tsx", resolved);
    add(resolved);
    return `require(${JSON.stringify(resolved)})`;
  });
}
add("app/dashboard/_components/MediaFreeGenerator.tsx");
// The engine selector is a real interactive component; external IO stays mocked.
add("app/dashboard/_components/MediaEngineCreditControls.tsx");
add("app/dashboard/_components/MediaGenerationCreationWorkspace.tsx");
add("app/dashboard/_components/MediaSubjectVoiceButton.tsx");
add("app/dashboard/_components/MediaQuotaSummary.tsx");
add("app/dashboard/_components/MediaBusinessDnaHelp.tsx");
add("app/dashboard/_components/MediaLibraryPickerModal.tsx");
const rechargeSource = ts.createSourceFile("VideoCreditRecharge.tsx", read("app/dashboard/_components/VideoCreditRecharge.tsx"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const rechargeButton = rechargeSource.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "MediaCreditRechargeButton");
assert.ok(rechargeButton, "The finite balance uses the actual native recharge button");
sources["fixture-native-recharge"] = compile(`const {useId,useRef,useState,useEffect}=require("react");const {createPortal}=require("react-dom");const {useTranslations}=require("next-intl");const {useInrAssistantLocalInterface}=require("../_hooks/useInrAssistantLocalInterface");const styles=require("./VideoCreditRecharge.module.css").default;const detectClientBillingPlatform=()=>"web";const MediaCreditPacksPanel=()=>{throw Error("No purchase panel is opened in this fixture")};${rechargeButton.getText(rechargeSource)}`);
const messages = JSON.parse(read("messages/fr-FR/media.json"));
const catalogs = Object.fromEntries(["fr-FR", "en-GB", "de-DE", "es-ES", "it-IT", "nl-NL", "pt-PT", "th-TH", "zh-CN"].map(locale => [locale, JSON.parse(read(`messages/${locale}/media.json`))]));
const boosterCatalogs = Object.fromEntries(Object.keys(catalogs).map(locale => [locale, JSON.parse(read(`messages/${locale}/booster.json`))]));
const shellCatalogs = Object.fromEntries(Object.keys(catalogs).map(locale => [locale, JSON.parse(read(`messages/${locale}/shell.json`))]));
const settingsCatalogs = Object.fromEntries(Object.keys(catalogs).map(locale => {
  const settings = JSON.parse(read(`messages/${locale}/settings.json`));
  return [locale, Object.fromEntries(["video_credit_recharge", "media_credit_recharge_title", "video_credit_close"].map(key => [key, settings[key]]))];
}));
const fixture = `
const sources=${JSON.stringify(sources)},catalogs=${JSON.stringify(catalogs)},boosterCatalogs=${JSON.stringify(boosterCatalogs)},shellCatalogs=${JSON.stringify(shellCatalogs)},settingsCatalogs=${JSON.stringify(settingsCatalogs)},loaded={};
window.studioRequests=[];window.studioQuotes=[];window.networkCalls=0;window.fixtureLocale='fr-FR';
window.fixtureUseRealWorkspace=false;window.fixtureUnlimited=true;window.fixtureRecovery={pending:false,checking:false,cancelling:false};window.recoveryOperations={reads:0,pauses:0,cancels:0};
window.fixtureStudioInterfaces={};window.fixtureWorkingPanels={};window.parentEscapes=0;
window.fixtureReferencePreparationEnabled=false;window.referencePreparations=0;
window.fixtureVoiceUploadsEnabled=false;window.fixtureVoiceUploads=0;window.fixtureVoiceDeletes=[];window.fixtureMusicCatalogueEnabled=false;window.fixtureMusicCatalogueCalls=0;window.fixtureAudioPlays=[];window.fixtureAudioPauses=0;
const fixturePngCanvas=document.createElement('canvas');fixturePngCanvas.width=fixturePngCanvas.height=2;
const fixturePngContext=fixturePngCanvas.getContext('2d');fixturePngContext.fillStyle='#4080c0';fixturePngContext.fillRect(0,0,2,2);window.fixtureReferencePng=fixturePngCanvas.toDataURL('image/png').split(',')[1];
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!event.defaultPrevented)window.parentEscapes++});
window.fetch=(url,init)=>{if(String(url).startsWith('/api/media-generation/voice-reference?path=')&&init?.method==='DELETE'&&window.fixtureVoiceUploadsEnabled){const path=new URL(url,location.href).searchParams.get('path');if(!path?.startsWith('_studio-voice-references/2026-11-07/fixture__1794042000000__00000000-0000-4000-8000-')){window.networkCalls++;throw Error('Only this fixture owns its synthetic vocal cleanup')}window.fixtureVoiceDeletes.push(path);return Promise.resolve(Response.json({ok:true}))}if(url==='/api/media-generation/references'&&init?.method==='GET')return Promise.resolve(Response.json({ok:true,accountId:'fixture',memory:null,media:[],unavailableMediaIds:[]}));if(url==='/api/media-generation/voice-reference'&&window.fixtureVoiceUploadsEnabled){window.fixtureVoiceUploads++;if(init.method!=='POST')throw Error('Only local test uploads');return Promise.resolve(Response.json({ok:true,sample:{path:'_studio-voice-references/2026-11-07/fixture__1794042000000__00000000-0000-4000-8000-'+String(window.fixtureVoiceUploads).padStart(12,'0')+'.wav',mimeType:'audio/wav',name:init.body?.get('file')?.name||'vocal-'+window.fixtureVoiceUploads+'.wav',durationSeconds:8,sizeBytes:256044}}))}if(url==='/api/booster/soundtracks'&&window.fixtureMusicCatalogueEnabled){window.fixtureMusicCatalogueCalls++;return Promise.resolve(Response.json({ok:true,soundtracks:['piano-serein','guitare-solaire'].map(id=>({id,label:id,description:'Extrait local de test',durationSeconds:24,audioPreview:'/api/booster/soundtracks/'+id+'/preview?v=24'}))}))}window.networkCalls++;throw Error('This local fixture never calls a remote API')};
const noOp=()=>{};
function require(name){
 if(loaded[name])return loaded[name].exports;
 if(name.endsWith('usePaidMediaAction'))return {__esModule:true,default:()=>({paidActionsLocked:false,subscriptionLabel:'Mon abonnement',openSubscription:()=>{throw Error('Subscribed fixture must not open subscription')}})};
 if(name==='@/lib/mediaLibraryUploadClient')return {uploadFileToMediaLibrary:async()=>{throw Error('Unexpected memory upload in presentation fixture')}};
 if(name==='next-intl')return {useLocale:()=>window.fixtureLocale,useTranslations:namespace=> (key,values={})=>((namespace==='settings'?settingsCatalogs:namespace==='booster'?boosterCatalogs:namespace==='shell'?shellCatalogs:catalogs)[window.fixtureLocale][key]||key).replace(/\\{(\\w+)\\}/g,(_,key)=>String(values[key]??'{'+key+'}'))};
 if(name.endsWith('useMediaGeneration'))return {__esModule:true,default:()=>{
  const[,refresh]=React.useState(0);window.refreshRecovery=()=>refresh(value=>value+1);const state=window.fixtureRecovery;
  return {quota:{accountId:'fixture',creditsReady:true,unlimited:window.fixtureUnlimited,studioEnabled:true,credits:{remaining:1200,includedRemaining:1000,purchasedRemaining:200,unit:'credit'},images:{remaining:1200,includedRemaining:1000,purchasedRemaining:200,unit:'credit'},videoMaxDurationSeconds:30},quotaLoading:false,busy:state.checking,progress:79,error:'',result:null,canRecover:state.pending,recovering:state.checking,canPauseRecovery:state.checking&&!state.cancelling,cancellationPending:state.cancelling,recoveryContext:state.pending?{kind:'video',format:'story'}:null,loadQuota:noOp,
   generate:async request=>{window.studioRequests.push(request)},
   retryRecovery:()=>{window.recoveryOperations.reads++;state.checking=true;window.refreshRecovery();return new Promise((resolve,reject)=>{window.rejectRecovery=reject})},
   pauseRecovery:()=>{if(!state.checking||state.cancelling)return false;window.recoveryOperations.pauses++;state.checking=false;state.pending=true;window.refreshRecovery();if(window.rejectRecovery){const error=new Error('Recovery paused');error.name='MediaGenerationRecoveryPausedError';window.rejectRecovery(error);window.rejectRecovery=null}return true},
   cancelRecovery:async()=>{window.recoveryOperations.cancels++},cancelGeneration:()=>{window.recoveryOperations.cancels++;return false}};
 },MediaGenerationAccountChangedError:class extends Error{},MediaGenerationCancelledError:class extends Error{}};
 if(name.endsWith('useMediaEnginePreference'))return {__esModule:true,default:()=>{const restore=require('lib/aiMediaModelCatalog.ts').restoreAiMediaVideoPreference;const[value,setValue]=React.useState(()=>({imageEngine:'openai',...restore('wan3','720p')}));return {...value,update:patch=>setValue(current=>{const candidate={...current,...patch};return {...candidate,...restore(candidate.videoEngine,candidate.videoResolution)}})}}};
 if(name.endsWith('useMediaCreditQuote'))return {__esModule:true,default:(input,quota,enabled)=>{window.studioQuotes.push({...input,enabled});return {ready:true,insufficient:false,authorization:{expectedCredits:88,creditQuoteId:'fixture-quote'},quote:{totalCredits:88}}}};
 if(name.endsWith('useInrAssistantLocalInterface'))return {useInrAssistantLocalInterface:(id,snapshot,handlers,enabled,locked)=>{React.useLayoutEffect(()=>{window.fixtureStudioInterfaces[id]={snapshot,handlers,enabled,locked}})}};
 if(name==='@/lib/mediaGenerationReferenceClient')return {async prepareMediaGenerationImageReference(file){if(!window.fixtureReferencePreparationEnabled)throw Error('No uploads allowed');window.referencePreparations++;return {name:file.name,data:window.fixtureReferencePng,mimeType:'image/png'}},prepareMediaGenerationLibraryReferenceFile(){throw Error('No uploads allowed')}};
 if(name==='./MediaGenerationCreationWorkspace')return {__esModule:true,default:props=>window.fixtureUseRealWorkspace?React.createElement(require('app/dashboard/_components/MediaGenerationCreationWorkspace.tsx').default,props):React.createElement('div',{'data-media-creation-stage':true,style:{padding:24}},'Aperçu de votre vidéo'),MediaGenerationSettingsTabs:props=>window.fixtureUseRealWorkspace?React.createElement(require('app/dashboard/_components/MediaGenerationCreationWorkspace.tsx').MediaGenerationSettingsTabs,props):React.createElement('div',{className:'editor-tabs',role:'tablist'},props.tabs.map(tab=>React.createElement('button',{key:tab.id,id:props.idPrefix+'-tab-'+tab.id,role:'tab','aria-selected':props.activeTab===tab.id,onClick:()=>props.onChange(tab.id)},tab.label)))};
 if(name==='next/image')return {__esModule:true,default:props=>React.createElement('img',props)};
 if(name==='@/app/dashboard/_hooks/useMediaResultReveal')return {useMediaResultReveal:()=>({reviewRef:React.useRef(null),headingRef:React.useRef(null)})};
 if(name==='@/lib/browserAccountCache')return {getActiveBrowserUserId:()=>null};
 if(name==='./MediaResultViewer')return {__esModule:true,default:()=>null};
 if(name==='./DashboardMobileSelect')return {__esModule:true,default:props=>React.createElement('select',{'aria-label':props.ariaLabel,value:props.value,onChange:event=>props.onChange(event.target.value)},props.options.map(option=>React.createElement('option',{key:option.value,value:option.value},option.label)))};
 if(name==='./MediaSubjectVoiceButton'||name==='./MediaQuotaSummary'||name==='./MediaBusinessDnaHelp')return {__esModule:true,default:require('app/dashboard/_components/'+name.slice(2)+'.tsx').default};
 if(name==='./VideoCreditRecharge')return require('fixture-native-recharge');
 if(name==='./MediaLibraryPickerModal')return {__esModule:true,default:props=>props.open?React.createElement('section',{'data-fixture-library-open':true},React.createElement('button',{type:'button',onClick:props.onClose},'Fermer la médiathèque de test')):null};
 if(name==='./MediaCharacterVoiceLibraryPicker')return {__esModule:true,default:()=>null};
 if(name.endsWith('.css')){const prefix=name.includes('FreeGenerator')?'free-':name.includes('CreationWorkspace')?'editor-':name.includes('MediaGenerationWarning')?'warning-':name.includes('EngineCreditControls')?'engine-':name.includes('PromptHelp')?'help-':name.includes('QuotaSummary')?'quota-':name.includes('VideoCreditRecharge')?'recharge-':name.includes('MediaGenerator.module')?'gen-':name.includes('StudioMusicLibrary')?'music-':name.includes('StudioExactDialogueEditor')?'dialogue-':name.includes('StudioVoicePool')?'pool-':name.includes('MediaCharacterVoiceInput')?'voice-':'other-';return {__esModule:true,default:new Proxy({},{get:(_,key)=>prefix+String(key)})};}
 if(name==='app/dashboard/_components/MediaEngineCreditControls.ts')name='app/dashboard/_components/MediaEngineCreditControls.tsx';
 if(!sources[name])throw Error('Missing browser fixture module '+name);
 const record=loaded[name]={exports:{}};new Function('require','module','exports',sources[name])(require,record,record.exports);return record.exports;
}
const React=require('react'),Free=require('app/dashboard/_components/MediaFreeGenerator.tsx').default;
window.fixtureRoot=require('react-dom/client').createRoot(document.getElementById('root'));
const captureWorkingPanel=(kind,panel)=>{window.fixtureWorkingPanels[kind]=panel};
window.renderStudio=(prompt='Un jardinier taille une haie. Lumière naturelle, plan rapproché.',kind='video')=>window.fixtureRoot.render(React.createElement(Free,{key:kind+'-'+window.fixtureLocale,source:'studio',acceptMode:'library',mediaType:kind,initialPrompt:prompt,onAccepted:noOp,onWorkingPanelChange:captureWorkingPanel}));
window.restoreStudioPanel=(prompt,kind,panel)=>window.fixtureRoot.render(React.createElement(Free,{key:kind+'-'+window.fixtureLocale+'-restored',source:'studio',acceptMode:'library',mediaType:kind,initialPrompt:prompt,initialWorkingPanel:panel,onAccepted:noOp,onWorkingPanelChange:captureWorkingPanel}));
window.renderStudio();
window.renderLibrary=()=>{
 const fetchStudio=window.fetch;
 window.fetch=(url,init)=>String(url).startsWith('/api/media-library/items?')?Promise.resolve(Response.json({ok:true,items:window.fixtureLibraryItems})):fetchStudio(url,init);
 window.fixtureRoot.render(React.createElement(require('app/dashboard/_components/MediaLibraryPickerModal.tsx').default,{open:true,accept:'audio',confirmLabel:'Utiliser ce vocal',onClose:noOp,onConfirm:items=>{window.fixtureLibrarySelection=items.map(item=>item.id)}}));
};
`;
const prefix = (css: string, name: string) => css.replace(/\.([a-zA-Z_][\w-]*)/g, `.${name}-$1`);
const css = prefix(read("app/dashboard/_components/SoundtrackExplorer.module.css"), "other") + prefix(read("app/dashboard/_components/MediaFreeGenerator.module.css"), "free") + prefix(read("app/dashboard/_components/MediaGenerationCreationWorkspace.module.css"), "editor") + prefix(read("app/dashboard/_components/MediaEngineCreditControls.module.css"), "engine") + prefix(read("app/dashboard/_components/MediaGeneratorModal.module.css"), "modal") + prefix(read("app/dashboard/_components/MediaPromptHelp.module.css"), "help") + prefix(read("app/dashboard/_components/MediaGenerator.module.css"), "gen") + prefix(read("app/dashboard/_components/MediaQuotaSummary.module.css"), "quota") + prefix(read("app/dashboard/_components/StudioMusicLibrary.module.css"), "music") + prefix(read("app/dashboard/_components/StudioVoicePool.module.css"), "pool") + prefix(read("app/dashboard/_components/MediaCharacterVoiceInput.module.css"), "voice") + prefix(read("app/dashboard/_components/StudioExactDialogueEditor.module.css"), "dialogue") + prefix(read("app/dashboard/_components/VideoCreditRecharge.module.css"), "recharge") + prefix(read("app/dashboard/_components/MediaGenerationWarning.module.css"), "warning");
const globalCss = readFileSync(require.resolve("tailwindcss/preflight.css"), "utf8") + read("app/globals.css").replace('@import "tailwindcss";', "");
// Use the real opted-in tool shell attributes and header classes. Its available
// height follows global workspace CSS and actual navigation content, not a test height.
// Tailwind also resets dialog margins; do not rely on the browser's auto margin.
const html = `<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${globalCss}</style><style>${css}</style></head><body><div class="modal-layer" data-inrcy-tool-overlay data-disable-pull-refresh="true"><section class="modal-dialog" data-inrcy-tool-dialog data-studio-tab="generate" data-creation-mode="free"><header class="modal-header"><div class="modal-moduleIdentity"><span class="modal-icon" aria-hidden="true">✦</span><div><div class="modal-studioTitleRow"><strong class="modal-studioWordmark"><span>iNrS</span><b>tudio</b></strong></div><p>${messages.ai_generator_made_inrcy_hint}</p></div></div><div class="modal-heading"><nav class="modal-studioTabs"><button type="button" class="modal-studioTab" data-studio-tab="generate" data-active="true">${messages.ai_generator_studio_tab_generate}</button><button type="button" class="modal-studioTab" data-studio-tab="modify" data-active="false">${messages.ai_generator_studio_tab_modify}</button><button type="button" class="modal-studioTab" data-studio-tab="retouch" data-active="false">${messages.ai_generator_studio_tab_retouch}</button></nav><div class="modal-mediaTypeTabs"><button type="button"><span aria-hidden="true">▣</span>${messages.image_50e19fda}</button><button type="button" data-active="true"><span aria-hidden="true">▶</span>${messages.video_304f6ca4}</button></div></div><div class="modal-headerActions"><a class="modal-mediaLibraryLink"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4.75 5.75h14.5v12.5H4.75z"/><path d="m7.25 15 3.15-3.15 2.35 2.35 1.65-1.65 2.35 2.45"/><circle cx="15.5" cy="9" r="1.35"/></svg><span>${messages.mediatheque_e4fa8e31}</span></a><button type="button" class="modal-close"><span>${messages.fermer_5ab4ec64}</span><i aria-hidden="true">×</i></button></div></header><div class="modal-body"><div id="root" class="modal-generationWorkspace"></div></div></section></div><script>${fixture.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;

type LocalInterface = { snapshot: unknown; handlers: Record<string, { invoke(value: string | null): unknown; matches(snapshot: unknown, value: string | null): boolean }>; enabled: boolean; locked: boolean };
type FixtureWindow = Window & { studioRequests: Array<Record<string, unknown>>; networkCalls: number; fixtureLocale: string; renderStudio(prompt?: string, kind?: string): void; fixtureUseRealWorkspace: boolean; fixtureRecovery: { pending: boolean; checking: boolean; cancelling: boolean }; refreshRecovery(): void; recoveryOperations: { reads: number; pauses: number; cancels: number }; fixtureStudioInterfaces: Record<string, LocalInterface>; parentEscapes: number; fixtureReferencePreparationEnabled: boolean; fixtureReferencePng: string; referencePreparations: number; fixtureVoiceUploadsEnabled: boolean; fixtureVoiceUploads: number; fixtureVoiceDeletes: string[]; fixtureMusicCatalogueEnabled: boolean; fixtureMusicCatalogueCalls: number; fixtureAudioPlays: string[]; fixtureAudioPauses: number };
async function mount(page: Page) {
  page.setDefaultTimeout(30_000);
  mkdirSync(path.join(taskRoot, "outputs"), { recursive: true });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => route.request().resourceType() === "document" ? route.fulfill({ contentType: "text/html", body: html }) : route.abort());
  await page.goto("https://studio-fixture.test/");
  await page.getByRole("textbox", { name: "Consignes visuelles", exact: true }).waitFor();
  assert.deepEqual(errors, []);
  return errors;
}

async function assertFramesRemainUsable(page: Page, context: string) {
  const layout = await page.evaluate(() => {
    const panels = document.querySelector<HTMLElement>(".free-videoSettingsPane .editor-settingsPanels")!;
    const bounds = panels.getBoundingClientRect();
    const targets = ["[data-video-brief-frame]", 'textarea[id$="-prompt"]', '[id$="-prompt-count"]'].flatMap(selector => {
      const element = document.querySelector<HTMLElement>(selector);
      return element ? [{ selector, element }] : [];
    });
    targets.push(...Array.from(document.querySelectorAll<HTMLElement>(".free-promptPanel [role=alert]")).filter(element => element.getClientRects().length && !element.closest('[data-generation-warning-popover]')).map((element, index) => ({ selector: `validation error ${index + 1}`, element })));
    const fields = targets.map(({ selector, element }) => {
      const rect = element.getBoundingClientRect();
      const frameBounds = element.closest("[data-video-brief-frame]")?.getBoundingClientRect();
      return { selector, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height, frameTop: frameBounds?.top, frameBottom: frameBounds?.bottom };
    });
    const ancestors: HTMLElement[] = [];
    for (let element: HTMLElement | null = panels; element; element = element.parentElement) ancestors.push(element);
    const canScroll = ancestors.some(element => /auto|scroll/.test(getComputedStyle(element).overflowY) && element.scrollHeight > element.clientHeight);
    return { scrollHeight: panels.scrollHeight, clientHeight: panels.clientHeight, canScroll, top: bounds.top, bottom: bounds.bottom, viewportHeight: innerHeight, fields, horizontalOverflow: document.documentElement.scrollWidth > innerWidth };
  });
  assert.ok(layout.clientHeight > 0, `${context}: the real editor has usable height`);
  if (layout.scrollHeight > layout.clientHeight + 1 || layout.fields.some(field => field.bottom > layout.viewportHeight)) {
    assert.equal(layout.canScroll, true, `${context}: content below a short window remains reachable through a real scroll container`);
  }
  assert.equal(layout.horizontalOverflow, false, `${context}: no horizontal overflow`);
  for (const field of layout.fields) {
    assert.ok(field.width > (field.selector.includes("-count") ? 20 : 100) && field.height >= (field.selector.startsWith("textarea") ? 60 : 1), `${context}: usable ${field.selector}`);
    if (field.frameTop !== undefined && field.frameBottom !== undefined) assert.ok(field.top >= field.frameTop - 1 && field.bottom <= field.frameBottom + 1, `${context}: content stays within its frame ${JSON.stringify(field)}`);
  }
}

async function videoGeometry(page: Page) {
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  return page.evaluate(() => {
    const panels = document.querySelector<HTMLElement>(".free-videoSettingsPane .editor-settingsPanels")!;
    const prompt = document.querySelector<HTMLTextAreaElement>('textarea[id$="-prompt"]')!;
    const section = document.querySelector<HTMLElement>("[data-video-audio-button]")!;
    const heading = document.querySelector<HTMLElement>("[data-video-script-button]")!;
    const paneBounds = panels.getBoundingClientRect(), promptBounds = prompt.getBoundingClientRect();
    const sectionBounds = section.getBoundingClientRect(), headingBounds = heading.getBoundingClientRect();
    const style = getComputedStyle(prompt);
    return {
      responsive: innerWidth <= 1100,
      promptFits: prompt.scrollHeight <= prompt.clientHeight + 1,
      speechFollowsPrompt: sectionBounds.top >= promptBounds.bottom || sectionBounds.bottom <= promptBounds.top || sectionBounds.left >= promptBounds.right || sectionBounds.right <= promptBounds.left,
      compactDesktop: innerWidth > 760 && innerHeight <= 819,
      promptHeight: promptBounds.height,
      usableLines: (promptBounds.height - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) / parseFloat(style.lineHeight),
      bannerTop: sectionBounds.top - paneBounds.top + panels.scrollTop,
      controlTop: headingBounds.top - paneBounds.top + panels.scrollTop,
      viewportBannerTop: sectionBounds.top,
      scrollTop: panels.scrollTop,
    };
  });
}

function assertSameVideoGeometry(before: Awaited<ReturnType<typeof videoGeometry>>, after: Awaited<ReturnType<typeof videoGeometry>>, context: string, viewportStable = false) {
  if (after.responsive) {
    assert.ok(after.promptHeight >= 60 && after.promptFits, `${context}: the mobile prompt grows to show all its content`);
    assert.ok(after.speechFollowsPrompt, `${context}: the settings launchers never overlap the prompt`);
    return;
  }
  assert.ok(before.usableLines >= 2 && before.usableLines <= 10, `${context}: the visual prompt keeps several readable lines (${before.usableLines})`);
  for (const key of ["promptHeight"] as const) {
    assert.ok(Math.abs(after[key] - before[key]) <= 1, `${context}: ${key} stays constant, ${JSON.stringify({ before, after })}`);
  }
  if (viewportStable) assert.ok(after.speechFollowsPrompt, `${context}: native focus may scroll the page but cannot overlap the visual prompt`);
}

async function assertSpeechHeaderCompact(page: Page, context: string) {
  const launchers = page.locator('[data-video-audio-button],[data-video-script-button],[data-video-text-button]');
  assert.equal(await launchers.count(), 3, context + ': one Voice, one Script and one Text launcher');
  assert.equal(await page.locator('[data-video-speech-inline]').count(), 0, context + ': the main panel contains no expanded voice or script editor');
  const locale = await page.evaluate(() => (window as unknown as FixtureWindow).fixtureLocale);
  const expectedLabels = [catalogs[locale].ai_generator_speech_voices, catalogs[locale].ai_generator_speech_settings_script, catalogs[locale].ai_generator_speech_texts];
  await page.waitForFunction(expected => Array.from(document.querySelectorAll('[data-video-audio-button],[data-video-script-button],[data-video-text-button]'))
    .every((field, index) => field.textContent?.trim() === expected[index]), expectedLabels);
  const layout = await launchers.evaluateAll(fields => fields.map(field => {
    const element = field as HTMLElement, bounds = element.getBoundingClientRect();
    return { label: element.textContent?.trim(), width: bounds.width, height: bounds.height,
      scrollWidth: element.scrollWidth, clientWidth: element.clientWidth, scrollHeight: element.scrollHeight, clientHeight: element.clientHeight };
  }));
  for (const field of layout) assert.ok(field.width >= 40 && field.height >= 32 && field.scrollWidth <= field.clientWidth + 1 && field.scrollHeight <= field.clientHeight + 1,
    context + ': every complete launcher label remains readable ' + JSON.stringify(field));
  assert.deepEqual(layout.map(field => field.label), expectedLabels, context + ': all three localized labels are complete');
}

async function assertFramesNeverOverlap(page: Page, context: string) {
  const layout = await page.evaluate(() => {
    const visual = document.querySelector<HTMLElement>('textarea[id$="-prompt"]')!;
    const speech = document.querySelector<HTMLElement>("[data-video-audio-button]")!;
    const rect = (element: HTMLElement) => {
      const bounds = element.getBoundingClientRect();
      return { top: bounds.top, bottom: bounds.bottom, left: bounds.left, right: bounds.right, height: bounds.height };
    };
    const content = [visual, speech].map(frame => ({
      frame: rect(frame),
      fields: Array.from(frame.querySelectorAll<HTMLElement>("textarea,[role=alert],[aria-live=polite]")).map(rect),
    }));
    return { content, visual: rect(visual), speech: rect(speech), overflow: document.documentElement.scrollWidth > innerWidth };
  });
  assert.ok(layout.speech.top >= layout.visual.bottom || layout.speech.bottom <= layout.visual.top || layout.speech.left >= layout.visual.right || layout.speech.right <= layout.visual.left,
    `${context}: the compact launchers never overlap the visual frame`);
  for (const { frame, fields } of layout.content) for (const field of fields) {
    assert.ok(field.top >= frame.top && field.bottom <= frame.bottom + 1, `${context}: editor content stays inside its own frame ${JSON.stringify({ frame, field })}`);
  }
  assert.equal(layout.overflow, false, `${context}: no horizontal overflow`);
}

async function assertInlineEditorReachable(page: Page, context: string) {
  await assertFramesRemainUsable(page, context);
  const dialog = page.locator('[data-media-settings-dialog="audio"]');
  const alreadyOpen = await dialog.isVisible();
  const previous = alreadyOpen ? await dialog.locator('[data-video-audio-tab][aria-selected="true"]').getAttribute('data-video-audio-tab') : null;
  const settings = await openSpeechSettings(page);
  const layout = await settings.evaluate(panels => {
    const height = (selector: string) => document.querySelector(selector)?.getBoundingClientRect().height;
    const nestedScrolls = [...panels.querySelectorAll<HTMLElement>('*')].filter(element =>
      element.tagName !== 'TEXTAREA' && element.getClientRects().length && /auto|scroll/.test(getComputedStyle(element).overflowY) && element.scrollHeight > element.clientHeight + 1).map(element => element.className);
    return { clientHeight: panels.clientHeight, scrollHeight: panels.scrollHeight, footerHeight: height('[data-media-footer]'),
      briefHeight: height('[data-video-brief-frame]'), toolbarHeight: height('.free-promptToolbar'), helpHeight: height('[data-media-prompt-help]'),
      microphoneHeight: height('.gen-voiceInlineControl button'), speechHeight: panels.getBoundingClientRect().height, nestedScrolls };
  });
  await settings.locator('select[id$="-spoken-script-mode"]').scrollIntoViewIfNeeded();
  assert.equal(await settings.locator('select[id$="-spoken-script-mode"]').isVisible(), true, context + ': the Script tab remains reachable');
  if (!alreadyOpen) await closeSpeechSettings(page);
  else if (previous === 'voices') await openSpeechSettings(page, 'voices');
  return layout;
}

async function fillCommittedStudioText(page: Page, field: "prompt" | "spokenScript", value: string) {
  if (field === "prompt") {
    await page.locator('textarea[id$="-prompt"]').fill(value);
    await page.waitForFunction(value => ((window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_free_form.snapshot as Record<string, unknown>).prompt === value, value);
    return;
  }
  const settings = await openSpeechSettings(page);
  const editor = settings.locator('[data-exact-dialogue-inline]');
  await editor.waitFor({ state: "visible" });
  assert.equal(await settings.evaluate(element => element.contains(document.activeElement)), true, "the parent Settings owns focus");
  await editor.locator('[data-exact-dialogue-row] textarea').first().fill(value);
  await page.waitForFunction(value => {
    const entry = (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_exact_dialogue;
    const rows = (entry?.snapshot as { rows?: Array<{ text: string }> })?.rows;
    return rows?.[0]?.text === value;
  }, value);
  await closeSpeechSettings(page);
}

async function openSpeechSettings(page: Page, section: 'voices' | 'script' | 'texts' = 'script') {
  const settings = page.locator('[data-media-settings-dialog="audio"]');
  if (!await settings.isVisible()) await page.locator(section === 'voices' ? '[data-video-audio-button]' : section === 'texts' ? '[data-video-text-button]' : '[data-video-script-button]').click();
  await settings.waitFor({ state: 'visible' });
  const tab = settings.locator(`[data-video-audio-tab="${section}"]`);
  if (await tab.getAttribute('aria-selected') !== 'true') await tab.click();
  await page.waitForFunction(section => (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_video_audio?.snapshot &&
    ((window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_video_audio.snapshot as { section?: string }).section === section, section);
  return settings;
}
async function closeSpeechSettings(page: Page) {
  const settings = page.locator('[data-media-settings-dialog="audio"]');
  if (await settings.isVisible()) { await page.keyboard.press('Escape'); await settings.waitFor({state:'detached'}); }
  assert.equal(await page.locator('[data-video-audio-button],[data-video-script-button],[data-video-text-button]').count(), 3);
}
async function selectSpeechSetting(page: Page, suffix: string, value: string) {
  const settings = await openSpeechSettings(page, suffix === 'video-voice-mode' ? 'voices' : 'script');
  await settings.locator(`select[id$="-${suffix}"]`).selectOption(value);
  await closeSpeechSettings(page);
}
async function setSpeechSilence(page: Page, checked: boolean) {
  const settings = await openSpeechSettings(page);
  await settings.locator('[data-media-silent]').setChecked(checked);
  await closeSpeechSettings(page);
}
async function savedSpeech(page: Page) {
  return page.evaluate(() => {
    const state = window as unknown as {fixtureWorkingPanels?:{video?:{exactRows?:Array<{text:string}>}}};
    return state.fixtureWorkingPanels?.video?.exactRows?.[0]?.text ?? "";
  });
}
async function assertExactDialogueBudget(page: Page, expectedText?: string) {
  const settings = await openSpeechSettings(page);
  const editor = settings.locator('[data-exact-dialogue-inline]');
  await editor.waitFor({ state: "visible" });
  const budget = editor.locator('[data-exact-dialogue-budget]');
  if (expectedText) await budget.filter({ hasText: expectedText }).waitFor();
  assert.equal(await budget.getAttribute("aria-live"), "polite", "the actual speech budget is announced inside dialogue settings");
  assert.equal(await settings.locator('dialog').count(), 0, "Exact stays inline");
  await closeSpeechSettings(page);
  assert.equal(await page.locator('[id$="-spoken-script-count"]').count(), 0, "the main panel has no budget information below Subtitles");
}

async function assertToolbarFeedbackVisible(page: Page, selector: string, context: string) {
  if (selector.includes('visual-brief-error')) {
    const trigger = page.locator('[data-generation-warning-trigger="prompt"]');
    assert.equal(await trigger.isVisible(), true, context + ': the visual error has a contextual warning trigger');
    const popover = page.locator('[data-generation-warning-popover="prompt"]');
    await trigger.click(); await popover.waitFor({ state: 'visible' });
    const raw = await page.locator('textarea[id$="-prompt"]').inputValue();
    const locale = await page.evaluate(() => (window as unknown as FixtureWindow).fixtureLocale);
    const expected = raw.length > 500 ? catalogs[locale].ai_generator_video_brief_too_long.replace('{max}', '500') : catalogs[locale].ai_generator_video_speech_move;
    assert.equal(await popover.getByText(expected, { exact: true }).count(), 1, context + ': the actual visual error is shown once on request');
    assert.equal(await popover.evaluate(element => {
      const bounds = element.getBoundingClientRect();
      return bounds.left >= -1 && bounds.right <= innerWidth + 1 && bounds.top >= -1 && bounds.bottom <= innerHeight + 1 && element.scrollWidth <= element.clientWidth + 1;
    }), true, context + ': contextual feedback stays readable in the viewport');
    await page.keyboard.press('Escape'); await popover.waitFor({ state: 'hidden' });
    return;
  }
  const feedback = page.locator(selector);
  assert.equal(await feedback.isVisible(), true, `${context}: feedback is actually visible`);
  assert.equal(await feedback.evaluate(element => {
    const rect = element.getBoundingClientRect(), toolbar = element.closest('.free-promptToolbar')!.getBoundingClientRect();
    return rect.top >= toolbar.top - 1 && rect.bottom <= toolbar.bottom + 1 && rect.left >= toolbar.left - 1 && rect.right <= toolbar.right + 1 && element.scrollHeight <= element.clientHeight + 1 && element.scrollWidth <= element.clientWidth + 1;
  }), true, `${context}: complete feedback fits beside the real microphone without clipping`);
}

test("contextual warning triangles keep messages out of the footer and support keyboard Escape outside clicks and corrected engine choices", async () => {
  for (const browserType of [chromium, webkit]) {
    const browser = await browserType.launch({ headless: true });
    try { for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport }), errors = await mount(page);
      await page.evaluate(() => { const state = window as unknown as FixtureWindow; state.fixtureUseRealWorkspace = true; state.fixtureReferencePreparationEnabled = true; state.fixtureVoiceUploadsEnabled = true; state.refreshRecovery(); });
      const footer = page.locator('[data-media-footer]');
      const footerLayout = () => footer.evaluate(element => ({ height: (element as HTMLElement).offsetHeight, width: (element as HTMLElement).offsetWidth, top: (element as HTMLElement).offsetTop }));
      const validFooter = await footerLayout(), prompt = page.locator('textarea[id$="-prompt"]');
      const toggle = page.locator('button[aria-controls$="-engine"]');
      const selector = page.locator('select[id$="-engine"]');
      const visibleChoices = selector.locator("optgroup:not([hidden]) option");
      const initialChoice = await selector.inputValue();
      const initialCount = await visibleChoices.count();
      assert.ok(initialCount > 0 && initialCount <= 4);
      assert.equal(await toggle.getAttribute("aria-expanded"), "false");
      await toggle.click();
      assert.ok(await visibleChoices.count() > initialCount);
      assert.equal(await toggle.getAttribute("aria-expanded"), "true");
      assert.equal(await selector.inputValue(), initialChoice);
      await toggle.click();
      assert.equal(await visibleChoices.count(), initialCount);
      assert.equal(await selector.inputValue(), initialChoice);
      await prompt.fill('x'.repeat(501));
      assert.equal(await page.locator('[data-media-generation-warnings]').evaluateAll(elements => elements.some(element => element.getBoundingClientRect().width > 3 && element.getBoundingClientRect().height > 3)), false, 'No visible global warning list remains in the footer');
      assert.equal(await page.locator('[data-media-primary-action] [data-generation-warning-icon]').count(), 0, 'Generate stays disabled without duplicating the field warning');
      assert.equal(await page.locator('[data-media-primary-action]').isDisabled(), true);
      const trigger = page.locator('[data-generation-warning-trigger="prompt"]'), popover = page.locator('[data-generation-warning-popover="prompt"]');
      assert.equal(await trigger.count(), 1); assert.equal(await trigger.getAttribute('type'), 'button');
      assert.equal(await popover.isVisible(), false, 'A field message remains hidden until its triangle is activated');
      const before = await footerLayout(), escapes = await page.evaluate(() => (window as unknown as FixtureWindow).parentEscapes);
      await trigger.focus(); await page.keyboard.press('Enter'); await popover.waitFor({ state: 'visible' });
      await page.waitForFunction(() => document.querySelector('[data-generation-warning-trigger="prompt"]')?.getAttribute('aria-expanded') === 'true');
      assert.equal(await trigger.getAttribute('aria-expanded'), 'true'); assert.equal(await trigger.getAttribute('aria-controls'), await popover.getAttribute('id'));
      assert.equal(await popover.getByText(messages.ai_generator_video_brief_too_long.replace('{max}', '500'), { exact: true }).count(), 1);
      assert.deepEqual(await footerLayout(), before, 'Opening a contextual warning never changes footer layout');
      await page.keyboard.press('Escape'); await popover.waitFor({ state: 'hidden' });
      assert.equal(await trigger.evaluate(element => element === document.activeElement), true, 'Escape restores focus to its triangle');
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).parentEscapes), escapes, 'Escape closes only the warning, not the Studio underneath');
      await trigger.press('Space'); await popover.waitFor({ state: 'visible' });
      const promptBounds = await prompt.boundingBox(); assert.ok(promptBounds);
      await page.mouse.click(promptBounds.x + 12, promptBounds.y + 12); await popover.waitFor({ state: 'hidden' });
      await prompt.fill('Un jardinier taille une haie en lumière naturelle.');
      await trigger.waitFor({ state: 'detached' });
      assert.equal(await page.locator('[data-media-primary-action]').isEnabled(), true, 'Correcting the actual field removes its warning and restores eligibility');
      assert.ok(Math.abs((await footerLayout()).height - validFooter.height) <= 1, 'Validation never adds an alert row to the footer');
      await page.locator('[data-media-role-add="character"]').click();
      const images = page.locator('[data-media-settings-dialog="images"]'), png = await page.evaluate(() => (window as unknown as FixtureWindow).fixtureReferencePng);
      await images.locator('input[type="file"]').setInputFiles({ name: 'engine-warning-person.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
      await images.waitFor({ state: 'detached' });
      const voices = await openSpeechSettings(page, 'voices'), row = voices.locator('[data-character-ai-voice]').first();
      await row.locator('[data-character-voice-mode]').selectOption('provided');
      await row.locator('input[type="file"]').setInputFiles({ name: 'engine-warning-voice.wav', mimeType: 'audio/wav', buffer: Buffer.from('local-synthetic-warning-voice') });
      await row.locator('audio').waitFor(); await closeSpeechSettings(page);
      const engineTrigger = page.locator('[data-generation-warning-trigger="engine"]'), enginePopover = page.locator('[data-generation-warning-popover="engine"]');
      await engineTrigger.waitFor({ state: 'visible' });
      assert.equal(await engineTrigger.count(), 1, 'The incompatible engine owns one contextual warning');
      assert.equal(await page.locator('[data-reference-warning]').evaluateAll(elements => elements.some(element => element.getBoundingClientRect().width > 3 && element.getBoundingClientRect().height > 3)), false, 'The engine reason is not duplicated above the thumbnails');
      const engineFooter = await footerLayout();
      assert.ok(Math.abs(engineFooter.height - validFooter.height) <= 1, 'An incompatible engine leaves the compact footer height unchanged');
      await engineTrigger.click(); await enginePopover.waitFor({ state: 'visible' });
      assert.equal(await enginePopover.getByText(messages.ai_generator_character_voice_engine_required, { exact: true }).count(), 1, 'Clicking the engine triangle reveals its actual parent validation message');
      assert.equal(await enginePopover.evaluate(element => {
        const bounds = element.getBoundingClientRect(); return bounds.left >= -1 && bounds.right <= innerWidth + 1 && bounds.top >= -1 && bounds.bottom <= innerHeight + 1 && element.scrollWidth <= element.clientWidth + 1;
      }), true, 'The engine warning stays completely readable on desktop and mobile');
      assert.deepEqual(await footerLayout(), engineFooter);
      if (browserType === chromium) await page.screenshot({ path: path.join(taskRoot, `outputs/studio-contextual-engine-warning-${viewport.width}.png`) });
      await page.keyboard.press('Escape'); await enginePopover.waitFor({ state: 'hidden' });
      assert.equal(await engineTrigger.evaluate(element => element === document.activeElement), true);
      const engineSelect = page.locator('select[id$="-engine"]'), compatible = await engineSelect.locator('option[value^="wan27:"]:not([disabled])').first().getAttribute('value');
      assert.ok(compatible, 'A compatible photo and supplied voice engine remains selectable');
      await engineSelect.selectOption(compatible); await engineTrigger.waitFor({ state: 'detached' });
      assert.equal(await engineSelect.getAttribute('aria-invalid'), null, 'Selecting a compatible engine clears its actual validation state');
      await page.evaluate(() => (window as unknown as FixtureWindow).renderStudio('Une vitrine lumineuse.', 'image'));
      await page.locator('[data-image-text-button]').waitFor();
      const gap = await page.locator('[data-image-text-button]').evaluate(button => button.getBoundingClientRect().top - document.querySelector('[data-media-tools]')!.getBoundingClientRect().bottom);
      assert.ok(Math.abs(gap - 16) <= 1, `${browserType.name()} ${viewport.width}px: Image Texts keeps a 16px gap without references (actual ${gap}px)`);
      if (browserType === chromium) {
        const toolsBounds = await page.locator('[data-media-tools]').boundingBox(), textBounds = await page.locator('[data-image-text-button]').boundingBox();
        assert.ok(toolsBounds && textBounds);
        await page.screenshot({ path: path.join(taskRoot, `outputs/studio-image-text-spacing-${viewport.width}.png`), clip: { x: Math.max(0, toolsBounds.x - 6), y: Math.max(0, toolsBounds.y - 6), width: toolsBounds.width + 12, height: textBounds.y + textBounds.height - toolsBounds.y + 12 } });
      }
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).studioRequests.length), 0);
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).networkCalls), 0);
      assert.deepEqual(errors, []); await page.close();
    } } finally { await browser.close(); }
  }
});

test("visual prompts retain their readable area while the Voice and Script tabs preserve every reference role and exact draft", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 1366, height: 768 }]) {
      const page = await browser.newPage({ viewport });
      const errors = await mount(page);
      await page.evaluate(() => { const fixture = window as unknown as FixtureWindow; fixture.fixtureReferencePreparationEnabled = true; fixture.fixtureUseRealWorkspace = true; fixture.refreshRecovery(); });
      const visual = page.getByRole("textbox", { name: "Consignes visuelles", exact: true });
      const speech = page.locator('[data-exact-dialogue-row] textarea').first();
      const mode = { selectOption: (value: string) => selectSpeechSetting(page, "spoken-script-mode", value) };
      const referencePng = await page.evaluate(() => (window as unknown as FixtureWindow).fixtureReferencePng);
      let lastAutomaticGeometry!: Awaited<ReturnType<typeof videoGeometry>>;
      for (let referenceCount = 0; referenceCount <= 5; referenceCount++) {
        if (referenceCount) {
          const role = ["character", "environment", "product", "inspiration", "inspiration"][referenceCount - 1];
          await page.locator(`[data-media-role-add="${role}"]`).click();
          const dialog = page.locator('[data-media-settings-dialog="images"]');
          await dialog.locator('input[type="file"]').setInputFiles({ name: `local-reference-${referenceCount}.png`, mimeType: "image/png", buffer: Buffer.from(referencePng, "base64") });
          await dialog.waitFor({ state: "detached" });
          await page.waitForFunction(count => document.querySelectorAll('[data-media-reference-open]').length === count, referenceCount);
          assert.equal(await page.locator('[data-media-final-authorization]').count(), 0, "photo permissions are requested when generating, not by a footer checkbox");
        }
        if (![0, 1, 5].includes(referenceCount)) { await assertFramesRemainUsable(page, `${referenceCount} distinct reference roles`); continue; }
        let baseline: Awaited<ReturnType<typeof videoGeometry>> | undefined;
        for (const length of [0, 500, 501]) {
          const context = `${viewport.width}x${viewport.height} ${referenceCount} references ${length} characters`;
          await mode.selectOption("automatic");
          await fillCommittedStudioText(page, "prompt", "x".repeat(length));
          assert.equal(await speech.count(), 0);
          const automatic = await videoGeometry(page); baseline ??= automatic;
          assertSameVideoGeometry(baseline, automatic, `${context} automatic feedback`);
          await assertInlineEditorReachable(page, `${context} automatic`);
          if (length === 501) await assertToolbarFeedbackVisible(page, '[id$="-visual-brief-error"][role="alert"]', context);
          await mode.selectOption("exact");
          for (const script of ["", "Bonjour, nous prenons soin de votre jardin."]) {
            await fillCommittedStudioText(page, "spokenScript", script);
            assertSameVideoGeometry(baseline, await videoGeometry(page), `${context} Exact ${script ? "short speech" : "empty"}`, viewport.width === 1707);
            await assertFramesRemainUsable(page, context);
            await assertSpeechHeaderCompact(page, context);
            const layout = await assertInlineEditorReachable(page, `${context} Exact ${script ? "short speech" : "empty"}`);
            if (referenceCount <= 1 && length === 0 && !script) console.info("studio-layout", JSON.stringify({ viewport, referenceCount, clientHeight: layout.clientHeight, scrollHeight: layout.scrollHeight, footer: layout.footerHeight, brief: layout.briefHeight, toolbar: layout.toolbarHeight, help: layout.helpHeight, microphone: layout.microphoneHeight, speech: layout.speechHeight }));
            if (referenceCount === 1 && length === 500 && !script) await page.screenshot({ path: path.join(taskRoot, `outputs/studio-exact-empty-one-photo-${viewport.width}x${viewport.height}.png`) });
          }
          if (length === 501) assert.equal(await page.locator('[data-media-primary-action]').isDisabled(), true);
          await mode.selectOption("automatic");
          assertSameVideoGeometry(baseline, await videoGeometry(page), `${context} automatic again`);
          lastAutomaticGeometry = automatic;
        }
        if (referenceCount === 1) {
          const context = `${viewport.width}x${viewport.height} 1 reference longest oral guidance`;
          await fillCommittedStudioText(page, "prompt", 'Le personnage dit : «Bonjour, notre atelier vous accueille.»');
          await assertToolbarFeedbackVisible(page, '[id$="-visual-brief-error"][role="alert"]', context);
          assertSameVideoGeometry(baseline!, await videoGeometry(page), `${context} automatic`);
          await assertInlineEditorReachable(page, context);
          await mode.selectOption("exact"); await fillCommittedStudioText(page, "spokenScript", "");
          await assertToolbarFeedbackVisible(page, '.free-videoBriefFeedback > .free-promptHelp', context);
          assertSameVideoGeometry(baseline!, await videoGeometry(page), `${context} explicit empty speech`);
          await assertInlineEditorReachable(page, context);
          await mode.selectOption("automatic");
        }
      }
      // Historical and over-budget drafts stay fully editable; counters and
      // errors remain available while long values scroll inside the inputs.
      await mode.selectOption("exact");
      await fillCommittedStudioText(page, "prompt", "x".repeat(501));
      await fillCommittedStudioText(page, "spokenScript", "mot ".repeat(1000));
      assert.equal(await visual.inputValue(), "x".repeat(501));
      assert.equal(await savedSpeech(page), "mot ".repeat(1000));
      assert.equal(await page.locator("[data-media-primary-action]").isDisabled(), true);
      await assertFramesRemainUsable(page, `${viewport.width}x${viewport.height} long draft errors`);
      assertSameVideoGeometry(lastAutomaticGeometry, await videoGeometry(page), `${viewport.width}x${viewport.height} long draft feedback`);
      await page.locator("[data-media-prompt-help]").click();
      await page.getByRole("dialog").waitFor();
      await page.getByText(messages.ai_generator_video_visual_brief_hint, { exact: true }).waitFor();
      await page.getByText(messages.ai_generator_video_speech_frame_hint, { exact: true }).waitFor();
      await page.keyboard.press("Escape");
      assert.equal(await savedSpeech(page), "mot ".repeat(1000));
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).referencePreparations), 5);
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).studioRequests.length), 0);
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).networkCalls), 0);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});

test("compact video instructions fit all nine locales and retain the image text allowance", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    const errors = await mount(page);
    for (const locale of Object.keys(catalogs)) {
      await page.evaluate(locale => { (window as unknown as FixtureWindow).fixtureLocale = locale; (window as unknown as FixtureWindow).renderStudio(); }, locale);
      await page.getByRole("textbox", { name: catalogs[locale].ai_generator_video_visual_brief_title, exact: true }).waitFor();
      await assertFramesRemainUsable(page, locale);
      await assertSpeechHeaderCompact(page, locale);
      assert.equal(await page.locator('[id$="-prompt-count"]').getAttribute("aria-live"), "polite");
      assert.equal(await page.locator('[data-exact-dialogue-row] textarea').first().count(), 0);
      await selectSpeechSetting(page, "spoken-script-mode", "exact");
      await assertFramesRemainUsable(page, `${locale} exact`);
      await assertExactDialogueBudget(page);
    }
    await page.evaluate(() => { (window as unknown as FixtureWindow).fixtureLocale = "fr-FR"; (window as unknown as FixtureWindow).renderStudio("x".repeat(3900), "image"); });
    await page.waitForFunction(() => {
      const snapshot = (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_free_form?.snapshot as { kind?: string; language?: string } | undefined;
      return snapshot?.kind === "image" && snapshot.language === "fr-FR";
    });
    const imagePrompt = page.locator('textarea[id$="-prompt"]');
    await imagePrompt.waitFor();
    assert.equal(await imagePrompt.inputValue(), "x".repeat(3900));
    assert.equal(await imagePrompt.getAttribute("maxlength"), "4000");
    await page.getByText(messages.ai_generator_free_prompt_help, { exact: true }).waitFor();
    assert.equal(await page.locator("[data-video-brief-frame]").count(), 0);
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).networkCalls), 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("the compact Image panel retains 4000 characters, four role launchers and real assistant focus without video audio controls", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage(); const errors = await mount(page);
    await page.evaluate(() => { (window as unknown as FixtureWindow).fixtureUseRealWorkspace = true; });
    for (const viewport of [{ width: 1707, height: 842 }, { width: 1366, height: 768 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      for (const locale of Object.keys(catalogs)) {
        await page.evaluate(locale => { const fixture = window as unknown as FixtureWindow; fixture.fixtureLocale = locale; fixture.renderStudio("x".repeat(3900), "image"); }, locale);
        await page.waitForFunction(locale => {
          const snapshot = (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_free_form?.snapshot as { kind?: string; language?: string } | undefined;
          return snapshot?.kind === "image" && snapshot.language === locale;
        }, locale);
        const prompt = page.locator('textarea[id$="-prompt"]');
        await prompt.waitFor();
        assert.equal(await prompt.inputValue(), "x".repeat(3900));
        assert.equal(await prompt.getAttribute("maxlength"), "4000");
        assert.equal(await page.locator('[role="tablist"]').count(), 0, "Image and Video both have a single settings view");
        assert.equal(await page.locator('[data-video-audio-button],[data-video-script-button],select[id$="-video-speech-mode"],textarea[id$="-spoken-script"]').count(), 0, "Image never gains video audio options");
        assert.equal(await page.locator('[data-image-text-button]').count(), 1, `${locale}: Image exposes only its Texts settings launcher`);
        await page.locator('[data-image-text-button]').click();
        const texts = page.locator('[data-media-settings-dialog="texts"]'); await texts.waitFor({ state: 'visible' });
        assert.equal(await texts.locator('[role="tablist"],[data-video-audio-tab]').count(), 0, 'Image Texts has no redundant single tab or Voice/Script navigation');
        assert.equal(await texts.locator('[data-media-text-enabled]').count(), 1);
        await page.keyboard.press('Escape'); await texts.waitFor({ state: 'detached' });
        const roleLaunchers = page.locator('[data-media-role-add]');
        assert.equal(await roleLaunchers.count(), 4);
        assert.deepEqual(await roleLaunchers.evaluateAll(buttons => buttons.map(button => button.getAttribute("data-media-role-add"))), ["inspiration", "character", "environment", "product"]);
        const format = page.locator('select[id$="-media-format"]');
        assert.equal(await format.evaluate(element => Boolean(element.closest('[data-media-footer]'))), true, "image format stays with the final controls");
        await format.selectOption("landscape"); assert.equal(await prompt.isVisible(), true);
        for (const value of ["criteria", "prompt"]) {
          await format.focus();
          const result = await page.evaluate(value => {
            const entry = (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_free_form;
            const encoded = JSON.stringify({ field: "activeTab", value });
            const before = entry.handlers.select.matches(entry.snapshot, encoded); entry.handlers.select.invoke(encoded);
            return { before, focused: document.activeElement?.id.endsWith(value === "criteria" ? "-media-tools" : "-prompt") };
          }, value);
          assert.equal(result.before, false); assert.equal(result.focused, true, `${locale}: legacy image navigation performs real native focus`);
          await page.waitForFunction(value => { const entry = (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_free_form; return entry.handlers.select.matches(entry.snapshot, JSON.stringify({ field: "activeTab", value })); }, value);
        }
        await page.locator('[data-media-role-add="character"]').click();
        const dialog = page.locator('[data-media-settings-dialog="images"]'); await dialog.waitFor({ state: "visible" });
        assert.equal(await dialog.locator('[data-reference-add-role],select').count(), 0, "adding a character never asks for its role again");
        assert.equal(await page.evaluate(() => ((window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_media_images.snapshot as { pendingReferenceRole?: string }).pendingReferenceRole), "character");
        await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
        assert.equal(await prompt.inputValue(), "x".repeat(3900)); assert.equal(await format.inputValue(), "landscape");
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${locale}: no horizontal overflow`);
        const imageBounds = await prompt.boundingBox();
        if (viewport.width <= 1100) assert.ok(imageBounds && imageBounds.height >= 140 && await prompt.evaluate(element => element.scrollHeight <= element.clientHeight + 1), `${locale}: the image prompt expands to show the full 3900-character draft`);
        else assert.ok(imageBounds && imageBounds.height >= 180 && imageBounds.height <= 220, `${locale}: image prompt keeps the fixed compact desktop height`);
        if (viewport.width > 1100) {
          const bounds = await page.locator('[data-media-tools]').evaluate(element => element.getBoundingClientRect().bottom);
          assert.ok(bounds <= viewport.height, "usual desktop sizes show image tools without scrolling");
        }
      }
    }
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).studioRequests.length), 0);
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).networkCalls), 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("Image Texts keeps its exact content and position across panel hydration, excludes video controls and clears account scope before another request", async () => {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch({ headless: true });
    try { for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport }), errors = await mount(page);
      const brief = 'Une vitrine lumineuse et une composition sobre.', exact = 'OFFRE ÉTÉ\n99 €';
      await page.evaluate(brief => { const state = window as unknown as FixtureWindow; state.fixtureUseRealWorkspace = true; state.renderStudio(brief, 'image'); }, brief);
      await page.waitForFunction(() => ((window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_free_form.snapshot as { kind?: string }).kind === 'image');
      const openImageTexts = async () => {
        await page.locator('[data-image-text-button]').click();
        const dialog = page.locator('[data-media-settings-dialog="texts"]'); await dialog.waitFor({ state: 'visible' });
        assert.equal(await dialog.locator('[role="tablist"],[data-video-audio-tab]').count(), 0);
        assert.equal(await page.locator('[data-video-audio-button],[data-video-script-button]').count(), 0);
        return dialog;
      };
      const closeImageTexts = async () => { await page.keyboard.press('Escape'); await page.locator('[data-media-settings-dialog="texts"]').waitFor({ state: 'detached' }); };
      let texts = await openImageTexts();
      assert.equal(await texts.locator('[data-media-text-enabled]').isChecked(), false);
      assert.equal(await texts.locator('[data-media-text-value],[data-media-text-position]').count(), 0);
      await texts.locator('[data-media-text-enabled]').check();
      const field = texts.locator('[data-media-text-value]');
      assert.equal(await field.getAttribute('maxlength'), '600');
      assert.equal(await field.inputValue(), '');
      const freshPosition = await texts.locator('[data-media-text-position]').inputValue();
      await closeImageTexts();
      const generate = page.locator('[data-media-primary-action]');
      assert.equal(await generate.isDisabled(), true, 'An explicitly enabled but empty Image inscription blocks the real Generate control');
      await generate.evaluate(button => (button as HTMLButtonElement).click());
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).studioRequests.length), 0, 'Empty Image Texts cannot reach the generation hook');
      texts = await openImageTexts(); await texts.locator('[data-media-text-value]').fill(exact); await texts.locator('[data-media-text-position]').selectOption('top');
      assert.equal(await texts.evaluate(dialog => dialog.scrollWidth > dialog.clientWidth + 1), false);
      if (engine === chromium) await texts.screenshot({ path: path.join(taskRoot, `outputs/studio-image-texts-${viewport.width}.png`) });
      await closeImageTexts(); await generate.click();
      await page.waitForFunction(() => (window as unknown as FixtureWindow).studioRequests.length === 1);
      const active = await page.evaluate(() => (window as unknown as FixtureWindow).studioRequests[0]);
      assert.equal(active.kind, 'image'); assert.equal(active.textMode, 'exact'); assert.equal(active.withText, true);
      assert.equal(active.exactText, exact); assert.equal(active.imageTextPosition, 'top');
      texts = await openImageTexts(); await texts.locator('[data-media-text-enabled]').uncheck();
      assert.equal(await texts.locator('[data-media-text-value],[data-media-text-position]').count(), 0);
      await closeImageTexts(); await generate.click();
      await page.waitForFunction(() => (window as unknown as FixtureWindow).studioRequests.length === 2);
      const inactive = await page.evaluate(() => (window as unknown as FixtureWindow).studioRequests[1]);
      assert.equal(inactive.textMode, 'none'); assert.equal(inactive.withText, false); assert.equal(inactive.exactText, '');
      assert.equal(inactive.imageTextPosition, 'top', 'OFF retains only its explicit Image opt-in position marker, never the active inscription');
      const imagePanel = await page.evaluate(() => (window as unknown as { fixtureWorkingPanels: Record<string, Record<string, unknown>> }).fixtureWorkingPanels.image);
      assert.equal(imagePanel.withImageText, false); assert.equal(imagePanel.imageText, exact); assert.equal(imagePanel.imageTextPosition, 'top');
      await page.evaluate(() => (window as unknown as FixtureWindow).renderStudio(undefined, 'video'));
      await page.waitForFunction(() => ((window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_free_form.snapshot as { kind?: string }).kind === 'video');
      assert.equal(await page.locator('[data-video-audio-button],[data-video-script-button],[data-video-text-button]').count(), 3, 'Video retains its three independent launchers');
      const videoTexts = await openSpeechSettings(page, 'texts');
      assert.equal(await videoTexts.locator('[data-video-audio-tab]').count(), 3);
      assert.equal(await videoTexts.locator('[data-media-text-enabled]').isChecked(), false, 'Image inscription never enables the Video overlay');
      await videoTexts.locator('[data-media-text-enabled]').check(); await videoTexts.locator('[data-media-text-value]').fill('VIDÉO SEULE'); await videoTexts.locator('[data-media-text-position]').selectOption('center');
      await closeSpeechSettings(page);
      const videoPanel = await page.evaluate(() => (window as unknown as { fixtureWorkingPanels: Record<string, Record<string, unknown>> }).fixtureWorkingPanels.video);
      assert.equal(videoPanel.withVideoText, true); assert.equal(videoPanel.videoText, 'VIDÉO SEULE'); assert.equal(videoPanel.videoTextPosition, 'center');
      await page.evaluate(({ brief, panel }) => (window as unknown as { restoreStudioPanel(prompt: string, kind: string, panel: Record<string, unknown>): void }).restoreStudioPanel(brief, 'image', panel), { brief, panel: imagePanel });
      texts = await openImageTexts(); assert.equal(await texts.locator('[data-media-text-enabled]').isChecked(), false);
      await texts.locator('[data-media-text-enabled]').check();
      assert.equal(await texts.locator('[data-media-text-value]').inputValue(), exact); assert.equal(await texts.locator('[data-media-text-position]').inputValue(), 'top', 'The Image draft resumes its own exact content and position');
      await page.evaluate(() => window.dispatchEvent(new Event('inrcy:active-account-changed')));
      await texts.waitFor({ state: 'detached' });
      texts = await openImageTexts(); assert.equal(await texts.locator('[data-media-text-enabled]').isChecked(), false);
      await texts.locator('[data-media-text-enabled]').check();
      assert.equal(await texts.locator('[data-media-text-value]').inputValue(), '', 'The previous account inscription is cleared before a fresh form can resume');
      assert.equal(await texts.locator('[data-media-text-position]').inputValue(), freshPosition);
      await closeImageTexts(); assert.equal(await generate.isDisabled(), true);
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).studioRequests.length), 2);
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).networkCalls), 0);
      assert.deepEqual(errors, []); await page.close();
    } } finally { await browser.close(); }
  }
});

test("Voice and Script launchers share one tabbed dialog while Images isolates Escape and preserves drafts", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const viewport of [{ width: 1366, height: 768 }, { width: 390, height: 844 }, { width: 900, height: 460 }, { width: 320, height: 640 }]) {
      const page = await browser.newPage({ viewport }), errors = await mount(page);
      const visual = page.locator('textarea[id$="-prompt"]'), format = page.locator('select[id$="-media-format"]');
      await format.selectOption("landscape");
      assert.equal(await format.evaluate(element => Boolean(element.closest('[data-media-footer]'))), true, "Format belongs to the final action row");
      assert.equal(await page.locator('.free-videoSettingsPane [role="tablist"]').count(), 0);
      await selectSpeechSetting(page, "spoken-script-mode", "exact");
      await fillCommittedStudioText(page, "spokenScript", "Bonjour, nous prenons soin de votre jardin.");
      const prompt = await visual.inputValue(), script = await savedSpeech(page);
      const button = page.locator('[data-media-role-add="inspiration"]');
      await button.click();
      const dialog = page.locator('[data-media-settings-dialog="images"]'); await dialog.waitFor({ state: "visible" });
      assert.equal(await button.getAttribute("aria-expanded"), "true");
      assert.equal(await dialog.getAttribute("aria-modal"), "true");
      assert.equal(await dialog.evaluate(element => element.contains(document.activeElement)), true);
      const bounds = await dialog.boundingBox();
      assert.ok(bounds && bounds.width <= viewport.width && bounds.height <= viewport.height);
      assert.ok(Math.abs(bounds.x + bounds.width / 2 - viewport.width / 2) <= 1 && Math.abs(bounds.y + bounds.height / 2 - viewport.height / 2) <= 1);
      assert.equal(await dialog.locator('select,[data-reference-add-role]').count(), 0);
      await dialog.locator('input[type="file"]').setInputFiles([]);
      assert.equal(await dialog.isVisible(), true); assert.equal(await page.locator('[data-media-reference-open]').count(), 0);
      const parentEscapes = await page.evaluate(() => (window as unknown as FixtureWindow).parentEscapes);
      await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).parentEscapes), parentEscapes);
      assert.equal(await button.evaluate(element => document.activeElement === element), true, "the native chooser returns focus to its real opener");
      const section = await openSpeechSettings(page, 'voices');
      assert.equal(await page.locator('dialog[data-media-settings-dialog="audio"]').count(), 1);
      assert.equal(await section.locator('[data-exact-dialogue-inline]').count(), 0);
      const gender = section.locator('[data-character-ai-gender="narration"]'), style = section.locator('[data-character-ai-variant="narration"]');
      await gender.selectOption("male"); assert.equal(await style.inputValue(), "Charon"); await style.selectOption("Puck");
      await openSpeechSettings(page, 'script');
      assert.equal(await section.locator('[data-exact-dialogue-inline]').isVisible(), true);
      await section.locator('[data-media-subtitles]').check();
      await assertSpeechHeaderCompact(page, JSON.stringify(viewport)); await assertInlineEditorReachable(page, JSON.stringify(viewport));
      await closeSpeechSettings(page);
      assert.equal(await visual.inputValue(), prompt); assert.equal(await savedSpeech(page), script); assert.equal(await format.inputValue(), "landscape");
      await openSpeechSettings(page, 'script'); assert.equal(await section.locator('[data-media-subtitles]').isChecked(), true);
      await openSpeechSettings(page, 'voices'); assert.equal(await style.inputValue(), "Puck"); await closeSpeechSettings(page);
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).studioRequests.length), 0);
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).networkCalls), 0);
      assert.deepEqual(errors, []); await page.close();
    }

  } finally { await browser.close(); }
});

const scaleTrackId = "es-3672555065727732706f";
async function enableStudioMusicCatalogue(page: Page, downgradeOnOpen?: number) {
  await page.evaluate(({ trackId, downgradeOnOpen }) => {
    const fixture = window as unknown as FixtureWindow;
    fixture.fixtureMusicCatalogueEnabled = true;
    const original = window.fetch;
    const locked = () => downgradeOnOpen !== undefined && fixture.fixtureMusicCatalogueCalls >= downgradeOnOpen;
    const peaksUrl = (id: string) => "/api/booster/soundtracks/" + id + "/preview?v=24&peaks=1";
    window.fetch = async (input, init) => {
      if (input === "/api/booster/soundtracks") {
        const local = await (await original(input, init)).json();
        return Response.json({ ...local, epidemic: locked() ? { mode: "locked" } :
          { mode: "scale", accepted: true, licenseVersion: "scale-2026-12-02", licenseUrl: "https://www.epidemicsound.com/policy/scale-api-end-user-license/" } });
      }
      if (String(input).startsWith("/api/booster/soundtracks?provider=epidemic")) {
        const song = { id: trackId, label: "Silver Sky", description: "Fixture Artist · Chill", durationSeconds: 24, sourceSeconds: 120, audioPreview: "/api/booster/soundtracks/" + trackId + "/preview?v=24" };
        return Response.json({ ok: true, soundtracks: [song], nextOffset: null });
      }
      if (init?.credentials === "same-origin" && (input === peaksUrl("piano-serein") || input === peaksUrl("guitare-solaire") ||
          (!locked() && input === peaksUrl(trackId)))) {
        return Response.json({ ok: true, peaks: [12, 38, 64, 51, 91, 47] });
      }
      return original(input, init);
    };
  }, { trackId: scaleTrackId, downgradeOnOpen });
}

test("Studio matches the chosen passage to 8 and 30 second videos without moving the start", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = await mount(page);
    await enableStudioMusicCatalogue(page);
    await page.locator('select[id$="-engine"]').selectOption("kling:720p");
    const duration = page.locator('select[id$="-duration"]');
    await duration.selectOption("8:single");
    const open = page.locator("[data-video-music-button]");
    const library = page.locator("[data-studio-music-library]");
    const passage = library.locator("[data-passage]");
    const slider = passage.getByRole("slider", { name: "Début du passage" });
    const startTime = passage.locator('label[data-edge="start"] input');
    const checkPassage = async (seconds: number, end: string, trackId = scaleTrackId) => {
      assert.equal(await passage.getByRole("slider", { name: "Fin du passage" }).getAttribute("aria-valuetext"), end);
      await passage.locator("svg rect:nth-child(6)").waitFor();
      assert.equal(await slider.inputValue(), "1000");
      assert.equal(await slider.getAttribute("aria-valuetext"), "00:01.0 → " + end);
      assert.match(await passage.innerText(), new RegExp("Passage musical · " + seconds + " s"));
      const saved = await page.evaluate(() => (window as unknown as { fixtureWorkingPanels: { video: Record<string, unknown> } }).fixtureWorkingPanels.video);
      assert.equal(saved.soundtrackId, trackId);
      assert.equal(saved.soundtrackStartMs, 1000);
      assert.equal(saved.duration, seconds);
    };
    await open.click();
    await library.getByRole("button", { name: "Choisir Silver Sky" }).click();
    await startTime.fill("1");
    await startTime.press("Enter");
    await checkPassage(8, "00:09.0");
    for (const [seconds, end] of [[30, "00:31.0"], [8, "00:09.0"], [30, "00:31.0"]] as const) {
      await page.keyboard.press("Escape");
      await library.waitFor({ state: "detached" });
      await duration.selectOption(seconds + ":single");
      await open.click();
      await checkPassage(seconds, end);
      assert.doesNotMatch(await passage.innerText(), /En boucle/);
    }
    await library.getByRole("tab", { name: "Sons iNrCy" }).click();
    await library.getByRole("button", { name: "Choisir piano-serein" }).click();
    assert.equal(await slider.inputValue(), "0", "Selecting a different title resets its start");
    await startTime.fill("1");
    await startTime.press("Enter");
    await checkPassage(30, "00:07.0", "piano-serein");
    assert.match(await passage.innerText(), /En boucle/, "A 24 second track loops to cover the full 30 second video");
    const audio = library.locator("audio");
    await audio.evaluate(node => {
      const player = node as HTMLAudioElement;
      // Simulate only the media clock. The Studio player still controls seeking, looping and stopping.
      Object.defineProperties(player, {
        src: { configurable: true, writable: true, value: "" },
        paused: { configurable: true, writable: true, value: true },
        currentTime: { configurable: true, writable: true, value: 0 },
        duration: { configurable: true, value: 24 },
      });
      player.play = async () => { Object.assign(player, { paused: false }); player.dispatchEvent(new Event("loadedmetadata")); };
      player.pause = () => { Object.assign(player, { paused: true }); };
      player.load = () => {};
    });
    await passage.getByRole("button", { name: "Écouter le passage" }).click();
    assert.deepEqual(await audio.evaluate(node => {
      const player = node as HTMLAudioElement;
      const start = player.currentTime, loop = player.loop;
      const paused = [player.paused];
      for (const seconds of [23.9, 0, 6.9, 7]) {
        player.currentTime = seconds;
        player.dispatchEvent(new Event("timeupdate"));
        paused.push(player.paused);
      }
      return { start, loop, paused };
    }), { start: 1, loop: true, paused: [false, false, false, false, true] }, "Audio starts at 1 s, plays through the loop and stops after exactly 30 s");
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).studioRequests.length), 0);
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).networkCalls), 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("Studio on Scale retains both catalogues and keeps Epidemic drafts read-only after a downgrade", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = await mount(page);
    const id = scaleTrackId;
    await enableStudioMusicCatalogue(page, 4);
    const open = page.locator("[data-video-music-button]");
    await open.click();
    const library = page.locator("[data-studio-music-library]");
    const tabs = library.getByRole("tablist");
    const localTab = tabs.getByRole("tab", { name: "Sons iNrCy", exact: true });
    const remoteTab = tabs.getByRole("tab", { name: "Catalogue", exact: true });
    const panel = library.getByRole("tabpanel");
    const checkTabs = async (remote: boolean) => {
      await tabs.waitFor();
      assert.equal(await tabs.getByRole("tab").count(), 2);
      assert.equal(await localTab.getAttribute("aria-selected"), String(!remote));
      assert.equal(await remoteTab.getAttribute("aria-selected"), String(remote));
      assert.equal(await panel.count(), 1);
      const active = remote ? remoteTab : localTab;
      assert.equal(await active.getAttribute("aria-controls"), await panel.getAttribute("id"));
      assert.equal(await panel.getAttribute("aria-labelledby"), await active.getAttribute("id"));
      for (const name of ["Auto", "Aucune"]) assert.ok(await library.getByRole("button", { name, exact: true }).isEnabled());
    };
    await library.getByRole("button", { name: "Auto", pressed: true }).waitFor();
    await checkTabs(true);
    await remoteTab.press("ArrowLeft");
    await checkTabs(false);
    assert.ok(await localTab.evaluate(node => document.activeElement === node));
    await panel.getByRole("button", { name: "Choisir piano-serein" }).click();
    await page.waitForFunction(() => ((window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_video_music.snapshot as { soundtrackId?: string }).soundtrackId === "piano-serein");
    await page.keyboard.press("Escape");
    await library.waitFor({ state: "detached" });
    await open.click();
    await checkTabs(true);
    await library.getByRole("status").filter({ hasText: "piano-serein" }).waitFor();
    await localTab.click();
    await checkTabs(false);
    assert.ok(await panel.getByRole("button", { name: "Choisir piano-serein", pressed: true }).isVisible());
    await localTab.press("ArrowRight");
    await checkTabs(true);
    assert.ok(await remoteTab.evaluate(node => document.activeElement === node));
    await panel.getByRole("button", { name: "Choisir Silver Sky" }).click();
    await page.waitForFunction(trackId => {
      const state = (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_video_music.snapshot as { soundtrackId?: string; withMusic: boolean };
      return state.soundtrackId === trackId && state.withMusic;
    }, id);
    await page.keyboard.press("Escape");
    await library.waitFor({ state: "detached" });
    await open.click();
    await library.getByRole("button", { name: "Choisir Silver Sky", pressed: true }).waitFor();
    assert.match(await library.innerText(), /Fixture Artist/);
    assert.ok(await library.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    await checkTabs(true);
    await page.keyboard.press("Escape");
    await library.waitFor({ state: "detached" });
    await open.click();
    await checkTabs(false);
    assert.equal(await panel.locator("[data-track]").count(), 2);
    await library.getByRole("status").filter({ hasText: "Silver Sky" }).waitFor();
    await remoteTab.click();
    await checkTabs(true);
    await library.getByRole("link", { name: /Découvrir Premium/ }).waitFor();
    await library.locator("[data-track]").getByText("Silver Sky").waitFor();
    assert.equal(await library.locator("[data-track] button, [data-music-consent]").count(), 0, "Even a stale response with an audio URL cannot unlock a title");
    assert.deepEqual(await page.evaluate(async trackId => {
      const { snapshot, handlers } = (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_video_music;
      const { catalogue, soundtrackId } = snapshot as { catalogue: string[]; soundtrackId: string };
      const refused = [];
      for (const action of ["select", "play"]) {
        try { await handlers[action].invoke(trackId); }
        catch (error) { refused.push((error as Error).message); }
      }
      return { catalogue, soundtrackId, refused };
    }, id), { catalogue: ["piano-serein", "guitare-solaire"], soundtrackId: id, refused: ["studio_music_choice_unavailable", "studio_music_preview_unavailable"] });
    await localTab.click();
    await checkTabs(false);
    await library.getByRole("button", { name: "Choisir piano-serein" }).click();
    await page.waitForFunction(() => ((window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_video_music.snapshot as { soundtrackId?: string }).soundtrackId === "piano-serein");
    await library.getByRole("button", { name: "Auto" }).click();
    await library.getByRole("button", { name: "Auto", pressed: true }).waitFor();
    await library.getByRole("button", { name: "Aucune" }).click();
    await page.waitForFunction(() => {
      const state = (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_video_music.snapshot as { soundtrackId?: string; withMusic: boolean };
      return state.soundtrackId === null && !state.withMusic;
    });
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).studioRequests.length), 0);
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).networkCalls), 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("the real Studio music dialog previews live catalogue choices and retains the draft through Auto Off and Escape", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const viewport of [{ width: 1707, height: 842 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport }); const errors = await mount(page);
      await page.evaluate(() => {
        const fixture = window as unknown as FixtureWindow; fixture.fixtureMusicCatalogueEnabled = true;
        HTMLMediaElement.prototype.play = function() { fixture.fixtureAudioPlays.push(this.src); Object.defineProperty(this, "paused", { configurable: true, value: false }); return Promise.resolve(); };
        HTMLMediaElement.prototype.pause = function() { fixture.fixtureAudioPauses++; Object.defineProperty(this, "paused", { configurable: true, value: true }); };
        HTMLMediaElement.prototype.load = function() {};
      });
      await selectSpeechSetting(page, "spoken-script-mode", "exact");
      await fillCommittedStudioText(page, "spokenScript", "Bonjour, bienvenue chez nous.");
      const visual = page.locator('textarea[id$="-prompt"]');
      const initial = { prompt: await visual.inputValue(), script: await savedSpeech(page) };
      const launcher = page.locator("[data-video-music-button]"); await launcher.click();
      const dialog = page.locator('[data-media-settings-dialog="music"]'); await dialog.waitFor({ state: "visible" });
      await page.waitForFunction(() => ((window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_video_music?.snapshot as { ready?: boolean })?.ready === true);
      assert.equal(await dialog.locator("[data-studio-music-track]").count(), 2, "the real parser exposes only the locally supplied catalogue");
      const musicBounds = await dialog.boundingBox();
      assert.ok(musicBounds && Math.abs(musicBounds.width - Math.min(560, viewport.width - 32)) <= 1 && musicBounds.height < 420 && musicBounds.height <= viewport.height - 32, "the music chooser fits its short catalogue without an empty square");
      assert.equal(await page.evaluate(() => Object.keys((window as unknown as FixtureWindow).fixtureStudioInterfaces).some(id => id.startsWith("publication_soundtrack_"))), false);
      const beforePreview = await page.evaluate(() => (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_video_music.snapshot as { soundtrackId: string | null; withMusic: boolean });
      await dialog.locator('[data-studio-music-preview="guitare-solaire"]').click();
      await page.waitForFunction(() => ((window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_video_music.snapshot as { playbackActive?: boolean }).playbackActive === true);
      const played = await page.evaluate(() => { const fixture = window as unknown as FixtureWindow; return { snapshot: fixture.fixtureStudioInterfaces.studio_video_music.snapshot as { soundtrackId: string | null; withMusic: boolean }, url: fixture.fixtureAudioPlays.at(-1) }; });
      assert.equal(played.snapshot.soundtrackId, beforePreview.soundtrackId); assert.equal(played.snapshot.withMusic, beforePreview.withMusic);
      assert.equal(new URL(played.url!).pathname + new URL(played.url!).search, "/api/booster/soundtracks/guitare-solaire/preview?v=24");
      await dialog.locator('[data-studio-music-track="piano-serein"]').click();
      await page.waitForFunction(() => ((window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_video_music.snapshot as { soundtrackId?: string }).soundtrackId === "piano-serein");
      await dialog.locator('[data-studio-music-preview="piano-serein"]').click();
      await page.waitForFunction(() => ((window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_video_music.snapshot as { playbackActive?: boolean }).playbackActive === true);
      const pauses = await page.evaluate(() => (window as unknown as FixtureWindow).fixtureAudioPauses), parentEscapes = await page.evaluate(() => (window as unknown as FixtureWindow).parentEscapes);
      await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
      await page.waitForFunction(before => (window as unknown as FixtureWindow).fixtureAudioPauses > before, pauses);
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).parentEscapes), parentEscapes, "closing the music dialog does not close its Studio parent");
      assert.equal(await visual.inputValue(), initial.prompt); assert.equal(await savedSpeech(page), initial.script);
      await launcher.click(); await dialog.waitFor({ state: "visible" });
      await dialog.locator("[data-studio-music-auto]").click(); await page.waitForFunction(() => { const state = (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_video_music.snapshot as { withMusic?: boolean; soundtrackId?: string | null }; return state.withMusic === true && state.soundtrackId === null; });
      assert.equal(await dialog.locator("[data-studio-music-auto]").getAttribute("aria-pressed"), "true");
      await dialog.locator("[data-studio-music-off]").click(); await page.waitForFunction(() => ((window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_video_music.snapshot as { withMusic?: boolean }).withMusic === false);
      assert.equal(await dialog.locator("[data-studio-music-off]").getAttribute("aria-pressed"), "true");
      await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
      assert.equal(await savedSpeech(page), initial.script);
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).studioRequests.length), 0); assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).networkCalls), 0);
      assert.deepEqual(errors, []); await page.close();
    }
  } finally { await browser.close(); }
});


test("the shared Voice and Script dialog preserves a supplied narrator, exact order, subtitles and explicit consent without a photo", async () => {
  const browser = await chromium.launch({ headless: true });
  try { for (const viewport of [{ width: 1707, height: 842 }, { width: 1366, height: 768 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ viewport }), errors = await mount(page);
    await page.evaluate(() => { (window as unknown as FixtureWindow).fixtureVoiceUploadsEnabled = true; HTMLMediaElement.prototype.pause = function() {}; });
    const visual = page.getByRole("textbox", { name: "Consignes visuelles", exact: true }), prompt = await visual.inputValue();
    await selectSpeechSetting(page, "spoken-script-mode", "exact");
    await fillCommittedStudioText(page, "spokenScript", "Bonjour, bienvenue dans notre atelier.");
    const section = await openSpeechSettings(page, 'voices'), narrator = section.locator('select[id$="-video-voice-mode"]');
    await narrator.selectOption("provided");
    await openSpeechSettings(page, 'script');
    assert.equal(await section.locator('[data-exact-dialogue-row] select').first().inputValue(), "provided_voice");
    assert.equal(await section.locator('[data-exact-dialogue-row] select option[value="ai_voice"]').count(), 0);
    await openSpeechSettings(page, 'voices');
    for (const key of ["import", "record", "library"]) assert.equal(await section.getByRole("button", { name: messages["ai_generator_character_voice_" + key], exact: true }).isVisible(), true);
    await section.locator('[data-character-voice-sample="narration"] input[type=file]').setInputFiles({ name: "voix.wav", mimeType: "audio/wav", buffer: Buffer.from("local-synthetic-audio") });
    await section.locator('audio').waitFor();
    const consent = section.locator('.free-consent input[type=checkbox]');
    assert.equal(await consent.isChecked(), false, "import never grants cloning consent");
    await consent.check(); await openSpeechSettings(page, 'script'); await section.locator('[data-media-subtitles]').check();
    await closeSpeechSettings(page);
    await openSpeechSettings(page, 'voices');
    assert.equal(await section.locator('audio').count(), 1); assert.equal(await consent.isChecked(), true);
    await openSpeechSettings(page, 'script');
    assert.equal(await section.locator('[data-media-subtitles]').isChecked(), true);
    assert.equal(await savedSpeech(page), "Bonjour, bienvenue dans notre atelier.");
    assert.equal(await visual.inputValue(), prompt);
    assert.equal(await page.locator('[data-video-audio-button]').count(), 1); assert.equal(await page.locator('dialog[data-media-settings-dialog="audio"]').count(), 1);
    await closeSpeechSettings(page);
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).fixtureVoiceUploads), 1);
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).studioRequests.length), 0);
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).networkCalls), 0);
    assert.deepEqual(errors, []); await page.close();
  } } finally { await browser.close(); }
});

test("real character voice rows keep three independent sources, AI styles and original photo bindings", async () => {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch({ headless: true });
    try { for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 800 }, { width: 1366, height: 768 }, { width: 820, height: 1180 }, { width: 768, height: 1024 }, { width: 390, height: 844 }, { width: 360, height: 800 }]) {
      const page = await browser.newPage({ viewport }), errors = await mount(page);
      await page.evaluate(() => { const state = window as unknown as FixtureWindow; state.fixtureVoiceUploadsEnabled = true; state.fixtureReferencePreparationEnabled = true; HTMLMediaElement.prototype.pause = function() {}; });
      for (let index = 0; index < 3; index++) {
        await page.locator('[data-media-role-add="character"]').click();
        const imageDialog = page.locator('[data-media-settings-dialog="images"]');
        const png = await page.evaluate(() => (window as unknown as FixtureWindow).fixtureReferencePng);
        await imageDialog.locator('input[type=file]').setInputFiles({ name: "person-" + index + ".png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
        await imageDialog.waitFor({ state: "detached" });
      }
      const dialog = await openSpeechSettings(page, 'voices'), rows = dialog.locator('[data-character-ai-voice]');
      assert.equal(await rows.count(), 3); assert.equal(await dialog.locator('[data-voice-profile], [data-voice-pool-settings]').count(), 0);
      const ids = await rows.evaluateAll(items => items.map(item => item.getAttribute('data-character-ai-voice')));
      for (let index = 0; index < 3; index++) {
        const row = rows.nth(index);
        assert.equal(await row.locator('[data-character-ai-gender]').inputValue(), "", "a fresh photo has no inferred voice gender");
        assert.equal(await row.locator('[data-character-ai-variant]').isDisabled(), true);
        await row.locator('[data-character-ai-gender]').selectOption(index === 1 ? "female" : "male");
        await row.locator('[data-character-ai-variant]').selectOption(index === 1 ? "Aoede" : "Puck");
        await row.locator('select[data-character-voice-mode]').selectOption("provided");
        for (const key of ["import", "record", "library"]) assert.equal(await row.getByRole("button", { name: messages["ai_generator_character_voice_" + key], exact: true }).isVisible(), true);
        const name = "voix-personnage-" + (index + 1) + "-unique.wav";
        await row.locator('input[type=file]').setInputFiles({ name, mimeType: "audio/wav", buffer: Buffer.from("local-synthetic-vocal") });
        await row.locator('audio').waitFor();
        assert.equal(await row.getAttribute('data-character-ai-voice'), ids[index]); assert.equal(await rows.locator('audio').count(), index + 1);
        assert.equal(await row.locator('[data-character-voice-name]').textContent(), name, "the assigned character keeps its unique imported filename");
        assert.equal(await row.locator('[data-character-voice-sample] > select').count(), 0, "an assigned vocal is shown directly without a redundant profile dropdown");
        for (const key of ["import", "record", "library"]) assert.equal(await row.getByRole("button", { name: messages["ai_generator_character_voice_" + key], exact: true }).count(), 0, "source actions disappear once a vocal is assigned");
        const player = await row.locator('audio').evaluate(audio => {
          if (!(audio instanceof HTMLAudioElement)) throw new Error('The character preview must be a native audio element');
          return { width: audio.getBoundingClientRect().width, controls: audio.controls };
        });
        assert.equal(player.controls, true); assert.ok(player.width >= 200, "the native audio player retains at least 200px for its full controls");
        if (viewport.width >= 820) {
          const layout = await row.evaluate(element => {
            const cells = [...element.querySelectorAll<HTMLElement>(':scope > [role="cell"]')].map(cell => cell.getBoundingClientRect());
            return { cells: cells.length, horizontal: cells.every((cell, index) => !index || cell.left >= cells[index - 1].right - 1),
              verticalOverlap: Math.min(...cells.map(cell => cell.bottom)) > Math.max(...cells.map(cell => cell.top)), rows: getComputedStyle(element).gridTemplateRows.split(/\s+/).length };
          });
          assert.equal(layout.cells, 3); assert.equal(layout.rows, 1, "each desktop character uses exactly one grid row");
          assert.ok(layout.horizontal && layout.verticalOverlap, "identity, voice type and assigned audio remain on the same desktop row");
        }
      }
      const originalAudioSources = await rows.locator('audio').evaluateAll(players => players.map(player => (player as HTMLAudioElement).src));
      if (engine === chromium && [1440, 390].includes(viewport.width)) await dialog.screenshot({ path: path.join(taskRoot, `outputs/studio-assigned-vocals-${viewport.width}.png`) });
      const first = rows.nth(0);
      await first.getByRole('button', { name: messages.ai_generator_character_voice_remove, exact: true }).click();
      await first.locator('audio').waitFor({ state: 'detached' });
      assert.equal(await first.getAttribute('data-character-ai-voice'), ids[0], "deleting a vocal keeps the same original character binding");
      for (const key of ["import", "record", "library"]) assert.equal(await first.getByRole("button", { name: messages["ai_generator_character_voice_" + key], exact: true }).isVisible(), true, "deleting a vocal restores the three source choices");
      for (const index of [1, 2]) assert.equal(await rows.nth(index).locator('audio').evaluate(audio => {
        if (!(audio instanceof HTMLAudioElement)) throw new Error('The untouched character preview must remain a native audio element');
        return audio.src;
      }), originalAudioSources[index], "removing one vocal never replaces another character's source");
      await first.locator('input[type=file]').setInputFiles({ name: 'nouvelle-voix-personnage-1.wav', mimeType: 'audio/wav', buffer: Buffer.from('local-synthetic-retake') });
      await first.locator('audio').waitFor();
      assert.equal(await first.locator('[data-character-voice-name]').textContent(), 'nouvelle-voix-personnage-1.wav');
      assert.equal(await first.getAttribute('data-character-ai-voice'), ids[0]);
      for (const key of ["import", "record", "library"]) assert.equal(await first.getByRole("button", { name: messages["ai_generator_character_voice_" + key], exact: true }).count(), 0);
      await rows.nth(1).locator('select[data-character-voice-mode]').selectOption("ai");
      assert.equal(await rows.nth(1).locator('[data-character-ai-gender]').inputValue(), "female");
      assert.equal(await rows.nth(1).locator('[data-character-ai-variant]').inputValue(), "Aoede");
      for (const index of [0, 2]) assert.equal(await rows.nth(index).locator('select[data-character-voice-mode]').inputValue(), "provided");
      const fit = await dialog.evaluate(element => { const bounds = element.getBoundingClientRect(); return { width: bounds.width, fits: bounds.x >= 0 && bounds.right <= innerWidth + 1, horizontal: element.scrollWidth <= element.clientWidth + 1 }; });
      assert.equal(fit.fits, true); assert.equal(fit.horizontal, true);
      if (viewport.width >= 1280) assert.ok(fit.width >= 920 && fit.width <= 961, "the Voice dialog stays within its compact desktop width");
      await closeSpeechSettings(page); await openSpeechSettings(page, 'voices');
      assert.deepEqual(await rows.evaluateAll(items => items.map(item => item.getAttribute('data-character-ai-voice'))), ids);
      assert.equal(await rows.nth(1).locator('[data-character-ai-variant]').inputValue(), "Aoede");
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).fixtureVoiceUploads), 4);
      assert.deepEqual(await page.evaluate(() => (window as unknown as FixtureWindow).fixtureVoiceDeletes), [new URL(originalAudioSources[0]).searchParams.get('path')], "only the removed character's old synthetic vocal is released");
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).studioRequests.length), 0);
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).networkCalls), 0);
      assert.deepEqual(errors, []); await page.close();
    } } finally { await browser.close(); }
  }
});

test("company DNA keeps its original compact size on a second line between the title and the prompt on every screen", async () => {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch({ headless: true });
    try {
      for (const viewport of [{ width: 1707, height: 842 }, { width: 1366, height: 768 }, { width: 820, height: 1180 }, { width: 360, height: 800 }]) {
        for (const kind of ["video", "image"]) {
          const page = await browser.newPage({ viewport }); const errors = await mount(page);
          if (kind === "image") await page.evaluate(() => (window as unknown as FixtureWindow).renderStudio(undefined, "image"));
          await page.locator(`.free-workspace[data-media-kind="${kind}"]`).waitFor();
          const dna = page.getByRole("checkbox", { name: messages.ai_generator_use_business_dna_label, exact: true });
          await dna.waitFor();
          const prompt = page.locator('textarea[id$="-prompt"]'), initialPrompt = await prompt.inputValue();
          const layout = await dna.evaluate(input => {
            const row = input.closest('.free-businessDnaRow')!, brief = row.closest('[data-media-brief-frame]')!;
            const text = brief.querySelector('textarea')!, heading = brief.querySelector('label[for="' + text.id + '"]')!;
            const r = row.getBoundingClientRect(), b = brief.getBoundingClientRect(), c = input.getBoundingClientRect(), h = heading.getBoundingClientRect();
            const format = document.querySelector('.free-videoFormatControl')!.getBoundingClientRect();
            const style = getComputedStyle(row), option = getComputedStyle(input.closest('label')!.querySelector('strong')!);
            return { width: innerWidth, belowTitle: r.top >= h.bottom - 1, abovePrompt: r.bottom <= text.getBoundingClientRect().top + 1, rowWidth: r.width, briefWidth: b.width,
              checkboxLeft: c.x, rowLeft: r.x, briefLeft: b.x, checkboxSize: c.width, checkboxCssSize: parseFloat(getComputedStyle(input).width), labelSize: parseFloat(option.fontSize), formatWidth: format.width,
              unboxed: style.borderTopWidth === '0px' && style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.paddingLeft === '0px',
              overflow: document.documentElement.scrollWidth > innerWidth + 1 };
          });
          assert.equal(layout.belowTitle, true, `${engine.name()} ${kind} ${viewport.width}: title stays on the first line`);
          assert.equal(layout.abovePrompt, true, `${engine.name()} ${kind} ${viewport.width}`);
          assert.ok(layout.rowWidth < layout.briefWidth - 32, "the DNA choice stays compact");
          assert.ok(layout.checkboxLeft <= layout.briefLeft + 16, "the second line stays aligned to the left");
          assert.equal(layout.checkboxCssSize, 16, "the checkbox retains its original dimensions");
          assert.equal(layout.labelSize, 12, "the label retains its original dimensions");
          assert.equal(layout.unboxed, true, "the optional choice has no card, padding or colored background");
          assert.equal(layout.overflow, false);
          if (viewport.width > 1100) assert.ok(layout.formatWidth <= 301, "the desktop format selector stays compact");
          const initialChecked = await dna.isChecked();
          await dna.setChecked(!initialChecked); assert.equal(await dna.isChecked(), !initialChecked);
          assert.equal(await prompt.inputValue(), initialPrompt, "using company context keeps the creative prompt intact");
          await dna.setChecked(initialChecked);
          if (process.env.INRCY_STUDIO_CAPTURE === "1" && engine === chromium) await page.locator(viewport.width > 1100 ? '.free-promptPanel' : '[data-media-brief-frame]').screenshot({ path: path.join(taskRoot, "outputs", `studio-adn-ligne-2-${kind}-${viewport.width}.png`) });
          assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).studioRequests.length), 0);
          assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).networkCalls), 0);
          assert.deepEqual(errors, []); await page.close();
        }
      }
    } finally { await browser.close(); }
  }
});

test("real assistant callbacks open the requested Voice or Script tab and the image library without changing drafts", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } }), errors = await mount(page);
    const prompt = page.locator('textarea[id$="-prompt"]'), original = await prompt.inputValue();
    for (const field of ["prompt", "criteria", "prompt"]) {
      await page.locator('select[id$="-media-format"]').focus();
      const result = await page.evaluate(value => {
        const entry = (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_free_form, encoded = JSON.stringify({ field: "activeTab", value });
        const before = entry.handlers.select.matches(entry.snapshot, encoded); entry.handlers.select.invoke(encoded);
        return { before, focused: document.activeElement?.id.endsWith(value === "criteria" ? "-media-tools" : "-prompt") };
      }, field);
      assert.equal(result.before, false); assert.equal(result.focused, true);
      await page.waitForFunction(value => { const entry = (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_free_form; return entry.handlers.select.matches(entry.snapshot, JSON.stringify({ field: "activeTab", value })); }, field);
    }
    await page.evaluate(() => (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_video_audio.handlers.open.invoke(null));
    await page.waitForFunction(() => { const entry = (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_video_audio; return entry.handlers.open.matches(entry.snapshot, null); });
    const audio = page.locator('[data-media-settings-dialog="audio"]'); await audio.waitFor();
    assert.equal(await audio.locator('[data-video-audio-tab="voices"]').getAttribute('aria-selected'), 'true');
    await page.evaluate(() => (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_video_audio.handlers.select.invoke('script'));
    await page.waitForFunction(() => { const entry = (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_video_audio; return entry.handlers.select.matches(entry.snapshot, 'script'); });
    assert.equal(await audio.locator('[data-video-audio-tab="script"]').getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('dialog[data-media-settings-dialog="audio"]').count(), 1);
    await page.evaluate(() => (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_video_audio.handlers.close.invoke(null));
    await page.waitForFunction(() => { const entry = (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_video_audio; return entry.handlers.close.matches(entry.snapshot, null); });
    assert.equal(await prompt.evaluate(element => document.activeElement === element), true);
    await audio.waitFor({state:'detached'});
    await page.evaluate(() => (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_video_audio.handlers.open.invoke('script'));
    await page.waitForFunction(() => { const entry = (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_video_audio; return entry.handlers.open.matches(entry.snapshot, 'script'); });
    assert.equal(await audio.locator('[data-video-audio-tab="script"]').getAttribute('aria-selected'), 'true');
    await closeSpeechSettings(page);
    await page.evaluate(() => (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_free_library.handlers.open.invoke(null));
    const images = page.locator('[data-media-settings-dialog="images"]'); await images.waitFor({ state: "visible" });
    await page.locator('[data-fixture-library-open]').waitFor({ state: "visible" });
    assert.equal(await page.evaluate(() => { try { (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_media_images.handlers.close.invoke(null); return false; } catch { return true; } }), true);
    assert.equal(await page.evaluate(() => { try { (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_video_audio.handlers.open.invoke(null); return false; } catch { return true; } }), true, "an active image library blocks a stale audio focus command");
    await page.evaluate(() => (window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_free_library.handlers.close.invoke(null));
    await page.locator('[data-fixture-library-open]').waitFor({ state: "detached" }); await page.keyboard.press("Escape"); await images.waitFor({ state: "detached" });
    assert.equal(await prompt.inputValue(), original);
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).studioRequests.length), 0);
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).networkCalls), 0);
    assert.deepEqual(errors, []); await page.close();
  } finally { await browser.close(); }
});

test("visual limits and whitespace drafts survive Auto and Exact tab transitions without changing their readable prompt area", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const viewport of [{ width: 1707, height: 842 }, { width: 1068, height: 570 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport });
      const errors = await mount(page);
      const visual = page.getByRole("textbox", { name: "Consignes visuelles", exact: true });
      const mode = { selectOption: (value: string) => selectSpeechSetting(page, "spoken-script-mode", value) };
      const speech = page.locator('[data-exact-dialogue-row] textarea').first();
      const generate = page.locator("[data-media-primary-action]");
      await visual.fill("");
      const emptyGeometry = await videoGeometry(page);
      for (const [name, value, valid] of [
        ["empty", "", false],
        ["500 characters", "x".repeat(500), true],
        ["501 characters", "x".repeat(501), false],
        ["500 plus 50 trailing spaces", `${"x".repeat(500)}${" ".repeat(50)}`, false],
        ["500 whitespace characters", " ".repeat(500), false],
        ["500 with outer whitespace", ` ${"x".repeat(498)} `, true],
      ] as const) {
        const context = `${viewport.width}x${viewport.height} ${name}`;
        await visual.fill(value);
        assert.equal(await visual.inputValue(), value, `${context}: visual draft stays intact`);
        assert.match(await page.locator('[id$="-prompt-count"]').innerText(), new RegExp(`^${value.length}\\s*/\\s*500$`));
        assert.equal(await generate.isDisabled(), !valid, `${context}: raw visual limit still gates generation`);
        if (value.length > 500) await assertToolbarFeedbackVisible(page, '[id$="-visual-brief-error"]', context);
        assertSameVideoGeometry(emptyGeometry, await videoGeometry(page), `${context} automatic`);
        assert.equal(await speech.count(), 0);
        await mode.selectOption("exact");
        await fillCommittedStudioText(page, "spokenScript", "Bonjour, nous prenons soin de votre jardin.");
        assert.equal(await savedSpeech(page), "Bonjour, nous prenons soin de votre jardin.");
        assert.equal(await generate.isDisabled(), !valid, `${context}: opening speech never bypasses the visual limit`);
        assertSameVideoGeometry(emptyGeometry, await videoGeometry(page), `${context} exact`);
        await assertFramesRemainUsable(page, `${context} exact`);
        await assertFramesNeverOverlap(page, `${context} exact`);
        await mode.selectOption("automatic");
        assert.equal(await speech.count(), 0);
        assert.equal(await visual.inputValue(), value, `${context}: changing speech mode never clears the visual draft`);
        assertSameVideoGeometry(emptyGeometry, await videoGeometry(page), `${context} automatic again`);
      }
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).studioRequests.length), 0);
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).networkCalls), 0);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});

test("short and narrow windows keep all three launchers and the shared Voice Script Text tabs readable in every locale", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage(), errors = await mount(page);
    await page.evaluate(() => { (window as unknown as FixtureWindow).fixtureUseRealWorkspace = true; });
    for (const viewport of [{ width: 1366, height: 701 }, { width: 900, height: 460 }, { width: 390, height: 844 }, { width: 320, height: 640 }]) {
      await page.setViewportSize(viewport);
      for (const locale of Object.keys(catalogs)) {
        await page.evaluate(locale => { const state = window as unknown as FixtureWindow; state.fixtureLocale = locale; state.renderStudio(); }, locale);
        await page.locator('[data-video-script-button]').waitFor();
        const context = viewport.width + 'x' + viewport.height + ' ' + locale, original = await page.locator('textarea[id$="-prompt"]').inputValue();
        await assertFramesNeverOverlap(page, context); await assertSpeechHeaderCompact(page, context);
        await selectSpeechSetting(page, "spoken-script-mode", "exact"); await fillCommittedStudioText(page, "spokenScript", "Bonjour, nous prenons soin de votre jardin.");
        await assertFramesRemainUsable(page, context); await assertInlineEditorReachable(page, context);
        await selectSpeechSetting(page, "spoken-script-mode", "automatic");
        assert.equal(await page.locator('[data-exact-dialogue-row] textarea').count(), 0);
        await selectSpeechSetting(page, "spoken-script-mode", "exact"); assert.equal(await savedSpeech(page), "Bonjour, nous prenons soin de votre jardin.");
        await setSpeechSilence(page, true);
        const section = await openSpeechSettings(page), choice = section.locator('select[id$="-spoken-script-mode"]');
        assert.equal(await choice.isVisible(), true); assert.equal(await choice.isDisabled(), true, "Silent keeps the script choice visible and inactive");
        assert.equal(await section.locator('[data-exact-dialogue-row] textarea').count(), 0);
        assert.equal(await section.locator('[data-exact-dialogue-budget]').count(), 0);
        await section.locator('[data-media-silent]').uncheck();
        assert.equal(await choice.isEnabled(), true); assert.equal(await savedSpeech(page), "Bonjour, nous prenons soin de votre jardin.");
        assert.equal(await page.locator('textarea[id$="-prompt"]').inputValue(), original);
        await assertSpeechHeaderCompact(page, context); await assertFramesNeverOverlap(page, context);
        await closeSpeechSettings(page);
      }
    }
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).studioRequests.length), 0);
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).networkCalls), 0);
    assert.deepEqual(errors, []); await page.close();
  } finally { await browser.close(); }
});

test("real recovery card keeps check and pause visible on desktop and mobile while editing stays available and no generation or cancellation is sent", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const viewport of [{ width: 1366, height: 768 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport });
      const errors = await mount(page);
      await page.evaluate(() => { const fixture = window as unknown as FixtureWindow; fixture.fixtureUseRealWorkspace = true; fixture.fixtureRecovery.pending = true; fixture.refreshRecovery(); });
      const card = page.locator("[data-media-recovery-panel]");
      await card.waitFor();
      const check = card.locator("[data-media-recovery-check]");
      const pause = card.locator("[data-media-recovery-pause]");
      for (const action of [check, pause]) {
        await action.scrollIntoViewIfNeeded();
        const bounds = await action.boundingBox();
        assert.ok(bounds && bounds.y >= 0 && bounds.y + bounds.height <= viewport.height, "recovery actions are actually visible without searching in the footer");
      }
      await check.click();
      await page.getByRole("heading", { name: messages.ai_generator_recovery_checking, exact: true }).waitFor();
      assert.equal(await pause.isEnabled(), true);
      const visual = page.getByRole("textbox", { name: "Consignes visuelles", exact: true });
      await selectSpeechSetting(page, "spoken-script-mode", "exact");
      const dialogueSettings = page.locator('[data-video-script-button]');
      await dialogueSettings.waitFor({ state: "visible" });
      assert.equal(await page.locator('textarea[id$="-spoken-script"]').count(), 0, "Exact no longer exposes a free-text block");
      assert.equal(await visual.isEditable(), true);
      assert.equal(await dialogueSettings.isEnabled(), true);
      await visual.fill("Un nouveau jardin, en lumière naturelle.");
      assert.equal(await visual.inputValue(), "Un nouveau jardin, en lumière naturelle.");
      await page.waitForFunction(() => ((window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_free_form.snapshot as { prompt?: string }).prompt === "Un nouveau jardin, en lumière naturelle.");
      await fillCommittedStudioText(page, "spokenScript", "Bonjour, nous prenons soin de votre jardin.");
      assert.equal(await savedSpeech(page), "Bonjour, nous prenons soin de votre jardin.");
      await page.waitForFunction(() => ((window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_exact_dialogue.snapshot as { rows: Array<{text: string}> }).rows[0]?.text === "Bonjour, nous prenons soin de votre jardin.");
      const engines = page.locator("[data-media-engine-controls]");
      assert.equal(await engines.locator('select[id$="-engine"]').isEnabled(), true);
      assert.equal(await engines.locator('select[id$="-duration"]').isEnabled(), true);
      await pause.click();
      await check.waitFor({ state: "visible" });
      assert.equal(await check.isEnabled(), true);
      assert.equal(await pause.isDisabled(), true);
      assert.equal(await visual.inputValue(), "Un nouveau jardin, en lumière naturelle.");
      assert.equal(await savedSpeech(page), "Bonjour, nous prenons soin de votre jardin.");
      for (const field of [visual, dialogueSettings]) {
        const cardBounds = await card.boundingBox(), fieldBounds = await field.boundingBox();
        assert.ok(cardBounds && fieldBounds && (cardBounds.y + cardBounds.height <= fieldBounds.y || fieldBounds.y + fieldBounds.height <= cardBounds.y || cardBounds.x + cardBounds.width <= fieldBounds.x || fieldBounds.x + fieldBounds.width <= cardBounds.x), "the recovery card never overlays either editable field");
      }
      const actionLabels = await page.locator("[data-media-footer] button, [data-media-recovery-panel] button").evaluateAll(buttons => buttons.map(button => {
        const element = button as HTMLElement, bounds = element.getBoundingClientRect();
        const range = document.createRange(); range.selectNodeContents(element); const label = range.getBoundingClientRect();
        return { text: element.textContent?.trim(), width: bounds.width, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth,
          fits: element.scrollWidth <= element.clientWidth + 1 && label.left >= bounds.left - 1 && label.right <= bounds.right + 1 };
      }));
      for (const action of actionLabels) assert.equal(action.fits, true, `${viewport.width}px: footer and central action labels stay inside their own buttons ${JSON.stringify(action)}`);
      assert.equal(await page.locator('[data-media-footer]').evaluate(element => element.scrollWidth > element.clientWidth + 1), false, `${viewport.width}px: recovery actions fit the footer without horizontal overflow`);
      const activity = await page.evaluate(() => ({ operations: (window as unknown as FixtureWindow).recoveryOperations, generated: (window as unknown as FixtureWindow).studioRequests.length, state: (window as unknown as FixtureWindow).fixtureRecovery }));
      assert.deepEqual(activity.operations, { reads: 1, pauses: 1, cancels: 0 });
      assert.equal(activity.generated, 0); assert.equal(activity.state.pending, true);
      assert.equal(await page.getByRole("alert").count(), 0, "pausing is benign, not a technical error");
      await page.locator(".modal-body").evaluate(element => { element.scrollTop = 0; });
      await page.screenshot({ path: path.join(taskRoot, `outputs/studio-recovery-pause-${viewport.width > 760 ? "desktop" : "mobile"}.png`) });
      // A real cancellation remains a separate explicit action. While its
      // acknowledgement is pending the pause control and editing are locked.
      await page.evaluate(() => { const fixture = window as unknown as FixtureWindow; fixture.fixtureRecovery.checking = true; fixture.fixtureRecovery.cancelling = true; fixture.refreshRecovery(); });
      await page.getByRole("heading", { name: messages.ai_generator_editor_stop_pending, exact: true }).waitFor();
      assert.equal(await pause.isDisabled(), true); assert.equal(await visual.isDisabled(), true);
      assert.equal(await card.getByText(messages.ai_generator_recovery_continue, { exact: true }).count(), 0);
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).networkCalls), 0);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});

test("real Studio video frames keep speech estimates advisory and preserve absolute text limits without clearing drafts", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    mkdirSync(path.join(taskRoot, "work"), { recursive: true });
    mkdirSync(path.join(taskRoot, "outputs"), { recursive: true });
    writeFileSync(path.join(taskRoot, "work/studio-video-brief-speech-fixture.html"), html);
    for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport });
      const errors = await mount(page);
      const visual = page.getByRole("textbox", { name: "Consignes visuelles", exact: true });
      await selectSpeechSetting(page, "spoken-script-mode", "exact");
      assert.equal(await page.locator('textarea[id$="-spoken-script"]').count(), 0);
      assert.equal(await page.locator('[data-video-script-button]').isVisible(), true);
      assert.equal(await visual.getAttribute("maxlength"), null);
      await fillCommittedStudioText(page, "spokenScript", "un deux trois quatre cinq six sept");
      const duration = page.locator('select[id$="-duration"]');
      await duration.selectOption("4:single");
      await assertExactDialogueBudget(page, "7 / 6 mots");
      const generate = page.locator("[data-media-primary-action]");
      assert.equal(await generate.isDisabled(), false, "an estimated speech rate is guidance, not a refusal");
      await duration.selectOption("8:single");
      assert.equal(await savedSpeech(page), "un deux trois quatre cinq six sept");
      await assertExactDialogueBudget(page, "7 / 14 mots");
      assert.equal(await generate.isDisabled(), false);
      await fillCommittedStudioText(page, "spokenScript", "x".repeat(4001));
      assert.equal(await generate.isDisabled(), true, "the real 4000-character input cap is still enforced");
      assert.equal(await savedSpeech(page), "x".repeat(4001));
      await fillCommittedStudioText(page, "spokenScript", "un deux trois quatre cinq six sept");
      await visual.fill("x".repeat(501));
      assert.equal(await visual.inputValue(), "x".repeat(501));
      assert.equal(await generate.isDisabled(), true);
      await visual.fill("Un jardinier taille une haie. Lumière naturelle, plan rapproché.");
      await fillCommittedStudioText(page, "spokenScript", "Bonjour, nous prenons soin de votre jardin.");
      await page.screenshot({ path: path.join(taskRoot, `outputs/studio-video-cadres-${viewport.width > 760 ? "desktop" : "mobile"}.png`), fullPage: true });
      await generate.click();
      const requests = await page.evaluate(() => (window as unknown as FixtureWindow).studioRequests);
      assert.equal(requests.length, 1);
      assert.equal(requests[0].spokenScript, undefined, "the client sends a structured dialogue rather than two competing exact sources");
      assert.deepEqual(requests[0].exactDialogue, [{speaker: "ai_voice", text: "Bonjour, nous prenons soin de votre jardin."}]);
      assert.equal(requests[0].freePrompt, "Un jardinier taille une haie. Lumière naturelle, plan rapproché.");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "mobile frames never overflow horizontally");
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).networkCalls), 0);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});

test("responsive Studio keeps photo thumbnails, compact launchers, preview and footer format accessible without inline voice rows", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const viewport of [{ width: 320, height: 640 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1024, height: 768 }]) {
      const page = await browser.newPage({ viewport }), errors = await mount(page);
      await page.evaluate(() => { const state = window as unknown as FixtureWindow; state.fixtureReferencePreparationEnabled = true; state.fixtureUseRealWorkspace = true; state.refreshRecovery(); });
      for (let index = 1; index <= 3; index++) {
        await page.locator('[data-media-role-add="character"]').click();
        const dialog = page.locator('[data-media-settings-dialog="images"]');
        const png = await page.evaluate(() => (window as unknown as FixtureWindow).fixtureReferencePng);
        await dialog.locator('input[type="file"]').setInputFiles({ name: 'person-' + index + '.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
        await dialog.waitFor({ state: 'detached' });
        await page.waitForFunction(count => document.querySelectorAll('[data-media-reference-thumbnails] [data-character-index]').length === count, index);
      }
      await openSpeechSettings(page, 'voices');
      const rows = page.locator('[data-character-ai-voice]');
      for (let index = 0; index < 3; index++) await rows.nth(index).locator('[data-character-ai-gender]').selectOption(index === 1 ? 'female' : 'male');
      await closeSpeechSettings(page);
      assert.equal(await page.locator('[data-media-reference-thumbnails] [data-character-index]').count(), 3);
      assert.equal(await page.locator('[data-character-ai-voice]').count(), 0);
      await selectSpeechSetting(page, 'spoken-script-mode', 'exact');
      await fillCommittedStudioText(page, 'spokenScript', 'Bonjour à tous. '.repeat(45));
      const geometry = await page.evaluate(() => {
        const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().toJSON();
        const shell = document.querySelector<HTMLElement>('[data-inrcy-tool-dialog]')!;
        const nestedScrolls = [...shell.querySelectorAll<HTMLElement>('*')].filter(element => element.tagName !== 'TEXTAREA' && element.getClientRects().length &&
          /auto|scroll/.test(getComputedStyle(element).overflowY) && element.scrollHeight > element.clientHeight + 1).map(element => element.className || element.tagName);
        return { settings: rect('.editor-settingsPane'), preview: rect('.editor-previewPane'), footer: rect('[data-media-footer]'),
          voices: rect('[data-video-audio-button]'), nestedScrolls, shellCanScroll: shell.scrollHeight > shell.clientHeight, viewportHeight:innerHeight,
          players: [...document.querySelectorAll<HTMLElement>('[data-media-reference-thumbnails] button[data-media-reference-open]')].map(element => ({ width: element.clientWidth, height: element.clientHeight })),
          horizontalOverflow: shell.scrollWidth > shell.clientWidth + 1 };
      });
      assert.deepEqual(geometry.nestedScrolls, [], viewport.width + 'px: only the global Studio window scrolls around native inputs');
      if (geometry.footer.bottom > geometry.viewportHeight) assert.ok(geometry.shellCanScroll);
      assert.ok(geometry.voices.bottom <= geometry.settings.bottom + 1);
      assert.ok(geometry.preview.top >= geometry.settings.bottom - 1); assert.ok(geometry.footer.top >= geometry.preview.bottom - 1);
      assert.equal(geometry.players.length, 3); for (const photo of geometry.players) assert.ok(photo.width >= 40 && photo.height >= 50);
      assert.equal(geometry.horizontalOverflow, false);
      const format = page.locator('select[id$="-media-format"]');
      await format.scrollIntoViewIfNeeded(); assert.equal(await format.evaluate(element => Boolean(element.closest('[data-media-footer]'))), true);
      await format.selectOption('landscape'); assert.equal(await format.inputValue(), 'landscape');
      await page.locator('[data-media-final-action]').scrollIntoViewIfNeeded();
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).studioRequests.length), 0);
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).networkCalls), 0);
      assert.deepEqual(errors, []); await page.close();
    }
    for (const kind of ["image", "video"]) for (const viewport of [{ width: 1440, height: 900 }, { width: 2560, height: 1440 }, { width: 390, height: 844 }, { width: 320, height: 640 }]) {
      const page = await browser.newPage({ viewport }), errors = await mount(page);
      await page.evaluate(kind => {
        const state = window as unknown as FixtureWindow;
        state.fixtureReferencePreparationEnabled = true; state.fixtureUseRealWorkspace = true; state.renderStudio(undefined, kind);
      }, kind);
      await page.waitForFunction(kind => ((window as unknown as FixtureWindow).fixtureStudioInterfaces.studio_free_form.snapshot as { kind?: string }).kind === kind, kind);
      const measuredWidths: number[] = [];
      for (let index = 1; index <= 5; index++) {
        const role = ["character", "character", "environment", "product", "inspiration"][index - 1];
        await page.locator(`[data-media-role-add="${role}"]`).click();
        const dialog = page.locator('[data-media-settings-dialog="images"]');
        const png = await page.evaluate(() => (window as unknown as FixtureWindow).fixtureReferencePng);
        await dialog.locator('input[type="file"]').setInputFiles({ name: `thumbnail-${kind}-${index}.png`, mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
        await dialog.waitFor({ state: 'detached' });
        await page.waitForFunction(count => document.querySelectorAll('[data-media-reference-thumbnails] [data-media-reference-open]').length === count, index);
        if (![1, 2, 5].includes(index)) continue;
        const strip = page.locator('[data-media-reference-thumbnails]');
        await strip.scrollIntoViewIfNeeded();
        const geometry = await strip.evaluate(element => {
          const strip = element as HTMLElement, bounds = strip.getBoundingClientRect(), style = getComputedStyle(strip);
          const rect = (element: Element) => { const r = element.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
          const unclipped = (element: HTMLElement) => {
            const r = element.getBoundingClientRect();
            for (let parent = element.parentElement; parent; parent = parent.parentElement) {
              const p = parent.getBoundingClientRect(), css = getComputedStyle(parent);
              if (/hidden|clip|auto|scroll/.test(css.overflowX) && (r.left < p.left + parent.clientLeft - 1 || r.right > p.left + parent.clientLeft + parent.clientWidth + 1)) return false;
              if (/hidden|clip|auto|scroll/.test(css.overflowY) && (r.top < p.top + parent.clientTop - 1 || r.bottom > p.top + parent.clientTop + parent.clientHeight + 1)) return false;
            }
            return true;
          };
          const items = [...strip.querySelectorAll<HTMLElement>('[role="listitem"]')];
          return { width: bounds.width, columns: style.gridTemplateColumns.split(/\s+/).map(Number.parseFloat), gap: Number.parseFloat(style.columnGap),
            holders: items.map(rect), photos: items.map(item => rect(item.querySelector('[data-media-reference-open]')!)),
            badges: items.flatMap(item => [...item.querySelectorAll<HTMLElement>('.free-mediaCharacterCaption,[data-reference-category]')]).map(badge => ({ ...rect(badge), unclipped: unclipped(badge) })),
            framesUnclipped: items.every(item => unclipped(item.querySelector<HTMLElement>('[data-media-reference-open]')!)),
            horizontalOverflow: strip.scrollWidth > strip.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth,
          };
        });
        const context = `${kind} ${viewport.width}px ${index} references`;
        assert.equal(geometry.holders.length, index, context);
        const slots = 5;
        assert.equal(geometry.columns.length, slots, context + ": reserved slots are independent of the number of references");
        const slotWidth = (geometry.width - (slots - 1) * geometry.gap) / slots;
        for (const holder of geometry.holders) assert.ok(Math.abs(holder.width - slotWidth) <= 1, context + ': every reference uses exactly one reserved column');
        for (const photo of geometry.photos) assert.ok(photo.width >= 44 && photo.height >= 40 && photo.height <= 100, context + ': photos remain usable and compact');
        assert.equal(geometry.framesUnclipped, true, context + ': thumbnail borders stay visible');
        for (const badge of geometry.badges) assert.equal(badge.unclipped, true, context + ': character and category badges are not clipped');
        assert.equal(geometry.horizontalOverflow, false, context + ': no thumbnail or page horizontal overflow');
        if (viewport.width > 1100) for (const holder of geometry.holders) assert.ok(Math.abs(holder.top - geometry.holders[0].top) <= 1, context + ': all five desktop slots share one row');
        measuredWidths.push(geometry.photos[0].width);
        if (index === 5 && [1440, 390].includes(viewport.width)) {
          const bounds = await strip.boundingBox(); assert.ok(bounds);
          await page.screenshot({ path: path.join(taskRoot, `outputs/studio-five-thumbnails-${kind}-${viewport.width}.png`), clip: { x: Math.max(0, bounds.x - 6), y: Math.max(0, bounds.y - 6), width: bounds.width + 12, height: bounds.height + 12 } });
        }
      }
      assert.ok(measuredWidths.every(width => Math.abs(width - measuredWidths[0]) <= 1), `${kind} ${viewport.width}px: one or two references never expand beyond their reserved slot width`);
      await page.evaluate(() => { const state = window as unknown as FixtureWindow & { fixtureUnlimited: boolean }; state.fixtureUnlimited = false; state.refreshRecovery(); });
      const footer = page.locator('[data-media-footer]');
      const recharge = footer.locator('[data-media-credit-balance] button');
      await recharge.waitFor({ state: 'visible' });
      assert.equal(await recharge.textContent(), settingsCatalogs['fr-FR'].video_credit_recharge, 'The finite balance uses the actual localized recharge button');
      await footer.scrollIntoViewIfNeeded();
      const footerGeometry = await footer.evaluate(element => {
        const bounds = (element: Element) => { const r = element.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height }; };
        const quota = element.querySelector<HTMLElement>('[data-media-credit-balance]')!;
        const format = element.querySelector<HTMLSelectElement>('select[id$="-media-format"]')!.parentElement!;
        const engine = element.querySelector<HTMLSelectElement>('select[id$="-engine"]')!.parentElement!;
        return { quota: bounds(quota), format: bounds(format), engine: bounds(engine), action: bounds(element.querySelector('[data-media-primary-action]')!),
          children: [...quota.querySelectorAll<HTMLElement>('strong,span,small,button')].filter(child => child.getClientRects().length).map(child => ({ text: child.textContent, ...bounds(child) })),
          horizontalOverflow: element.scrollWidth > element.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth,
        };
      });
      const context = `${kind} ${viewport.width}px finite footer`;
      assert.equal(footerGeometry.horizontalOverflow, false, context + ': no page or footer horizontal overflow');
      for (const child of footerGeometry.children) {
        assert.ok(child.left >= footerGeometry.quota.left - 1 && child.right <= footerGeometry.quota.right + 1 && child.top >= footerGeometry.quota.top - 1 && child.bottom <= footerGeometry.quota.bottom + 1,
          context + ': every balance label and native recharge control stays within the quota zone ' + JSON.stringify({ child, quota: footerGeometry.quota }));
        assert.ok(child.right <= footerGeometry.format.left - 1, context + ': the balance cannot overlap Format');
      }
      if (viewport.width > 1100) for (const zone of [footerGeometry.quota, footerGeometry.action]) {
        assert.ok(Math.abs(zone.top - footerGeometry.engine.top) <= 1 && Math.abs(zone.bottom - footerGeometry.engine.bottom) <= 1, context + ': quota and the main action fill the engine row including its label');
      }
      assert.equal(await page.locator('dialog[open]').count(), 0, context + ': reading the balance never opens a purchase or another dialog');
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).studioRequests.length), 0);
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).networkCalls), 0);
      assert.deepEqual(errors, []); await page.close();
    }
  } finally { await browser.close(); }
});

test("responsive audio library gives every player its own complete row and uses one global scroll", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const viewport of [{ width: 320, height: 640 }, { width: 390, height: 844 }, { width: 768, height: 1024 }]) {
      const page = await browser.newPage({ viewport });
      const errors = await mount(page);
      await page.evaluate(() => {
        const state = window as unknown as { fixtureLibraryItems: unknown[]; renderLibrary(): void };
        state.fixtureLibraryItems = Array.from({ length: 6 }, (_, index) => ({ id: `audio-${index}`, media_type: 'audio', title: 'Vocal de démonstration avec un titre complet', tags: ['Voix'], mime_type: 'audio/wav', size_bytes: 256044, duration_seconds: 8, signed_url: 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=', storage_path: `audio-${index}.wav` }));
        state.renderLibrary();
      });
      await page.locator('[data-media-library-item]').first().waitFor();
      const geometry = await page.evaluate(() => {
        const shell = document.querySelector<HTMLElement>('[data-media-library-picker] > div')!;
        const rows = [...document.querySelectorAll<HTMLElement>('[data-media-library-item]')];
        return { shellScrolls: shell.scrollHeight > shell.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(shell).overflowY), nestedScrolls: [...shell.querySelectorAll<HTMLElement>('*')].filter(element => element.clientHeight > 0 && /auto|scroll/.test(getComputedStyle(element).overflowY) && element.scrollHeight > element.clientHeight + 1).map(element => element.tagName), playersFit: rows.every((row, index) => { const bounds = row.getBoundingClientRect(); const player = row.querySelector('audio')!.getBoundingClientRect(); const next = rows[index + 1]?.getBoundingClientRect(); return player.width >= bounds.width - 25 && player.top >= bounds.top && player.bottom <= bounds.bottom && (!next || player.bottom <= next.top); }), horizontalOverflow: shell.scrollWidth > shell.clientWidth + 1 };
      });
      if (viewport.width === 390) await page.screenshot({ path: path.join(taskRoot, 'outputs/studio-mobile-audio-library.png') });
      assert.ok(geometry.shellScrolls, "the entire library scrolls, including its actions");
      assert.deepEqual(geometry.nestedScrolls, [], "the audio list has no nested scroll");
      assert.ok(geometry.playersFit, "every audio player fills a complete row without overlapping the next media");
      assert.equal(geometry.horizontalOverflow, false);
      await page.locator('[data-media-library-item]').last().click();
      await page.getByRole('button', { name: /Utiliser/ }).click();
      assert.deepEqual(await page.evaluate(() => (window as unknown as { fixtureLibrarySelection: string[] }).fixtureLibrarySelection), ['audio-5']);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});
