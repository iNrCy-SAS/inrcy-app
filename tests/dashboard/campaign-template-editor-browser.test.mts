import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import { chromium, webkit, type Locator } from "@playwright/test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const compile = (file: string) => ts.transpileModule(read(file), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText;
const campaigns = { fideliser: ["Informer", "Suivre", "Enqueter"], propulser: ["Offrir", "Valoriser", "Recolter"] };
const sources: Record<string, string> = {};
for (const [name, file] of Object.entries({
  react: "react.production.js", "react/jsx-runtime": "react-jsx-runtime.production.js",
  "react-dom": "react-dom.production.js", "react-dom/client": "react-dom-client.production.js", scheduler: "scheduler.production.js",
})) sources[name] = readFileSync(join(dirname(require.resolve(`${name.split("/")[0]}/package.json`)), "cjs", file), "utf8");
for (const name of ["WorkflowBaseModal", "RichMailEditor", "RichTextToolbar", "EditorLinkDialog", "EditorFontControls", "TemplateSubjectInlineEditor", "TemplateAiEngineSelector",
  "TemplateAttachmentPicker", "AiContentReportButton", "EmojiPickerButton", "EditorSymbolsButton", "CampaignInstruction", "CampaignFullscreenComposerHeader"]) {
  sources[name] = compile(`app/dashboard/_components/${name}.tsx`);
}
sources.useCampaignTemplateChoice = compile("app/dashboard/_hooks/useCampaignTemplateChoice.ts");
for (const name of ["mailRichText", "editorClipboard", "editorLists", "aiEnginePreference"]) sources[name] = compile(`lib/${name}.ts`);
for (const [tool, names] of Object.entries(campaigns)) for (const name of names) {
  sources[name] = compile(`app/dashboard/${tool}/components/${name.toLowerCase()}/${name}Modal.tsx`);
}
const messages = Object.fromEntries(["growth", "mails", "shell", "media"].map(name => [name, JSON.parse(read(`messages/fr-FR/${name}.json`))]));
const css = read("app/globals.css").replace('@import "tailwindcss";', readFileSync(require.resolve("tailwindcss/preflight.css"), "utf8")) +
  read("app/dashboard/dashboard.module.css").replace(/:global\(([^)]+)\)/g, "$1") +
  read("app/dashboard/_components/WorkflowBaseModal.module.css") + read("app/dashboard/_components/AiContentReportButton.module.css") +
  read("app/dashboard/_components/CampaignFullscreenComposerHeader.module.css").replace(/\.([a-zA-Z_][\w-]*)/g, ".composer-$1") +
  read("app/dashboard/_components/EditorLinkDialog.module.css");

