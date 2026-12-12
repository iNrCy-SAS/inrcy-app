import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { SiteImageGenerationInput } from "./imageContracts";

const fields = [
  "contractVersion", "requestId", "source", "operation", "creationMode", "kind", "imageEngine", "format",
  "freePrompt", "useBusinessDna", "withText", "logoMode", "inspirationImages", "expectedCredits",
  "creditTariffVersion", "creditQuoteId",
] as const;

/** Hash only the exact, flat Sites payload. JSON property order is immaterial. */
export function siteImageGrantBodyHash(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (Object.keys(body).length !== fields.length || !fields.every(key => Object.hasOwn(body, key))
    || body.contractVersion !== 4 || body.source !== "studio" || body.operation !== "generate" || body.creationMode !== "free"
    || body.kind !== "image" || body.imageEngine !== "flux" || body.format !== "landscape"
    || body.useBusinessDna !== true || body.withText !== false || body.logoMode !== "none"
    || !Array.isArray(body.inspirationImages) || body.inspirationImages.length !== 0
    || typeof body.freePrompt !== "string" || body.freePrompt.length > 6000 || !body.freePrompt.trim()
    || typeof body.requestId !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(body.requestId)
    || !Number.isSafeInteger(body.expectedCredits) || Number(body.expectedCredits) < 1
    || typeof body.creditTariffVersion !== "string" || body.creditTariffVersion.length > 100
    || typeof body.creditQuoteId !== "string" || !/^[a-f0-9]{64}$/u.test(body.creditQuoteId)) return null;
  return createHash("sha256").update(JSON.stringify(fields.map(key => body[key]))).digest("hex");
}

function signature(accountId: string, digest: string): Buffer | undefined {
  const secret = process.env.INRCY_CREDENTIALS_SECRET;
  if (!secret || secret.length < 24) return undefined;
  return createHmac("sha256", secret).update(JSON.stringify(["inrcy.site-image.rate.v1", accountId, digest])).digest();
}

/** This receipt selects a burst allowance only. The existing job ID, quote, wallet and ownership checks still apply. */
export function createSiteImageGrant(accountId: string, request: SiteImageGenerationInput): string | undefined {
  const digest = siteImageGrantBodyHash({ ...request, contractVersion: 4 });
  if (!digest) return undefined;
  const mac = signature(accountId, digest);
  return mac && `s1.${digest}.${mac.toString("hex")}`;
}

export function verifiedSiteImageGrantHash(accountId: string, header: string): string | null {
  if (header.length !== 132) return null;
  const match = /^s1\.([a-f0-9]{64})\.([a-f0-9]{64})$/u.exec(header);
  if (!match) return null;
  const expected = signature(accountId, match[1]);
  return expected && timingSafeEqual(expected, Buffer.from(match[2], "hex")) ? match[1] : null;
}

export type SitePhotoFunding = { projectId: string; projectHash: string; slot: number | null; unlimited?: true };

function fundingSignature(accountId: string, encoded: string, bodyHash: string) {
  const secret = process.env.INRCY_CREDENTIALS_SECRET;
  if (!secret || secret.length < 24) throw new Error("site_photo_signature_unavailable");
  return createHmac("sha256", secret).update(JSON.stringify(["inrcy.site-photo.v2", accountId, encoded, bodyHash])).digest();
}

export function createFundedSiteImageGrant(accountId: string, request: SiteImageGenerationInput, funding: SitePhotoFunding): string {
  const bodyHash = siteImageGrantBodyHash({ ...request, contractVersion: 4 });
  if (!bodyHash) throw new Error("site_photo_request_invalid");
  const encoded = Buffer.from(JSON.stringify(funding)).toString("base64url");
  return `s2.${encoded}.${fundingSignature(accountId,encoded,bodyHash).toString("hex")}`;
}

export function verifyFundedSiteImageGrant(accountId: string, header: string, body: unknown) {
  const match = /^s2\.([A-Za-z0-9_-]{1,950})\.([a-f0-9]{64})$/.exec(header);
  const bodyHash = siteImageGrantBodyHash(body);
  if (!match || !bodyHash || !timingSafeEqual(fundingSignature(accountId,match[1],bodyHash),Buffer.from(match[2],"hex"))) return null;
  const funding: SitePhotoFunding = JSON.parse(Buffer.from(match[1],"base64url").toString("utf8"));
  if (!funding || typeof funding.projectId !== "string" || !funding.projectId || funding.projectId.length > 100
    || funding.unlimited !== undefined && (funding.unlimited !== true || funding.slot !== null)
    || !/^[a-f0-9]{64}$/.test(funding.projectHash) || funding.slot !== null && (!Number.isInteger(funding.slot) || funding.slot < 0 || funding.slot >= 30)) return null;
  return { ...funding, bodyHash };
}
