import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { chromium, type Page } from "@playwright/test";
import postcss from "postcss";
import ts from "typescript";
const require = createRequire(import.meta.url), repo = fileURLToPath(new URL("../../", import.meta.url));
const ACCOUNT = "10000000-0000-4000-8000-000000000001", ACTOR = "20000000-0000-4000-8000-000000000002";
const packageSource = (name: string, file: string) => readFileSync(join(dirname(require.resolve(`${name}/package.json`)), "cjs", file), "utf8");
const sources: Record<string, string> = { react: packageSource("react", "react.production.js"), "react/jsx-runtime": packageSource("react", "react-jsx-runtime.production.js"), "react-dom": packageSource("react-dom", "react-dom.production.js"), "react-dom/client": packageSource("react-dom", "react-dom-client.production.js"), scheduler: packageSource("scheduler", "scheduler.production.js") }, links: Record<string, Record<string, string>> = {};
function add(file: string) {
  const id = file.replaceAll("\\", "/"); if (sources[id]) return id; const raw = readFileSync(file, "utf8"); sources[id] = ts.transpileModule(raw, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText; links[id] = {};
  const ast = ts.createSourceFile(file, raw, ts.ScriptTarget.Latest, true);
  for (const node of ast.statements) if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly && ts.isStringLiteral(node.moduleSpecifier)) { const name = node.moduleSpecifier.text; if (name.endsWith(".css") || ["@/lib/browserAccountCache", "@/lib/supabaseClient"].includes(name) || /DashboardViewerAccessProvider|DashboardEditionProvider|DashboardAssistantSession|dashboardAssistantCopy|dashboardAssistantSessionState|useAssistantFirstArrival|DashboardUnsavedNavigationProvider/.test(name)) continue;
    const base = name.startsWith("@/") ? resolve(repo, name.slice(2)) : name.startsWith(".") ? resolve(dirname(file), name) : ""; if (!base) continue; const target = [base, base + ".ts", base + ".tsx"].find(value => existsSync(value)); assert.ok(target, name); links[id][name] = add(target);
  } return id;
}
const component = add(resolve(repo, "app/dashboard/settings/_components/InrBadgeSettingsContent.tsx")), nativeModule = add(resolve(repo, "lib/inrAssistantLocalInterface.ts")), providerModule = add(resolve(repo, "app/dashboard/_components/DashboardAssistantProvider.tsx")), actionsModule = add(resolve(repo, "lib/inrAssistantUiActions.ts")), canvasModule = add(resolve(repo, "lib/inrBadgeThemeClient.ts"));
const messages = JSON.parse(readFileSync(resolve(repo, "messages/fr-FR/settings.json"), "utf8"));
const dialogModule = add(resolve(repo, "app/dashboard/_components/ChannelParametersDialog.tsx"));
const channelBubble = JSON.parse(readFileSync(resolve(repo, "messages/fr-FR/dashboard.json"), "utf8")).channelBubble;
const fixture = `
const sources=${JSON.stringify(sources)},links=${JSON.stringify(links)},subject=${JSON.stringify(component)},nativeId=${JSON.stringify(nativeModule)},providerId=${JSON.stringify(providerModule)},actionsId=${JSON.stringify(actionsModule)},canvasId=${JSON.stringify(canvasModule)},messages=${JSON.stringify(messages)},cache={},process={env:{}};
window.account=${JSON.stringify(ACCOUNT)};window.actor=${JSON.stringify(ACTOR)};window.errors=[];window.canvasReads=0;window.addEventListener('error',event=>window.errors.push(String(event.error?.stack||event.message)));
const getContext=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(...args){if(args[0]==='2d')window.canvasReads++;return getContext.apply(this,args)};
const t=(key,values={})=>String(messages[key]??key).replace(/\\{(\\w+)\\}/g,(_,name)=>values[name]??'');
function load(id){if(cache[id])return cache[id].exports;const module=cache[id]={exports:{}};function require(name){
 if(name.endsWith('.css'))return{__esModule:true,default:new Proxy({},{get:(_,key)=>name.split('/').pop().replace('.module.css','')+'_'+String(key)})};
 if(name==='next-intl')return{useTranslations:ns=>ns==='dashboard.channelBubble'?key=>bubble[key]:t,useLocale:()=> 'fr-FR'};if(name==='next/navigation')return{usePathname:()=>'/dashboard',useSearchParams:()=>new URLSearchParams('panel=inrbadge'),useRouter:()=>({refresh(){},push(){throw Error('Badge theme must not navigate')}})};
 if(name==='@/lib/supabaseClient')return{createClient:()=>({auth:{onAuthStateChange(){return{data:{subscription:{unsubscribe(){}}}}}}})};
 if(name.endsWith('DashboardAssistantSession'))return{__esModule:true,default:props=>{window.assistantProps=props;return null}};if(name.endsWith('dashboardAssistantCopy'))return{dashboardAssistantCopy:()=>({open:'Open',restore:'Restore',minimize:'Minimize'})};if(name.endsWith('dashboardAssistantSessionState'))return{clearActorSessions(){}};if(name.endsWith('useAssistantFirstArrival'))return{useAssistantFirstArrival(){}};if(name.endsWith('DashboardUnsavedNavigationProvider'))return{useDashboardUnsavedNavigation:()=>({requestNavigation:async action=>{await action();return true}})};
 if(name==='@/lib/browserAccountCache')return{getActiveBrowserUserId:()=>window.account};if(name.endsWith('DashboardViewerAccessProvider'))return{useDashboardViewerAccess:()=>({actorUserId:window.actor,activeAccountId:window.account,metaPilotEnabled:false})};if(name.endsWith('DashboardEditionProvider'))return{useDashboardEdition:()=> window.edition ?? 'basic'};
 if(name==='@/lib/inrBadgeThemeClient')return load(canvasId);const target=links[id]?.[name]??name;if(!sources[target])throw Error('Unexpected native Badge fixture dependency '+name);return load(target)
 }new Function('require','module','exports','process',sources[id])(require,module,module.exports,process);return module.exports}
const React=load('react'),Component=load(subject).default,Provider=load(providerId).default,root=load('react-dom/client').createRoot(document.getElementById('root')),profile={userId:${JSON.stringify(ACCOUNT)},logoUrl:'https://badge-theme.fixture.invalid/native-logo.svg',companyLegalName:'Synthetic workshop',firstName:'Example',lastName:'Professional',phone:'',contactEmail:''},channels=Object.fromEntries(['inrSearch','siteWeb','googleBusiness','facebook','instagram','threads','linkedin','mails','tiktok','youtubeShorts'].map(key=>[key,{connected:false}]));
const bubble=${JSON.stringify(channelBubble)},Dialog=load(${JSON.stringify(dialogModule)}).default;
if(window.edition){
  Object.assign(profile,{companyLegalName:'Atelier des Lilas',firstName:'Camille',lastName:'Martin',phone:'+33600000000',contactEmail:'contact@example.com'});
  for(const name of ['siteWeb','googleBusiness','facebook','instagram','inrSearch','youtubeShorts'])channels[name]={connected:true,url:'https://example.com/'+name};
}
window.renderFixture=()=>{
  const badge=React.createElement(Component,{profile,publicUrl:'https://badge-theme.fixture.invalid/badge/native-workshop',profileReady:true,channels,onOpenProfile(){},onOpenCalendarSettings(){}});
  root.render(React.createElement(Provider,null,window.edition?React.createElement(Dialog,{fullScreen:true,name:'iNr’Badge',onClose(){}},badge):badge));
};window.renderFixture();
window.nativeHint=()=>load(nativeId).getInrAssistantLocalInterfaceHints({actorUserId:window.actor,accountId:window.account,pathname:'/dashboard'})?.find(hint=>hint.id==='badge_identity_theme');
window.runNative=async(revision)=>{const hint=window.nativeHint();if(!hint)return false;const actions=load(actionsId).inrAssistantUiActionsFromToolResult('badge-logo-native',{ok:true,uiCommand:{command:'refresh_badge_theme_from_logo',selection:{kind:'channel',id:'inrbadge'},revision:revision||hint.revision}});window.providerResults=await window.assistantProps.onUiActions(actions);return window.providerResults[0]?.status==='applied'};
`;
async function mount(page: Page, mode: "ok" | "reject" | "wrong_readback" | "switch_actor" = "ok") {
  let theme: Record<string, unknown> = { id: "aurora", identityColors: null }, reads = 0; const writes: Array<Record<string, unknown>> = [], paths: string[] = [];
  await page.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url()); paths.push(url.pathname);
    if (url.pathname.endsWith("/icon.png")) { if (mode === "switch_actor") await page.evaluate("window.actor='different-actor';window.renderFixture()"); await route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72"><rect width="72" height="72" fill="#de2222"/><rect width="28" height="72" fill="#2255dd"/><rect x="48" width="24" height="72" fill="#22aa55"/></svg>' }); return; }
    if (url.pathname === "/api/inrbadge/settings") {
      if (request.method() === "PATCH") { const body = request.postDataJSON() as Record<string, unknown>; writes.push(body); assert.equal(body.expectedAccountId, ACCOUNT); assert.equal(body.expectedActorUserId, ACTOR); assert.deepEqual(body.expectedTheme, theme); assert.deepEqual(Object.keys(body).sort(), ["theme", "expectedAccountId", "expectedActorUserId", "expectedTheme"].sort());
        if (mode === "reject") { await route.fulfill({ status: 409, json: { ok: false } }); return; } theme = body.theme as Record<string, unknown>;
      } else reads++;
      await route.fulfill({ json: { ok: true, accountId: ACCOUNT, actorAuthUserId: ACTOR, settings: {}, theme: mode === "wrong_readback" && writes.length ? { id: "ocean", identityColors: null } : theme, selectedMailAccountId: "" } }); return;
    }
    if (request.resourceType() === "document") { await route.fulfill({ contentType: "text/html", body: "<html><body><div id='root'></div></body></html>" }); return; }
    await route.abort();
  });
  await page.goto("https://badge-theme.fixture.invalid/dashboard"); await page.addScriptTag({ content: fixture }); await page.waitForFunction("window.errors.length||Boolean(window.nativeHint())"); assert.deepEqual(await page.evaluate("window.errors"), []); return { writes, paths, reads: () => reads, theme: () => theme };
}

