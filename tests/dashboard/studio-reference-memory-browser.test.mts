import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { chromium, type Page } from "@playwright/test";
import ts from "typescript";
import type { StudioReferenceMemory } from "../../lib/studioReferences.ts";

// Reuse the real React/CSS fixture, with its tests unregistered and all network blocked.
const require = createRequire(import.meta.url);
const original = new URL("./studio-video-brief-speech-browser.test.mts", import.meta.url);
const source = readFileSync(original, "utf8"), ast = ts.createSourceFile("fixture.mts", source, ts.ScriptTarget.Latest, true);
const firstTest = ast.statements.find(node => ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) && node.expression.expression.getText(ast) === "test");
assert.ok(firstTest);
const prefix = source.slice(0, firstTest.getStart(ast)).replaceAll("import.meta.url", JSON.stringify(original.href))
  .replace('from "@playwright/test"', `from ${JSON.stringify(pathToFileURL(require.resolve("@playwright/test")).href)}`)
  .replace('from "typescript"', `from ${JSON.stringify(pathToFileURL(require.resolve("typescript")).href)}`);
async function loadFixture(realEnginePreference = false) {
  let selected = prefix;
  if (realEnginePreference) {
    selected = selected.replace('const fixture = `', 'add("app/dashboard/_hooks/useMediaEnginePreference.ts");\nconst fixture = `');
    const hookStub = selected.split("\n").find(line => line.includes("if(name.endsWith('useMediaEnginePreference'))")); assert.ok(hookStub);
    selected = selected.replace(hookStub, " if(name.endsWith('useMediaEnginePreference'))return require('app/dashboard/_hooks/useMediaEnginePreference.ts');");
  }
  const compiled = ts.transpileModule(`${selected}\nexport { mount, openSpeechSettings, closeSpeechSettings };`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  return await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`) as { mount: (page: Page) => Promise<string[]>; openSpeechSettings: (page: Page, section?: 'voices'|'script') => Promise<ReturnType<Page['locator']>>; closeSpeechSettings: (page: Page) => Promise<void> };
}
const { mount, openSpeechSettings, closeSpeechSettings } = await loadFixture();
const id = (last: number) => `00000000-0000-4000-8000-${String(last).padStart(12, "0")}`;

test("real Studio remembers photos and their dedicated voices across fresh sessions and forgets only the default on desktop and mobile", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const viewport of [{ width: 1460, height: 900 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport });
      await page.route("**/*", route => route.abort());
      const errors = await mount(page);
      const initialEngine = await page.evaluate(() => (window as unknown as { fixtureStudioInterfaces: Record<string, { snapshot: { videoEngine?: string } }> }).fixtureStudioInterfaces.studio_free_form.snapshot.videoEngine);
      await page.evaluate(() => (window as unknown as { fixtureRoot: { render(value: null): void } }).fixtureRoot.render(null));
      await page.locator("[data-media-tools]").waitFor({ state: "detached" });
      const memory: StudioReferenceMemory = { version: 1, references: [
        { id: id(1), mediaLibraryId: id(11), role: "character", usage: "required", characterName: "David", voiceMode: "provided" },
        { id: id(2), mediaLibraryId: id(12), role: "character", usage: "required", characterName: "Kathia", voiceMode: "provided" }],
        voices: [{ id: id(3), libraryMediaId: id(13), target: { referenceId: id(1) }, gender: "male" },
          { id: id(4), libraryMediaId: id(14), target: { referenceId: id(2) }, gender: "female" }], activeNarrationVoiceId: null };
      await page.evaluate((saved: StudioReferenceMemory) => {
        type LocalWindow = Window & { fixtureReferencePreparationEnabled: boolean; fixtureReferencePng: string;
          fixtureSavedMemory: { memory: StudioReferenceMemory | null; gets: number; puts: number; deletes: number; voices: number };
          fixtureDelayMemory: boolean; fixtureResolveMemory?: () => void;
          renderStudio(prompt: string, kind: string): void };
        const state = window as unknown as LocalWindow, priorFetch = window.fetch;
        state.fixtureReferencePreparationEnabled = true; state.fixtureSavedMemory = { memory: saved, gets: 0, puts: 0, deletes: 0, voices: 0 };
        window.fetch = async (input, init = {}) => {
          const url = String(input), storage = state.fixtureSavedMemory;
          if (url === "/api/media-generation/references") {
            if (new Headers(init.headers).get("X-Inrcy-Account-Id") !== "fixture") throw new Error("Missing original professional");
            if (init.method === "PUT") { storage.puts++; storage.memory = JSON.parse(String(init.body)) as StudioReferenceMemory; }
            else if (init.method === "DELETE") { storage.deletes++; storage.memory = null; }
            else { storage.gets++; if (state.fixtureDelayMemory) await new Promise<void>(resolve => { state.fixtureResolveMemory = resolve; }); }
            return Response.json({ ok: true, accountId: "fixture", memory: storage.memory, unavailableMediaIds: [],
              media: storage.memory?.references.map(reference => ({ id: reference.mediaLibraryId, media_type: "image", mime_type: "image/png", title: "Portrait",
                original_file_name: "portrait.png", signed_url: `/__local-studio-memory/${reference.mediaLibraryId}`, size_bytes: 80, width: 2, height: 2, duration_seconds: null })) ?? [] });
          }
          if (url.startsWith("/__local-studio-memory/")) return new Response(Uint8Array.from(atob(state.fixtureReferencePng), character => character.charCodeAt(0)), { headers: { "content-type": "image/png" } });
          if (url === "/api/media-generation/voice-reference" && init.method === "POST") {
            if (new Headers(init.headers).get("X-Inrcy-Account-Id") !== "fixture") throw new Error("Missing voice professional");
            const libraryMediaId = JSON.parse(String(init.body)).mediaLibraryId as string;
            storage.voices++;
            const voice = storage.memory?.voices.find(voice => voice.libraryMediaId === libraryMediaId), target = voice?.target;
            const character = target && target !== "narration" ? storage.memory?.references.find(reference => reference.id === target.referenceId) : undefined;
            return Response.json({ ok: true, sample: { path: `_studio-voice-references/fixture__fresh-${storage.voices}.wav`, name: `${character?.characterName || "Vocal"}.wav`, mimeType: "audio/wav", durationSeconds: 7, sizeBytes: 224044, libraryMediaId } });
          }
          return priorFetch(input, init);
        };
        state.renderStudio("Présente notre activité avec nos personnages habituels.", "image");
      }, memory);
      const update = page.locator("[data-reference-memory-remember]"), forget = page.locator("[data-reference-memory-forget]");
      await forget.waitFor({ state: "visible" });
      await page.waitForFunction(() => {
        const state = window as unknown as { fixtureStudioInterfaces: Record<string, { snapshot: { loaded?: boolean; busy?: boolean } }> };
        const memory = state.fixtureStudioInterfaces.studio_reference_memory?.snapshot; return memory?.loaded && !memory.busy;
      });
      const assertNamesAndNumbers = async () => {
        const thumbnails = page.locator("[data-media-reference-thumbnails]");
        assert.equal(await thumbnails.locator("[role=listitem]").count(), 2);
        for (const [index, name] of [[1, "David"], [2, "Kathia"]] as const) {
          const thumbnail = thumbnails.locator(`[data-character-index="${index}"]`);
          assert.equal(await thumbnail.getByText(name, { exact: true }).isVisible(), true);
          const preview = thumbnail.locator("[data-media-reference-open]");
          assert.equal(await preview.count(), 1);
          assert.match(await preview.getAttribute("aria-label") || "", new RegExp(`Personnage ${index}.*${name}`));
          assert.equal(await thumbnail.locator(".free-mediaCharacterCaption > span").first().textContent(), String(index));
        }
      };
      assert.equal(await update.textContent(), "Mettre à jour"); assert.equal(await update.isDisabled(), true); await assertNamesAndNumbers();
      await page.evaluate(() => (window as unknown as { fixtureRoot: { render(value: null): void } }).fixtureRoot.render(null));
      await page.locator("[data-media-tools]").waitFor({ state: "detached" });
      await page.evaluate(() => (window as unknown as { renderStudio(prompt: string, kind: string): void }).renderStudio("Notre duo présente son métier.", "video"));
      await page.waitForFunction(() => {
        const memory = (window as unknown as { fixtureStudioInterfaces: Record<string, { snapshot: { loaded?: boolean; busy?: boolean } }> }).fixtureStudioInterfaces.studio_reference_memory?.snapshot;
        return memory?.loaded && !memory.busy;
      });
      await assertNamesAndNumbers();
      const settings = await openSpeechSettings(page, 'script');
      assert.equal(await page.locator('dialog[data-media-settings-dialog="audio"]').count(), 1);
      const scriptChoice=settings.locator('select[id$="-spoken-script-mode"]');
      const characterType=(referenceId:string)=>settings.locator(`[data-character-voice-mode="${referenceId}"]`);
      const narratorType=settings.locator('select[id$="-video-voice-mode"]');
      assert.equal(await scriptChoice.inputValue(),"automatic");assert.equal(await settings.locator('select[id$="-video-speech-mode"]').count(),0);
      await openSpeechSettings(page, 'voices');
      assert.equal(await settings.locator('[data-voice-row]').count(),3);
      assert.equal(await narratorType.inputValue(), 'off');
      for(const referenceId of [id(1),id(2)])assert.equal(await characterType(referenceId).inputValue(),"provided");
      assert.equal(await settings.locator('[data-voice-row="narration"]').getAttribute('data-voice-active'), 'false', "Exact preserves the restored photo voices without inventing a narrator");
      await openSpeechSettings(page, 'script'); await scriptChoice.selectOption("exact");
      const exactEditor=settings.locator("[data-exact-dialogue-inline]");await exactEditor.waitFor({state:"visible"});
      assert.equal(await exactEditor.locator("[data-exact-dialogue-row] select").first().inputValue(),`character:${id(1)}`);
      assert.equal(await exactEditor.locator("textarea").first().inputValue(),"","restored defaults never invent speech");
      await exactEditor.locator("textarea").first().fill("Bonjour David.");
      await exactEditor.locator("[data-exact-dialogue-add]").click();
      await exactEditor.locator("[data-exact-dialogue-row] select").nth(1).selectOption(`character:${id(2)}`);
      await exactEditor.locator("textarea").nth(1).fill("Bonjour Kathia.");
      await exactEditor.locator("[data-exact-dialogue-add]").click();
      await exactEditor.locator("textarea").nth(2).fill("Bienvenue à tous.");
      await openSpeechSettings(page, 'voices'); await narratorType.selectOption('ai'); await openSpeechSettings(page, 'script');
      await exactEditor.locator("[data-exact-dialogue-row] select").nth(2).selectOption("ai_voice");
      const readRows=()=>page.evaluate(()=>(window as unknown as {fixtureStudioInterfaces:Record<string,{snapshot:{rows:Array<{id:string;speaker:string;characterId?:string;text:string}>}}>}).fixtureStudioInterfaces.studio_exact_dialogue.snapshot.rows);
      const characterRows=await readRows();
      await openSpeechSettings(page, 'voices');
      for(const referenceId of [id(1),id(2)]){await characterType(referenceId).selectOption("ai");await characterType(referenceId).selectOption("provided");}
      assert.equal(await narratorType.inputValue(),"ai","the narrator source remains independent of both real character rows");
      await narratorType.selectOption("provided");
      await openSpeechSettings(page, 'script');
      assert.deepEqual((await readRows()).map(row=>[row.speaker,row.characterId]),[["character",id(1)],["character",id(2)],["provided_voice",undefined]],"changing the optional narrator never changes either real character");
      for(const select of await exactEditor.locator("[data-exact-dialogue-row] select").all())assert.equal(await select.locator('option[value="ai_voice"]').count(),0,"only the configured narrator source is offered");
      await exactEditor.locator("textarea").nth(1).fill("Kathia révisée.");
      await exactEditor.getByRole("button",{name:"Monter la réplique 3",exact:true}).click();
      await openSpeechSettings(page, 'voices'); await narratorType.selectOption("ai");
      for(const referenceId of [id(1),id(2)])assert.equal(await characterType(referenceId).inputValue(),"provided");
      await openSpeechSettings(page, 'script');
      assert.deepEqual((await readRows()).map(row=>[row.id,row.speaker,row.characterId,row.text]),[
        [characterRows[0].id,"character",id(1),"Bonjour David."],[characterRows[2].id,"ai_voice",undefined,"Bienvenue à tous."],[characterRows[1].id,"character",id(2),"Kathia révisée."],
      ],"text and order edits preserve the two real characters and the separate narrator");
      await scriptChoice.selectOption("automatic");await scriptChoice.selectOption("exact");
      await openSpeechSettings(page, 'voices'); assert.equal(await settings.locator('[data-voice-row]').count(),3);
      await openSpeechSettings(page, 'script'); await scriptChoice.selectOption("automatic"); await openSpeechSettings(page, 'voices');
      assert.equal(await page.evaluate(()=>(window as unknown as {fixtureStudioInterfaces:Record<string,{snapshot:{videoEngine?:string}}>}).fixtureStudioInterfaces.studio_free_form.snapshot.videoEngine),initialEngine);
      const bindings=await page.evaluate(()=>{
        const state=window as unknown as {fixtureStudioInterfaces:Record<string,{snapshot:{profiles?:unknown[]}}> ;studioRequests:unknown[];fixtureSavedMemory:{voices:number}};
        return {profiles:state.fixtureStudioInterfaces.studio_video_audio.snapshot.profiles,requests:state.studioRequests.length,voices:state.fixtureSavedMemory.voices};
      });
      assert.equal(bindings.requests,0);assert.equal(bindings.voices,4);assert.equal(bindings.profiles?.length,2);
      assert.match(JSON.stringify(bindings.profiles),new RegExp(id(1)));
      assert.deepEqual(await settings.locator("[data-character-name-input]").evaluateAll(inputs=>inputs.map(input=>(input as HTMLInputElement).value)),["David","Kathia"]);
      for(const [referenceId,name] of [[id(1),"David.wav"],[id(2),"Kathia.wav"]] as const){
        const vocal=settings.locator(`[data-character-voice-sample="${referenceId}"]`);
        assert.equal(await vocal.locator("audio").count(),1);assert.ok((await vocal.textContent())?.includes(name));
      }
      assert.equal(await page.locator("[data-exact-dialogue-dialog]").count(),0);
      assert.equal(await page.locator("[data-voice-pool-settings]").count(),0);
      await closeSpeechSettings(page);
      assert.equal(await settings.count(), 0, 'closing the shared dialog keeps its draft in the parent');
      assert.equal(await page.locator("[data-media-final-authorization] input[type=checkbox]").count(), 0, "remembered sources never restore a footer permission checkbox");
      assert.equal(await page.locator("[data-media-generation-authorization]").count(), 0, "restoring references cannot open or accept a generation authorization");
      await forget.click(); await page.waitForFunction(() => !document.querySelector("[data-reference-memory-forget]"));
      assert.equal(await update.textContent(), "Mémoriser"); await assertNamesAndNumbers();
      await update.click(); await forget.waitFor({ state: "visible" });
      const writes = await page.evaluate(() => (window as unknown as { fixtureSavedMemory: { puts: number; deletes: number; memory: StudioReferenceMemory } }).fixtureSavedMemory);
      assert.equal(writes.puts, 1); assert.equal(writes.deletes, 1); assert.deepEqual(writes.memory, memory);
      await page.evaluate(() => (window as unknown as { fixtureRoot: { render(value: null): void } }).fixtureRoot.render(null));
      await page.locator("[data-media-tools]").waitFor({ state: "detached" });
      await page.evaluate(() => (window as unknown as { renderStudio(prompt: string, kind: string): void }).renderStudio("Une nouvelle création avec les mêmes personnages.", "video"));
      await forget.waitFor({ state: "visible" });
      await page.waitForFunction(() => (window as unknown as { fixtureSavedMemory: { voices: number } }).fixtureSavedMemory.voices === 6);
      await assertNamesAndNumbers();
      assert.equal(await page.locator("[data-studio-reference-memory]").evaluate(element => element.getBoundingClientRect().height <= 22), true, "memory controls remain a compact header action");
      for (const explicitMute of [true, false]) {
        await page.evaluate(() => (window as unknown as { fixtureRoot: { render(value: null): void } }).fixtureRoot.render(null));
        await page.locator("[data-media-tools]").waitFor({ state: "detached" });
        await page.evaluate(() => {
          const state = window as unknown as { fixtureDelayMemory: boolean; fixtureResolveMemory?: () => void; renderStudio(prompt: string, kind: string): void };
          state.fixtureDelayMemory = true; state.fixtureResolveMemory = undefined; state.renderStudio("Préserver mon choix audio explicite.", "video");
        });
        await page.waitForFunction(() => Boolean((window as unknown as { fixtureResolveMemory?: () => void }).fixtureResolveMemory));
        await openSpeechSettings(page, 'script');
        const silent = page.locator('[data-media-silent]');
        await silent.setChecked(!explicitMute); await silent.setChecked(explicitMute);
        await page.evaluate(() => (window as unknown as { fixtureResolveMemory: () => void }).fixtureResolveMemory());
        await page.waitForFunction(() => {
          const memory = (window as unknown as { fixtureStudioInterfaces: Record<string, { snapshot: { loaded?: boolean; busy?: boolean } }> }).fixtureStudioInterfaces.studio_reference_memory?.snapshot;
          return memory?.loaded && !memory.busy;
        });
        assert.equal(await silent.isChecked(), explicitMute, "late saved defaults preserve the explicit current mute/on choice");
        await closeSpeechSettings(page);
        await assertNamesAndNumbers();
      }
      assert.deepEqual(errors, []); await page.close();
    }
  } finally { await browser.close(); }
});

test("real stored engine hydration keeps the DOM selection, effective provider and quote eligibility consistent with remembered voices", async () => {
  const messages = JSON.parse(readFileSync(new URL("../../messages/fr-FR/media.json", import.meta.url), "utf8")) as Record<string, string>;
  const suppliedVoiceReason = messages.ai_generator_character_voice_engine_required;
  const { mount: mountRealPreference } = await loadFixture(true);
  const browser = await chromium.launch({ headless: true });
  try {
    for (const preference of [null, { videoEngine: "wan27", videoResolution: "1080p", imageEngine: "openai" }]) {
      const page = await browser.newPage({ viewport: { width: 1460, height: 900 } });
      if (preference) await page.addInitScript(value => localStorage.setItem("inrcy:media-engines:v1:fixture", JSON.stringify(value)), preference);
      const errors = await mountRealPreference(page), expectedEngine = preference?.videoEngine || "omni", expectedResolution = preference?.videoResolution || "720p";
      await page.waitForFunction(engine => (window as unknown as { fixtureStudioInterfaces: Record<string, { snapshot: { videoEngine?: string } }> }).fixtureStudioInterfaces.studio_free_form.snapshot.videoEngine === engine, expectedEngine);
      const storedBefore = await page.evaluate(() => localStorage.getItem("inrcy:media-engines:v1:fixture"));
      await page.evaluate(() => (window as unknown as { fixtureRoot: { render(value: null): void } }).fixtureRoot.render(null));
      await page.locator("[data-media-tools]").waitFor({ state: "detached" });
      await page.evaluate(() => {
        type FixtureState = Window & { fixtureReferencePreparationEnabled: boolean; fixtureReferencePng: string; renderStudio(prompt: string, kind: string): void };
        const state = window as unknown as FixtureState, prior = window.fetch;
        const id = (last: number) => `00000000-0000-4000-8000-${String(last).padStart(12, "0")}`;
        const memory: StudioReferenceMemory = { version: 1, references: [
          { id: id(1), mediaLibraryId: id(11), role: "character", usage: "required", characterName: "David", voiceMode: "provided" },
          { id: id(2), mediaLibraryId: id(12), role: "character", usage: "required", characterName: "Kathia", voiceMode: "provided" }],
          voices: [{ id: id(3), libraryMediaId: id(13), target: { referenceId: id(1) }, gender: "male" },
            { id: id(4), libraryMediaId: id(14), target: { referenceId: id(2) }, gender: "female" }], activeNarrationVoiceId: null };
        state.fixtureReferencePreparationEnabled = true;
        window.fetch = async (input, init = {}) => {
          const url = String(input);
          if (url === "/api/media-generation/references") return Response.json({ ok: true, accountId: "fixture", memory, unavailableMediaIds: [],
            media: memory.references.map(reference => ({ id: reference.mediaLibraryId, media_type: "image", mime_type: "image/png", original_file_name: "portrait.png", title: null,
              signed_url: `/__local-stored-engine/${reference.mediaLibraryId}`, size_bytes: 80, width: 2, height: 2, duration_seconds: null })) });
          if (url.startsWith("/__local-stored-engine/")) return new Response(Uint8Array.from(atob(state.fixtureReferencePng), character => character.charCodeAt(0)), { headers: { "content-type": "image/png" } });
          if (url === "/api/media-generation/voice-reference" && init.method === "POST") {
            const libraryMediaId = JSON.parse(String(init.body)).mediaLibraryId as string;
            return Response.json({ ok: true, sample: { path: `_studio-voice-references/fixture__${libraryMediaId}.wav`, name: "vocal.wav", mimeType: "audio/wav", durationSeconds: 7, sizeBytes: 224044, libraryMediaId } });
          }
          return prior(input, init);
        };
        state.renderStudio("Notre duo présente son activité.", "video");
      });
      await page.locator("[data-media-tools]").waitFor({ state: "visible" });
      await page.waitForFunction(() => { const state = (window as unknown as { fixtureStudioInterfaces: Record<string, { snapshot: { loaded?: boolean; busy?: boolean } }> }).fixtureStudioInterfaces.studio_reference_memory.snapshot; return state.loaded && !state.busy; });
      const readState = () => page.evaluate(() => {
        const state = window as unknown as { fixtureStudioInterfaces: Record<string, { snapshot: { videoEngine?: string } }>; studioQuotes: Array<{ videoEngine: string; enabled: boolean }>; studioRequests: unknown[] };
        const select = document.querySelector<HTMLSelectElement>('[data-media-engine-controls] select[id$="-engine"]')!;
        return { effective: state.fixtureStudioInterfaces.studio_free_form.snapshot.videoEngine, dom: select.value, label: select.selectedOptions[0]?.textContent,
          disabled: select.selectedOptions[0]?.disabled, quote: state.studioQuotes.at(-1), generationCalls: state.studioRequests.length,
          title: select.title, notices: [...document.querySelectorAll('[data-media-engine-controls] [role="status"]')].map(element => element.textContent || ""),
          warning: document.querySelector('[data-generation-warning-popover="engine"]')?.textContent || "",
          warningExpanded: document.querySelector('[data-generation-warning-trigger="engine"]')?.getAttribute("aria-expanded"),
          warningId: document.querySelector('[data-generation-warning-popover="engine"]')?.id, describedBy: select.getAttribute("aria-describedby"),
          selectable: [...select.options].filter(option => !option.disabled).map(option => option.value), stored: localStorage.getItem("inrcy:media-engines:v1:fixture") };
      });
      const restored = await readState();
      assert.equal(restored.effective, expectedEngine); assert.equal(restored.dom, `${expectedEngine}:${expectedResolution}`, "the browser must display the effective engine rather than its first surviving option");
      assert.equal(restored.quote?.videoEngine, expectedEngine); assert.equal(restored.quote?.enabled, Boolean(preference));
      assert.equal(restored.disabled, !preference); assert.equal(restored.stored, storedBefore); assert.equal(restored.generationCalls, 0);
      assert.equal(restored.notices.some(notice => notice.includes(suppliedVoiceReason)), false);
      assert.equal(restored.title.includes(suppliedVoiceReason), false);
      assert.equal(restored.warning.includes(suppliedVoiceReason), !preference);
      assert.equal(restored.warningExpanded, preference ? undefined : "false", "a restored engine warning starts closed beside its field");
      if (!preference) {
        assert.equal(restored.describedBy, restored.warningId);
        await page.locator('[data-generation-warning-trigger="engine"]').click();
        const warning = page.locator('[data-generation-warning-popover="engine"]');
        assert.equal(await warning.isVisible(), true);
        assert.ok((await warning.textContent())?.includes(suppliedVoiceReason));
        await page.keyboard.press("Escape"); assert.equal(await warning.isVisible(), false);
      }
      for (const value of restored.selectable) assert.match(value, /^(?:wan27|kling|heygen-avatar):/);
      const heygenOption = page.locator('[data-media-engine-controls] select[id$="-engine"] option[value="heygen-avatar:720p:cinematic"]');
      assert.equal(restored.selectable.includes("heygen-avatar:720p:cinematic"), true, "a new form can reach cinematic HeyGen from another engine with two remembered characters");
      assert.equal(await page.locator('[data-media-engine-controls] option[value="heygen-avatar:720p"], [data-media-engine-controls] option[value="heygen-avatar:1080p"]').count(),0,"standard is absent from new engine choices");
      await page.locator('[data-media-engine-controls] select[id$="-engine"]').selectOption("heygen-avatar:720p:cinematic");
      await page.waitForFunction(() => {
        const quote=(window as unknown as {studioQuotes:Array<{videoEngine:string;heygenVideoMode?:string;enabled:boolean}>}).studioQuotes.at(-1);
        return quote?.videoEngine==="heygen-avatar" && quote.heygenVideoMode==="cinematic" && quote.enabled;
      });
      assert.equal(await page.locator('[data-media-engine-controls] select[id$="-engine"]').inputValue(),"heygen-avatar:720p:cinematic");
      assert.equal(await page.locator('[data-media-heygen-mode]').count(),0,"there is no additional mode selector");
      assert.equal(await heygenOption.isDisabled(), false,"Cinematic supports the two original characters without converting voices");
      assert.ok(restored.label?.includes(preference ? "Wan 2.7" : "Gemini Omni"));
      if (!preference) {
        await page.locator('[data-media-engine-controls] select[id$="-engine"]').selectOption("kling:720p");
        await page.waitForFunction(() => (window as unknown as { studioQuotes: Array<{ enabled: boolean }> }).studioQuotes.at(-1)?.enabled === true);
        const explicit = await readState(); assert.equal(explicit.effective, "kling"); assert.equal(explicit.dom, "kling:720p"); assert.equal(explicit.quote?.videoEngine, "kling");
        assert.ok(!explicit.notices.some(notice => notice.includes(suppliedVoiceReason))); assert.ok(!explicit.title.includes(suppliedVoiceReason));
        assert.equal(explicit.warning, "", "choosing a compatible engine removes the contextual warning");
        assert.equal(explicit.generationCalls, 0, "selecting a compatible engine never starts a paid generation");
      } else {
        await page.locator('[data-media-engine-controls] select[id$="-engine"]').selectOption("wan27:1080p");
        await page.getByRole("textbox", { name: "Consignes visuelles", exact: true }).fill("");
        await page.waitForFunction(() => (window as unknown as { studioQuotes: Array<{ enabled: boolean }> }).studioQuotes.at(-1)?.enabled === false);
        const emptyBrief = await readState(); assert.equal(emptyBrief.effective, "wan27"); assert.equal(emptyBrief.dom, "wan27:1080p");
        assert.equal(emptyBrief.quote?.enabled, false, "an empty brief prevents a quote without invalidating the compatible engine");
        assert.ok(!emptyBrief.notices.some(notice => notice.includes(suppliedVoiceReason))); assert.equal(emptyBrief.generationCalls, 0);
        assert.equal(emptyBrief.warning, "", "a prompt problem does not create an engine warning");
      }
      const settings = await openSpeechSettings(page, "script");
      await settings.locator('select[id$="-spoken-script-mode"]').selectOption("exact");
      const exactEditor = settings.locator("[data-exact-dialogue-inline]");
      await exactEditor.waitFor({ state: "visible" });
      await exactEditor.locator("textarea").first().fill("Bonjour David.");
      assert.equal(await heygenOption.isDisabled(), false,"the scene model can preserve a second character who has no line");
      await exactEditor.locator("[data-exact-dialogue-add]").click();
      await exactEditor.locator("[data-exact-dialogue-row] select").nth(1).selectOption(`character:${id(2)}`);
      await exactEditor.locator("textarea").nth(1).fill("Bonjour Kathia.");
      await openSpeechSettings(page, "voices");
      for (const referenceId of [id(1), id(2)]) {
        assert.equal(await settings.locator(`[data-character-voice-mode="${referenceId}"]`).inputValue(), "provided", "Exact keeps each remembered character's supplied voice");
      }
      await closeSpeechSettings(page);
      if (preference) await page.getByRole("textbox", { name: "Consignes visuelles", exact: true }).fill("Notre duo présente son activité.");
      await page.waitForFunction(() => document.querySelector<HTMLOptionElement>('[data-media-engine-controls] option[value="heygen-avatar:720p:cinematic"]')?.disabled === false);
      await page.locator('[data-media-engine-controls] select[id$="-engine"]').selectOption("heygen-avatar:720p:cinematic");
      await page.waitForFunction(() => {
        const quote = (window as unknown as { studioQuotes: Array<{ videoEngine: string; enabled: boolean }> }).studioQuotes.at(-1);
        return quote?.videoEngine === "heygen-avatar" && quote.enabled;
      });
      const exact = await readState();
      assert.equal(exact.effective, "heygen-avatar"); assert.equal(exact.dom, "heygen-avatar:720p:cinematic");
      assert.equal(exact.disabled, false); assert.equal(exact.warning, "");
      await page.waitForFunction(() => {
        const quote=(window as unknown as {studioQuotes:Array<{heygenVideoMode?:string;enabled:boolean}>}).studioQuotes.at(-1);
        return quote?.heygenVideoMode==="cinematic" && quote.enabled;
      });
      await openSpeechSettings(page,"voices");
      for(const referenceId of [id(1),id(2)])assert.equal(await settings.locator(`[data-character-voice-mode="${referenceId}"]`).inputValue(),"provided","changing rendering never replaces remembered voices");
      await closeSpeechSettings(page);
      assert.equal(exact.generationCalls, 0, "making both remembered characters eligible never starts a paid generation");
      assert.deepEqual(errors, []); await page.close();
    }
  } finally { await browser.close(); }
});
