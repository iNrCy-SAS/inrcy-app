import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import { chromium, webkit, type Page } from "@playwright/test";
import postcss from "postcss";
import ts from "typescript";
import { createInrBadgeQrMatrix } from "../../lib/inrBadgeQr.ts";
import { createInrBadgeQrTrackingUrl } from "../../lib/inrBadge.ts";

const require = createRequire(import.meta.url);
const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const compile = (file: string) => ts.transpileModule(read(file), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
const packageSource = (name: string, file: string) => readFileSync(join(dirname(require.resolve(`${name}/package.json`)), "cjs", file), "utf8");
const browserType = process.env.INRCY_DASHBOARD_LAYOUT_BROWSER === "webkit" ? webkit : chromium;
function cssModule(file: string, prefix: string) {
  const classes: Record<string, string> = {}, css = postcss.parse(read(file));
  css.walkRules(rule => { rule.selector = rule.selector.replace(/:global\(([^)]+)\)/g, "$1").replace(/\.([A-Za-z_][\w-]*)/g, (_all, name: string) => { classes[name] = `${prefix}_${name}`; return `.${classes[name]}`; }); });
  return { classes, css: css.toString() };
}

async function mount(page: Page) {
  page.setDefaultTimeout(8_000);
  const dashboard = cssModule("app/dashboard/dashboard.module.css", "dash"), dock = cssModule("app/dashboard/_components/DashboardDesktopDock.module.css", "dock"), agent = cssModule("app/dashboard/agent/agent.module.css", "agent");
  const globals = postcss.parse(read("app/globals.css"));
  globals.walkRules(rule => { if (!rule.selector.includes("[data-inrcy-tool-")) rule.remove(); });
  const badge = cssModule("app/dashboard/_components/DashboardChannelBubble.module.css", "bubble");
  const icon = cssModule("app/dashboard/_components/DashboardNavigationIcon.module.css", "icon");
  const messages = { dashboard: JSON.parse(read("messages/fr-FR/dashboard.json")), shell: JSON.parse(read("messages/fr-FR/shell.json")), agent: JSON.parse(read("messages/fr-FR/agent.json")), settings: JSON.parse(read("messages/fr-FR/settings.json")) };
  const sources = {
    react: packageSource("react", "react.development.js"), "react/jsx-runtime": packageSource("react", "react-jsx-runtime.development.js"),
    "react-dom": packageSource("react-dom", "react-dom.development.js"), "react-dom/client": packageSource("react-dom", "react-dom-client.development.js"), scheduler: packageSource("scheduler", "scheduler.development.js"),
    Header: compile("app/dashboard/_components/DashboardTopbar.tsx"), Planning: compile("app/dashboard/agent/_components/AgentActionModals.tsx"),
    "./DashboardNavigationIcon": compile("app/dashboard/_components/DashboardNavigationIcon.tsx"),
    "./LanguageSelector": compile("app/dashboard/_components/LanguageSelector.tsx"),
    "@/lib/appLanguage": compile("lib/appLanguage.ts"),
    "./InrBadgeBubbleActions": compile("app/dashboard/_components/InrBadgeBubbleActions.tsx"),
    "./CompatiblePopover": compile("app/dashboard/_components/CompatiblePopover.tsx"),
    "./channel-popover-position": compile("app/dashboard/_components/channel-popover-position.ts"),
    "@/lib/browserPopover": compile("lib/browserPopover.ts"),
    "@/lib/inrBadge": compile("lib/inrBadge.ts"),
    "@/lib/inrBadgeQr": compile("lib/inrBadgeQr.ts"),
    "../_hooks/useDashboardToolOverlayOpen": compile("app/dashboard/_hooks/useDashboardToolOverlayOpen.ts"),
    "@/lib/inrAgentPublicationHistory": compile("lib/inrAgentPublicationHistory.ts"),
    "./boosterPublicationPolicy.ts": compile("lib/boosterPublicationPolicy.ts"),
    "./siteWebChannel.ts": compile("lib/siteWebChannel.ts"),
    "@/lib/publicationScheduleTime": compile("lib/publicationScheduleTime.ts"),
    "@/lib/dashboardEdition": compile("lib/dashboardEdition.ts"),
    "./reviewerAccess.ts": compile("lib/reviewerAccess.ts"),
  };
  const cssModules = { "../dashboard.module.css": dashboard.classes, "./DashboardDesktopDock.module.css": dock.classes, "../agent.module.css": agent.classes,
    "./DashboardChannelBubble.module.css": badge.classes, "./DashboardNavigationIcon.module.css": icon.classes };
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => route.abort());
  await page.setContent('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><div id="left-host"></div><div id="right-host"></div></body></html>');
  await page.addStyleTag({ content: badge.css + icon.css });
  await page.addStyleTag({ content: `*{box-sizing:border-box}:root{--inrcy-safe-area-top:0px;--inrcy-safe-area-right:0px;--inrcy-safe-area-bottom:0px;--inrcy-safe-area-left:0px}body{margin:0;font-family:Arial;background:#07112a}#left-host,#right-host{position:relative;z-index:6}button{font:inherit}${globals.toString()}${dashboard.css}${dock.css}${agent.css}` });
  await page.addScriptTag({ content: `
    const sources=${JSON.stringify(sources)}, cssModules=${JSON.stringify(cssModules)}, messages=${JSON.stringify(messages)};
    const cache={},process={env:{NODE_ENV:'development'}};
    const text=(namespace,key)=>String((namespace+'.'+key).split('.').reduce((value,part)=>value?.[part],messages)??key);
    function require(name){
      if(cssModules[name])return{__esModule:true,default:cssModules[name]};
      if(name==='next-intl')return{useTranslations:namespace=>key=>text(namespace,key),useLocale:()=>'fr-FR'};
      if(name==='next/navigation')return{useRouter:()=>({prefetch(){}})};
      if(name==='next/image')return{__esModule:true,default:props=>require('react').createElement('img',props)};
      if(name==='../_hooks/useDashboardI18n')return{useDashboardI18n:()=>({...messages.dashboard,locale:'fr-FR'})};
      if(name==='../_hooks/useInrAgentPendingCount')return{useInrAgentPendingCount:()=>0};
      if(name==='./DashboardEditionProvider')return{useDashboardEdition:()=> 'basic'};
      if(name==='./DashboardViewerAccessProvider')return{useDashboardViewerAccess:()=>({accountingAccess:false})};
      if(name==='./DashboardAssistantProvider')return{useDashboardAssistant:()=>({toggleAssistant(){},assistantLabel:'Ouvrir iNrAssistant',assistantOpen:false})};
      if(name==='./DashboardAssistantTrigger')return{DashboardAssistantBadge:()=>null};
      if(name==='../_hooks/useDashboardLanguage')return{useDashboardLanguage:()=>({language:'fr-FR',setLanguage(){}})};
      if(name==='../_hooks/useInrAssistantVisibleControl')return{useInrAssistantVisibleControl:()=>true};
      if(name==='../_hooks/useInrAssistantNativeChannelLinks')return{useInrAssistantRenderedPublicLink(){}};
      if(name==='../_hooks/useInrAssistantNativePopover')return{useInrAssistantNativePopover(){}};
      if(name==='./NotificationMenu')return{__esModule:true,default:()=>require('react').createElement('button',null,'Notifications')};
      if(name==='./EstablishmentMenu')return{__esModule:true,default:props=>require('react').createElement('div',null,require('react').createElement('button',{className:props.buttonClassName,'data-header-business':true},'Établissements'),require('react').createElement('div',{style:{position:'absolute',zIndex:130},'data-header-menu':true},'Établissement courant'))};
      if(name.endsWith('/useInrAssistantLocalInterface'))return{useInrAssistantLocalInterface(){}};
      if(name==='@/lib/inrAssistantHistoryUiSelection')return{};
      if(name==='../../_components/MediaLibraryPickerModal')return{__esModule:true,default:()=>null};
      if(name==='../_lib/agent.config')return{channelOptions:{}};
      if(name==='../_lib/agent.campaign-preview')return{};
      if(cache[name])return cache[name].exports;
      if(!sources[name])throw Error('Unexpected overlay fixture import '+name);
      const module=cache[name]={exports:{}};new Function('require','module','exports','process',sources[name])(require,module,module.exports,process);return module.exports;
    }
    const React=require('react'),Header=require('Header').default,Planning=require('Planning').AgentScheduleModal;
    const root=require('react-dom/client').createRoot(document.getElementById('root'));
    window.calls={account:0,logout:0,panels:[]};window.fixture={setOpen:null};
    function App(){
      const[open,setOpen]=React.useState(false);window.fixture.setOpen=setOpen;
      const[badge,setBadge]=React.useState('');window.fixture.setBadge=setBadge;
      return React.createElement('main',{className:${JSON.stringify(dashboard.classes.page)}},React.createElement(Header,{
        inrBadgePublicUrl:badge,inrBadgeCompanyName:'Atelier',
        desktopLeftHost:document.getElementById('left-host'),desktopRightHost:document.getElementById('right-host'),
        desktopNotificationMenuRef:{current:null},mobileNotificationMenuRef:{current:null},userMenuRef:{current:null},
        notificationMenuOpen:false,setNotificationMenuOpen(){},unreadNotificationsCount:0,refreshNotifications(){},notificationsLoading:false,notifications:[],notificationsError:null,
        markAllNotificationsRead(){},markNotificationRead(){},deleteNotification(){},onNavigateCta(){},openPanel(name){window.calls.panels.push(name);if(name==='compte')window.calls.account++},inrAgentEnabled:false,showInrAgent:false,isAdmin:false,
        userEmail:null,userFirstLetter:'Q',profileIncomplete:false,activityIncomplete:false,userMenuOpen:false,setUserMenuOpen(){},onOpenHelp(){},handleLogout(){window.calls.logout++}
      }),React.createElement('button',{'data-open-planning':true,style:{position:'fixed',bottom:20,left:20},onClick:()=>setOpen(true)},'Ouvrir le planning'),React.createElement(Planning,{
        open,items:[],mutationState:'idle',showStats:false,showCampaigns:false,onClose:()=>setOpen(false),onOpenContent(){},onReschedule(){},onDelete(){}
      }));
    }
    window.unmount=()=>root.unmount();root.render(React.createElement(React.StrictMode,null,React.createElement(App)));
  ` });
  try { await page.locator("[data-dashboard-topbar]").waitFor({ state: "attached" }); } catch (error) { if (errors.length) throw new Error(errors.join("\n")); throw error; }
  return { errors, title: messages.agent.actions_programmees_77ae2684 };
}

