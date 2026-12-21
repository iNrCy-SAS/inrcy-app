import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(resolve(ROOT, path), "utf8");

function walk(relativeDirectory: string): string[] {
  const absoluteDirectory = resolve(ROOT, relativeDirectory);
  return readdirSync(absoluteDirectory, { withFileTypes: true }).flatMap((entry) => {
    const relativePath = join(relativeDirectory, entry.name);
    if (entry.name === "node_modules" || entry.name === ".next") return [];
    if (entry.isDirectory()) return walk(relativePath);
    return entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name)
      ? [relativePath.replaceAll("\\", "/")]
      : [];
  });
}

function aiGenerateJsonCallsByFile() {
  const calls = new Map<string, number>();
  for (const file of [...walk("app"), ...walk("lib")]) {
    if (file === "lib/aiGatewayClient.ts") continue;
    const source = read(file);
    let count = 0;
    for (const match of source.matchAll(/\baiGenerateJSON\b/g)) {
      const following = source.slice((match.index || 0) + match[0].length, (match.index || 0) + match[0].length + 900);
      if (/^\s*(?:<[\s\S]{0,800}?>\s*)?\(/.test(following)) count += 1;
    }
    if (count) calls.set(file, count);
  }
  return calls;
}

const USER_CONTENT_CALLS = new Map<string, number>([
  ["app/api/ads/generate/route.ts", 1],
  ["app/api/ads/plan/route.ts", 1],
  ["app/api/agent/actions/send-stats-report/route.ts", 1],
  ["app/api/e-reputation/google/generate-reply/route.ts", 1],
  ["app/api/mails/generate-ai/route.ts", 1],
  ["lib/aiMediaCopywriter.ts", 1],
  ["lib/aiMediaDirectAvatarDialogue.ts", 1],
  ["lib/aiMediaFreeGenerationPlan.ts", 2],
  ["lib/aiMediaNarration.ts", 1],
  ["lib/boosterPublishGeneration.ts", 1],
  ["lib/templateAiGeneration.ts", 1],
  // Sites consumes the reviewed questionnaire through its own scoped generation contracts.
  ["lib/sites/domainSuggestions.ts", 1],
  ["lib/sites/siteGenerationQuality.ts", 1],
  // Its real generation service, prompt builders and validators are exercised in
  // site-pipeline-context.test.mjs; account, persistence and HTTP boundaries are asserted.
  ["lib/sites/siteGenerationPipeline.ts", 1],
  // WordPress drafts use the scoped professional profile. Native selections,
  // block operations, Elementor texts and full editorial requests are separate.
  ["lib/sites/siteImprovementAi.ts", 4],
  ["lib/sites/wordpressDesignServer.ts", 1],
  ["lib/sites/wordpressPageAi.ts", 1],
  // Both the manual and the audited suggestions write SEO copy.
  ["lib/sites/wordpressRankMath.ts", 2],
]);

const TECHNICAL_CALLS = new Map<string, number>([
  ["app/api/ai-memory/analyze-channels/route.ts", 2],
  ["app/api/booster/transcribe/route.ts", 1],
  ["lib/aiAttachmentContext.ts", 2],
  ["lib/aiMediaUnderstanding.ts", 1],
  // Converts a layout request into bounded widget settings, without writing copy.
  ["lib/sites/wordpressWidgetAi.ts", 1],
]);

test("every aiGenerateJSON call is exhaustively classified as user content or technical analysis", () => {
  const expected = new Map([...USER_CONTENT_CALLS, ...TECHNICAL_CALLS]);
  assert.deepEqual(
    [...aiGenerateJsonCallsByFile()].sort(([left], [right]) => left.localeCompare(right)),
    [...expected].sort(([left], [right]) => left.localeCompare(right)),
  );
});

test("WordPress page and SEO copy use the scoped engine and only page drafting uses the writing memory", () => {
  const page = read("lib/sites/wordpressPageAi.ts");
  assert.match(page, /loadWordPressAiProfile\(context\.accountId\)/);
  assert.match(page, /preferredWords:\s*list\(memory\.preferredVocabulary\)/);
  assert.match(page, /forbiddenWords:\s*list\(memory\.forbiddenVocabulary\)/);
  assert.match(page, /engine:\s*preferences\.engine/);
  assert.match(page, /engine:\s*brief\.engine,\s*input:\s*brief\.input/);
  const seo = read("lib/sites/wordpressRankMath.ts");
  assert.equal([...seo.matchAll(/loadWordPressAiProfile\(accountId\)/g)].length, 2);
  assert.equal([...seo.matchAll(/engine:\s*profile\.preferences\.engine/g)].length, 2);
  const widget = read("lib/sites/wordpressWidgetAi.ts");
  assert.match(widget, /loadWordPressAiProfile\(accountId\)/);
  assert.match(widget, /engine:\s*preferences\.engine/);
  for (const source of [seo, widget]) assert.doesNotMatch(source, /\bmemory\b|buildAiWritingProfilePromptSection/);
});

test("direct text writers use the shared server context, normalized profile and writing prompt", () => {
  const directTextWriters = [
    "app/api/agent/actions/send-stats-report/route.ts",
    "app/api/e-reputation/google/generate-reply/route.ts",
    "app/api/mails/generate-ai/route.ts",
    "lib/templateAiGeneration.ts",
  ];

  for (const file of directTextWriters) {
    const source = read(file);
    assert.match(source, /getAiProfessionalGenerationContext/, `${file}: shared loader`);
    assert.match(source, /buildNormalizedAiGenerationProfile\(/, `${file}: canonical profile`);
    assert.match(
      source,
      /buildAiWritingProfilePromptSection\(generationProfile\)/,
      `${file}: professional writing profile`,
    );
    assert.match(
      source,
      /build(?:AiWritingProfileRules|CompactAiWritingDirective)\(\s*generationProfile/,
      `${file}: professional writing rules`,
    );
    assert.doesNotMatch(source, /\.from\(["'](?:profiles|business_profiles|business_ai_memories)["']\)/, `${file}: no ad-hoc professional profile query`);
  }
});

test("free media authors use their explicit brief and opt-in company context, never guided writing memory", () => {
  const freePlanner = read("lib/aiMediaFreeGenerationPlan.ts");
  const freePrompts = read("lib/aiMediaFreeGenerationPrompt.ts");
  for (const functionName of ["prepareAiMediaFreeCreativePlan", "writeAiMediaFreeNarration"]) {
    assert.match(freePlanner, new RegExp(`export async function ${functionName}\\(`));
  }
  assert.equal([...freePlanner.matchAll(/const prompt = args\.request\.freePrompt \|\| ""/g)].length, 2);
  assert.equal([...freePlanner.matchAll(/brief: prompt/g)].length, 2);
  assert.equal([...freePlanner.matchAll(/company: policy\.useCompanyContext \? buildAiMediaFreeBusinessContext\(args\) : null/g)].length, 2);
  assert.doesNotMatch(freePlanner, /buildAiWritingProfilePromptSection|buildAiWritingProfileRules|buildCompactAiWritingDirective|buildAiMediaBusinessDnaPayload/);
  assert.doesNotMatch(freePlanner, /(?:prepareAiMediaCreativePlan|writeAiMediaNarration)\(/);
  assert.doesNotMatch(freePlanner, /profile\.(?:strategy|memory|configuration_ia)|preferences\.(?:tone|writingStyle|contentStyle)/);
  assert.match(freePrompts, /export function buildAiMediaFreeBusinessContext/);
  assert.doesNotMatch(freePrompts, /buildAiWritingProfilePromptSection|buildAiWritingProfileRules|buildCompactAiWritingDirective/);
  // Free publication briefs use selected business essentials, never the complete guided ADN.
  const freeBusinessContext = freePrompts.slice(freePrompts.indexOf("export function buildAiMediaFreeBusinessContext"), freePrompts.indexOf("function businessContext"));
  assert.match(freeBusinessContext, /selectAiMediaFreePublicationDna\(\{ profile: args\.profile, prompt: args\.request\.freePrompt/);
  assert.match(freeBusinessContext, /context: args\.request\.useBusinessDna \? args\.businessDnaContext : undefined/);
  assert.doesNotMatch(freeBusinessContext, /buildAiMediaBusinessDnaPayload|configuration_ia|profile\.memory/);
});

test("iNrAgent campaign and report entrypoints no longer reload professional tables ad hoc", () => {
  for (const file of [
    "app/api/agent/actions/prepare-campaign/route.ts",
    "app/api/agent/actions/send-stats-report/route.ts",
  ]) {
    const source = read(file);
    assert.match(source, /from "@\/lib\/aiProfessionalGenerationContext"/);
    assert.match(source, /getAiProfessionalGenerationContext\(/);
    assert.doesNotMatch(source, /\.from\(["'](?:profiles|business_profiles|business_ai_memories)["']\)/);
  }
});

test("shared professional context exposes strategy to every edition and keeps a contact-free prompt projection", () => {
  const facade = read("lib/aiProfessionalGenerationContext.ts");
  const loader = read("lib/boosterGenerationContext.ts");
  const profile = read("lib/aiGenerationProfile.ts");
  const projection = facade.slice(facade.indexOf("buildAiProfessionalBusinessPromptPayload"));

  assert.match(facade, /getAiProfessionalGenerationContext/);
  assert.match(loader, /includePremium: true/);
  assert.match(profile, /includePremium: true/);
  assert.doesNotMatch(projection, /business\.(?:phone|email|postalCode)/);
  assert.doesNotMatch(projection, /(?:access|refresh|api)[_-]?token|messages?/i);
});

test("indirect Booster, iNrAgent publication and Media writers receive the canonical profile", () => {
  const boosterRoute = read("app/api/booster/generate/route.ts");
  const agentPublication = read("app/api/agent/actions/prepare-publish/route.ts");
  const boosterWriter = read("lib/boosterPublishGeneration.ts");
  const mediaServer = read("lib/aiMediaGenerationServer.ts");
  const mediaCopywriter = read("lib/aiMediaCopywriter.ts");
  const mediaNarration = read("lib/aiMediaNarration.ts");

  assert.match(boosterRoute, /getBoosterGenerationContext\(/);
  assert.match(agentPublication, /getBoosterGenerationContext\(/);
  assert.match(boosterWriter, /generationProfile: NormalizedAiGenerationProfile/);
  assert.match(boosterWriter, /generationProfile: args\.generationProfile/);
  assert.match(mediaServer, /getBoosterGenerationContext\(/);
  assert.match(mediaServer, /buildNormalizedAiGenerationProfile\(/);
  for (const source of [mediaCopywriter, mediaNarration]) {
    assert.match(source, /profile: NormalizedAiGenerationProfile/);
    assert.match(source, /buildAiMediaBusinessDnaPayload\(args\.profile\)/);
  }
});

test("image and video provider calls only receive prompts compiled upstream from the canonical profile", () => {
  const mediaServer = read("lib/aiMediaGenerationServer.ts");
  const imageFallback = read("lib/aiMediaImageFallback.ts");
  const imageTransport = read("lib/aiMediaGateway.ts");
  const videoVeoTransport = read("lib/aiVideoProviderGoogleVeo.ts");
  const videoOmniTransport = read("lib/aiVideoProviderGoogleOmni.ts");
  const narrationAudioTransport = read("lib/aiMediaNarrationAudio.ts");

  assert.match(mediaServer, /const profile = buildNormalizedAiGenerationProfile\(/);
  assert.match(mediaServer, /buildAiMediaPrompt\(\{[\s\S]*?profile,/);
  assert.match(
    mediaServer,
    /const imageProviderRequest = buildAiMediaImageProviderRequest\(\{[\s\S]*?prompt,/
  );
  assert.match(
    mediaServer,
    /generateAiMediaImageWithTechnicalFallback\(\{\s*request: providerRequest,\s*input: imageProviderRequest,\s*generate: \(input, fallback\) => measure\([\s\S]*?input\.imageEngine === "gemini" \? generateAiMediaImageWithGoogle\(input\) : generateAiMediaImage\(input\)\)/,
  );
  assert.match(imageFallback, /args\.generate\(args\.input, false\)/);
  assert.match(imageFallback, /args\.generate\(Object\.freeze\(\{ \.\.\.args\.input, imageEngine: engine \}\), true\)/);
  assert.doesNotMatch(imageFallback, /buildNormalizedAiGenerationProfile|buildAiMediaPrompt|buildAiWritingProfilePromptSection/);
  assert.match(mediaServer, /buildAiMediaVideoDnaBrief\(profile\)/);
  assert.match(imageTransport, /await generateImage\(\{/);
  assert.match(videoVeoTransport, /args\.ai\.models\.generateVideos\(\{/);
  assert.match(videoOmniTransport, /args\.ai\.interactions\.create\(/);

  // La synthèse vocale est un rendu mot à mot du script déjà personnalisé :
  // elle ne doit pas recevoir un second contexte susceptible d'altérer le texte.
  assert.match(narrationAudioTransport, /TRANSCRIPTION À LIRE MOT POUR MOT/);
  assert.match(narrationAudioTransport, /args\.narration\.script/);
  assert.doesNotMatch(narrationAudioTransport, /buildAiWritingProfilePromptSection|buildAiMediaBusinessDnaPayload/);
});

test("technical transforms remain fact-only and do not receive the professional writing memory", () => {
  const technicalSources = [...TECHNICAL_CALLS.keys()].map(read);
  for (const source of technicalSources) {
    assert.doesNotMatch(source, /buildAiWritingProfilePromptSection/);
  }
  assert.match(read("lib/aiMediaUnderstanding.ts"), /mission s'arrête à l'observation/);
  assert.match(read("app/api/booster/transcribe/route.ts"), /Ne change pas le sens, n'invente rien/);
  assert.match(read("lib/aiAttachmentContext.ts"), /Reste factuel\. N'invente rien/);
});