// Use the same non-step workspace as both campaign pages. Isolate account, AI and media services.
const fixture = `
const sources=${JSON.stringify(sources)}, messages=${JSON.stringify(messages)}, cache={};
const styles=new Proxy({}, {get:(_,key)=>key});
let params, draft;
const mocks={
  'next-intl': {useTranslations: ns=>key=>messages[ns][key] || key, useLocale:()=>'fr-FR'},
  'next/navigation': {useRouter:()=>({}), useSearchParams:()=>params},
  workflowCampaignState: {readWorkflowCampaignState:key=>key===draft.draftId ? draft : null},
  messageTemplates: {getTemplates:()=>[{key:'example',category:'test',title:'Actualités',subject:'Nos nouvelles',body:'Bonjour à tous'}]},
  useBusinessTemplateContext: {useBusinessTemplateContext:()=>({})},
  useInrAssistantLocalInterface: {useInrAssistantLocalInterface(){}},
  useInrAssistantContentReport: {useInrAssistantContentReport(){}},
  useTemplateAiEngine: {useTemplateAiEngine:()=>({engine:'auto',defaultEngine:'auto'})}
};
function load(id) {
  const name=sources[id] || mocks[id] ? id : id.split('/').pop();
  if (name==='CampaignFullscreenComposerHeader.module.css') return {__esModule:true,default:new Proxy({}, {get:(_,key)=>'composer-'+key})};
  if (name.endsWith('.module.css')) return {__esModule:true,default:styles};
  if (mocks[name]) return mocks[name];
  if (['DashboardAssistantTrigger','AiEngineInfoModal','MediaLibraryPickerModal','MediaOptimizerModal'].includes(name)) return ()=>null;
  if (['browserAccountCache','inrcyDialog','inrAssistantShellSelection','mailboxPhase25','mediaLibraryOptimizationPolicy',
    'mediaUploadPolicy','supabaseClient','userFacingErrors','workflowMailPrefillAttachments'].includes(name)) return {};
  if (!sources[name]) throw Error('Unexpected campaign dependency '+id);
  if (!cache[name]) {
    const module=cache[name]={exports:{}};
    new Function("require","module","exports",sources[name])(load,module,module.exports);
  }
  return cache[name].exports;
}
window.fetch=async(url, init)=>{
  if(url==='/api/templates/render') return Response.json({});
  if(url!=='/api/templates/generate-ai') throw Error('Unexpected request '+url);
  window.generation=JSON.parse(init.body);
  return Response.json({subject:'Objet proposé par le service',body_text:'Bonjour,\\n\\nMessage généré pour vous'});
};
const h=load('react').createElement, root=load('react-dom/client').createRoot(document.querySelector('main'));
window.mount=(tool,name,draftId='')=>{
  params=new URLSearchParams({restore_key:draftId});
  draft={kind:tool,action:tool==='fideliser'?'inform':'promo',templateKey:'free_subject',
    draftId,subject:'Objet '+draftId,bodyText:'Message '+draftId};
  root.render(h(load('WorkflowBaseModal').default,
    {key:name, title:name, moduleLabel:tool, wideOnDesktop:true, titleOnLeftOnMobile:true, hideModuleLabelOnMobile:true, onClose(){}},
    h(load(name).default,{styles,onClose(){}})));
};
`;

type Fixture = typeof window & { mount: (tool: string, name: string, draftId?: string) => void; generation: { instruction: string } };

async function checkInstructionLayout(dialog: Locator, context: string) {
  const model = await dialog.getByRole("combobox", { name: "Choisir un modèle" }).boundingBox();
  const field = await dialog.getByRole("textbox", { name: "Consigne" }).boundingBox();
  assert.ok(model && field && field.x >= model.x + model.width && Math.abs(2 * model.width - field.width) <= 2,
    `${context}: expected the instruction field to be twice as wide as the template selector, got ${field?.width}px and ${model?.width}px`);
}

async function checkEditing(editor: Locator, context: string, replacement: string) {
  // Measure the exact point the user clicks. A locator.press() would refocus
  // the field itself and could mask an editor that never received the click.
  const bounds = await editor.evaluate(async node => {
    const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    await frame();
    const first = node.getBoundingClientRect();
    await frame();
    const { x, y, width, height } = node.getBoundingClientRect();
    const cx = x + width / 2, cy = y + height / 2;
    return { width, height, cx, cy, hit: node.contains(document.elementFromPoint(cx, cy)),
      stable: first.x === x && first.y === y && first.width === width && first.height === height };
  });
  assert.ok(bounds.height >= 120 && bounds.width >= 240 && bounds.hit && bounds.stable,
    `${context}: the message area must fit multiple lines and accept clicks, got ${JSON.stringify(bounds)}`);
  assert.ok(await editor.isVisible() && await editor.isEnabled() && await editor.isEditable(), context);
  await editor.page().mouse.click(bounds.cx, bounds.cy);
  assert.ok(await editor.evaluate(node => document.activeElement === node), `${context}: click did not focus the editor`);
  await editor.page().keyboard.press("ControlOrMeta+a");
  await editor.page().keyboard.insertText(replacement);
  assert.equal(await editor.innerText(), replacement, context);
}

async function checkCaret(editor: Locator, context: string) {
  const keyboard = editor.page().keyboard;
  await editor.click();
  await keyboard.press("ControlOrMeta+End");
  const original = await editor.innerText();
  // A single insertText call hides caret resets between individual input events.
  await keyboard.type(" abc");
  await keyboard.press("ArrowLeft");
  await keyboard.type("xy");
  assert.equal(await editor.innerText(), original + " abxyc", context + " caret inside a multiline message");
}

