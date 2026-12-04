import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import sharp from "sharp";
import { normalizeAiMediaGenerationRequest } from "../../lib/aiMediaGenerationContracts.ts";
import { createAiMediaRequestFingerprint } from "../../lib/aiMediaGenerationQuotaPolicy.ts";
import * as client from "../../lib/mediaGenerationClientRequest.ts";
import { isProvidedCharacterVoice } from "../../lib/aiMediaCharacterVoiceClient.ts";
import { normalizeCharacterReferenceIndexes } from "../../lib/mediaGenerationReferenceCollection.ts";
import { normalizeStudioReferenceMemory, type StudioReferencesResponse } from "../../lib/studioReferences.ts";
import { hydrateStudioReferenceMemory, prepareStudioReferenceMemory, studioReferenceDraftFingerprint, studioSavedReferenceFingerprint, type StudioReferenceDraft } from "../../lib/studioReferenceMemoryClient.ts";
import { readStudioWorkingDraft, saveStudioWorkingDraft, type StudioWorkingDraft } from "../../lib/inrStudioWorkingDraft.ts";
import { prepareAiMediaIdentityReferences } from "../../lib/aiMediaIdentityReferences.ts";

const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const id = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const image = (index = 1, extra = {}) => ({ mimeType: "image/jpeg" as const, data: "A".repeat(64), name: `photo-${index}.jpg`, role: "character" as const, usage: "required" as const, characterIndex: index as 1 | 2 | 3, voiceMode: "ai" as const, ...extra });
const request = (extra: Partial<client.MediaGenerationRequest> = {}): client.MediaGenerationRequest => ({
  creationMode: "free", inputMode: "essential", source: "studio", kind: "video", subjectSource: "custom", idea: "Deux personnes présentent leur atelier.", freePrompt: "Deux personnes présentent leur atelier.",
  format: "story", videoEngine: "wan27", videoResolution: "720p", durationSeconds: 8, teamVideoSpeechMode: "characters", identityMode: "professional", identityConsent: true,
  imageStyle: "photo", textKeywords: [], peopleMode: "team", useBrandColors: false, logoMode: "none", inspirationImages: [image()], ...extra,
});