test("the desktop header keeps support next to the account and opens the tracked badge QR instead of settings once available", async () => {
  const browser = await browserType.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 842 } });
    const { errors } = await mount(page);
    const controls = page.locator(".dock_headerRightSlot button");
    const boxes = await controls.evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().toJSON()));
    assert.equal(boxes.length, 4);
    assert.ok(boxes.every((box, index) => box.width > 0 && (index === 0 || boxes[index - 1].right <= box.left)),
      "account, support, language and logout must appear side by side in tab order");
    assert.equal(await controls.nth(0).getAttribute("data-dashboard-action"), "account");
    assert.equal(await controls.nth(1).getAttribute("data-dashboard-action"), "contact");
    assert.equal(await controls.nth(2).getAttribute("aria-haspopup"), "menu");
    assert.equal(await controls.nth(2).locator("img").count(), 1);
    assert.equal(await controls.nth(2).locator(".dash_languageShort").count(), 0);
    assert.equal(await controls.nth(3).getAttribute("data-dashboard-action"), "logout");
    assert.equal(await controls.nth(3).locator("svg").count(), 1);
    assert.equal(boxes[2].width, boxes[3].width);
    assert.equal(boxes[2].height, boxes[3].height);
    await controls.nth(1).click();

    const shortcut = page.getByTestId("dashboard-badge-qr-open");
    assert.equal(await shortcut.locator("svg[data-badge-qr-icon]").count(), 1);
    const right = page.locator('[data-dashboard-desktop-dock="right"]');
    assert.equal(await right.getByTestId("dashboard-badge-qr-open").count(), 1);
    const positions = await Promise.all([right.getByTestId("dashboard-contacts-open"), right.getByTestId("dashboard-google-reviews-open"),
      shortcut, right.locator('[data-dashboard-panel="boutique"]')].map(button => button.boundingBox()));
    assert.ok(positions.every((box, index) => box && box.width > 0 && (index === 0 || positions[index - 1]!.x + positions[index - 1]!.width <= box.x)));
    await shortcut.click();
    assert.deepEqual(await page.evaluate("window.calls.panels"), ["contact", "inrbadge"]);
    const url = "https://app.inrcy.com/badge/fixture";
    await page.evaluate((url) => (window as unknown as { fixture: { setBadge: (value: string) => void } }).fixture.setBadge(url), url);
    await page.evaluate(`(() => {
      const fixture = document.createElement('article');
      fixture.id = 'channel-badge';
      fixture.setAttribute('data-channel-bubble', '');
      fixture.style.cssText = 'position:fixed;left:40px;top:110px;width:520px;height:560px';
      document.body.appendChild(fixture);
      require('react-dom/client').createRoot(fixture).render(require('react').createElement(
        require('./InrBadgeBubbleActions').InrBadgeQrButton, {compact:true, publicUrl:'https://app.inrcy.com/badge/fixture'}
      ));
    })()`);
    const bubbleIcon = page.locator("#channel-badge button svg[data-badge-qr-icon]");
    assert.equal(await shortcut.locator("svg").evaluate(node => node.outerHTML), await bubbleIcon.evaluate(node => node.outerHTML));
    const panel = right.locator("dialog").filter({ has: page.locator(`a[href="${url}"]`) });
    await panel.waitFor({ state: "attached" });
    assert.equal(await panel.isVisible(), false);
    await shortcut.press("Enter");
    await panel.waitFor();
    const code = panel.getByRole("img", { name: /Atelier/ });
    const matrix = createInrBadgeQrMatrix(createInrBadgeQrTrackingUrl(url));
    const path = matrix.flatMap((row, y) => row.flatMap((dark, x) => dark ? [`M${x + 4} ${y + 4}h1v1h-1z`] : [])).join("");
    assert.equal(await code.locator("path").getAttribute("d"), path, "The QR represents this badge's tracked link");
    assert.equal(await panel.getByRole("link").getAttribute("href"), url);
    assert.deepEqual(await page.evaluate("window.calls.panels"), ["contact", "inrbadge"]);
    for (const viewport of [{ width: 1366, height: 842 }, { width: 1707, height: 897 }, { width: 1280, height: 440 }]) {
      await page.setViewportSize(viewport);
      const bounds = await panel.boundingBox();
      assert.ok(bounds);
      assert.ok(Math.abs(bounds.x + bounds.width / 2 - viewport.width / 2) <= 1, "The dashboard QR is horizontally centered");
      assert.ok(Math.abs(bounds.y + bounds.height / 2 - viewport.height / 2) <= 1, "The dashboard QR is vertically centered");
      assert.ok(bounds.x >= 11 && bounds.y >= 11, "The complete panel fits in the viewport");
      const qr = await code.boundingBox();
      assert.ok(qr && qr.width >= 180 && Math.abs(qr.width - qr.height) <= 1 && qr.y + qr.height <= viewport.height);
    }
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 1366, height: 842 });
    const bubble = page.locator("#channel-badge");
    await bubble.getByRole("button").click();
    const channelPanel = bubble.locator("dialog");
    await channelPanel.waitFor();
    // Canaux measures the open dialog on toggle, after the initial placement.
    await page.waitForFunction(() => {
      const article = document.getElementById("channel-badge")!;
      const bounds = article.getBoundingClientRect();
      const qr = article.querySelector("dialog")!.getBoundingClientRect();
      return Math.abs(qr.x + qr.width / 2 - bounds.x - bounds.width / 2) <= 1
        && Math.abs(qr.y + qr.height / 2 - bounds.y - bounds.height / 2) <= 1;
    });
    await page.keyboard.press("Escape");
    await channelPanel.waitFor({ state: "hidden" });
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