test("Basic actual Badge logo operation uses real Canvas colors native scoped CAS persistence and exact readback before rendered acknowledgement", async () => {
  const browser = await chromium.launch({ headless: true }); try { const page = await browser.newPage(), h = await mount(page); const stale = await page.evaluate("window.nativeHint().revision") as string;
    const results = await page.evaluate("Promise.all([window.runNative(),window.runNative()])") as boolean[]; assert.deepEqual(results, [true, false]); assert.equal(h.writes.length, 1); assert.equal(h.theme().id, "identity"); assert.ok(h.theme().identityColors); assert.equal(await page.evaluate("window.canvasReads"), 1); assert.equal(h.reads(), 3);
    assert.equal(await page.getByRole("button", { name: /Identité entreprise/ }).getAttribute("aria-pressed"), "true"); assert.equal(await page.evaluate(revision => (window as unknown as { runNative: (revision: string) => Promise<boolean> }).runNative(revision), stale), false); assert.equal(h.writes.length, 1);
    assert.equal(await page.evaluate("window.runNative()"), true); assert.equal(h.writes.length, 1, "A repeated verified palette needs no second native PATCH"); assert.equal(await page.evaluate("window.canvasReads"), 2); assert.deepEqual(await page.evaluate("window.errors"), []); assert.ok(h.paths.every(path => path === "/dashboard" || path === "/api/inrbadge/settings" || path.endsWith("/icon.png"))); await page.close();
  } finally { await browser.close(); }
});
test("Basic actual Badge logo operation refuses provider rejection wrong persisted readback and actor drift without claiming a saved theme", async () => {
  const browser = await chromium.launch({ headless: true }); try { for (const mode of ["reject", "wrong_readback", "switch_actor"] as const) { const page = await browser.newPage(), h = await mount(page, mode); assert.equal(await page.evaluate("window.runNative()"), false, mode); assert.equal(h.writes.length, mode === "switch_actor" ? 0 : 1); assert.equal(await page.getByRole("button", { name: /Identité entreprise/ }).getAttribute("aria-pressed"), "false"); assert.equal(await page.getByText("Couleurs du logo appliquées au badge.", { exact: true }).count(), 0); assert.deepEqual(await page.evaluate("window.errors"), []); await page.close(); } } finally { await browser.close(); }
});