// Exercise the real hook's JSON serialization rather than a parallel test mapper.
function clientPayload(input: client.MediaGenerationRequest) {
  const file = "app/dashboard/_hooks/useMediaGeneration.ts", source = read(file);
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  let expression: ts.CallExpression | undefined;
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && node.expression.getText(ast) === "JSON.stringify" && node.arguments[0]?.getText(ast).includes("contractVersion: 4") && node.arguments[0]?.getText(ast).includes("inspirationImages:")) expression = node;
    ts.forEachChild(node, visit);
  }
  visit(ast); assert.ok(expression);
  const code = ts.transpileModule(`const value = ${expression.getText(ast)}; return JSON.parse(value);`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  return new Function("request", "idea", "textMode", "requestId", "providedNarrator", "normalizeMediaGenerationAiInstruction", "hasAnimationSourceImage", "hasStrictIdentityReferences", "resolveMediaGenerationSceneMode", "resolveMediaGenerationConnectScenes", "isProvidedCharacterVoice", code)(
    input, input.idea, client.resolveMediaGenerationTextMode(input), "character-ai-voice-test", false, client.normalizeMediaGenerationAiInstruction, client.hasAnimationSourceImage, client.hasStrictIdentityReferences, client.resolveMediaGenerationSceneMode, client.resolveMediaGenerationConnectScenes, isProvidedCharacterVoice,
  );
}
const fingerprint = (() => {
  const file = "app/api/media-generation/generate/route.ts", source = read(file), ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const node = ast.statements.find(value => ts.isFunctionDeclaration(value) && value.name?.text === "generationFingerprint"); assert.ok(node);
  const code = ts.transpileModule(node.getText(ast), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  return new Function("createAiMediaRequestFingerprint", "AI_MEDIA_FREE_PROMPT_VERSION", "AI_MEDIA_PROMPT_VERSION", "AI_MEDIA_DIRECT_VIDEO_PROMPT_VERSION", `${code};return generationFingerprint;`)(createAiMediaRequestFingerprint, "free-test", "guided-test", "direct-test") as (value: ReturnType<typeof normalizeAiMediaGenerationRequest>) => string;
})();
const normalized = (input: client.MediaGenerationRequest) => normalizeAiMediaGenerationRequest(clientPayload(input));

test("all six existing AI character voices survive real client serialization and server normalization", () => {
  for (const [gender, variants] of [["female", ["Kore", "Aoede", "Sulafat"]], ["male", ["Charon", "Orus", "Puck"]]] as const) {
    for (const variant of variants) {
      const input = request({ inspirationImages: [image(1, { aiVoiceGender: gender, aiVoiceVariant: variant })] });
      const output = normalized(input).inspirationImages[0];
      assert.equal(output.aiVoiceGender, gender); assert.equal(output.aiVoiceVariant, variant);
      assert.equal(output.characterIndex, 1);
    }
  }
});

test("invalid enums, wrong role, variant without gender and cross-gender variants fail before providers", () => {
  for (const extra of [{ aiVoiceGender: "auto" }, { aiVoiceGender: ["male"] }, { aiVoiceGender: "male", aiVoiceVariant: "Kore" },
    { aiVoiceGender: "female", aiVoiceVariant: "Puck" }, { aiVoiceVariant: "Kore" }, { aiVoiceGender: "male", aiVoiceVariant: "unlisted" },
    { role: "product", aiVoiceGender: "male", aiVoiceVariant: "Charon" }]) {
    assert.throws(() => normalizeAiMediaGenerationRequest({ ...clientPayload(request()), inspirationImages: [image(1, extra)] }), /voix|Personnage/i);
  }
});

test("server photo preparation preserves each AI voice binding through actual image normalization", async () => {
  const photo = await sharp({ create: { width: 120, height: 100, channels: 3, background: "#224466" } }).png().toBuffer();
  const input = normalized(request({ teamVideoProviderConsent: "wan27", inspirationImages: [
    image(1, { mimeType: "image/png", data: photo.toString("base64"), aiVoiceGender: "male", aiVoiceVariant: "Orus" }),
    image(2, { mimeType: "image/png", data: photo.toString("base64"), aiVoiceGender: "female", aiVoiceVariant: "Sulafat" }),
  ] }));
  const prepared = await prepareAiMediaIdentityReferences(input.inspirationImages);
  assert.deepEqual(prepared.providerImages.map(reference => [reference.characterIndex, reference.aiVoiceGender, reference.aiVoiceVariant]), [[1, "male", "Orus"], [2, "female", "Sulafat"]]);
});

test("mixed Exact dialogue retains the independent off-screen AI voice without enabling local narration", () => {
  const input = request({ videoEngine: "heygen-avatar", narrationVoice: "male", narrationVoiceVariant: "Puck", withNarration: false,
    inspirationImages: [image(1, { aiVoiceGender: "female", aiVoiceVariant: "Aoede" })],
    exactDialogue: [{ speaker: "character", characterIndex: 1, text: "Bienvenue dans l’atelier." }, { speaker: "ai_voice", text: "Un savoir-faire à découvrir." }],
  });
  const output = normalized(input);
  assert.equal(output.withNarration, false); assert.equal(output.teamVideoSpeechMode, "characters");
  assert.equal(output.narrationVoice, "male"); assert.equal(output.narrationVoiceVariant, "Puck");
  assert.equal(output.inspirationImages[0].aiVoiceVariant, "Aoede");
  const changed = { ...input, narrationVoiceVariant: "Orus" as const };
  assert.notEqual(fingerprint(output), fingerprint(normalized(changed)));
  assert.notEqual(client.buildGenerationAttemptKey(input, input.idea), client.buildGenerationAttemptKey(changed, changed.idea));
  assert.throws(() => normalizeAiMediaGenerationRequest({ ...clientPayload(input), narrationVoiceVariant: "Kore" }), /narration invalide/);
});

test("legacy requests keep missing voice choices absent; generated characters without photos retain their explicit fallback", () => {
  const legacy = normalized(request());
  assert.equal(Object.hasOwn(legacy.inspirationImages[0], "aiVoiceGender"), false);
  assert.equal(Object.hasOwn(legacy, "characterVoiceGender"), false);
  const noPhoto = request({ videoEngine: "veo", inspirationImages: [], characterVoiceGender: "male", characterVoiceVariant: "Orus" });
  const output = normalized(noPhoto);
  assert.equal(output.characterVoiceGender, "male"); assert.equal(output.characterVoiceVariant, "Orus");
  assert.throws(() => normalizeAiMediaGenerationRequest({ ...clientPayload(noPhoto), characterVoiceVariant: "Kore" }), /voix IA/i);
});

test("new Free requests require explicit per-photo AI genders while absent legacy guards remain compatible", () => {
  const missing = request({ requireExplicitCharacterVoiceGender: true, characterVoiceGender: "male", characterVoiceVariant: "Puck" });
  assert.throws(() => normalized(missing), /Choisissez un genre.*chaque personnage/);
  assert.throws(() => client.assertExplicitAiMediaCharacterVoiceGender(missing), /Choisissez un genre/);
  const selected = { ...missing, inspirationImages: [image(1, { aiVoiceGender: "male", aiVoiceVariant: "Orus" })] };
  const body = clientPayload(selected), output = normalized(selected);
  assert.equal(body.requireExplicitCharacterVoiceGender, true); assert.equal(output.requireExplicitCharacterVoiceGender, true);
  assert.equal(output.inspirationImages[0].aiVoiceGender, "male");
  const legacy = { ...missing, requireExplicitCharacterVoiceGender: undefined };
  assert.doesNotThrow(() => normalized(legacy));
  assert.equal(Object.hasOwn(normalized(legacy), "requireExplicitCharacterVoiceGender"), false);
  assert.notEqual(client.buildGenerationAttemptKey(selected, selected.idea), client.buildGenerationAttemptKey({ ...selected, requireExplicitCharacterVoiceGender: undefined }, selected.idea));
  assert.notEqual(fingerprint(output), fingerprint(normalized({ ...selected, requireExplicitCharacterVoiceGender: undefined })));
  for (const invalid of ["true", "false", 1, null]) {
    assert.throws(() => normalizeAiMediaGenerationRequest({ ...body, requireExplicitCharacterVoiceGender: invalid }), /choix explicite/);
  }
  assert.equal(Object.hasOwn(normalizeAiMediaGenerationRequest({ ...body, requireExplicitCharacterVoiceGender: false }), "requireExplicitCharacterVoiceGender"), false);
});

test("the explicit AI gender guard follows Exact speaking slots, including reordered photos, and leaves offscreen-only photos inactive", () => {
  const input = request({ requireExplicitCharacterVoiceGender: true, videoEngine: "kling", teamVideoProviderConsent: "kling",
    inspirationImages: [image(2), image(1, { aiVoiceGender: "female", aiVoiceVariant: "Kore" })],
    exactDialogue: [{ speaker: "character", characterIndex: 1, text: "Bienvenue." }, { speaker: "ai_voice", text: "Notre atelier." }] });
  assert.doesNotThrow(() => normalized(input));
  assert.throws(() => normalized({ ...input, exactDialogue: [{ speaker: "character", characterIndex: 2, text: "Bonjour." }] }), /Choisissez un genre/);
  const offscreen = normalized({ ...input, exactDialogue: [{ speaker: "ai_voice", text: "Découvrez notre atelier." }] });
  assert.equal(offscreen.teamVideoSpeechMode, "voiceover");
  assert.equal(offscreen.inspirationImages[0].aiVoiceGender, undefined);
});

test("explicit AI gender selection exempts real voices, silent photos, and generated characters without a photo", () => {
  const now = Date.now(), day = new Date(now).toISOString().slice(0, 10);
  const sample = { path: `_studio-voice-references/${day}/account-a__${now}__12345678-1234-4123-8123-123456789abc.wav`, name: "original.wav", mimeType: "audio/wav" as const, durationSeconds: 2, sizeBytes: 64044 };
  const provided = normalized(request({ requireExplicitCharacterVoiceGender: true,
    inspirationImages: [image(1, { voiceMode: "provided", voiceSample: sample })] }));
  assert.deepEqual(provided.inspirationImages[0].voiceSample, sample); assert.equal(provided.inspirationImages[0].aiVoiceGender, undefined);
  for (const patch of [{ teamVideoSpeechMode: "voiceover" as const, withNarration: false }, { spokenScript: "", withNarration: false }]) {
    const silent = normalized(request({ requireExplicitCharacterVoiceGender: true, ...patch }));
    assert.equal(silent.withNarration, false); assert.equal(silent.inspirationImages[0].aiVoiceGender, undefined);
  }
  assert.doesNotThrow(() => normalized(request({ requireExplicitCharacterVoiceGender: true, videoEngine: "kling", inspirationImages: [] })));
});

test("voice selection changes client and quota idempotence; inactive provided-voice preferences never override the original", () => {
  const male = request({ inspirationImages: [image(1, { aiVoiceGender: "male", aiVoiceVariant: "Charon" })] });
  const female = request({ inspirationImages: [image(1, { aiVoiceGender: "female", aiVoiceVariant: "Kore" })] });
  assert.notEqual(client.buildGenerationAttemptKey(male, male.idea), client.buildGenerationAttemptKey(female, female.idea));
  assert.notEqual(fingerprint(normalized(male)), fingerprint(normalized(female)));
  const now = Date.now(), day = new Date(now).toISOString().slice(0, 10);
  const sample = { path: `_studio-voice-references/${day}/account-a__${now}__12345678-1234-4123-8123-123456789abc.wav`, name: "original.wav", mimeType: "audio/wav" as const, durationSeconds: 2, sizeBytes: 64044 };
  const provided = (extra = {}) => request({ inspirationImages: [image(1, { voiceMode: "provided", voiceSample: sample, ...extra })], characterVoiceGender: "female", characterVoiceVariant: "Kore" });
  const first = provided({ aiVoiceGender: "female", aiVoiceVariant: "Kore" }), second = provided({ aiVoiceGender: "male", aiVoiceVariant: "Charon" });
  assert.equal(client.buildGenerationAttemptKey(first, first.idea), client.buildGenerationAttemptKey(second, second.idea));
  const output = normalized(first);
  assert.equal(output.inspirationImages[0].aiVoiceGender, undefined); assert.equal(output.inspirationImages[0].aiVoiceVariant, undefined);
  assert.equal(output.characterVoiceGender, undefined); assert.deepEqual(output.inspirationImages[0].voiceSample, sample);
  assert.equal(fingerprint(output), fingerprint(normalized(second)));
});

test("one supplied character voice and another AI voice coexist without exchanging assignments", () => {
  const now = Date.now(), day = new Date(now).toISOString().slice(0, 10);
  const sample = { path: `_studio-voice-references/${day}/account-a__${now}__12345678-1234-4123-8123-123456789abc.wav`, name: "original.wav", mimeType: "audio/wav" as const, durationSeconds: 2, sizeBytes: 64044 };
  const input = request({ teamVideoProviderConsent: "wan27", inspirationImages: [
    image(1, { voiceMode: "provided", voiceSample: sample, aiVoiceGender: "male", aiVoiceVariant: "Orus" }),
    image(2, { aiVoiceGender: "female", aiVoiceVariant: "Aoede" }),
  ] });
  const output = normalized(input);
  assert.equal(output.inspirationImages[0].voiceMode, "provided"); assert.deepEqual(output.inspirationImages[0].voiceSample, sample);
  assert.equal(output.inspirationImages[0].aiVoiceGender, undefined);
  assert.equal(output.inspirationImages[1].voiceMode, "ai"); assert.equal(output.inspirationImages[1].aiVoiceVariant, "Aoede");
  assert.equal(output.inspirationImages[1].voiceSample, undefined); assert.equal(output.withNarration, false);
  const changed = structuredClone(input); changed.inspirationImages![1].aiVoiceVariant = "Sulafat";
  assert.notEqual(fingerprint(output), fingerprint(normalized(changed)));
  assert.deepEqual(normalized(changed).inspirationImages[0].voiceSample, sample);
});

test("remembered multi-character AI choices round-trip by photo ID even after reorder", async (t) => {
  const draft: StudioReferenceDraft = { references: [
    { ...image(1, { aiVoiceGender: "male", aiVoiceVariant: "Puck" }), id: id(1), fromVideo: false },
    { ...image(2, { aiVoiceGender: "female", aiVoiceVariant: "Aoede" }), id: id(2), fromVideo: false },
  ], voices: [], activeNarrationVoiceId: null };
  const scope = { accountId: "account-a", signal: new AbortController().signal, isCurrent: () => true };
  const before = studioReferenceDraftFingerprint(draft);
  const memory = await prepareStudioReferenceMemory(draft, scope, async (_file, reference) => reference.id === id(1) ? id(11) : id(12), () => {});
  assert.equal(before, studioSavedReferenceFingerprint(memory));
  assert.deepEqual(normalizeStudioReferenceMemory(JSON.parse(JSON.stringify(memory))), memory);
  const response: StudioReferencesResponse = { ok: true, accountId: "account-a", memory, unavailableMediaIds: [], media: [id(12), id(11)].map(mediaId => ({ id: mediaId, media_type: "image", mime_type: "image/jpeg", title: null, original_file_name: "photo.jpg", signed_url: `https://fixture.invalid/${mediaId}`, size_bytes: 64, width: 64, height: 64, duration_seconds: null })) };
  t.mock.method(globalThis, "fetch", async () => new Response("image", { headers: { "content-type": "image/jpeg" } }));
  const hydrated = await hydrateStudioReferenceMemory(response, scope, async () => ({ mimeType: "image/jpeg", data: "A".repeat(64), name: "restored.jpg" }));
  assert.ok(hydrated);
  const reordered = normalizeCharacterReferenceIndexes([...hydrated.references].reverse().map(reference => ({ ...reference, usage: "required" })));
  assert.deepEqual(reordered.map(reference => [reference.id, reference.characterIndex, reference.aiVoiceGender, reference.aiVoiceVariant]), [[id(2), 1, "female", "Aoede"], [id(1), 2, "male", "Puck"]]);
  const changed = structuredClone(draft); changed.references[0].aiVoiceVariant = "Charon";
  assert.notEqual(before, studioReferenceDraftFingerprint(changed));
  const nonCharacter = normalizeCharacterReferenceIndexes([{ ...reordered[0], role: "product" }])[0];
  assert.equal(nonCharacter.aiVoiceGender, undefined); assert.equal(nonCharacter.aiVoiceVariant, undefined);
});

test("Studio memory validates the voice genre and preserves a provided character's dormant AI preference", () => {
  const base = { version: 1, references: [{ id: id(1), mediaLibraryId: id(11), role: "character", usage: "required", voiceMode: "ai" }], voices: [], activeNarrationVoiceId: null };
  for (const extra of [{ aiVoiceGender: "unknown" }, { aiVoiceGender: "male", aiVoiceVariant: "Aoede" }, { role: "environment", aiVoiceGender: "female", aiVoiceVariant: "Kore" }]) {
    assert.throws(() => normalizeStudioReferenceMemory({ ...base, references: [{ ...base.references[0], ...extra }] }));
  }
  const value = { ...base, references: [{ ...base.references[0], voiceMode: "provided", aiVoiceGender: "male", aiVoiceVariant: "Charon" }], voices: [{ id: id(3), libraryMediaId: id(13), target: { referenceId: id(1) }, gender: "auto" }] };
  assert.equal(normalizeStudioReferenceMemory(value).references[0].aiVoiceVariant, "Charon");
});

test("working drafts retain per-photo voices and normalize legacy global defaults", async (t) => {
  const stored = new Map<string, Response>();
  const cache = { match: async (request: Request) => stored.get(request.url)?.clone(), put: async (request: Request, response: Response) => { stored.set(request.url, response); }, delete: async (request: Request) => stored.delete(request.url) };
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { location: { origin: "https://fixture.invalid" }, caches: { open: async () => cache } } });
  t.after(() => { if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow); else Reflect.deleteProperty(globalThis, "window"); });
  const draft = { prompt: "Atelier", mediaType: "video", panels: { video: { references: [image(1, { aiVoiceGender: "male", aiVoiceVariant: "Puck" })], voices: [], activeNarrationVoiceId: null } } } as unknown as StudioWorkingDraft;
  await saveStudioWorkingDraft("account-a", draft);
  const restored = await readStudioWorkingDraft("account-a"); assert.ok(restored?.panels.video);
  assert.equal(restored.panels.video.characterVoiceGender, "female"); assert.equal(restored.panels.video.characterVoiceVariant, "Kore");
  assert.equal(restored.panels.video.references[0].aiVoiceVariant, "Puck");
  restored.panels.video.characterVoiceGender = "male"; restored.panels.video.characterVoiceVariant = "Orus";
  await saveStudioWorkingDraft("account-a", restored);
  assert.equal((await readStudioWorkingDraft("account-a"))?.panels.video?.characterVoiceVariant, "Orus");
});

