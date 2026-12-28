import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { chromium, webkit, expect, type Locator, type Page } from "@playwright/test";
import { IntlMessageFormat } from "intl-messageformat";
import postcss from "postcss";
import ts from "typescript";
import type { InrAgentMediaReferences } from "../../lib/inrAgentMediaReferences.ts";
import type { InrAgentPublicationMediaMix } from "../../lib/inrAgentPublicationMediaMix.ts";

const require = createRequire(import.meta.url), repo = fileURLToPath(new URL("../../", import.meta.url));
const read = (file: string) => readFileSync(resolve(repo, file), "utf8");
const compile = (text: string) => ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
const agent = ts.createSourceFile("AgentClient.tsx", read("app/dashboard/agent/AgentClient.tsx"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function declaration(name: string) {
  let result: ts.VariableDeclaration | undefined;
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(agent) === name) result = node; ts.forEachChild(node, visit); };
  visit(agent); assert.ok(result, `Actual AgentClient declaration ${name}`);
  return `const ${result.getText(agent)};`;
}
let settingsOverlay: ts.JsxElement | undefined, planning: ts.JsxElement | undefined, validation: ts.JsxElement | undefined, legacyPlanning: ts.JsxElement | undefined, access: ts.VariableDeclaration | undefined;
let impactOverlay: ts.JsxExpression | undefined, workspaceHeader: ts.JsxSelfClosingElement | undefined;
const findUi = (node: ts.Node) => {
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(agent) === "AgentWorkspaceHeader") workspaceHeader = node;
  if (ts.isJsxExpression(node) && node.expression && ts.isBinaryExpression(node.expression) && node.expression.left.getText(agent) === "settingsPlanImpact") impactOverlay = node;
  if (ts.isJsxElement(node)) {
    const opening = node.openingElement.getText(agent);
    if (opening.includes("styles.settingsCanvasBackdrop")) settingsOverlay = node;
    if (node.openingElement.tagName.getText(agent) === "section" && opening.includes("styles.settingsScheduleGrid")) planning = node;
    if (opening.includes("styles.settingsValidationCard")) validation = node;
    if (node.openingElement.attributes.properties.some(prop => ts.isJsxAttribute(prop) && prop.name.getText(agent) === "data-settings-panel" && prop.initializer && ts.isStringLiteral(prop.initializer) && prop.initializer.text === "planning")) legacyPlanning = node;
  }
  if (ts.isVariableDeclaration(node) && node.initializer && ts.isCallExpression(node.initializer) && node.initializer.expression.getText(agent) === "useDashboardViewerAccess") access = node;
  ts.forEachChild(node, findUi);
};
findUi(agent); assert.ok(planning, "actual publication Planning section"); assert.ok(validation, "actual publication Validation section"); assert.ok(legacyPlanning); assert.ok(access);
assert.ok(settingsOverlay, "actual publication settings modal including header, scroll area and footer");
assert.ok(impactOverlay, "actual settings confirmation dialog");
assert.ok(workspaceHeader, "actual settings button wiring");
const headerProps = workspaceHeader.attributes.properties.filter(prop => ts.isJsxAttribute(prop) && [
  "busy", "loadingAutomation", "settingsBusy", "onSettings", "onIdeas", "onPrepare", "prepareDisabled", "preparing",
].includes(prop.name.getText(agent))).map(prop => prop.getText(agent)).join(" ");
const workspaceClient = agent.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "AgentWorkspaceClient") as ts.FunctionDeclaration;
const rescheduleFromCalendar = workspaceClient.body?.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "configPatchFromScheduledAt");
assert.ok(rescheduleFromCalendar, "actual recurrence editor used by the calendar");
const api = ts.createSourceFile("settings-route.ts", read("app/api/agent/settings/route.ts"), ts.ScriptTarget.Latest, true);
let inactiveMode: ts.IfStatement | undefined;
const findInactiveMode = (node: ts.Node) => {
  if (ts.isIfStatement(node) && ["!settings.globalEnabled", "!requestedPublish.enabled", "requestedPublish.validationMode"].every(part => node.expression.getText(api).includes(part))) inactiveMode = node;
  ts.forEachChild(node, findInactiveMode);
};
findInactiveMode(api); assert.equal(inactiveMode, undefined, "the actual API preserves the selected validation mode before activation");
const controller = ts.createSourceFile("controller.ts", read("app/dashboard/agent/_hooks/useAgentAutomationController.ts"), ts.ScriptTarget.Latest, true);
const functions = ["updateConfig", "updateConfigFrequency", "updateConfigScheduleSlot", "updateConfigMonthScheduleSlot", "updateConfigMonthDay", "persistSettings", "saveSettings", "confirmEditorialPlanSettings"].map(name => {
  const node = controller.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  if (node) return node.getText(controller);
  let found: ts.FunctionDeclaration | undefined;
  const visit = (node: ts.Node) => { if (ts.isFunctionDeclaration(node) && node.name?.text === name) found = node; ts.forEachChild(node, visit); };
  visit(controller); assert.ok(found, `Actual controller function ${name}`); return found.getText(controller);
}).join("\n");
const controls = compile(`export default function Controls(){
  const ${access.getText(agent)};
  const [agentSettings,setAgentSettings]=React.useState(()=>structuredClone(saved));
  const [configs,setConfigs]=React.useState(()=>settingsToConfigs(saved));
  const [saveState,setSaveState]=React.useState('idle');
  const [dailyOptionAccess,setDailyOptionAccess]=React.useState(null);
  const pendingPlanConfigsRef=React.useRef(null),settingsAutomation={key:automationKey},settingsConfig=configs[automationKey];
  const settingsSavePendingRef=React.useRef(false),settingsRevisionRef=React.useRef(0);
  const getActiveBrowserUserId=()=>"settings-fixture",hasCachedSettings=window.adminSettings.hasCachedSettings;
  const [loadState,setLoadState]=React.useState(window.adminSettings.loadState);
  const retrySettings=()=>setLoadState("loading");
  const [open,setSettingsKey]=React.useState(!window.adminSettings.workspace);
  const settingsKey=open?automationKey:null;
  const [settingsPlanImpact,setSettingsPlanImpact]=React.useState(null);
  const i18nT=translate,runtimeT=i18nT,agentConnectedChannels=null;
  const AgentSchedulePopover=require('app/dashboard/agent/_components/AgentSchedulePopover.tsx').default;
  const AgentPremiumFrequencySelect=require('app/dashboard/agent/_components/AgentPremiumFrequencySelect.tsx').default;
  const AgentDailyOption=require("app/dashboard/agent/_components/AgentDailyOption.tsx").default;
  const publicationIdeasOpen=false;
  const {CalendarMetaIcon,ShieldLineIcon,SparkSettingsIcon,TextMetaIcon,ImageMetaIcon,SendPlaneIcon}=require('app/dashboard/agent/_components/AgentVisuals.tsx');
  const setNotice=noOp,setTableMissing=noOp,writeCachedAgentViewSnapshot=noOp,refreshActions=async()=>{},showNotice=noOp;
  const { useDashboardSubscriptionEdition } = require("app/dashboard/_components/DashboardEditionProvider.tsx");
  const { getInrAgentPublicationOptionAccess, isInrAgentHighPublicationFrequency } = require("lib/inrAgentAdminPublishPolicy.ts");
  const { apiToDay }=require("app/dashboard/agent/_lib/agent.config.ts");
  const { publicationScheduleParts }=require("lib/publicationScheduleTime.ts");
  const { effectiveInrAgentMonthDays }=require("lib/inrAgentMonthSchedule.ts");
  const serverPublicationOptionAccess=window.adminSettings.serverPublicationOptionAccess;
  ${["settingsMonthlyDateCount", "subscriptionEdition", "publicationOptionAccess", "settingsMaxPublicationsPerDay", "settingsPublishDaily", "settingsPublishWithoutApproval", "settingsMonthDays"].map(declaration).join("\n")}
  ${functions}
  ${rescheduleFromCalendar.getText(agent)}
  React.useLayoutEffect(()=>{window.adminSettings.configs=configs;window.adminSettings.save=()=>persistSettings();window.adminSettings.saveState=saveState});
  React.useLayoutEffect(()=>{window.adminSettings.setLoadState=setLoadState});
  React.useLayoutEffect(()=>{window.adminSettings.moveCalendarSlot=(target,source)=>configPatchFromScheduledAt(configs.publish,target,source)});
  const saveAutomationSettings = saveSettings;
  if (window.completeSettingsModal) {
    const {automations,channelOptions}=require("app/dashboard/agent/_lib/agent.config.ts");
    const {agentAutomationSettingsTitle,agentSourceLabel,agentChannelLabel,agentThemeLabel}=require("app/dashboard/agent/_lib/agent.i18n.ts");
    const {toggleItem}=require("app/dashboard/agent/_lib/agent.utils.ts");
    const {toggleChannelItem}=require("app/dashboard/agent/_lib/agent.settings.ts");
    const {initialInrAgentPublicationMediaMix}=require("lib/inrAgentPublicationMediaMix.ts");
    const AgentPublicationMediaMix=require("app/dashboard/agent/_components/AgentPublicationMediaMix.tsx").default;
    const AgentSettingsMultiSelect=require("app/dashboard/agent/_components/AgentSettingsMultiSelect.tsx").default;
    const AgentMediaReferences=require("app/dashboard/agent/_components/AgentMediaReferences.tsx").default;
    const AgentWorkspaceHeader=require("app/dashboard/agent/_components/AgentWorkspaceHeader.tsx").default;
    const selected=settingsAutomation,exitScheduledEditSession=({onAfterExit})=>onAfterExit();
    const {isInrAgentAnimationProviderConsent}=require("lib/inrAgentMediaReferences.ts");
    const publish=automations.find(item=>item.key==="publish");
    const settingsAvailableThemes=publish.availableThemes,settingsAvailableChannels=publish.availableChannels,settingsDisplayedChannels=publish.availableChannels;
    const connectedChannelsLoadState="ready",settingsConnectedChannelMessage=null,settingsNoConnectedChannelBlock=false;
    const setPublicationIdeasDraft=noOp,settingsPublicationIdeaVoiceBusy=false,publicationIdeasSaveState="idle",testNowKey=null;
    const setPublicationIdeasOpen=value=>{if(value)window.adminSettings.actions.push("ideas")};
    const selectedAvailableChannels=publish.availableChannels,prepareActionState="idle",manualCredits={availability:null};
    const testAutomationNow=key=>window.adminSettings.actions.push("prepare:"+key);
    const agentReferenceBusy=false,setAgentReferenceBusy=noOp;
    ${declaration("settingsPublicationMediaMix")}
    ${declaration("saveSettings")}
    ${declaration("settingsVideoEnabled")}
    return <main className={styles.agentPage+" "+styles.agentWorkspace} data-agent-workspace="publications">
      {window.adminSettings.workspace && <AgentWorkspaceHeader workspace="publications" enabled={settingsConfig.enabled} ${headerProps} />}
      {open && (${settingsOverlay.getText(agent)})}
      ${impactOverlay.getText(agent)}
    </main>;
  }
  return automationKey==='publish' ? (<>${planning.getText(agent)}${validation.getText(agent)}</>) : (${legacyPlanning.getText(agent)});
}`);

