import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "./inragent/runtime-module-loader.mts";
import {
  ADS_COPY_CHANNELS,
  buildAdsCopyInput,
  buildAdsCopySystemPrompt,
  generateSuggestedAdsCopyWithRepair,
  isUsableSuggestedAdsCopy,
  normalizeSuggestedAdsCopy,
  parseAdsCopyChannel,
} from "../lib/adsCopy.ts";

test("accepts seven stable channel identifiers and legacy provider identifiers", () => {
  assert.deepEqual(ADS_COPY_CHANNELS, ["meta", "google", "linkedin", "tiktok", "pinterest", "x", "openai"]);
  for (const channel of ADS_COPY_CHANNELS) assert.equal(parseAdsCopyChannel(channel), channel);
  assert.equal(parseAdsCopyChannel("unknown"), null);
  assert.equal(parseAdsCopyChannel(undefined), null);
});

test("builds channel-specific prompts without suggesting that copy is automatically approved", () => {
  const prompts = Object.fromEntries(ADS_COPY_CHANNELS.map((channel) => [channel, buildAdsCopySystemPrompt(channel)]));
  assert.match(prompts.meta, /Facebook et Instagram/);
  assert.match(prompts.meta, /pas une limite générale de Meta/);
  assert.match(prompts.google, /30 caractères maximum/);
  assert.match(prompts.google, /90 caractères maximum/);
  assert.match(prompts.linkedin, /Single Image/);
  assert.match(prompts.linkedin, /3 000/);
  assert.match(prompts.tiktok, /vise 60 caractères maximum/);
  assert.match(prompts.pinterest, /800 caractères maximum/);
  assert.match(prompts.x, /257 caractères maximum/);
  assert.match(prompts.openai, /3 à 50 caractères/);
  assert.match(prompts.openai, /1 à 100 caractères/);
  for (const prompt of Object.values(prompts)) {
    assert.match(prompt, /sans garantir son acceptation/);
    assert.match(prompt, /Ne crée ni ne publie/);
  }
});

test("copy prompts follow the chosen language on every channel, including regional Turkish", () => {
  for (const channel of ADS_COPY_CHANNELS) {
    const prompt = buildAdsCopySystemPrompt(channel, "tr-TR");
    assert.match(prompt, /turc \(tr\)/);
    assert.doesNotMatch(prompt, /en français/);
    assert.match(buildAdsCopySystemPrompt(channel), /français \(fr\)/);
    assert.match(buildAdsCopySystemPrompt(channel, "en"), /anglais \(en\)/);
  }
});

test("ad copy uses the active account's saved language for both attempts and reads it before charging", async () => {
  const prompts: string[] = [];
  let unavailable = false;
  let reservations = 0;
  const query = {
    select(column: string) { assert.equal(column, "ai_language"); return query; },
    eq(column: string, value: string) { assert.deepEqual([column, value], ["user_id", "pro"]); return query; },
    order() { return query; }, limit() { return query; },
    maybeSingle: async () => unavailable ? { data: null, error: {} } : { data: { ai_language: "tr" }, error: null },
  };
  const supabase = { from(table: string) { assert.equal(table, "business_profiles"); return query; } };
  const load = runtimeModules({
    "next/server": { NextResponse: Response },
    "@/lib/adsServer": {
      adsRequestOriginAllowed: () => true,
      requirePremiumAdsUser: async () => ({ user: { authUserId: "admin", activeUserId: "pro", supabase } }),
      isAdsChannelUserAllowed: () => true,
    },
    "@/lib/rateLimit": { enforceRateLimit: () => null },
    "@/lib/aiUsageQuota": {
      reserveAiCredits: () => { reservations++; return { reservation: {} }; },
      commitAiCredits: () => {}, rollbackAiCredits: () => {},
    },
    "@/lib/aiGatewayClient": { aiGenerateJSON: ({ system }: { system: string }) => {
      prompts.push(system);
      return prompts.length === 1 ? {} : { primaryText: "Bisikletinizi atölyemizde onarıyoruz.", headlines: ["Bisiklet tamiri"], descriptions: ["Randevu alın."] };
    } },
  });
  const { POST } = load<{ POST: (request: Request) => Promise<Response> }>("app/api/ads/generate/route.ts");
  const post = () => POST(new Request("https://inrcy.example/api/ads/generate", {
    method: "POST", body: JSON.stringify({ channel: "meta", brief: "Réparation de vélos sur rendez-vous.", language: "fr" }),
  }));
  const response = await post();
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(prompts.length, 2);
  for (const prompt of prompts) assert.match(prompt, /turc \(tr\)/);
  unavailable = true;
  assert.equal((await post()).status, 503);
  assert.equal(reservations, 1);
  assert.equal(prompts.length, 2);
});

