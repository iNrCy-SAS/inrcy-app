import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { chromium, webkit, type Page } from "@playwright/test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const compile = (source: string) => ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
const packageSource = (name: string, file: string) => readFileSync(path.join(path.dirname(require.resolve(`${name}/package.json`)), "cjs", file), "utf8");
const catalogs = Object.fromEntries(["media", "shell"].map(namespace => [namespace, JSON.parse(read(`messages/fr-FR/${namespace}.json`))]));
const intlFixture = `
const formatters=new Map(),translators=new Map();
function translate(namespace=''){
 if(translators.has(namespace))return translators.get(namespace);
 const translator=(key,values={})=>{const fullKey=(namespace?namespace+'.':'')+key,message=fullKey.split('.').reduce((value,part)=>value?.[part],messages);if(typeof message!=='string')throw Error('Missing Studio catalogue message '+fullKey);if(!formatters.has(fullKey))formatters.set(fullKey,new(require('intl-messageformat').IntlMessageFormat)(message,'fr-FR'));return formatters.get(fullKey).format(values)};
 translators.set(namespace,translator);return translator;
}
`;
const modules = {
  "intl-messageformat": compile(readFileSync(path.join(path.dirname(require.resolve("intl-messageformat")), "intl-messageformat.iife.js"), "utf8")),
  react: packageSource("react", "react.production.js"), "react/jsx-runtime": packageSource("react", "react-jsx-runtime.production.js"),
  "react-dom": packageSource("react-dom", "react-dom.production.js"), "react-dom/client": packageSource("react-dom", "react-dom-client.production.js"), scheduler: packageSource("scheduler", "scheduler.production.js"),
  workspace: compile(read("app/dashboard/_components/MediaGenerationCreationWorkspace.tsx")),
  "./MediaResultViewer": compile(read("app/dashboard/_components/MediaResultViewer.tsx")),
  "../mediatheque/MediaLibraryVideo": compile(read("app/dashboard/mediatheque/MediaLibraryVideo.tsx")),
  "@/lib/aiMediaModelCatalog": compile(read("lib/aiMediaModelCatalog.ts")),
  "@/lib/aiMediaImageLogoPolicy": compile(read("lib/aiMediaImageLogoPolicy.ts")),
  "@/lib/aiMediaHeygenRoute": compile(read("lib/aiMediaHeygenRoute.ts")),
  "@/app/dashboard/_hooks/useMediaResultReveal": compile(read("app/dashboard/_hooks/useMediaResultReveal.ts")),
  localInterface: compile(read("app/dashboard/_hooks/useInrAssistantLocalInterface.ts")),
  localClose: compile(read("app/dashboard/_hooks/useInrAssistantLocalClose.ts")),
  "./DashboardAssistantScreenContext": compile(read("app/dashboard/_components/DashboardAssistantScreenContext.tsx")),
  "./DashboardUnsavedNavigationProvider": compile(read("app/dashboard/_components/DashboardUnsavedNavigationProvider.tsx")),
  ...Object.fromEntries(["inrAssistantLocalInterface", "inrAssistantNativeChannelLinks", "inrAssistantRequestClauses", "inrAssistantAgentSettingsUi", "inrAssistantActionClause", "inrAssistantStudioReferenceMemory", "inrAssistantStudioExactDialogue", "aiMediaCharacterVoices", "aiMediaExactDialogue"].map(name => ["@/lib/" + name, compile(read("lib/" + name + ".ts"))])),
  ...Object.fromEntries(["userFacingErrors", "appLanguage", "publicationErrorFrench", "metaGraphErrorClassification", "aiMediaGenerationPublicErrorI18n", "aiMediaGenerationPublicErrorCopy"].map(name => ["@/lib/" + name, compile(read("lib/" + name + ".ts"))])),
};
const fixture = `
const sources=${JSON.stringify(modules)},loaded={},messages=${JSON.stringify(catalogs)};
${intlFixture}
window.activeAccount='account-a';window.revealCalls=[];window.networkCalls=0;
window.fetch=async()=>{window.networkCalls++;throw Error('Result preview must not start a provider request')};
const originalScroll=Element.prototype.scrollIntoView;
Element.prototype.scrollIntoView=function(options){if(this.hasAttribute('data-media-review'))window.revealCalls.push(options);return originalScroll.call(this,options)};
function require(name){
 if(name.endsWith('usePaidMediaAction'))return {__esModule:true,default:()=>({paidActionsLocked:false,subscriptionLabel:'Mon abonnement',openSubscription:()=>{throw Error('Subscribed fixture must not open subscription')}})};
 if(name.endsWith('useInrAssistantLocalInterface'))name='localInterface';
 if(name.endsWith('useInrAssistantLocalClose'))name='localClose';
 if(name.startsWith('./')&&sources['@/lib/'+name.slice(2).replace(/\\.ts$/,'')])name='@/lib/'+name.slice(2).replace(/\\.ts$/,'');
 if(name==='next/navigation')return {usePathname:()=>location.pathname};
 if(name.endsWith('DashboardViewerAccessProvider'))return {useDashboardViewerAccess:()=>({actorUserId:'actor-a',activeAccountId:window.activeAccount})};
 if(loaded[name])return loaded[name].exports;
 if(name==='@/lib/browserAccountCache')return {getActiveBrowserUserId:()=>window.activeAccount};
 if(name==='@/lib/multicompte/constants')return {ACTIVE_INRCY_ACCOUNT_EVENT:'fixture-account-change'};
 if(name==='next-intl')return {useLocale:()=> 'fr-FR',useTranslations:translate};
 if(name==='next/image')return {__esModule:true,default:({fill,unoptimized,...props})=>React.createElement('img',props)};
 if(name==='@/lib/aiMediaGenerationContracts')return {resolveAiMediaPreviewFormat:({fallback})=>fallback};
 if(name==='./MediaEngineCreditControls')return {MediaGenerationActions:({children})=>React.createElement('div',null,children)};
 if(name==='./DashboardMobileSelect')return {__esModule:true,default:()=>null};
 if(name.endsWith('.css'))return {__esModule:true,default:new Proxy({},{get:(_,key)=>(name.includes('ResultViewer')?'viewer-':name.includes('CreationWorkspace')?'editor-':'generator-')+String(key)})};
 if(!sources[name])throw Error('Unexpected Studio fixture dependency '+name);
 const record=loaded[name]={exports:{}};new Function('require','module','exports',sources[name])(require,record,record.exports);return record.exports;
}
const React=require('react'),Workspace=require('workspace').default;
const preview='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect width="600" height="600" fill="#395abc"/><text x="70" y="300" fill="white" font-size="60">Résultat prêt</text></svg>');
const base={accountId:'account-a',variant:'embedded',creationStarted:true,generationInProgress:false,kind:'image',format:'square',durationSeconds:8,progress:0,operationLocked:false,finishing:false,generationResult:null,generationCancellable:false,cancelConfirmationOpen:false,setCancelConfirmationOpen(){},handleRequestGenerationStop(){},handleConfirmGenerationStop(){},handleConfirm(){},handleGenerate(){},handleEditCriteria(){},disabled:false,acceptMode:'library'};
function Fixture(){
 const [state,setState]=React.useState(base);
 window.studioFixture={
  start(kind='image'){setState(current=>({...current,kind:kind==='modify'?'image':kind,generationResult:null,generationInProgress:true,operationLocked:true,progress:25,origin:kind==='modify'?'modify':'studio'}))},
  progress(){setState(current=>({...current,progress:75}))},
  complete(kind='image',id='result-1',account='account-a',finishingUnavailable=false){setState(current=>({...current,generationInProgress:false,operationLocked:false,generationResult:{item:{id,media_type:kind==='video'?'video':'image',title:'Résultat',width:600,height:600,signed_url:kind==='video'?'':preview,...(finishingUnavailable?{finishing_unavailable:true}:{})},format:'square',quota:{accountId:account},draft:true,videoEngineResult:null}}))},
  avatar(actual=8.43755,estimate=15,engine='heygen-avatar'){setState(current=>({...current,kind:'video',durationSeconds:30,generationInProgress:false,operationLocked:false,generationResult:{item:{id:'avatar-result',media_type:'video',title:'Résultat Avatar',width:1080,height:1920,duration_seconds:actual,signed_url:preview},format:'story',quota:{accountId:'account-a'},draft:true,videoEngineResult:engine,...(estimate!==null?{estimatedDurationSeconds:estimate}:{})}}))},
  save(){setState(current=>({...current,generationResult:{...current.generationResult,draft:false,item:{...current.generationResult.item,signed_url:preview+'#renewed'}}}))},
  switchAccount(account){window.activeAccount=account;setState(current=>({...current,accountId:account,generationInProgress:false,generationResult:null}))},
  reset(){setState(base);window.activeAccount='account-a';window.revealCalls=[]},
 };
 return React.createElement('div',{className:'modal-layer'},React.createElement('section',{className:'modal-dialog',role:'dialog','aria-label':'iNrStudio','data-inrcy-tool-dialog':true},
  React.createElement('header',{className:'modal-header'},React.createElement('div',null,React.createElement('h1',null,'iNrStudio'),React.createElement('small',null,'Test automatisé · résultat simulé'))),
  React.createElement('div',{className:'modal-body'},
  React.createElement('div',{style:{height:600}},'Paramètres du média'),
  React.createElement('div',{className:'editor-previewPane'},React.createElement(Workspace,state)),
  React.createElement('div',{style:{height:650}},'Consignes et options'),
  React.createElement('button',{id:'bottom',onClick:()=>window.studioFixture.start()},'Générer'),
  React.createElement('div',{style:{height:50}}))));
}
require('react-dom/client').createRoot(document.getElementById('root')).render(React.createElement(Fixture));
`;
const prefix = (text: string, name: string) => text.replace(/\.([a-zA-Z_][\w-]*)/g, `.${name}-$1`);
const css = prefix(read("app/dashboard/_components/MediaGeneratorModal.module.css"), "modal") + prefix(read("app/dashboard/_components/MediaGenerator.module.css"), "generator") + prefix(read("app/dashboard/_components/MediaGenerationCreationWorkspace.module.css"), "editor") + prefix(read("app/dashboard/_components/MediaResultViewer.module.css"), "viewer");
const html = `<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;background:#08122d;color:white;font:14px Arial}${css}</style></head><body><div id="root"></div><dialog id="other"><input aria-label="Autre dialogue"></dialog></body></html>`;
type FixtureWindow = Window & { studioFixture: { start(kind?: string): void; progress(): void; complete(kind?: string, id?: string, account?: string, finishingUnavailable?: boolean): void; avatar(actual?: number | null, estimate?: number | null, engine?: string): void; save(): void; switchAccount(account: string): void; reset(): void }; revealCalls: ScrollIntoViewOptions[]; activeAccount: string; networkCalls: number };

