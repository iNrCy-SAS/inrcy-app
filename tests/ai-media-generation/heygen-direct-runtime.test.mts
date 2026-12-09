import * as nativeNarrationVoices from "../../lib/aiMediaNarrationVoices.ts";
import * as characterAiVoices from "../../lib/aiMediaCharacterAiVoice.ts";
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import ts from "typescript";
import * as pending from "../../lib/aiMediaPendingVideo.ts";
import * as billing from "../../lib/aiMediaHeygenBilling.ts";
import * as routes from "../../lib/aiMediaHeygenRoute.ts";
import * as boundary from "../../lib/aiMediaVideoProviderContract.ts";
import type * as Cinematic from "../../lib/aiVideoHeygenCinematic.ts";
import * as catalog from "../../lib/aiMediaModelCatalog.ts";
import * as types from "../../lib/aiVideoProviderTypes.ts";
import * as contracts from "../../lib/aiMediaGenerationContracts.ts";
import * as nativeVideo from "../../lib/aiMediaDirectVideoPipeline.ts";
import * as framing from "../../lib/aiMediaVideoCharacterFraming.ts";
import { getAiMediaGenerationPublicError, isAiMediaProviderBillingFailure } from "../../lib/aiMediaGenerationPublicErrors.ts";
import type * as Api from "../../lib/aiVideoHeygenApi.ts";
import type * as Provider from "../../lib/aiVideoProviderHeygen.ts";

