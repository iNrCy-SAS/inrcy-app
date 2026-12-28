import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { chromium, type Page } from "@playwright/test";
import ts from "typescript";
import { browserCatalogRuntime } from "../helpers/browser-catalog-runtime.mts";
import { catalogTranslator } from "../helpers/catalog-translator.mts";
const mediaT = catalogTranslator("media");

const require = createRequire(import.meta.url);
const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const compile = (file: string, extra = "") => ts.transpileModule(read(file) + extra, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
} }).outputText;
const packageSource = (name: string, file: string) => readFileSync(path.join(path.dirname(require.resolve(`${name}/package.json`)), "cjs", file), "utf8");
/** Compile only dependencies reachable from the reviewed browser entrypoints.
 * No bare package/server module or path outside lib is admitted by this loader. */
function browserLibSources(entry: string, output: Record<string, string> = {}) {
  if (entry === "../app/dashboard/_hooks/useDashboardLanguage") {
    output["../app/dashboard/_hooks/useDashboardLanguage"] = compile("app/dashboard/_hooks/useDashboardLanguage.ts");
    return output;
  }
  if (entry === "../i18n/config") {
    output["../i18n/config"] = compile("i18n/config.ts");
    return output;
  }
  if (entry === "../i18n/client-locale") {
    output["../i18n/client-locale"] = compile("i18n/client-locale.ts");
    output["./config"] = compile("i18n/config.ts");
    browserLibSources("appLanguage", output);
    return output;
  }
  const normalized = path.posix.normalize(entry.replace(/\\/g, "/")).replace(/\.ts$/, "");
  assert.ok(!normalized.startsWith("../") && !path.posix.isAbsolute(normalized), normalized);
  const name = `@/lib/${normalized}`; if (output[name]) return output;
  const file = `lib/${normalized}.ts`, source = read(file), compiled = compile(file);
  output[name] = compiled; output[`./${normalized}.ts`] = compiled;
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true);
  const add = (specifier: string) => {
    if (specifier.startsWith("@/lib/")) browserLibSources(specifier.slice(6), output);
    else if (specifier.startsWith("./") || specifier.startsWith("../")) browserLibSources(path.posix.join(path.posix.dirname(normalized), specifier), output);
  };
  for (const node of ast.statements) {
    if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly && ts.isStringLiteral(node.moduleSpecifier)) add(node.moduleSpecifier.text);
    if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) add(node.moduleSpecifier.text);
  }
  const visit = (node: ts.Node) => { if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) add(node.arguments[0].text); ts.forEachChild(node, visit); }; visit(ast);
  return output;
}
const sources = {
  "@/lib/elementStyleLock": compile("lib/elementStyleLock.ts"),
  "@/lib/aiMediaImageLogoPolicy": compile("lib/aiMediaImageLogoPolicy.ts"),
  "@/lib/aiMediaHeygenRoute": compile("lib/aiMediaHeygenRoute.ts"),
  "@/lib/browserModalDialog": compile("lib/browserModalDialog.ts"),
  "@/lib/browserRequestTimeout": compile("lib/browserRequestTimeout.ts"),
  react: packageSource("react", "react.production.js"),
  "react/jsx-runtime": packageSource("react", "react-jsx-runtime.production.js"),
  "react-dom": packageSource("react-dom", "react-dom.production.js"),
  "react-dom/client": packageSource("react-dom", "react-dom-client.production.js"),
  scheduler: packageSource("scheduler", "scheduler.production.js"),
  session: compile("app/dashboard/_components/DashboardAssistantProvider.tsx", "\nexport { AssistantSession as TestSession };"),
  "./DashboardAssistantSession": compile("app/dashboard/_components/DashboardAssistantSession.tsx"),
  "./dashboardAssistantSessionState": compile("app/dashboard/_components/dashboardAssistantSessionState.ts"),
  "../_hooks/useAssistantDialogViewport": compile("app/dashboard/_hooks/useAssistantDialogViewport.ts"),
  "../_hooks/useInrAssistantCookieOptions": compile("app/dashboard/_hooks/useInrAssistantCookieOptions.ts"),
  "../_hooks/useInrAssistantNativeChannelLinks": compile("app/dashboard/_hooks/useInrAssistantNativeChannelLinks.ts"),
  "./useInrAssistantLocalInterface": compile("app/dashboard/_hooks/useInrAssistantLocalInterface.ts"),
  "./dashboardAssistantCopy": compile("app/dashboard/_components/dashboardAssistantCopy.ts"),
  "./dashboardAssistantErrorCopy": compile("app/dashboard/_components/dashboardAssistantErrorCopy.ts"),
  "./dashboardAssistantAttachmentCopy": compile("app/dashboard/_components/dashboardAssistantAttachmentCopy.ts"),
  "./dashboardAssistantTaskCopy": compile("app/dashboard/_components/dashboardAssistantTaskCopy.ts"),
  "./DashboardAssistantScreenContext": compile("app/dashboard/_components/DashboardAssistantScreenContext.tsx"),
  "./DashboardAssistantCommandContext": compile("app/dashboard/_components/DashboardAssistantCommandContext.tsx"),
  "./mediaLibraryAudio.ts": compile("lib/mediaLibraryAudio.ts"),
  "./inrAssistantMediaUiCommands.ts": compile("lib/inrAssistantMediaUiCommands.ts"),
  "@/lib/inrAssistantUiCommands": compile("lib/inrAssistantUiCommands.ts"),
  "@/lib/inrAssistantUiActions": compile("lib/inrAssistantUiActions.ts"),
  "@/lib/inrAssistantAttachments": compile("lib/inrAssistantAttachments.ts"),
  "@/lib/inrAssistantClientContext": compile("lib/inrAssistantClientContext.ts"),
  "@/lib/inrAssistantStudioDraft": compile("lib/inrAssistantStudioDraft.ts"),
  "@/lib/inrAssistantStudioHandoff": compile("lib/inrAssistantStudioHandoff.ts"),
  "./inrAssistantNavigation.ts": compile("lib/inrAssistantNavigation.ts"),
  "./inrAssistantUiPostScreen.ts": compile("lib/inrAssistantUiPostScreen.ts"),
  "./inrAssistantActionClause.ts": compile("lib/inrAssistantActionClause.ts"),
  "./inrAssistantRequestClauses.ts": compile("lib/inrAssistantRequestClauses.ts"),
  "./inrAssistantAdsUiCommands.ts": compile("lib/inrAssistantAdsUiCommands.ts"),
  "./inrAssistantDocumentUiCommands.ts": compile("lib/inrAssistantDocumentUiCommands.ts"),
  "./inrAssistantMailLifecycle.ts": compile("lib/inrAssistantMailLifecycle.ts"),
  "./inrAssistantMailCompose.ts": compile("lib/inrAssistantMailCompose.ts"),
  "./inrAssistantMailAttachments.ts": compile("lib/inrAssistantMailAttachments.ts"),
  ...Object.assign({}, ...["inrAssistantUiCommands", "inrAssistantUiActions", "inrAssistantAttachments", "inrAssistantClientContext", "inrAssistantStudioDraft", "inrAssistantStudioHandoff", "inrAssistantAutoContinuation", "inrAssistantAccountDocuments", "inrAssistantNavigationForm", "inrAssistantMediaPreview", "inrAssistantCookieOptions", "inrAssistantNativeChannelLinks", "inrAssistantContentReport", "inrAssistantAgentSettingsNavigation"].map(entry => browserLibSources(entry))),
};
const fixture = `
${browserCatalogRuntime(["dashboard", "shell", "booster", "media", "settings"])}
window.viewportFixtureError=null;
window.addEventListener('error',event=>{window.viewportFixtureError=event.error?.message||event.message});
const sources=${JSON.stringify(sources)}, loaded={};
function require(name) {
  if(name.endsWith('.css')) return {__esModule:true,default:new Proxy({},{get:(_,key)=>String(key)})};
  if(name==='./inrAssistantStudioDraft.ts') return require('@/lib/inrAssistantStudioDraft');
  if(name==='./inrAssistantClientContext.ts') return require('@/lib/inrAssistantClientContext');
  if(name==='./inrAssistantUiCommands.ts') return require('@/lib/inrAssistantUiCommands');
  if(name==='next-intl') return fixtureIntl;
  if(name==='next/image') return {__esModule:true,default:props=>require('react').createElement('img',props)};
  if(name==='next/dynamic') return {__esModule:true,default:()=>()=>null};
  if(name==='next/navigation') return {usePathname:()=>'/dashboard',useSearchParams:()=>new URLSearchParams(),useRouter:()=>({push(){}})};
  if(name==='@/lib/browserAccountCache') return {getActiveBrowserUserId:()=> 'account-fixture'};
  if(name==='@/lib/multicompte/constants') return {ACTIVE_INRCY_ACCOUNT_EVENT:'fixture-account-change'};
  if(name==='@/lib/supabaseClient') return {};
  if(name==='@/lib/inrAssistantClientStream') return {readInrAssistantResponse(){throw Error('No chat request expected')}};
  if(name==='@/lib/inrAssistantRefresh') return {dispatchInrAssistantRefresh(){return false}};
  if(name==='@/lib/inrAssistantContextualHelp') return {getInrAssistantContextualHelp:()=>null};
  if(name.endsWith('/DashboardViewerAccessProvider')) return {useDashboardViewerAccess:()=>({actorUserId:'actor-fixture',activeAccountId:'account-fixture'})};
  if(name==='./DashboardAssistantMessageContent') return {__esModule:true,default:()=>null};
  if(name==='./DashboardUnsavedNavigationProvider') return {useDashboardUnsavedNavigation:()=>({requestNavigation:async callback=>callback()})};
  if(name.endsWith('/useAssistantFirstArrival')) return {useAssistantFirstArrival(){}};
  if(name.endsWith('/useAssistantAttachments')) return {useAssistantAttachments:()=>({attachments:[],setAttachments(){},busy:false,error:null,menuOpen:false,libraryOpen:false,inputRef:{current:null},reset(){}})};
  if(loaded[name]) return loaded[name].exports;
  if(!sources[name]) throw Error('Unexpected viewport fixture module '+name);
  const module=loaded[name]={exports:{}};
  new Function('require','module','exports',sources[name])(require,module,module.exports);
  return module.exports;
}
window.fetch=async()=>new Response(JSON.stringify({available:true,conversation:null}),{headers:{'Content-Type':'application/json'}});
const viewport=new EventTarget();
Object.assign(viewport,{width:innerWidth,height:innerHeight,offsetTop:0,offsetLeft:0,scale:1});
Object.defineProperty(window,'visualViewport',{configurable:true,value:location.search.includes('fallback')?undefined:viewport});
window.updateViewport=(bounds,event='resize')=>{Object.assign(viewport,bounds);viewport.dispatchEvent(new Event(event))};
const React=require('react');
if(typeof require('session').TestSession!=='function')throw Error('Missing native Session export '+Object.keys(require('session')).join(','));
function Fixture() {
  const [open,setOpen]=React.useState(true);
  return React.createElement(require('session').TestSession,{actorUserId:'actor-fixture',activeAccountId:'account-fixture',allowed:true,open,close:()=>setOpen(false),minimize:()=>setOpen(false),onHumanContact(){}});
}
require('react-dom/client').createRoot(document.getElementById('root')).render(React.createElement(Fixture));
`;
const css = read("app/dashboard/_components/DashboardAssistantProvider.module.css");
const studioSources = {
  ...sources,
  ...browserLibSources("userFacingErrors"),
  ...browserLibSources("aiMediaGenerationPublicErrorI18n"),
  studio: compile("app/dashboard/generer-media/MediaGeneratorStudioClient.tsx"),
  "@/lib/inrStudioWorkingDraft": compile("lib/inrStudioWorkingDraft.ts"),
  "@/app/dashboard/_components/MediaGeneratorModal": compile("app/dashboard/_components/MediaGeneratorModal.tsx"),
  "./MediaFreeGenerator": compile("app/dashboard/_components/MediaFreeGenerator.tsx"),
  "./MediaBusinessDnaHelp": compile("app/dashboard/_components/MediaBusinessDnaHelp.tsx"),
  "./MediaGenerationWarning": compile("app/dashboard/_components/MediaGenerationWarning.tsx"),
  "./CompatiblePopover": compile("app/dashboard/_components/CompatiblePopover.tsx"),
  ...browserLibSources("browserPopover"),
  ...browserLibSources("inrcyTooltip"),
  studioMemoryFixture: compile("tests/helpers/studio-reference-memory-fixture.mts"),
  rawStudioReferenceMemoryClient: compile("lib/studioReferenceMemoryClient.ts"),
  ...browserLibSources("aiMediaExactDialogue"),
  ...browserLibSources("aiMediaCharacterVoiceover"),
  ...browserLibSources("mediaExactDialogueEditor"),
  ...browserLibSources("studioReferences"),
  ...Object.fromEntries(["studioVideoRetouchPersistence", "aiMediaModelCatalog", "aiMediaGenerationContracts", "aiMediaVideoSpeechBudget", "aiMediaSpokenScript", "textSegmentation", "studioInspirationImagePolicy", "aiMediaVideoTimeline", "aiMediaVideoClientOptions", "aiMediaNarrationVoices", "mediaRules", "inrStudioModalPolicy", "aiMediaCharacterVoiceClient", "aiMediaCharacterVoices", "aiMediaSoundtrackDefinitions", "mediaSoundtrackSelection", "inrAssistantStudioFormSelection"].map(name => ["@/lib/" + name, compile("lib/" + name + ".ts")])),
};
const studioFixture = `
${browserCatalogRuntime(["dashboard", "shell", "booster", "media", "settings"])}
const sources=${JSON.stringify(studioSources)}, loaded={};
window.fixtureAccount='account-fixture';window.generationCalls=0;window.networkCalls=0;window.transferResult=null;
const hook={quota:{accountId:'account-fixture',creditsReady:true,credits:{remaining:697},videoMaxDurationSeconds:30},quotaLoading:false,canRecover:false,recoveryContext:null,result:null,busy:false,progress:0,loadQuota(){},reset(){},generate(){window.generationCalls++;throw Error('A free prompt transfer must not generate')}};
const preference={imageEngine:'recraft',videoEngine:'omni',videoResolution:'720p',update(){}};
const quote={ready:true,insufficient:false,quote:{totalCredits:4},authorization:{}};
function require(name){
 if(name.endsWith('useInrAssistantLocalInterface'))return {useInrAssistantLocalInterface(){}};
 if(name.endsWith('useInrAssistantLocalClose'))return {useInrAssistantLocalClose(){}};
 if(name==='./DashboardUnsavedNavigationProvider')return {useDashboardUnsavedNavigation:()=>({registerGuard:()=>()=>{}})};
 if(name.endsWith('.css'))return {__esModule:true,default:new Proxy({},{get:(_,key)=>(name.includes('MediaGenerationWarning')?'warning-':'')+String(key)})};
 if(name.startsWith('./')&&sources['@/lib/'+name.slice(2).replace(/\\.ts$/,'')])return require('@/lib/'+name.slice(2).replace(/\\.ts$/,''));
 if(name==='./inrAssistantStudioDraft.ts')return require('@/lib/inrAssistantStudioDraft');
 if(name==='next/navigation')return {usePathname:()=>'/dashboard/generer-media',useSearchParams:()=>new URLSearchParams(location.search),useRouter:()=>({replace(){},push(){}})};
 if(name==='next-intl')return fixtureIntl;
 if(name==='@/app/dashboard/_components/DashboardViewerAccessProvider')return {useDashboardViewerAccess:()=>({actorUserId:'actor-fixture',activeAccountId:window.fixtureAccount,paidActionsLocked:false})};
 if(name==='@/lib/browserAccountCache')return {getActiveBrowserUserId:()=>window.fixtureAccount};
 if(name==='@/lib/inrStudioNavigation')return {readInrStudioHandoff:()=>null,getInrStudioOriginLabel:()=>null};
 if(name==='@/lib/multicompte/constants')return {ACTIVE_INRCY_ACCOUNT_EVENT:'fixture-account-change'};
 if(name==='@/app/dashboard/_hooks/useMediaGeneration')return {__esModule:true,default:()=>hook,discardMediaGenerationDraft:async()=>{},MediaGenerationAccountChangedError:Error,MediaGenerationCancelledError:Error};
 if(name==='../_hooks/usePaidMediaAction')return {__esModule:true,default:()=>({paidActionsLocked:false,subscriptionLabel:'Subscription',subscriptionMessage:'Subscription required',openSubscription(){}})};
 if(name==='../_hooks/useMediaEnginePreference')return {__esModule:true,default:()=>preference};
 if(name==='../_hooks/useMediaCreditQuote')return {__esModule:true,default:()=>quote};
 if(name==='./MediaGenerationCreationWorkspace')return {__esModule:true,default:()=>null,MediaGenerationSettingsTabs:()=>null};
 if(name==='./MediaEngineCreditControls')return {__esModule:true,default:()=>null,isMediaVideoReferenceCompatible:()=>true,MediaCreditQuoteSummary:()=>null,MediaRecoveredCreditSummary:()=>null,MediaGenerationActions:()=>null};
 if(name==='@/lib/aiMediaModelRecommendation')return {recommendAiMediaModel:()=>null};
 if(name==='../../lib/studioReferenceMemoryClient.ts')return require('rawStudioReferenceMemoryClient');
 if(name==='@/lib/studioReferenceMemoryClient')return require('studioMemoryFixture').studioReferenceMemoryFixture;
 if(name==='@/lib/mediaLibraryUploadClient')return require('studioMemoryFixture').studioReferenceLibraryUploadFixture;
 if(['next/link','./DashboardAssistantTrigger','./DashboardMobileSelect','./MediaModifier','./MediaRetoucher','./MediaVideoRetoucher','./MediaLibraryPickerModal','./MediaSubjectVoiceButton','./MediaPromptHelp','./MediaQuotaSummary','./MediaCharacterVoiceInput','./StudioMusicLibrary','./StudioVoicePool','./StudioExactDialogueEditor'].includes(name))return {__esModule:true,default:()=>null};
 if(['@/lib/imageOverlay','@/lib/imageInteractions','@/lib/mediaLibraryUploadClient','@/lib/mediaRetoucherRenderClient','@/lib/boosterVideoTransformClient','@/app/dashboard/booster/publier/publishModal.shared','@/lib/mediaGenerationReferenceClient'].includes(name))return {};
 if(loaded[name])return loaded[name].exports;
 if(!sources[name])throw Error('Unexpected Studio fixture module '+name);
 const module=loaded[name]={exports:{}};
 try{new Function('require','module','exports',sources[name])(require,module,module.exports)}catch(error){delete loaded[name];throw error}
 return module.exports;
}
window.fetch=async()=>{window.networkCalls++;throw Error('No provider or generation request allowed')};
const React=require('react'),handoff=require('@/lib/inrAssistantStudioHandoff');
if(location.search.includes('prefillVideo')){
 const staged=handoff.stageInrAssistantStudioDraft({actorUserId:'actor-fixture',accountId:'account-fixture'},{version:1,mediaType:'video',prompt:'Vidéo préparée depuis une autre page',format:null,durationSeconds:null});
 history.replaceState(null,'','/dashboard/generer-media?assistant_draft='+staged.id);
}
window.beginTransfer=(mediaType,prompt)=>{
 const scope={actorUserId:'actor-fixture',accountId:'account-fixture'};
 const staged=handoff.stageInrAssistantStudioDraft(scope,{version:1,mediaType,prompt,format:null,durationSeconds:null});
 window.transferResult=null;
 handoff.requestInrAssistantStudioDraft(scope,staged.id).then(value=>{window.transferResult=value},error=>{window.transferResult=error.message});
};
require('react-dom/client').createRoot(document.getElementById('root')).render(React.createElement(require('studio').default));
`;
const avatar = readFileSync(new URL("../../public/agent/agent-assist-pink-v3.png", import.meta.url));
const pdfCommandFixture = `
const sources=${JSON.stringify(sources)}, loaded={};
function require(name){
 if(name==='next/navigation')return {usePathname:()=>'/dashboard/devis/new'};
 if(loaded[name])return loaded[name].exports;
 if(!sources[name])throw Error('Unexpected PDF fixture module '+name);
 const module=loaded[name]={exports:{}};new Function('require','module','exports',sources[name])(require,module,module.exports);return module.exports;
}
const React=require('react'),bridge=require('./DashboardAssistantCommandContext');
window.pdfSelection='quote-a';window.pdfCalls=0;window.pdfDeferred=false;window.pdfHandler=null;
const register=(key,handler)=>{window.pdfHandler=handler};
function Document(){
 bridge.useInrAssistantDocumentPdf({kind:'quote',id:window.pdfSelection},async()=>{
  window.pdfCalls++;
  if(window.pdfDeferred)await new Promise(resolve=>{window.releasePdf=resolve});
  return new Blob(['%PDF-1.4 fixture'],{type:'application/pdf'});
 },'devis-test');return React.createElement('div',{'data-document':window.pdfSelection},'Document');
}
const root=require('react-dom/client').createRoot(document.getElementById('root'));
window.renderPdf=()=>root.render(React.createElement(bridge.DashboardAssistantCommandContext.Provider,{value:register},React.createElement(Document)));
window.renderPdf();
`;
const html = `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>
${css}
:root{--inrcy-mobile-bottom-nav-total-height:66px;--inrcy-safe-area-top:0px;--inrcy-safe-area-bottom:0px}
body{margin:0;background:#080c22;font:16px Arial;color:#fff}button,textarea{font-family:inherit}
#navigation{position:fixed;bottom:0;height:66px;width:100%;background:#503950}
</style></head><body><div id="navigation">Navigation mobile</div><div id="root"></div></body></html>`;

