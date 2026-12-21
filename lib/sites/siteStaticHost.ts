import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export type StaticHostScope = { siteId: string; accountId: string; operationId: string; expectedVersion: number };
export type StaticHostFile = { path: string; content: string };
export type StaticHostFileEvidence = { path: string; sha256: string; bytes: number };
export type StaticHostReceipt = { version: number; operationId: string; siteId: string; accountId: string; hostId: string; manifestHash: string; technicalUrl: string; projectHash: string; baseUrl: string; indexable: boolean; pages: { key: string; path: string; url: string }[]; files: StaticHostFileEvidence[]; observedAt: string };
export type StaticHostState = { status: "absent" | "prepared" | "published" | "unknown"; siteId: string; accountId: string; operationId: string; version: number; currentVersion: number; manifestHash: string | null; receipt: StaticHostReceipt | null; retryPublishSafe: boolean; notApplied: boolean; retryProof: Record<string, unknown> | null };
export type StaticHostConfiguration = { id: string; hostingKey: string; endpoint: string; key: string; publicRoot: string; documentRoot: string; verified: true; deletionEnabled?: true };
export class StaticHostError extends Error { constructor(readonly code = "SITE_STATIC_HOST_UNAVAILABLE") { super(code); } }
export const STATIC_HOST_LIMITS = { maximumFiles: 64, maximumFileBytes: 262144, maximumTotalBytes: 1048576, maximumBodyBytes: 2097152 } as const;
const bindings = [
  { id: "ovh-static-001", hostingKey: "inrcycd.cluster100.hosting.ovh.net", endpoint: "https://s-native-001.inrcy.fr/direct/host.php", documentRoot: "inrcy-native-admin-001-fa631376-992c-4120-9dbb-72b03d094a03/direct", publicRoot: "/home/inrcycd/inrcy-native-admin-001-fa631376-992c-4120-9dbb-72b03d094a03/direct" },
  { id: "ovh-static-002", hostingKey: "inrcyew.cluster100.hosting.ovh.net", endpoint: "https://s-native-002.inrcy.fr/direct/host.php", documentRoot: "inrcy-native-admin-002-a1ebacb9-f18e-4b63-a648-d3cd6988494b/direct", publicRoot: "/home/inrcyew/inrcy-native-admin-002-a1ebacb9-f18e-4b63-a648-d3cd6988494b/direct" },
] as const;
const uuid = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(v);
const hex = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/u.test(v);
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
function fail(code = "SITE_STATIC_HOST_INVALID_REQUEST"): never { throw new StaticHostError(code); }
const hash = (v: string) => createHash("sha256").update(v).digest("hex");
export function readStaticHostConfiguration(environment: Record<string, string | undefined> = process.env): StaticHostConfiguration[] {
  if (environment.NODE_TLS_REJECT_UNAUTHORIZED === "0") return [];
  try {
    const raw = environment.INRCY_SITE_STATIC_HOSTS_JSON; if (!raw || Buffer.byteLength(raw) > 32768) return [];
    const rows: unknown = JSON.parse(raw); if (!Array.isArray(rows) || rows.length < 1 || rows.length > 2) return [];
    const seen = new Set<string>(), keys = new Set<string>(), result: StaticHostConfiguration[] = [];
    for (const r of rows) {
      if (!object(r)) return []; const expected = bindings.find(b => b.id === r.id);
      if (!expected || r.verified !== true || Object.entries(expected).some(([k, v]) => r[k] !== v) || typeof r.key !== "string") return [];
      const key = Buffer.from(r.key, "base64"); if (key.length !== 32 || key.toString("base64") !== r.key || seen.has(expected.id) || keys.has(r.key) || r.key === environment.INRCY_CREDENTIALS_SECRET) return [];
      seen.add(expected.id); keys.add(r.key); result.push({ ...expected, key: r.key, verified: true, ...(r.deletionEnabled === true ? { deletionEnabled: true as const } : {}) });
    }
    return result.sort((a, b) => a.id.localeCompare(b.id));
  } catch { return []; }
}
function metadata(host: StaticHostConfiguration, siteId: string) {
  if (!uuid(siteId)) fail(); const suffix = `sites/${siteId}/current/`;
  return { id: host.id, hostingKey: host.hostingKey, technicalUrl: new URL(suffix, host.endpoint).href, assetsBaseUrl: new URL(`assets/${siteId}/`, host.endpoint).href, documentRoot: `${host.documentRoot}/sites/${siteId}/current` };
}
export function selectStaticHost(siteId: string, environment: Record<string, string | undefined> = process.env) {
  if (!uuid(siteId)) fail(); const hosts = readStaticHostConfiguration(environment); if (!hosts.length) fail("SITE_STATIC_HOST_NOT_CONFIGURED");
  return metadata(hosts[createHash("sha256").update(siteId).digest().readUInt32BE(0) % hosts.length], siteId);
}
export function readStaticHosts(environment: Record<string, string | undefined> = process.env) {
  return readStaticHostConfiguration(environment).map(host => ({ id: host.id, hostingKey: host.hostingKey, platformRoot: host.documentRoot.replace(/\/direct$/u, ""), endpoint: host.endpoint,
    getTechnicalUrl: (siteId: string) => metadata(host, siteId).technicalUrl,
    getDocumentRoot: (siteId: string) => metadata(host, siteId).documentRoot,
    getAssetsBaseUrl: (siteId: string, publicationId: string) => { if (!uuid(publicationId)) fail(); return `${metadata(host, siteId).assetsBaseUrl}${publicationId}/`; } }));
}
export function getStaticHost(hostId: string, environment: Record<string, string | undefined> = process.env) {
  const host = readStaticHosts(environment).find(row => row.id === hostId); if (!host) fail("SITE_STATIC_HOST_NOT_CONFIGURED"); return host;
}
function validPath(value: unknown): value is string {
  return typeof value === "string" && value.length <= 200 && /^[a-z0-9][a-z0-9._/-]*$/u.test(value) && value.split("/").length <= 8 && value.split("/").every(v => !!v && v !== "." && v !== ".." && !v.startsWith(".") && !v.endsWith(".")) && (value === "inrcy-manifest.json" || /\.(?:html|css|js|xml|txt)$/u.test(value));
}
export function validateStaticFiles(files: StaticHostFile[]) {
  if (!Array.isArray(files) || files.length < 2 || files.length > STATIC_HOST_LIMITS.maximumFiles) fail();
  const entries = new Map<string, StaticHostFileEvidence>(); let total = 0;
  for (const file of files) {
    if (!object(file) || !validPath(file.path) || typeof file.content !== "string" || file.content.includes("\0") || Buffer.from(file.content).toString("utf8") !== file.content || entries.has(file.path)) fail();
    const bytes = Buffer.byteLength(file.content); if (bytes < 1 || bytes > STATIC_HOST_LIMITS.maximumFileBytes || (total += bytes) > STATIC_HOST_LIMITS.maximumTotalBytes) fail();
    entries.set(file.path, { path: file.path, sha256: hash(file.content), bytes });
  }
  const manifestFile = files.find(f => f.path === "inrcy-manifest.json"); if (!manifestFile || Buffer.byteLength(manifestFile.content) > 32768 || !entries.has("index.html")) fail();
  let manifest: Record<string, unknown>; try { const raw: unknown = JSON.parse(manifestFile.content); if (!object(raw)) fail(); manifest = raw; } catch { fail(); }
  if (manifest.format !== "inrcy-static-site" || manifest.formatVersion !== 1 || manifest.rendererVersion !== 1 || !uuid(manifest.siteId) || !uuid(manifest.publicationId) || !Number.isSafeInteger(manifest.version) || Number(manifest.version) < 1 || !hex(manifest.projectHash) || typeof manifest.baseUrl !== "string" || typeof manifest.indexable !== "boolean" || !Array.isArray(manifest.pages) || manifest.pages.length < 1 || manifest.pages.length > 8 || !Array.isArray(manifest.files) || manifest.files.length !== files.length - 1) fail();
  let base: URL; try { base = new URL(manifest.baseUrl); } catch { fail(); }
  if (base.protocol !== "https:" || base.username || base.password || base.port || base.search || base.hash || !base.pathname.endsWith("/")) fail();
  const seen = new Set<string>(); for (const e of manifest.files) { if (!object(e) || typeof e.path !== "string" || e.path === "inrcy-manifest.json" || seen.has(e.path)) fail(); const actual = entries.get(e.path); if (!actual || actual.sha256 !== e.sha256 || actual.bytes !== e.bytes) fail(); seen.add(e.path); }
  for (const page of manifest.pages) if (!object(page) || typeof page.key !== "string" || typeof page.path !== "string" || !page.path.endsWith(".html") || !entries.has(page.path) || typeof page.url !== "string" || !page.url.startsWith(base.href)) fail();
  return { manifestHash: hash(manifestFile.content), manifest, files: [...entries.values()] };
}
export const staticManifestHash = (files: StaticHostFile[]) => validateStaticFiles(files).manifestHash;
function scope(value: StaticHostScope) { if (!object(value) || !uuid(value.siteId) || !uuid(value.accountId) || !uuid(value.operationId) || !Number.isSafeInteger(value.expectedVersion) || value.expectedVersion < 0 || Object.keys(value).some(k => !["siteId", "accountId", "operationId", "expectedVersion"].includes(k))) fail(); }
export function canDeleteStaticSite(hostId: string, environment: Record<string, string | undefined> = process.env) {
  return readStaticHostConfiguration(environment).some(row => row.id === hostId && row.deletionEnabled === true);
}
type DeleteRequest = StaticHostScope & { publicationId: string; manifestHash: string };
export function deleteStaticSiteFiles(hostId: string, selected: DeleteRequest, signal: AbortSignal) {
  return createStaticHostClient(hostId, signal).remove(selected);
}