function load<T>(file: string, dependencies: Record<string,unknown>): T {
  const compiled = ts.transpileModule(readFileSync(new URL(`../../lib/${file}`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const record = { exports: {} };
  new Function("module", "exports", "require", compiled)(record, record.exports, (id: string) => {
    if (id === "server-only") return {};
    assert.ok(id in dependencies, `unexpected dependency: ${id}`);
    return dependencies[id];
  });
  return record.exports as T;
}
const api = load<typeof Api>("aiVideoHeygenApi.ts", { "node:timers/promises": { setTimeout: delay }, "./aiMediaPendingVideo.ts": pending });
const mp4 = Buffer.from("0000ftypisomTEST");

test("HeyGen V3 uses one idempotent Studio submission and only sends its key to the API origin", async () => {
  const calls: string[] = [];
  const client = api.createHeygenApiClient({ apiKey: "test-key", fetch: async (url, options) => {
    calls.push(String(url));
    if (String(url).startsWith("https://api.heygen.com")) {
      assert.equal((options!.headers as Record<string,string>)["X-Api-Key"], "test-key");
      if (options?.method === "POST") {
        assert.equal((options.headers as Record<string,string>)["Idempotency-Key"], "stable-job-key");
        assert.equal(JSON.parse(String(options.body)).type, "studio");
        assert.deepEqual(JSON.parse(String(options.body)).caption, { file_format: "srt", style: "default" });
        return Response.json({ data: { video_id: "video-1" } });
      }
      return Response.json({ data: { id: "video-1", status: "completed", duration: 8, video_url: "https://resource2.heygen.ai/video.mp4" } });
    }
    assert.equal(options?.headers, undefined);
    assert.equal(options?.redirect, "error");
    return new Response(mp4);
  } });
  const id = await client.submitVideo({ title: "Test", resolution: "1080p", aspect_ratio: "9:16", scenes: [], caption: { file_format: "srt", style: "default" } }, "stable-job-key");
  const video = await client.getVideo(id);
  assert.deepEqual(await client.downloadVideo(video.videoUrl!), mp4);
  assert.equal(calls.length, 3);
});

test("a failed or malformed video acknowledgement never retries a potentially billable POST", async () => {
  for (const reply of [() => { throw new Error("private transport secret"); }, () => Response.json({ data: {} }), () => Response.json({ error: { code: "internal_error" } }, { status: 503 })]) {
    let calls = 0;
    const client = api.createHeygenApiClient({ apiKey: "test-key", fetch: async () => { calls++; return reply(); } });
    await assert.rejects(client.submitVideo({ title: "Test", resolution: "720p", aspect_ratio: "9:16", scenes: [] }, "same-job"), error => {
      assert.ok(error instanceof api.HeygenApiError && error.uncertain);
      assert.doesNotMatch(error.message, /private|secret/);
      return true;
    });
    assert.equal(calls, 1);
  }
});

test("billing and access failures are actionable without exposing HeyGen's raw response", async () => {
  for (const [status, expected] of [[402,"AI_MEDIA_PROVIDER_BALANCE_INSUFFICIENT"], [401,"AI_MEDIA_GATEWAY_NOT_CONFIGURED"], [403,"AI_MEDIA_GATEWAY_NOT_CONFIGURED"], [429,"AI_MEDIA_VIDEO_CAPACITY_REACHED"]] as const) {
    const client = api.createHeygenApiClient({ apiKey: "test-key", fetch: async () => Response.json({ error: { code: "request_failed", message: "private input URL token=secret" } }, { status }) });
    await assert.rejects(client.publicVoices("fr"), error => {
      assert.equal(getAiMediaGenerationPublicError(error).code, expected);
      assert.equal(isAiMediaProviderBillingFailure(error), status === 402);
      assert.doesNotMatch(getAiMediaGenerationPublicError(error).message, /private|token|secret/);
      return true;
    });
  }
});

test("private addresses, lookalike domains, redirects and mismatched video IDs cannot supply video bytes", async () => {
  let calls = 0;
  const client = api.createHeygenApiClient({ apiKey: "test-key", fetch: async () => { calls++; return Response.json({ data: { id: "other-job", status: "processing" } }); } });
  for (const url of ["http://resource2.heygen.ai/a.mp4", "https://127.0.0.1/a", "https://heygen.ai.evil.invalid/a", "https://user:pass@heygen.ai/a", "https://heygen.ai:8080/a", "file:///a.mp4"]) {
    await assert.rejects(client.downloadVideo(url), /video_url_invalid/);
  }
  assert.equal(calls, 0);
  await assert.rejects(client.getVideo("job-1"), /video_response_invalid/);
  assert.equal(calls, 1);
});

test("an accepted voice is tracked before its activation check and a failed clone cannot become a generic voice", async () => {
  const methods: string[] = [], tracked: string[] = [];
  const client = api.createHeygenApiClient({ apiKey: "test-key", fetch: async (_url, options) => {
    methods.push(options?.method || "GET");
    if (options?.method === "POST") return Response.json({ data: { voice_id: "my-voice" } }, { status: 202 });
    assert.deepEqual(tracked, ["my-voice"]);
    return Response.json({ data: { status: "FAILED", failure_reason: "private transcription" } });
  } });
  await assert.rejects(client.createVoice("https://owned.invalid/voice.wav", "Voice", "fr", "voice-job", undefined, id => tracked.push(id)), /voice_clone_failed/);
  assert.deepEqual(methods, ["POST", "GET"]);
});

function args(): types.AiVideoProviderGenerationArgs {
  const result = { accountId: "account-1", jobId: "job-1", canonicalPromptSha256: "a".repeat(64), contentLanguage: "fr", brandColors: ["#123456"],
    request: { creationMode: "free", operation: "generate", kind: "video", videoEngine: "heygen-avatar", freePrompt: "David et Kathia dans un jardin.", format: "story", durationSeconds: 16, videoResolution: "720p", teamVideoSpeechMode: "characters", withNarration: false,
      inspirationImages: [{ role: "character", characterIndex: 2, voiceMode: "provided" }, { role: "environment" }, { role: "character", characterIndex: 1, voiceMode: "provided" }],
      exactDialogue: [{ speaker: "character", characterIndex: 1, text: "Bonjour, je suis David." }, { speaker: "character", characterIndex: 2, text: "Bonjour, je suis Kathia." }] },
    plan: { scenes: [{ visualBrief: "Jardin", spokenTurns: [{ reference: 3, text: "David" }, { reference: 1, text: "Kathia" }] }] },
  } as unknown as types.AiVideoProviderGenerationArgs;
  result.canonicalPrompt="offline canonical prompt";result.canonicalPromptSha256=boundary.hashAiMediaCanonicalPrompt(result.canonicalPrompt);
  result.providerContract=boundary.buildAiMediaVideoProviderContract({request:result.request,durationSeconds:16,brandColors:[]});
  return result;
}
function providerHarness(options: { submission?: "rejected" | "uncertain"; voiceState?: "ACTIVE" | "PENDING" | "FAILED"; invalidTemporaryIds?: boolean; catalog?: characterAiVoices.AiMediaPublicCharacterVoice[]; forceAvatarRoute?: boolean } = {}) {
  const events: string[] = [], submitted: Array<{ scenes: Api.HeygenStudioScene[]; caption?: { file_format: "srt"; style: "default" } }> = [];
  const cinematicSubmitted: Api.HeygenCinematicVideoRequest[] = [];
  const nativeSceneCalls: Array<{ reference?: number; references: Buffer[]; scene: Buffer }> = [], imageUploads: Buffer[] = [], avatarAssets: Api.HeygenAsset[] = [];
  const audioUploads: Buffer[] = [], clonedVoices: string[] = [], signedImages: Array<unknown[]> = [];
  const reservations: Array<{estimatedCostMicroUsd:number}> = [], commits: Array<{actualCostMicroUsd:number}> = [];
  const client = {
    uploadImage: async (buffer: Buffer) => { imageUploads.push(Buffer.from(buffer)); return { type: "asset_id", asset_id: options.invalidTemporaryIds ? "invalid/id" : buffer.toString() }; },
    uploadAudio: async (buffer: Buffer) => { audioUploads.push(Buffer.from(buffer)); return { type: "asset_id", asset_id: "silence" }; },
    waitForAvatar: async (id:string) => {events.push("ready:"+id);}, createPhotoAvatar: async (asset: Api.HeygenAsset) => { avatarAssets.push(asset); return { id: `avatar-${asset.asset_id}`, groupId: `group-${asset.asset_id}` }; },
    createVoice: async (url: string, _name: string, _language: string, _key: string, _signal: unknown, track: (id: string) => void) => { const id = `cloned-${url}`; track(id); clonedVoices.push(id); return id; },
    getVoiceStatus: async (id: string) => { events.push("voice-status:" + id); return options.voiceState || "ACTIVE"; },
    publicVoices: async (_language: string, _signal: unknown, gender?: "female" | "male") => { events.push("public-voices"); return (options.catalog || [{ id: "ai-voice", name: "Default", language: "fr", tags: [] }]).filter(voice => !gender || voice.gender === gender); },
    publicAvatar: async () => assert.fail("A native scene must never be replaced with a public avatar"),
    submitVideo: async (input: { scenes: Api.HeygenStudioScene[] }) => { submitted.push(input); if (options.submission) throw new api.HeygenApiError(options.submission === "rejected" ? 402 : 503, "request_failed", options.submission === "uncertain"); return "video-1"; },
    submitCinematicVideo: async (input: Api.HeygenCinematicVideoRequest) => { cinematicSubmitted.push(input); return "cinematic-1"; },
    deleteVoice: async (id: string) => { events.push(`delete:${id}`); }, deleteAvatarGroup: async (id: string) => { events.push(`delete:${id}`); }, deleteAsset: async (id: string) => { events.push(`delete:${id}`); },
  };
  const dependencies = {
    "./aiMediaGenerationContracts.ts": contracts,
    "./aiMediaDirectVideoPipeline.ts": nativeVideo, "./aiMediaVideoCharacterFraming.ts": framing,
    "./aiMediaCharacterAiVoice.ts": characterAiVoices,
    "node:crypto": crypto, "@/lib/aiGatewayAccountGuard": {
      reserveAiGatewayAccountAttempt: async (_account:string,input:{estimatedCostMicroUsd:number}) => { reservations.push(input); events.push("reserve"); return {}; },
      commitAiGatewayAccountAttempt: async (input:{actualCostMicroUsd:number}) => { commits.push(input); events.push("commit"); }, rollbackAiGatewayAccountAttempt: async () => { events.push("rollback"); }, recordAiGatewayAccountFailure: async () => {},
    }, "./aiVideoHeygenApi.ts": { ...api, createHeygenApiClient: () => client }, "./aiMediaPendingVideo.ts": pending,
    "./aiVideoHeygenBackground.ts": {
      prepareHeygenNativeScene: async (input:types.AiVideoProviderGenerationArgs,references:Buffer[],reference?:number) => {
        const scene=Buffer.from("scene-"+(reference ? references[reference-1].toString() : input.request.inspirationImages.length ? "offscreen" : "generated"));
        nativeSceneCalls.push({reference,references:references.map(buffer=>Buffer.from(buffer)),scene});events.push("native-scene:"+(reference??"all"));return scene;
      },
      prepareHeygenAvatarImage: async (buffer:Buffer) => buffer,
      createHeygenSilenceWav: (duration:number) => Buffer.from("silence:"+duration),
    },
    "./aiMediaIdentityReferences.ts": { prepareAiMediaIdentityReferences: async (images:unknown[]) => ({ buffers: images.map((_,i)=>Buffer.from(i===1?"garden":i===0?"person2":i===2?"person1":"person3")) }) },
    "./aiMediaCharacterVoiceStorage.ts": { getAiMediaCharacterVoiceSignedUrls: async (input:{images:Array<{voiceMode?:string}>}) => { signedImages.push(input.images); return input.images.map((image,i)=>image.voiceMode==="provided"?"voice"+(i===0?2:i===2?1:3):null); } },
    "./aiMediaHeygenBilling.ts": billing,
    "./aiMediaModelCatalog.ts": catalog, "./aiVideoProviderTypes.ts": { ...types, assertAiVideoReferenceTeamProviderEgress: () => {} },
  };
  const cinematic=load<typeof Cinematic>("aiVideoHeygenCinematic.ts", {...dependencies,"./aiMediaHeygenRoute.ts":routes,"./aiMediaVideoProviderContract.ts":boundary,"./aiMediaNarrationVoices.ts":nativeNarrationVoices});
  const provider=load<typeof Provider>("aiVideoProviderHeygen.ts", {...dependencies,"./aiMediaHeygenRoute.ts":options.forceAvatarRoute ? { ...routes, usesHeygenAvatarRoute: () => true } : routes,"./aiVideoHeygenCinematic.ts":cinematic});
  return { provider, submitted, cinematicSubmitted, events, audioUploads, clonedVoices, signedImages, reservations, commits, nativeSceneCalls, imageUploads, avatarAssets };
}

test("an unrepresented selected character stops before any scene preparation, voice clone or supplier reservation", async () => {
  const h=providerHarness(),input=args();
  input.request.exactDialogue=[{speaker:"character",characterIndex:1,text:"Bonjour."}];
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),contracts.AiMediaRequestValidationError);
  assert.deepEqual(h.reservations,[]);assert.deepEqual(h.submitted,[]);
  assert.deepEqual(h.nativeSceneCalls,[]);assert.deepEqual(h.clonedVoices,[]);
});

test("an accepted but pending recording keeps its original clone and prepared scenes for durable recovery without submitting a video", async () => {
  const h = providerHarness({ voiceState: "PENDING" });
  let deferred: pending.AiVideoProviderPending | undefined;
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(args()), error => {
    assert.ok(pending.isAiVideoProviderPending(error)); deferred = error;
    assert.equal(error.task.stage, "voice_preparation"); assert.equal(error.task.videoId, "voice-preparation");
    assert.deepEqual(error.task.temporaryVoiceIds, ["cloned-voice1", "cloned-voice2"]);
    assert.equal(error.preparation?.state, "waiting"); assert.equal(error.preparation?.input.scenes.length, 2);
    assert.doesNotMatch(JSON.stringify(error.task), /script|Bonjour|https:/); return true;
  });
  await deferred!.recordAcceptance();
  assert.equal(h.submitted.length, 0); assert.equal(h.commits.length, 0); assert.equal(h.clonedVoices.length, 2);
  assert.ok(!h.events.some(event => event.startsWith("delete:") || event === "rollback"));
});

