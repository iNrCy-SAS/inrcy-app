import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import { chromium, devices, webkit, type Locator, type Page } from "@playwright/test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const compile = (file: string) => ts.transpileModule(read(file), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText;
const sources: Record<string, string> = {};
for (const [name, file] of Object.entries({
  react: "react.production.js", "react/jsx-runtime": "react-jsx-runtime.production.js",
  "react-dom": "react-dom.production.js", "react-dom/client": "react-dom-client.production.js", scheduler: "scheduler.production.js",
})) sources[name] = readFileSync(join(dirname(require.resolve(`${name.split("/")[0]}/package.json`)), "cjs", file), "utf8");
for (const name of ["RichMailEditor", "RichTextToolbar", "EditorLinkDialog", "EditorFontControls", "EmojiPickerButton"]) sources[name] = compile(`app/dashboard/_components/${name}.tsx`);
for (const name of ["mailRichText", "aiEnginePreference"]) sources[name] = compile(`lib/${name}.ts`);
sources.workflowCampaignState = compile("app/dashboard/_lib/workflowCampaignState.ts");
const locales = ["fr-FR", "en-GB", "es-ES", "it-IT", "de-DE", "nl-NL", "pt-PT", "th-TH", "zh-CN", "tr-TR"];
const catalogs: Record<string, Record<string, Record<string, string>>> = Object.fromEntries(locales.map(locale =>
  [locale, Object.fromEntries(["mails", "media"].map(namespace => [namespace, JSON.parse(read(`messages/${locale}/${namespace}.json`))]))]));
const messages = catalogs["fr-FR"].mails;
const initialText = "Bonjour, accédez à mon espace iNrCy pour découvrir Bluesky.";
const initialHtml = "Bonjour, accédez à mon espace iNrCy pour découvrir Bluesky.";
const fixture = `
const sources=${JSON.stringify(sources)}, catalogs=${JSON.stringify(catalogs)}, cache={};
let locale='fr-FR', onReopen;
function load(id) {
  const name=sources[id] ? id : id.split('/').pop();
  if(name.endsWith('.module.css')) return {__esModule:true,default:new Proxy({}, {get:(_,key)=>key})};
  if(id==='next-intl') return {useTranslations:ns=>(key,values={})=>Object.entries(values).reduce((text,[name,value])=>text.split('{'+name+'}').join(String(value)),catalogs[locale][ns][key] || key), useLocale:()=>locale};
  if(name==='useInrAssistantLocalInterface') return {useInrAssistantLocalInterface(){}};
  if(name==='inrAssistantShellSelection') return {parseInrAssistantShellSelection:()=>null};
  if(!sources[name]) throw Error('Unexpected link editor dependency '+id);
  if(!cache[name]) { const module=cache[name]={exports:{}}; new Function('require','module','exports',sources[name])(load,module,module.exports); }
  return cache[name].exports;
}
const React=load('react'), h=React.createElement, rich=load('mailRichText'), workflow=load('workflowCampaignState');
const root=load('react-dom/client').createRoot(document.querySelector('main'));
function Composer() {
  const [value,setValue]=React.useState({text:${JSON.stringify(initialText)},html:${JSON.stringify(initialHtml)}});
  const [generation,setGeneration]=React.useState(0);
  window.snapshot=()=>value;
  window.save=()=>workflow.saveWorkflowCampaignState({
    version:1,kind:'fideliser',action:'inform',folder:'fidelisations',trackKind:'fideliser',trackType:'newsletter_mail',
    subject:'Bluesky',bodyText:value.text,bodyHtml:value.html,attachments:[],stage:'editor'
  },'newsletter');
  window.reopen=()=>{const draft=workflow.readWorkflowCampaignState('newsletter');setValue({text:draft.bodyText,html:draft.bodyHtml});setGeneration(x=>x+1);};
  window.empty=()=>{setValue({text:'',html:''});setGeneration(x=>x+1);};
  window.htmlForSend=()=>rich.normalizeRichMailHtmlForSend(value.text,value.html);
  return h('section',{'data-editor-generation':generation},h(load('RichMailEditor').default,{key:generation,text:value.text,html:value.html,onChange:setValue,
    highlightTemplatePlaceholders:false,allowFullscreen:true,minHeight:260,maxLength:6000}));
}
window.mount=nextLocale=>{locale=nextLocale||'fr-FR';root.render(h(Composer,{key:locale}));};
window.mount('fr-FR');
`;
type Fixture = typeof window & {
  mount: (locale: string) => void;
  snapshot: () => { text: string; html: string };
  save: () => void;
  reopen: () => void;
  empty: () => void;
  htmlForSend: () => string;
};