const nativeSources = {
  "@/lib/elementStyleLock": compile(read("lib/elementStyleLock.ts")),
  "@/lib/mediaGenerationReferenceClient": compile(read("lib/mediaGenerationReferenceClient.ts")),
  "@/lib/inrStudioWorkingDraft": compile(read("lib/inrStudioWorkingDraft.ts")),
  ...modules,
  studio: compile(read("app/dashboard/generer-media/MediaGeneratorStudioClient.tsx")),
  "@/lib/studioVideoRetouchPersistence": compile(read("lib/studioVideoRetouchPersistence.ts")),
  "@/app/dashboard/_components/MediaGeneratorModal": compile(read("app/dashboard/_components/MediaGeneratorModal.tsx")),
  "./MediaFreeGenerator": compile(read("app/dashboard/_components/MediaFreeGenerator.tsx")),
  "./MediaBusinessDnaHelp": compile(read("app/dashboard/_components/MediaBusinessDnaHelp.tsx")),
  "./MediaGenerationWarning": compile(read("app/dashboard/_components/MediaGenerationWarning.tsx")),
  "./CompatiblePopover": compile(read("app/dashboard/_components/CompatiblePopover.tsx")),
  "@/lib/browserPopover": compile(read("lib/browserPopover.ts")),
  "@/lib/inrcyTooltip": compile(read("lib/inrcyTooltip.ts")),
  "./MediaModifier": compile(read("app/dashboard/_components/MediaModifier.tsx")),
  "./MediaGenerationCreationWorkspace": modules.workspace,
  "./DashboardMobileSelect": compile(read("app/dashboard/_components/DashboardMobileSelect.tsx")),
  studioMemoryFixture: compile(read("tests/helpers/studio-reference-memory-fixture.mts")),
  rawStudioReferenceMemoryClient: compile(read("lib/studioReferenceMemoryClient.ts")),
  ...Object.fromEntries(["aiMediaExactDialogue", "mediaExactDialogueEditor", "studioReferences"].map(name => ["@/lib/" + name, compile(read("lib/" + name + ".ts"))])),
  "@/lib/browserRequestTimeout": compile(read("lib/browserRequestTimeout.ts")),
  ...Object.fromEntries(["aiMediaModelCatalog", "aiMediaGenerationContracts", "aiMediaVideoSpeechBudget", "aiMediaSpokenScript", "textSegmentation", "studioInspirationImagePolicy", "aiMediaVideoTimeline", "aiMediaVideoClientOptions", "aiMediaNarrationVoices", "mediaRules", "inrStudioModalPolicy", "aiMediaCharacterVoiceClient", "aiMediaCharacterVoices", "aiMediaCharacterVoiceover", "aiMediaSoundtrackDefinitions", "mediaSoundtrackSelection", "inrAssistantStudioFormSelection", "inrAssistantStudioModifierSelection", "inrAssistantMediaUiClient", "mediaUploadPolicy"].map(name => ["@/lib/" + name, compile(read("lib/" + name + ".ts"))])),
};
const nativeFixture = `
const sources=${JSON.stringify(nativeSources)},loaded={},messages=${JSON.stringify(catalogs)};
${intlFixture}
window.activeAccount='account-a';window.revealCalls=[];window.networkCalls=0;
const noOp=()=>{},originalScroll=Element.prototype.scrollIntoView;
Element.prototype.scrollIntoView=function(options){if(this.hasAttribute('data-media-review'))window.revealCalls.push(options);return originalScroll.call(this,options)};
const preview='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect width="600" height="600" fill="#395abc"/><text x="70" y="300" fill="white" font-size="60">Résultat prêt</text><text x="65" y="370" fill="white" font-size="25">Test automatisé · média simulé</text></svg>');
const preference={imageEngine:'openai',videoEngine:'omni',videoResolution:'720p',update:noOp};
const hookBase={quota:{accountId:'account-a',creditsReady:true,credits:{remaining:697},videoMaxDurationSeconds:30},quotaLoading:false,busy:false,progress:0,result:null,status:'idle',canRecover:false,loadQuota:noOp,reset:noOp,generate(){throw Error('No paid generation allowed')},acceptDraft:async result=>result};
function useGeneration(){
 const [state,setState]=React.useState(hookBase);
 React.useLayoutEffect(()=>{
 window.studioFixture={
  start(){setState(current=>({...current,busy:true,progress:25,result:null}))},
  progress(){setState(current=>({...current,progress:75}))},
  complete(kind='image'){setState(current=>({...current,busy:false,result:{kind,format:'square',quota:hookBase.quota,draft:true,item:{id:'fixture-result',media_type:kind==='video'?'video':'image',title:'Résultat simulé',width:600,height:600,signed_url:kind==='video'?window.fixtureVideoUrl:preview}}}))},
  save(){setState(current=>({...current,result:{...current.result,draft:false}}))},
  switchAccount(account){window.activeAccount=account;window.dispatchEvent(new Event('fixture-account-change'));setState({...hookBase,quota:{...hookBase.quota,accountId:account}})},
 };
 },[setState]);
 return {...state,async acceptDraft(result){
  window.saveCalls=(window.saveCalls||0)+1;
  const accepted={...result,draft:false};
  setState(current=>({...current,result:accepted}));
  return accepted;
 }};
}
function require(name){
 if(name.endsWith('usePaidMediaAction'))return {__esModule:true,default:()=>({paidActionsLocked:false,subscriptionLabel:'Mon abonnement',openSubscription:()=>{throw Error('Subscribed fixture must not open subscription')}})};
 if(name.endsWith('useInrAssistantLocalInterface'))name='localInterface';
 if(name.endsWith('useInrAssistantLocalClose'))name='localClose';
 if(name.endsWith('.css')){const prefix=name.includes('MediaGenerationWarning')?'warning-':name.includes('MobileSelect')?'select-':name.includes('Modal')?'modal-':name.includes('CreationWorkspace')?'editor-':name.includes('ResultViewer')?'viewer-':name.includes('FreeGenerator')?'free-':name.includes('Modifier')?'modifier-':name.includes('Studio')?'studio-':'generator-';return {__esModule:true,default:new Proxy({},{get:(_,key)=>prefix+String(key)})};}
 if(name.startsWith('./')&&sources['@/lib/'+name.slice(2).replace(/\\.ts$/,'')])return require('@/lib/'+name.slice(2).replace(/\\.ts$/,''));
 if(name==='next-intl')return {useLocale:()=> 'fr-FR',useTranslations:translate};
 if(name==='next/image')return {__esModule:true,default:({fill,unoptimized,...props})=>React.createElement('img',props)};
 if(name==='next/navigation')return {usePathname:()=>location.pathname,useRouter:()=>({replace:url=>(window.fixtureNavigations??=[]).push(url),push:noOp}),useSearchParams:()=>new URLSearchParams(location.search)};
 if(name.endsWith('DashboardViewerAccessProvider'))return {useDashboardViewerAccess:()=>({actorUserId:'actor-a',activeAccountId:window.activeAccount})};
 if(name==='@/lib/browserAccountCache')return {getActiveBrowserUserId:()=>window.activeAccount};
 if(name==='@/lib/multicompte/constants')return {ACTIVE_INRCY_ACCOUNT_EVENT:'fixture-account-change'};
 if(name==='@/lib/inrStudioNavigation')return {readInrStudioHandoff:()=>null,getInrStudioOriginLabel:()=>null};
 if(name==='@/lib/inrAssistantStudioHandoff')return {INR_ASSISTANT_STUDIO_DRAFT_EVENT:'fixture-draft',readInrAssistantStudioDraft:()=>null};
 if(name==='@/app/dashboard/_hooks/useMediaGeneration')return {__esModule:true,default:useGeneration,discardMediaGenerationDraft:async()=>{},MediaGenerationAccountChangedError:Error,MediaGenerationCancelledError:Error};
 if(name==='../_hooks/useMediaEnginePreference')return {__esModule:true,default:()=>preference};
 if(name==='../_hooks/useMediaCreditQuote')return {__esModule:true,default:()=>({ready:true,insufficient:false,quote:{totalCredits:7},authorization:{}})};
 if(name==='./MediaEngineCreditControls')return {__esModule:true,default:()=>null,isMediaVideoReferenceCompatible:()=>true,MediaCreditQuoteSummary:()=>null,MediaRecoveredCreditSummary:()=>null,MediaGenerationActions:props=>props.children};
 if(name==='@/lib/aiMediaModelRecommendation')return {recommendAiMediaModel:()=>null};
 if(name==='../../lib/studioReferenceMemoryClient.ts')return require('rawStudioReferenceMemoryClient');
 if(name==='@/lib/studioReferenceMemoryClient')return require('studioMemoryFixture').studioReferenceMemoryFixture;
 if(name==='@/lib/mediaLibraryUploadClient')return require('studioMemoryFixture').studioReferenceLibraryUploadFixture;
 if(name==='./MediaGenerator')return {prepareMediaGenerationImageReference:async()=>{throw Error('No reference preparation expected')}};
 if(name==='@/lib/universalMediaUploadClient')return {uploadUniversalMediaFile:async()=>{throw Error('No upload allowed in the Studio fixture')}};
 if(['next/link','./DashboardAssistantTrigger','./MediaRetoucher','./MediaVideoRetoucher','./MediaLibraryPickerModal','@/app/dashboard/_components/MediaLibraryPickerModal','./MediaSubjectVoiceButton','./MediaPromptHelp','./MediaQuotaSummary','./MediaCharacterVoiceInput','./StudioMusicLibrary','./StudioVoicePool','./StudioExactDialogueEditor'].includes(name))return {__esModule:true,default:()=>null};
 if(['@/lib/imageOverlay','@/lib/imageInteractions','@/lib/mediaLibraryUploadClient','@/lib/mediaRetoucherRenderClient','@/lib/boosterVideoTransformClient','@/app/dashboard/booster/publier/publishModal.shared','@/lib/mediaImageEditMasterClient'].includes(name))return {};
 if(loaded[name])return loaded[name].exports;
 if(!sources[name])throw Error('Unexpected native Studio fixture dependency '+name);
 const record=loaded[name]={exports:{}};new Function('require','module','exports',sources[name])(require,record,record.exports);return record.exports;
}
window.fetch=async()=>{window.networkCalls++;throw Error('No API request allowed')};
const React=require('react');
require('react-dom/client').createRoot(document.getElementById('root')).render(React.createElement(require('studio').default));
`;
const nativeCss = css + prefix(read("app/dashboard/_components/MediaFreeGenerator.module.css"), "free") + prefix(read("app/dashboard/_components/MediaModifier.module.css"), "modifier") + prefix(read("app/dashboard/generer-media/mediaGeneratorStudio.module.css"), "studio") + prefix(read("app/dashboard/_components/DashboardMobileSelect.module.css"), "select") + prefix(read("app/dashboard/_components/MediaGenerationWarning.module.css"), "warning");
async function mountNative(page: Page, kind: string) {
  page.setDefaultTimeout(5000);
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => route.request().resourceType() === "document" ? route.fulfill({ contentType: "text/html", body: `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;background:#08122d;color:white;font:14px Arial}${nativeCss}</style></head><body><div id="root"></div></body></html>` }) : route.abort());
  await page.goto(`https://fixture.invalid/dashboard/generer-media${kind === "modify" ? "?studio_tab=modify" : ""}`);
  await page.addScriptTag({ content: nativeFixture });
  await page.locator('[data-inrcy-tool-dialog]').waitFor().catch(error => { throw new Error(`${String(error)}\nNative Studio render errors: ${errors.join("\n")}`, { cause: error }); });
  if (kind === "video") await page.getByRole("radio", { name: "Vidéo", exact: true }).click();
  await page.locator(kind === "modify" ? '.modifier-workspace' : `.free-workspace[data-media-kind="${kind}"]`).waitFor();
  assert.deepEqual(errors, []); return errors;
}
async function swipe(page: Page, fromY: number, toY: number) {
  const cdp = await page.context().newCDPSession(page);
  const x = page.viewportSize()!.width / 2;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: fromY }] });
  for (let step = 1; step <= 12; step++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: fromY + (toY - fromY) * step / 12 }] });
    await page.waitForTimeout(20);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(180); await cdp.detach();
}