test("an explicit failed recording is terminal and cleans its resources before any video submission", async () => {
  const h = providerHarness({ voiceState: "FAILED" });
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(args()), /voice_clone_failed/);
  assert.equal(h.submitted.length, 0); assert.equal(h.commits.length, 0); assert.ok(h.events.includes("rollback"));
  assert.ok(h.events.includes("delete:cloned-voice1"));
});

test("dialogue slots animate each complete generated scene with its own voice, without a portrait overlay or separate decor", async () => {
  const h = providerHarness();
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(args()), error => {
    assert.ok(pending.isAiVideoProviderPending(error));
    assert.equal(error.task.videoId, "video-1");
    assert.deepEqual(error.task.temporaryVoiceIds, ["cloned-voice1","cloned-voice2"]);
    return true;
  });
  assert.equal(h.submitted.length, 1);
  const scenes = h.submitted[0].scenes as Array<Extract<Api.HeygenStudioScene,{type:"avatar_video"}>>;
  assert.deepEqual(scenes.map(scene => [scene.input.avatar_id, scene.input.voice_id, scene.input.script]), [
    ["avatar-scene-person1","cloned-voice1","Bonjour, je suis David."], ["avatar-scene-person2","cloned-voice2","Bonjour, je suis Kathia."],
  ]);
  assert.ok(scenes.every(scene => scene.input.remove_background === false));
  assert.ok(scenes.every(scene => scene.input.background === undefined));
  assert.deepEqual(h.nativeSceneCalls.map(call=>call.reference),[3,1]);
  assert.deepEqual(h.imageUploads,h.nativeSceneCalls.map(call=>call.scene));
  assert.deepEqual(h.avatarAssets.map(asset=>asset.asset_id),["scene-person1","scene-person2"]);
  assert.ok(!h.imageUploads.some(buffer=>["person1","person2","garden"].includes(buffer.toString())));
  assert.ok(scenes.every(scene => scene.input.motion_prompt === undefined));
  assert.ok(!h.events.includes("public-voices"));
  assert.deepEqual(h.events, ["reserve","native-scene:3","native-scene:1","ready:avatar-scene-person1","ready:avatar-scene-person2","voice-status:cloned-voice1","voice-status:cloned-voice2"]);
  assert.equal(h.commits.length,0,"the accepted ID reaches the caller before accounting");
});

