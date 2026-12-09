import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import { normalizeAiMediaGenerationRequest } from "../../lib/aiMediaGenerationContracts.ts";
import { buildAiMediaDirectVideoPlan } from "../../lib/aiMediaDirectVideoPipeline.ts";
import { buildAiMediaVideoProviderContract, hashAiMediaCanonicalPrompt } from "../../lib/aiMediaVideoProviderContract.ts";
import { getAiMediaVideoFinalCropBounds, buildAiMediaVideoCharacterFramingDirection } from "../../lib/aiMediaVideoCharacterFraming.ts";
import type { AiVideoProviderGenerationArgs } from "../../lib/aiVideoProviderTypes.ts";
import type { AiMediaVideoEngine } from "../../lib/aiMediaModelCatalog.ts";
import { getAiMediaVideoModel, getAiMediaVideoNativeAudio, getAiMediaVideoSupplierRate, AI_MEDIA_MAX_VIDEO_CREDITS_PER_SECOND } from "../../lib/aiMediaModelCatalog.ts";
import { quoteAiMediaCredits, estimateAiMediaVideoSupplierCostMicroUsd } from "../../lib/aiMediaCreditsPricing.ts";
import { getMediaVideoEngineQualityChoices } from "../../lib/aiMediaVideoClientOptions.ts";

const fail = () => assert.fail("Framing tests must never call a supplier or charge credits");
const load = runtimeModules({
  ai: { createDownload: () => fail, experimental_generateVideo: fail },
  "@/lib/aiGatewayAccountGuard": { reserveAiGatewayAccountAttempt: fail, commitAiGatewayAccountAttempt: fail, rollbackAiGatewayAccountAttempt: fail },
  "./aiMediaVideoTemporaryImages.ts": { createAiMediaVideoTemporaryImageStore: fail },
  "@/lib/supabaseAdmin": { supabaseAdmin: {} },
});
type GatewayRuntime = Pick<typeof import("../../lib/aiVideoProviderGateway.ts"), "buildGatewayAiVideoRequest">;
type GatewayRequest = ReturnType<GatewayRuntime["buildGatewayAiVideoRequest"]>;
const gateway = load<GatewayRuntime>("lib/aiVideoProviderGateway.ts");
const kling = load<{ buildKlingAiVideoRequest(args: AiVideoProviderGenerationArgs, index: number, images: string[], voices: null[]): { contents: { type: string; text?: string }[]; settings: { aspect_ratio: string } } }>("lib/aiVideoProviderKling.ts");

function argsFor(engine: AiMediaVideoEngine, format = "square", brief = "Dans le jardin, notre professionnelle présente une fleur."): AiVideoProviderGenerationArgs {
  const request = normalizeAiMediaGenerationRequest({ requestId: "framing-runtime-test", source: "studio", operation: "generate",
    creationMode: "free", kind: "video", videoEngine: engine, videoResolution: "720p", format, durationSeconds: 8,
    freePrompt: brief, withNarration: false, spokenScript: "", identityConsent: true,
    identityReferenceSetId: "11111111-1111-4111-8111-111111111111",
    inspirationImages: [{ role: "character", usage: "required", characterIndex: 1, mimeType: "image/png", data: "A".repeat(88) }],
  });
  const plan = buildAiMediaDirectVideoPlan(request), canonicalPrompt = request.freePrompt!;
  return { accountId: "synthetic-account", request, plan, directVideo: true, canonicalPrompt, creativeBrief:"",brandColors:[],profession:"",
    canonicalPromptSha256: hashAiMediaCanonicalPrompt(canonicalPrompt),
    providerContract: buildAiMediaVideoProviderContract({ request, durationSeconds: 8, brandColors: [] }),
  };
}
const prompt = (wire: GatewayRequest): string => typeof wire.prompt === "string" ? wire.prompt : wire.prompt.text;

test("the actual Gateway request stages reference people inside the scene while preserving the original brief and image bytes", () => {
  for (const engine of ["veo", "veo-lite", "grok", "grok-lite", "wan27"] as const) {
    const args = argsFor(engine), before = structuredClone(args.request);
    const wire = gateway.buildGatewayAiVideoRequest(args), sent = prompt(wire);
    assert.ok(sent.startsWith(args.request.freePrompt!), engine);
    assert.match(sent, /Integrate referenced people natively into the scene/);
    assert.match(sent, /coherent scale, perspective, light, shadows and occlusion/);
    assert.match(sent, /never a pasted card or floating cut-out/);
    assert.match(sent, /torso continue beyond the final frame or behind a plausible scene occluder/);
    assert.deepEqual(args.request, before);
    if (engine === "wan27") {
      const media=wire.providerOptions?.alibaba?.media;
      assert.ok(Array.isArray(media));
      const first=media[0];assert.ok(first && typeof first === "object" && !Array.isArray(first));
      assert.equal(first.url,"data:image/png;base64,"+before.inspirationImages[0].data);
    } else {
      assert.ok(typeof wire.prompt !== "string");
      assert.deepEqual(wire.prompt.image, Buffer.from(before.inspirationImages[0].data, "base64"));
    }
  }
});

