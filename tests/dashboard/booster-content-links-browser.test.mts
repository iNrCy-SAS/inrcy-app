import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { chromium, webkit, expect, devices, type Locator, type Page } from "@playwright/test";
import ts from "typescript";
import postcss from "postcss";

const require = createRequire(import.meta.url);
const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const compile = (file: string) => ts.transpileModule(read(file), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText;
const agent = ts.createSourceFile("AgentClient.tsx", read("app/dashboard/agent/AgentClient.tsx"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let agentPublicationModal: ts.JsxElement | undefined;
const findPublicationModal = (node: ts.Node) => {
  if (ts.isJsxElement(node) && node.openingElement.getText(agent).includes("styles.publishTextModal")) {
    assert.ok(ts.isJsxElement(node.parent), "The actual Agent publication editor keeps its modal backdrop");
    agentPublicationModal = node.parent;
  }
  ts.forEachChild(node, findPublicationModal);
};
findPublicationModal(agent);
assert.ok(agentPublicationModal, "The actual Agent publication edit modal is included, with its toolbar and content parents");
const publishModal = ts.createSourceFile("PublishModal.tsx", read("app/dashboard/booster/publier/PublishModal.tsx"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let applySiteContentFormat: ts.VariableDeclaration | undefined;
const findFormat = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && node.name.getText(publishModal) === "applySiteContentFormat") applySiteContentFormat = node;
  ts.forEachChild(node, findFormat);
};
findFormat(publishModal);
assert.ok(applySiteContentFormat, "The Booster fixture uses the actual parent formatting callback");
const actualSiteFormat = ts.transpileModule(`const ${applySiteContentFormat.getText(publishModal)};`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const cssMappings: Record<string, Record<string, string>> = {}, moduleCss: string[] = [];
function stylesheet(file: string, prefix: string) {
  const mapping = cssMappings[basename(file)] = {} as Record<string, string>, sheet = postcss.parse(read(file));
  sheet.walkRules(rule => { rule.selector = rule.selector.replace(/:global\(([^)]+)\)|\.([a-zA-Z_][\w-]*)/g, (_, global: string, local: string) => global || `.${mapping[local] = prefix + local}`); });
  moduleCss.push(sheet.toString());
  return mapping;
}
stylesheet("app/dashboard/agent/agent.module.css", "agent_");
const panelStyles = stylesheet("app/dashboard/booster/publier/components/PublishContentEditorPanel.module.css", "panel_");
stylesheet("app/dashboard/booster/publier/components/ChannelNavigationRail.module.css", "rail_");
stylesheet("app/dashboard/_components/EditorLinkDialog.module.css", "rich_");
stylesheet("app/dashboard/_components/MediaGenerator.module.css", "voice_");
stylesheet("app/dashboard/_components/WorkflowBaseModal.module.css", "modal_");
const dashboardStyles = stylesheet("app/dashboard/dashboard.module.css", "dashboard_");
const sources: Record<string, string> = {};
for (const [name, file] of Object.entries({ react: "react.production.js", "react/jsx-runtime": "react-jsx-runtime.production.js", "react-dom": "react-dom.production.js", "react-dom/client": "react-dom-client.production.js", scheduler: "scheduler.production.js" })) {
  sources[name] = readFileSync(join(dirname(require.resolve(`${name.split("/")[0]}/package.json`)), "cjs", file), "utf8");
}
for (const name of ["PublishContentEditorPanel", "RichSiteContentEditor", "ChannelNavigationRail", "PublishStepTitle"]) sources[name] = compile(`app/dashboard/booster/publier/components/${name}.tsx`);
sources.publishChannelIdentity = compile("app/dashboard/booster/publier/components/publishChannelIdentity.ts");
for (const name of ["EditorLinkDialog", "EditorFontControls", "RichTextToolbar", "EmojiPickerButton", "MediaSubjectVoiceButton", "VisiblePublicationLinkButton", "AdDestinationLinkControl", "WorkflowBaseModal"]) sources[name] = compile(`app/dashboard/_components/${name}.tsx`);
for (const name of ["boosterContentLinks", "boosterFormatting", "mailRichText", "sanitizeHtml", "inrAssistantShellSelection"]) sources[name] = compile(`lib/${name}.ts`);
sources.useAgentRichTextEditors = compile("app/dashboard/agent/_hooks/useAgentRichTextEditors.ts");
sources.AgentPublicationEditor = ts.transpileModule(`export default function AgentPublicationEditor({initial,channel='siteWeb'}) {
 const React=require('react'),[publishTextDraft,setPublishTextDraft]=React.useState({channel,title:'Découvrez nos nouveautés',body:initial,cta:'',ctaMode:'none',ctaUrl:'',ctaPhone:'',ctaAction:'none',hashtags:''});
 const [open,setPublishEditOpen]=React.useState(true),publishSaveState='idle',publishMediaOnly=false,activeSnapchatMode='story';
 const {publishBodyEditorRef,publishEmojiSelectionRef,saveRichEditorSelection,applyPublishTextFormat,insertPublishEmoji}=require('useAgentRichTextEditors').useAgentRichTextEditors({setPublishTextDraft,setCampaignTextDraft:()=>{}});
 const RichSiteContentEditor=require('RichSiteContentEditor').default,syncSiteText=require('RichSiteContentEditor').syncSiteText;
 const RichTextToolbar=require('RichTextToolbar').default,VisiblePublicationLinkButton=require('VisiblePublicationLinkButton').default,EmojiPickerButton=require('EmojiPickerButton').default;
 const i18nT=require('next-intl').useTranslations('agent'),boosterT=require('next-intl').useTranslations('booster'),boosterRuntimeT=boosterT;
 const styles=new Proxy({},{get:(_,key)=>'agent_'+String(key)}),channelOptions={siteWeb:{name:'Site Web'},bluesky:{name:'Bluesky'}};
 const boosterDisplayKeyFromAgentChannel=channel=>channel==='siteWeb'?'site_web':channel;
 const {getPreferredCtaChoiceFromPost,getWebsiteUrlForChannel,getLocalizedWebsiteSourceLabelForChannel,getCtaModeForPreferredChoice,getPreferredCtaOptionsForChannel,getLocalizedPreferredCtaLabel,getLocalizedCtaModeHelp}=require('publishModal.shared');
 const {getCtaPhone,buildCtaTextForChannel}=require('boosterCta'),{getBoosterWhatsAppPhoneFromUrl,buildBoosterWhatsAppUrl}=require('boosterWhatsappCta');
 const publishCtaDefaults=null,AGENT_RICH_TEXT_EDITOR_STYLE={width:'100%',maxHeight:'min(340px,42vh)',overflowY:'auto'};
 const updatePublishCtaDraft=patch=>setPublishTextDraft(current=>({...current,...patch})),applyPublishPreferredCta=()=>{},channelSupportsHashtags=()=>false;
 const draftReview=null,publishTextDraftHasForbiddenXUrl=false,X_FORBIDDEN_URL_ERROR='',preparedChannels=['siteWeb'],savePublishText=async()=>{};
 window.toolValue=publishTextDraft.body;
 return open ? (${agentPublicationModal.getText(agent)}) : null;
}`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
sources["mailRichText.ts"] = sources.mailRichText;
sources["publishModal.styles"] = compile("app/dashboard/booster/publier/publishModal.styles.ts");
const messages = Object.fromEntries(["booster", "mails", "agent", "media", "shell"].map(name => [name, JSON.parse(read(`messages/fr-FR/${name}.json`))]));
const css = readFileSync(require.resolve("tailwindcss/preflight.css"), "utf8") + read("app/globals.css").replace(/^@import[^;]*;/gm, "") + moduleCss.join("\n");
const initialFixtureMount = "window.mount('bluesky','Voir nos réalisations. Merci.');";
const fixture = `
const sources=${JSON.stringify(sources)},messages=${JSON.stringify(messages)},cssMappings=${JSON.stringify(cssMappings)},dashboardStyles=${JSON.stringify(dashboardStyles)},cache={};
function load(id){
 const name=sources[id]?id:id.split('/').pop();
 if(name==='next-intl')return {useLocale:()=> 'fr-FR',useTranslations:ns=>(key,values={})=>Object.entries(values).reduce((s,[key,value])=>s.replaceAll('{'+key+'}',String(value)),messages[ns][key]||key)};
 if(name.endsWith('.css'))return {__esModule:true,default:cssMappings[name]};
 if(name==='publishModal.shared')return {
   CHANNEL_TEXT_GUIDELINES:new Proxy({},{get:()=>({title:100,content:6000,cta:40})}),
   isSiteDisplayKey:channel=>channel==='site_web'||channel==='inr_search',getLocalizedChannelLabel:channel=>({bluesky:'Bluesky',site_web:'Site web',instagram:'Instagram'})[channel],
   getLocalizedChannelDefaultCtaLabel:()=>'',getLocalizedChannelTotalLabel:()=>'',getLocalizedCtaModeHelp:()=>'',getLocalizedPreferredCtaLabel:()=>'',getLocalizedWebsiteSourceLabelForChannel:()=>'',
   getPreferredCtaOptionsForChannel:()=>[],getPreferredCtaChoiceFromPost:()=> 'none',getCtaModeForPreferredChoice:()=> 'none',getWebsiteUrlForChannel:()=>'',parseInstagramHashtagsInput:()=>[],renderLimitCounter:()=>load('react').createElement('span',{},'0 / 6000'),
 };
 if(name==='boosterCta')return {buildCtaTextForChannel:()=>'',getCtaPhone:()=>''};
 if(name==='boosterXUrlPolicy')return {getBoosterXForbiddenUrlFields:()=>[]};
 if(name==='boosterWhatsappCta')return {buildBoosterWhatsAppUrl:()=>'',getBoosterWhatsAppPhoneFromUrl:()=>''};
 if(name==='useInrAssistantLocalInterface')return {useInrAssistantLocalInterface:()=>{}};
 if(name==='usePaidMediaAction')return {__esModule:true,default:()=>({paidActionsLocked:false,subscriptionLabel:'',openSubscription:()=>{}})};
 if(name==='userFacingErrors')return {getClientUserFacingErrorMessage:()=> 'Erreur'};
 if(['AiContentReportButton','DashboardAssistantTrigger'].includes(name))return ()=>null;
 if(cache[name])return cache[name].exports;
 if(!sources[name])throw Error('Unknown Booster editor fixture dependency '+name);
 const m=cache[name]={exports:{}};new Function('require','module','exports',sources[name])(load,m,m.exports);return m.exports;
}
const React=load('react'),root=load('react-dom/client').createRoot(document.querySelector('main')),Panel=load('PublishContentEditorPanel').default;
let mounted=0;
function Fixture({channel,body,story}){
 const [active,setActive]=React.useState(channel),[posts,setPosts]=React.useState(Object.fromEntries(['site_web','bluesky','instagram'].map(key=>[key,{title:'Titre',content:body,cta:'',ctaMode:'none',hashtags:[]}])));
 const site=React.useRef(null),plain=React.useRef(null),siteContentEditorRef=site,activeCard=active;window.posts=posts;
 const updatePost=(key,patch)=>setPosts(value=>({...value,[key]:{...value[key],...patch}}));
 const {isSiteDisplayKey}=load('publishModal.shared'),{editableHtmlToSiteText}=load('boosterFormatting'),{readSanitizedElementHtml}=load('sanitizeHtml');
 ${actualSiteFormat}
 return React.createElement(load('WorkflowBaseModal').default,{title:'Publier',moduleLabel:'Module Booster',wideOnDesktop:true,stepWorkspace:true,onClose:()=>{}},React.createElement(Panel,{styles:dashboardStyles,isMobile:innerWidth<700,creationMode:'manual',stepNumber:2,displayCards:['bluesky','site_web','instagram'],activeCard:active,setSynchronizedActiveChannel:setActive,getDisplayPost:key=>posts[key],updatePost,applySiteContentFormat,siteContentEditorRef:site,contentTextAreaRef:plain,ctaDefaults:null,applyPreferredCtaPrefill(){},instagramHashtagsInput:'',setInstagramHashtagsInput(){},getLiveInstagramHashtags:()=>[],xHashtagsInput:'',setXHashtagsInput(){},duplicateFeedback:null,onDuplicateContentToAllChannels(){},instagramPublicationPlacement:story?'story':'classic',facebookPublicationPlacement:'classic'}));
}
window.mount=(channel,body,story=false)=>load('react-dom').flushSync(()=>root.render(React.createElement(Fixture,{key:++mounted,channel,body,story})));
function PublicationTools({mode,initial}){
 const [value,setValue]=React.useState(initial);window.toolValue=value;
 if(mode==='ads')return React.createElement(React.Fragment,{},React.createElement(load('AdDestinationLinkControl').default,{value,onChange:setValue}),React.createElement('output',{},value));
 return React.createElement(load('AgentPublicationEditor').default,{initial,channel:mode==='publication-social'?'bluesky':'siteWeb'});
}
window.mountTools=(mode,initial)=>load('react-dom').flushSync(()=>root.render(React.createElement(PublicationTools,{key:++mounted,mode,initial})));
${initialFixtureMount}
`;
type FixtureWindow = Window & { mount: (channel: string, body: string, story?: boolean) => void; mountTools: (mode: string, initial: string) => void; toolValue: string; posts: Record<string, { content: string }> };
const destination = "https://app.inrcy.com/dashboard?action=channels";
const body = "Voir nos réalisations. Merci.";

async function open(page: Page, { initialMount = true }: { initialMount?: boolean } = {}) {
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === "https://publication-editor.test" && /^\/icons\/[\w.-]+\.(?:png|svg|jpg|webp)$/.test(url.pathname)) return route.fulfill({ path: fileURLToPath(new URL(`../../public${url.pathname}`, import.meta.url)) });
    return route.abort();
  });
  await page.setContent(`<!doctype html><html lang="fr"><head><base href="https://publication-editor.test/"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body class="antialiased"><div class="inrcy-dashboard-shell ${dashboardStyles.shell}"><main class="${dashboardStyles.page}"></main></div></body></html>`);
  await page.addScriptTag({ content: initialMount ? fixture : fixture.replace(initialFixtureMount, "") });
  if (initialMount) await page.getByRole("textbox", { name: "Contenu", exact: true }).waitFor();
}

async function selectText(editor: Locator, text: string) {
  await editor.evaluate((node, text) => {
    (node as HTMLElement).focus();
    const start = node.textContent!.indexOf(text);
    if (start < 0) throw new Error(`Missing selected text ${text}`);
    const end = start + text.length, walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let offset = 0, current: Node | null, startNode: Node | null = null, endNode: Node | null = null, startOffset = 0, endOffset = 0;
    while ((current = walker.nextNode())) {
      const length = current.textContent!.length;
      if (!startNode && start < offset + length) { startNode = current; startOffset = start - offset; }
      if (end <= offset + length) { endNode = current; endOffset = end - offset; break; }
      offset += length;
    }
    if (!startNode || !endNode) throw new Error("The requested text selection is outside the actual editor");
    const range = document.createRange(); range.setStart(startNode, startOffset); range.setEnd(endNode, endOffset);
    const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
  }, text);
}

async function characterStyles(editor: Locator) {
  return editor.evaluate(node => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT), result: Array<{ text: string; family: string; size: string; weight: string }> = [];
    let text: Node | null;
    while ((text = walker.nextNode())) {
      const style = getComputedStyle(text.parentElement!);
      for (const character of text.textContent || "") result.push({ text: character, family: style.fontFamily.split(",")[0].replace(/["']/g, "").trim(), size: style.fontSize, weight: style.fontWeight });
    }
    return result;
  });
}

async function assertToolbar(toolbar: Locator, withVoice: boolean, parent: Locator, viewportWidth: number) {
  const expected = [messages.mails.gras_bd63d1e9, messages.mails.italique_023eb97e, messages.mails.souligne_591b8563, messages.mails.editor_font_button, messages.booster.editor_link_insert, messages.media.ajouter_un_emoji_5073bf87];
  const actual = await toolbar.locator(":scope > button").evaluateAll(buttons => buttons.map(button => button.getAttribute("aria-label") || button.getAttribute("title")));
  assert.deepEqual(actual, expected, "The actual parent toolbar keeps B/I/U/Aa/link/emoji together in that order");
  const boxes = await toolbar.locator(":scope > button").evaluateAll(buttons => buttons.map(button => {
    const box = button.getBoundingClientRect(); return { centerY: box.y + box.height / 2, left: box.left, right: box.right };
  }));
  assert.ok(Math.max(...boxes.map(box => box.centerY)) - Math.min(...boxes.map(box => box.centerY)) <= 1, JSON.stringify(boxes));
  assert.ok(boxes.every(box => box.left >= 0 && box.right <= viewportWidth), "Every formatting button stays inside the viewport");
  const link = toolbar.getByRole("button", { name: messages.booster.editor_link_insert, exact: true });
  const icon = await link.locator("svg").evaluate(svg => {
    const icon = svg.getBoundingClientRect(), button = svg.parentElement!.getBoundingClientRect();
    return { centerOffsetX: icon.x + icon.width / 2 - button.x - button.width / 2, centerOffsetY: icon.y + icon.height / 2 - button.y - button.height / 2, path: svg.querySelector("path")!.getAttribute("d"), transform: svg.querySelector("path")!.getAttribute("transform") };
  });
  assert.equal(icon.path, "m10 13 4-4M8 16l-1 1a3.54 3.54 0 0 1-5-5l4-4a3.54 3.54 0 0 1 5 0M16 8l1-1a3.54 3.54 0 0 1 5 5l-4 4a3.54 3.54 0 0 1-5 0");
  assert.equal(icon.transform, "translate(0 1)");
  assert.ok(Math.abs(icon.centerOffsetX) <= 1 && Math.abs(icon.centerOffsetY) <= 1, JSON.stringify(icon));
  if (withVoice) {
    const voice = parent.getByRole("button").filter({ hasText: "🎙️" });
    await expect(voice).toHaveCount(1);
    const box = await voice.boundingBox(); assert.ok(box);
    assert.ok(Math.abs(box.y + box.height / 2 - boxes[0].centerY) <= 1, "Dictation stays aligned with the formatting controls");
  }
}

const toolbarProjects = [
  { name: "desktop", engine: chromium, context: { viewport: { width: 1440, height: 1000 } } },
  { name: "ipad", engine: webkit, context: { ...devices["iPad (gen 7) landscape"] } },
  { name: "mobile", engine: webkit, context: { viewport: { width: 375, height: 844 }, isMobile: true, hasTouch: true } },
];

type ToolbarFrameProbe = {
  startedAt: number;
  lastRafAt: number;
  lastTimerAt: number;
  rafCount: number;
  timerCount: number;
  stopped: boolean;
  frames: Array<{ at: number; gap: number }>;
  timers: Array<{ at: number; gap: number }>;
};
type ToolbarDiagnosticWindow = Window & { __editorToolbarFrameProbe?: ToolbarFrameProbe };

// Opt-in observation can affect scheduling. Compare with the unchanged test
// without this flag; no frame is awaited before the original tap.
function toolbarDiagnostics(page: Page, project: string, log: (message: string) => void) {
  const directory = process.env.EDITOR_TOOLBAR_DIAGNOSTICS_DIR || "test-results/editor-toolbar-diagnostics";
  const records: Array<Record<string, unknown>> = [];
  let phase = "setup";
  const record = (value: Record<string, unknown>) => {
    const entry = { project, directMount: process.env.EDITOR_TOOLBAR_DIRECT_MOUNT === "1", phase, hostDate: Date.now(), hostUptime: process.uptime(), hostCpu: process.cpuUsage(), ...value };
    records.push(entry);
    log(`EDITOR_TOOLBAR_DIAGNOSTICS ${JSON.stringify(entry)}`);
  };
  async function bounded(label: string, action: () => Promise<unknown>, limit = 1200) {
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const result = await Promise.race([
      action().then(value => ({ value }), error => ({ error: String(error) })),
      new Promise<{ timedOut: true }>(resolve => { timer = setTimeout(() => resolve({ timedOut: true }), limit); }),
    ]);
    clearTimeout(timer);
    record({ label, elapsed: Date.now() - started, ...result });
  }
  async function snapshot(label: string, restartProbe = false) {
    phase = label;
    await bounded("browser-state", () => page.evaluate(({ restartProbe, fontLabel }) => {
      const state = window as unknown as ToolbarDiagnosticWindow;
      if (restartProbe) {
        if (state.__editorToolbarFrameProbe) state.__editorToolbarFrameProbe.stopped = true;
        const now = performance.now();
        const probe: ToolbarFrameProbe = state.__editorToolbarFrameProbe = {
          startedAt: now, lastRafAt: now, lastTimerAt: now, rafCount: 0, timerCount: 0,
          stopped: false, frames: [], timers: [],
        };
        const frame = (at: number) => {
          if (probe.stopped || at - probe.startedAt > 10_000) return;
          probe.rafCount++;
          const gap = at - probe.lastRafAt;
          probe.lastRafAt = at;
          if (probe.rafCount <= 4 || gap > 100 || probe.rafCount % 30 === 0) {
            probe.frames.push({ at, gap });
            if (probe.frames.length > 30) probe.frames.shift();
          }
          requestAnimationFrame(frame);
        };
        const tick = () => {
          const at = performance.now();
          if (probe.stopped || at - probe.startedAt > 10_000) return;
          probe.timerCount++;
          probe.timers.push({ at, gap: at - probe.lastTimerAt });
          if (probe.timers.length > 30) probe.timers.shift();
          probe.lastTimerAt = at;
          setTimeout(tick, 250);
        };
        requestAnimationFrame(frame);
        setTimeout(tick, 250);
      }
      const identify = (node: Element | null) => node ? { tag: node.tagName, id: node.id, class: node.className, role: node.getAttribute("role"), label: node.getAttribute("aria-label") } : null;
      const rect = (node: Element | null) => node ? (() => { const r = node.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, top: r.top, bottom: r.bottom }; })() : null;
      const button = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="toolbar"] button')).find(node => node.getAttribute("aria-label") === fontLabel) || null;
      const editor = document.querySelector<HTMLElement>('[contenteditable="true"][role="textbox"][aria-multiline="true"]');
      const ancestors = [];
      for (let node: Element | null = button; node && ancestors.length < 6; node = node.parentElement) {
        const css = getComputedStyle(node);
        ancestors.push({ node: identify(node), rect: rect(node), scrollTop: node.scrollTop, display: css.display, visibility: css.visibility, opacity: css.opacity, overflow: css.overflow, transform: css.transform, animation: css.animation, transition: css.transition, backdropFilter: css.backdropFilter });
      }
      const box = button?.getBoundingClientRect();
      const selection = getSelection();
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
      const viewport = visualViewport;
      return {
        date: Date.now(), now: performance.now(), timeOrigin: performance.timeOrigin,
        visibility: document.visibilityState, focused: document.hasFocus(), readyState: document.readyState,
        devicePixelRatio, userAgent: navigator.userAgent,
        rootStyles: [document.documentElement, document.body].map(node => { const css = getComputedStyle(node); return { node: identify(node), overflow: css.overflow, touchAction: css.touchAction, overscrollBehavior: css.overscrollBehavior, scrollTop: node.scrollTop }; }),
        images: { count: document.images.length, pending: Array.from(document.images).filter(image => !image.complete).map(image => image.getAttribute("src")).slice(0, 20) },
        viewport: { innerWidth, innerHeight, scrollX, scrollY, visual: viewport ? { width: viewport.width, height: viewport.height, offsetLeft: viewport.offsetLeft, offsetTop: viewport.offsetTop, scale: viewport.scale } : null },
        active: identify(document.activeElement), button: { node: identify(button), rect: rect(button), disabled: button?.disabled, expanded: button?.getAttribute("aria-expanded"), hit: box ? identify(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)) : null },
        editor: { node: identify(editor), rect: rect(editor), scrollTop: editor?.scrollTop }, ancestors,
        selection: { text: selection?.toString(), collapsed: selection?.isCollapsed, anchorOffset: selection?.anchorOffset, focusOffset: selection?.focusOffset, rect: range ? (() => { const r = range.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })() : null },
        animations: document.getAnimations().slice(0, 12).map(animation => ({ state: animation.playState, currentTime: String(animation.currentTime), target: identify((animation.effect as KeyframeEffect | null)?.target || null), timing: animation.effect?.getComputedTiming() })),
        probe: state.__editorToolbarFrameProbe,
      };
    }, { restartProbe, fontLabel: messages.mails.editor_font_button }));
  }
  return {
    async start() {
      try { mkdirSync(directory, { recursive: true }); } catch (error) { record({ label: "artifact-directory", error: String(error) }); }
      await bounded("trace-start", () => page.context().tracing.start({ screenshots: false, snapshots: true, sources: true }));
    },
    snapshot,
    async failure(error: unknown) {
      record({ label: "test-error", error: String(error) });
      await snapshot(`${phase}:error`);
      await bounded("failure-screenshot", async () => {
        const path = join(directory, `${project}-failure.png`);
        await page.screenshot({ path, timeout: 1500, animations: "allow" });
        return { path };
      }, 1800);
    },
    async finish() {
      await bounded("probe-stop", () => page.evaluate(() => {
        const probe = (window as unknown as ToolbarDiagnosticWindow).__editorToolbarFrameProbe;
        if (probe) probe.stopped = true;
      }));
      await bounded("trace-stop", () => page.context().tracing.stop({ path: join(directory, `${project}-trace.zip`) }), 2500);
      try { writeFileSync(join(directory, `${project}-state.json`), JSON.stringify(records, null, 2)); }
      catch (error) { record({ label: "state-artifact", error: String(error) }); }
    },
  };
}