const publicCatalog: characterAiVoices.AiMediaPublicCharacterVoice[] = [
  { id: "solange", name: "Solange Clear Insightful", language: "fr", gender: "female", tags: ["Young", "Clear"] },
  { id: "tanguy", name: "Tanguy Calm Informative", language: "fr", gender: "male", tags: ["Mature", "Smooth"] },
  { id: "loic", name: "Loic Upbeat Energetic", language: "fr", gender: "male", tags: ["Young", "Bright"] },
];

test("repeated turns reuse each complete native scene and avatar without generating or cloning them again", async () => {
  const h=providerHarness(),input=args();input.request.exactDialogue!.push(...structuredClone(input.request.exactDialogue!));
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),pending.isAiVideoProviderPending);
  assert.equal(h.submitted.length,1);assert.equal(h.submitted[0].scenes.length,4);
  assert.deepEqual(h.nativeSceneCalls.map(call=>call.reference),[3,1]);assert.equal(h.imageUploads.length,2);
  assert.equal(h.avatarAssets.length,2);assert.equal(h.clonedVoices.length,2);
  assert.deepEqual(h.submitted[0].scenes.map(scene=>scene.type==="avatar_video"?scene.input.avatar_id:undefined),
    ["avatar-scene-person1","avatar-scene-person2","avatar-scene-person1","avatar-scene-person2"]);
});

