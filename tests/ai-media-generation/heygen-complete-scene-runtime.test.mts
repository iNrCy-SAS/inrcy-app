import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import { normalizeAiMediaGenerationRequest } from "../../lib/aiMediaGenerationContracts.ts";
import { buildAiMediaVideoProviderContract } from "../../lib/aiMediaVideoProviderContract.ts";
import type { AiVideoProviderGenerationArgs } from "../../lib/aiVideoProviderTypes.ts";
import type * as Scene from "../../lib/aiVideoHeygenScene.ts";
import type { generateAiMediaImage } from "../../lib/aiMediaGateway.ts";

type ImageInput = Parameters<typeof generateAiMediaImage>[0];
function args(): AiVideoProviderGenerationArgs {
  const request = normalizeAiMediaGenerationRequest({ requestId:"offline-heygen-scene",source:"studio",operation:"generate",kind:"video",
    creationMode:"free",freePrompt:"La personne présente son métier dans son jardin, en plan taille. Afficher « Offre été : 29 € ».",
    format:"story",durationSeconds:8,videoEngine:"heygen-avatar",videoResolution:"720p",teamVideoSpeechMode:"characters",
    identityMode:"reference_team",identityConsent:true,teamVideoProviderConsent:"heygen-avatar",withText:true,textMode:"exact",exactText:"Offre été : 29 €",videoTextPosition:"top",
    inspirationImages:[{role:"character",usage:"required",characterIndex:2,data:"A".repeat(64),mimeType:"image/png"},
      {role:"environment",usage:"required",data:"B".repeat(64),mimeType:"image/png"},
      {role:"character",usage:"required",characterIndex:1,data:"C".repeat(64),mimeType:"image/png"},
      {role:"product",usage:"required",data:"D".repeat(64),mimeType:"image/png"}],
  });
  return {accountId:"account-1",jobId:"job-1",request,plan:{headline:"Offre été : 29 €",subline:"",cta:"",companyName:"Atelier",
    scenes:[{eyebrow:"",title:"",body:"",spokenLine:"Une parole privée, à ne pas afficher.",spokenReply:"",visualBrief:"Lumière naturelle, jardin et outil exacts.",layout:"hero"}]},
    canonicalPrompt:"offline-canonical",canonicalPromptSha256:"a".repeat(64),
    providerContract:buildAiMediaVideoProviderContract({request,durationSeconds:8,brandColors:[],globalMediaConstraints:"Respecter le jardin réel. Aucun uniforme inventé."}),
    creativeBrief:request.freePrompt || "",brandColors:["#123456"],profession:"artisan",officialLogo:Buffer.from("official-logo"),nativeHeygenVisualComposition:true};
}
async function harness() {
  const calls:ImageInput[]=[];
  const pixels=await sharp({create:{width:432,height:768,channels:3,background:"#228844"}}).png().toBuffer();
  const load=runtimeModules({"@/lib/aiMediaGateway":{generateAiMediaImage:async(input:ImageInput)=>{calls.push(input);return {buffer:pixels};}}});
  const runtime=load<typeof Scene>("lib/aiVideoHeygenScene.ts");
  return {runtime,calls,pixels};
}