for (const project of toolbarProjects) test(`the actual Booster panel and Agent publication modal align Aa with formatting and preserve a partial selection (${project.name})`, { timeout: 60000 }, async t => {
  const browser = await project.engine.launch({ headless: true });
  let diagnostics: ReturnType<typeof toolbarDiagnostics> | undefined;
  try {
    const page = await browser.newPage(project.context), errors: string[] = [];
    page.setDefaultTimeout(5000);
    page.on("pageerror", error => errors.push(error.message));
    if (process.env.EDITOR_TOOLBAR_DIAGNOSTICS === "1") {
      diagnostics = toolbarDiagnostics(page, project.name, message => t.diagnostic(message));
      await diagnostics.start();
    }
    await open(page, { initialMount: process.env.EDITOR_TOOLBAR_DIRECT_MOUNT !== "1" });
    if (diagnostics) await diagnostics.snapshot("initial-fixture");
    const viewportWidth = await page.evaluate(() => innerWidth);
    const content = "Avant sélectionner ce texte après.", selected = "sélectionner ce texte";
    for (const surface of ["agent", "booster"] as const) {
      t.diagnostic(`${project.name}, ${surface}, real parent toolbar and content block`);
      await page.evaluate(({ surface, content }) => {
        const fixture = window as unknown as FixtureWindow;
        if (surface === "booster") fixture.mount("site_web", content);
        else fixture.mountTools("publication", content);
      }, { surface, content });
      const parent = surface === "booster" ? page.locator("[data-publish-shared-toolbar]") : page.getByRole("dialog", { name: messages.agent.modifier_la_publication_295870a4, exact: true });
      const toolbar = parent.getByRole("toolbar");
      const editor = page.getByRole("textbox", { name: messages.agent.contenu_f3cb82af, exact: true });
      await editor.waitFor();
      await expect(page.getByRole("button", { name: messages.mails.editor_font_button, exact: true })).toHaveCount(1);
      if (surface === "booster") await expect(page.locator(`.${panelStyles.bodyField}`).getByRole("button", { name: messages.mails.editor_font_button, exact: true })).toHaveCount(0);
      await assertToolbar(toolbar, surface === "booster", parent, viewportWidth);
      const initial = await characterStyles(editor);
      if (diagnostics) await diagnostics.snapshot(`${surface}:before-selectText`, true);
      await selectText(editor, selected);
      if (diagnostics) await diagnostics.snapshot(`${surface}:after-selectText`);
      const fonts = toolbar.getByRole("button", { name: messages.mails.editor_font_button, exact: true });
      if (diagnostics) await diagnostics.snapshot(`${surface}:before-fonts-tap`);
      if (project.name === "desktop") await fonts.click(); else await fonts.tap();
      if (diagnostics) await diagnostics.snapshot(`${surface}:after-fonts-tap`);
      assert.equal(await page.evaluate(() => getSelection()?.toString()), selected, "Opening Aa retains the actual partial editor selection");
      await page.getByLabel(messages.mails.editor_font_family, { exact: true }).selectOption("Georgia");
      assert.equal(await page.evaluate(() => getSelection()?.toString()), selected, "Choosing the family retains the selected range for the size control");
      await page.getByLabel(messages.mails.editor_font_size, { exact: true }).selectOption("22px");
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await expect(page.getByLabel(messages.mails.editor_font_family, { exact: true })).toHaveValue("Georgia");
      await expect(page.getByLabel(messages.mails.editor_font_size, { exact: true })).toHaveValue("22px");
      const styled = await characterStyles(editor), start = content.indexOf(selected), end = start + selected.length;
      assert.equal(styled.map(item => item.text).join(""), content);
      assert.deepEqual(styled.slice(0, start), initial.slice(0, start), "The prefix outside the selected range remains unchanged");
      assert.deepEqual(styled.slice(end), initial.slice(end), "The suffix outside the selected range remains unchanged");
      assert.ok(styled.slice(start, end).every(item => item.family === "Georgia" && item.size === "22px"), JSON.stringify(styled));
      assert.equal(await page.evaluate(() => getSelection()?.toString()), selected);
      for (const control of [page.getByLabel(messages.mails.editor_font_family, { exact: true }), page.getByLabel(messages.mails.editor_font_size, { exact: true })]) {
        const box = await control.boundingBox(); assert.ok(box && box.x >= 0 && box.x + box.width <= viewportWidth, "Open font controls fit the viewport");
      }
      await assertToolbar(toolbar, surface === "booster", parent, viewportWidth);
      await fonts.click();
      await selectText(editor, selected);
      await toolbar.getByRole("button", { name: messages.booster.editor_link_insert, exact: true }).click();
      const dialog = page.getByRole("dialog", { name: messages.mails.editor_link_add, exact: true });
      await dialog.getByLabel(messages.mails.editor_link_url, { exact: true }).fill(destination);
      await dialog.getByRole("button", { name: messages.mails.editor_link_save, exact: true }).click();
      await dialog.waitFor({ state: "detached" });
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await expect(editor).toHaveText(`Avant ${selected} ${destination} après.`);
      const selectedStyles = (await characterStyles(editor)).slice(start, end);
      assert.ok(selectedStyles.every(item => item.family === "Georgia" && item.size === "22px"));
      await selectText(editor, "après");
      await toolbar.getByRole("button", { name: messages.mails.gras_bd63d1e9, exact: true }).click();
      const final = await characterStyles(editor);
      assert.ok(final.slice(-6, -1).every(item => Number(item.weight) >= 700), `Bold still applies to the newly selected word after fonts and a link: ${surface}, ${await editor.innerHTML()}`);
      await expect(page.getByRole("button", { name: messages.mails.editor_font_button, exact: true })).toHaveCount(1);
      await page.evaluate(surface => {
        const fixture = window as unknown as FixtureWindow;
        if (surface === "booster") fixture.mount("site_web", fixture.posts.site_web.content);
        else fixture.mountTools("publication", fixture.toolValue);
      }, surface);
      await expect(editor).toHaveText(`Avant ${selected} ${destination} après.`);
      const reopened = await characterStyles(editor);
      assert.deepEqual(reopened.slice(0, start), initial.slice(0, start));
      assert.ok(reopened.slice(start, end).every(item => item.family === "Georgia" && item.size === "22px" && item.weight === initial[start].weight), "Reopening the saved website text retains fonts without inheriting the field label’s bold style");
      assert.ok(reopened.slice(-6, -1).every(item => Number(item.weight) >= 700));
      await selectText(editor, selected);
      await toolbar.getByRole("button", { name: messages.mails.editor_font_button, exact: true }).click();
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await expect(page.getByLabel(messages.mails.editor_font_family, { exact: true })).toHaveValue("Georgia");
      await expect(page.getByLabel(messages.mails.editor_font_size, { exact: true })).toHaveValue("22px");
      await assertToolbar(toolbar, surface === "booster", parent, viewportWidth);
      if (process.env.EDITOR_TOOLBAR_SCREENSHOTS) {
        mkdirSync(process.env.EDITOR_TOOLBAR_SCREENSHOTS, { recursive: true });
        await page.screenshot({ path: join(process.env.EDITOR_TOOLBAR_SCREENSHOTS, `${surface}-toolbar-${project.name}.png`), fullPage: true });
      }
      await page.evaluate(surface => {
        const fixture = window as unknown as FixtureWindow;
        if (surface === "booster") fixture.mount("bluesky", "Publication sociale"); else fixture.mountTools("publication-social", "Publication sociale");
      }, surface);
      await expect(page.getByRole("button", { name: messages.mails.editor_font_button, exact: true })).toHaveCount(0);
    }
    assert.deepEqual(errors, []);
  } catch (error) {
    if (diagnostics) await diagnostics.failure(error);
    throw error;
  } finally {
    if (diagnostics) await diagnostics.finish();
    await browser.close();
  }
});