test("MCD regression: a male character uses a male public voice even when Solange is first", async () => {
  const h = providerHarness({ catalog: publicCatalog }), input = args();
  input.request.inspirationImages[2] = { ...input.request.inspirationImages[2], voiceMode: "ai", aiVoiceGender: "male", aiVoiceVariant: "Charon" };
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(input), pending.isAiVideoProviderPending);
  const scenes = h.submitted[0].scenes as Array<Extract<Api.HeygenStudioScene,{type:"avatar_video"}>>;
  assert.deepEqual(scenes.map(scene => scene.input.voice_id), ["tanguy", "cloned-voice2"]);
  assert.equal(h.clonedVoices.length, 1, "the other character's real voice is preserved");
});

test("AI characters keep distinct selected styles when the decor and catalog are reordered", async () => {
  const observed: string[][] = [];
  for (const reorder of [false, true]) {
    const h = providerHarness({ catalog: reorder ? [...publicCatalog].reverse() : publicCatalog }), input = args();
    input.request.inspirationImages[0] = { ...input.request.inspirationImages[0], voiceMode: "ai", aiVoiceGender: "male", aiVoiceVariant: "Puck" };
    input.request.inspirationImages[2] = { ...input.request.inspirationImages[2], voiceMode: "ai", aiVoiceGender: "male", aiVoiceVariant: "Charon" };
    if (reorder) input.request.inspirationImages = [input.request.inspirationImages[1], input.request.inspirationImages[2], input.request.inspirationImages[0]];
    await assert.rejects(h.provider.heygenAiVideoProvider.generate(input), pending.isAiVideoProviderPending);
    observed.push(h.submitted[0].scenes.map(scene => "input" in scene ? scene.input.voice_id! : ""));
    assert.equal(h.events.filter(event => event === "public-voices").length, 1, "same-gender catalog is read once per generation");
  }
  assert.deepEqual(observed, [["tanguy", "loic"], ["tanguy", "loic"]]);
});

test("offscreen AI uses its own selected voice and never changes the characters' supplied recordings", async () => {
  const h = providerHarness({ catalog: publicCatalog }), input = args();
  input.request.narrationVoice = "male"; input.request.narrationVoiceVariant = "Puck";
  input.request.exactDialogue!.splice(1, 0, { speaker: "ai_voice", text: "Bienvenue dans notre atelier." });
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(input), pending.isAiVideoProviderPending);
  const scenes = h.submitted[0].scenes;
  assert.deepEqual(scenes.map(scene => "input" in scene ? scene.input.voice_id : "voice_id" in scene ? scene.voice_id : undefined), ["cloned-voice1", "loic", "cloned-voice2"]);
});

test("automatic character dialogue renders its explicitly requested narrator between the original supplied voices", async () => {
  const h = providerHarness({ catalog: publicCatalog }), input = args();
  delete input.request.exactDialogue;
  input.request.withCharacterVoiceover = true;
  input.request.narrationVoice = "male"; input.request.narrationVoiceVariant = "Puck";
  input.plan.scenes[0].spokenTurns = [
    { reference: 3, speaker: "David", text: "Bonjour, je suis David." },
    { reference: 0, speaker: "Voix off IA", text: "Bienvenue dans notre atelier." },
    { reference: 1, speaker: "Kathia", text: "Bonjour, je suis Kathia." },
  ];
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(input), pending.isAiVideoProviderPending);
  const scenes = h.submitted[0].scenes;
  assert.deepEqual(scenes.map(scene => "input" in scene ? scene.input.voice_id : "voice_id" in scene ? scene.voice_id : undefined), ["cloned-voice1", "loic", "cloned-voice2"]);
  assert.equal(scenes[1].type, "image"); assert.equal(h.clonedVoices.length, 2);
});

test("an automatic requested narrator missing from the prepared plan cannot submit or reserve a render", async () => {
  const h = providerHarness(), input = args(); delete input.request.exactDialogue; input.request.withCharacterVoiceover = true;
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(input), /dialogue_missing/);
  assert.equal(h.submitted.length, 0); assert.equal(h.reservations.length, 0);
});

test("an unavailable selected gender stops before video submission, while legacy AI remains supported", async () => {
  const input = args(); input.request.inspirationImages[2] = { ...input.request.inspirationImages[2], voiceMode: "ai", aiVoiceGender: "male", aiVoiceVariant: "Charon" };
  const missing = providerHarness({ catalog: [publicCatalog[0]] });
  await assert.rejects(missing.provider.heygenAiVideoProvider.generate(input), /preparation_failed/);
  assert.equal(missing.submitted.length, 0); assert.ok(missing.events.includes("rollback"));
  delete input.request.inspirationImages[2].aiVoiceGender; delete input.request.inspirationImages[2].aiVoiceVariant;
  const legacy = providerHarness();
  await assert.rejects(legacy.provider.heygenAiVideoProvider.generate(input), pending.isAiVideoProviderPending);
  assert.equal((legacy.submitted[0].scenes[0] as Extract<Api.HeygenStudioScene,{type:"avatar_video"}>).input.voice_id, "ai-voice");
});