test("working drafts retain the optional independent voiceover choice without activating legacy drafts", async (t) => {
  const stored = new Map<string, Response>();
  const cache = { match: async (request: Request) => stored.get(request.url)?.clone(), put: async (request: Request, response: Response) => { stored.set(request.url, response); }, delete: async (request: Request) => stored.delete(request.url) };
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { location: { origin: "https://fixture.invalid" }, caches: { open: async () => cache } } });
  t.after(() => { if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow); else Reflect.deleteProperty(globalThis, "window"); });
  for (const includeVoiceover of [undefined, true, false]) {
    const panel = { references: [image(1, { aiVoiceGender: "male", aiVoiceVariant: "Puck" })], voices: [], activeNarrationVoiceId: null,
      speechMode: "characters", exactRows: [{ id: "turn-1", speaker: "character", characterId: id(1), text: "Bonjour." }],
      ...(includeVoiceover !== undefined ? { includeVoiceover } : {}) };
    const draft = { prompt: "Atelier", mediaType: "video", panels: { video: panel } } as unknown as StudioWorkingDraft;
    await saveStudioWorkingDraft("account-voiceover", draft);
    const restored = await readStudioWorkingDraft("account-voiceover"); assert.ok(restored?.panels.video);
    assert.equal(Object.hasOwn(restored.panels.video, "includeVoiceover"), includeVoiceover !== undefined);
    assert.equal(restored.panels.video.includeVoiceover, includeVoiceover);
    assert.equal(restored.panels.video.speechMode, "characters");
    assert.deepEqual(restored.panels.video.references, panel.references);
    assert.deepEqual(restored.panels.video.exactRows, panel.exactRows);
  }
  const invalid = { prompt: "Atelier", mediaType: "video", panels: { video: { references: [], voices: [], includeVoiceover: "true" } } } as unknown as StudioWorkingDraft;
  await saveStudioWorkingDraft("account-voiceover-invalid", invalid);
  assert.equal(Object.hasOwn((await readStudioWorkingDraft("account-voiceover-invalid"))!.panels.video!, "includeVoiceover"), false);
});

