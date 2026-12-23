import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import { chromium, webkit, expect, type Locator } from "@playwright/test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const compile = (source: string) => ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
const source = ts.createSourceFile("MailboxDetailsModal.tsx", read("app/dashboard/mails/_components/MailboxDetailsModal.tsx"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let content: ts.JsxElement | undefined;
const declarations = new Map<string, string>();
const visit = (node: ts.Node) => {
  if (ts.isJsxElement(node) && node.openingElement.attributes.properties.some(prop => ts.isJsxAttribute(prop) && prop.name.getText(source) === "data-mailbox-publication-content")) content = node;
  if (ts.isVariableDeclaration(node)) declarations.set(node.name.getText(source), node.getText(source));
  ts.forEachChild(node, visit);
};
visit(source);
assert.ok(content, "Use the actual history publication content panel and counters");
const helpers = ["rememberPublicationContentSelection", "syncPublicationSiteContent", "insertPublicationContentEmoji", "applyPublicationSiteContentFormat"].map(name => {
  assert.ok(declarations.has(name), name);
  return `const ${declarations.get(name)};`;
}).join("\n");
const sources: Record<string, string> = {};
for (const [name, file] of Object.entries({ react: "react.production.js", "react/jsx-runtime": "react-jsx-runtime.production.js", "react-dom": "react-dom.production.js", "react-dom/client": "react-dom-client.production.js", scheduler: "scheduler.production.js" })) {
  sources[name] = readFileSync(join(dirname(require.resolve(`${name.split("/")[0]}/package.json`)), "cjs", file), "utf8");
}
for (const name of ["RichTextToolbar", "EditorFontControls", "EditorLinkDialog", "EditorSymbolsButton", "VisiblePublicationLinkButton"]) sources[name] = compile(read(`app/dashboard/_components/${name}.tsx`));
sources.RichSiteContentEditor = compile(read("app/dashboard/booster/publier/components/RichSiteContentEditor.tsx"));
for (const name of ["boosterContentLinks", "boosterFormatting", "editorClipboard", "editorLists", "mailRichText", "sanitizeHtml"]) sources[name] = compile(read(`lib/${name}.ts`));
sources.Panel = compile(`export default function Panel({channel,busy}){
 const React=require('react'),[publicationEditForm,setForm]=React.useState({content:'Découvrez notre actualité.',title:'Titre'});
 const publicationSiteContentEditorRef=React.useRef(null),publicationContentInputRef=React.useRef(null),publicationContentSelectionRef=React.useRef(null),publicationContentInputSelectionRef=React.useRef(null);
 const isSitePublication=channel==='site_web',publicationDisplayKey=channel,activePublicationEntry={key:channel},detailsActionBusy=busy;
 const updatePublicationEdit=patch=>setForm(value=>({...value,...patch}));
 const {editableHtmlToSiteText}=require('boosterFormatting'),{readSanitizedElementHtml}=require('sanitizeHtml');
 const isSiteDisplayKey=key=>key==='site_web',i18nT=require('next-intl').useTranslations('mails'),boosterT=require('next-intl').useTranslations('booster');
 const RichTextToolbar=require('RichTextToolbar').default,{toolbarButtonStyle}=require('RichTextToolbar');
 const RichSiteContentEditor=require('RichSiteContentEditor').default,VisiblePublicationLinkButton=require('VisiblePublicationLinkButton').default,EmojiPickerButton=require('EmojiPickerButton').default;
 const styles=new Proxy({},{get:(_,key)=>String(key)}),textAreaStyle={width:'100%',fontSize:16};
 const pinterestPublicationText=null,instagramPublicationText=null,pinterestTitleIssue=null,pinterestDescriptionIssue=null,pinterestTitleCounterId='pinterest-title',pinterestDescriptionCounterId='pinterest-description',instagramCaptionCounterId='instagram-caption';
 ${helpers}
 window.historyContent=publicationEditForm.content;
 return ${content.getText(source)};
}`);
const messages = Object.fromEntries(["mails", "booster"].map(name => [name, JSON.parse(read(`messages/fr-FR/${name}.json`))]));
const fixture = `
const sources=${JSON.stringify(sources)},messages=${JSON.stringify(messages)},cache={},process={env:{NODE_ENV:'production'}};
function load(name){
 if(name==='next-intl')return {useTranslations:ns=>(key,values={})=>String(messages[ns]?.[key]||key).replace(/\\{(\\w+)\\}/g,(_,key)=>values[key]??key)};
 if(name.endsWith('.module.css'))return {__esModule:true,default:new Proxy({},{get:(_,key)=>String(key)})};
 if(name==='EmojiPickerButton')return (cache[name]||=( {exports:{default:({onBeforeOpen,onSelect,disabled,buttonStyle})=>load('react').createElement('button',{disabled,style:buttonStyle,'aria-label':'Emoji',onClick:()=>{onBeforeOpen?.();onSelect('😊');}},'😊')}})).exports;
 const id=sources[name]?name:name.split('/').at(-1).replace(/\\.tsx?$/,'');
 if(cache[id])return cache[id].exports;if(!sources[id])throw Error('Unexpected history editor import '+name);
 const m=cache[id]={exports:{}};new Function('require','module','exports',sources[id])(load,m,m.exports);return m.exports;
}
const React=load('react'),root=load('react-dom/client').createRoot(document.querySelector('main'));let key=0;
window.mount=(channel,busy=false)=>load('react-dom').flushSync(()=>root.render(React.createElement(load('Panel').default,{key:++key,channel,busy})));
window.mount('site_web');`;
type HistoryWindow = Window & { mount: (channel: string, busy?: boolean) => void; historyContent: string };

async function pasteHistoryContent(editor: Locator) {
  await editor.evaluate(node => {
    (node as HTMLElement).focus();
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    const data = new DataTransfer();
    data.setData("text/html", "<p>Première</p><p><strong>Seconde</strong><br>Suite</p>");
    data.setData("text/plain", "Première\nSeconde\nSuite");
    node.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
  });
}

for (const engine of [chromium, webkit]) test(`History publication editing uses shared controls and preserves native content (${engine.name()})`, async () => {
  const browser = await engine.launch();
  try {
    for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      page.setDefaultTimeout(5000);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/*", route => route.abort());
      await page.setContent(`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:16px;background:#101827;color:white;font:16px Arial}*{box-sizing:border-box}${read("app/dashboard/_components/EditorLinkDialog.module.css")}</style></head><body><main></main></body></html>`);
      await page.addScriptTag({ content: fixture });
      for (const channel of ["site_web", "instagram", "pinterest"]) {
        await page.evaluate(channel => (window as unknown as HistoryWindow).mount(channel), channel);
        const editor = page.getByRole("textbox").first();
        try { await editor.waitFor(); } catch (error) { console.error({ channel, width, errors, body: await page.locator("main").innerHTML() }); throw error; }
        const toolbar = page.getByRole("toolbar");
        assert.deepEqual(await toolbar.getByRole("button").allTextContents(), channel === "site_web" ? ["B", "I", "U", "Aa", "", "", "😊"] : ["B", "I", "U", "", "", "😊"]);
        await expect(toolbar.getByRole("button", { name: messages.mails.editor_symbols_button, exact: true })).toBeEnabled();
        const bold = toolbar.getByRole("button", { name: messages.mails.gras_bd63d1e9, exact: true });
        if (channel === "site_web") await expect(bold).toBeEnabled(); else await expect(bold).toBeDisabled();
        await editor.evaluate(node => {
          (node as HTMLElement).focus();
          if (node instanceof HTMLTextAreaElement) node.setSelectionRange(node.value.length, node.value.length);
          else { const range=document.createRange();range.selectNodeContents(node);range.collapse(false);window.getSelection()?.removeAllRanges();window.getSelection()?.addRange(range); }
        });
        await toolbar.getByRole("button", { name: messages.booster.editor_link_insert, exact: true }).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByLabel(messages.mails.editor_link_url, { exact: true }).fill("https://app.inrcy.com/");
        await dialog.getByRole("button", { name: messages.mails.editor_link_save, exact: true }).click();
        await dialog.waitFor({ state: "detached" });
        let value = await page.evaluate(() => (window as unknown as HistoryWindow).historyContent);
        assert.ok(value.includes("Découvrez notre actualité.") && value.includes("https://app.inrcy.com/"));
        assert.ok(!value.includes("<a") && !value.includes("]("));
        if (channel === "site_web") {
          await toolbar.getByRole("button", { name: messages.mails.editor_font_button, exact: true }).click();
          await page.getByLabel(messages.mails.editor_font_family, { exact: true }).selectOption("Georgia");
          await page.getByLabel(messages.mails.editor_font_size, { exact: true }).selectOption("22px");
          value = await page.evaluate(() => (window as unknown as HistoryWindow).historyContent);
          assert.match(value, /font-family:Georgia/);
          assert.match(value, /font-size:22px/);
        } else await expect(page.getByRole("note")).toHaveText(messages.booster.editor_native_format_hint);
        await toolbar.getByRole("button", { name: "Emoji", exact: true }).click();
        try { await expect.poll(() => page.evaluate(() => (window as unknown as HistoryWindow).historyContent)).toContain("😊"); }
        catch (error) { console.error({ channel, width, errors, html: await editor.evaluate(node => node.outerHTML) }); throw error; }
        value = await page.evaluate(() => (window as unknown as HistoryWindow).historyContent);
        assert.ok(value.includes("Découvrez notre actualité.") && value.includes("https://app.inrcy.com/"), "Emoji insertion preserves the caption and link");
        if (channel === "site_web") {
          assert.match(value, /font-family:Georgia/);
          await pasteHistoryContent(editor);
          const pasted = await page.evaluate(() => (window as unknown as HistoryWindow).historyContent);
          assert.equal(pasted, "Première\n\n<strong>Seconde</strong>\nSuite");
        }
      }
      await page.evaluate(() => (window as unknown as HistoryWindow).mount("site_web", true));
      for (const button of await page.getByRole("toolbar").getByRole("button").all()) await expect(button).toBeDisabled();
      const readOnly = page.getByRole("textbox").first();
      await expect(readOnly).toHaveAttribute("aria-readonly", "true");
      await pasteHistoryContent(readOnly);
      assert.equal(await page.evaluate(() => (window as unknown as HistoryWindow).historyContent), "Découvrez notre actualité.");
      assert.equal(await readOnly.innerText(), "Découvrez notre actualité.");
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});