test("a generated character is animated from its complete native scene with the selected AI voice, never a public avatar", async () => {
  const h = providerHarness({ catalog: publicCatalog, forceAvatarRoute: true }), input = args();
  input.request.inspirationImages = []; delete input.request.exactDialogue;
  input.request.characterVoiceGender = "male"; input.request.characterVoiceVariant = "Puck";
  input.plan.scenes = [{ ...input.plan.scenes[0], visualBrief: "Atelier", spokenLine: "Bienvenue.", spokenTurns: undefined }];
  await assert.rejects(h.provider.heygenAiVideoProvider.generate(input), pending.isAiVideoProviderPending);
  const scene = h.submitted[0].scenes[0] as Extract<Api.HeygenStudioScene,{type:"avatar_video"}>;
  assert.equal(scene.input.avatar_id, "avatar-scene-generated"); assert.equal(scene.input.voice_id, "loic");
  assert.equal(scene.input.remove_background,false);assert.equal(scene.input.background,undefined);
  assert.deepEqual(h.avatarAssets.map(asset=>asset.asset_id),["scene-generated"]);
});

test("requested subtitles are generated by HeyGen on its complete native scene and remain absent when disabled", async () => {
  for (const withSubtitles of [false, true]) {
    const h = providerHarness(), input = args(); input.request.withSubtitles = withSubtitles;
    await assert.rejects(h.provider.heygenAiVideoProvider.generate(input), pending.isAiVideoProviderPending);
    assert.equal(h.submitted.length, 1);
    assert.deepEqual(h.submitted[0].caption, withSubtitles ? { file_format: "srt", style: "default" } : undefined);
    assert.ok(h.submitted[0].scenes.every(scene=>scene.type==="avatar_video"&&scene.input.remove_background===false&&scene.input.background===undefined));
  }
});

test("public voice discovery retains gender and style metadata and requests the documented gender filter", async () => {
  const urls: string[] = [];
  const client = api.createHeygenApiClient({ apiKey: "synthetic", fetch: async url => {
    urls.push(String(url)); return Response.json({ data: [
      { voice_id: "solange", name: "Solange", language: "fr", gender: "female", tags: ["Clear"], status: "ACTIVE" },
      { voice_id: "tanguy", name: "Tanguy", language: "fr", gender: "male", tags: ["Smooth"], description: "Calm", status: "ACTIVE" },
      { voice_id: "pending", status: "PENDING" },
    ] });
  } });
  assert.deepEqual(await client.publicVoices("fr", undefined, "male"), [
    { id: "solange", name: "Solange", language: "fr", gender: "female", tags: ["Clear"] },
    { id: "tanguy", name: "Tanguy", language: "fr", gender: "male", tags: ["Smooth"], description: "Calm" },
  ]);
  assert.match(urls[0], /language=fr&limit=50&gender=male$/);
});

test("automatic two-person turns preserve attribution; an unbound speaker never spends", () => {
  const h = providerHarness(), request = args(); delete request.request.exactDialogue;
  assert.deepEqual(h.provider.buildHeygenDialogueTurns(request).map(turn => [turn.reference,turn.text]), [[3,"David"],[1,"Kathia"]]);
  request.plan.scenes[0].spokenTurns = [{ reference: 2, speaker: "Decor", text: "Wrong decor" }];
  assert.throws(() => h.provider.buildHeygenDialogueTurns(request), /speaker_missing/);
  assert.deepEqual(h.events, []);
});

test("a definite submission rejection releases the supplier reservation and temporary voices; uncertain acceptance preserves them", async () => {
  for (const submission of ["rejected","uncertain"] as const) {
    const h = providerHarness({ submission });
    await assert.rejects(h.provider.heygenAiVideoProvider.generate(args()));
    assert.equal(h.submitted.length, 1);
    assert.equal(h.events.includes("rollback"), submission === "rejected");
    assert.equal(h.events.includes("commit"), submission === "uncertain");
    assert.equal(h.events.some(event => event.startsWith("delete:")), submission === "rejected");
  }
});

test("pending provider tasks contain only bounded private identifiers, never URLs, keys or incomplete accounting", () => {
  const valid = { provider: "heygen-direct", model: "heygen-avatar-iv", videoId: "job-1", temporaryVoiceIds: ["voice-1"], temporaryAvatarGroupIds: [], temporaryAssetIds: [], estimatedCostMicroUsd: 1_000_000 };
  assert.ok(pending.isAiMediaPendingVideo(valid));
  assert.ok(!pending.isAiMediaPendingVideo({ ...valid, videoId: "https://private.invalid?token=secret" }));
  assert.ok(!pending.isAiMediaPendingVideo({ ...valid, temporaryVoiceIds: Array(5).fill("voice") }));
  assert.ok(!pending.isAiMediaPendingVideo({ ...valid, estimatedCostMicroUsd: -1 }));
});

