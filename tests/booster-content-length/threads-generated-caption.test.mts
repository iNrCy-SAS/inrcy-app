import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

const load = runtimeModules();
const cta = load<typeof import("../../lib/boosterCta.ts")>("lib/boosterCta.ts");
const fit = load<typeof import("../../lib/threadsGeneratedCaption.ts")>("lib/threadsGeneratedCaption.ts");

test("the observed generated Threads shape fits its complete configured website CTA without changing fixed fields", () => {
  const prefix="https://example.com/", url=prefix+"p".repeat(46-prefix.length);
  const post={title:"T".repeat(42),content:"C".repeat(400),cta:"L".repeat(17),ctaMode:"website",ctaUrl:url,hashtags:["local"]};
  const before=structuredClone(post);
  assert.equal(Array.from(cta.buildBoosterMessage("threads",post)).length,512);
  assert.throws(()=>cta.buildBoosterThreadsPostText(post),/500 caractères/);
  const fitted=fit.fitGeneratedThreadsPost(post);
  assert.ok(Array.from(cta.buildBoosterThreadsPostText(fitted)).length<=500);
  assert.equal(fitted.ctaUrl,url);assert.equal(fitted.title,post.title);assert.equal(fitted.cta,post.cta);assert.deepEqual(fitted.hashtags,post.hashtags);
  assert.deepEqual(post,before);assert.ok(fitted.content.length<post.content.length);
  assert.deepEqual(fit.fitGeneratedThreadsPost(fitted),fitted,"Repeated fresh preparation is idempotent");
});

test("website, phone and custom CTA contexts use the canonical final composer with Unicode-safe body fitting",()=>{
  for(const settings of [
    {post:{ctaMode:"website",cta:"Voir notre travail"},context:{websiteUrl:"https://example.com/"+"destination-".repeat(12)}},
    {post:{ctaMode:"call",cta:"Appeler"},context:{phone:"+33 1 23 45 67 89 / +33 6 12 34 56 78"}},
    {post:{ctaMode:"custom",cta:"Découvrir",ctaUrl:"https://example.com/"+"custom-".repeat(10)},context:{}},
    {post:{ctaMode:"none",cta:""},context:{}},
  ]){
    const post={title:"Une réalisation 🙂",content:"🙂 Méthode claire et travail soigné. ".repeat(25),hashtags:["artisan"],...settings.post};
    const original=structuredClone(post),fitted=fit.fitGeneratedThreadsPost(post,settings.context);
    const actual=cta.buildBoosterThreadsPostText(fitted,settings.context);
    assert.ok(Array.from(actual).length<=500);assert.doesNotMatch(fitted.content,/[\uD800-\uDBFF]$/);
    assert.equal(cta.buildBoosterMessage("threads",{...fitted,content:""},settings.context),cta.buildBoosterMessage("threads",{...post,content:""},settings.context));
    assert.deepEqual(post,original);
  }
});

test("impossible fixed content and a body URL cannot silently lose words or truncate a destination",()=>{
  const post={title:"Projet",content:"Un contenu utile.",ctaMode:"custom",cta:"Découvrir",ctaUrl:"https://example.com/"+"p".repeat(520)};
  const before=structuredClone(post);assert.throws(()=>fit.fitGeneratedThreadsPost(post),/500 caractères/);assert.deepEqual(post,before);
  const bodyLink={title:"Projet",content:"Un contexte utile. ".repeat(20)+"https://example.com/"+"destination-".repeat(20),ctaMode:"none",cta:""};
  assert.throws(()=>fit.fitGeneratedThreadsPost(bodyLink),/sans retirer un lien/);
});

test("balanced and unbalanced Markdown use the canonical final budget after normalization",()=>{
  const url="https://example.com/"+"p".repeat(26);
  for(const body of ["**"+"C".repeat(700),"**"+"C".repeat(700)+"**","**Conseil** "+"Un mot utile. ".repeat(80),"🙂 **"+"C".repeat(700)]){
    const post={title:"T".repeat(42),content:body,cta:"L".repeat(17),ctaMode:"website",ctaUrl:url,hashtags:["local"]};
    const before=structuredClone(post),fitted=fit.fitGeneratedThreadsPost(post);
    const output=cta.buildBoosterThreadsPostText(fitted);
    assert.ok(Array.from(output).length<=500);assert.ok(output.includes(url));assert.ok(fitted.content.trim());
    assert.equal(fitted.ctaUrl,url);assert.equal(fitted.title,post.title);assert.deepEqual(post,before);
    assert.deepEqual(fit.fitGeneratedThreadsPost(fitted),fitted);
  }
});

test("manual oversized text retains the publisher's strict error and is never fitted or mutated",()=>{
  const post={title:"Mon titre",content:"Édition du professionnel. ".repeat(24),ctaMode:"website",ctaUrl:"https://example.com/",cta:"Découvrir"};
  const before=structuredClone(post);assert.throws(()=>cta.buildBoosterThreadsPostText(post),/500 caractères/);assert.deepEqual(post,before);
});

test("the real shared generation pipeline fits the configured Threads CTA once before exposing the generated result",async()=>{
  let paidCalls=0;
  const providerPost={title:"Un projet pensé pour votre intérieur",content:"Votre projet se construit avec une méthode claire. Nous préparons chaque étape avec vous pour un résultat soigné. ".repeat(20),cta:"",hashtags:[]};
  const loader=runtimeModules({
    "@/lib/aiGatewayClient":{aiGenerateJSON:async()=>{paidCalls++;return{versions:{threads:structuredClone(providerPost)}};}},
    "@/lib/aiGatewayPolicy":{createAiOperationBudget:()=>({startedAt:Date.now(),maxDurationMs:120_000})},
  });
  const generation=loader<typeof import("../../lib/boosterPublishGeneration.ts")>("lib/boosterPublishGeneration.ts");
  const url="https://business.example.com/"+"savoir-faire-".repeat(10);
  const defaults={preferredWebsiteUrl:url,siteWebUrl:url,preferredWebsiteLabel:"Site",phone:"",preferredCta:"site" as const,channelCtas:{}};
  const result=await generation.generateSharedBoosterPosts({idea:"Un projet préparé avec soin",theme:"conseil",channels:["threads"],preferredEngine:"openai",ctaDefaults:defaults,profile:{},business:{}});
  const post=result.versions.threads!;
  assert.equal(paidCalls,1,"The fix cannot buy a second generation");assert.equal(post.ctaUrl,url);assert.ok(post.content.trim());
  const actual=cta.buildBoosterThreadsPostText(post,{websiteUrl:url});assert.ok(Array.from(actual).length<=500);assert.ok(actual.includes(url));
  assert.deepEqual(fit.fitConfiguredGeneratedThreadsPost(post,defaults),post,"Agent reapplication of the same configured CTA stays safe");
});
