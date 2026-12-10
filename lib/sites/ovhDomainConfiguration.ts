import "server-only";
import { isIP } from "node:net";
import type { OvhConfiguration, OvhEnvironment, OvhEndpoint } from "./ovh";
import { SiteDomainLaunchError } from "./domainLaunchContracts";

/** Domain mutations never borrow the inventory client's GET-only credentials. */
export function readOvhDomainConfiguration(environment: OvhEnvironment = process.env): OvhConfiguration {
  return {
    endpoint: (environment.OVH_DOMAIN_ENDPOINT?.trim() || "ovh-eu") as OvhEndpoint,
    applicationKey: environment.OVH_DOMAIN_APPLICATION_KEY?.trim() || "",
    applicationSecret: environment.OVH_DOMAIN_APPLICATION_SECRET?.trim() || "",
    consumerKey: environment.OVH_DOMAIN_CONSUMER_KEY?.trim() || "",
  };
}
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
function bad(): never { throw new SiteDomainLaunchError("SITE_DOMAIN_CONFIGURATION_REQUIRED"); }
/** hostingIp may designate the CDN. These addresses match cdn:none/ipLocation:FR. */
export function domainNonCdnHostingAddresses(serviceName: string, value: unknown): { ipv4: string; ipv6: string | null } {
  if (!object(value) || value.serviceName !== serviceName || value.cluster !== serviceName.split(".")[1] || !Array.isArray(value.countriesIp) || value.countriesIp.length > 32) bad();
  const rows = value.countriesIp.filter(row => object(row) && row.country === "FR");
  if (rows.length !== 1 || !object(rows[0]) || typeof rows[0].ip !== "string" || isIP(rows[0].ip) !== 4) bad();
  const row = rows[0], octets = String(row.ip).split(".").map(Number);
  if ([0, 10, 127].includes(octets[0]) || octets[0] >= 224 || octets[0] === 169 && octets[1] === 254 || octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31 || octets[0] === 192 && octets[1] === 168) bad();
  if (row.ipv6 != null && (typeof row.ipv6 !== "string" || isIP(row.ipv6) !== 6 || /^(?:::|f[cd]|fe[89ab]|ff)/iu.test(row.ipv6))) bad();
  return { ipv4: String(row.ip), ipv6: typeof row.ipv6 === "string" ? row.ipv6 : null };
}