for (const viewport of [
  { width: 1366, height: 842 }, { width: 1707, height: 842 }, { width: 390, height: 842 },
  { width: 768, height: 1024 }, { width: 820, height: 1180 }, { width: 834, height: 1194 },
  { width: 1024, height: 768 },
]) {
  const { width } = viewport;
  test(`the real dashboard header leaves the planning screen, accessibility tree and tab order at ${width}x${viewport.height} and returns on close`, async () => {
    const browser = await browserType.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport, hasTouch: width <= 1100, isMobile: width <= 1100 });
      const { errors, title } = await mount(page);
      const header = page.locator("[data-dashboard-topbar]"), account = page.locator('[data-dashboard-action="account"]');
      const initiallyVisible = await header.isVisible();
      const before = await header.boundingBox();
      if (width > 1100) assert.ok(before);
      assert.equal(await header.getAttribute("inert"), null);
      if (width > 1100) {
        assert.equal(await page.getByRole("button", { name: "Mon compte", exact: true }).count(), 1);
        assert.equal(await page.getByRole("button", { name: "Ouvrir iNrAssistant", exact: true }).count(), 1, "the real desktop portal is accessible on the dashboard");
        await account.click(); assert.equal(await page.evaluate(() => (window as unknown as { calls: { account: number } }).calls.account), 1);
      }
      await page.locator("[data-open-planning]").click();
      const planning = page.getByRole("dialog", { name: title, exact: true });
      await planning.waitFor();
      const planningBounds = await planning.boundingBox();
      assert.ok(planningBounds);
      assert.ok(planningBounds.x >= -1 && planningBounds.x + planningBounds.width <= viewport.width + 1, "the planning stays within the viewport width");
      assert.ok(planningBounds.y >= -1 && planningBounds.y < viewport.height, "the planning header stays reachable");
      await page.waitForFunction(() => document.querySelector("[data-dashboard-topbar]")?.hasAttribute("inert"));
      assert.equal(await header.isVisible(), false);
      assert.equal(await header.getAttribute("aria-hidden"), "true");
      for (const dock of await page.locator("[data-dashboard-desktop-dock]").all()) {
        assert.equal(await dock.getAttribute("inert"), "");
        assert.equal(await dock.getAttribute("aria-hidden"), "true");
      }
      assert.equal(await page.getByRole("button", { name: "Mon compte", exact: true }).count(), 0, "the background account action is absent from the accessibility tree");
      assert.equal(await page.getByRole("button", { name: "Ouvrir iNrAssistant", exact: true }).count(), 0, "portal controls outside the header DOM are also excluded");
      if (width > 1100) assert.equal(await account.evaluate(element => {
        const rect = element.getBoundingClientRect(), hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return Boolean(hit?.closest("[data-inrcy-tool-overlay]"));
      }), true, "the planning receives pointer events at the former header position");
      await account.evaluate(element => (element as HTMLElement).focus());
      assert.equal(await account.evaluate(element => document.activeElement === element), false, "inert also prevents programmatic focus on the background header");
      const firstAction = planning.locator("button").first(); await firstAction.focus();
      for (let index = 0; index < 8; index++) {
        await page.keyboard.press("Tab");
        assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest('[data-dashboard-topbar], [data-dashboard-desktop-dock]'))), false);
      }
      await page.evaluate(() => (window as unknown as { fixture: { setOpen: (open: boolean) => void } }).fixture.setOpen(false));
      await planning.waitFor({ state: "detached" });
      await page.waitForFunction(() => !document.querySelector("[data-dashboard-topbar]")?.hasAttribute("inert"));
      assert.equal(await header.isVisible(), initiallyVisible, "the mobile header keeps its original responsive visibility");
      assert.equal(await header.getAttribute("inert"), null);
      assert.deepEqual(await header.boundingBox(), before, "suppression preserves the dashboard layout instead of removing its header height");
      if (width > 1100) { assert.equal(await page.getByRole("button", { name: "Mon compte", exact: true }).count(), 1); await account.click(); assert.equal(await page.evaluate(() => (window as unknown as { calls: { account: number } }).calls.account), 2); }
      assert.deepEqual(errors, []);
      await browser.close();
    } finally { if (browser.isConnected()) await browser.close(); }
  });
}