test("working drafts keep image text and historical video text independent when switching media types", async (t) => {
  const stored = new Map<string, Response>();
  const cache = { match: async (request: Request) => stored.get(request.url)?.clone(), put: async (request: Request, response: Response) => { stored.set(request.url, response); }, delete: async (request: Request) => stored.delete(request.url) };
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { location: { origin: "https://fixture.invalid" }, caches: { open: async () => cache } } });
  t.after(() => { if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow); else Reflect.deleteProperty(globalThis, "window"); });
  const draft = { prompt: "Une offre à l’atelier", mediaType: "image", panels: {
    image: { references: [], voices: [], withImageText: true, imageText: "Prix image : 29 €", imageTextPosition: "top" },
    video: { references: [], voices: [], withVideoText: true, videoText: "Le texte de la vidéo", videoTextPosition: "bottom" },
  } } as unknown as StudioWorkingDraft;
  await saveStudioWorkingDraft("account-text-panels", draft);
  const restored = await readStudioWorkingDraft("account-text-panels"); assert.ok(restored?.panels.image); assert.ok(restored.panels.video);
  assert.deepEqual([restored.panels.image.withImageText, restored.panels.image.imageText, restored.panels.image.imageTextPosition], [true, "Prix image : 29 €", "top"]);
  assert.deepEqual([restored.panels.video.withVideoText, restored.panels.video.videoText, restored.panels.video.videoTextPosition], [true, "Le texte de la vidéo", "bottom"]);
  assert.equal(Object.hasOwn(restored.panels.image, "videoText"), false);
  assert.equal(Object.hasOwn(restored.panels.video, "imageText"), false);
  restored.mediaType = "video"; restored.panels.image.withImageText = false; restored.panels.image.imageTextPosition = "center";
  await saveStudioWorkingDraft("account-text-panels", restored);
  const switched = await readStudioWorkingDraft("account-text-panels"); assert.ok(switched?.panels.image); assert.ok(switched.panels.video);
  assert.equal(switched.mediaType, "video");
  assert.deepEqual([switched.panels.image.withImageText, switched.panels.image.imageText, switched.panels.image.imageTextPosition], [false, "Prix image : 29 €", "center"], "disabling image text preserves its own editable copy and position");
  assert.deepEqual([switched.panels.video.withVideoText, switched.panels.video.videoText, switched.panels.video.videoTextPosition], [true, "Le texte de la vidéo", "bottom"], "switching type never substitutes one panel's text for the other");
  assert.equal(await readStudioWorkingDraft("another-account-text-panels"), null);
});