test("HeyGen rejected parameters retain the exact operation and field without storing request values", async () => {
  const client = api.createHeygenApiClient({ apiKey: "test-key", fetch: async () => Response.json({ error: {
    code: "invalid_parameter", param: "scenes[0].input.motion_prompt", message: "Private user speech at https://signed.invalid?token=secret"
  } }, { status: 400 }) });
  await assert.rejects(client.submitVideo({ title: "Test", resolution: "1080p", aspect_ratio: "9:16", scenes: [] }, "job"), error => {
    assert.ok(error instanceof api.HeygenApiError);
    assert.equal((error.cause as Error).message, "ai_video_heygen_request_post_videos:scenes[0].input.motion_prompt");
    assert.doesNotMatch(JSON.stringify(error) + String(error.cause), /Private user|signed.invalid|token=secret/);
    return true;
  });
});
test("HeyGen support metrics read only a bounded window and exclude unexpected payloads", async () => {
  const calls: string[] = [];
  const client = api.createHeygenApiClient({ apiKey: "test-key", fetch: async (url, options) => {
    calls.push(String(url)); assert.equal(options!.method, "GET");
    return Response.json({ data: [
      { endpoint: "/v3/videos", total: 2, failed: 2, failed_4xx: 2, failed_5xx: 0, prompt: "private" },
      { endpoint: "https://private.invalid?secret=value", total: 2, failed: 2, failed_4xx: 2, failed_5xx: 0 },
      { endpoint: "/v3/avatars", total: -1, failed: 0, failed_4xx: 0, failed_5xx: 0 }
    ] });
  } });
  assert.deepEqual(await client.errorMetrics(100, 200), [{ endpoint: "/v3/videos", total: 2, failed: 2, failed4xx: 2, failed5xx: 0 }]);
  assert.equal(calls.length, 1);
  await assert.rejects(client.errorMetrics(100, 5000), /diagnostic_window_invalid/);
  assert.equal(calls.length, 1);
});

 test("photo avatar training completes before any video is submitted; only read-only polls repeat",async()=>{
  const methods:string[]=[];let sleeps=0;const states=["processing","processing","completed"];
  const client=api.createHeygenApiClient({apiKey:"synthetic",sleep:async <T,>(_ms?:number,value?:T)=>{sleeps++;return value as T;},fetch:async(url,options)=>{methods.push(options?.method||"GET");assert.equal(String(url),"https://api.heygen.com/v3/avatars/looks/look-1");return Response.json({data:{id:"look-1",status:states.shift()}});}});
  await client.waitForAvatar("look-1");assert.deepEqual(methods,["GET","GET","GET"]);assert.equal(sleeps,2);
 });
 test("failed or mismatched avatar preparation stops before a billable video without exposing upstream text",async()=>{
  for(const data of [{id:"look-1",status:"failed",error:"secret"},{id:"another-look",status:"completed"}]){
   let calls=0;const client=api.createHeygenApiClient({apiKey:"synthetic",fetch:async()=>{calls++;return Response.json({data});}});
   await assert.rejects(client.waitForAvatar("look-1"),error=>{assert.doesNotMatch(String(error),/secret/);return true;});assert.equal(calls,1);
  }
 });
 test("automatic multi-plan dialogue uses the real Studio fifty-scene limit rather than the exact-editor twelve-turn cap",()=>{
  const h=providerHarness(),input=args();delete input.request.exactDialogue;
  input.plan.scenes=Array.from({length:2},()=>({...input.plan.scenes[0],spokenTurns:Array.from({length:7},(_,i)=>({reference:i%2?1:3,speaker:"Assigned",text:"Bonjour."}))}));
  assert.equal(h.provider.buildHeygenDialogueTurns(input).length,14);
 });

test("external voiceover sends both original portraits and decor to cinematic reference video",async()=>{
 const h=providerHarness(),input=args();delete input.request.exactDialogue;
 input.request.teamVideoSpeechMode="voiceover";input.request.withNarration=false;
 await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),error=>{
  assert.ok(pending.isAiVideoProviderPending(error));assert.equal(error.task.temporaryVoiceIds.length,0);
  assert.equal(error.task.model,"heygen-video-1");assert.equal(error.task.temporaryAssetIds.length,3);return true;
 });
 assert.equal(h.submitted.length,0);assert.equal(h.cinematicSubmitted.length,1);
 const submitted=h.cinematicSubmitted[0];assert.equal(submitted.mode,"reference_to_video");
 assert.deepEqual(submitted.reference_images,[{type:"asset_id",asset_id:"person2"},{type:"asset_id",asset_id:"garden"},{type:"asset_id",asset_id:"person1"}]);
 assert.equal(h.audioUploads.length,0);assert.equal(h.clonedVoices.length,0);assert.equal(h.signedImages.length,0);
 assert.ok(!h.events.includes("public-voices")&&!h.events.includes("background"));
});

test("three offscreen portraits keep their original references without avatar or silence assets",async()=>{
 const h=providerHarness(),input=args();delete input.request.exactDialogue;
 input.request.teamVideoSpeechMode="voiceover";input.request.withNarration=false;
 input.request.inspirationImages.push({role:"character",characterIndex:3,voiceMode:"provided",data:"A".repeat(64),mimeType:"image/png"});
 await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),error=>{
  assert.ok(pending.isAiVideoProviderPending(error));assert.ok(pending.isAiMediaPendingVideo(error.task));
  assert.equal(error.task.temporaryAvatarGroupIds.length,0);assert.equal(error.task.temporaryAssetIds.length,4);return true;
 });
 assert.equal(h.submitted.length,0);assert.equal(h.cinematicSubmitted.length,1);assert.equal(h.audioUploads.length,0);assert.equal(h.clonedVoices.length,0);
});