type Bounds = { x: number; y: number; width: number; height: number };
async function assertBounds(page: Page, expected: Bounds) {
  await page.waitForFunction(bounds => {
    if ((window as unknown as { viewportFixtureError?: string }).viewportFixtureError) return true;
    const rect = document.querySelector("dialog")?.getBoundingClientRect();
    return rect && Object.entries(bounds).every(([key, value]) => Math.abs(rect[key as keyof DOMRect] as number - value) < 1);
  }, expected);
  assert.equal(await page.evaluate(() => (window as unknown as { viewportFixtureError: string | null }).viewportFixtureError), null, "The real Session fixture must render without module/runtime errors");
  const dialog = await page.getByRole("dialog").boundingBox();
  assert.ok(dialog);
  for (const key of ["x", "y", "width", "height"] as const) assert.ok(Math.abs(dialog[key] - expected[key]) < 1, key);
  const input = await page.getByRole("textbox").boundingBox();
  assert.ok(input && input.y >= expected.y && input.y + input.height <= expected.y + expected.height, "The composer stays inside the visible viewport");
  assert.equal(await page.getByRole("textbox").evaluate(element => element === document.activeElement), true, "Viewport updates must preserve typing focus");
}

test("mobile assistant fills the visible viewport across keyboard resize, browser pan, orientation and safe areas", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => route.request().resourceType() === "document" ? route.fulfill({ contentType: "text/html", body: html }) : route.request().url().endsWith("agent-assist-pink-v3.png") ? route.fulfill({ contentType: "image/png", body: avatar }) : route.abort());
    await page.goto("https://fixture.invalid/assistant");
    await page.addScriptTag({ content: fixture });
    assert.deepEqual(errors, []);
    // The native dialog focuses on its first animation frame after opening.
    // Wait for initial readiness once; resize assertions still require focus to stay put.
    await page.waitForFunction(() => document.activeElement === document.querySelector('textarea'));
    await assertBounds(page, { x: 0, y: 0, width: 390, height: 844 });
    await page.getByRole("textbox").fill("Prépare une publication pour mes canaux.");
    const update = (bounds: object, event = "resize") => page.evaluate(({ bounds, event }) => {
      (window as unknown as { updateViewport: (bounds: object, event: string) => void }).updateViewport(bounds, event);
    }, { bounds, event });
    await update({ height: 430 });
    await assertBounds(page, { x: 0, y: 0, width: 390, height: 430 });
    await update({ offsetTop: 55 }, "scroll");
    await assertBounds(page, { x: 0, y: 55, width: 390, height: 430 });
    await update({ width: 360, offsetLeft: 15 });
    await assertBounds(page, { x: 15, y: 55, width: 360, height: 430 });
    await update({ offsetTop: 0, offsetLeft: 0, width: 390 });
    await page.evaluate(() => { document.documentElement.style.setProperty("--inrcy-safe-area-top", "16px"); document.documentElement.style.setProperty("--inrcy-safe-area-bottom", "34px"); });
    await assertBounds(page, { x: 0, y: 0, width: 390, height: 430 });
    assert.equal(await page.locator(".header").evaluate(element => getComputedStyle(element).paddingTop), "16px");
    assert.equal(await page.locator(".composer").evaluate(element => getComputedStyle(element).paddingBottom), "34px");
    assert.equal(await page.getByRole("textbox").inputValue(), "Prépare une publication pour mes canaux.");
    if (process.env.INRCY_ASSISTANT_VIEWPORT_PROOF) {
      await page.evaluate(() => {
        document.documentElement.style.setProperty("--inrcy-safe-area-top", "0px"); document.documentElement.style.setProperty("--inrcy-safe-area-bottom", "0px");
        const keyboard = document.createElement("div"); keyboard.textContent = "Clavier simulé — espace visible : 390 × 430";
        keyboard.style.cssText = "position:fixed;inset:430px 0 0;background:#d9dce5;color:#17213b;padding:28px 15px;text-align:center;font:14px Arial";
        document.body.append(keyboard);
      });
      await page.screenshot({ path: process.env.INRCY_ASSISTANT_VIEWPORT_PROOF });
    }
    await update({ height: 844 });
    await assertBounds(page, { x: 0, y: 0, width: 390, height: 844 });
    await page.setViewportSize({ width: 844, height: 390 });
    await update({ width: 844, height: 390 });
    await assertBounds(page, { x: 0, y: 0, width: 844, height: 390 });
    await page.getByRole("button", { name: /^Fermer/ }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => document.body.style.overflow), "");
    assert.deepEqual(errors, []);
    await page.close();

    const fallback = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await fallback.route("**/*", route => route.fulfill({ contentType: "text/html", body: html }));
    await fallback.goto("https://fixture.invalid/assistant?fallback");
    await fallback.addScriptTag({ content: fixture });
    await fallback.waitForFunction(() => document.activeElement === document.querySelector('textarea'));
    await assertBounds(fallback, { x: 0, y: 0, width: 390, height: 844 });
    await fallback.setViewportSize({ width: 390, height: 430 });
    await assertBounds(fallback, { x: 0, y: 0, width: 390, height: 430 });
    await fallback.close();

    const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await desktop.route("**/*", route => route.fulfill({ contentType: "text/html", body: html }));
    await desktop.goto("https://fixture.invalid/assistant");
    await desktop.addScriptTag({ content: fixture });
    await desktop.getByRole("dialog").waitFor({ state: "visible" });
    const rect = await desktop.getByRole("dialog").boundingBox();
    assert.ok(rect && rect.x > 800 && rect.y === 16 && Math.abs(rect.height - 868) <= 2, "Desktop retains its floating window layout");
  } finally { await browser.close(); }
});