test("standalone Studio saves from the real controls and only opens the library on explicit request", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const kind of ["image", "video", "modify"]) {
      const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
      const errors = await mountNative(page, kind);
      const prompt = page.locator("textarea:visible").first();
      const brief = "Une création à reprendre après enregistrement";
      if (kind !== "modify") await prompt.fill(brief);
      await page.evaluate(kind => (window as unknown as FixtureWindow).studioFixture.complete(kind), kind);
      await page.getByRole("button", { name: catalogs.media.ai_generator_open_library, exact: true }).click();
      const saved = page.getByRole("button", { name: catalogs.media.ai_generator_saved_to_library });
      await saved.waitFor();
      assert.equal(await saved.isDisabled(), true);
      assert.ok(await page.locator("[data-media-preview]").isVisible());
      assert.equal(await page.locator("[data-media-reset]").isEnabled(), true);
      if (kind !== "modify") assert.equal(await prompt.inputValue(), brief);
      const receipts = () => page.evaluate(() => {
        const state = window as Window & { fixtureNavigations?: string[]; saveCalls?: number };
        return { calls: state.saveCalls, destinations: state.fixtureNavigations ?? [] };
      });
      assert.deepEqual(await receipts(), { calls: 1, destinations: [] });
      if (kind !== "modify") {
        await page.getByRole("button", { name: catalogs.media.mediatheque_inrcy_a885e19e }).click();
        const review = page.getByRole("alertdialog", { name: catalogs.media.ai_studio_working_exit_title });
        await review.getByRole("button", { name: catalogs.media.ai_studio_working_exit_leave }).click();
        await page.waitForFunction(() => Boolean((window as Window & { fixtureNavigations?: string[] }).fixtureNavigations?.length));
        assert.deepEqual(await receipts(), { calls: 1, destinations: ["/dashboard/mediatheque"] });
        await mountNative(page, kind);
        assert.equal(await prompt.inputValue(), brief);
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});