for (const engine of [chromium, webkit]) test(`Booster inserts a visible destination and preserves its selected caption (${engine.name()})`, { timeout: 60000 }, async t => {
  const browser = await engine.launch({ headless: true });
  try {
    for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width < 700 });
      page.setDefaultTimeout(5000);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await open(page);
      for (const channel of ["bluesky", "site_web"]) {
        t.diagnostic(`${engine.name()}, ${width}px, ${channel}`);
        await page.evaluate(({ channel, body }) => (window as unknown as FixtureWindow).mount(channel, body), { channel, body });
        const editor = page.getByRole("textbox", { name: "Contenu", exact: true });
        await editor.waitFor();
        await editor.evaluate(node => {
          (node as HTMLElement).focus();
          if (node instanceof HTMLTextAreaElement) node.setSelectionRange(0, 21);
          else {
            const range = document.createRange(); range.setStart(node.firstChild!, 0); range.setEnd(node.firstChild!, 21);
            const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
          }
        });
        const insert = page.getByRole("button", { name: "Insérer un lien", exact: true });
        if (width < 700) await insert.tap(); else await insert.click();
        const dialog = page.getByRole("dialog", { name: "Insérer un lien", exact: true });
        assert.match(await dialog.innerText(), /affichée dans la publication/);
        assert.equal(await dialog.getByLabel("Texte à afficher", { exact: true }).count(), 0);
        await dialog.getByLabel("Adresse du lien", { exact: true }).fill("javascript:alert(1)");
        await dialog.getByRole("button", { name: "Enregistrer", exact: true }).click();
        assert.equal(await dialog.getByRole("alert").innerText(), messages.booster.editor_link_invalid);
        await dialog.getByLabel("Adresse du lien", { exact: true }).fill(destination);
        await dialog.getByRole("button", { name: "Enregistrer", exact: true }).click();
        await dialog.waitFor({ state: "detached" });
        const actual = await page.evaluate(channel => (window as unknown as FixtureWindow).posts[channel].content, channel);
        assert.equal(actual, `Voir nos réalisations ${destination}. Merci.`);
        assert.ok(!actual.includes("<a") && !actual.includes("]("));
        await insert.click();
        await page.getByRole("dialog").getByRole("button", { name: "Annuler", exact: true }).click();
        assert.equal(await page.evaluate(channel => (window as unknown as FixtureWindow).posts[channel].content, channel), actual);
        if (channel === "site_web") {
          await page.getByRole("button", { name: messages.mails.editor_font_button, exact: true }).click();
          try { await page.getByLabel(messages.mails.editor_font_family, { exact: true }).selectOption("Georgia"); }
          catch (error) { t.diagnostic(JSON.stringify(errors)); throw error; }
          await page.getByLabel(messages.mails.editor_font_size, { exact: true }).selectOption("22px");
          const styled = await page.evaluate(() => (window as unknown as FixtureWindow).posts.site_web.content);
          assert.match(styled, /font-family:Georgia/);
          assert.match(styled, /font-size:22px/);
          assert.ok(styled.includes(destination), "Website typography retains the visible link destination");
        }
        await page.getByRole("textbox", { name: "Titre", exact: true }).click();
        await expect(page.getByRole("button", { name: "Insérer un lien", exact: true })).toHaveCount(0);
      }
      await page.evaluate(() => (window as unknown as FixtureWindow).mount("instagram", "Une Story", true));
      await page.getByRole("textbox", { name: "Contenu", exact: true }).waitFor();
      assert.equal(await page.getByRole("button", { name: "Insérer un lien", exact: true }).isDisabled(), true);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});