test("the real overlay hook keeps the dashboard suppressed until the final visible workspace closes, and ignores compact or hidden workspaces", async () => {
  const browser = await browserType.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 842 } });
    const { errors } = await mount(page);
    const header = page.locator("[data-dashboard-topbar]");
    await page.evaluate(() => { const compact = document.createElement("div"); compact.id = "compact"; compact.setAttribute("role", "dialog"); document.body.append(compact); });
    assert.equal(await header.getAttribute("inert"), null, "ordinary menus and compact confirmations do not suppress the dashboard");
    await page.evaluate(() => { const hidden = document.createElement("div"); hidden.id = "cached"; hidden.hidden = true; hidden.innerHTML = '<div data-inrcy-tool-overlay></div>'; document.body.append(hidden); });
    assert.equal(await header.getAttribute("inert"), null, "a cached hidden workspace is inactive");
    await page.evaluate(() => { const first = document.createElement("div"); first.id = "workspace-a"; first.setAttribute("data-inrcy-tool-overlay", ""); document.body.append(first); });
    await page.waitForFunction(() => document.querySelector("[data-dashboard-topbar]")?.hasAttribute("inert"));
    await page.evaluate(() => { const second = document.createElement("div"); second.id = "workspace-b"; second.setAttribute("data-inrcy-tool-overlay", ""); document.body.append(second); document.getElementById("workspace-a")?.remove(); });
    assert.equal(await header.getAttribute("inert"), "");
    await page.evaluate(() => document.getElementById("workspace-b")?.removeAttribute("data-inrcy-tool-overlay"));
    await header.waitFor({ state: "visible" });
    assert.equal(await header.getAttribute("inert"), null, "removing the final opt-in marker restores the header too");
    await page.evaluate(() => (window as unknown as { unmount: () => void }).unmount());
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