test("Studio Back closes the inspiration picker first and confirms any exit with an imported image", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const errors = await mountNative(page, "image");
    const studio = page.getByRole("dialog", { name: "Générer un média" });
    const inspiration = studio.getByRole("button", { name: "Inspiration", exact: true });
    const picker = page.getByRole("dialog", { name: "Ajouter une inspiration" });
    const confirmation = page.getByRole("alertdialog", { name: "Quitter iNrStudio ?" });
    await page.waitForFunction(() => Boolean(history.state?.__inrcyStudioGuard));

    await inspiration.click();
    await picker.waitFor();
    await page.evaluate(() => history.back());
    await picker.waitFor({ state: "hidden" });
    assert.equal(await studio.isVisible(), true);
    assert.equal(await confirmation.count(), 0);

    await inspiration.click();
    const chooserReady = page.waitForEvent("filechooser");
    await picker.locator('input[type="file"]').click();
    const chooser = await chooserReady;
    await chooser.setFiles({
      name: "inspiration.png",
      mimeType: "image/png",
      buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64"),
    });
    const thumbnail = page.locator('[data-media-reference-thumbnails] [role="listitem"]');
    await thumbnail.waitFor();
    await page.evaluate(() => history.back());
    await confirmation.waitFor();
    assert.equal(new URL(page.url()).pathname, "/dashboard/generer-media");
    await confirmation.getByRole("button", { name: "Continuer l’édition", exact: true }).click();
    assert.equal(await thumbnail.count(), 1);

    const prompt = studio.getByRole("textbox", { name: "Votre demande" });
    await prompt.fill("Une affiche avec mon image d’inspiration.");
    await studio.getByRole("button", { name: "Fermer", exact: true }).click();
    await confirmation.getByRole("button", { name: "Continuer l’édition", exact: true }).click();
    assert.equal(await prompt.inputValue(), "Une affiche avec mon image d’inspiration.");
    assert.equal(await thumbnail.count(), 1);

    await studio.getByRole("button", { name: "Fermer", exact: true }).click();
    await confirmation.getByRole("button", { name: "Quitter iNrStudio", exact: true }).click();
    await page.waitForFunction(() => Boolean((window as Window & { fixtureNavigations?: string[] }).fixtureNavigations?.length));
    assert.deepEqual(await page.evaluate(() => (window as Window & { fixtureNavigations?: string[] }).fixtureNavigations), ["/dashboard"]);

    // Reopen on the same browser. The composed draft includes the image data,
    // so reload cannot leave behind a thumbnail pointing at an expired URL.
    page.once("dialog", dialog => { void dialog.accept(); });
    await page.reload();
    await page.addScriptTag({ content: nativeFixture });
    await thumbnail.waitFor();
    assert.equal(await prompt.inputValue(), "Une affiche avec mon image d’inspiration.");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test("Studio criteria keep natural heights and optional DNA help works without Popover support", { timeout: 90000 }, async t => {
  for (const engine of [chromium, ...(process.env.INRCY_STUDIO_WEBKIT === "1" ? [webkit] : [])]) {
    const browser = await engine.launch({ headless: true });
    try {
      for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 780 }, { width: 390, height: 844 }]) {
        const page = await browser.newPage({ viewport });
        await page.addInitScript(() => {
          Object.defineProperty(HTMLElement.prototype, "showPopover", { configurable: true, value: undefined });
          Object.defineProperty(HTMLElement.prototype, "hidePopover", { configurable: true, value: undefined });
          const stripPopover = () => document.querySelectorAll('[popover]').forEach(element => element.removeAttribute('popover'));
          new MutationObserver(stripPopover).observe(document, { childList: true, subtree: true });
        });
        const errors = await mountNative(page, "image");
        assert.equal(await page.locator('[data-business-dna-info]').count(), 0, "Help must not exist at opening on engines that ignore popover");
        await page.evaluate(() => new Promise<void>((resolve, reject) => {
          let frames = 0;
          const inspect = () => {
            if (document.querySelector('[data-business-dna-info]')) { reject(Error('DNA help flashed during Studio startup')); return; }
            if (++frames === 8) resolve(); else requestAnimationFrame(inspect);
          };
          requestAnimationFrame(inspect);
        }));
        const prompt = page.locator('.free-promptContainer textarea');
        await prompt.fill("Mon prompt professionnel doit rester intact.");
        const dna = page.getByRole('checkbox', { name: 'Utiliser mon ADN', exact: true });
        await dna.check();
        const info = page.getByRole('button', { name: 'Comment fonctionne mon ADN ?', exact: true });
        await info.click();
        const dialog = page.locator('dialog[data-business-dna-info][open]');
        await dialog.waitFor();
        const bounds = await dialog.boundingBox(); assert.ok(bounds);
        assert.ok(bounds.height < viewport.height - 20 && bounds.width <= viewport.width - 20);
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'detached' });
        assert.equal(await page.locator('[data-inrcy-tool-dialog]').count(), 1, "Escape must keep Studio open");
        assert.equal(await info.evaluate(element => element === document.activeElement), true);
        assert.equal(await prompt.inputValue(), "Mon prompt professionnel doit rester intact.");
        assert.equal(await dna.isChecked(), true);
        await info.click();
        await dialog.getByRole('button', { name: 'Fermer les informations sur l’ADN' }).click();
        await dialog.waitFor({ state: 'detached' });
        assert.equal(await page.getByRole('tab', { name: 'Critères', exact: true }).count(), 0, "The native free editor uses one panel");
        assert.equal(await page.locator('.editor-mobileSettingsNavigation').count(), 0);
        await page.evaluate(() => new Promise<void>((resolve, reject) => {
          let frames = 0;
          const inspect = () => {
            const format = document.querySelector('select[id$="-media-format"]')?.getBoundingClientRect();
            const formatRow = document.querySelector('[data-media-footer-format]')?.getBoundingClientRect();
            const references = document.querySelector('.free-referenceAddControl')?.getBoundingClientRect();
            const launchers = [...document.querySelectorAll('[data-media-role-add]')].map(element => element.getBoundingClientRect());
            if (!format || format.height > 100 || !formatRow || !references || launchers.length !== 4 || launchers.some(launcher => launcher.height > 150) || references.bottom > formatRow.top) { reject(Error('Criteria stretched or overlapped the footer during their first frames')); return; }
            if (++frames === 8) resolve(); else requestAnimationFrame(inspect);
          };
          requestAnimationFrame(inspect);
        }));
        const format = page.locator('select[id$="-media-format"]');
        assert.deepEqual(await format.locator('option').evaluateAll(elements => elements.map(element => (element as HTMLOptionElement).value)), ["square", "portrait", "story", "landscape"]);
        const formatBounds = await format.boundingBox(); assert.ok(formatBounds);
        assert.ok(formatBounds.height >= 30 && formatBounds.height < 100, "The native format selector keeps its natural height");
        const launchers = await page.locator('[data-media-role-add]').evaluateAll(elements => elements.map(element => {
          const bounds=element.getBoundingClientRect();return { top:bounds.top,bottom:bounds.bottom,height:bounds.height };
        }));
        assert.equal(launchers.length, 4);
        assert.ok(launchers.every(launcher => launcher.height > 35 && launcher.height < 150), "Role buttons cannot stretch over the settings pane");
        const formatRow = await page.locator('[data-media-footer-format]').boundingBox(); assert.ok(formatRow);
        const references = await page.locator('.free-referenceAddControl').boundingBox(); assert.ok(references);
        assert.ok(references.y + references.height <= formatRow.y, "The footer Format selector follows reference controls without overlap");
        await format.selectOption("landscape");
        assert.equal(await format.inputValue(), "landscape");
        assert.equal(await prompt.inputValue(), "Mon prompt professionnel doit rester intact.");
        assert.equal(await dna.isChecked(), true);
        await page.evaluate(() => (window as unknown as FixtureWindow).studioFixture.start());
        await page.locator('[data-media-creation-stage="progress"]').waitFor();
        assert.equal(await prompt.isDisabled(), true);
        assert.equal(await format.isDisabled(), true);
        assert.equal(await dna.isDisabled(), true);
        assert.equal(await page.locator('[data-media-role-add]:disabled').count(), 4, "A real in-flight operation locks every reference launcher");
        assert.equal(await page.evaluate(() => (window as unknown as { networkCalls:number }).networkCalls), 0);
        assert.deepEqual(errors, []);
        t.diagnostic(JSON.stringify({ engine:engine.name(), viewport, format: formatBounds, launchers }));
        await page.close();
      }
    } finally { await browser.close(); }
  }
});

