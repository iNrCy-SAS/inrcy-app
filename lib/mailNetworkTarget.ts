import "server-only";
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { MailConnectionError } from "@/lib/mailConnectionErrors";

const blockedV4 = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blockedV4.addSubnet(address, prefix, "ipv4");

const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
const blockedV6 = new BlockList();
// Special-purpose, documentation, Teredo and 6to4 addresses are not mail destinations.
for (const [address, prefix] of [
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20],
] as const) blockedV6.addSubnet(address, prefix, "ipv6");

export function isPublicMailAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blockedV4.check(address, "ipv4");
  // This also excludes mapped IPv4, NAT64, link-local, unique-local and scoped IPs.
  return family === 6 && !address.includes("%")
    && globalV6.check(address, "ipv6") && !blockedV6.check(address, "ipv6");
}

export function validateMailHost(input: unknown): string {
  const hostname = typeof input === "string" ? input.trim().toLowerCase().replace(/\.$/, "") : "";
  if (!hostname || hostname.length > 253) throw new MailConnectionError("MAIL_INVALID_HOST");
  if (isIP(hostname)) {
    if (!isPublicMailAddress(hostname)) throw new MailConnectionError("MAIL_BLOCKED_HOST");
    return hostname;
  }
  const labels = hostname.split(".");
  if (labels.length < 2 || labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    || /^[\d.]+$/.test(hostname) || /^0x[\da-f]+$/i.test(labels[0])) {
    throw new MailConnectionError("MAIL_INVALID_HOST");
  }
  if (/\.(?:localhost|local|internal|home|lan|test|invalid)$/.test(hostname)) {
    throw new MailConnectionError("MAIL_BLOCKED_HOST");
  }
  return hostname;
}

export function validateMailPort(input: unknown): number {
  const port = typeof input === "number" || typeof input === "string" ? Number(input) : NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new MailConnectionError("MAIL_INVALID_PORT");
  return port;
}

export type MailNetworkTarget = { hostname: string; address: string; family: 4 | 6; port: number };

/** Validate every DNS answer, then give transports an IP so they cannot re-resolve it. */
export async function resolveMailNetworkTarget(host: unknown, requestedPort: unknown): Promise<MailNetworkTarget> {
  const hostname = validateMailHost(host);
  const port = validateMailPort(requestedPort);
  const literalFamily = isIP(hostname);
  if (literalFamily === 4 || literalFamily === 6) return { hostname, address: hostname, family: literalFamily, port };

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const addresses = await Promise.race([
      lookup(hostname, { all: true, verbatim: true }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new MailConnectionError("MAIL_DNS_TIMEOUT")), 10_000);
      }),
    ]);
    if (!addresses.length) throw new MailConnectionError("MAIL_DNS_FAILED");
    if (addresses.some(answer => !isPublicMailAddress(answer.address))) {
      throw new MailConnectionError("MAIL_BLOCKED_HOST");
    }
    // Prefer IPv4, as Nodemailer normally does, while supporting IPv6-only mail servers.
    const selected = addresses.find(answer => answer.family === 4) || addresses[0];
    return { hostname, address: selected.address, family: isIP(selected.address) as 4 | 6, port };
  } catch (error) {
    if (error instanceof MailConnectionError) throw error;
    throw new MailConnectionError("MAIL_DNS_FAILED");
  } finally {
    if (timer) clearTimeout(timer);
  }
}