for (const engine of [chromium, webkit]) test(`publication and ad link controls keep the right native destination (${engine.name()})`, { timeout: 60000 }, async () => {
  const browser = await engine.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    page.setDefaultTimeout(5000);
    await open(page);
    await page.evaluate(() => (window as unknown as FixtureWindow).mountTools("publication", "Consulter nos réalisations"));
    const editor = page.getByRole("dialog", { name: messages.agent.modifier_la_publication_295870a4, exact: true }).getByRole("textbox", { name: messages.agent.contenu_f3cb82af, exact: true });
    await editor.evaluate(node => {
      (node as HTMLElement).focus(); const range = document.createRange(); range.selectNodeContents(node);
      const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
    });
    await page.getByRole("button", { name: "Insérer un lien", exact: true }).tap();
    const dialog = page.getByRole("dialog", { name: "Insérer un lien", exact: true });
    await dialog.getByLabel("Adresse du lien", { exact: true }).fill(destination);
    await dialog.getByRole("button", { name: "Enregistrer", exact: true }).click();
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).toolValue), `Consulter nos réalisations ${destination}`);

    await page.evaluate(() => (window as unknown as FixtureWindow).mountTools("ads", "https://example.test/ancienne"));
    const destinationButton = page.locator("[data-ad-destination-link-control] button");
    await destinationButton.click();
    await page.getByRole("dialog").getByLabel("Adresse du lien", { exact: true }).fill("http://example.test/non-securise");
    await page.getByRole("dialog").getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(page.getByRole("dialog").getByRole("alert")).toHaveText(messages.booster.editor_ads_destination_invalid);
    await page.getByRole("dialog").getByLabel("Adresse du lien", { exact: true }).fill(destination);
    await page.getByRole("dialog").getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(page.locator("output")).toHaveText(destination);
    await destinationButton.click();
    await page.getByRole("dialog").getByLabel("Adresse du lien", { exact: true }).fill("https://example.test/annulation");
    await page.getByRole("dialog").getByRole("button", { name: "Annuler", exact: true }).click();
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).toolValue), destination);
  } finally { await browser.close(); }
});