test("native Studio image/video/Modifier remain touch scrollable after completion, save and expanded preview", async t => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const kind of ["image", "video", "modify"]) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
      const errors = await mountNative(page, kind);
      await page.evaluate(() => (window as unknown as FixtureWindow).studioFixture.start());
      await page.locator('[data-media-creation-stage="progress"]').waitFor();
      const scroller = page.locator('.modal-dialog');
      await scroller.evaluate(element => element.scrollTop = element.scrollHeight);
      const bottomBefore = await scroller.evaluate(element => element.scrollTop);
      assert.ok(bottomBefore > 100, "The native responsive form must have a real scroll range");
      const evidenceDirectory = process.env.INRCY_STUDIO_RESULT_EVIDENCE_DIR;
      if (kind === 'image' && evidenceDirectory) { mkdirSync(evidenceDirectory, { recursive: true }); await page.screenshot({ path: path.join(evidenceDirectory, 'inrstudio-mobile-avant-resultat-2026-10-28.png') }); }
      if (kind === 'video') await page.evaluate(async () => {
        const canvas = document.createElement('canvas'); canvas.width = 600; canvas.height = 600;
        const context = canvas.getContext('2d')!; context.fillStyle = '#395abc'; context.fillRect(0, 0, 600, 600);
        context.fillStyle = '#fff'; context.font = '40px sans-serif'; context.fillText('Vidéo simulée', 70, 300);
        const stream = canvas.captureStream(10), recorder = new MediaRecorder(stream, { mimeType: 'video/webm' }), chunks: Blob[] = [];
        recorder.ondataavailable = event => chunks.push(event.data);
        const complete = new Promise<Blob>(resolve => { recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' })); });
        recorder.start();
        for (let frame = 0; frame < 8; frame++) {
          await new Promise(resolve => setTimeout(resolve, 100)); context.fillRect(20 + frame * 40, 500, 30, 30);
        }
        recorder.stop();
        (window as unknown as { fixtureVideoUrl: string }).fixtureVideoUrl = URL.createObjectURL(await complete);
        for (const track of stream.getTracks()) track.stop();
      });
      await page.evaluate(kind => (window as unknown as FixtureWindow).studioFixture.complete(kind), kind);
      await page.locator('[data-media-review]').waitFor();
      await page.waitForTimeout(100);
      if (kind === 'image' && evidenceDirectory) await page.screenshot({ path: path.join(evidenceDirectory, 'inrstudio-mobile-resultat-2026-10-28.png') });
      const before = await scroller.evaluate(element => element.scrollTop);
      const rect = await page.locator('[data-media-preview]').boundingBox(); assert.ok(rect);
      const touchY = Math.max(200, Math.min(650, rect.y + rect.height / 2));
      await swipe(page, touchY, touchY + 150);
      const afterUp = await scroller.evaluate(element => element.scrollTop);
      if (afterUp >= before - 30) t.diagnostic(JSON.stringify(await page.evaluate(y => {
        const chain = []; let target = document.elementFromPoint(innerWidth / 2, y);
        while (target) { const style = getComputedStyle(target); chain.push({ tag: target.tagName, className: target.className, overflow: style.overflowY, overscroll: style.overscrollBehaviorY, touch: style.touchAction, range: target.scrollHeight - target.clientHeight }); target = target.parentElement; }
        return { y, chain };
      }, touchY)));
      assert.ok(afterUp < before - 30, `${kind}: touching the result must scroll toward the top (${before} -> ${afterUp})`);
      await swipe(page, 650, 250);
      const afterDown = await scroller.evaluate(element => element.scrollTop);
      assert.ok(afterDown > afterUp + 30, `${kind}: the pro can scroll back down (${afterUp} -> ${afterDown})`);
      const heightBeforeSave = await scroller.evaluate(element => element.scrollHeight);
      await page.evaluate(() => { (window as unknown as FixtureWindow).studioFixture.save(); (window as unknown as FixtureWindow).studioFixture.progress(); });
      await page.waitForTimeout(80);
      assert.ok(await scroller.evaluate((element, before) => Math.abs(element.scrollTop - before.top) <= Math.abs(element.scrollHeight - before.height) + 1, { top: afterDown, height: heightBeforeSave }), "a save preserves the scroll anchor within the natural change in content height");
      const eye = page.getByRole('button', { name: 'Agrandir le média' }); await eye.click();
      const enlarged = page.locator('dialog[open]'); await enlarged.waitFor();
      assert.deepEqual(await enlarged.boundingBox(), { x: 0, y: 0, width: 390, height: 844 });
      const returnScroll = await scroller.evaluate(element => element.scrollTop);
      if (kind !== 'video') {
        const canvas = page.locator('[data-media-expanded-canvas]');
        const width = (await canvas.boundingBox())!.width;
        await page.getByRole('button', { name: catalogs.media.viewer_zoom_in, exact: true }).click();
        assert.ok((await canvas.boundingBox())!.width > width * 1.4);
        await swipe(page, 550, 300);
        assert.ok(await page.locator('[data-media-expanded-viewport]').evaluate(element => element.scrollTop) > 30, 'The enlarged image can be panned');
        await page.getByRole('button', { name: catalogs.media.viewer_zoom_reset, exact: true }).click();
        assert.equal((await canvas.boundingBox())!.width, width);
      } else {
        assert.equal(await enlarged.locator('video').getAttribute('controls'), '');
        assert.equal(await enlarged.locator('video').getAttribute('autoplay'), null);
        await enlarged.locator('video').evaluate(async element => { const video = element as HTMLVideoElement; await video.play(); });
        assert.equal(await enlarged.locator('video').evaluate(element => (element as HTMLVideoElement).videoWidth), 600);
        await enlarged.getByRole('button', { name: 'Fermer', exact: true }).focus();
        for (let control = 0; control < 2; control++) {
          await page.keyboard.press('Tab');
          assert.equal(await enlarged.locator('video').evaluate(element => element === document.activeElement), true, 'Tab must visit successive native video controls before returning to Close');
        }
      }
      if (kind === 'image' && evidenceDirectory) { mkdirSync(evidenceDirectory, { recursive: true }); await page.screenshot({ path: path.join(evidenceDirectory, 'inrstudio-mobile-apercu-agrandi-2026-10-28.png') }); }
      await enlarged.getByRole('button', { name: 'Fermer', exact: true }).click();
      await enlarged.waitFor({ state: 'detached' });
      assert.equal(await scroller.evaluate(element => element.scrollTop), returnScroll);
      assert.equal(await eye.evaluate(element => element === document.activeElement), true);
      await swipe(page, 400, 650);
      assert.ok(await scroller.evaluate(element => element.scrollTop) < returnScroll - 30, 'Closing the enlarged preview keeps Studio scrollable');
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).revealCalls.length), 1);
      await eye.click(); await enlarged.waitFor();
      await enlarged.getByRole('button', { name: 'Fermer', exact: true }).focus();
      for (let count = 0; count < 7; count++) {
        await page.keyboard.press('Tab');
        assert.equal(await enlarged.evaluate(element => element.contains(document.activeElement)), true, 'Tab stays in the enlarged viewer');
      }
      const beforeEscape = await scroller.evaluate(element => element.scrollTop);
      await page.keyboard.press('Escape'); await enlarged.waitFor({ state: 'detached' });
      assert.equal(await page.locator('[data-inrcy-tool-dialog]').count(), 1, 'Escape closes only the viewer');
      assert.equal(await page.locator('[role="alertdialog"]').count(), 0, 'Escape must not ask to discard the Studio draft');
      assert.equal(await scroller.evaluate(element => element.scrollTop), beforeEscape);
      assert.equal(await eye.evaluate(element => element === document.activeElement), true);
      await eye.click(); await enlarged.waitFor();
      await page.evaluate(() => (window as unknown as FixtureWindow).studioFixture.switchAccount('account-b'));
      await enlarged.waitFor({ state: 'detached' });
      assert.equal(await page.locator('[data-media-review]').count(), 0, 'The previous account preview disappears');
      assert.deepEqual(errors, []);
      assert.equal(await page.evaluate(() => (window as unknown as Window & { networkCalls: number }).networkCalls), 0);
      t.diagnostic(JSON.stringify({ kind, bottomBefore, before, afterUp, afterDown }));
      await page.close();
    }
  } finally { await browser.close(); }
});

