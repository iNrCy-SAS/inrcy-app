import "server-only";
import { getAiProfessionalGenerationContext } from "./boosterGenerationContext.ts";
import { loadAiMediaBrandKit } from "./aiMediaBrandKit.ts";
import { resolveProfessionalCompanyNameFromProfile } from "./professionalBusinessIdentity.ts";
import { resolveAiMediaImageLogoRequest, type AiMediaImageLogoRequest } from "./aiMediaImageLogoPolicy.ts";
import type { DashboardEdition } from "./dashboardEdition.ts";

export type AiMediaImageBrandContext = { companyName: string; hasProfileLogo: boolean };

/** Use the same owned, readable profile logo as generation, never a client flag. */
export async function loadAiMediaImageBrandContext(args: {
  supabase: Parameters<typeof getAiProfessionalGenerationContext>[0]["supabase"]; accountId: string; edition?: DashboardEdition;
}): Promise<AiMediaImageBrandContext> {
  const context = await getAiProfessionalGenerationContext({
    supabase: args.supabase, userId: args.accountId, edition: args.edition, freshProfessional: true,
  });
  const profile = context.profile || {}, business = context.business || {};
  const companyName = resolveProfessionalCompanyNameFromProfile(
    [profile.company_legal_name, profile.companyLegalName, profile.company_name, profile.business_name],
    business.company_legal_name, business.companyLegalName, business.company_name, business.business_name, business.name,
  );
  const brand = await loadAiMediaBrandKit({ accountId: args.accountId, profile: context.profile, requireFreshLogo: true });
  return { companyName, hasProfileLogo: Boolean(brand.logo) };
}

export function withAiMediaImageLogoInput<T extends AiMediaImageLogoRequest>(input: T, context: AiMediaImageBrandContext) {
  return { ...input, officialLogoIncluded: context.hasProfileLogo && resolveAiMediaImageLogoRequest(input, context.companyName) };
}
