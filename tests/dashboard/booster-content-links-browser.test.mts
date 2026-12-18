import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import { chromium, webkit, expect, type Page } from "@playwright/test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const compile = (file: string) => ts.transpileModule(read(file), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText;
const sources: Record<string, string> = {};
for (const [name, file] of Object.entries({ react: "react.production.js", "react/jsx-runtime": "react-jsx-runtime.production.js", "react-dom": "react-dom.production.js", "react-dom/client": "react-dom-client.production.js", scheduler: "scheduler.production.js" })) {
  sources[name] = readFileSync(join(dirname(require.resolve(`${name.split("/")[0]}/package.json`)), "cjs", file), "utf8");
}
for (const name of ["PublishContentEditorPanel", "RichSiteContentEditor"]) sources[name] = compile(`app/dashboard/booster/publier/components/${name}.tsx`);
for (const name of ["EditorLinkDialog", "EditorFontControls", "VisiblePublicationLinkButton", "AdDestinationLinkControl"]) sources[name] = compile(`app/dashboard/_components/${name}.tsx`);
for (const name of ["boosterContentLinks", "boosterFormatting", "mailRichText", "sanitizeHtml"]) sources[name] = compile(`lib/${name}.ts`);
sources["mailRichText.ts"] = sources.mailRichText;
sources["publishModal.styles"] = compile("app/dashboard/booster/publier/publishModal.styles.ts");
const messages = Object.fromEntries(["booster", "mails"].map(name => [name, JSON.parse(read(`messages/fr-FR/${name}.json`))]));
const css = read("app/dashboard/booster/publier/components/PublishContentEditorPanel.module.css").replace(/:global\(([^)]+)\)/g, "$1") + read("app/dashboard/_components/EditorLinkDialog.module.css");
const fixture = `
const sources=${JSON.stringify(sources)},messages=${JSON.stringify(messages)},cache={};
function load(id){
 const name=sources[id]?id:id.split('/').pop();
 if(name==='next-intl')return {useTranslations:ns=>(key,values={})=>Object.entries(values).reduce((s,[key,value])=>s.replaceAll('{'+key+'}',String(value)),messages[ns][key]||key)};
 if(name.endsWith('.css'))return {__esModule:true,default:new Proxy({},{get:(_,key)=>String(key)})};
 if(name==='publishModal.shared')return {
   CHANNEL_TEXT_GUIDELINES:new Proxy({},{get:()=>({title:100,content:6000,cta:40})}),
   isSiteDisplayKey:channel=>channel==='site_web'||channel==='inr_search',getLocalizedChannelLabel:channel=>({bluesky:'Bluesky',site_web:'Site web',instagram:'Instagram'})[channel],
   getLocalizedChannelDefaultCtaLabel:()=>'',getLocalizedChannelTotalLabel:()=>'',getLocalizedCtaModeHelp:()=>'',getLocalizedPreferredCtaLabel:()=>'',getLocalizedWebsiteSourceLabelForChannel:()=>'',
   getPreferredCtaOptionsForChannel:()=>[],getPreferredCtaChoiceFromPost:()=> 'none',getCtaModeForPreferredChoice:()=> 'none',getWebsiteUrlForChannel:()=>'',parseInstagramHashtagsInput:()=>[],renderLimitCounter:()=>load('react').createElement('span',{},'0 / 6000'),
 };
 if(name==='boosterCta')return {buildCtaTextForChannel:()=>'',getCtaPhone:()=>''};
 if(name==='boosterXUrlPolicy')return {getBoosterXForbiddenUrlFields:()=>[]};
 if(name==='boosterWhatsappCta')return {buildBoosterWhatsAppUrl:()=>'',getBoosterWhatsAppPhoneFromUrl:()=>''};
 if(name==='publishChannelIdentity')return {PUBLISH_CHANNEL_IDENTITY:new Proxy({},{get:()=>({color:'#69baff',rgb:'105,186,255',icon:''})})};
 if(name==='EmojiPickerButton')return ()=>load('react').createElement('button',{type:'button','aria-label':'Emojis'},'😊');
 if(name==='ChannelNavigationRail')return props=>load('react').createElement('nav',{},props.children);
 if(name==='PublishStepTitle')return props=>load('react').createElement('h1',{},props.children);
 if(['AiContentReportButton','MediaSubjectVoiceButton'].includes(name))return ()=>null;
 if(cache[name])return cache[name].exports;
 if(!sources[name])throw Error('Unknown Booster editor fixture dependency '+name);
 const m=cache[name]={exports:{}};new Function('require','module','exports',sources[name])(load,m,m.exports);return m.exports;
}
const React=load('react'),root=load('react-dom/client').createRoot(document.querySelector('main')),Panel=load('PublishContentEditorPanel').default;
let mounted=0;
function Fixture({channel,body,story}){
 const [active,setActive]=React.useState(channel),[posts,setPosts]=React.useState(Object.fromEntries(['site_web','bluesky','instagram'].map(key=>[key,{title:'Titre',content:body,cta:'',ctaMode:'none',hashtags:[]}])));
 const site=React.useRef(null),plain=React.useRef(null);window.posts=posts;
 return React.createElement(Panel,{styles:new Proxy({},{get:(_,key)=>String(key)}),isMobile:innerWidth<700,creationMode:'manual',stepNumber:2,displayCards:['bluesky','site_web','instagram'],activeCard:active,setSynchronizedActiveChannel:setActive,getDisplayPost:key=>posts[key],updatePost:(key,patch)=>setPosts(value=>({...value,[key]:{...value[key],...patch}})),applySiteContentFormat(){},siteContentEditorRef:site,contentTextAreaRef:plain,ctaDefaults:null,applyPreferredCtaPrefill(){},instagramHashtagsInput:'',setInstagramHashtagsInput(){},getLiveInstagramHashtags:()=>[],xHashtagsInput:'',setXHashtagsInput(){},duplicateFeedback:null,onDuplicateContentToAllChannels(){},instagramPublicationPlacement:story?'story':'classic',facebookPublicationPlacement:'classic'});
}
window.mount=(channel,body,story=false)=>load('react-dom').flushSync(()=>root.render(React.createElement(Fixture,{key:++mounted,channel,body,story})));
function PublicationTools({mode,initial}){
 const [value,setValue]=React.useState(initial),editor=React.useRef(null);window.toolValue=value;
 if(mode==='ads')return React.createElement(React.Fragment,{},React.createElement(load('AdDestinationLinkControl').default,{value,onChange:setValue}),React.createElement('output',{},value));
 return React.createElement(React.Fragment,{},React.createElement(load('VisiblePublicationLinkButton').default,{value,onChange:setValue,editorRef:editor}),React.createElement(load('RichSiteContentEditor').default,{value,onChange:setValue,editorRef:editor,minHeight:150,style:{padding:12,border:'1px solid #829'},ariaLabel:'Publication iNrAgent'}));
}
window.mountTools=(mode,initial)=>load('react-dom').flushSync(()=>root.render(React.createElement(PublicationTools,{key:++mounted,mode,initial})));
window.mount('bluesky','Voir nos réalisations. Merci.');
`;
type FixtureWindow = Window & { mount: (channel: string, body: string, story?: boolean) => void; mountTools: (mode: string, initial: string) => void; toolValue: string; posts: Record<string, { content: string }> };
const destination = "https://app.inrcy.com/dashboard?action=channels";
const body = "Voir nos réalisations. Merci.";

async function open(page: Page) {
  await page.route("**/*", route => route.abort());
  await page.setContent(`<!doctype html><html lang="fr"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:16px;background:#0a1121;color:#eef6ff;font:15px Arial}*{box-sizing:border-box}${css}</style></head><body><main></main></body></html>`);
  await page.addScriptTag({ content: fixture });
  await page.getByRole("textbox", { name: "Contenu", exact: true }).waitFor();
}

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
    const editor = page.getByRole("textbox", { name: "Publication iNrAgent", exact: true });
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