const sources: Record<string, string> = {}, links: Record<string, Record<string, string>> = {};
const mocks = new Set([
  "react", "react/jsx-runtime", "react-dom", "next-intl", "@/lib/browserAccountCache", "@/lib/mediaGenerationReferenceClient", "@/lib/userFacingErrors",
  "../../_components/HelpButton", "../../_components/DashboardAssistantTrigger", "../agent.module.css",
]);
const moduleCss: string[] = [], workspaceCss: string[] = [];
function scopedStylesheet(id: string, styles = moduleCss) {
  const mapping: Record<string, string> = {}, prefix = id.split("/").pop()!.split(".")[0] + "_";
  const sheet = postcss.parse(read(id));
  sheet.walkRules(rule => {
    rule.selector = rule.selector.replace(/:global\(([^)]+)\)|\.([a-zA-Z_][\w-]*)/g, (_, global: string, local: string) => global || `.${mapping[local] = prefix + local}`);
  });
  styles.push(sheet.toString());
  return mapping;
}
const shellStyles = scopedStylesheet("app/dashboard/dashboard.module.css", workspaceCss);
const navStyles = scopedStylesheet("app/dashboard/_components/ResponsiveBottomNav.module.css", workspaceCss);
const agentStyles = scopedStylesheet("app/dashboard/agent/agent.module.css");
function addSource(base: string): string {
  const file = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")].find(file => existsSync(file) && statSync(file).isFile());
  assert.ok(file, `Resolve ${base}`);
  const local = relative(repo, file);
  assert.ok(!isAbsolute(local) && local !== ".." && !local.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`));
  const id = local.replaceAll("\\", "/"); if (sources[id]) return id;
  assert.ok(id === "app/dashboard/mediatheque/MediaLibraryVideo.tsx" || id.startsWith("lib/") || id.startsWith("app/dashboard/agent/_lib/") || /^app\/dashboard\/agent\/_components\/Agent(DailyOption|PremiumFrequencySelect|SchedulePopover|SettingsPopover|SettingsMultiSelect|MediaReferences|PublicationMediaMix|Visuals|WorkspaceHeader)\./.test(id) || /^app\/dashboard\/_components\/(DashboardPremiumCrown|DashboardEditionProvider|DashboardViewerAccessProvider|MediaReferenceInputs|MediaLibraryPickerModal|MediaGenerator|CompatiblePopover)\./.test(id), `Unexpected fixture surface ${id}`);
  sources[id] = id.endsWith(".css") ? `module.exports={__esModule:true,default:${JSON.stringify(scopedStylesheet(id))}};` : compile(readFileSync(file, "utf8")); links[id] = {};
  for (const match of sources[id].matchAll(/require\("([^"]+)"\)/g)) {
    const name = match[1]; if (mocks.has(name)) continue;
    const target = name.startsWith("@/") ? resolve(repo, name.slice(2)) : name.startsWith(".") ? resolve(dirname(file), name) : null;
    assert.ok(target, `No service dependency is allowed: ${name}`); links[id][name] = addSource(target);
  }
  return id;
}
const settingsId = addSource(resolve(repo, "app/dashboard/agent/_lib/agent.settings.ts"));
const configId = addSource(resolve(repo, "app/dashboard/agent/_lib/agent.config.ts"));
const i18nId = addSource(resolve(repo, "app/dashboard/agent/_lib/agent.i18n.ts"));
const scheduleId = addSource(resolve(repo, "lib/inrAgentMonthSchedule.ts"));
addSource(resolve(repo, "lib/publicationScheduleTime.ts"));
const defaultsId = addSource(resolve(repo, "lib/inrAgentSettings.ts"));
const providerId = addSource(resolve(repo, "app/dashboard/_components/DashboardViewerAccessProvider.tsx"));
const editionProviderId = addSource(resolve(repo, "app/dashboard/_components/DashboardEditionProvider.tsx"));
addSource(resolve(repo, "lib/inrAgentAdminPublishPolicy.ts"));
for (const name of ["AgentDailyOption", "AgentPremiumFrequencySelect", "AgentSchedulePopover", "AgentSettingsMultiSelect", "AgentMediaReferences", "AgentPublicationMediaMix", "AgentVisuals", "AgentWorkspaceHeader"]) addSource(resolve(repo, `app/dashboard/agent/_components/${name}.tsx`));
addSource(resolve(repo, "app/dashboard/agent/_lib/agent.utils.ts"));
for (const [name, file] of [["react", "react.development.js"], ["react/jsx-runtime", "react-jsx-runtime.development.js"], ["react-dom", "react-dom.development.js"], ["react-dom/client", "react-dom-client.development.js"], ["scheduler", "scheduler.development.js"]]) {
  const pkg = name === "react/jsx-runtime" ? "react" : name === "react-dom/client" ? "react-dom" : name;
  sources[name] = readFileSync(join(dirname(require.resolve(`${pkg}/package.json`)), "cjs", file), "utf8");
}
sources["intl-messageformat"] = compile(readFileSync(join(dirname(require.resolve("intl-messageformat")), "intl-messageformat.iife.js"), "utf8"));
const locales = ["fr-FR", "en-GB", "es-ES", "it-IT", "de-DE", "nl-NL", "pt-PT", "th-TH", "tr-TR", "zh-CN"] as const;
const catalog = (locale: string) => JSON.parse(read(`messages/${locale}/agent.json`)) as Record<string, string>;
const t = (locale: string, key: string) => String(new IntlMessageFormat(catalog(locale)[key], locale).format());
type SavedSettings = { globalEnabled: boolean; automations: Record<string, { enabled: boolean; frequency: string; publicationsPerDay?: 1 | 2 | 3; validationMode: string; time: string; publicationMediaMix?: InrAgentPublicationMediaMix; metadata: Record<string, unknown> }> };
type Snapshot = { writes: Array<{ settings: SavedSettings; confirmPublicationSettings?: boolean; editorialPlanApplyMode?: "next_cycle" | "now" }>; saved: SavedSettings; saveState: string };
async function mount(page: Page, { admin = true, edition = "basic", serverAccess = null as { highFrequency: boolean; automaticPublish: boolean; maxPublicationsPerDay?: 1 | 2 | 3 } | null, locale = "fr-FR", automationKey = "publish", browserAccount = "account-admin", enabled = false, complete = false, mediaReferences = null as InrAgentMediaReferences | null, videoEnabled = false, legacyMix = null as Omit<InrAgentPublicationMediaMix, "librarySingle" | "libraryVideo"> | null,
  workspace = false, loadState = "ready", hasCachedSettings = false, cycle = null as "active" | "first" | "cannot-defer" | null,
} = {}) {
  const errors: string[] = [], network: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (complete && url.origin === "https://settings.test" && (url.pathname === "/agent/agent-publications.webp" || /^\/icons\/[\w.-]+\.(?:png|svg|jpg|webp)$/.test(url.pathname))) {
      return route.fulfill({ path: join(repo, "public", url.pathname) });
    }
    network.push(url.href);
    return route.abort();
  });
  const root = '<div id="root"></div>';
  const shell = `<div class="${shellStyles.shell} inrcy-dashboard-shell"><div class="${shellStyles.mobileViewport}">${root}</div><nav class="${navStyles.root}"><div class="${navStyles.bar}"></div></nav></div>`;
  await page.setContent(`<!doctype html><html><head><base href="https://settings.test/"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>${workspace ? shell : root}</body></html>`);
  if (complete) await page.addStyleTag({ content: readFileSync(require.resolve("tailwindcss/preflight.css"), "utf8") + read("app/globals.css").replace(/^@import[^;]*;/gm,"") });
  if (workspace) await page.addStyleTag({ content: workspaceCss.join("\n") });
  const stylesheets = complete ? moduleCss : moduleCss.filter(sheet => /\.Agent(SchedulePopover|SettingsPopover|PremiumFrequencySelect|DailyOption)_/.test(sheet));
  await page.addStyleTag({ content: stylesheets.join("\n") });
  await page.addScriptTag({ content: `
    const sources=${JSON.stringify(sources)},links=${JSON.stringify(links)},cache={},process={env:{NODE_ENV:'development'}},messages=${JSON.stringify(catalog(locale))},locale=${JSON.stringify(locale)},automationKey=${JSON.stringify(automationKey)},formats=new Map(),noOp=()=>{};
    window.completeSettingsModal=${JSON.stringify(complete)};
    const mediaMessages=${complete ? read(`messages/${locale}/media.json`) : "{}"};
    let browserAccount=${JSON.stringify(browserAccount)},writes=[],key=0;
    function load(name,parent=''){
      if(name==='@/lib/browserAccountCache')return {getActiveBrowserUserId:()=>browserAccount};
      if(name==="next-intl")return {useLocale:()=>locale,useTranslations:namespace=>namespace==="media"?translateMedia:namespace==="agent.workspaces"?key=>key.split(".").reduce((o,k)=>o[k],messages.workspaces):translate};
      if(name==="../../_components/HelpButton" || name==="../../_components/DashboardAssistantTrigger")return ()=>null;
      if(name==="../agent.module.css")return styles;
      if(name==="@/lib/mediaGenerationReferenceClient")return {};
      if(name==="@/lib/userFacingErrors")return {getLocalizedErrorMessage:(error,locale,fallback)=>error?.message || fallback};
      const id=links[parent]?.[name]||name;if(cache[id])return cache[id].exports;if(!sources[id])throw Error('Unexpected settings fixture import '+name);
      const record=cache[id]={exports:{}};new Function('require','module','exports','process',sources[id])(child=>load(child,id),record,record.exports,process);return record.exports;
    }
    const React=load('react'),provider=load(${JSON.stringify(providerId)}),useDashboardViewerAccess=provider.useDashboardViewerAccess;
    const {settingsToConfigs,configsToSettings,normalizeConfigScheduleSlots,normalizeConfigMonthScheduleSlots,dayOffsetLabel,normalizeConfigsForConnectedChannels}=load(${JSON.stringify(settingsId)});
    const {settingsOptions,hourOptions,weekDays}=load(${JSON.stringify(configId)}),{agentFrequencyLabel,agentPublicationFrequencyLabel,agentValidationLabel,agentWeekdayLabel}=load(${JSON.stringify(i18nId)});
    const {inrAgentMonthlyDateCount,normalizeInrAgentMonthDays,normalizeInrAgentMonthScheduleSlots}=load(${JSON.stringify(scheduleId)}),{INR_AGENT_DEFAULT_SETTINGS,sanitizeInrAgentSettings}=load(${JSON.stringify(defaultsId)});
    let saved=structuredClone(INR_AGENT_DEFAULT_SETTINGS);saved.globalEnabled=${JSON.stringify(enabled)};saved.enabled=${JSON.stringify(enabled)};saved.automations.publish.enabled=${JSON.stringify(enabled)};
    saved.automations.publish.publicationMediaTypes={...saved.automations.publish.publicationMediaTypes,video:${JSON.stringify(videoEnabled)}};
    const legacyMix=${JSON.stringify(legacyMix)};
    if(legacyMix){
      saved.automations.publish.publicationMediaMix=legacyMix;
      saved.automations.publish.metadata.publicationMediaMix=legacyMix;
    }
    if(${JSON.stringify(mediaReferences)}!==null)saved.automations.publish.metadata.mediaGenerationReferences=${JSON.stringify(mediaReferences)};
    const translate=(name,values={})=>{if(!Object.hasOwn(messages,name))throw Error('Missing agent translation '+name);if(!formats.has(name))formats.set(name,new(load('intl-messageformat').IntlMessageFormat)(messages[name],locale));return formats.get(name).format(values)};
    const translateMedia=(name,values={})=>{const id="media."+name;if(!formats.has(id))formats.set(id,new(load('intl-messageformat').IntlMessageFormat)(mediaMessages[name],locale));return formats.get(id).format(values)};
    const styles=${JSON.stringify(agentStyles)},fetch=async(url,options)=>{
      if(url==="/api/billing/inr-agent-daily-option"){
        if(options.headers["X-Inrcy-Expected-Account-Id"]!=="account-admin")throw Error("Wrong billing account");
        const body=options.method==="POST"?JSON.parse(options.body):null;
        window.adminSettings.billingRequests.push({method:options.method,body});
        if(window.adminSettings.billingHold)await new Promise(resolve=>{window.adminSettings.releaseBilling=resolve});
        if(window.adminSettings.billingNetworkFailure)throw new TypeError("PRIVATE NETWORK FAILURE");
        if(window.adminSettings.billingFailure)return Response.json({ok:false,code:"PRIVATE_BILLING_ERROR"},{status:409});
        if(body?.action==="quote")return Response.json({ok:true,accountId:"account-admin",quoteId:"daily_quote_"+window.adminSettings.billingRequests.length,enabled:body.enabled,amountDueCents:body.enabled?360:0,monthlyAmountExTaxCents:1000,currency:"eur",taxBehavior:"exclusive",renewalAt:"2030-02-01T10:00:00Z",paidUntil:"2030-02-01T10:00:00Z",expiresAt:new Date(Date.now()+900000).toISOString(),...window.adminSettings.billingQuoteOverrides});
        if(body?.action==="confirm")window.adminSettings.billingState=window.adminSettings.billingConfirmState??{...window.adminSettings.billingState,status:"payment_pending",pendingQuoteId:body.quoteId,paymentUrl:"https://invoice.stripe.com/i/test_invoice"};
        return Response.json(window.adminSettings.billingState);
      }
      if (window.completeSettingsModal && url.startsWith("/api/media-library/items?")) return Response.json({ok:true,items:[]});
      if(url!=='/api/agent/settings'||options.method!=='POST')throw Error('No publication/provider request is allowed');
      const body=JSON.parse(options.body);writes.push(body);
      if(window.adminSettings.deferSave)await new Promise(resolve=>{window.adminSettings.releaseSave=resolve});
      const cycle=${JSON.stringify(cycle)};
      if(cycle && body.confirmPublicationSettings && !body.editorialPlanApplyMode){
        const first=cycle==="first";
        return Response.json({code:"EDITORIAL_PLAN_CHANGE_CONFIRMATION_REQUIRED",impact:{
          requiresConfirmation:true,canDefer:cycle!=="cannot-defer",protectedUntil:first?null:"2032-01-01T10:00:00.000Z",
          affectedPublications:first?0:4,generatedPublications:first?0:7,requiredImages:7,requiredVideos:3,requiredVideoSeconds:24,horizonDays:30,
          lostImages:first?0:4,lostVideos:first?0:1,quotaSufficient:true,quotaAvailable:true,availableImages:50,availableVideoSeconds:60,
        }},{status:409});
      }
      saved=sanitizeInrAgentSettings(structuredClone(body.settings));return Response.json({settings:structuredClone(saved)});
    };
    window.adminSettings={...${JSON.stringify({ workspace, loadState, hasCachedSettings })},billingRequests:[],billingState:{ok:true,accountId:"account-admin",eligible:true,canManage:true,active:false,hasSubscriptionItem:false,willRenew:false,canStop:false,maxPublicationsPerDay:2,status:"inactive",monthlyAmountExTaxCents:1000,currency:"eur",taxBehavior:"exclusive",paidUntil:null,renewalAt:null,pendingQuoteId:null,paymentUrl:null,billingUnavailable:false},actions:[],serverPublicationOptionAccess:${JSON.stringify(serverAccess)},snapshot:()=>structuredClone({writes,saved,saveState:window.adminSettings.saveState}),switchBrowserAccount(id){browserAccount=id;window.dispatchEvent(new Event(load('lib/multicompte/constants.ts').ACTIVE_INRCY_ACCOUNT_EVENT))},remount(){key++;render()}};
    const module={exports:{}};new Function('require','module','exports','React','useDashboardViewerAccess','settingsToConfigs','configsToSettings','normalizeConfigScheduleSlots','normalizeConfigMonthScheduleSlots','dayOffsetLabel','normalizeConfigsForConnectedChannels','settingsOptions','hourOptions','weekDays','agentFrequencyLabel','agentPublicationFrequencyLabel','agentValidationLabel','agentWeekdayLabel','inrAgentMonthlyDateCount','normalizeInrAgentMonthDays','normalizeInrAgentMonthScheduleSlots','sanitizeInrAgentSettings','translate','styles','noOp','fetch','automationKey','getSaved',${JSON.stringify(controls.replaceAll("structuredClone(saved)", "structuredClone(getSaved())").replaceAll("settingsToConfigs(saved)", "settingsToConfigs(getSaved())"))})(load,module,module.exports,React,useDashboardViewerAccess,settingsToConfigs,configsToSettings,normalizeConfigScheduleSlots,normalizeConfigMonthScheduleSlots,dayOffsetLabel,normalizeConfigsForConnectedChannels,settingsOptions,hourOptions,weekDays,agentFrequencyLabel,agentPublicationFrequencyLabel,agentValidationLabel,agentWeekdayLabel,inrAgentMonthlyDateCount,normalizeInrAgentMonthDays,normalizeInrAgentMonthScheduleSlots,sanitizeInrAgentSettings,translate,styles,noOp,fetch,automationKey,()=>saved);
    const root=load('react-dom/client').createRoot(document.getElementById('root'));
    function render(){root.render(React.createElement(load(${JSON.stringify(editionProviderId)}).default,{edition:'premium',subscriptionEdition:${JSON.stringify(edition)}},React.createElement(provider.default,{viewerIsAdmin:${JSON.stringify(admin)},viewerMetaPilotEnabled:true,actorUserId:'actor-admin',activeAccountId:'account-admin'},React.createElement(module.exports.default,{key}))))}render();
  ` });
  page.setDefaultTimeout(5_000);
  const fieldName = { name: new RegExp(`^${t(locale, automationKey === "publish" ? "agent_publish_days" : "frequence_bafbfba7")}`) };
  const initialControl = workspace ? page.locator("[data-agent-workspace-header]") : page.getByRole("combobox", fieldName).or(page.getByRole("button", fieldName));
  await initialControl.waitFor().catch(error => { throw errors.length ? new Error(errors.join(", ")) : error; });
  assert.deepEqual(errors, []); return { errors, network };
}
const snapshot = (page: Page) => page.evaluate("window.adminSettings.snapshot()") as Promise<Snapshot>;

const personReferences = (count: number, animationProviderConsent: string | null): InrAgentMediaReferences => ({
  version: 1, authorized: true, animationProviderConsent,
  items: Array.from({ length: count }, (_, index) => ({
    id: `aaaaaaaa-1111-4111-8111-${String(index + 1).padStart(12, "0")}`,
    name: `Personne ${index + 1}`, role: "character", usage: "required",
  })),
});
const savedReferences = (value: Snapshot) => value.saved.automations.publish.metadata.mediaGenerationReferences as InrAgentMediaReferences;
const submittedReferences = (value: Snapshot) => value.writes.at(-1)!.settings.automations.publish.metadata.mediaGenerationReferences as InrAgentMediaReferences;
const dailyControl = (page: Page) => page.getByRole("button", { name: /^Publications par jour/ });
async function chooseDailyCount(page: Page, count: number) {
  await dailyControl(page).click();
  await page.getByRole("dialog", { name: "Publications par jour", exact: true }).getByRole("option", { name: `${count} fois`, exact: true }).click();
}
async function expectDailyCount(page: Page, count: number) {
  await expect(dailyControl(page)).toHaveAccessibleName(`Publications par jour ${count} fois`);
}
async function openDailyOption(page: Page, manage = false, locale = "fr-FR") {
  const field = t(locale, "agent_publish_per_day");
  const name = t(locale, manage ? "daily_option_manage_existing" : "daily_option_open");
  const trigger = page.getByRole("button", { name: new RegExp("^" + field) });
  const menu = page.getByRole("dialog", { name: field, exact: true });
  const action = menu.getByRole("button", { name, exact: true });
  await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  await trigger.click();
  await expect(action).toBeVisible();
  await expectHitTarget(action, 44);
  assert.ok(await menu.evaluate(element => element.scrollWidth <= element.clientWidth + 1), locale);
  await action.click();
  await expect(menu).toBeHidden();
}

for (const engine of [chromium, webkit]) {
  for (const [count, width, frequency, expectedDays, monthly, mode] of [
    [2, 1440, "3 fois par semaine", 3, false, "next_cycle"],
    [3, 375, "2 fois par mois", 2, true, "now"],
  ] as const) test(`${engine.name()} saves ${count} distinct times per publishing day and keeps the cycle choice at ${width}px`, async () => {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const { errors, network } = await mount(page, { admin: false, edition: "premium", complete: true, enabled: true, cycle: "active", serverAccess: count === 3 ? { highFrequency: true, automaticPublish: true, maxPublicationsPerDay: 3 } : null });
      const dialog = page.getByRole("dialog", { name: "Réglages — Publier", exact: true });
      const daily = dailyControl(page);
      const days = dialog.getByRole("combobox", { name: "Jours de publication", exact: true });
      const horizon = dialog.getByRole("combobox", { name: /Contenus préparés à l’avance/ });
      const originalHorizon = await horizon.inputValue();
      if (width > 760) {
        const boxes = await Promise.all([daily, days, horizon].map(field => field.boundingBox()));
        assert.ok(boxes.every(box => box && Math.abs(box.y - boxes[0]!.y) <= 1), "all three planning controls share one desktop row");
      }
      await chooseDailyCount(page, count);
      await days.selectOption(frequency);
      await expect(horizon).toHaveValue(originalHorizon);
      const planning = dialog.getByRole("button", { name: "Planning", exact: true });
      await planning.click();
      const popover = page.getByRole("dialog", { name: "Planning", exact: true });
      const dayLabel = monthly ? "Date" : "Jour";
      assert.equal(await popover.getByRole("combobox", { name: new RegExp(`^${dayLabel} `) }).count(), expectedDays);
      assert.equal(await popover.getByRole("combobox", { name: /^Horaire / }).count(), expectedDays * count);
      const dayOne = popover.getByRole("combobox", { name: `${dayLabel} 1`, exact: true });
      await dayOne.selectOption(monthly ? "12" : "Dimanche");
      for (const [index, time] of (count === 2 ? ["07:00", "19:00"] : ["07:00", "12:00", "19:00"]).entries()) {
        await popover.getByRole("combobox", { name: `Horaire ${index + 1}`, exact: true }).selectOption(time);
      }
      await expect(popover.getByRole("combobox", { name: "Horaire 2", exact: true }).getByRole("option", { name: "07:00", exact: true })).toHaveJSProperty("disabled", true);
      assert.ok(await popover.evaluate(element => element.scrollWidth <= element.clientWidth + 1), "multiple times fit without horizontal scrolling");
      await popover.getByRole("combobox", { name: "Horaire 1", exact: true }).press("Escape");
      const save = dialog.getByRole("button", { name: "Enregistrer les réglages", exact: true });
      await save.click();
      const impact = page.getByRole("dialog", { name: t("fr-FR", "choisir_quand_appliquer_les_nouveaux_reglages_7448000b") });
      await expect(impact).toBeVisible();
      await impact.getByRole("button", { name: "Annuler", exact: true }).click();
      await expectDailyCount(page, count);
      await save.click();
      await impact.getByRole("button", { name: t("fr-FR", mode === "now" ? "appliquer_maintenant_e43ceda4" : "appliquer_au_prochain_cycle_4bf28644") }).click();
      await expect(dialog).toHaveCount(0);
      const state = await snapshot(page), publish = state.saved.automations.publish;
      assert.equal(publish.publicationsPerDay, count);
      assert.equal(publish.metadata.publicationsPerDay, count);
      assert.equal(publish.frequency, monthly ? "biweekly" : "three_times_weekly");
      const slots = publish.metadata[monthly ? "monthlyScheduleSlots" : "scheduleSlots"] as Array<{ day?: number; dayOfWeek?: number; time: string }>;
      assert.equal(slots.length, expectedDays * count);
      const groups = new Map<number, string[]>();
      for (const slot of slots) { const day = (monthly ? slot.day : slot.dayOfWeek)!; groups.set(day, [...(groups.get(day) ?? []), slot.time]); }
      assert.equal(groups.size, expectedDays);
      for (const times of groups.values()) assert.equal(new Set(times).size, count);
      assert.deepEqual(groups.get(monthly ? 12 : 0), count === 2 ? ["07:00", "19:00"] : ["07:00", "12:00", "19:00"]);
      if (!monthly) {
        const moved = await page.evaluate("window.adminSettings.moveCalendarSlot('2030-01-12T17:00:00Z','2030-01-13T18:00:00Z')") as { scheduleSlots: { day: string; time: string }[] };
        assert.deepEqual(moved.scheduleSlots.filter(slot=>slot.day==="Samedi").map(slot=>slot.time),["07:00","18:00"],"calendar moves the publishing-day group and only edits the selected second time");
        assert.equal(moved.scheduleSlots.some(slot=>slot.day==="Dimanche"),false);
      } else {
        const moved = await page.evaluate("window.adminSettings.moveCalendarSlot('2030-01-13T14:00:00Z','2030-01-12T11:00:00Z')") as { monthlyScheduleSlots: { day: number; time: string }[]; monthDays: number[] };
        assert.deepEqual(moved.monthlyScheduleSlots.filter(slot=>slot.day===13).map(slot=>slot.time),["07:00","15:00","19:00"],"calendar keeps all three monthly hours and only edits the selected second time");
        assert.deepEqual(moved.monthDays,[13,20]);
      }
      assert.equal(state.writes.at(-1)!.editorialPlanApplyMode, mode);
      assert.deepEqual(state.writes.at(-1)!.settings, state.writes.at(-2)!.settings, "cycle confirmation preserves the exact count and times");
      await page.evaluate("window.adminSettings.remount()");
      await expectDailyCount(page, count);
      await expect(horizon).toHaveValue(originalHorizon);
      await planning.click();
      await expect(page.getByRole("dialog", { name: "Planning", exact: true }).getByRole("combobox", { name: "Horaire 1", exact: true })).toHaveValue("07:00");
      assert.deepEqual({ errors, network }, { errors: [], network: [] });
    } finally { await browser.close(); }
  });
  test(`${engine.name()} shows Premium daily counts without allowing a Standard account to select them`, async () => {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 375, height: 760 } });
      const { errors, network } = await mount(page, { admin: false, edition: "standard", complete: true });
      await page.getByRole("button", { name: /^Publications par jour/ }).click();
      const options = page.getByRole("dialog", { name: "Publications par jour", exact: true }).getByRole("listbox");
      await expect(options.getByRole("option", { name: "1 fois", exact: true })).toBeEnabled();
      for (const count of [2, 3]) {
        const option = options.getByRole("option", { name: `${count} fois — ${count === 3 ? "Option" : "Premium"}`, exact: true });
        await expect(option).toBeDisabled();
        assert.equal(await option.locator("svg").count(), count === 3 ? 0 : 1, "the add-on is distinct from the included Premium benefit");
      }
      await page.keyboard.press("End");
      await expect(page.getByRole("button", { name: t("fr-FR", "daily_option_manage_existing"), exact: true })).toBeFocused();
      await page.keyboard.press("ArrowUp");
      await expect(options.getByRole("option", { name: "1 fois", exact: true })).toBeFocused();
      await expect(page.getByRole("button", { name: t("fr-FR", "daily_option_open"), exact: true })).toHaveCount(0);
      assert.deepEqual((await snapshot(page)).writes, []);
      assert.equal(await page.evaluate("window.adminSettings.configs.publish.publicationsPerDay"), 1);
      assert.deepEqual({ errors, network }, { errors: [], network: [] });
    } finally { await browser.close(); }
  });
  test(`${engine.name()} preserves keyboard navigation performed before the opening toggle applies its initial focus`, async () => {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 375, height: 760 } });
      const { errors, network } = await mount(page, { admin: false, edition: "standard", complete: true });
      const trigger = page.getByRole("button", { name: /^Publications par jour/ });
      const firstOption = page.getByRole("option", { name: "1 fois", exact: true });
      const action = page.getByRole("button", { name: t("fr-FR", "daily_option_manage_existing"), exact: true });

      await trigger.click();
      await expect(firstOption).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();

      const navigatedBeforeToggle = await trigger.evaluate(async element => {
        const panel = document.getElementById(element.getAttribute("aria-controls") || "");
        if (!(element instanceof HTMLButtonElement) || !(panel instanceof HTMLDialogElement)) throw new Error("Actual frequency popover is required");
        const initial = panel.querySelector<HTMLElement>("[data-popover-initial-focus]");
        const action = Array.from(panel.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")).at(-1);
        if (!initial || !action) throw new Error("Frequency options are required");
        const toggled = new Promise<void>(resolve => panel.addEventListener("toggle", () => resolve(), { once: true }));
        element.click();
        initial.focus();
        initial.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
        const selected = document.activeElement === action;
        await toggled;
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        return selected;
      });
      assert.equal(navigatedBeforeToggle, true, "End chooses the last enabled action before the queued toggle is delivered");
      await expect(action).toBeFocused();
      await page.keyboard.press("ArrowUp");
      await expect(firstOption).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(action).toBeFocused();
      await page.keyboard.press("Home");
      await expect(firstOption).toBeFocused();
      await page.keyboard.press("End");
      await expect(action).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
      await trigger.click();
      await firstOption.click();
      await expect(trigger).toBeFocused();
      assert.deepEqual((await snapshot(page)).writes, []);
      assert.deepEqual({ errors, network }, { errors: [], network: [] });
    } finally { await browser.close(); }
  });
  test(`${engine.name()} displays and saves three independent times on each of seven daily publishing days`, async () => {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      const { errors, network } = await mount(page, { admin: false, edition: "premium", complete: true, serverAccess: { highFrequency: true, automaticPublish: true, maxPublicationsPerDay: 3 } });
      const dialog = page.getByRole("dialog", { name: "Réglages — Publier", exact: true });
      await chooseDailyCount(page, 3);
      await dialog.getByRole("combobox", { name: "Jours de publication", exact: true }).selectOption("Publier tous les jours");
      await dialog.getByRole("button", { name: "Planning", exact: true }).click();
      const popover = page.getByRole("dialog", { name: "Planning", exact: true });
      await expect(popover.getByRole("combobox", { name: /^Horaire / })).toHaveCount(21);
      assert.equal(await popover.getByRole("combobox", { name: /^Jour / }).count(), 0, "daily weekdays remain fixed");
      await popover.getByRole("combobox", { name: "Horaire 5", exact: true }).selectOption("14:30");
      if (engine === chromium && process.env.INRCY_DAILY_SETTINGS_SCREENSHOT) await dialog.screenshot({ path: process.env.INRCY_DAILY_SETTINGS_SCREENSHOT });
      await popover.getByRole("combobox", { name: "Horaire 5", exact: true }).press("Escape");
      assert.equal(await page.evaluate("window.adminSettings.save()"), true);
      const publish = (await snapshot(page)).saved.automations.publish;
      const slots = publish.metadata.scheduleSlots as Array<{ dayOfWeek: number; time: string }>;
      assert.equal(slots.length, 21);
      for (let day = 0; day < 7; day++) assert.equal(new Set(slots.filter(slot => slot.dayOfWeek === day).map(slot => slot.time)).size, 3);
      assert.ok(slots.some(slot => slot.dayOfWeek === 2 && slot.time === "14:30"), "editing Tuesday never changes another day's time");
      const moved = await page.evaluate("window.adminSettings.moveCalendarSlot('2030-01-08T14:00:00Z','2030-01-08T13:30:00Z')") as { scheduleSlots: { day: string; time: string }[] };
      assert.deepEqual(moved.scheduleSlots.filter(slot=>slot.day==="Mardi").map(slot=>slot.time),["09:00","15:00","17:00"],"calendar identifies the exact second daily time, preserving the first and third");
      const conflict = await page.evaluate("(()=>{try{window.adminSettings.moveCalendarSlot('2030-01-08T08:00:00Z','2030-01-08T13:30:00Z');return null;}catch(error){return error.message;}})()");
      assert.equal(conflict,t("fr-FR","agent_publish_schedule_conflict"));
      assert.deepEqual({ errors, network }, { errors: [], network: [] });
    } finally { await browser.close(); }
  });
  test(`${engine.name()} includes two daily posts in Premium while the third requires an explicit server add-on`, async () => {
    const browser = await engine.launch();
    try {
      for (const serverAccess of [null, { highFrequency: true, automaticPublish: true }]) {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        const { errors, network } = await mount(page, { admin: false, edition: "premium", complete: true, serverAccess });
        await dailyControl(page).click();
        const options = page.getByRole("dialog", { name: "Publications par jour", exact: true });
        await expect(options.getByRole("option", { name: "1 fois", exact: true })).toBeEnabled();
        await expect(options.getByRole("option", { name: "2 fois", exact: true })).toBeEnabled();
        await expect(options.getByRole("option")).toHaveCount(2);
        const add = options.getByRole("button", { name: "3 fois — Ajouter l’option", exact: true });
        await expect(add).toHaveText("3 fois — Ajouter l’option+");
        // The native popover is visible before its toggle event gives focus to the selected option.
        await expect(options.getByRole("option", { name: "1 fois", exact: true })).toBeFocused();
        await page.keyboard.press("End");
        await expect(add).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(options).toBeHidden();
        const billing = page.getByRole("dialog", { name: t("fr-FR", "daily_option_title"), exact: true });
        await expect(billing).toBeVisible();
        await billing.getByRole("button", { name: "Fermer", exact: true }).click();
        await expect(dailyControl(page)).toBeFocused();
        await expectDailyCount(page, 1);
        assert.deepEqual(await page.evaluate("window.adminSettings.billingRequests"), [{ method: "GET", body: null }]);
        await chooseDailyCount(page, 2);
        assert.equal(await page.evaluate("window.adminSettings.billingRequests.length"), 1);
        await expectDailyCount(page, 2);
        assert.deepEqual((await snapshot(page)).writes, [], "selecting the included allowance never starts a purchase or saves implicitly");
        assert.equal(await page.evaluate("window.adminSettings.save()"), true);
        assert.equal((await snapshot(page)).saved.automations.publish.publicationsPerDay, 2);
        assert.deepEqual({ errors, network }, { errors: [], network: [] });
        await page.close();
      }
    } finally { await browser.close(); }
  });
  test(`${engine.name()} reviews payment separately, preserves the unsaved schedule and unlocks three only after a paid server response`, async () => {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 375, height: 760 } });
      const { errors, network } = await mount(page, { admin: false, edition: "premium", complete: true, cycle: "active" });
      const settings = page.getByRole("dialog", { name: "Réglages — Publier", exact: true });
      await chooseDailyCount(page, 2);
      await settings.getByRole("combobox", { name: "Jours de publication", exact: true }).selectOption("3 fois par semaine");
      const draft = await page.evaluate("JSON.stringify(window.adminSettings.configs)");
      await openDailyOption(page);
      const option = page.getByRole("dialog", { name: t("fr-FR", "daily_option_title"), exact: true });
      await option.getByRole("button", { name: t("fr-FR", "daily_option_review"), exact: true }).click();
      await expect(option.getByRole("heading", { name: t("fr-FR", "daily_option_review_title"), exact: true })).toBeVisible();
      await expect(option).toContainText("HT / mois");
      await expect(option).toContainText("3,60");
      await expect(option).toContainText("2030");
      if (engine === chromium && process.env.INRCY_DAILY_OPTION_SCREENSHOT) await option.screenshot({path:process.env.INRCY_DAILY_OPTION_SCREENSHOT});
      await option.getByRole("button", { name: "Annuler", exact: true }).click();
      assert.equal(await page.evaluate("window.adminSettings.billingRequests.filter(item=>item.body?.action==='confirm').length"), 0);
      await option.getByRole("button", { name: t("fr-FR", "daily_option_review"), exact: true }).click();
      await page.evaluate("window.adminSettings.billingHold=true");
      const confirm = option.getByRole("button", { name: t("fr-FR", "daily_option_confirm"), exact: true });
      await confirm.click();
      await expect(confirm).toBeDisabled();
      await expect(option.getByRole("button", { name: "Fermer", exact: true })).toBeDisabled();
      await expect.poll(()=>page.evaluate("typeof window.adminSettings.releaseBilling")).toBe("function");
      await page.evaluate("window.adminSettings.billingHold=false;window.adminSettings.releaseBilling()");
      await expect(option.getByRole("link", { name: t("fr-FR", "daily_option_pay"), exact: true })).toHaveAttribute("href", "https://invoice.stripe.com/i/test_invoice");
      await page.evaluate("window.dispatchEvent(new Event('focus'))");
      await option.getByRole("button", { name: "Fermer", exact: true }).click();
      await expectDailyCount(page, 2);
      assert.equal(await page.evaluate("JSON.stringify(window.adminSettings.configs)"), draft);
      assert.deepEqual((await snapshot(page)).writes, []);
      await openDailyOption(page, true);
      await expect(option.getByRole("button", { name: t("fr-FR", "daily_option_check"), exact: true })).toBeVisible();
      await page.evaluate("Object.assign(window.adminSettings.billingState,{status:'active',active:true,hasSubscriptionItem:true,willRenew:true,canStop:true,maxPublicationsPerDay:3,paidUntil:'2030-02-01T10:00:00Z',renewalAt:'2030-02-01T10:00:00Z',pendingQuoteId:null,paymentUrl:null})");
      await option.getByRole("button", { name: t("fr-FR", "daily_option_check"), exact: true }).click();
      await expect(option.getByText(t("fr-FR", "daily_option_active"), { exact: true })).toBeVisible();
      await option.getByRole("button", { name: "Fermer", exact: true }).click();
      await expectDailyCount(page, 2);
      assert.equal(await page.evaluate("JSON.stringify(window.adminSettings.configs)"), draft, "payment never rewrites the settings draft");
      await chooseDailyCount(page, 3);
      assert.deepEqual((await snapshot(page)).writes, []);
      await settings.getByRole("button", { name: "Enregistrer les réglages", exact: true }).click();
      await expect(page.getByRole("dialog", { name: t("fr-FR", "choisir_quand_appliquer_les_nouveaux_reglages_7448000b") })).toBeVisible();
      assert.equal(await page.evaluate("window.adminSettings.billingRequests.filter(item=>item.body?.action==='confirm').length"), 1);
      assert.deepEqual({ errors, network }, { errors: [], network: [] });
    } finally { await browser.close(); }
  });
  test(`${engine.name()} stopping the add-on preserves its paid term and does not change settings`, async () => {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 375, height: 667 } });
      const { errors, network } = await mount(page, { admin: false, edition: "premium", complete: true });
      await page.evaluate("Object.assign(window.adminSettings.billingState,{status:'active',active:true,hasSubscriptionItem:true,willRenew:true,canStop:true,maxPublicationsPerDay:3,paidUntil:'2030-02-01T10:00:00Z',renewalAt:'2030-02-01T10:00:00Z'});window.adminSettings.billingConfirmState={...window.adminSettings.billingState,status:'canceling',hasSubscriptionItem:false,willRenew:false,canStop:false,renewalAt:null}");
      await openDailyOption(page);
      const option = page.getByRole("dialog", { name: t("fr-FR", "daily_option_title"), exact: true });
      await option.getByRole("button", { name: t("fr-FR", "daily_option_stop"), exact: true }).click();
      await expect(option.getByRole("heading", { name: t("fr-FR", "daily_option_stop_title"), exact: true })).toBeVisible();
      await expect(option).toContainText(t("fr-FR", "daily_option_stop_consent"));
      await expect(option).toContainText("2030");
      await option.getByRole("button", { name: t("fr-FR", "daily_option_confirm_stop"), exact: true }).click();
      await expect(option.getByText(t("fr-FR", "daily_option_canceling"), { exact: true })).toBeVisible();
      await option.getByRole("button", { name: "Fermer", exact: true }).click();
      await chooseDailyCount(page, 3);
      assert.deepEqual((await snapshot(page)).writes, []);
      await page.evaluate("Object.assign(window.adminSettings.billingState,{status:'inactive',active:false,hasSubscriptionItem:false,willRenew:false,canStop:false,maxPublicationsPerDay:2,paidUntil:null,renewalAt:null})");
      await openDailyOption(page, true);
      await expect(option.getByText(t("fr-FR", "daily_option_inactive"), { exact: true })).toBeVisible();
      await option.getByRole("button", { name: "Fermer", exact: true }).click();
      await expect(dailyControl(page)).toHaveAccessibleName("Publications par jour 3 fois — Option inactive");
      assert.equal(await page.evaluate("window.adminSettings.configs.publish.publicationsPerDay"),3,"losing the option never replaces or saves the unsent draft");
      await chooseDailyCount(page,2);
      await expectDailyCount(page,2);
      const calls = await page.evaluate("window.adminSettings.billingRequests") as Array<{ method: string; body: Record<string, unknown> | null }>;
      assert.deepEqual(calls.map(call=>call.body?.action??"load"),["load","quote","confirm","load"]);
      assert.equal(calls[1].body!.enabled,false);
      assert.deepEqual({ errors, network }, { errors: [], network: [] });
    } finally { await browser.close(); }
  });
  test(`${engine.name()} can remove a residual billed item without a paid right, including after a Standard downgrade`, async () => {
    const browser = await engine.launch();
    try {
      for (const [edition,paidUntil] of [["premium",null],["standard","2020-01-01T10:00:00Z"]] as const) {
        const page = await browser.newPage({ viewport: { width: 375, height: 667 } });
        const { errors, network } = await mount(page, { admin: false, edition, complete: true });
        await page.evaluate(({edition,paidUntil})=>{
          const fixture=(window as unknown as {adminSettings:{billingState:Record<string,unknown>;billingConfirmState?:Record<string,unknown>;billingQuoteOverrides?:Record<string,unknown>}}).adminSettings;
          Object.assign(fixture.billingState,{eligible:edition==="premium",canManage:true,canStop:true,active:false,hasSubscriptionItem:true,willRenew:edition==="premium",maxPublicationsPerDay:edition==="premium"?2:1,paidUntil,status:"inactive"});
          fixture.billingQuoteOverrides={paidUntil};
          fixture.billingConfirmState={...fixture.billingState,hasSubscriptionItem:false,willRenew:false,canStop:false,renewalAt:null};
        },{edition,paidUntil});
        const draft=await page.evaluate("JSON.stringify(window.adminSettings.configs)");
        await openDailyOption(page, edition === "standard");
        const option=page.getByRole("dialog", { name:t("fr-FR","daily_option_title"),exact:true });
        await expect(option.getByText(t("fr-FR","daily_option_needs_attention"),{exact:true})).toBeVisible();
        assert.equal(await option.getByRole("button",{name:t("fr-FR","daily_option_review"),exact:true}).count(),0,"an existing item never offers a second purchase");
        await option.getByRole("button",{name:t("fr-FR","daily_option_stop"),exact:true}).click();
        await expect(option.getByText(t("fr-FR","daily_option_stop_no_access"),{exact:true})).toBeVisible();
        assert.equal(await option.getByText(t("fr-FR","daily_option_paid_until"),{exact:true}).count(),0,"stopping billing never promises an expired or revoked right");
        await option.getByRole("button",{name:t("fr-FR","daily_option_confirm_stop"),exact:true}).click();
        await expect(option.getByText(t("fr-FR",edition==="premium"?"daily_option_inactive":"daily_option_no_existing"),{exact:true})).toBeVisible();
        const calls=await page.evaluate("window.adminSettings.billingRequests") as Array<{method:string;body:Record<string,unknown>|null}>;
        assert.deepEqual(calls.map(call=>call.body?.action??"load"),["load","quote","confirm"]);
        assert.equal(calls[1].body!.enabled,false);
        assert.equal(await page.evaluate("JSON.stringify(window.adminSettings.configs)"),draft);
        assert.deepEqual((await snapshot(page)).writes,[]);
        if(edition==="standard"){
          assert.equal(await option.getByRole("button",{name:t("fr-FR","daily_option_review"),exact:true}).count(),0);
          await option.getByRole("button",{name:"Fermer",exact:true}).click();
          await page.evaluate("Object.assign(window.adminSettings.billingState,{status:'payment_pending',hasSubscriptionItem:true,canStop:false,pendingQuoteId:'pending_old',paymentUrl:'https://invoice.stripe.com/i/old'})");
          await openDailyOption(page, true);
          await expect(option.getByText(t("fr-FR","daily_option_pending"),{exact:true})).toBeVisible();
          assert.equal(await option.getByRole("link").count(),0,"Standard management never offers payment or activation for this Premium-only add-on");
        }
        assert.deepEqual({errors,network},{errors:[],network:[]});
        await page.close();
      }
    } finally { await browser.close(); }
  });
}

test("the paid option translates its review in all ten languages and keeps confirmation usable on small screens", async () => {
  const browser = await chromium.launch();
  try {
    for (const locale of locales) {
      const page = await browser.newPage({ viewport: { width: 320, height: 568 } });
      const { errors, network } = await mount(page, { admin: false, edition: "premium", complete: true, locale });
      await openDailyOption(page, false, locale);
      const option = page.getByRole("dialog", { name: t(locale, "daily_option_title"), exact: true });
      await option.getByRole("button", { name: t(locale, "daily_option_review"), exact: true }).click();
      const confirm = option.getByRole("button", { name: t(locale, "daily_option_confirm"), exact: true });
      await expect(confirm).toBeVisible();
      await expectHitTarget(confirm, 44);
      assert.ok(await option.evaluate(element => element.scrollWidth <= element.clientWidth + 1), locale);
      await expect(option.getByRole("heading", { name: t(locale, "daily_option_review_title"), exact: true })).toBeVisible();
      assert.equal(await page.evaluate("window.adminSettings.billingRequests.filter(item=>item.body?.action==='confirm').length"), 0);
      assert.deepEqual((await snapshot(page)).writes, []);
      assert.deepEqual({ errors, network }, { errors: [], network: [] });
      await page.close();
    }
  } finally { await browser.close(); }
});

test("billing review rejects foreign accounts, unsafe invoice links and expired quotes, and does not offer a purchase to a non-owner", async () => {
  const browser = await chromium.launch();
  try {
    for (const scenario of ["foreign", "invoice", "expired", "owner", "ineligible", "closed-read", "network", "contract"] as const) {
      const page = await browser.newPage({ viewport: { width: 375, height: 760 } });
      const { errors, network } = await mount(page, { admin: false, edition: "premium", complete: true });
      await page.evaluate(value => {
        const fixture = (window as unknown as { adminSettings: { billingState: Record<string, unknown>; billingQuoteOverrides?: Record<string, unknown>; billingHold?: boolean; billingNetworkFailure?: boolean } }).adminSettings;
        if (value === "foreign") fixture.billingState.accountId = "another-account";
        if (value === "invoice") Object.assign(fixture.billingState,{status:"payment_pending",paymentUrl:"https://invoice.stripe.com.evil.example/pay"});
        if (value === "expired") fixture.billingQuoteOverrides = { expiresAt: "2020-01-01T10:00:00Z" };
        if (value === "owner") fixture.billingState.canManage = false;
        if (value === "ineligible") fixture.billingState.eligible = false;
        if (value === "closed-read") fixture.billingHold = true;
        if (value === "network") fixture.billingNetworkFailure = true;
        if (value === "contract") Object.assign(fixture.billingState,{status:"unavailable",canManage:false,billingUnavailable:true,unavailableReason:"contract_not_editable"});
      }, scenario);
      await openDailyOption(page);
      const option = page.getByRole("dialog", { name: t("fr-FR", "daily_option_title"), exact: true });
      if (scenario === "closed-read") {
        await expect.poll(()=>page.evaluate("typeof window.adminSettings.releaseBilling")).toBe("function");
        await option.getByRole("button", { name: "Fermer", exact: true }).click();
        await page.evaluate("Object.assign(window.adminSettings.billingState,{status:'active',active:true,hasSubscriptionItem:true,willRenew:true,canStop:true,maxPublicationsPerDay:3,paidUntil:'2030-02-01T10:00:00Z'});window.adminSettings.billingHold=false;window.adminSettings.releaseBilling()");
        await dailyControl(page).click();
        const menu = page.getByRole("dialog", { name: "Publications par jour", exact: true });
        await expect(menu.getByRole("option", { name: "3 fois", exact: true })).toHaveCount(0);
        await expect(menu.getByRole("button", { name: "3 fois — Ajouter l’option", exact: true })).toBeVisible();
      } else if (scenario === "owner" || scenario === "ineligible" || scenario === "contract") {
        await expect(option.getByText(t("fr-FR", scenario === "contract" ? "daily_option_contract_not_editable" : scenario === "owner" ? "daily_option_owner_only" : "daily_option_premium_only"), { exact: true })).toBeVisible();
        if (scenario === "contract") assert.equal(await option.getByRole("alert").count(),0,"an unsupported contract is not presented as a temporary network failure");
        assert.equal(await option.getByRole("button", { name: t("fr-FR", "daily_option_review"), exact: true }).count(),0);
      } else {
        if (scenario === "expired") await option.getByRole("button", { name: t("fr-FR", "daily_option_review"), exact: true }).click();
        await expect(option.getByRole("alert")).toContainText(t("fr-FR", "daily_option_error"));
        assert.equal(await option.getByRole("link").count(),0);
        assert.equal(await option.getByRole("button", { name: t("fr-FR", "daily_option_confirm"), exact: true }).count(),0);
      }
      assert.equal(await page.evaluate("window.adminSettings.billingRequests.filter(item=>item.body?.action==='confirm').length"),0);
      assert.deepEqual((await snapshot(page)).writes, []);
      assert.deepEqual({ errors, network }, { errors: [], network: [] });
      await page.close();
    }
    const standard = await browser.newPage();
    await mount(standard, { admin: false, edition: "standard", complete: true });
    assert.equal(await standard.getByRole("button", { name: t("fr-FR", "daily_option_open"), exact: true }).count(),0);
    assert.equal(await standard.evaluate("window.adminSettings.billingRequests.length"),0);
    await standard.close();
  } finally { await browser.close(); }
});

test("one authorized reference person can save automatic video settings without inventing group consent", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const references = personReferences(1, null);
    const { errors } = await mount(page, { complete: true, edition: "premium", videoEnabled: true, mediaReferences: references });
    await expect(page.getByRole("checkbox", { name: /J’autorise l’animation/ })).toHaveCount(0);
    const save = page.getByRole("button", { name: "Enregistrer les réglages", exact: true });
    await expect(save).toBeEnabled();
    await save.click();
    await expect.poll(async () => (await snapshot(page)).saveState).toBe("saved");
    const value = await snapshot(page);
    assert.deepEqual(submittedReferences(value), references);
    assert.deepEqual(savedReferences(value), references);
    await page.evaluate("window.adminSettings.remount()");
    await expect(page.getByRole("checkbox", { name: /J’autorise l’animation/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Enregistrer les réglages", exact: true })).toBeEnabled();
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

for (const count of [2, 3]) test(`${count} reference people preserve Google consent and require an explicit HeyGen choice`, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const references = personReferences(count, "veo-lite");
    const { errors } = await mount(page, { complete: true, edition: "premium", videoEnabled: true, mediaReferences: references });
    const google = page.getByRole("checkbox", { name: /J’autorise l’animation.*Google Veo Lite/ });
    const heygen = page.getByRole("checkbox", { name: /J’autorise l’animation.*HeyGen/ });
    const save = page.getByRole("button", { name: "Enregistrer les réglages", exact: true });
    await expect(google).toBeChecked();
    await expect(heygen).not.toBeChecked();
    await expect(save).toBeEnabled();
    await save.click();
    await expect.poll(async () => (await snapshot(page)).saveState).toBe("saved");
    assert.deepEqual(submittedReferences(await snapshot(page)), references, "an ordinary save preserves the existing provider token");
    await page.evaluate("window.adminSettings.remount()");
    await expect(google).toBeChecked();
    await expect(heygen).not.toBeChecked();
    await heygen.check();
    await expect(google).not.toBeChecked();
    await expect(heygen).toBeChecked();
    await expect(save).toBeEnabled();
    await save.click();
    await expect.poll(async () => (await snapshot(page)).writes.length).toBe(2);
    await expect.poll(async () => (await snapshot(page)).saveState).toBe("saved");
    const explicitlyAuthorized = { ...references, animationProviderConsent: "heygen-avatar" };
    assert.deepEqual(submittedReferences(await snapshot(page)), explicitlyAuthorized);
    assert.deepEqual(savedReferences(await snapshot(page)), explicitlyAuthorized);
    await page.evaluate("window.adminSettings.remount()");
    await expect(google).not.toBeChecked();
    await expect(heygen).toBeChecked();
    await heygen.uncheck();
    await expect(save).toBeDisabled();
    await expect(google).not.toBeChecked();
    await expect(heygen).not.toBeChecked();
    await heygen.check();
    const general = page.getByRole("checkbox", { name: t("fr-FR", "media_references_consent"), exact: true });
    await general.uncheck();
    await expect(google).not.toBeChecked();
    await expect(heygen).not.toBeChecked();
    await expect(google).toBeDisabled();
    await expect(heygen).toBeDisabled();
    await expect(save).toBeDisabled();
    await general.check();
    await expect(google).not.toBeChecked();
    await expect(heygen).not.toBeChecked();
    await expect(save).toBeDisabled();
    assert.equal((await snapshot(page)).writes.length, 2, "revoking consent cannot submit a new settings write");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

const displayedShares = (group: Locator) => group.locator('[id^="agent-media-share-"]').allTextContents()
  .then(labels => labels.map(label => parseInt(label, 10)));

test("the seven publication checkboxes save automatic shares and reopen with the same selection", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const { errors } = await mount(page, { complete: true, edition: "premium" });
    const group = page.getByRole("group", { name: "Contenu privilégié", exact: true });
    const boxes = group.getByRole("checkbox");
    const titles = ["1 image IA", "3 images IA", "5 images IA", "Vidéo IA 8 s", "Banque iNrCy", "Médiathèque 1 image", "Médiathèque vidéo"];
    for (const [index, title] of titles.entries()) {
      await expect(boxes.nth(index)).toHaveAccessibleName(title);
      if (!await boxes.nth(index).isChecked()) await boxes.nth(index).tap();
      if (index === 4) assert.deepEqual(await displayedShares(group), [30, 20, 10, 10, 30, 0, 0], "the existing five choices retain their shares");
    }
    await expect(group.locator('button, input:not([type="checkbox"]), [role="spinbutton"], [role="slider"]')).toHaveCount(0);
    await expect(boxes.nth(2)).toHaveAccessibleDescription(/10\s*%/);
    assert.deepEqual(await displayedShares(group), [20, 20, 10, 5, 20, 20, 5]);
    await group.locator("#agent-media-share-carousel5").tap();
    assert.deepEqual(await displayedShares(group), [20, 20, 10, 5, 20, 20, 5]);
    await boxes.nth(1).uncheck();
    const ratios = await displayedShares(group);
    assert.equal(ratios[1], 0);
    assert.equal(ratios.reduce((sum, n) => sum + n, 0), 100);
    assert.deepEqual((await snapshot(page)).writes, []);
    await page.getByRole("button", { name: "Enregistrer les réglages", exact: true }).click();
    await expect.poll(async () => (await snapshot(page)).saveState).toBe("saved");
    const mix = (await snapshot(page)).saved.automations.publish.metadata.publicationMediaMix;
    assert.deepEqual(mix, { singleImage: ratios[0], carousel3: 0, carousel5: ratios[2], video8s: ratios[3], imageBank: ratios[4], librarySingle: ratios[5], libraryVideo: ratios[6] });
    await page.evaluate("window.adminSettings.remount()");
    await expect(boxes.nth(1)).not.toBeChecked();
    assert.deepEqual(await displayedShares(group), ratios);
    await boxes.nth(0).uncheck(); await boxes.nth(2).uncheck(); await boxes.nth(3).uncheck();
    await boxes.nth(5).uncheck(); await boxes.nth(6).uncheck();
    await expect(boxes.nth(4)).toBeChecked();
    await expect(boxes.nth(4)).toBeDisabled();
    assert.deepEqual(await displayedShares(group), [0, 0, 0, 0, 100, 0, 0]);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("opening an old custom mix shows automatic shares and saving without edits replaces the old weights", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const legacyMix = { singleImage: 40, carousel3: 30, carousel5: 0, video8s: 30, imageBank: 0 };
    const expected = { singleImage: 70, carousel3: 20, carousel5: 0, video8s: 10, imageBank: 0, librarySingle: 0, libraryVideo: 0 };
    const { errors } = await mount(page, { complete: true, edition: "premium", legacyMix });
    const group = page.getByRole("group", { name: "Contenu privilégié", exact: true });
    await expect(group.getByRole("checkbox", { checked: true })).toHaveCount(3);
    assert.deepEqual(await displayedShares(group), [70, 20, 0, 10, 0, 0, 0]);
    const initial = await snapshot(page);
    assert.deepEqual(initial.saved.automations.publish.publicationMediaMix, legacyMix);
    assert.deepEqual(initial.writes, []);
    await page.getByRole("button", { name: "Enregistrer les réglages", exact: true }).click();
    await expect.poll(async () => (await snapshot(page)).saveState).toBe("saved");
    const { writes, saved } = await snapshot(page);
    assert.equal(writes.length, 1);
    for (const settings of [writes[0].settings, saved]) {
      assert.deepEqual(settings.automations.publish.publicationMediaMix, expected);
      assert.deepEqual(settings.automations.publish.metadata.publicationMediaMix, expected);
    }
    await page.evaluate("window.adminSettings.remount()");
    await expect(group).toBeVisible();
    assert.deepEqual(await displayedShares(group), [70, 20, 0, 10, 0, 0, 0]);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

for (const engine of [chromium, webkit]) test(`${engine.name()} keyboard navigation keeps the entire focused option and share visible on phones`, async () => {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 640 } });
    const { errors } = await mount(page, { complete: true, edition: "premium" });
    const card = page.locator(`.${agentStyles.settingsPreferredMediaFullWidth}`);
    const boxes = card.getByRole("checkbox");
    await boxes.nth(1).check();
    await boxes.first().focus();
    for (const [step, index] of [1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1, 0].entries()) {
      await page.keyboard.press(step < 6 ? "Tab" : "Shift+Tab");
      const box = boxes.nth(index);
      await expect(box).toBeFocused();
      const visible = await box.evaluate(el => {
        const item = el.closest("label")!.parentElement!;
        const rect = item.getBoundingClientRect();
        const strip = item.parentElement!.getBoundingClientRect();
        return rect.left >= strip.left - 1 && rect.right <= strip.right + 1;
      });
      assert.ok(visible, `checkbox ${index} and its share are visible together`);
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("all seven formats fit on one row above their shares in the actual desktop settings in ten languages", async () => {
  const browser = await chromium.launch();
  try {
    for (const locale of [...locales, "tr-TR"]) {
      const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
      const { errors } = await mount(page, { complete: true, edition: "premium", locale });
      const card = page.locator(`.${agentStyles.settingsPreferredMediaFullWidth}`);
      await expect(card.locator("#agent-media-mix-hint")).toHaveText(t(locale, "preferred_media_hint"));
      await expect(card.getByRole("group")).toHaveAccessibleDescription(t(locale, "preferred_media_hint"));
      for (const width of [1024, 1280, 1440, 1920, 2560]) {
        await page.setViewportSize({ width, height: width === 1024 ? 768 : 900 });
        const aligned = await card.evaluate(element => {
          const row = element.querySelector("fieldset > div")!;
          const bounds = row.getBoundingClientRect();
          const items = Array.from(row.children);
          const top = items[0].getBoundingClientRect().top;
          const percentageTop = items[0].lastElementChild!.getBoundingClientRect().top;
          return items.length === 7 && row.scrollWidth <= row.clientWidth + 1 && items.every(item => {
            const box = item.getBoundingClientRect();
            const label = item.querySelector("label")!.getBoundingClientRect();
            const share = item.lastElementChild!.getBoundingClientRect();
            return Math.abs(box.top - top) < 1 && Math.abs(share.top - percentageTop) < 1
              && label.bottom <= share.top + 1 && box.left >= bounds.left - 1 && box.right <= bounds.right + 1;
          });
        });
        assert.ok(aligned, `seven visible columns in ${locale} at ${width}px`);
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});

test("the read-only shares stay aligned with Planning and update only by toggling a checkbox", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const { errors } = await mount(page, { complete: true, edition: "premium" });
    const media = page.locator(`.${agentStyles.settingsPreferredMediaFullWidth}`);
    const planning = page.locator(`.${agentStyles.settingsScheduleGrid}`);
    const frame = (await media.boundingBox())!;
    assert.ok(frame.height <= 205, `The media card should fit next to Planning, height=${frame.height}`);
    assert.equal(frame.height, (await planning.boundingBox())!.height);
    for (const box of await media.getByRole("checkbox").all()) if (!await box.isChecked()) await box.check();
    const third = media.getByRole("checkbox", { name: "5 images IA", exact: true });
    await third.focus();
    await third.press("ArrowRight");
    assert.deepEqual(await displayedShares(media), [20, 20, 10, 5, 20, 20, 5]);
    await third.press("Space");
    await expect(third).not.toBeChecked();
    assert.equal((await displayedShares(media))[2], 0);
    await third.press("Space");
    await expect(third).toBeChecked();
    assert.deepEqual(await displayedShares(media), [20, 20, 10, 5, 20, 20, 5]);
    assert.equal((await media.boundingBox())!.height, frame.height);
    assert.deepEqual((await snapshot(page)).writes, []);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("pending settings persistence disables the complete form and cannot submit a second save", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const { errors } = await mount(page, { complete: true, edition: "premium" });
    const video = page.getByRole("checkbox", { name: new RegExp(t("fr-FR", "publication_media_video")) });
    await video.check();
    await page.evaluate("window.adminSettings.deferSave=true");
    await page.getByRole("button", { name: t("fr-FR", "enregistrer_les_reglages_a47974c5"), exact: true }).click();
    await expect(video).toBeDisabled();
    await expect(page.getByRole("group", { name: "Contenu privilégié", exact: true }).getByRole("checkbox", { disabled: true })).toHaveCount(7);
    await expect(page.getByRole("button", { name: t("fr-FR", "fermer_5ab4ec64"), exact: true })).toBeDisabled();
    await page.evaluate("void window.adminSettings.save()");
    assert.equal((await snapshot(page)).writes.length, 1);
    assert.equal((await snapshot(page)).saveState, "saving");
    await page.evaluate("window.adminSettings.releaseSave()");
    await expect.poll(async () => (await snapshot(page)).saveState).toBe("saved");
    assert.equal((await snapshot(page)).writes.length, 1);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

async function expectHitTarget(target: Locator, minimumHeight = 0, scroll = true) {
  if (scroll) await target.scrollIntoViewIfNeeded();
  const result = await target.evaluate((element, minimum) => {
    const box = element.getBoundingClientRect(), center = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return {
      visible: box.left >= -1 && box.right <= innerWidth + 1 && box.top >= -1 && box.bottom <= innerHeight + 1,
      tappable: box.width >= 20 && box.height + 0.01 >= minimum,
      hit: element.contains(center), actual: center?.tagName, size: [Math.round(box.width), Math.round(box.height)],
    };
  }, minimumHeight);
  assert.ok(result.visible && result.hit && result.tappable, `${target}: ${JSON.stringify(result)}`);
}

test("ideas, generation and settings take clicks during loading without allowing premature edits or saves", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 667 } });
    const { errors, network } = await mount(page, { complete: true, workspace: true, edition: "premium", loadState: "loading", hasCachedSettings: true });
    const ideas = page.getByRole("button", { name: "Idées", exact: true });
    const generate = page.getByRole("button", { name: "Générer", exact: true });
    const open = page.getByRole("button", { name: "Réglages", exact: true });
    const dialog = page.getByRole("dialog", { name: "Réglages — Publier", exact: true });
    const frequency = dialog.getByRole("combobox", { name: /^Jours de publication/ });
    const save = dialog.getByRole("button", { name: "Enregistrer les réglages" });
    await expect(page.getByRole("button", { name: "Activer l’automatisation" })).toBeDisabled();
    await expect(ideas).toBeEnabled();
    await ideas.click();
    await expect(generate).toBeEnabled();
    await generate.click();
    assert.deepEqual(await page.evaluate("window.adminSettings.actions"), ["ideas", "prepare:publish"]);
    await expect(open).toBeEnabled();
    await open.click();
    await expect(frequency).toBeDisabled();
    await expect(save).toBeDisabled();
    await dialog.getByRole("button", { name: "Fermer", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await open.click();
    await page.evaluate("window.adminSettings.setLoadState('ready')");
    await expect(frequency).toBeEnabled();
    await expect(save).toBeEnabled();
    assert.deepEqual((await snapshot(page)).writes, []);
    await save.click();
    await expect(dialog).toHaveCount(0);
    const { writes } = await snapshot(page);
    assert.equal(writes.length, 1);
    assert.notEqual(writes[0].confirmPublicationSettings, true, "unchanged settings need no cycle confirmation");
    assert.deepEqual({ errors, network }, { errors: [], network: [] });
  } finally { await browser.close(); }
});

test("a failed settings load without a cached copy offers a retry before editing", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 667 } });
    const { errors, network } = await mount(page, { complete: true, workspace: true, edition: "premium", loadState: "error" });
    await page.getByRole("button", { name: "Réglages", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Réglages — Publier", exact: true });
    const retry = dialog.getByRole("button", { name: t("fr-FR", "settings_retry") });
    const frequency = dialog.getByRole("combobox", { name: /^Jours de publication/ });
    await expectHitTarget(retry);
    await expect(frequency).toHaveCount(0);
    await retry.click();
    await expect(retry).toHaveCount(0);
    await expect(dialog.getByRole("status")).toHaveText(t("fr-FR", "synchronisation_60a2d2da"));
    await expect(frequency).toHaveCount(0);
    await page.evaluate("window.adminSettings.setLoadState('ready')");
    await expect(frequency).toBeEnabled();
    assert.deepEqual((await snapshot(page)).writes, []);
    assert.deepEqual({ errors, network }, { errors: [], network: [] });
  } finally { await browser.close(); }
});

test("a settings 409 keeps the draft on cancel and resubmits exactly the selected cycle above the dashboard dock", async context => {
  const browser = await chromium.launch();
  try {
    for (const [width, height, cycle, mode] of [
      [1440, 800, "active", "next_cycle"], [375, 667, "active", "now"],
      [844, 390, "first", "next_cycle"], [320, 568, "cannot-defer", "now"],
    ] as const) {
      await context.test(`${width} × ${height} — ${cycle} — ${mode}`, async () => {
        const page = await browser.newPage({ viewport: { width, height } });
        try {
          const { errors, network } = await mount(page, { complete: true, workspace: true, edition: "premium", enabled: true, cycle });
          await page.getByRole("button", { name: "Réglages", exact: true }).click();
          const dialog = page.getByRole("dialog", { name: "Réglages — Publier", exact: true });
          const frequency = dialog.getByRole("combobox", { name: /^Jours de publication/ });
          const save = dialog.getByRole("button", { name: "Enregistrer les réglages" });
          const impact = page.getByRole("dialog", { name: t("fr-FR", "choisir_quand_appliquer_les_nouveaux_reglages_7448000b") });
          const next = impact.getByRole("button", { name: t("fr-FR", "appliquer_au_prochain_cycle_4bf28644") });
          const now = impact.getByRole("button", { name: t("fr-FR", "appliquer_maintenant_e43ceda4") });
          const cancel = impact.getByRole("button", { name: "Annuler" });
          await frequency.selectOption({ label: t("fr-FR", "agent_publish_days_daily") });
          const edited = await frequency.inputValue();
          await save.click();
          await expect(impact).toBeVisible();
          assert.ok(await impact.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "no horizontal overflow");
          for (const action of [next, now, cancel]) await expectHitTarget(action, 44, false);
          if (width <= 1100) {
            const dock = await page.locator(`.${navStyles.bar}`).boundingBox(), buttons = await impact.locator(`.${agentStyles.settingsImpactActions}`).boundingBox();
            assert.ok(dock && buttons && buttons.y + buttons.height <= dock.y + 1, "all controls fit above the bottom navigation");
          }
          if (cycle === "first") await expect(impact).toContainText(t("fr-FR", "settings_impact_no_current"));
          if (cycle === "cannot-defer") {
            await expect(impact).toContainText(t("fr-FR", "settings_defer_unavailable"));
            await expect(next).toBeDisabled();
          } else await expect(next).toBeEnabled();
          await cancel.click();
          await expect(impact).toHaveCount(0);
          await expect(frequency).toHaveValue(edited);
          const cancelled = await snapshot(page);
          assert.equal(cancelled.saved.automations.publish.frequency, "weekly");
          assert.equal(cancelled.writes.length, 1);
          assert.equal(cancelled.writes[0].confirmPublicationSettings, true);
          assert.equal(cancelled.writes[0].editorialPlanApplyMode, undefined);
          await save.click();
          await (mode === "now" ? now : next).click();
          await expect(impact).toHaveCount(0);
          await expect(dialog).toHaveCount(0);
          const { writes, saved, saveState } = await snapshot(page);
          assert.equal(saveState, "saved");
          assert.deepEqual(writes.map(write => write.editorialPlanApplyMode), [undefined, undefined, mode]);
          assert.equal(writes[2].confirmPublicationSettings, true);
          assert.deepEqual(writes[2].settings, writes[1].settings, "the confirmation keeps the exact submitted draft");
          assert.equal(saved.automations.publish.frequency, "daily");
          assert.deepEqual({ errors, network }, { errors: [], network: [] });
        } finally { await page.close(); }
      });
    }
  } finally { await browser.close(); }
});

test("complete publication settings modal keeps its cards, text, popup selections and footer usable at phone, tablet and desktop sizes", async context => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const [width, height] of [[320, 568], [375, 667], [400, 811], [768, 1024], [1440, 900]]) {
      await context.test(`${width} × ${height}`, async () => {
        const page = await browser.newPage({ viewport: { width, height } });
        try {
          const { errors } = await mount(page, { complete: true });
          const dialog = page.getByRole("dialog", { name: "Réglages — Publier", exact: true });
          const scrollArea = dialog.locator(`.${agentStyles.publishSettingsLayout}`);
          const save = dialog.getByRole("button", { name: "Enregistrer les réglages" });
          const close = dialog.getByRole("button", { name: "Fermer", exact: true });
          const cards = ["settingsScheduleGrid", "settingsPreferredMediaFullWidth", "settingsChannelsCard", "settingsThemesCard", "settingsReferenceCard", "settingsValidationCard"].map(key => dialog.locator(`.${agentStyles[key]}`));
          assert.equal(await dialog.isVisible(), true);
          await expectHitTarget(close, width <= 1100 ? 44 : 32);
          await expectHitTarget(save, 40);
          const fixedFooter = await save.boundingBox();
          assert.equal(await scrollArea.evaluate(element => element.scrollWidth <= element.clientWidth + 1), true, "no horizontal scroll inside settings");
          const rects = await Promise.all(cards.map(card => card.boundingBox()));
          for (const [index, rect] of rects.entries()) {
            assert.ok(rect && rect.width > 0 && rect.height > 0 && rect.x >= -1 && rect.x + rect.width <= width + 1, `card ${index} inside the viewport width`);
            for (const next of rects.slice(index + 1)) {
              assert.ok(next && (rect.y + rect.height <= next.y + 1 || next.y + next.height <= rect.y + 1 || rect.x + rect.width <= next.x + 1 || next.x + next.width <= rect.x + 1), `card ${index} overlaps a sibling`);
            }
          }
          const frequency = dialog.getByRole("combobox", { name: /^Jours de publication/i });
          const horizon = dialog.getByRole("combobox", { name: /Contenus préparés à l’avance/i });
          await expectHitTarget(frequency, 40);
          await frequency.selectOption({ label: t("fr-FR", "agent_publish_days_daily") });
          await expectHitTarget(horizon, 40);
          await horizon.selectOption("30");
          for (const control of [frequency, horizon]) {
            const textFits = await control.evaluate(element => {
              const select = element as HTMLSelectElement, css = getComputedStyle(select);
              const canvas = document.createElement("canvas").getContext("2d")!;
              canvas.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
              return { font: parseFloat(css.fontSize), text: canvas.measureText(select.selectedOptions[0].text).width, available: select.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) };
            });
            assert.ok(textFits.font >= 12 && textFits.text <= textFits.available + 1, `selected text must fit ${control}: ${JSON.stringify(textFits)}`);
          }
          for (const [index, label] of ["Planning", "Canaux", "Thèmes"].entries()) {
            const card = cards[[0, 2, 3][index]], trigger = card.getByRole("button", { name: new RegExp(`^${label}`) });
            const panel = page.getByRole("dialog", { name: label, exact: true });
            await expectHitTarget(trigger, width <= 400 ? 44 : 32);
            const closedHeight = (await card.boundingBox())!.height;
            await trigger.click();
            await panel.waitFor();
            const box = await panel.boundingBox();
            const frame = (await dialog.boundingBox())!;
            assert.ok(box && box.x >= frame.x - 1 && box.y >= frame.y - 1 && box.x + box.width <= frame.x + frame.width + 1 && box.y + box.height <= frame.y + frame.height + 1, `${label} stays inside the settings frame above mobile navigation`);
            assert.equal((await card.boundingBox())!.height, closedHeight, `${label} opens above the cards`);
            if (index === 0) {
              const last = panel.getByRole("combobox", { name: "Horaire 7", exact: true });
              await expectHitTarget(last, 32);
              await last.selectOption("14:00");
              assert.equal(await last.inputValue(), "14:00");
            } else {
              const option = panel.getByRole("checkbox").last();
              const row = option.locator("xpath=ancestor::label[1]");
              await expectHitTarget(row, 32);
              const wasSelected = await option.isChecked();
              await row.click();
              assert.equal(await option.isChecked(), !wasSelected, label);
            }
            await page.keyboard.press("Escape");
            await panel.waitFor({ state: "hidden" });
            await expect(trigger).toHaveAttribute("aria-expanded", "false");
            await expect(trigger).toBeFocused();
          }
          const mediaGroup = cards[1].getByRole("group", { name: t("fr-FR", "preferred_media_title"), exact: true });
          await expect(mediaGroup.getByRole("checkbox")).toHaveCount(7);
          const fiveImages = mediaGroup.getByRole("checkbox", { name: t("fr-FR", "publication_media_five_images"), exact: true });
          const hitArea = fiveImages.locator("..");
          await expectHitTarget(hitArea, width <= 400 ? 44 : 32);
          await fiveImages.check();
          const shares = await displayedShares(mediaGroup);
          assert.ok(shares[2] > 0);
          assert.equal(shares.reduce((sum, n) => sum + n, 0), 100);
          await expect(fiveImages).toHaveAccessibleDescription(new RegExp(shares[2] + "\\s*%"));
          const informationLabel = JSON.parse(read("messages/fr-FR/media.json")).ai_generator_reference_information;
          const referenceHelp = cards[4].getByRole("button", { name: informationLabel, exact: true });
          await expect(referenceHelp).toHaveCount(2);
          for (const help of await referenceHelp.all()) {
            await expectHitTarget(help, width <= 400 ? 44 : 20);
            await help.click();
            const tip = page.getByRole("dialog", { name: informationLabel, exact: true });
            await expect(tip).toBeVisible();
            await expectHitTarget(tip.locator("p"));
            await page.keyboard.press("Escape");
            await expect(tip).toBeHidden();
          }
          const library = cards[4].getByRole("button", { name: "Médiathèque", exact: true });
          await library.click();
          const libraryDialog = page.locator("[data-media-library-picker]");
          await expect(libraryDialog).toBeVisible();
          const libraryClose = libraryDialog.getByRole("button", { name: "Fermer", exact: true }).first();
          await expectHitTarget(libraryClose);
          await libraryClose.click();
          await expect(libraryDialog).toBeHidden();
          await expect(library).toBeFocused();
          await scrollArea.evaluate(element => { element.scrollTop = element.scrollHeight; });
          if (width <= 400) assert.ok(await scrollArea.evaluate(element => element.scrollTop > 0), "the settings body scrolls to the final cards");
          const footerAfterScroll = (await save.boundingBox())!;
          assert.ok(fixedFooter && Math.abs(fixedFooter.y - footerAfterScroll.y) <= 1, "save stays visible while settings scroll");
          const validationSelect = cards[5].getByRole("combobox");
          await expectHitTarget(validationSelect, 40);
          await validationSelect.selectOption({ label: t("fr-FR", "agent_admin_publish_without_approval") });
          await expectHitTarget(save, 40);
          assert.deepEqual((await snapshot(page)).writes, []);
          await save.click();
          await page.waitForFunction("window.adminSettings.snapshot().writes.length === 1");
          const publish = (await snapshot(page)).saved.automations.publish;
          assert.equal(publish.validationMode, "admin_automatic_publish");
          assert.equal(publish.frequency, "daily");
          await expect(dialog).toBeHidden();
          await page.evaluate("window.adminSettings.remount()");
          await expect(dialog).toBeVisible();
          await expect(horizon).toHaveValue("30");
          await expectHitTarget(close, width <= 1100 ? 44 : 32);
          await close.click();
          await dialog.waitFor({ state: "hidden" });
          assert.deepEqual(errors, []);
        } finally { await page.close(); }
      });
    }
  } finally { await browser.close(); }
});

test("the Planning card follows the same column edges as its neighbours with the schedule opened and closed", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await mount(page, { complete: true });
    const dialog = page.getByRole("dialog", { name: "Réglages — Publier", exact: true });
    const planning = dialog.locator(`.${agentStyles.settingsScheduleGrid}`);
    const references = dialog.locator(`.${agentStyles.settingsReferenceCard}`);
    const generation = dialog.locator(`.${agentStyles.settingsPreferredMediaFullWidth}`);
    const toggle = planning.getByRole("button", { name: "Planning", exact: true });
    for (const [width, height] of [[320, 568], [390, 844], [700, 820], [759, 900], [760, 900], [761, 900], [1024, 768], [1240, 900], [1241, 819], [1440, 900], [1920, 1080]]) {
      await page.setViewportSize({ width, height });
      for (const expanded of [false, true]) {
        await expect(toggle).toHaveAttribute("aria-expanded", String(expanded));
        const [card, sameColumn, sibling] = await Promise.all([planning.boundingBox(), references.boundingBox(), generation.boundingBox()]);
        assert.ok(card && sameColumn && sibling);
        assert.ok(Math.abs(card.x - sameColumn.x) <= 1 && Math.abs(card.width - sameColumn.width) <= 1 && Math.abs(card.width - sibling.width) <= 1,
          `${width} × ${height} expanded=${expanded}: planning ${card.x}/${card.width}, references ${sameColumn.x}/${sameColumn.width}, generation ${sibling.x}/${sibling.width}`);
        if (!expanded) await toggle.click();
      }
      await page.keyboard.press("Escape");
    }
  } finally { await browser.close(); }
});

test("Basic keeps manual publication, except for the existing scoped administrator access", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const [role, admin, browserAccount] of [["admin", true, "account-admin"], ["pro", false, "account-admin"], ["staff", false, "account-admin"], ["reviewer", false, "account-admin"], ["admin on pro account", false, "account-admin"], ["scope changing to pro", true, "account-pro"]] as const) {
      const page = await browser.newPage(), h = await mount(page, { admin, browserAccount });
      const allowed = role === "admin";
      assert.equal(await page.getByRole("option", { name: t("fr-FR", "agent_publish_days_daily"), exact: true }).count(), Number(allowed), role);
      assert.equal(await page.getByRole("option", { name: t("fr-FR", "agent_admin_publish_without_approval"), exact: true }).count(), Number(allowed), role);
      const state = await snapshot(page);
      assert.equal(state.saved.automations.publish.enabled, false);
      assert.equal(state.saved.automations.publish.frequency, "weekly");
      assert.equal(state.saved.automations.publish.validationMode, "notify_before_validation");
      assert.deepEqual(state.writes, [], "rendering never enables or saves an option");
      if (allowed) {
        await page.evaluate("window.adminSettings.switchBrowserAccount('account-pro')");
        await page.waitForFunction(() => !Array.from(document.querySelectorAll('option')).some(option => option.value === "Publier tous les jours"));
        assert.equal(await page.getByRole("option", { name: t("fr-FR", "agent_admin_publish_without_approval"), exact: true }).count(), 0, "the real account-change event removes both admin choices");
        assert.deepEqual((await snapshot(page)).writes, [], "account changes never autosave");
      }
      assert.deepEqual(h.errors, []); assert.deepEqual(h.network, []); await page.close();
    }
    for (const automationKey of ["grow", "loyalty", "stats"]) {
      const page = await browser.newPage(); await mount(page, { automationKey });
      assert.equal(await page.getByRole("option", { name: t("fr-FR", "agent_publish_days_daily"), exact: true }).count(), 0);
      assert.equal(await page.getByRole("option", { name: t("fr-FR", "agent_admin_publish_without_approval"), exact: true }).count(), 0); await page.close();
    }
  } finally { await browser.close(); }
});

test("Standard shows two disabled Premium frequencies and can save automatic approval in all nine languages", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const locale of locales) {
      const page = await browser.newPage({ viewport: { width: 375, height: 760 }, isMobile: true, hasTouch: true });
      try {
        const h = await mount(page, { admin: false, edition: "standard", locale, complete: true });
        const frequency = page.getByRole("button", { name: new RegExp(`^${t(locale, "agent_publish_days")}`) });
        await frequency.click();
        const list = page.getByRole("listbox");
        await expect(list).toBeVisible();
        await expect(list.getByRole("option", { disabled: true })).toHaveCount(2);
        for (const key of ["agent_publish_days_five_weekly", "agent_publish_days_daily"]) {
          const label = new IntlMessageFormat(catalog(locale).agent_publish_premium_frequency, locale).format({ frequency: t(locale, key) });
          const locked = list.getByRole("option", { name: String(label), exact: true });
          await expect(locked).toBeDisabled();
          await locked.scrollIntoViewIfNeeded();
          const crown = locked.locator("svg[aria-hidden=true]");
          await expect(crown).toBeVisible();
          const geometry = await crown.boundingBox();
          assert.ok(geometry && geometry.width >= 14 && geometry.height >= 14);
          await expectHitTarget(locked, 44);
        }
        await page.keyboard.press("Escape");
        await expect(list).toBeHidden();
        await expect(frequency).toBeFocused();
        const validation = page.getByRole("combobox", { name: new RegExp(`^${t(locale, "validation_dd74d182")}`) });
        await validation.selectOption({ label: t(locale, "agent_admin_publish_without_approval") });
        assert.equal(await page.evaluate("window.adminSettings.save()"), true);
        const saved = (await snapshot(page)).saved;
        assert.equal(saved.automations.publish.frequency, "weekly");
        assert.equal(saved.automations.publish.validationMode, "admin_automatic_publish");
        assert.equal(saved.globalEnabled, false);
        await page.evaluate("window.adminSettings.remount()");
        await expect(validation).toHaveValue("Publier sans validation préalable");
        assert.deepEqual(h.errors, []);
      } finally { await page.close(); }
    }
    const downgraded = await browser.newPage();
    try {
      await mount(downgraded, { admin: false, edition: "premium", serverAccess: { highFrequency: false, automaticPublish: true } });
      const trigger = downgraded.getByRole("button", { name: /^Jours de publication/ });
      await trigger.click();
      await expect(downgraded.getByRole("option", { name: "5 jours par semaine — Premium", exact: true })).toBeDisabled();
      await downgraded.keyboard.press("Escape");
      await expect(downgraded.getByRole("option", { name: "Publier sans validation préalable", exact: true })).toHaveJSProperty("disabled", false);
    } finally { await downgraded.close(); }
  } finally { await browser.close(); }
});

for (const engine of [chromium,webkit]) test(`${engine.name()} server-limited Premium planning keeps locked frequencies and billing review usable in its compact view`,async()=>{
  const browser=await engine.launch();
  try{
    const page=await browser.newPage();
    const {errors,network}=await mount(page,{admin:false,edition:"premium",serverAccess:{highFrequency:false,automaticPublish:true}});
    const frequency=page.getByRole("button",{name:/^Jours de publication/});
    await frequency.click();
    await expect(page.getByRole("option",{name:"5 jours par semaine — Premium",exact:true})).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("option",{name:"Publier sans validation préalable",exact:true})).toHaveJSProperty("disabled",false);
    await openDailyOption(page);
    const billing=page.getByRole("dialog",{name:t("fr-FR","daily_option_title"),exact:true});
    await expect(billing.getByRole("button",{name:t("fr-FR","daily_option_review"),exact:true})).toBeVisible();
    await billing.getByRole("button",{name:"Fermer",exact:true}).click();
    assert.deepEqual((await snapshot(page)).writes,[]);
    assert.equal(await page.evaluate("window.adminSettings.billingRequests.filter(item=>item.method!=='GET').length"),0);
    assert.deepEqual({errors,network},{errors:[],network:[]});
  }finally{await browser.close();}
});

test("Standard desktop frequency choices expose Premium crowns and skip locked choices with the keyboard", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const h = await mount(page, { admin: false, edition: "standard", complete: true });
    const trigger = page.getByRole("button", { name: /^Jours de publication/ });
    const list = page.getByRole("dialog", { name: "Jours de publication", exact: true }).getByRole("listbox");
    const weekly = list.getByRole("option", { name: "1 jour par semaine", exact: true });
    await trigger.focus();
    await trigger.press("Enter");
    await expect(weekly).toBeFocused();
    await expect(weekly).toHaveAttribute("aria-selected", "true");
    for (const name of ["5 jours par semaine — Premium", "Tous les jours — Premium"]) {
      const locked = list.getByRole("option", { name, exact: true });
      await locked.hover();
      await expect(locked).toBeDisabled();
      await expect(locked.locator("svg[aria-hidden=true]")).toBeVisible();
      const rect = await locked.boundingBox();
      assert.ok(rect);
      await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
      await expect(list).toBeVisible();
      await expect(weekly).toHaveAttribute("aria-selected", "true");
    }
    await weekly.focus();
    await page.keyboard.press("ArrowDown");
    const twice = list.getByRole("option", { name: "2 jours par semaine", exact: true });
    await expect(twice).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(list.getByRole("option", { name: "3 jours par semaine", exact: true })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(list.getByRole("option", { name: "1 date par mois", exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(list).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAccessibleName("Jours de publication 1 jour par semaine");
    await trigger.press("Space");
    await expect(weekly).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(twice).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(list).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAccessibleName("Jours de publication 2 jours par semaine");
    assert.deepEqual((await snapshot(page)).writes, []);
    assert.equal(await page.evaluate("window.adminSettings.save()"), true);
    assert.equal((await snapshot(page)).saved.automations.publish.frequency, "twice_weekly");
    assert.deepEqual(h.errors, []);
  } finally { await browser.close(); }
});

test("Premium accounts can edit five distinct weekly days, save their times and reopen the schedule", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const [edition, timezoneId] of [["premium", "UTC"], ["premium", "America/Los_Angeles"]] as const) {
      const page = await browser.newPage({ viewport: { width: 375, height: 760 }, isMobile: true, hasTouch: true, timezoneId });
      try {
        const h = await mount(page, { admin: false, edition, complete: true });
        const frequency = page.getByRole("combobox", { name: /^Jours de publication/ });
        await expect(frequency.getByRole("option", { name: "Tous les jours", exact: true })).toHaveJSProperty("disabled", false);
        await frequency.selectOption({ label: "5 jours par semaine" });
        const planning = page.getByRole("button", { name: "Planning", exact: true });
        await planning.click();
        const weekdays = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi"];
        for (const [index, day] of weekdays.entries()) {
          await expect(page.getByRole("combobox", { name: `Jour ${index + 1}`, exact: true })).toHaveValue(day);
        }
        const fifthDay = page.getByRole("combobox", { name: "Jour 5", exact: true });
        const fifthTime = page.getByRole("combobox", { name: "Horaire 5", exact: true });
        await expect(fifthDay.getByRole("option", { name: "Lundi", exact: true })).toHaveJSProperty("disabled", true);
        await fifthDay.selectOption("Samedi");
        await fifthTime.selectOption("14:00");
        await fifthTime.press("Escape");
        assert.equal(await page.evaluate("window.adminSettings.save()"), true);
        const publish = (await snapshot(page)).saved.automations.publish;
        assert.equal(publish.frequency, "five_times_weekly");
        assert.equal((publish.metadata.scheduleSlots as unknown[]).length, 5);
        // The calendar submits UTC instants. The Paris account owns the weekday and time.
        const moved = await page.evaluate("window.adminSettings.moveCalendarSlot('2030-01-13T15:30:00Z','2030-01-08T08:00:00Z')") as { scheduleSlots: { day: string; time: string }[] };
        assert.deepEqual(moved.scheduleSlots.map(slot => slot.day), ["Lundi", "Dimanche", "Mercredi", "Jeudi", "Samedi"]);
        assert.deepEqual(moved.scheduleSlots[1], { day: "Dimanche", time: "16:30" });
        assert.deepEqual(moved.scheduleSlots[4], { day: "Samedi", time: "14:00" });
        const summer = await page.evaluate("window.adminSettings.moveCalendarSlot('2030-07-06T22:30:00Z','2030-07-02T07:00:00Z')") as typeof moved;
        assert.deepEqual(summer.scheduleSlots[1], { day: "Dimanche", time: "00:30" });
        await page.evaluate("window.adminSettings.remount()");
        await expect(frequency).toHaveValue("5 fois par semaine");
        await planning.click();
        await expect(fifthDay).toHaveValue("Samedi");
        await expect(fifthTime).toHaveValue("14:00");
        assert.deepEqual(h.errors, []);
      } finally { await page.close(); }
    }
  } finally { await browser.close(); }
});

test("actual admin controls translate all nine languages and save/reload both opt-ins while preserving an explicitly active automation", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const locale of locales) {
      const page = await browser.newPage(), h = await mount(page, { locale, enabled: true });
      const frequency = page.getByRole("combobox", { name: new RegExp(`^${t(locale, "agent_publish_days")}`) });
      const validation = page.getByRole("combobox", { name: new RegExp(`^${t(locale, "validation_dd74d182")}`) });
      await frequency.selectOption({ label: t(locale, "agent_publish_days_daily") });
      await validation.selectOption({ label: t(locale, "agent_admin_publish_without_approval") });
      assert.equal(await page.getByRole("combobox", { name: t(locale, "jour_240ce85d"), exact: true }).count(), 0, locale);
      await page.getByRole("button", { name: t(locale, "settings_section_planning"), exact: true }).click();
      const time = page.getByRole("combobox", { name: `${t(locale, "horaire_db0addb3")} 1`, exact: true });
      await time.selectOption("14:00");
      assert.equal(await frequency.getAttribute("aria-describedby"), "agent-publish-daily-hint");
      assert.equal(await validation.getAttribute("aria-describedby"), "agent-publish-without-approval-hint");
      assert.equal(await page.locator("#agent-publish-daily-hint").textContent(), t(locale, "agent_admin_publish_daily_hint"));
      assert.equal(await page.locator("#agent-publish-without-approval-hint").textContent(), t(locale, "agent_admin_publish_without_approval_hint"));
      assert.deepEqual((await snapshot(page)).writes, [], "selecting opt-ins does not autosave");
      assert.equal(await page.evaluate("window.adminSettings.save()"), true);
      const state = await snapshot(page), publish = state.writes[0].settings.automations.publish;
      assert.equal(publish.frequency, "daily", locale); assert.equal(publish.validationMode, "admin_automatic_publish", locale); assert.equal(publish.time, "14:00", locale);
      assert.equal(publish.enabled, true, "saving scheduling preferences preserves the previously enabled automation");
      await page.evaluate("window.adminSettings.remount()");
      await page.waitForFunction(label => document.querySelector<HTMLSelectElement>('select[aria-describedby="agent-publish-daily-hint"]')?.value === label, "Publier tous les jours");
      assert.equal(await validation.inputValue(), "Publier sans validation préalable", locale);
      await page.getByRole("button", { name: t(locale, "settings_section_planning"), exact: true }).click();
      assert.equal(await time.inputValue(), "14:00", locale);
      assert.equal((await snapshot(page)).writes.length, 1);
      assert.deepEqual(h.errors, []); assert.deepEqual(h.network, []); await page.close();
    }
  } finally { await browser.close(); }
});

test("inactive admin publication automation saves both preferences before activation without enabling or authorizing execution in every language", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const locale of locales) {
      const page = await browser.newPage(), h = await mount(page, { locale });
      const validation = page.getByRole("combobox", { name: new RegExp(`^${t(locale, "validation_dd74d182")}`) });
      const automatic = validation.getByRole("option", { name: t(locale, "agent_admin_publish_without_approval"), exact: true });
      assert.equal(await automatic.evaluate(option => option instanceof HTMLOptionElement && option.disabled), false, locale);
      await validation.selectOption({ label: t(locale, "agent_admin_publish_without_approval") });
      assert.equal(await validation.getAttribute("aria-describedby"), "agent-publish-without-approval-hint");
      await page.getByRole("combobox", { name: new RegExp(`^${t(locale, "agent_publish_days")}`) }).selectOption({ label: t(locale, "agent_publish_days_daily") });
      assert.deepEqual((await snapshot(page)).writes, [], "choosing the daily rhythm does not autosave");
      assert.equal(await page.evaluate("window.adminSettings.save()"), true);
      const state = await snapshot(page), publish = state.saved.automations.publish;
      assert.equal(state.saved.globalEnabled, false); assert.equal(publish.enabled, false); assert.equal(publish.frequency, "daily"); assert.equal(publish.validationMode, "admin_automatic_publish");
      assert.equal(publish.metadata.adminPublishOptIn, undefined, "saving preferences cannot authorize automatic publication");
      await page.evaluate("window.adminSettings.remount()");
      await page.waitForFunction(() => document.querySelector<HTMLSelectElement>('select[aria-describedby="agent-publish-daily-hint"]')?.value === "Publier tous les jours");
      assert.equal(await validation.inputValue(), "Publier sans validation préalable", locale);
      assert.equal(await automatic.evaluate(option => option instanceof HTMLOptionElement && option.disabled), false, locale);
      assert.equal((await snapshot(page)).writes.length, 1);
      assert.deepEqual(h.errors, []); assert.deepEqual(h.network, []); await page.close();
    }
  } finally { await browser.close(); }
});