test("working drafts validate image text fields without activating or rewriting legacy video drafts", async (t) => {
  const stored = new Map<string, Response>();
  const cache = { match: async (request: Request) => stored.get(request.url)?.clone(), put: async (request: Request, response: Response) => { stored.set(request.url, response); }, delete: async (request: Request) => stored.delete(request.url) };
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { location: { origin: "https://fixture.invalid" }, caches: { open: async () => cache } } });
  t.after(() => { if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow); else Reflect.deleteProperty(globalThis, "window"); });
  for (const [withImageText, imageText, imageTextPosition] of [[false, "", "bottom"], [true, "x".repeat(600), "top"], [false, "Copie conservée", "center"]] as const) {
    const draft = { prompt: "Atelier", mediaType: "image", panels: { image: { references: [], voices: [], withImageText, imageText, imageTextPosition } } } as unknown as StudioWorkingDraft;
    await saveStudioWorkingDraft("account-image-text-validation", draft);
    const imagePanel = (await readStudioWorkingDraft("account-image-text-validation"))?.panels.image; assert.ok(imagePanel);
    assert.deepEqual([imagePanel.withImageText, imagePanel.imageText, imagePanel.imageTextPosition], [withImageText, imageText, imageTextPosition]);
  }
  for (const invalid of [{ withImageText: "true", imageText: 29, imageTextPosition: "left" }, { withImageText: null, imageText: "x".repeat(601), imageTextPosition: null }, { withImageText: 1, imageText: ["texte"], imageTextPosition: 2 }]) {
    const draft = { prompt: "Atelier", mediaType: "image", panels: { image: { references: [], voices: [], ...invalid } } } as unknown as StudioWorkingDraft;
    await saveStudioWorkingDraft("account-image-text-validation", draft);
    const imagePanel = (await readStudioWorkingDraft("account-image-text-validation"))?.panels.image; assert.ok(imagePanel);
    for (const key of ["withImageText", "imageText", "imageTextPosition"]) assert.equal(Object.hasOwn(imagePanel, key), false, `${key}: invalid saved values are ignored`);
  }
  for (const video of [{ references: [], voices: [] }, { references: [], voices: [], withVideoText: false, videoText: "Ancienne copie inactive", videoTextPosition: "top" }]) {
    const draft = { prompt: "Atelier vidéo", mediaType: "video", panels: { video } } as unknown as StudioWorkingDraft;
    await saveStudioWorkingDraft("account-legacy-video-text", draft);
    const restored = (await readStudioWorkingDraft("account-legacy-video-text"))?.panels.video; assert.ok(restored);
    assert.equal(restored.withVideoText, "withVideoText" in video ? video.withVideoText : undefined);
    assert.equal(restored.videoText, "videoText" in video ? video.videoText : undefined);
    assert.equal(restored.videoTextPosition, "videoTextPosition" in video ? video.videoTextPosition : undefined);
    for (const key of ["withImageText", "imageText", "imageTextPosition"]) assert.equal(Object.hasOwn(restored, key), false, "legacy video draft never acquires image text settings");
  }
});