test("Veo's transmitted square composition protects the central area actually retained from its 16:9 output", () => {
  for (const engine of ["veo", "veo-lite"] as const) {
    const args = argsFor(engine), wire = gateway.buildGatewayAiVideoRequest(args);
    assert.equal(wire.aspectRatio, "16:9");
    assert.match(prompt(wire), /FINAL 1:1 CROP from native 16:9.*x=22–78%, y=0–100%/);
    // Independent geometry of the production fill/crop: 1280x720 -> 720x720.
    const retained = { left: (1280 - 720) / 2 / 1280, right: (1280 + 720) / 2 / 1280 };
    const bounds = getAiMediaVideoFinalCropBounds(args.request);
    assert.equal(bounds.left, retained.left); assert.equal(bounds.right, retained.right);
    assert.ok(0.22 > bounds.left && 0.78 < bounds.right);
  }
});

test("Google portrait safe coordinates follow the production 16%-anchored vertical crop, rather than a centred crop", () => {
  const args = argsFor("veo", "portrait"), wire = gateway.buildGatewayAiVideoRequest(args);
  assert.equal(wire.aspectRatio, "9:16");
  assert.match(prompt(wire), /FINAL 4:5 CROP from native 9:16.*x=0–100%, y=5–75%/);
  const bounds = getAiMediaVideoFinalCropBounds(args.request);
  const scaledHeight = 1280 * (1080 / 720), cropTop = (scaledHeight - 1350) * 0.16;
  assert.equal(bounds.top, cropTop / scaledHeight);
  assert.equal(bounds.bottom, (cropTop + 1350) / scaledHeight);
  assert.notEqual(bounds.top, (1 - 1350 / scaledHeight) / 2);
});

test("Kling Omni and Flash receive native scene integration plus the correct 1:1-to-4:5 safe width", () => {
  for (const engine of ["kling", "kling-flash"] as const) {
    const args = argsFor(engine, "portrait"), before = structuredClone(args.request);
    const wire = kling.buildKlingAiVideoRequest(args, 0, ["https://provider-input.invalid/portrait.png"], [null]);
    const sent = wire.contents.find(content => content.type === "prompt")!.text!;
    assert.equal(wire.settings.aspect_ratio, "1:1");
    assert.match(sent, /never a pasted card or floating cut-out/);
    assert.match(sent, /FINAL 4:5 CROP from native 1:1.*x=10–90%, y=0–100%/);
    assert.deepEqual(args.request, before);
    assert.deepEqual(wire.contents.filter(content => content.type === "refer_image"), [{ type: "refer_image", url: "https://provider-input.invalid/portrait.png", id: "image_1" }]);
  }
});

test("an explicit close-up or full-body instruction stays verbatim and is never replaced with an imposed shot", () => {
  for (const brief of ["Gros plan du visage, sans montrer les jambes.", "Personnage en pied dans son jardin, montre les pieds.", "Cadrage volontairement coupé à gauche."]) {
    const args = argsFor("grok", "story", brief), sent = prompt(gateway.buildGatewayAiVideoRequest(args));
    assert.ok(sent.startsWith(brief));
    assert.match(sent, /Follow explicit user framing/);
    assert.match(sent, /Do not force a full-body shot/);
    assert.doesNotMatch(sent, /always.*full.body|must.*full.body|mandatory.*medium/i);
  }
});

test("a product-only request does not acquire invented people, and matching native/final canvases get no false crop warning", () => {
  const args = argsFor("grok", "story");
  args.request.inspirationImages[0].role = "product";
  const instruction = buildAiMediaVideoCharacterFramingDirection(args.request);
  assert.equal(instruction, "");
  const bounds = getAiMediaVideoFinalCropBounds(args.request);
  assert.deepEqual([bounds.left, bounds.top, bounds.right, bounds.bottom], [0, 0, 1, 1]);
});

function nativeArgs(args: AiVideoProviderGenerationArgs) {
  args.nativeStudioComposition = true;
  args.providerContract = buildAiMediaVideoProviderContract({ request: args.request, durationSeconds: 8, brandColors: [], nativeStudioComposition: true });
  return args;
}