const editorCss = [
  "dashboard.module.css",
  "_components/ChannelParametersDialog.module.css",
  "settings/_components/InrBadgeTabs.module.css",
  "settings/_components/InrBadgeLinksEditor.module.css",
].map(file => {
  const css = postcss.parse(readFileSync(resolve(repo, "app/dashboard", file), "utf8"));
  const prefix = basename(file, ".module.css");
  css.walkRules(rule => {
    rule.selector = rule.selector.replace(/\.([A-Za-z_][\w-]*)/g, "." + prefix + "_$1");
  });
  return css.toString();
}).join("\n");

const tabNames = ["Apparence et identité", "Canaux et liens", "Options"];

test("Basic Badge tabs expose appearance channels and options without unlocking Premium links", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
    const h = await mount(page);
    await page.addStyleTag({ content: editorCss });
    const active = page.getByRole("tabpanel");
    const tab = (index: number) => page.getByRole("tab", { name: tabNames[index], exact: true });
    assert.equal(await tab(0).getAttribute("aria-selected"), "true");
    await tab(1).click();
    await active.getByRole("heading", { name: messages.badge_links_title }).waitFor();
    assert.equal(await active.getByRole("button", { name: messages.badge_links_add }).count(), 0);
    await tab(1).press("ArrowRight");
    assert.equal(await tab(2).getAttribute("aria-selected"), "true");
    await active.getByText(messages.prise_de_rdv_d4e3d750, { exact: true }).waitFor();
    await tab(0).click();
    await active.getByRole("button", { name: /Identité entreprise/ }).waitFor();
    assert.equal(h.writes.length, 0);
    assert.equal(h.reads(), 1);
    assert.deepEqual(await page.evaluate("window.errors"), []);
  } finally { await browser.close(); }
});