export function createStaticHostClient(hostId: string, signal: AbortSignal, options: { environment?: Record<string, string | undefined>; fetcher?: typeof fetch; now?: () => number; nonce?: () => string } = {}) {
  const found = readStaticHostConfiguration(options.environment).find(h => h.id === hostId); if (!found) fail("SITE_STATIC_HOST_NOT_CONFIGURED"); const host: StaticHostConfiguration = found;
  const key = Buffer.from(host.key, "base64"), fetcher = options.fetcher ?? fetch, now = options.now ?? Date.now;
  const mac = (s: string) => createHmac("sha256", key).update(s).digest("hex");
  async function exchange(operation: "prepare" | "read" | "publish" | "remove", selected: StaticHostScope, extra: Record<string, unknown>) {
    scope(selected); signal.throwIfAborted(); const requestId = options.nonce?.() ?? randomBytes(16).toString("hex"), timestamp = String(Math.floor(now() / 1000)); if (!/^[a-f0-9]{32}$/u.test(requestId)) fail();
    const body = JSON.stringify({ version: 1, hostId: host.id, requestId, operation, payload: { ...selected, ...extra } }), requestHash = hash(body); if (Buffer.byteLength(body) > STATIC_HOST_LIMITS.maximumBodyBytes) fail();
    const unknown = operation === "read" ? "SITE_STATIC_HOST_UNAVAILABLE" : "SITE_STATIC_HOST_OUTCOME_UNKNOWN";
    let response: Response; try { response = await fetcher(host.endpoint, { method: "POST", redirect: "error", credentials: "omit", cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(35000)]), headers: { "Content-Type": "application/json", "X-Inrcy-Static-Timestamp": timestamp, "X-Inrcy-Static-Request": requestId, "X-Inrcy-Static-Signature": mac(`inrcy-static-host/request/v1\n${timestamp}\n${requestId}\n${requestHash}`) }, body }); } catch { fail(unknown); }
    const reader = response.body?.getReader(); if (!reader) fail(unknown); let text = "", size = 0; const decoder = new TextDecoder();
    try { for (;;) { const r = await reader.read(); if (r.done) break; if ((size += r.value.byteLength) > 131072) { void reader.cancel().catch(() => undefined); fail(unknown); } text += decoder.decode(r.value, { stream: true }); } text += decoder.decode(); } catch { fail(unknown); } finally { reader.releaseLock(); }
    const stamp = response.headers.get("X-Inrcy-Static-Timestamp") ?? "", signature = response.headers.get("X-Inrcy-Static-Signature") ?? "";
    if (!/^[0-9]{10,12}$/u.test(stamp) || Math.abs(Number(stamp) - Math.floor(now() / 1000)) > 30 || !hex(signature)) fail(unknown);
    const expected = mac(`inrcy-static-host/response/v1\n${stamp}\n${requestId}\n${requestHash}\n${hash(text)}`); if (!timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected, "hex"))) fail(unknown);
    let envelope: unknown; try { envelope = JSON.parse(text); } catch { fail(unknown); }
    if (!object(envelope) || envelope.version !== 1 || envelope.requestId !== requestId || envelope.requestHash !== requestHash) fail(unknown);
    if (envelope.ok !== true) { if (["SITE_STATIC_HOST_CONFLICT", "SITE_STATIC_HOST_INVALID_REQUEST"].includes(String(envelope.code))) fail(String(envelope.code)); fail(unknown); }
    if (!response.ok || !object(envelope.result)) fail(unknown);
    return envelope.result;
  }
  async function remove({ publicationId, manifestHash, ...selected }: DeleteRequest) {
    if (host.deletionEnabled !== true) fail("SITE_STATIC_HOST_NOT_CONFIGURED");
    if (!uuid(publicationId) || !hex(manifestHash) || selected.expectedVersion < 1 || selected.operationId === publicationId) fail();
    const r = await exchange("remove", selected, { publicationId, manifestHash });
    if (r.deleted !== true || r.hostId !== host.id || r.siteId !== selected.siteId || r.accountId !== selected.accountId
      || r.operationId !== selected.operationId || r.version !== selected.expectedVersion || r.publicationId !== publicationId
      || r.manifestHash !== manifestHash) fail("SITE_STATIC_HOST_OUTCOME_UNKNOWN");
    return { deleted: true as const, siteId: selected.siteId, accountId: selected.accountId, operationId: selected.operationId, version: selected.expectedVersion };
  }
  async function call(operation: "prepare" | "read" | "publish", selected: StaticHostScope, extra: Record<string, unknown> = {}): Promise<StaticHostState> {
    const unknown = operation === "read" ? "SITE_STATIC_HOST_UNAVAILABLE" : "SITE_STATIC_HOST_OUTCOME_UNKNOWN";
    const r = await exchange(operation, selected, extra);
    if (!["absent", "prepared", "published", "unknown"].includes(String(r.status)) || r.siteId !== selected.siteId || r.accountId !== selected.accountId || r.operationId !== selected.operationId || !Number.isSafeInteger(r.version) || !Number.isSafeInteger(r.currentVersion) || r.manifestHash !== null && !hex(r.manifestHash)) fail(unknown);
    if (["publish", "prepare"].includes(operation) && r.manifestHash !== extra.manifestHash) fail(unknown);
    if (r.retryPublishSafe === true) {
      const proof = r.retryProof;
      if (operation !== "read" || r.notApplied !== true || r.currentVersion !== selected.expectedVersion || !object(proof) || proof.hostId !== host.id || proof.siteId !== selected.siteId || proof.accountId !== selected.accountId || proof.operationId !== selected.operationId || proof.expectedVersion !== selected.expectedVersion || proof.currentVersion !== selected.expectedVersion || proof.manifestHash !== r.manifestHash || !hex(proof.manifestHash) || proof.currentExpectedPointerVerified !== true || typeof proof.observedAt !== "string" || !Number.isFinite(Date.parse(proof.observedAt)) || Date.parse(proof.observedAt) > now() + 5000 || now() - Date.parse(proof.observedAt) > 60000) fail(unknown);
      const prepared = proof.version === 1 && r.status === "prepared" && proof.publicationIntentPresent === false && proof.newReleaseAbsent === true;
      const staged = proof.version === 2 && r.status === "unknown" && proof.publicationIntentPresent === true && proof.publicationIntentMatches === true && proof.stagedFilesOwnedAndMatching === true && proof.noForeignFiles === true;
      if (!prepared && !staged) fail(unknown);
    }
    if (r.status === "published") { const receipt = r.receipt; if (!object(receipt) || receipt.siteId !== selected.siteId || receipt.accountId !== selected.accountId || receipt.operationId !== selected.operationId || receipt.hostId !== host.id || receipt.version !== selected.expectedVersion + 1 || receipt.manifestHash !== r.manifestHash || receipt.technicalUrl !== metadata(host, selected.siteId).technicalUrl || !hex(receipt.projectHash) || !Array.isArray(receipt.files)) fail(unknown); }
    else if (r.receipt !== null) fail(unknown);
    return r as unknown as StaticHostState;
  }
  return { remove, prepare: (s: StaticHostScope & { manifestHash: string }) => { const { manifestHash, ...selected } = s; if (!hex(manifestHash)) fail(); return call("prepare", selected, { manifestHash }); }, read: (s: StaticHostScope) => call("read", s), publish: (s: StaticHostScope & { manifestHash: string; files: StaticHostFile[] }) => { const { manifestHash, files, ...selected } = s; const checked = validateStaticFiles(files); if (manifestHash !== checked.manifestHash || checked.manifest.siteId !== selected.siteId || checked.manifest.publicationId !== selected.operationId || checked.manifest.version !== selected.expectedVersion + 1 || checked.manifest.assetsBaseUrl !== `${metadata(host, selected.siteId).assetsBaseUrl}${selected.operationId}/`) fail(); return call("publish", selected, { manifestHash, files }); } };
}
