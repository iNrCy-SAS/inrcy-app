import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(resolve(ROOT, path), "utf8");

test("the additive migration keeps profile automation and scopes memory per account", () => {
  const migration = read("ops/sql/2026-09-04_ai_memory_and_channel_lengths.sql");

  assert.match(migration, /add column if not exists ai_web_length text/);
  assert.match(migration, /add column if not exists ai_social_length text/);
  assert.match(migration, /create table if not exists public\.business_ai_memories/);
  assert.match(migration, /account_id uuid primary key references public\.inrcy_accounts\(id\) on delete cascade/);
  assert.match(migration, /enable row level security/);
  assert.match(migration, /inrcy_can_access_account\(account_id\)/);
  assert.match(migration, /AI_MEMORY_POSTFLIGHT_FAILED: RLS inactive/);
  assert.match(migration, /case lower\(btrim\(coalesce\(ai_web_length, ''\)\)\)/);
  assert.match(migration, /case lower\(btrim\(coalesce\(ai_social_length, ''\)\)\)/);
  assert.doesNotMatch(migration, /drop\s+(?:table|column)\s/i);
});

test("Business DNA strategy is available to Standard and Premium generations", () => {
  const route = read("app/api/ai-memory/route.ts");
  const context = read("lib/boosterGenerationContext.ts");
  const profile = read("lib/aiGenerationProfile.ts");
  const memoryUi = read("app/dashboard/settings/_components/AiMemoryContent.tsx");
  const configurationUi = read("app/dashboard/settings/_components/AiConfigurationContent.tsx");

  assert.doesNotMatch(route, /hasPremiumDashboardAccess|mergeAiMemoryPremiumFields/);
  assert.match(route, /strategyEnabled: true/);
  assert.match(context, /includePremium: true/);
  assert.match(profile, /includePremium: true/);
  assert.match(memoryUi, /const strategyEnabled = true/);
  assert.equal(
    (
      memoryUi.match(
        /disabled=\{voiceDisabledFor\("(?:offersAndArguments|proofsAndObjections|editorialStrategy)"\)\}/g,
      ) || []
    ).length,
    3,
  );
  assert.equal(
    (
      memoryUi.match(
        /disabled=\{voiceDisabledFor\("(?:keyArguments|objectionResponses|campaignCalendar)"\)\}/g,
      ) || []
    ).length,
    3,
  );
  assert.doesNotMatch(memoryUi, /premiumLocked|premiumEnabled \?/);
  assert.doesNotMatch(memoryUi, /customInstructions/);
  assert.match(configurationUi, /edition = "standard"/);
  assert.match(configurationUi, /ai_custom_instructions: encodeAiInstructionSections\(\{/);
  assert.match(configurationUi, /instructions: submitted\.instructions/);
  assert.match(configurationUi, /forbiddenInstructions: submitted\.forbiddenStyle/);
  assert.match(configurationUi, /AI_INSTRUCTION_SECTION_MAX_LENGTH/);
  assert.match(configurationUi, /function ContentLengthSelect/);
  assert.match(configurationUi, /const locked = premiumOption && !premiumAccess/);
  assert.match(configurationUi, /contentLengthPremiumPillStyle/);
});

test("company and communication share one personalization workspace", () => {
  const menu = read("app/dashboard/_components/DashboardTopbar.tsx");
  const drawer = read("app/dashboard/_components/DashboardSettingsDrawerContent.tsx");
  const routing = read("app/dashboard/_hooks/useDashboardPanelRouting.ts");
  const dnaPage = read("app/dashboard/personnalisation/PersonalizationWorkspace.tsx");
  const profilePage = read("app/dashboard/mon-profil/page.tsx");
  const configurationPage = read("app/dashboard/configuration-ia/page.tsx");
  const profile = read("app/dashboard/settings/_components/AiMemoryContent.tsx");
  const configuration = read("app/dashboard/settings/_components/AiConfigurationContent.tsx");

  assert.doesNotMatch(menu, /openPanel\("ai_memory"\)/);
  assert.match(read("lib/mobileShortcutPolicy.ts"), /id: "personalization", href: "\/dashboard\/personnalisation\?section=company"/);
  assert.doesNotMatch(drawer, /panel === "ai_memory"/);
  assert.match(routing, /name === "ai_memory" \|\| name === "ia"/);
  assert.match(routing, /personnalisation\?section=company/);
  assert.match(routing, /personnalisation\?section=communication/);
  assert.match(dnaPage, /data-personalization-page/);
  assert.match(dnaPage, /<AiMemoryContent/);
  assert.match(dnaPage, /business-dna\.svg/);
  assert.match(profilePage, /personnalisation\?section=company&tab=/);
  assert.match(dnaPage, /"profile"/);
  assert.match(dnaPage, /"activity"/);
  assert.match(configurationPage, /personnalisation\?section=communication/);
  assert.doesNotMatch(configurationPage, /AiConfigurationIcon|AiConfigurationContent/);
  assert.match(dnaPage, /<AiConfigurationContent/);
  assert.doesNotMatch(profile, /onOpenAiMemory/);
  assert.match(read("app/dashboard/settings/_components/AiMemoryContent.tsx"), /data-ai-memory-tab="profile"/);
  assert.match(read("app/dashboard/settings/_components/AiMemoryContent.tsx"), /data-ai-memory-tab="activity-foundation"/);
  assert.match(configuration, /tabParameters/);
  assert.match(configuration, /tabInstructions/);
  assert.doesNotMatch(read("app/dashboard/settings/_components/AiMemoryContent.tsx"), /<AiConfigurationContent/);
  assert.doesNotMatch(drawer, /panel === "ia"/);
});

test("the two length controls cover the requested channel families", () => {
  const configuration = read("app/dashboard/settings/_components/AiConfigurationContent.tsx");
  const rules = read("lib/boosterChannelRules.ts");

  assert.match(configuration, /value=\{form\.webLength\}/);
  assert.match(configuration, /value=\{form\.socialLength\}/);
  assert.match(configuration, /CONTENT_LENGTH_VALUES/);
  assert.match(configuration, /aria-disabled=\{locked \|\| undefined\}/);
  assert.match(rules, /channel === "site_web" \|\| channel === "inr_search"/);
  assert.match(rules, /isBoosterWebChannel\(channel\)[\s\S]*\? preferences\.webLength[\s\S]*: preferences\.socialLength/);
});

test("Business DNA and AI settings protect unsaved work while the legacy profile route only redirects", () => {
  const dnaPage = read("app/dashboard/personnalisation/PersonalizationWorkspace.tsx");
  const profilePage = read("app/dashboard/mon-profil/page.tsx");
  const configurationPage = read("app/dashboard/configuration-ia/page.tsx");
  const dashboard = read("app/dashboard/DashboardClient.tsx");
  assert.match(dnaPage, /useUnsavedExitGuard/);
  assert.match(dnaPage, /shouldBlock: companyDirty \|\| communicationDirty \|\| voiceBusy/);
  assert.match(dnaPage, /onUnsavedChange=\{setCompanyDirty\}/);
  assert.match(dnaPage, /onUnsavedChange=\{setCommunicationDirty\}/);
  for (const legacy of [read("app/dashboard/adn-entreprise/page.tsx"), configurationPage]) {
    assert.match(legacy, /redirect\([\s\S]*?personnalisation/);
    assert.doesNotMatch(legacy, /AiMemoryContent|AiConfigurationContent|useUnsavedExitGuard/);
  }
  assert.doesNotMatch(profilePage, /useUnsavedExitGuard/);
  assert.match(profilePage, /redirect\(/);
  assert.match(dnaPage, /onProfileSaved=/);
  assert.match(dnaPage, /onActivitySaved=/);
  assert.doesNotMatch(dashboard, /variant=\{panel === "ai_memory"/);
});

test("channel analysis is private, bounded, cumulative and monthly limited", () => {
  const route = read("app/api/ai-memory/analyze-channels/route.ts");
  const collector = read("lib/businessDnaChannelAnalysis.ts");
  const budget = read("lib/businessDnaSourceBudget.ts");
  const policy = read("lib/aiGatewayPolicy.ts");
  const migration = read("ops/sql/2026-09-04_ai_memory_and_channel_lengths.sql");
  const premiumLimitPatch = read(
    "ops/sql/2026-09-06_business_dna_premium_monthly_limit_5.sql",
  );
  const premiumLimitPostflight = read(
    "ops/sql/2026-09-06_business_dna_premium_monthly_limit_5_postflight_read_only.sql",
  );
  const ui = read("app/dashboard/settings/_components/AiMemoryContent.tsx");
  const analysisWorkspace = read("app/dashboard/settings/_components/BusinessDnaAnalysisWorkspace.tsx");

  assert.match(route, /collectBusinessDnaChannelSources/);
  assert.match(route, /consumeBusinessDnaAnalysisQuota/);
  assert.match(route, /refundBusinessDnaAnalysisQuota/);
  assert.match(route, /const ANALYSIS_OUTPUT_TOKENS = 7_600/);
  assert.equal((route.match(/aiGenerateJSON</g) || []).length, 2);
  assert.match(route, /getBusinessDnaAnalysisDepthGaps/);
  assert.match(route, /mergeBusinessDnaAnalysisDrafts/);
  assert.match(route, /JSON\.stringify\(ANALYSIS_RESPONSE_SCHEMA\.schema\)\.length \+ 900/);
  assert.match(route, /const ANALYSIS_MAX_INPUT_CHARS = 150_000/);
  assert.match(route, /const ANALYSIS_MAX_SOURCE_PAYLOAD_CHARS = 100_000/);
  assert.match(route, /développe les six leviers de stratégie/);
  assert.match(route, /buildBusinessDnaReferenceDocumentSources/);
  assert.match(collector, /getPublicBusinessDnaSourceResults/);
  assert.match(collector, /const \{ content: _content, \.\.\.visible \} = source/);
  assert.doesNotMatch(collector, /reviewerName:/);
  assert.match(collector, /pinterestApiGet<unknown>\("\/pins\?page_size=50"/);
  assert.match(collector, /bookmark=\$\{encodeURIComponent\(bookmark\)\}/);
  assert.match(collector, /items: \[\.\.\.firstItems, \.\.\.secondItems\]\.slice\(0, 100\)/);
  assert.match(budget, /JSON\.stringify\(payload\)\.length/);
  assert.match(budget, /fairEncodedShare/);
  assert.match(policy, /"business-dna\.analyze"[\s\S]*maxOutputTokens: 8_000/);
  assert.match(policy, /"business-dna\.analyze"[\s\S]*maxInputChars: 150_000/);
  assert.match(policy, /"business-dna\.analyze"[\s\S]*defaultOperationMaxCalls: 2/);
  assert.match(migration, /\('standard', 4\)/);
  assert.match(migration, /\('premium', 16\)/);
  assert.match(migration, /\('founder', 16\)/);
  assert.match(premiumLimitPatch, /values \('premium', 5\)/);
  assert.match(premiumLimitPatch, /edition = 'standard' and monthly_limit = 4/);
  assert.match(premiumLimitPatch, /edition = 'premium' and monthly_limit = 5/);
  assert.match(premiumLimitPatch, /edition = 'founder' and monthly_limit = 16/);
  assert.doesNotMatch(
    premiumLimitPatch,
    /business_dna_analysis_monthly_usage\s+(?:set|values|delete|truncate)/i,
  );
  assert.match(premiumLimitPostflight, /begin transaction read only;/i);
  assert.match(premiumLimitPostflight, /edition = 'premium' and monthly_limit = 5/);
  assert.match(migration, /for update/);
  assert.match(
    migration,
    /on conflict on constraint business_dna_analysis_monthly_usage_pkey do nothing/,
  );
  assert.doesNotMatch(migration, /on conflict \(account_id, period_start\) do nothing/);
  assert.match(ui, /mergeAiBusinessDnaAnalysis/);
  assert.match(ui, /quota=\{analysisQuota\}/);
  assert.match(analysisWorkspace, /quota\?\.remaining === 0/);
  assert.match(analysisWorkspace, /disabled=\{!paidActionsLocked && launchDisabled\}/);
  assert.match(analysisWorkspace, /onClick=\{paidActionsLocked \? openSubscription : onAnalyze\}/);
});

test("Business DNA rich text uses a safe visual toolbar instead of exposing markdown code", () => {
  const editor = read("app/dashboard/settings/_components/BusinessDnaRichTextEditor.tsx");
  const sanitizer = read("lib/businessDnaRichText.ts");

  assert.match(editor, /document\.execCommand/);
  assert.match(editor, /formatBold/);
  assert.match(editor, /formatList/);
  assert.match(editor, /label\?: string/);
  assert.match(editor, /\{label \? <span style=\{editorLabelStyle\}>\{label\}<\/span> : null\}/);
  assert.match(sanitizer, /ALLOWED_TAGS/);
  assert.match(sanitizer, /script\|style\|iframe\|object\|embed\|svg\|math/);
});

test("Business DNA keeps the compact activity foundation and inline service action", () => {
  const memoryUi = read("app/dashboard/settings/_components/AiMemoryContent.tsx");
  const editableTags = read("app/dashboard/settings/_components/EditableTags.tsx");

  assert.match(memoryUi, /data-ai-memory-tab="activity-foundation"/);
  assert.match(memoryUi, /contentScope="profile-core"/);
  assert.match(memoryUi, /activeTab === "activity"[\s\S]*?t\("baseServicesLabel"\)[\s\S]*?<EditableTags[\s\S]*?values=\{businessKnowledge\.services\}[\s\S]*?inlineAdd/);
  assert.doesNotMatch(memoryUi, /function FoundationValue/);
  assert.match(editableTags, /inlineAdd\?: boolean/);
  assert.match(editableTags, /\{inlineAdd && !adding/);
  assert.match(editableTags, /!inlineAdd && values\.length < maxItems/);
});

test("identity, values and brand vocabulary stay together in Business DNA", () => {
  const memoryUi = read("app/dashboard/settings/_components/AiMemoryContent.tsx");
  const configurationUi = read("app/dashboard/settings/_components/AiConfigurationContent.tsx");
  const memory = read("lib/aiMemory.ts");

  assert.match(memoryUi, /\| "profile"\s*\| "activity"\s*\| "audience"\s*\| "local"\s*\| "identity"\s*\| "news"\s*\| "strategy"/);
  assert.match(memoryUi, /t\("tabIdentity"\)/);
  assert.match(memoryUi, /\{ key: "analysis"[\s\S]*?\{ key: "profile"[\s\S]*?\{ key: "activity"/);
  assert.doesNotMatch(memoryUi, /\{ key: "documents", icon:/);
  assert.match(memoryUi, /\{ key: "news"[\s\S]*?\{ key: "strategy"/);
  assert.match(memoryUi, /gridTemplateColumns: `repeat\(\$\{tabs\.length\}, minmax\(0, 1fr\)\)`/);
  assert.doesNotMatch(memoryUi, /activeTab === "voice"/);
  assert.doesNotMatch(memoryUi, /configurationLink/);
  assert.match(memoryUi, /memoryTags\([\s\S]*?"preferredVocabulary"/);
  assert.match(memoryUi, /memoryTags\([\s\S]*?"forbiddenVocabulary"/);
  assert.match(memoryUi, /setMissionRichField/);
  assert.match(memoryUi, /html=\{memory\.richText\.mission\}/);
  assert.match(memoryUi, /"brandPersonality"/);
  assert.match(memoryUi, /"commitments"/);
  assert.doesNotMatch(configurationUi, /preferredVocabulary/);
  assert.doesNotMatch(configurationUi, /forbiddenVocabulary/);
  assert.match(memory, /mission_raison_d_etre/);
  assert.match(memory, /personnalite_de_marque/);
  assert.match(memory, /vocabulaire_a_privilegier/);
});

test("recent news and strategy retain their independent fields in responsive workspace grids", () => {
  const memoryUi = read("app/dashboard/settings/_components/AiMemoryContent.tsx");
  const layout = read("app/dashboard/personnalisation/PersonalizationForms.module.css");

  assert.match(memoryUi, /data-ai-memory-news-rows style=\{newsGridStyle\}/);
  assert.match(memoryUi, /data-ai-memory-premium-rows style=\{premiumGridStyle\}/);
  assert.match(memoryUi, /\{\(\[0, 1, 2, 3\] as const\)\.map\(\(index\) => \{/);
  assert.match(memoryUi, /data-ai-memory-news-row style=\{newsItemCardStyle\}/);
  assert.equal(
    (memoryUi.match(/data-ai-memory-premium-row style=/g) || []).length,
    6,
    "Strategy keeps six independently editable fields",
  );
  assert.match(
    memoryUi,
    /const newsGridStyle:[\s\S]*?gridTemplateColumns: "minmax\(0, 1fr\)"/,
  );
  assert.match(
    memoryUi,
    /const premiumGridStyle:[\s\S]*?gridTemplateColumns: "minmax\(0, 1fr\)"/,
  );
  assert.match(memoryUi, /div\[data-ai-memory-news-row\],[\s\S]*?div\[data-ai-memory-premium-row\]/);
  assert.match(layout, /\[data-ai-memory-premium-rows\][\s\S]*?grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
  assert.match(layout, /@media \(max-width: 760px\)[\s\S]*?\[data-ai-memory-premium-rows\][\s\S]*?grid-template-columns: minmax\(0, 1fr\)/);
});

test("every shared writing generator loads the complete professional DNA context", () => {
  const context = read("lib/boosterGenerationContext.ts");
  const reviewReply = read("app/api/e-reputation/google/generate-reply/route.ts");
  const mailWriter = read("app/api/mails/generate-ai/route.ts");
  const templateWriter = read("lib/templateAiGeneration.ts");
  const boosterRoute = read("app/api/booster/generate/route.ts");

  assert.match(context, /from\("business_ai_memories"\)/);
  assert.match(context, /ai_memory: memory/);
  assert.match(context, /includePremium: true/);
  for (const generator of [reviewReply, mailWriter, templateWriter]) {
    assert.match(generator, /getAiProfessionalGenerationContext/);
    assert.match(generator, /buildAiWritingProfilePromptSection\(generationProfile\)/);
  }
  assert.match(boosterRoute, /getBoosterGenerationContext/);
});

test("the analysis separates the persistent DNA score from live loading progress", () => {
  const memoryUi = read("app/dashboard/settings/_components/AiMemoryContent.tsx");
  const workspace = read("app/dashboard/settings/_components/BusinessDnaAnalysisWorkspace.tsx");
  assert.match(memoryUi, /completionScore=\{completionScore\}[\s\S]*?progress=\{analysisProgress\}/);
  assert.match(workspace, /data-dna-score-summary title=\{t\("scoreHelp"\)\}>\{completionScore\}%/);
  assert.match(workspace, /\{analyzing \? \([\s\S]*?role="progressbar"[\s\S]*?aria-valuenow=\{progress\}/);
  assert.doesNotMatch(workspace, /data-dna-score-summary[^>]*>\{progress\}/);
});

test("a failed memory load can be retried but can never overwrite data with the empty form", () => {
  const memoryUi = read("app/dashboard/settings/_components/AiMemoryContent.tsx");

  assert.match(memoryUi, /const \[loaded, setLoaded\] = useState\(false\)/);
  assert.match(memoryUi, /activeTabRequiresAiMemory && loading \? \(/);
  assert.match(memoryUi, /activeTabRequiresAiMemory && !loading && !loaded \? \(/);
  assert.match(memoryUi, /!loading && loaded &&/);
  assert.match(memoryUi, /setLoadAttempt\(\(attempt\) => attempt \+ 1\)/);
});