test("the Assistant follows a blocking dialog and preserves its draft without :modal support", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => {
      const querySelector = Document.prototype.querySelector;
      Document.prototype.querySelector = function(selector: string) {
        if (selector === "dialog:modal") throw new DOMException("Unsupported selector", "SyntaxError");
        return querySelector.call(this, selector);
      };
    });
    await page.route("**/*", route => route.request().resourceType() === "document"
      ? route.fulfill({ contentType: "text/html", body: html }) : route.abort());
    await page.goto("https://fixture.invalid/assistant");
    await page.addScriptTag({ content: fixture });
    const assistant = page.locator("#inrcy-assistant-dialog");
    const composer = assistant.getByRole("textbox");
    await composer.fill("Mon brouillon");
    await page.evaluate(() => {
      const workspace = document.createElement("dialog");
      workspace.id = "workspace";
      workspace.setAttribute("aria-modal", "false");
      document.body.append(workspace);
      workspace.show();
      const blocking = document.createElement("dialog");
      blocking.id = "blocking";
      document.body.append(blocking);
      blocking.showModal();
    });
    await page.locator("#blocking #inrcy-assistant-dialog").waitFor();
    assert.equal(await composer.inputValue(), "Mon brouillon");
    await page.evaluate(() => document.querySelector<HTMLDialogElement>("#blocking")!.close());
    await page.locator("body > #inrcy-assistant-dialog").waitFor();
    assert.equal(await composer.inputValue(), "Mon brouillon");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("free assistant insertion fills the actual Studio prompt and video tab while protecting existing edits", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => route.fulfill({ contentType: "text/html", body: '<html><head><style>' + read("app/dashboard/_components/MediaGenerationWarning.module.css").replace(/\.([A-Za-z_][\w-]*)/g, '.warning-$1') + '</style></head><body><div id="root"></div></body></html>' }));
    await page.goto("https://fixture.invalid/dashboard/generer-media");
    await page.addScriptTag({ content: studioFixture });
    await page.locator('textarea[id$="-prompt"]').waitFor().catch(error => {
      throw new Error(`${String(error)}\nStudio fixture errors: ${errors.join("\n")}`, { cause: error });
    });
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const begin = (kind: string, prompt: string) => page.evaluate(({ kind, prompt }) => (window as unknown as { beginTransfer: (kind: string, prompt: string) => void }).beginTransfer(kind, prompt), { kind, prompt });
    await begin("video", "Vidéo de mon atelier avec lumière naturelle et une caméra lente.");
    await page.waitForFunction(() => (window as unknown as { transferResult: unknown }).transferResult !== null);
    assert.equal(await page.evaluate(() => (window as unknown as { transferResult: unknown }).transferResult), true, errors.join("\n"));
    assert.equal(await page.getByRole("radio", { name: mediaT("video_304f6ca4") }).getAttribute("aria-checked"), "true");
    assert.equal(await page.getByRole("textbox", { name: mediaT("ai_generator_video_visual_brief_title"), exact: true }).inputValue(), "Vidéo de mon atelier avec lumière naturelle et une caméra lente.");
    await page.getByRole("textbox", { name: mediaT("ai_generator_video_visual_brief_title"), exact: true }).fill("Mon brouillon à conserver");
    await page.getByRole("radio", { name: mediaT("image_50e19fda") }).click();
    assert.equal(await page.getByRole("textbox", { name: mediaT("ai_generator_free_prompt_label"), exact: true }).inputValue(), "Mon brouillon à conserver");
    await page.getByRole("radio", { name: mediaT("video_304f6ca4") }).click();
    assert.equal(await page.getByRole("textbox", { name: mediaT("ai_generator_video_visual_brief_title"), exact: true }).inputValue(), "Mon brouillon à conserver");
    await begin("image", "Un chat rouge sur fond blanc");
    await page.getByRole("alertdialog").waitFor();
    await page.getByRole("button", { name: mediaT("ai_generator_workspace_reset_cancel"), exact: true }).click();
    await page.waitForFunction(() => (window as unknown as { transferResult: unknown }).transferResult === false);
    assert.equal(await page.getByRole("radio", { name: mediaT("video_304f6ca4") }).getAttribute("aria-checked"), "true");
    assert.equal(await page.getByRole("textbox", { name: mediaT("ai_generator_video_visual_brief_title"), exact: true }).inputValue(), "Mon brouillon à conserver");
    await begin("image", "Un chat rouge sur fond blanc");
    await page.getByRole("alertdialog").waitFor();
    await page.getByRole("button", { name: mediaT("ai_generator_workspace_reset_action"), exact: true }).click();
    await page.waitForFunction(() => (window as unknown as { transferResult: unknown }).transferResult === true);
    assert.equal(await page.getByRole("radio", { name: mediaT("image_50e19fda") }).getAttribute("aria-checked"), "true");
    assert.equal(await page.getByRole("textbox", { name: mediaT("ai_generator_free_prompt_label") }).inputValue(), "Un chat rouge sur fond blanc");
    await begin("video", "Vidéo qui appartient au compte précédent");
    await page.getByRole("alertdialog").waitFor();
    await page.evaluate(() => { (window as unknown as { fixtureAccount: string }).fixtureAccount = "account-other"; window.dispatchEvent(new Event("fixture-account-change")); });
    await page.waitForFunction(() => (window as unknown as { transferResult: unknown }).transferResult === false);
    assert.notEqual(await page.getByRole("textbox", { name: mediaT("ai_generator_free_prompt_label") }).inputValue(), "Vidéo qui appartient au compte précédent");
    assert.deepEqual(await page.evaluate(() => ({ generations: (window as unknown as { generationCalls: number }).generationCalls, network: (window as unknown as { networkCalls: number }).networkCalls })), { generations: 0, network: 0 });
    assert.deepEqual(errors, []);
    await page.close();

    const navigation = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const navigationErrors: string[] = [];
    navigation.on("pageerror", error => navigationErrors.push(error.message));
    await navigation.route("**/*", route => route.fulfill({ contentType: "text/html", body: '<html><body><div id="root"></div></body></html>' }));
    await navigation.goto("https://fixture.invalid/dashboard/generer-media?prefillVideo");
    await navigation.addScriptTag({ content: studioFixture });
    await navigation.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('textarea')?.value === "Vidéo préparée depuis une autre page");
    assert.equal(await navigation.getByRole("radio", { name: mediaT("video_304f6ca4") }).getAttribute("aria-checked"), "true");
    assert.equal(await navigation.getByRole("textbox", { name: mediaT("ai_generator_video_visual_brief_title"), exact: true }).inputValue(), "Vidéo préparée depuis une autre page");
    assert.match(navigation.url(), /\?assistant_draft=[\da-f-]{36}$/);
    assert.equal(await navigation.getByRole("alertdialog").count(), 0, "An empty Studio needs no draft replacement confirmation");
    assert.deepEqual(await navigation.evaluate(() => ({ generations: (window as unknown as { generationCalls: number }).generationCalls, network: (window as unknown as { networkCalls: number }).networkCalls })), { generations: 0, network: 0 });
    assert.deepEqual(navigationErrors, []);
  } finally { await browser.close(); }
});