async function mount(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => route.request().resourceType() === "document" ? route.fulfill({ contentType: "text/html", body: html }) : route.abort());
  await page.goto("https://studio.invalid/dashboard/generer-media"); await page.addScriptTag({ content: fixture });
  await page.waitForFunction(() => Boolean((window as unknown as FixtureWindow).studioFixture));
  return errors;
}
async function atBottom(page: Page) {
  await page.locator("#bottom").evaluate(element => { element.scrollIntoView({ block: "end", behavior: "instant" }); (element as HTMLButtonElement).focus({ preventScroll: true }); });
  return page.locator(".modal-dialog").evaluate(element => element.scrollTop);
}
async function readyInView(page: Page) {
  await page.waitForFunction(() => {
    const heading = document.querySelector('[data-media-review-heading] h3');
    const header = document.querySelector('.modal-header');
    if (!heading || !header) return false;
    const bounds = heading.getBoundingClientRect(), top = header.getBoundingClientRect().bottom;
    return bounds.top >= top && bounds.bottom < innerHeight && document.activeElement === heading;
  }, undefined, { timeout: 3000 });
  await page.locator(".modal-dialog").evaluate(async element => {
    let previous = element.scrollTop, stable = 0;
    for (let frame = 0; frame < 120 && stable < 4; frame++) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      stable = Math.abs(element.scrollTop - previous) < 0.1 ? stable + 1 : 0;
      previous = element.scrollTop;
    }
  });
}