for (const engine of [chromium, webkit]) test(`campaign editors stay visible and editable in the first step (${engine.name()})`, async t => {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage();
    await page.bringToFront();
    page.setDefaultTimeout(5000);
    await page.route("**/*", route => route.abort());
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.stack ?? error.message));
    await page.setContent(`<!doctype html><html lang="fr"><style>${css}</style><main class="page"></main></html>`);
    await page.addScriptTag({ content: fixture });
    for (const width of [1707, 390]) {
      await page.setViewportSize({ width, height: 842 });
      for (const [tool, names] of Object.entries(campaigns)) for (const name of names) {
        const context = `${tool} / ${name}, ${width}px`;
        await page.evaluate(([tool, name]) => (window as Fixture).mount(tool, name), [tool, name]);
        const dialog = page.getByRole("dialog", { name, exact: true });
        const editor = dialog.locator('[contenteditable="true"][aria-multiline="true"]');
        await editor.filter({ hasText: "Bonjour à tous" }).waitFor({ state: "attached" });
        await checkEditing(editor, context, "Nouveau message");
        const menu = dialog.getByRole("combobox", { name: "Choisir un modèle" });
        assert.equal(await menu.getByRole("option", { name: /Sujet libre/ }).count(), 1, context);
        if (name === names[0]) {
          await menu.selectOption("free_subject");
          const instruction = `Présenter les actualités de la boutique pour ${name}`;
          const prompt = dialog.getByRole("textbox", { name: "Consigne" });
          const generate = dialog.getByRole("button", { name: /Générer avec iNrCy/ });
          assert.ok(await generate.isDisabled(), context);
          await prompt.fill(instruction);
          if (width === 1707) await checkInstructionLayout(dialog, context);
          await generate.click();
          await editor.filter({ hasText: "Message généré pour vous" }).waitFor();
          assert.equal(await page.evaluate(() => (window as Fixture).generation.instruction), instruction, context);
          const subject = dialog.locator('input:not([type]), span[contenteditable="true"]');
          assert.equal(await subject.evaluate(node => node instanceof HTMLInputElement ? node.value : node.textContent),
            "Objet proposé par le service", context);
          await checkCaret(editor, context);
          await dialog.getByRole("button", { name: /Agrandir l.éditeur/ }).click();
          const expanded = page.getByRole("dialog", { name: "Éditeur de message en plein écran" });
          assert.equal(await expanded.getByRole("textbox", { name: "Consigne" }).inputValue(), instruction, context);
          assert.equal(await expanded.getByRole("combobox", { name: "Choisir un modèle" }).inputValue(), "free_subject", context);
          if (width === 1707) await checkInstructionLayout(expanded, context + " fullscreen");
          const fullscreenEditor = expanded.locator('[contenteditable="true"][aria-multiline="true"]');
          await fullscreenEditor.filter({ hasText: "abxyc" }).waitFor();
          await checkCaret(fullscreenEditor, context + " fullscreen");
          await expanded.getByRole("button", { name: /Réduire l.éditeur/ }).click();
          await editor.filter({ hasText: "abxyc abxyc" }).waitFor();
          await checkEditing(editor, context, "Message retravaillé");

          // Replacing a draft in the same action changes restore_key without remounting the editor.
          for (const id of ["A", "B"]) {
            if (id === "B") await prompt.fill("Consigne privée du brouillon A");
            await page.evaluate(([tool, name, id]) => (window as Fixture).mount(tool, name, id), [tool, name, id]);
            await editor.filter({ hasText: `Message ${id}` }).waitFor();
            assert.equal(await prompt.inputValue(), "", context);
            assert.ok(await generate.isDisabled(), context);
            assert.equal(await subject.evaluate(node => node instanceof HTMLInputElement ? node.value : node.textContent),
              `Objet ${id}`, context);
          }
        }
      }
    }
    t.diagnostic("All six campaign editors accepted input at 1707 × 842 and 390 × 842.");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
