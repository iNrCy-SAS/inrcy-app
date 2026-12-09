/** Approved publisher code capability pin, including all six manifest assets. */
export const COMMON_POOL_REQUIRED_PUBLISHER_EVIDENCE = {
  "publisherRelease": "4.1",
  "publisherManifestSha256": "04081bd6ba27096d1dadeb82eaca4ebf8ada7af6659789857d49d1b83adf4eb1",
  "projectMaxPages": 6,
  "publisherPageIds": [
    "home",
    "services",
    "about",
    "approach",
    "faq",
    "contact"
  ],
  "publisherCapabilitiesHash": "2df3b9e27b072d33faf9447b8ef1be51ea7c685e0d878f2d3ef642d7cdcf2963"
} as const;
export type CommonPoolPublisherEvidence = {
  publisherRelease: "4.1"; publisherManifestSha256: string; projectMaxPages: 6;
  publisherPageIds: readonly ["home", "services", "about", "approach", "faq", "contact"];
  publisherCapabilitiesHash: string;
};
export function isCommonPoolPublisherEvidence(value: unknown): value is CommonPoolPublisherEvidence {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v=value as Record<string,unknown>, expected=COMMON_POOL_REQUIRED_PUBLISHER_EVIDENCE;
  return v.publisherRelease === expected.publisherRelease && v.publisherManifestSha256 === expected.publisherManifestSha256
    && v.projectMaxPages === expected.projectMaxPages && v.publisherCapabilitiesHash === expected.publisherCapabilitiesHash
    && Array.isArray(v.publisherPageIds) && v.publisherPageIds.length === expected.publisherPageIds.length
    && v.publisherPageIds.every((id,index) => id === expected.publisherPageIds[index]);
}
