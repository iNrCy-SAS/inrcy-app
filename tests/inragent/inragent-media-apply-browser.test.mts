import assert from "node:assert/strict";
import { readFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { chromium } from "@playwright/test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const source = read("app/dashboard/agent/AgentClient.tsx");
const ast = ts.createSourceFile("AgentClient.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let callback: ts.FunctionDeclaration | undefined;
const initializers: Record<string, string> = {};
const visit = (node: ts.Node) => {
  if (ts.isFunctionDeclaration(node) && node.name?.text === "applyCurrentPublishMediaEverywhere") callback = node;
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && ["publishMediaApplyDisabledReason", "visiblePublishMediaApplyFeedback"].includes(node.name.text) && node.initializer) initializers[node.name.text] = node.initializer.getText(ast);
  ts.forEachChild(node, visit);
};
visit(ast); assert.ok(callback); assert.equal(Object.keys(initializers).length, 2);
const mediaModal = source.indexOf("{publishMediaPreviewOpen && isPublishView");
const start = source.indexOf("<div className={styles.modalActions}>", mediaModal);
const end = source.indexOf("</aside>", start);
assert.ok(start > mediaModal && end > start);
const footer = source.slice(start, end);
const packageSource = (name: string, file: string) => readFileSync(path.join(path.dirname(require.resolve(`${name}/package.json`)), "cjs", file), "utf8");
const packages = {
  react: packageSource("react", "react.production.js"), "react/jsx-runtime": packageSource("react", "react-jsx-runtime.production.js"),
  "react-dom": packageSource("react-dom", "react-dom.production.js"), "react-dom/client": packageSource("react-dom", "react-dom-client.production.js"), scheduler: packageSource("scheduler", "scheduler.production.js"),
};
const fixture = ts.transpileModule(`
const React=require('react'), styles=new Proxy({}, {get:(_,key)=>String(key)}), messages=${read("messages/fr-FR/agent.json")};
function Fixture(){
 const [publishMediaUploadState,setPublishMediaUploadState]=React.useState('idle');
 const [publishMediaApplyFeedback,setPublishMediaApplyFeedback]=React.useState(null);
 const [single,setSingle]=React.useState(false), [version,setVersion]=React.useState(1);
 window.setSingleChannel=setSingle;
 const currentPublishMediaRecord={id:'image-2',url:'https://fixture.invalid/image-2.jpg'},activePreviewChannel='siteWeb';
 const preparedChannels=single?['siteWeb']:['siteWeb','instagram','youtube'];
 const publishMediaPreview={kind:'image',count:2,activeIndex:1,url:currentPublishMediaRecord.url},canEditSelectedPublication=true,scheduledEditSession=null;
 const publishMediaApplyScope='actor/account/publication/siteWeb/1/image-2',apiChannelToUi={site_web:'siteWeb',youtube_shorts:'youtube'};
 const runtimeT=()=>'',locale='fr-FR';
 const i18nT=(key,values={})=>(messages[key]||key).replace(/\\{(\\w+)\\}/g,(_,name)=>values[name]??'{'+name+'}');
 const agentChannelLabel=channel=>({siteWeb:'Site Web',instagram:'Instagram',youtube:'YouTube'}[channel]||channel);
 const setNotice=()=>{},removePublishMediaEverywhere=()=>{},getLocalizedErrorMessage=error=>error.message;
 const savePublishMediaPatch=async(media,mutation,options)=>{
  window.copyCalls.push({media,mutation,options});
  await new Promise(resolve=>setTimeout(resolve,80));setVersion(value=>value+1);
  return {appliedChannels:['instagram'],unchangedChannels:['site_web'],skippedChannels:[{channel:'youtube_shorts',code:'video_required'}]};
 };
 const publishMediaApplyDisabledReason=${initializers.publishMediaApplyDisabledReason};
 const visiblePublishMediaApplyFeedback=${initializers.visiblePublishMediaApplyFeedback};
 ${callback.getText(ast)}
 return <section className="publishMediaControls"><p>Test local · Données de démonstration · Publication 6/13 · Image 2/2 · v{version}</p>${footer}</section>;
}
window.copyCalls=[];require('react-dom/client').createRoot(document.getElementById('root')).render(<Fixture/>);
`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;

test("the actual media footer shows a durable inline success, skipped destinations and a visible disabled reason at desktop and mobile widths", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 800 } });
    page.setDefaultTimeout(5000);
    const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
      assert.equal(route.request().resourceType(), "document", "the fixture cannot call an application API");
      return route.fulfill({ contentType: "text/html", body: `<html lang="fr"><head><style>${read("app/dashboard/agent/agent.module.css")}body{background:#101b31;color:white;font:16px Arial;margin:24px}.publishMediaControls{max-width:520px;margin:auto;padding:20px;border:1px solid #334466;border-radius:20px;background:#142138}.modalActions{display:grid}</style></head><body><main id="root"></main></body></html>` });
    });
    await page.goto("https://fixture.invalid/media-choice");
    await page.addScriptTag({ content: `const packages=${JSON.stringify(packages)},loaded={};function require(name){if(loaded[name])return loaded[name].exports;const record=loaded[name]={exports:{}};new Function('require','module','exports',packages[name])(require,record,record.exports);return record.exports;}` });
    await page.addScriptTag({ content: `new Function('require','exports',${JSON.stringify(fixture)})(require,{})` });
    const add = page.getByRole("button", { name: "Ajouter cette image aux canaux", exact: true });
    await add.click();
    const result = page.getByRole("status");
    await result.waitFor();
    assert.equal(await result.getAttribute("data-tone"), "success");
    assert.match(await result.innerText(), /Canaux mis à jour \(1\) : Instagram/);
    assert.match(await result.innerText(), /YouTube \(vidéo obligatoire/);
    assert.match(await page.locator("section").innerText(), /v2/);
    assert.equal(await page.evaluate(() => (window as unknown as { copyCalls: Array<{ mutation: string }> }).copyCalls[0].mutation), "append");
    const output = process.env.INRCY_TEST_ARTIFACT_DIR;
    if (output) { mkdirSync(output, { recursive: true }); await page.screenshot({ path: path.join(output, "media-canaux-desktop.png"), fullPage: true }); }
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    if (output) await page.screenshot({ path: path.join(output, "media-canaux-mobile.png"), fullPage: true });
    await page.getByRole("button", { name: "Remplacer l’image n° 2 sur les canaux", exact: true }).click();
    await page.waitForFunction(() => (window as unknown as { copyCalls: unknown[] }).copyCalls.length === 2);
    assert.equal(await page.evaluate(() => (window as unknown as { copyCalls: Array<{ mutation: string }> }).copyCalls[1].mutation), "replace");
    await page.waitForFunction(() => document.querySelectorAll('button:disabled').length === 0);
    await page.evaluate(() => (window as unknown as { setSingleChannel: (value: boolean) => void }).setSingleChannel(true));
    await page.getByText("Un seul canal est préparé : modifiez directement son média.", { exact: true }).waitFor();
    assert.equal(await add.isDisabled(), true);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
