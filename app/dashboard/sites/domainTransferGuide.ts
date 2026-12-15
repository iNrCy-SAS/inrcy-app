import { normalizeSiteDomain } from "@/lib/sites/domainName";

// A local checklist only. No account credentials, payment, ownership or registrar status.
export type TransferStep = 1 | 2 | 3;
export type TransferGuide = { domain: string; step: TransferStep };
export const OVH_TRANSFER_ORDER = "https://www.ovhcloud.com/fr/domains/domain-transfer/";
export const OVH_TRANSFER_HELP = "https://docs.ovhcloud.com/fr/guides/web-cloud/domains/transfer-incoming-generic-domain";

export function transferStorageKey(projectKey: string | null, account: string) {
  return projectKey && account ? `${projectKey}:transfer-guide:v1:${account}` : null;
}

export function loadTransferGuide(key: string | null): TransferGuide | null {
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw || raw.length > 512) return null;
    const data = JSON.parse(raw);
    if (!data || ![1, 2, 3].includes(data.step) || typeof data.domain !== "string"
      || normalizeSiteDomain(data.domain)?.asciiDomain !== data.domain) return null;
    return { domain: data.domain, step: data.step };
  } catch { return null; }
}

export function rememberTransferGuide(key: string | null, guide: TransferGuide | null): boolean {
  if (!key) return false;
  try {
    if (guide) localStorage.setItem(key, JSON.stringify({ domain: guide.domain, step: guide.step }));
    else localStorage.removeItem(key);
    return true;
  } catch { return false; }
}

// Keep the public-suffix catalogue out of the initial dashboard bundle.
// Only an exact registrable root can be transferred. DNS connection still accepts subdomains.
export async function isTransferRoot(domain: string) {
  const { parse } = await import("tldts");
  const parsed = parse(domain, { allowPrivateDomains: true });
  return parsed.isIcann === true && !parsed.isPrivate && parsed.domain === domain;
}