test("mobile image, video and modification completion reveals the actual preview below the fixed header once", async t => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const kind of ["image", "video", "modify"]) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      const errors = await mount(page);
      await page.evaluate(kind => (window as unknown as FixtureWindow).studioFixture.start(kind), kind);
      await page.locator('[data-media-creation-stage="progress"]').waitFor();
      const before = await atBottom(page); assert.ok(before > 500);
      const evidenceDirectory = process.env.INRCY_STUDIO_RESULT_EVIDENCE_DIR;
      if (kind === "image" && evidenceDirectory) {
        mkdirSync(evidenceDirectory, { recursive: true });
        await page.screenshot({ path: path.join(evidenceDirectory, "inrstudio-workspace-avant-resultat-2026-10-28.png") });
      }
      await page.evaluate(() => (window as unknown as FixtureWindow).studioFixture.progress());
      assert.equal(await page.locator(".modal-dialog").evaluate(element => element.scrollTop), before, "progress must not move the pro");
      await page.evaluate(kind => (window as unknown as FixtureWindow).studioFixture.complete(kind), kind);
      await readyInView(page);
      if (kind === "image" && evidenceDirectory) await page.screenshot({ path: path.join(evidenceDirectory, "inrstudio-workspace-resultat-2026-10-28.png") });
      t.diagnostic(JSON.stringify({ kind, before, after: await page.locator(".modal-dialog").evaluate(element => element.scrollTop), heading: await page.locator("[data-media-review-heading] h3").boundingBox(), preview: await page.locator("[data-media-preview]").boundingBox(), viewport: page.viewportSize() }));
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).revealCalls.length), 1);
      assert.ok(await page.locator("[data-media-preview]").evaluate(element => { const rect = element.getBoundingClientRect(); return rect.top < innerHeight && rect.bottom > 0; }));
      const bottom = await atBottom(page);
      await page.evaluate(() => { (window as unknown as FixtureWindow).studioFixture.save(); (window as unknown as FixtureWindow).studioFixture.progress(); });
      await page.waitForTimeout(80);
      assert.equal(await page.locator(".modal-dialog").evaluate(element => element.scrollTop), bottom, "saving or refreshing a completed result must not reveal it again");
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).revealCalls.length), 1);
      assert.deepEqual(errors, []); await page.close();
    }
  } finally { await browser.close(); }
});

test("reduced motion is respected and an existing result or another account cannot trigger a reveal", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    const errors = await mount(page);
    await atBottom(page);
    await page.evaluate(() => (window as unknown as FixtureWindow).studioFixture.complete());
    await page.locator("[data-media-review]").waitFor();
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).revealCalls.length), 0, "restored results do not steal focus");
    await page.evaluate(() => (window as unknown as FixtureWindow).studioFixture.start());
    await page.locator('[data-media-creation-stage="progress"]').waitFor(); await atBottom(page);
    await page.evaluate(() => (window as unknown as FixtureWindow).studioFixture.complete("image", "new-result"));
    await readyInView(page);
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).revealCalls[0].behavior), "instant");
    await page.evaluate(() => (window as unknown as FixtureWindow).studioFixture.start());
    await page.locator('[data-media-creation-stage="progress"]').waitFor(); await atBottom(page);
    await page.evaluate(() => (window as unknown as FixtureWindow).studioFixture.switchAccount("account-b"));
    const previous = await atBottom(page);
    const previousHeight = await page.locator('.modal-dialog').evaluate(element => element.scrollHeight);
    await page.evaluate(() => (window as unknown as FixtureWindow).studioFixture.complete("image", "stale-result", "account-a"));
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).revealCalls.length), 1);
    assert.ok(await page.locator('.modal-dialog').evaluate((element, before) => Math.abs(element.scrollTop - before.top) <= Math.abs(element.scrollHeight - before.height) + 1, { top: previous, height: previousHeight }), "an account change only adjusts the scroll within the natural change in content height");
    assert.equal(await page.locator('#bottom').evaluate(element => element === document.activeElement), true);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("desktop and a blocking dialog keep their current scroll and focus when the preview completes", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const desktop of [true, false]) {
      const page = await browser.newPage({ viewport: desktop ? { width: 1440, height: 900 } : { width: 390, height: 844 } });
      const errors = await mount(page);
      await page.evaluate(() => (window as unknown as FixtureWindow).studioFixture.start());
      await page.locator('[data-media-creation-stage="progress"]').waitFor();
      await atBottom(page);
      if (!desktop) await page.evaluate(() => document.querySelector<HTMLDialogElement>("#other")!.showModal());
      // Opening a native modal may finish a pending scroll-anchor adjustment.
      // Measure the settled position before completing the background preview.
      const previous = await page.locator('.modal-dialog').evaluate(async element => {
        let previous = element.scrollTop, stable = 0;
        for (let frame = 0; frame < 120; frame++) {
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
          const current = element.scrollTop;
          stable = Math.abs(current - previous) < 0.1 ? stable + 1 : 0;
          previous = current;
          if (stable >= 4) return current;
        }
        throw new Error("Studio scroll did not settle before preview completion");
      });
      await page.evaluate(() => (window as unknown as FixtureWindow).studioFixture.complete());
      await page.locator('[data-media-review]').waitFor();
      await page.waitForTimeout(100);
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).revealCalls.length), 0);
      assert.equal(await page.locator(".modal-dialog").evaluate(element => element.scrollTop), previous);
      if (!desktop) assert.equal(await page.locator("#other input").evaluate(element => element === document.activeElement), true);
      else assert.equal(await page.locator("#bottom").evaluate(element => element === document.activeElement), true);
      assert.deepEqual(errors, []); await page.close();
    }
  } finally { await browser.close(); }
});

