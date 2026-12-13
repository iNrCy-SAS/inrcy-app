import { createHash } from "node:crypto";
import { INR_AGENT_PREFERRED_MEDIA_SOURCES, INR_AGENT_STUDIO_MEDIA_PREFERENCE_STEPS } from "./inrAgentSettings.ts";

/** Before weighted choices the checkpoint stored these settings only as a hash.
 * The old picker had three sources and six slider positions. Recover an exact
 * match for the same slot instead of issuing a different paid request. */
export function readInrAgentFrozenMediaSettings(signature: unknown, criteriaSignature: string) {
  if (typeof signature !== "string" || !/^[a-f0-9]{64}$/.test(signature)) return null;
  for (const kind of ["image", "video"] as const) {
    for (const count of kind === "image" ? [0, 1, 3] : [0, 1]) {
      for (const preferredMediaSource of INR_AGENT_PREFERRED_MEDIA_SOURCES) {
        for (const studioMediaPreferencePercent of INR_AGENT_STUDIO_MEDIA_PREFERENCE_STEPS) {
          const inputs = [criteriaSignature, kind, count, preferredMediaSource, studioMediaPreferencePercent];
          if (createHash("sha256").update(JSON.stringify(inputs)).digest("hex") === signature) {
            return { kind, count, preferredMediaSource, studioMediaPreferencePercent };
          }
        }
      }
    }
  }
  return null;
}