test("the actual native Free request contains the selected display copy once, preserves its position, and asks the supplier for music and subtitles", () => {
  const args=argsFor("grok","story","Dans le jardin, afficher « La clé de votre jardin 🌿 » sur la scène.");
  Object.assign(args.request,{withText:true,textMode:"exact",exactText:"La clé de votre jardin 🌿",videoTextPosition:"top",withMusic:true,withSubtitles:true});
  nativeArgs(args);
  const before=structuredClone(args.request),sent=prompt(gateway.buildGatewayAiVideoRequest(args));
  assert.equal(sent.split(args.request.exactText!).length,2);
  assert.match(sent,/VISIBLE TEXT.*top, readable/);
  assert.match(sent,/MUSIC: generate instrumental music natively below speech/);
  assert.match(sent,/Subtitles: enabled, faithful to speech/);
  assert.doesNotMatch(sent,/overlay is added|added separately|local.*compos|no generated music/);
  assert.deepEqual(args.request,before);
});

test("the actual native Guided request retains the prepared shot and subject while delivering texts and official-logo instructions to the supplier", () => {
  const args=argsFor("veo","square");
  Object.assign(args.request,{creationMode:"guided",idea:"Une fleuriste dans son jardin",aiInstruction:"Afficher « Bonjour été » pendant la présentation.",
    withText:true,textMode:"exact",exactText:"Bonjour été",videoTextPosition:"center",withMusic:false,withSubtitles:false});
  args.directVideo=false;
  args.plan.scenes[0].visualBrief="La fleuriste montre un bouquet sous une lumière douce.";
  args.officialLogo=Buffer.from("synthetic-official-logo-buffer");
  nativeArgs(args);
  const before=structuredClone(args.request),sent=prompt(gateway.buildGatewayAiVideoRequest(args));
  assert.ok(sent.includes(args.request.idea));assert.ok(sent.includes(args.plan.scenes[0].visualBrief));
  assert.equal(sent.split("Bonjour été").length,2);
  assert.match(sent,/VISIBLE TEXT.*center, readable/);
  assert.match(sent,/OFFICIAL LOGO:.*official logo, not a person\/product/);
  assert.match(sent,/Integrate it natively once/);
  assert.match(sent,/MUSIC OFF/);assert.match(sent,/Subtitles: disabled/);
  assert.doesNotMatch(sent,/overlays are added|added separately|local.*compos|no visual text/i);
  assert.deepEqual(args.request,before);
});