test("builds a bounded generation input with the selected channel and verified brief", () => {
  assert.equal(
    buildAdsCopyInput("linkedin", "Atelier Nord", "Réparation de vélos à Lille, sur rendez-vous."),
    "Canal : LinkedIn Ads\nEntreprise : Atelier Nord\nOffre et informations vérifiées par le professionnel : Réparation de vélos à Lille, sur rendez-vous.",
  );
  assert.match(buildAdsCopyInput("meta", "", "Offre vérifiée"), /Entreprise : non précisée/);
});

test("normalizes each channel to its own output fields and character limits", () => {
  const google = normalizeSuggestedAdsCopy("google", {
    primaryText: "Un résumé complet de l’offre.",
    headlines: ["a".repeat(31), "Titre correct", "Deux", "Trois", "Quatre", "Cinq"],
    descriptions: ["d".repeat(91), "Description correcte", "Deuxième description"],
    keywords: ["réparation vélo", "réglage freins"],
  });
  assert.deepEqual(google.headlines, ["Titre correct", "Deux", "Trois", "Quatre", "Cinq"]);
  assert.deepEqual(google.descriptions, ["Description correcte", "Deuxième description"]);
  assert.equal(isUsableSuggestedAdsCopy("google", google), true);

  const linkedin = normalizeSuggestedAdsCopy("linkedin", {
    primaryText: "Intro",
    headlines: ["h".repeat(201), "Un titre LinkedIn"],
    descriptions: ["d".repeat(301), "Une description"],
    keywords: ["motif ignoré"],
  });
  assert.deepEqual(linkedin.headlines, ["Un titre LinkedIn"]);
  assert.deepEqual(linkedin.descriptions, ["Une description"]);
  assert.deepEqual(linkedin.keywords, []);
  assert.equal(isUsableSuggestedAdsCopy("linkedin", linkedin), false);

  const tiktok = normalizeSuggestedAdsCopy("tiktok", {
    primaryText: "t".repeat(120), headlines: ["ignored"], descriptions: ["ignored"], keywords: ["ignored"],
  });
  assert.equal(tiktok.primaryText.length, 120);
  assert.equal(isUsableSuggestedAdsCopy("tiktok", tiktok), false);
  assert.deepEqual(tiktok.headlines, []);
  assert.deepEqual(tiktok.descriptions, []);
  assert.deepEqual(tiktok.keywords, []);
});

test("requires the right minimum assets for Meta, Pinterest, and X", () => {
  const meta = normalizeSuggestedAdsCopy("meta", { primaryText: "Une offre claire pour vos clients." });
  assert.equal(isUsableSuggestedAdsCopy("meta", meta), true);

  const pinterest = normalizeSuggestedAdsCopy("pinterest", {
    primaryText: "", headlines: ["Titre de Pin"], descriptions: ["Description de Pin"], keywords: ["vélo"],
  });
  assert.equal(isUsableSuggestedAdsCopy("pinterest", pinterest), true);
  assert.deepEqual(pinterest.keywords, []);
  assert.equal(pinterest.primaryText, "Description de Pin");

  const x = normalizeSuggestedAdsCopy("x", { primaryText: "x".repeat(300) });
  assert.equal(x.primaryText.length, 300);
  assert.equal(isUsableSuggestedAdsCopy("x", x), false);
});

test("overlong manual copy is rewritten once, never clipped or accepted as usable", async () => {
  const complete = "Découvrez notre atelier de réparation de vélos à Lille.";
  const attempts: string[] = [];
  const copy = await generateSuggestedAdsCopyWithRepair("tiktok", async (instruction, attempt) => {
    attempts.push(instruction);
    return { primaryText: attempt === 0 ? `${complete} ${complete}` : complete };
  });
  assert.equal(copy?.primaryText, complete);
  assert.equal(attempts.length, 2);
  assert.match(attempts[1], /Réécris/);
  assert.match(attempts[1], /sans inventer/);
  assert.equal(await generateSuggestedAdsCopyWithRepair("tiktok", async () => ({ primaryText: complete.repeat(3) })), null);
});

test("manual Google copy fills its summary from complete descriptions when omitted", () => {
  const copy = normalizeSuggestedAdsCopy("google", {
    headlines: ["Réparation de vélos", "Votre atelier à Lille", "Prenez rendez-vous"],
    descriptions: ["Réparez votre vélo dans notre atelier à Lille.", "Prenez rendez-vous avec notre équipe."],
    keywords: ["réparation vélo Lille"],
  });
  assert.equal(copy.primaryText, "Réparez votre vélo dans notre atelier à Lille. Prenez rendez-vous avec notre équipe.");
  assert.equal(isUsableSuggestedAdsCopy("google", copy), true);
});