async function selectText(editor: Locator, text: string, collapsed = false) {
  await editor.evaluate((node, { text, collapsed }) => {
    node.focus();
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let child: Node | null;
    while ((child = walker.nextNode())) {
      const offset = (child.textContent || "").indexOf(text);
      if (offset < 0) continue;
      const range = document.createRange();
      range.setStart(child, offset);
      range.setEnd(child, offset + (collapsed ? 0 : text.length));
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      node.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
      return;
    }
    throw new Error("Missing selectable editor text " + text);
  }, { text, collapsed });
}

async function openLink(page: Page, touch = false) {
  const button = page.getByRole("button", { name: messages.editor_link_button, exact: true });
  if (touch) await button.tap(); else await button.click();
  return page.getByRole("dialog", { name: new RegExp(`^${messages.editor_link_add}$|^${messages.editor_link_edit}$`) });
}

async function replaceEditor(page: Page, action: "reopen" | "empty") {
  const generation = Number(await page.locator("[data-editor-generation]").getAttribute("data-editor-generation"));
  await page.evaluate(action => (window as Fixture)[action](), action);
  await page.locator(`[data-editor-generation="${generation + 1}"]`).waitFor();
}

async function pasteContent(editor: Locator, html: string, plain: string) {
  await editor.evaluate((node, { html, plain }) => {
    node.focus();
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    const transfer = new DataTransfer();
    transfer.setData("text/plain", plain);
    if (html) transfer.setData("text/html", html);
    node.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: transfer }));
  }, { html, plain });
}