test("a prepared native scene is animated without generating a second title/logo or restaging its people", () => {
  const args=nativeArgs(argsFor("grok","story"));args.nativeScenePrepared=true;args.directVideo=false;
  Object.assign(args.request,{withText:true,textMode:"exact",exactText:"Titre déjà dans la scène"});
  const sent=prompt(gateway.buildGatewayAiVideoRequest(args));
  assert.match(sent,/PREPARED FIRST FRAME: preserve its complete native scene/);
  assert.match(sent,/without adding another title, logo, person or visual overlay/);
  assert.doesNotMatch(sent,/VISIBLE TEXT \(|identity guide|CHARACTER STAGING/);
});

test("preparing one native scene does not lose the original person's selected AI voice or pretend their old portrait is an additional file",()=>{
  const args=nativeArgs(argsFor("grok","story"));args.nativeScenePrepared=true;args.directVideo=false;
  args.nativeCharacterVoiceDirection="CHARACTER AI VOICES: Character 1/Image 3: female, warm, gentle and welcoming";
  args.request.inspirationImages=[{role:"inspiration",usage:"required",mimeType:"image/png",data:"A".repeat(88)}];
  nativeArgs(args);
  const wire=gateway.buildGatewayAiVideoRequest(args),sent=prompt(wire);
  assert.match(sent,/original character slots, not additional image files/);
  assert.match(sent,/Character 1: female, warm, gentle and welcoming/);
  assert.doesNotMatch(sent,/Image 3/);
  assert.ok(typeof wire.prompt !== "string");
  assert.ok(Buffer.isBuffer(wire.prompt.image));
  assert.equal(wire.inputReferences,undefined);
});

test("a prepared Free group keeps native automatic narration, captions and music with directVideo false and no legacy narration lines",()=>{
  const args=argsFor("veo-lite","story");
  Object.assign(args.request,{identityMode:"reference_team",identityConsent:true,teamVideoMode:"cinematic",teamVideoProviderConsent:"veo-lite",
    withNarration:true,narrationVoiceMode:"ai",withMusic:true,withSubtitles:true,spokenScript:undefined,
    inspirationImages:[{role:"inspiration",usage:"required",mimeType:"image/png",data:"A".repeat(88)}]});
  args.nativeStudioComposition=true;args.nativeScenePrepared=true;args.directVideo=false;
  args.identityTeamPrecomposed=true;args.identityTeamMemberCount=2;args.identityTeamProviderEgressConsent="veo-lite";
  args.providerContract=buildAiMediaVideoProviderContract({request:args.request,durationSeconds:8,brandColors:[],nativeStudioComposition:true,identityTeamPrecomposed:true,identityTeamMemberCount:2});
  assert.equal(args.nativeNarrationLines,undefined);
  const wire=gateway.buildGatewayAiVideoRequest(args),sent=prompt(wire);
  assert.equal(wire.generateAudio,true);
  assert.match(sent,/Create natural off-screen narration/);assert.match(sent,/Subtitles: enabled, faithful to speech/);
  assert.match(sent,/MUSIC: generate suitable instrumental music natively/);
  assert.match(sent,/PREPARED FIRST FRAME/);
  assert.doesNotMatch(sent,/narration_sha256|caption.*local|added separately/);
});

test("the native finishing policy has a distinct integrity hash while legacy/Agent contracts keep their historical rules",()=>{
  const args=argsFor("grok","story");Object.assign(args.request,{withMusic:true,withText:true,textMode:"exact",exactText:"Copie contrôlée"});
  const legacy=buildAiMediaVideoProviderContract({request:args.request,durationSeconds:8,brandColors:[]});
  const native=buildAiMediaVideoProviderContract({request:args.request,durationSeconds:8,brandColors:[],nativeStudioComposition:true});
  assert.match(legacy.parameters,/music=separate/);assert.doesNotMatch(legacy.parameters,/finishing=native/);
  assert.match(native.parameters,/music=native/);assert.match(native.parameters,/finishing=native;text=exact\/native/);
  assert.notEqual(native.sha256,legacy.sha256);
  const changed=buildAiMediaVideoProviderContract({request:{...args.request,exactText:"Autre copie"},durationSeconds:8,brandColors:[],nativeStudioComposition:true});
  assert.notEqual(changed.sha256,native.sha256);
});

test("the maximum current brief and exact display copy retain all code points inside Grok's existing wire ceiling",()=>{
  const brief="Le professionnel avance dans son jardin. ".repeat(20).slice(0,500);
  const args=argsFor("grok","story",brief),text="Une copie précise pour notre équipe. ".repeat(20).slice(0,600);
  Object.assign(args.request,{withText:true,textMode:"exact",exactText:text});nativeArgs(args);
  const sent=prompt(gateway.buildGatewayAiVideoRequest(args));
  assert.ok(sent.startsWith(brief));assert.ok(sent.length<=3200);
  assert.equal(sent.split(text).length,2);
  assert.match(sent,/pasted card|pasted cards/);
  assert.match(sent,/MUSIC OFF/);
});

test("music-only and guided narration select the same Veo audio price in the displayed choice, quote, supplier reservation and transmitted request",()=>{
  for(const engine of ["veo","veo-lite"] as const)for(const creationMode of ["free","guided"] as const)for(const mode of ["music","narration","silent"] as const){
    const args=nativeArgs(argsFor(engine,"story"));
    Object.assign(args.request,{source:"studio",creationMode,withMusic:mode==="music",withNarration:mode==="narration",teamVideoSpeechMode:"voiceover",spokenScript:mode==="narration"?undefined:""});
    nativeArgs(args);
    const input={...args.request,inspirationImagesCount:0},quote=quoteAiMediaCredits(input),model=getAiMediaVideoModel(engine),audible=mode!=="silent";
    const choice=getMediaVideoEngineQualityChoices(false,input).find(choice=>choice.engine===engine&&choice.resolution==="720p")!;
    const expectedRate=audible?model.creditsByResolution["720p"]!:model.silentCreditsByResolution!["720p"];
    assert.equal(choice.creditsPerSecond,expectedRate);
    assert.ok(choice.creditsPerSecond<=AI_MEDIA_MAX_VIDEO_CREDITS_PER_SECOND);
    assert.equal(quote.breakdown.find(item=>item.key==="video")!.credits,8*choice.creditsPerSecond);
    assert.ok(!quote.breakdown.some(item=>item.key==="narration"),"Native speech cannot be billed as an extra separate TTS");
    assert.equal(estimateAiMediaVideoSupplierCostMicroUsd(input),Math.ceil(8*getAiMediaVideoSupplierRate(engine,"720p",input)*1_000_000));
    assert.equal(gateway.buildGatewayAiVideoRequest(args).generateAudio,audible);
  }
});

test("the audio pricing change leaves non-Studio and incomplete historical quote policies intact",()=>{
  for(const engine of ["veo","veo-lite"] as const){
    const legacy={kind:"video",source:"booster",creationMode:"guided",videoEngine:engine,durationSeconds:8,withNarration:true,withMusic:true,teamVideoSpeechMode:"voiceover",spokenScript:""};
    assert.equal(getAiMediaVideoNativeAudio(engine,legacy),false);
    const before=quoteAiMediaCredits(legacy);
    assert.equal(before.breakdown.find(item=>item.key==="narration")!.credits,2);
    assert.equal(getAiMediaVideoNativeAudio(engine,{}),true);
    assert.equal(getAiMediaVideoNativeAudio(engine,{...legacy,source:undefined}),false);
  }
});
