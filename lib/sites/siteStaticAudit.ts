import "server-only";
import { createHash } from "node:crypto";
import type { StaticPublicationRow } from "./siteStaticContracts";
import { requestPublicHttpsText, requestPublicHttpsJsonText, requestPublicHttpsCssText } from "./remoteHttp";
import { domainHash, domainRecord } from "./domainLaunchState";
import { SiteDomainLaunchError } from "./domainLaunchContracts";
import { SITE_FONT_FILES } from "./siteAssetNames";

const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
function fail(): never { throw new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED", 503); }
type Manifest = { siteId: string; publicationId: string; projectHash: string; version: number; indexable: boolean;
  baseUrl: string; assetsBaseUrl: string; files: { path: string; sha256: string; bytes: number }[] };
async function manifest(publicUrl: string, publication: StaticPublicationRow, signal: AbortSignal): Promise<Manifest> {
  const response = await requestPublicHttpsJsonText(publicUrl + "inrcy-manifest.json", { signal, timeoutMs: 10000, maxBytes: 65536 });
  if (response.status !== 200 || !publication.manifest_hash || sha(response.text) !== publication.manifest_hash) fail();
  let raw: unknown;
  try { raw = JSON.parse(response.text); } catch { fail(); }
  const value = domainRecord(raw);
  if (!value || value.format !== "inrcy-static-site" || value.formatVersion !== 1 || value.siteId !== publication.site_id
    || value.publicationId !== publication.id || value.version !== publication.version || value.projectHash !== publication.project_hash
    || value.baseUrl !== publication.base_url || value.indexable !== publication.indexable || !Array.isArray(value.files) || value.files.length > 32
    || !Array.isArray(value.pages) || value.pages.length !== publication.pages.length || value.pages.length !== publication.project.pages.length || value.pages.length < 3 || value.pages.length > 8
    || typeof value.assetsBaseUrl !== "string") fail();
  let assets: URL;
  try { assets = new URL(value.assetsBaseUrl); } catch { fail(); }
  if (assets.protocol !== "https:" || assets.username || assets.password || assets.port || assets.search || assets.hash || assets.href !== value.assetsBaseUrl
    || assets.pathname !== `/direct/assets/${publication.site_id}/${publication.id}/`) fail();
  for (let index = 0; index < value.pages.length; index++) {
    const page = domainRecord(value.pages[index]), expected = publication.pages[index], key = publication.project.pages[index].id;
    const path = key === "home" ? "index.html" : `${key}/index.html`, url = new URL(key === "home" ? "./" : `${key}/`, publication.base_url).href;
    if (!page || page.key !== key || page.path !== path || page.url !== url || expected.key !== key || expected.path !== path || expected.url !== url) fail();
  }
  const paths = new Set<string>();
  const fontPaths = SITE_FONT_FILES.map(name => "assets/" + name);
  for (const entry of value.files) {
    const file = domainRecord(entry);
    if (!file || typeof file.path !== "string" || !(fontPaths.includes(file.path) || /^(?:index\.html|(?:services|service2|service3|area|about|approach|faq|contact)\/index\.html|assets\/site\.css|sitemap\.xml|robots\.txt)$/u.test(file.path))
      || typeof file.sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(file.sha256) || !Number.isSafeInteger(file.bytes) || Number(file.bytes) < 1 || Number(file.bytes) > 262144 || paths.has(file.path)) fail();
    paths.add(file.path);
  }
  const expectedPaths = [...publication.pages.map(page => page.path), "assets/site.css", "sitemap.xml", "robots.txt"];
  if (fontPaths.some(path => paths.has(path))) expectedPaths.push(...fontPaths);
  if (paths.size !== expectedPaths.length || !expectedPaths.every(path => paths.has(path))) fail();
  return value as unknown as Manifest;
}
/** Proves the exact site/release through the requested domain with strict TLS and DNS/socket checks. */
export async function verifyStaticDomainIdentity(publicUrl: string, publication: StaticPublicationRow, signal: AbortSignal): Promise<boolean> {
  try { await manifest(publicUrl, publication, signal); return true; } catch { return false; }
}
/** Hashes the real served HTML and SEO artifacts, not just a successful homepage or provider task. */
export async function auditStaticDomainPublication(publicUrl: string, publication: StaticPublicationRow, signal: AbortSignal): Promise<string> {
  if (publication.base_url !== publicUrl || publication.status !== "applied") fail();
  const release = await manifest(publicUrl, publication, signal), checks: { path: string; hash: string }[] = [];
  for (const css of release.files.filter(file => file.path.startsWith("assets/"))) {
    const style = await requestPublicHttpsCssText(release.assetsBaseUrl + css.path.slice("assets/".length), { signal, timeoutMs: 10000, maxBytes: 262144 });
    if (style.status !== 200 || sha(style.text) !== css.sha256 || Buffer.byteLength(style.text, "utf8") !== css.bytes) fail();
    checks.push({ path: css.path, hash: css.sha256 });
  }
  for (const page of publication.pages) {
    const expected = release.files.find(file => file.path === page.path);
    if (!expected || new URL(page.url).origin !== new URL(publicUrl).origin) fail();
    const response = await requestPublicHttpsText(page.url, { signal, timeoutMs: 10000, maxBytes: 524288 });
    if (response.status !== 200 || sha(response.text) !== expected.sha256 || Buffer.byteLength(response.text, "utf8") !== expected.bytes
      || publication.indexable && /\b(?:noindex|none)\b/iu.test(response.headers.get("x-robots-tag") ?? "")) fail();
    checks.push({ path: page.path, hash: expected.sha256 });
  }
  for (const path of ["sitemap.xml", "robots.txt"]) {
    const expected = release.files.find(file => file.path === path);
    if (!expected) fail();
    const response = await requestPublicHttpsText(publicUrl + path, { signal, timeoutMs: 10000, maxBytes: 65536 });
    if (response.status !== 200 || sha(response.text) !== expected.sha256 || Buffer.byteLength(response.text, "utf8") !== expected.bytes) fail();
    checks.push({ path, hash: expected.sha256 });
  }
  return domainHash({ version: 1, siteId: publication.site_id, publicationId: publication.id, manifestHash: publication.manifest_hash, publicUrl, checks });
}