for (const [contextName, engine, context] of [
  ["Chromium desktop", chromium, { viewport: { width: 1440, height: 900 } }],
  ["WebKit desktop", webkit, { viewport: { width: 1440, height: 900 } }],
  ["WebKit iPad", webkit, { ...devices["iPad (gen 7) landscape"] }],
] as const) test(`links survive selection, editing, paste and campaign draft restoration (${contextName})`, async t => {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage(context);
    page.setDefaultTimeout(5000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.stack ?? error.message));
    const css = read("app/dashboard/_components/EditorLinkDialog.module.css");
    await page.route("https://editor.fixture.invalid/**", route => route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html lang="fr"><style>body{margin:0;padding:24px;background:#10182b;color:white;font:16px Arial}main{max-width:900px;margin:auto}button{color:inherit}${css}</style><main></main></html>`,
    }));
    await page.goto("https://editor.fixture.invalid/");
    await page.addScriptTag({ content: fixture });
    const editor = () => page.locator('[contenteditable="true"][aria-multiline="true"]');
    await editor().filter({ hasText: initialText }).waitFor();
    const touch = contextName.includes("iPad");
    const toolbar = page.getByRole("toolbar");
    const buttons = toolbar.getByRole("button");
    assert.deepEqual((await buttons.allTextContents()).slice(0, 4), ["B", "I", "U", "Aa"]);
    assert.equal(await buttons.nth(4).getAttribute("aria-label"), messages.editor_link_button);
    const centered = await buttons.nth(4).evaluate(button => {
      const icon = button.querySelector("svg")!.getBoundingClientRect();
      const box = button.getBoundingClientRect();
      return Math.abs(icon.left + icon.width / 2 - box.left - box.width / 2) < 1;
    });
    assert.ok(centered);
    assert.equal(await buttons.count(), 6);
    const label = "accédez à mon espace iNrCy";
    await selectText(editor(), label);
    let dialog = await openLink(page, touch);
    assert.equal(await dialog.getByRole("textbox", { name: messages.editor_link_label }).inputValue(), label);
    await dialog.getByRole("textbox", { name: messages.editor_link_url }).fill("https://app.inrcy.com/dashboard?action=channels&origin=mail");
    if (process.env.EDITOR_LINK_SCREENSHOTS && contextName !== "WebKit desktop") {
      await page.screenshot({ path: join(process.env.EDITOR_LINK_SCREENSHOTS, touch ? "editor-links-ipad.png" : "editor-links-desktop.png") });
    }
    await dialog.getByRole("button", { name: messages.editor_link_save, exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    assert.equal(await editor().locator("a").innerText(), label);
    assert.equal(await editor().locator("a").getAttribute("href"), "https://app.inrcy.com/dashboard?action=channels&origin=mail");
    assert.equal(await editor().innerText(), initialText);
    assert.match(await page.evaluate(() => (window as Fixture).snapshot().html), /href="https:\/\/app\.inrcy\.com\/dashboard\?action=channels&amp;origin=mail"/);

    await selectText(editor(), "espace", true);
    dialog = await openLink(page, touch);
    assert.equal(await dialog.getByRole("textbox", { name: messages.editor_link_url }).inputValue(), "https://app.inrcy.com/dashboard?action=channels&origin=mail");
    await dialog.getByRole("textbox", { name: messages.editor_link_url }).fill("javascript:alert(1)");
    await dialog.getByRole("button", { name: messages.editor_link_save, exact: true }).click();
    assert.ok(await dialog.isVisible(), "An unsafe URL must keep the dialog open");
    assert.ok(await dialog.getByRole("alert").isVisible());
    await dialog.getByRole("textbox", { name: messages.editor_link_url }).fill("https://app.inrcy.com/dashboard?panel=bluesky");
    await dialog.getByRole("textbox", { name: messages.editor_link_label }).fill("Connecter Bluesky");
    await dialog.getByRole("button", { name: messages.editor_link_save, exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    assert.equal(await editor().locator("a").count(), 1);
    assert.equal(await editor().locator("a").innerText(), "Connecter Bluesky");
    assert.match(await editor().innerText(), /^Bonjour, Connecter Bluesky pour découvrir Bluesky\.$/);

    await page.evaluate(() => (window as Fixture).save());
    await replaceEditor(page, "reopen");
    await editor().locator('a[href="https://app.inrcy.com/dashboard?panel=bluesky"]').waitFor();
    assert.match(await page.evaluate(() => (window as Fixture).htmlForSend()), /<a href="https:\/\/app\.inrcy\.com\/dashboard\?panel=bluesky"/);

    await page.getByRole("button", { name: messages.editor_expand_label }).click();
    await page.getByRole("dialog", { name: messages.editor_fullscreen_label }).waitFor();
    await selectText(editor(), "Connecter", true);
    dialog = await openLink(page, touch);
    await dialog.getByRole("button", { name: messages.editor_link_remove, exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    assert.equal(await editor().locator("a").count(), 0, await editor().innerHTML());
    assert.match(await editor().innerText(), /Connecter Bluesky/);
    await page.getByRole("button", { name: messages.editor_shrink_label }).click();

    await selectText(editor(), "Connecter Bluesky");
    dialog = await openLink(page, touch);
    await dialog.getByRole("textbox", { name: messages.editor_link_url }).fill("https://cancelled.example/");
    await dialog.getByRole("button", { name: messages.editor_link_cancel, exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    assert.equal(await editor().locator("a").count(), 0);
    assert.match(await editor().innerText(), /Connecter Bluesky/);

    // Reproduce clipboard HTML from a copied newsletter while keeping safe formatting.
    await editor().evaluate(node => {
      node.focus();
      const range = document.createRange(); range.selectNodeContents(node);
      const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
      const transfer = new DataTransfer();
      transfer.setData("text/plain", "Bonjour, Accéder à mon espace iNrCy.");
      transfer.setData("text/html", '<p>Bonjour, <a href="https://app.inrcy.com/dashboard?action=channels" onclick="alert(1)"><strong>Accéder à mon espace iNrCy</strong></a>.</p><script>window.pasteExecuted=true</script>');
      node.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: transfer }));
    });
    assert.equal(await editor().locator("a").getAttribute("href"), "https://app.inrcy.com/dashboard?action=channels");
    assert.equal(await editor().locator("a strong").innerText(), "Accéder à mon espace iNrCy");
    assert.equal(await editor().locator("a").getAttribute("onclick"), null);
    assert.doesNotMatch(await editor().innerHTML(), /script|pasteExecuted|onclick/);
    await page.evaluate(() => (window as Fixture).save());
    await replaceEditor(page, "reopen");
    await editor().locator("a strong").waitFor();
    assert.match(await page.evaluate(() => (window as Fixture).htmlForSend()), /<strong>Accéder à mon espace iNrCy<\/strong><\/a>/);

    const textFont = () => editor().evaluate(node => {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      let child: Node | null;
      while ((child = walker.nextNode())) if (child.textContent?.includes("Accéder")) {
        const computed = getComputedStyle(child.parentElement!);
        return { family: computed.fontFamily, size: computed.fontSize };
      }
      throw new Error("Missing styled content");
    });
    await selectText(editor(), "Accéder à mon espace iNrCy");
    await page.getByRole("button", { name: messages.editor_font_button }).click();
    await page.getByRole("combobox", { name: messages.editor_font_family }).selectOption("Georgia");
    await page.getByRole("combobox", { name: messages.editor_font_size }).selectOption("18px");
    assert.match((await textFont()).family, /Georgia/);
    await page.evaluate(() => (window as Fixture).save());
    await replaceEditor(page, "reopen");
    await editor().locator("a").waitFor();
    assert.match((await textFont()).family, /Georgia/);
    assert.equal((await textFont()).size, "18px");
    assert.match(await page.evaluate(() => (window as Fixture).htmlForSend()), /font-size:18px/);
    assert.equal(await editor().locator("a").getAttribute("href"), "https://app.inrcy.com/dashboard?action=channels");

    await selectText(editor(), "Accéder à mon espace iNrCy");
    await page.getByRole("button", { name: messages.editor_font_button }).click();
    await page.getByRole("combobox", { name: messages.editor_font_family }).selectOption("Verdana");
    await page.getByRole("combobox", { name: messages.editor_font_size }).selectOption("22px");
    await page.evaluate(() => (window as Fixture).save());
    await replaceEditor(page, "reopen");
    await editor().locator("a").waitFor();
    assert.match((await textFont()).family, /Verdana/);
    assert.equal((await textFont()).size, "22px");
    if (process.env.EDITOR_LINK_SCREENSHOTS && contextName !== "WebKit desktop") {
      await selectText(editor(), "Accéder à mon espace iNrCy");
      await page.getByRole("button", { name: messages.editor_font_button }).click();
      await page.screenshot({ path: join(process.env.EDITOR_LINK_SCREENSHOTS, touch ? "editor-fonts-ipad.png" : "editor-fonts-desktop.png") });
    }

    await replaceEditor(page, "empty");
    await page.getByRole("button", { name: messages.editor_font_button }).click();
    await page.getByRole("combobox", { name: messages.editor_font_family }).selectOption("Georgia");
    await page.getByRole("combobox", { name: messages.editor_font_size }).selectOption("18px");
    await editor().click();
    await page.keyboard.insertText("Accéder à mon espace iNrCy");
    assert.match((await textFont()).family, /Georgia/, JSON.stringify(await page.evaluate(() => (window as Fixture).snapshot())));
    await page.evaluate(() => (window as Fixture).save());
    await replaceEditor(page, "reopen");
    await editor().filter({ hasText: "Accéder à mon espace iNrCy" }).waitFor();
    assert.match((await textFont()).family, /Georgia/);
    assert.equal((await textFont()).size, "18px");

    await t.test("renaming a pasted styled link with the keyboard preserves its destination and typography", async () => {
      await pasteContent(editor(), '<a href="https://app.inrcy.com/avis?client=1&amp;nouveau=oui"><span style="font-family:Georgia;font-size:22px"><strong>Voir nos offres</strong></span></a>', "Voir nos offres");
      await selectText(editor(), "Voir nos offres", true);
      await editor().press("ControlOrMeta+k");
      const linkDialog = page.getByRole("dialog", { name: messages.editor_link_edit, exact: true });
      assert.equal(await linkDialog.getByRole("textbox", { name: messages.editor_link_url }).inputValue(), "https://app.inrcy.com/avis?client=1&nouveau=oui");
      await linkDialog.getByRole("textbox", { name: messages.editor_link_label }).fill("Découvrir nos offres");
      await linkDialog.getByRole("button", { name: messages.editor_link_save, exact: true }).click();
      await linkDialog.waitFor({ state: "detached" });
      await page.evaluate(() => (window as Fixture).save());
      await replaceEditor(page, "reopen");
      const link = editor().locator("a");
      assert.equal(await link.getAttribute("href"), "https://app.inrcy.com/avis?client=1&nouveau=oui");
      assert.equal(await link.innerText(), "Découvrir nos offres");
      assert.equal(await link.locator("strong").count(), 1);
      const appearance = await link.locator("strong").evaluate(node => ({
        family: getComputedStyle(node).fontFamily, size: getComputedStyle(node).fontSize,
      }));
      assert.match(appearance.family, /Georgia/);
      assert.equal(appearance.size, "22px");
      assert.match(await page.evaluate(() => (window as Fixture).snapshot().html), /font-family:Georgia;font-size:22px/);
    });

    await t.test("rejecting an oversized clipboard keeps the accepted rich DOM and allows continued typing", async () => {
      const beforeDom = await editor().innerHTML();
      const beforeValue = await page.evaluate(() => (window as Fixture).snapshot());
      await pasteContent(editor(), "", "x".repeat(6001));
      assert.equal((await editor().innerHTML()) === beforeDom, true, "The accepted rich DOM changed after an oversized paste");
      assert.deepEqual(await page.evaluate(() => (window as Fixture).snapshot()), beforeValue);
      assert.match(await page.getByRole("alert").innerText(), /6000/);
      await editor().click();
      await page.keyboard.press("ControlOrMeta+End");
      await page.keyboard.insertText("!");
      const continued = await page.evaluate(() => (window as Fixture).snapshot());
      assert.equal(continued.text, beforeValue.text + "!");
      assert.match(continued.html, /href="https:\/\/app\.inrcy\.com\/avis\?client=1&amp;nouveau=oui"/);
      assert.match(continued.html, /font-family:Georgia;font-size:22px/);
    });

    if (contextName === "Chromium desktop") {
      await replaceEditor(page, "empty");
      for (const locale of locales) {
        await page.evaluate(locale => (window as Fixture).mount(locale), locale);
        const catalog = catalogs[locale].mails;
        await page.getByRole("button", { name: catalog.editor_link_button, exact: true }).click();
        const translatedDialog = page.getByRole("dialog", { name: catalog.editor_link_add, exact: true });
        await translatedDialog.getByRole("textbox", { name: catalog.editor_link_url }).waitFor();
        await translatedDialog.getByRole("textbox", { name: catalog.editor_link_label }).waitFor();
        await translatedDialog.getByRole("button", { name: catalog.editor_link_cancel, exact: true }).click();
      }
    }
    assert.deepEqual(errors, []);
    t.diagnostic("Real rich editor, real link dialog, sanitizer, session-storage draft and send normalization were exercised.");
  } finally { await browser.close(); }
});

const composeSources = {
  MailboxComposeModal: compile("app/dashboard/mails/_components/MailboxComposeModal.tsx"),
  mailboxInlineStyles: compile("app/dashboard/mails/_components/mailboxInlineStyles.ts"),
  mailEncoding: compile("lib/mailEncoding.ts"),
  TemplateSubjectInlineEditor: compile("app/dashboard/_components/TemplateSubjectInlineEditor.tsx"),
  BusinessDnaIcon: compile("app/dashboard/_components/BusinessDnaIcon.tsx"),
};
const composeFixture = `
Object.assign(sources,${JSON.stringify(composeSources)});
for (const name of ["MediaLibraryPickerModal","MediaOptimizerModal","AiContentReportButton","CampaignScheduleModal"]) {
  sources[name] = "module.exports=()=>null";
}
for (const name of ["userFacingErrors","mediaLibraryOptimizationPolicy","mediaUploadPolicy","inrcyDialog"]) {
  sources[name] = "module.exports={}";
}
sources.useUnsavedExitGuard="exports.useUnsavedExitGuard=()=>{}";
sources.mailboxPhase1="exports.pill=()=>({cls:'',label:'IMAP'})";
sources.mailboxPhase25="exports.normalizeEmails=value=>value.split(',').filter(Boolean)";
catalogs['fr-FR']['dashboard.personalization']=${JSON.stringify(JSON.parse(read("messages/fr-FR/dashboard.json")).personalization)};
window.sent=0;
function Compose({prefix}) {
  const account={id:'1',provider:'IMAP',email_address:'contact@example.test'};
  const [subject,setSubject]=React.useState(prefix+'Bluesky dans iNrCy');
  const [to,setTo]=React.useState('client@example.test');
  const [html,setHtml]=React.useState('Bonjour,<br><br><a href="https://app.inrcy.com/dashboard">Accéder à mon espace iNrCy</a>');
  const [text,setText]=React.useState(rich.richMailHtmlToText(html));
  window.readCompose=()=>({subject,to,text,html,sent:window.sent});
  return h(load('MailboxComposeModal').default,{
    open:true,mailAccounts:[account],selectedAccount:account,selectedAccountId:account.id,
    subject,setSubject,to,setTo,html,setHtml,text,setText,composeRecipientList:[to],composeAttachments:[],
    crmFilter:'',crmDepartment:'',selectedCrmCount:0,filteredContacts:[],selectedToSet:new Set([to]),
    signatureEnabled:false,signaturePreview:'',signatureImageUrl:'',fileInputId:'test-files',
    doSend:()=>{window.sent++},onClose:()=>{throw Error('Compose dialog closed unexpectedly')},
  });
}
window.openCompose=prefix=>load('react-dom').flushSync(()=>root.render(h(Compose,{key:prefix,prefix})));
`;
type ComposePage = Window & {
  openCompose: (prefix: string) => void;
  readCompose: () => { to: string; subject: string; text: string; html: string; sent: number };
};

for (const [device, engine, viewport] of [
  ["desktop", chromium, { width: 1440, height: 900 }],
  ["ipad", webkit, { width: 1024, height: 768 }],
  ["mobile", webkit, { width: 390, height: 844 }],
] as const) test(`iNrSend compose toolbar preserves the selected link, recipients and subject across fullscreen (${device})`, async () => {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ viewport, hasTouch: device !== "desktop" });
    page.setDefaultTimeout(5000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    const css = read("app/globals.css").replace('@import "tailwindcss";', read("node_modules/tailwindcss/preflight.css")) +
      read("app/dashboard/mails/mails.module.css").replace(/:global\(([^)]+)\)/g, "$1") + read("app/dashboard/_components/EditorLinkDialog.module.css");
    await page.route("**/*", route => route.request().resourceType() === "image"
      ? route.fulfill({ contentType: "image/svg+xml", body: read("public/icons/business-dna.svg") })
      : route.fulfill({ contentType: "text/html", body: `<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#10182b;color:white;font:16px Arial}*{box-sizing:border-box}${css}</style><main></main></html>` }));
    await page.goto("https://editor.fixture.invalid/");
    await page.addScriptTag({ content: fixture + composeFixture });
    const readState = () => page.evaluate(() => (window as unknown as ComposePage).readCompose());
    for (const prefix of ["", "Re: ", "Tr: "]) {
      await page.evaluate(prefix => (window as unknown as ComposePage).openCompose(prefix), prefix);
      assert.deepEqual(errors, []);
      const toolbar = page.getByRole("toolbar");
      const editor = page.locator('[contenteditable="true"][aria-multiline="true"]');
      await toolbar.evaluate(node => {
        const body = node.closest(".composeModalBody")!;
        body.scrollTop += node.getBoundingClientRect().top - body.getBoundingClientRect().top - 100;
      });
      const bounds = await toolbar.boundingBox();
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= viewport.width);
      assert.equal(await toolbar.getByRole("button").count(), 6);
      if (!prefix && process.env.EDITOR_LINK_SCREENSHOTS) await page.screenshot({path: join(process.env.EDITOR_LINK_SCREENSHOTS, "compose-" + device + ".png")});
      const before = await readState();
      const label = "Accéder à mon espace iNrCy";
      await selectText(editor, label);
      const expand = page.getByRole("button", { name: messages.editor_expand_label });
      if (device === "desktop") await expand.click(); else await expand.tap();
      await page.getByRole("dialog", { name: messages.editor_fullscreen_label }).waitFor();
      assert.equal(await page.evaluate(() => window.getSelection()?.toString()), label);
      await toolbar.getByRole("button", { name: messages.editor_font_button }).click();
      await page.getByRole("combobox", { name: messages.editor_font_family }).selectOption("Georgia");
      await page.getByRole("combobox", { name: messages.editor_font_size }).selectOption("22px");
      if (!prefix && process.env.EDITOR_LINK_SCREENSHOTS) await page.screenshot({path: join(process.env.EDITOR_LINK_SCREENSHOTS, "compose-expanded-" + device + ".png")});
      if (prefix === "Re: ") await page.keyboard.press("Escape");
      else await page.getByRole("button", { name: messages.editor_shrink_label }).click();
      await expand.waitFor();
      assert.equal(await editor.locator("a").getAttribute("href"), "https://app.inrcy.com/dashboard");
      assert.equal(await page.evaluate(() => window.getSelection()?.toString()), label);
      const after = await readState();
      assert.deepEqual({ ...after, html: before.html }, before);
      assert.match(after.html, /font-family:Georgia/);
      assert.match(after.html, /font-size:22px/);
      assert.equal(after.sent, 0);
      assert.deepEqual(errors, []);
    }
  } finally { await browser.close(); }
});
