import "server-only";
import { getAiProfessionalGenerationContext } from "./boosterGenerationContext.ts";
import { loadAiMediaBrandKit } from "./aiMediaBrandKit.ts";
import { resolveProfessionalCompanyNameFromProfile } from "./professionalBusinessIdentity.ts";
import { aiMediaLogoBrief, resolveAiMediaProfileLogo, type AiMediaImageLogoRequest } from "./aiMediaImageLogoPolicy.ts";
import { getAiMediaGenerationPublicError } from "./aiMediaGenerationPublicErrors.ts";
import type { DashboardEdition } from "./dashboardEdition.ts";

export type AiMediaImageBrandContext = { companyName: string; hasProfileLogo: boolean };

/** Use the same owned, readable profile logo as generation, never a client flag. */
async function loadBrandContext(args: {
  supabase: Parameters<typeof getAiProfessionalGenerationContext>[0]["supabase"]; accountId: string; edition?: DashboardEdition;
}) {
  const context = await getAiProfessionalGenerationContext({
    supabase: args.supabase, userId: args.accountId, edition: args.edition, freshProfessional: true,
  });
  const profile = context.profile || {}, business = context.business || {};
  const companyName = resolveProfessionalCompanyNameFromProfile(
    [profile.company_legal_name, profile.companyLegalName, profile.company_name, profile.business_name],
    business.company_legal_name, business.companyLegalName, business.company_name, business.business_name, business.name,
  );
  const brand = await loadAiMediaBrandKit({ accountId: args.accountId, profile: context.profile, requireFreshLogo: true });
  return { companyName, hasProfileLogo: Boolean(brand.logo), logoIssue: brand.logoIssue };
}

export async function loadAiMediaImageBrandContext(args: Parameters<typeof loadBrandContext>[0]): Promise<AiMediaImageBrandContext> {
  const { companyName, hasProfileLogo } = await loadBrandContext(args);
  return { companyName, hasProfileLogo };
}

/** Recheck on submission, even if a quote was issued before a profile edit. */
export async function prepareAiMediaLogoInput<T extends AiMediaImageLogoRequest>(
  input: T, args: Parameters<typeof loadBrandContext>[0], stage: "quote" | "generate",
) {
  if (input.kind !== "image" && !(input.kind === "video" && /\blogo\b/i.test(aiMediaLogoBrief(input)))) {
    return { imageInput: undefined, issue: null };
  }
  const context = await loadBrandContext(args);
  const { requested, required } = resolveAiMediaProfileLogo(input, context.companyName);
  if (required && !context.hasProfileLogo) {
    console.warn("[ai-media] profile logo unavailable", { stage, kind: input.kind, reason: context.logoIssue || "unknown" });
    return { imageInput: undefined, issue: getAiMediaGenerationPublicError("AI_MEDIA_PROFILE_LOGO_UNAVAILABLE") };
  }
  const imageInput = input.kind === "image" ? { ...input, officialLogoIncluded: context.hasProfileLogo && requested } : undefined;
  return { imageInput, issue: null };
}