test("the actual background image request excludes every original portrait while retaining decor product logo and exact copy",async()=>{
  const h=await harness(),input=args(),before=structuredClone(input.request);
  const references=["person-2","garden","person-1","product"].map(value=>Buffer.from(value));
  const result=await h.runtime.prepareHeygenSceneBackground(input,references,3);
  assert.equal(h.calls.length,1);const call=h.calls[0];
  assert.deepEqual(call.identityReferences,[references[1],references[3]]);
  assert.deepEqual(call.referenceRoles,[{role:"environment",usage:"required",characterIndex:undefined},{role:"product",usage:"required",characterIndex:undefined}]);
  assert.equal(call.identityMode,"auto");
  for(const reference of call.identityReferences || [])for(const portrait of [references[0],references[2]])assert.equal(reference.equals(portrait),false);
  assert.equal(call.officialLogo,input.officialLogo);assert.equal(call.imageEngine,"flux");assert.equal(call.format,"story");
  assert.match(call.prompt,/EMPTY LOCATION background/);assert.match(call.prompt,/No people, faces, silhouettes/);
  assert.match(call.prompt,/original presenter photo is sent separately to HeyGen and must never be recreated/);
  assert.doesNotMatch(call.prompt,/Image \d+: character|Preserve this person's exact face|only visible presenter/);
  assert.match(call.prompt,/open foreground/);assert.match(call.prompt,/photo natively/);
  assert.match(call.prompt,/contact shadows and occlusion/);assert.match(call.prompt,/Respecter le jardin réel\. Aucun uniforme inventé\./);
  assert.match(call.prompt,/Place it legibly even over a busy decor/);assert.match(call.prompt,/preserving its exact lettering, colours, proportions/);
  assert.equal(call.prompt.match(/Offre été : 29 €/g)?.length,1);assert.match(call.prompt,/at the top with safe margins/);
  assert.doesNotMatch(call.prompt,/Une parole privée/);assert.deepEqual(input.request,before);
  const metadata=await sharp(result).metadata();assert.equal(metadata.width,720);assert.equal(metadata.height,1280);assert.equal(metadata.format,"png");
});

test("both speakers keep the same non-character references and only their selected shot directions and copy vary",async()=>{
  const h=await harness(),input=args(),references=["person-2","garden","person-1","product"].map(value=>Buffer.from(value));
  input.plan.scenes[0].spokenTurns=[{reference:1,speaker:"David",text:"Une parole privée."}];
  input.plan.scenes[0].title="Bienvenue";input.plan.scenes[0].visualBrief="Lumière venant de droite.";
  input.plan.scenes.push({...input.plan.scenes[0],title:"Contactez-nous",visualBrief:"Contre-jour à gauche.",spokenTurns:[{reference:3,speaker:"Kathia",text:"Une autre parole privée."}]});
  input.request.textMode="ai";
  const before=structuredClone(input.request);
  await h.runtime.prepareHeygenSceneBackground(input,references,1);await h.runtime.prepareHeygenSceneBackground(input,references,3);
  for(const call of h.calls){
    assert.deepEqual(call.identityReferences,[references[1],references[3]]);
    assert.equal(call.referenceRoles?.some(image=>image.role==="character"),false);assert.equal(call.identityMode,"auto");
    assert.doesNotMatch(call.prompt,/Une parole privée|Une autre parole privée/);
  }
  assert.match(h.calls[0].prompt,/Lumière venant de droite/);assert.doesNotMatch(h.calls[0].prompt,/Contre-jour à gauche/);
  assert.match(h.calls[1].prompt,/Contre-jour à gauche/);assert.doesNotMatch(h.calls[1].prompt,/Lumière venant de droite/);
  assert.equal(h.calls[0].prompt.split("Bienvenue").length-1,1);assert.equal(h.calls[1].prompt.split("Contactez-nous").length-1,1);
  assert.deepEqual(input.request,before);
});

test("guided native scenes retain complete subject directions style and selected layout copy without rendering speech",async()=>{
  const h=await harness(),input=args();input.request.creationMode="guided";input.request.freePrompt="";input.request.idea="Notre artisan rénove une cuisine pour un client.";
  input.request.aiInstruction="Style aquarelle, plan rapproché, cuisine réelle préservée.";input.request.visualStyle="dynamic";input.request.imageStyle="illustration";
  input.request.textMode="ai";input.plan.headline="Notre savoir-faire";input.plan.subline="Une cuisine rénovée";input.plan.cta="Contactez-nous";
  const prompt=h.runtime.buildHeygenSceneBackgroundPrompt(input,3);
  assert.match(prompt,/Notre artisan rénove une cuisine pour un client/);assert.match(prompt,/Style aquarelle, plan rapproché, cuisine réelle préservée/);
  assert.match(prompt,/rendering=illustration/);assert.match(prompt,/style=dynamic/);
  for(const copy of [input.plan.headline,input.plan.subline,input.plan.cta])assert.equal(prompt.split(copy).length-1,1);
  assert.doesNotMatch(prompt,/Une parole privée/);
  input.plan.scenes[0].eyebrow="Notre atelier";input.plan.scenes[0].title="Cuisine rénovée";input.plan.scenes[0].body="Des finitions soignées.";
  const scenePrompt=h.runtime.buildHeygenSceneBackgroundPrompt(input,3);
  for(const copy of ["Notre atelier","Cuisine rénovée","Des finitions soignées."])assert.equal(scenePrompt.split(copy).length-1,1);
  assert.doesNotMatch(scenePrompt,/Notre savoir-faire|Une cuisine rénovée|Contactez-nous/,"the existing shot copy is retained without inventing a second headline");
});

test("a cancellation submits no new image request and retains all original references",async()=>{
  const h=await harness(),input=args(),before=structuredClone(input.request);input.signal=AbortSignal.abort();
  await assert.rejects(h.runtime.prepareHeygenSceneBackground(input,[Buffer.from("a"),Buffer.from("b"),Buffer.from("c"),Buffer.from("d")],3));
  assert.equal(h.calls.length,0);assert.deepEqual(input.request,before);
});

test("turning Texts off keeps its saved copy but never sends it as visible scene copy",async()=>{
  const h=await harness(),input=args();input.request.withText=false;input.request.freePrompt="Un artisan dans le jardin.";
  const before=input.request.exactText;const prompt=h.runtime.buildHeygenSceneBackgroundPrompt(input,3);
  assert.equal(input.request.exactText,before);assert.doesNotMatch(prompt,/Offre été : 29 €|VISIBLE COPY, ONCE ONLY/);
  input.request.textMode="ai";assert.doesNotMatch(h.runtime.buildHeygenSceneBackgroundPrompt(input,3),/Offre été : 29 €/);
  input.request.withText=true;input.request.textMode="none";assert.doesNotMatch(h.runtime.buildHeygenSceneBackgroundPrompt(input,3),/Offre été : 29 €/);
});

test("an inactive Texts control overrides lettering mentioned in a visual brief while preserving the original prompt",async()=>{
  const h=await harness(),input=args();input.request.withText=false;
  const before=structuredClone(input.request),prompt=h.runtime.buildHeygenSceneBackgroundPrompt(input,3);
  assert.match(prompt,/The Texts control is OFF/);assert.match(prompt,/even when the visual brief mentions words to display/);
  assert.doesNotMatch(prompt,/VISIBLE COPY, ONCE ONLY/);assert.deepEqual(input.request,before);
  assert.match(prompt,/Preserve only authentic lettering already present/);
});

test("missing character bindings portrait association or required background bytes stop before paid image generation",async()=>{
  const h=await harness(),input=args(),references=["person-2","garden","person-1","product"].map(value=>Buffer.from(value));
  for(const reference of [0,2,5,1.5]){
    await assert.rejects(h.runtime.prepareHeygenSceneBackground(input,references,reference),/speaker_missing/);
  }
  for(const buffers of [references.slice(0,3),references.map((value,index)=>index===2?Buffer.alloc(0):value),references.map((value,index)=>index===1?Buffer.alloc(0):value)]){
    await assert.rejects(h.runtime.prepareHeygenSceneBackground(input,buffers,3),/scene_reference_missing/);
  }
  assert.equal(h.calls.length,0);
});

test("optional non-character inspiration retains its role and usage while neither speaker is transmitted",async()=>{
  const h=await harness(),input=args(),references=["person-2","garden","person-1","product","inspiration"].map(value=>Buffer.from(value));
  input.request.inspirationImages.push({role:"inspiration",usage:"inspiration",data:"E".repeat(64),mimeType:"image/png"});
  const before=structuredClone(input.request);
  await h.runtime.prepareHeygenSceneBackground(input,references,1);
  assert.deepEqual(h.calls[0].identityReferences,[references[1],references[3],references[4]]);
  assert.deepEqual(h.calls[0].referenceRoles,[{role:"environment",usage:"required",characterIndex:undefined},{role:"product",usage:"required",characterIndex:undefined},{role:"inspiration",usage:"inspiration",characterIndex:undefined}]);
  assert.deepEqual(input.request,before);
});

test("a portrait-only request generates the background without identity references and fits every output canvas",async()=>{
  const h=await harness(),input=args();input.request.inspirationImages=input.request.inspirationImages.filter(image=>image.role==="character");
  const references=[Buffer.from("person-2"),Buffer.from("person-1")];
  for(const [format,width,height]of [["square",1024,1024],["portrait",1024,1280],["story",720,1280],["landscape",1280,720]]as const){
    input.request.format=format;
    const output=await h.runtime.prepareHeygenSceneBackground(input,references,2),metadata=await sharp(output).metadata();
    assert.equal(metadata.width,width);assert.equal(metadata.height,height);assert.equal(metadata.hasAlpha,false);
    const call=h.calls.at(-1)!;assert.deepEqual(call.identityReferences,[]);assert.deepEqual(call.referenceRoles,[]);assert.equal(call.identityMode,"auto");
    assert.equal(call.officialLogo,input.officialLogo);assert.match(call.prompt,/No people, faces, silhouettes/);
  }
});

test("an empty provider image or cancellation after its response cannot become a prepared background",async()=>{
  for(const cancel of [false,true]){
    const input=args(),controller=new AbortController();input.signal=controller.signal;const before=structuredClone(input.request);let calls=0;
    const load=runtimeModules({"@/lib/aiMediaGateway":{generateAiMediaImage:async()=>{calls++;if(cancel)controller.abort();return{buffer:Buffer.alloc(0)};}}});
    const runtime=load<typeof Scene>("lib/aiVideoHeygenScene.ts");
    const preparation=runtime.prepareHeygenSceneBackground(input,["person-2","garden","person-1","product"].map(value=>Buffer.from(value)),3);
    if(cancel)await assert.rejects(preparation);else await assert.rejects(preparation,/scene_missing/);
    assert.equal(calls,1);assert.deepEqual(input.request,before);
  }
});