type PdfFixtureWindow = {
  pdfHandler: { run(isCurrent: () => boolean): Promise<boolean> };
  pdfCalls: number; pdfDeferred: boolean; pdfResult: boolean | null;
  oldRun(isCurrent: () => boolean): Promise<boolean>;
  releasePdf(): void; renderPdf(): void; pdfSelection: string;
};
test("the actual PDF bridge downloads the native renderer output and discards work after selection or scope changes", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => route.fulfill({ contentType: "text/html", body: '<html><body><div id="root"></div></body></html>' }));
    await page.goto("https://fixture.invalid/pdf"); await page.addScriptTag({ content: pdfCommandFixture });
    await page.waitForFunction(() => Boolean((window as unknown as PdfFixtureWindow).pdfHandler));
    const download = page.waitForEvent("download");
    assert.equal(await page.evaluate(() => (window as unknown as PdfFixtureWindow).pdfHandler.run(() => true)), true);
    assert.equal((await download).suggestedFilename(), "devis-test.pdf");
    assert.equal(await page.evaluate(() => (window as unknown as PdfFixtureWindow).pdfHandler.run(() => false)), false);
    assert.equal(await page.evaluate(() => (window as unknown as PdfFixtureWindow).pdfCalls), 1);
    await page.evaluate(() => {
      const state = window as unknown as PdfFixtureWindow; state.pdfDeferred = true;
      state.oldRun = state.pdfHandler.run; state.pdfResult = null;
      state.oldRun(() => true).then((value: boolean) => { state.pdfResult = value; });
    });
    await page.waitForFunction(() => Boolean((window as unknown as PdfFixtureWindow).releasePdf));
    assert.equal(await page.evaluate(() => (window as unknown as PdfFixtureWindow).oldRun(() => true)), false, "A duplicate call while rendering does not render or download twice");
    await page.evaluate(() => { const state = window as unknown as PdfFixtureWindow; state.pdfSelection = "quote-b"; state.renderPdf(); });
    await page.locator('[data-document="quote-b"]').waitFor();
    await page.evaluate(() => (window as unknown as PdfFixtureWindow).releasePdf());
    await page.waitForFunction(() => (window as unknown as PdfFixtureWindow).pdfResult !== null);
    assert.equal(await page.evaluate(() => (window as unknown as PdfFixtureWindow).pdfResult), false);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
