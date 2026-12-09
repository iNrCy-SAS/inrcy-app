import assert from "node:assert/strict";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

/** Execute the real profile/name/logo decision with only stored service data substituted. */
export function imageBrandContextRuntime(options: { hasLogo?: boolean; companyName?: string; observe?: (args: unknown) => void } = {}) {
  return runtimeModules({
    "./boosterGenerationContext.ts": { getAiProfessionalGenerationContext: async (args: { userId: string; freshProfessional: boolean }) => {
      assert.equal(args.freshProfessional, true);
      options.observe?.(args);
      return { profile: { company_name: options.companyName || "Atelier Test" }, business: null };
    } },
    "./aiMediaBrandKit.ts": { loadAiMediaBrandKit: async (args: { requireFreshLogo: boolean }) => {
      assert.equal(args.requireFreshLogo, true);
      return { logo: options.hasLogo ? Buffer.from("owned-readable-profile-logo") : null };
    } },
  })<typeof import("../../lib/aiMediaImageBrandContextServer.ts")>("lib/aiMediaImageBrandContextServer.ts");
}