test("a browser account switch before the scheduled frame prevents a late result from stealing focus", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = await mount(page);
    await page.evaluate(() => (window as unknown as FixtureWindow).studioFixture.start());
    await page.locator('[data-media-creation-stage="progress"]').waitFor();
    const before = await atBottom(page);
    await page.evaluate(() => {
      const queued = new Map<number, FrameRequestCallback>();
      const originalRequest = window.requestAnimationFrame, originalCancel = window.cancelAnimationFrame;
      let id = 0;
      window.requestAnimationFrame = callback => { queued.set(++id, callback); return id; };
      window.cancelAnimationFrame = frame => { queued.delete(frame); };
      (window as unknown as FixtureWindow & { flushResultFrame: () => number }).flushResultFrame = () => {
        const count = queued.size;
        (window as unknown as FixtureWindow).activeAccount = "account-b";
        window.requestAnimationFrame = originalRequest; window.cancelAnimationFrame = originalCancel;
        for (const callback of queued.values()) callback(performance.now());
        return count;
      };
      (window as unknown as FixtureWindow).studioFixture.complete();
    });
    await page.waitForTimeout(80);
    assert.ok(await page.evaluate(() => (window as unknown as FixtureWindow & { flushResultFrame: () => number }).flushResultFrame()) > 0, "the result reveal must have reached its deferred frame");
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).revealCalls.length), 0);
    assert.equal(await page.locator(".modal-dialog").evaluate(element => element.scrollTop), before);
    assert.equal(await page.locator("#bottom").evaluate(element => element === document.activeElement), true);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});


test("an available provider video explains omitted finishing without blocking review on every viewport", async () => {
  const browser = await chromium.launch({headless:true});
  try {
    for (const viewport of [{width:320,height:720},{width:375,height:812},{width:768,height:1024},{width:1440,height:900}]) {
      const page=await browser.newPage({viewport});const errors=await mount(page);
      await page.evaluate(() => (window as unknown as FixtureWindow).studioFixture.complete("video","finishing-result","account-a",true));
      const notice=page.locator("[data-media-finishing-warning]");await notice.waitFor();
      assert.match(await notice.innerText(),/La vidéo est disponible/);
      assert.equal(await notice.getAttribute("role"),"status");
      const buttons=page.locator("[data-media-result-actions] button");assert.ok(await buttons.count()>0);
      assert.equal(await buttons.first().isEnabled(),true);
      const geometry=await notice.evaluate(element=>({width:element.getBoundingClientRect().width,overflow:document.documentElement.scrollWidth>innerWidth}));
      assert.ok(geometry.width>150);assert.equal(geometry.overflow,false);
      await page.evaluate(() => (window as unknown as FixtureWindow).studioFixture.complete("video","complete-result"));
      await notice.waitFor({state:"hidden"});assert.deepEqual(errors,[]);await page.close();
    }
  } finally {await browser.close();}
});

test("an Avatar preview and its expanded viewer distinguish the actual duration from the frozen launch estimate without new requests", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const viewport of [{ width: 320, height: 720 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
      const page = await browser.newPage({ viewport }); const errors = await mount(page);
      await page.evaluate(() => (window as unknown as FixtureWindow).studioFixture.avatar());
      const duration = page.locator("[data-media-result-duration]");
      await duration.waitFor({ timeout: 5000 }).catch(error => { throw new Error(`Duration preview render errors: ${errors.join("; ")}`, { cause: error }); });
      assert.equal(await duration.locator("[data-media-actual-duration]").innerText(), "Durée réelle : 8,44 s");
      assert.equal(await duration.locator("[data-media-estimated-duration]").innerText(), "Durée estimée au lancement : 15 s");
      assert.doesNotMatch(await duration.innerText(), /30 s/, "The current form duration is not the original estimate");
      const geometry = await duration.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        const preview = document.querySelector("[data-media-preview]")!.getBoundingClientRect();
        return { width: bounds.width, height: bounds.height, bottom: bounds.bottom, previewTop: preview.top, overflow: document.documentElement.scrollWidth > innerWidth };
      });
      assert.ok(geometry.width > 100); assert.ok(geometry.bottom <= geometry.previewTop); assert.equal(geometry.overflow, false);
      if (viewport.width > 760) assert.ok(geometry.height <= 18, "Both durations occupy a single compact line on larger screens");
      await page.locator('[data-media-review-heading] button[aria-haspopup="dialog"]').click();
      const viewer = page.getByRole("dialog", { name: /Résultat Avatar.*Durée réelle : 8,44 s.*Durée estimée au lancement : 15 s/ });
      await viewer.waitFor(); await viewer.getByRole("button", { name: "Fermer", exact: true }).click();
      await page.evaluate(() => (window as unknown as FixtureWindow).studioFixture.avatar(8.47, null));
      await page.waitForFunction(() => document.querySelector("[data-media-actual-duration]")?.getAttribute("data-media-actual-duration") === "8.47");
      assert.equal(await duration.locator("[data-media-actual-duration]").innerText(), "Durée réelle : 8,47 s");
      assert.equal(await duration.locator("[data-media-estimated-duration]").count(), 0, "Legacy results never fabricate a launch estimate");
      await page.evaluate(() => (window as unknown as FixtureWindow).studioFixture.avatar(null, 15));
      await duration.waitFor({ state: "hidden" });
      await page.evaluate(() => (window as unknown as FixtureWindow).studioFixture.avatar(8.47, 15, "kling"));
      await page.waitForFunction(() => document.querySelector("[data-media-review-heading]")?.textContent?.includes("Kling"));
      assert.equal(await duration.count(), 0, "Other engines keep their existing presentation");
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).networkCalls), 0);
      assert.deepEqual(errors, []); await page.close();
    }
  } finally { await browser.close(); }
});
