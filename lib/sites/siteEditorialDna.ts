import type { AiGenerationPreferences, NormalizedAiGenerationProfile } from "../aiGenerationProfile";
import { siteWritingPreferences } from "./siteWritingPreferences";
import { resolveAiContentLocation } from "../aiContentLocation";

// Keys written by the Communication screen. Never forward its free-text instructions, examples, URL or phone overrides.
const channels = {
  communicationStyle: ["communication_style", "ai_communication_style", "ai_text_style", "text_style"],
  webLength: ["ai_web_length", "web_length", "ai_length"], voice: ["ai_voice", "ai_pronoun", "pronoun", "voice"],
  addressMode: ["address_mode", "ai_audience_relation", "audience_relation"], commercialLevel: ["ai_commercial_level", "commercial_level"],
  technicalityLevel: ["ai_technicality_level", "technicality_level", "technicality"], creativity: ["ai_creativity", "creativity", "originality"],
  humorLevel: ["ai_humor_level", "humor_level", "humour_level", "humor", "humour"], mainGoal: ["ai_main_goal", "main_goal", "goal"],
  preferredAngle: ["ai_preferred_angle", "preferred_angle", "angle"], preferredCta: ["preferred_cta", "ai_cta_preference", "cta_preference"],
  emojiLevel: ["emoji_level", "ai_emoji_level", "emojis"],
} satisfies Partial<Record<keyof AiGenerationPreferences, string[]>>;
export const SITE_COMMUNICATION_FIELDS = [...Object.values(channels).flat(), "ai_channel_ctas", "opening_days", "opening_hours", "ai_premium_enabled",
  "ai_custom_instructions", "custom_instructions", "ai_liked_example", "liked_example", "ai_liked_example_2", "liked_example_2"];
type Communication = Partial<Pick<AiGenerationPreferences, keyof typeof channels>> & {
  websiteAction?: string;
  writingPreferences?: ReturnType<typeof siteWritingPreferences>;
};
export type SiteEditorialDna = {
  businessFacts: Record<string, string | string[]>;
  communication: Communication;
  editorialContext?: { commercialQuestions?: string; responseNotes?: string; editorialArea?: string };
};
const item = (value: unknown, max: number) => typeof value === "string" ? value.replace(/[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, " ")
  .replace(/[^\s<>@]+@[^\s<>@]+\.[\p{L}]{2,}|(?:https?:\/\/|www\.)\S+|(?:\+?\d[\s().-]*){7,}/giu, "").replace(/\s+/gu, " ").trim().slice(0, max) : "";

export function siteEditorialDna(profile: NormalizedAiGenerationProfile, stored: Record<string, unknown>): SiteEditorialDna | undefined {
  const { business, memory, preferences } = profile;
  const businessFacts: SiteEditorialDna["businessFacts"] = {};
  for (const [key, value] of Object.entries({
    profession: business.professionCode && business.professionLabel, sector: business.sectorCode && business.sectorLabel,
    specialties: memory.specialties, customerNeeds: memory.customerNeeds, commitments: memory.commitments,
    openingHours: business.openingHours, offersAndArguments: memory.offersAndArguments, keyArguments: memory.keyArguments,
  })) {
    const clean = Array.isArray(value) ? value.slice(0, 6).map(entry => item(entry, 120)).filter(Boolean) : item(value, key === "offersAndArguments" ? 850 : 360);
    if (clean.length) businessFacts[key] = clean;
  }
  const communication: Communication = Object.fromEntries(Object.entries(channels)
    .filter(([key, aliases]) => preferences[key as keyof typeof channels] && aliases.some(alias => typeof stored[alias] === "string" && String(stored[alias]).trim()))
    .map(([key]) => [key, preferences[key as keyof typeof channels]]));
  const ctas = stored.ai_channel_ctas as {site_web?: {choice?: unknown}} | null;
  const writingPreferences = siteWritingPreferences({ ...preferences,
    customInstructions: [preferences.customInstructions, memory.editorialStrategy].filter(Boolean).join(". "),
  });
  if (writingPreferences) communication.writingPreferences = writingPreferences;
  const action = ctas?.site_web?.choice;
  if (typeof action === "string" && ["none", "site", "devis", "appeler", "message", "whatsapp", "custom", "reserver", "commander", "acheter", "inscrire"].includes(action)) communication.websiteAction = action;
  // Objections may describe doubts and counterexamples. Keep them outside
  // the source of verified claims used to validate pricing, results and dates.
  const commercialQuestions = item(memory.proofsAndObjections, 600);
  const responseNotes = item(memory.objectionResponses, 600);
  const editorialArea = item(resolveAiContentLocation(profile)?.primaryArea, 160);
  const editorialContext = {
    ...(commercialQuestions ? { commercialQuestions } : {}),
    ...(responseNotes ? { responseNotes } : {}),
    ...(editorialArea ? { editorialArea } : {}),
  };
  if (!Object.keys(businessFacts).length && !Object.keys(communication).length && !Object.keys(editorialContext).length) return undefined;
  return { businessFacts, communication, ...(Object.keys(editorialContext).length ? { editorialContext } : {}) };
}
