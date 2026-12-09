export type NormalizedSiteDomain = { domain: string; asciiDomain: string };

/** Local IDNA parsing only. This never performs DNS, HTTP or registrar requests. */
export function normalizeSiteDomain(value: unknown): NormalizedSiteDomain | null {
  if (typeof value !== "string") return null;
  const domain = value.trim().normalize("NFC").toLowerCase().replace(/\.$/u, "");
  if (!domain || domain.length > 253 || /[\s/@:#?%\\[\]]|\p{C}/u.test(domain)) return null;
  let asciiDomain: string;
  try { asciiDomain = new URL("https://" + domain).hostname; } catch { return null; }
  const labels = asciiDomain.split("."), tld = labels.at(-1) || "";
  if (asciiDomain.length > 253 || labels.length < 2 || !/^[a-z][a-z0-9-]{1,62}$/u.test(tld)
    || ["localhost", "local", "internal", "invalid", "test", "example", "onion", "arpa"].includes(tld)
    || labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label))) return null;
  return { domain, asciiDomain };
}