async function verifyBadgeLinks(page: Page) {
  type Link = { label: string; url: string; icon: string; enabled: boolean };
  let saved: Link[] = [];
  let reads = 0;
  let conflict = false;
  const writes: Link[][] = [];
  const unexpected: string[] = [];
  const origin = "https://badge-links.fixture.invalid";
  await page.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin === origin) {
      if (url.pathname === "/dashboard") {
        await route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="fr"><style>*{box-sizing:border-box}body{background:#0b1530;color:white;font:16px Arial}</style><div id="root"></div></html>' });
        return;
      }
      if (url.pathname === "/api/integrations/status") {
        await route.fulfill({ json: { mailAccounts: [] } });
        return;
      }
      if (/^\/icons\/badge-links\/[a-z]+\.svg$/.test(url.pathname)) {
        await route.fulfill({ contentType: "image/svg+xml", path: join(repo, "public", url.pathname) });
        return;
      }
      if (url.pathname === "/api/inrbadge/settings") {
        if (req.method() === "PATCH") {
          const body = req.postDataJSON();
          assert.deepEqual(body, { extraLinks: body.extraLinks, expectedExtraLinks: saved, expectedLinksAccountId: ACCOUNT, expectedLinksActorId: ACTOR });
          writes.push(body.extraLinks);
          if (conflict) {
            await route.fulfill({ status: 409, json: { ok: false } });
            return;
          }
          saved = body.extraLinks;
        } else {
          assert.equal(req.method(), "GET");
          reads++;
        }
        await route.fulfill({ json: { ok: true, accountId: ACCOUNT, actorAuthUserId: ACTOR, settings: {}, extraLinksAllowed: true, extraLinks: saved } });
        return;
      }
    }
    unexpected.push(req.url());
    await route.abort();
  });

  const tabs = page.getByRole("tab");
  const activePanel = page.getByRole("tabpanel");
  const mobile = (page.viewportSize()?.width ?? 1280) < 900;
  const linksSection = activePanel.getByRole("button", { name: /Liens supplémentaires/ });
  async function checkTab(index: number) {
    const tab = tabs.nth(index);
    await page.getByRole("tab", { selected: true, name: tabNames[index], exact: true }).waitFor();
    assert.equal(await activePanel.count(), 1);
    assert.equal(await activePanel.getAttribute("id"), await tab.getAttribute("aria-controls"));
    assert.equal(await activePanel.getAttribute("aria-labelledby"), await tab.getAttribute("id"));
    assert.equal(await tab.getAttribute("tabindex"), "0");
    const overflowing = await page.locator("dialog[open], .ChannelParametersDialog_content, [role=tablist], [role=tabpanel]:visible")
      .evaluateAll(items => items.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className));
    assert.deepEqual(overflowing, [], tabNames[index] + " should not scroll horizontally");
  }

  async function render(edition: "premium" | "standard") {
    await page.goto(origin + "/dashboard");
    await page.addStyleTag({ content: editorCss });
    await page.addScriptTag({ content: "window.edition=" + JSON.stringify(edition) + ";\n" + fixture });
    await page.getByRole("tablist").waitFor();
    assert.equal(await tabs.count(), tabNames.length);
    await checkTab(0);
    await activePanel.getByRole("heading", { name: messages.actions_rapides_abe69a9c }).waitFor();
    if (mobile && edition === "premium") {
      const theme = activePanel.getByRole("button", { name: /Identité entreprise/ });
      const logo = activePanel.getByText(messages.logo_83fce832, { exact: true });
      const phone = activePanel.getByText(messages.telephone_d3b023ea, { exact: true });
      const shared = activePanel.getByRole("button", { name: messages.informations_partagees_cbea91ba });
      const actions = activePanel.getByRole("button", { name: messages.actions_rapides_abe69a9c });
      assert.equal(await theme.isVisible(), true);
      assert.equal(await logo.isVisible(), false);
      assert.equal(await phone.isVisible(), false);
      await shared.click();
      assert.equal(await theme.isVisible(), false);
      assert.equal(await logo.isVisible(), true);
      assert.equal(await phone.isVisible(), false);
      await actions.click();
      assert.equal(await logo.isVisible(), false);
      assert.equal(await phone.isVisible(), true);
    }
    await page.getByRole("tab", { name: "Canaux et liens", exact: true }).click();
    await checkTab(1);
    await activePanel.getByRole("heading", { name: messages.badge_links_title }).waitFor();
    if (mobile && edition === "premium") {
      assert.equal(await linksSection.getAttribute("aria-expanded"), "false");
      await linksSection.click();
      assert.equal(await linksSection.getAttribute("aria-expanded"), "true");
    }
  }
  const panel = activePanel.locator(".InrBadgeLinksEditor_panel");
  const button = (name: string) => panel.getByRole("button", { name, exact: true });
  const add = button(messages.badge_links_add);
  const save = button(messages.enregistrer_le_lien_147106ab);
  const toggle = panel.getByRole("checkbox", { name: /Afficher sur la carte · WhatsApp/ });
  const waitSaved = async () => {
    await panel.getByText(messages.badge_links_saved, { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate("window.errors"), []);
  };
  const fits = async () => assert.equal(await panel.evaluate(el =>
    el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= window.innerWidth + 1
  ), true);

  await render("premium");
  await add.click();
  const category = panel.getByRole("combobox", { name: new RegExp(messages.badge_links_group) });
  await category.selectOption({ label: messages.badge_links_wallet });
  const wallet = panel.getByRole("radio", { name: messages.badge_links_wallet_icon, exact: true });
  await wallet.check();
  assert.equal(await wallet.isChecked(), true);
  assert.equal(await panel.getByLabel(messages.badge_links_label).inputValue(), messages.badge_links_wallet_icon);
  await fits();
  await category.selectOption({ label: messages.badge_links_popular });
  await panel.getByRole("radio", { name: "WhatsApp" }).check();
  assert.equal(await wallet.isVisible(), false);
  const number = panel.getByLabel(messages.badge_links_whatsapp);
  await number.fill("+33 6 00 00 00 00");
  await tabs.nth(1).press("ArrowRight");
  await checkTab(2);
  await activePanel.getByText(messages.prise_de_rdv_d4e3d750, { exact: true }).waitFor();
  assert.equal(await activePanel.getByText(messages.actions_rapides_abe69a9c, { exact: true }).count(), 0);
  assert.equal(await tabs.nth(2).evaluate(tab => document.activeElement === tab), true);
  assert.equal(await number.isVisible(), false);
  await tabs.nth(2).press("ArrowLeft");
  await checkTab(1);
  assert.equal(await tabs.nth(1).evaluate(tab => document.activeElement === tab), true);
  assert.equal(await number.inputValue(), "+33 6 00 00 00 00");
  assert.equal(writes.length, 0, "Switching tabs must preserve the draft without submitting it");
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>(".InrBadgeLinksEditor_icons img")].every(i => i.complete && i.naturalWidth));
  assert.equal(await panel.getByRole("radio", { name: "WhatsApp" }).isChecked(), true);
  assert.equal(await panel.getByRole("radio", { name: "Telegram" }).isVisible(), true);
  await fits();
  await save.click();
  await waitSaved();
  const whatsapp = { icon: "whatsapp", label: "WhatsApp", url: "https://wa.me/33600000000", enabled: true };
  assert.deepEqual(saved, [whatsapp]);
  await render("premium");
  await toggle.waitFor();
  assert.equal(reads, 2);
  assert.equal(await toggle.isChecked(), true);
  await fits();
  await toggle.click();
  await waitSaved();
  assert.equal(await toggle.isChecked(), false);
  assert.deepEqual(saved, [{ ...whatsapp, enabled: false }]);
  await toggle.click();
  await waitSaved();
  assert.deepEqual(saved, [whatsapp]);

  await button(messages.badge_links_edit).click();
  await panel.getByRole("radio", { name: messages.badge_links_shop }).check();
  await panel.getByLabel(messages.badge_links_label).fill("Mon atelier");
  await panel.getByRole("textbox", { name: messages.badge_links_url, exact: true }).fill("https://example.com/shop");
  await save.click();
  await waitSaved();
  const shop = { icon: "shop", label: "Mon atelier", url: "https://example.com/shop", enabled: true };
  assert.deepEqual(saved, [shop]);
  await button("Supprimer · Mon atelier").click();
  await fits();
  assert.equal(writes.length, 4);
  await button(messages.annuler_49ba3292).click();
  await button("Supprimer · Mon atelier").click();
  conflict = true;
  await button(messages.supprimer_1acfc1c7).click();
  await panel.getByRole("alert").waitFor();
  assert.deepEqual(saved, [shop]);
  assert.equal(await panel.getByText(messages.badge_links_saved).count(), 0);
  conflict = false;
  await button(messages.badge_links_reload).click();
  await button("Supprimer · Mon atelier").click();
  await button(messages.supprimer_1acfc1c7).click();
  await waitSaved();
  assert.deepEqual(saved, []);
  assert.equal(writes.length, 6);
  assert.deepEqual(unexpected, []);

  // Even a stale Premium response cannot mount editing controls in Standard.
  await render("standard");
  await page.waitForFunction("Boolean(window.nativeHint()) || window.errors.length");
  assert.deepEqual(await page.evaluate("window.errors"), []);
  assert.equal(await page.getByRole("button", { name: messages.badge_links_add }).count(), 0);
}

test("Premium Badge editor adds, reloads, hides, shows, changes and confirms deletion of a shortcut on mobile and desktop", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const viewport of [{ width: 375, height: 812 }, { width: 1280, height: 720 }]) {
      const page = await browser.newPage({ viewport });
      page.setDefaultTimeout(7500);
      await verifyBadgeLinks(page);
      await page.close();
    }
  } finally { await browser.close(); }
});