test("a silent exact-dialogue tail keeps both portraits visible instead of requiring an invented speaker",async()=>{
 const h=providerHarness(),input=args();delete input.request.exactDialogue;
 input.plan.scenes.push({...input.plan.scenes[0],spokenLine:"",spokenTurns:[]});
 await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),pending.isAiVideoProviderPending);
 const scenes=h.submitted[0].scenes;
 assert.equal(scenes.length,4);assert.equal(h.audioUploads.length,1);assert.equal(h.clonedVoices.length,2);
 assert.ok(scenes.slice(0,2).every(scene=>scene.type==="avatar_video"&&typeof scene.input.script==="string"));
 assert.ok(scenes.slice(2).every(scene=>scene.type==="avatar_video"&&scene.input.audio_asset_id==="silence"&&scene.input.script===undefined));
});

test("an exact offscreen AI turn remains separate from the two real speakers without creating another person",async()=>{
 const h=providerHarness(),input=args();input.request.exactDialogue!.splice(1,0,{speaker:"ai_voice",text:"Le jardin vous attend."});
 await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),pending.isAiVideoProviderPending);
 const scenes=h.submitted[0].scenes;
 assert.equal(scenes.length,3);assert.equal(scenes[1].type,"image");
 if(scenes[1].type==="image"){assert.equal(scenes[1].source.asset_id,"scene-offscreen");assert.equal(scenes[1].script,"Le jardin vous attend.");assert.equal(scenes[1].voice_id,"ai-voice");}
 assert.deepEqual(scenes.filter(scene=>scene.type==="avatar_video").map(scene=>scene.input.voice_id),["cloned-voice1","cloned-voice2"]);
 assert.equal(h.audioUploads.length,0);assert.equal(h.clonedVoices.length,2);
});

test("voiceover without a portrait generates a native moving scene instead of a still image or public avatar",async()=>{
 const h=providerHarness(),input=args();delete input.request.exactDialogue;
 input.request.teamVideoSpeechMode="voiceover";input.request.withNarration=false;input.request.inspirationImages=[];
 await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),pending.isAiVideoProviderPending);
 assert.equal(h.submitted.length,0);assert.equal(h.cinematicSubmitted.length,1);
 assert.equal(h.cinematicSubmitted[0].mode,"text_to_video");assert.equal(h.cinematicSubmitted[0].resolution,"768p");
 assert.equal(h.cinematicSubmitted[0].aspect_ratio,"9:16");assert.ok(!h.events.includes("background"));
 assert.equal(h.audioUploads.length,0);assert.equal(h.clonedVoices.length,0);assert.ok(!h.events.includes("public-voices"));
});

test("supplier reservation uses the actual prepared Auto words instead of the selected eight seconds",async()=>{
 const h=providerHarness(),input=args();delete input.request.exactDialogue;
 input.request.durationSeconds=8;input.request.videoResolution="1080p";
 input.request.inspirationImages=[input.request.inspirationImages[2]];
 const text="Bonjour à tous. ".repeat(50);input.plan.scenes[0].spokenTurns=[{reference:1,speaker:"David",text}];
 let accepted: pending.AiVideoProviderPending | undefined;
 await assert.rejects(h.provider.heygenAiVideoProvider.generate(input),error=>{
  assert.ok(pending.isAiVideoProviderPending(error));accepted=error;assert.equal(error.task.estimatedCostMicroUsd,12_160_000);return true;
 });
 assert.equal(h.reservations[0].estimatedCostMicroUsd,12_160_000);assert.equal(h.commits.length,0,"accepted ID is exposed before supplier accounting awaits");
 await accepted!.recordAcceptance();assert.equal(h.commits[0].actualCostMicroUsd,12_160_000);
 assert.equal(h.submitted.length,1);const scene=h.submitted[0].scenes[0];assert.equal(scene.type,"avatar_video");
 if(scene.type==="avatar_video")assert.equal(scene.input.script,text);
});

test("invalid temporary identifiers stop before a paid render instead of failing while constructing its pending task",async()=>{
 const h=providerHarness({invalidTemporaryIds:true});
 await assert.rejects(h.provider.heygenAiVideoProvider.generate(args()));
 assert.equal(h.submitted.length,0);assert.ok(h.events.includes("rollback"));assert.equal(h.commits.length,0);
});

test("the bounded supplier estimate supports long accepted speech and rejects only malformed monetary values",()=>{
 const base={provider:"heygen-direct",model:"heygen-avatar-iv",videoId:"video-1",temporaryVoiceIds:[],temporaryAvatarGroupIds:[],temporaryAssetIds:[]};
 assert.ok(pending.isAiMediaPendingVideo({...base,estimatedCostMicroUsd:400_000_000}));
 for(const cost of [-1,Infinity,NaN,400_000_001])assert.ok(!pending.isAiMediaPendingVideo({...base,estimatedCostMicroUsd:cost}));
});
