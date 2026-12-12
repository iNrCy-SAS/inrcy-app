import type { SiteAccess } from "@/lib/sites/access";
import type { SiteGeneratedProject } from "@/lib/sites/generationContracts";
import { readSiteImportSource } from "./siteImportArchive.ts";
import { analyzeSiteImportSource } from "./siteImportHtml.ts";
import { convertSiteImport } from "./siteImportConversion.ts";
import { SiteImportError } from "./siteImportErrors.ts";
import { SITE_IMPORT_MAX_UPLOAD_BYTES, SITE_IMPORT_MAX_ASSETS, SITE_IMPORT_MAX_ASSET_RESPONSE_BYTES, type SiteImportAnalysisResult, type SiteImportConversionResult } from "./siteImportContracts.ts";

export type SiteImportDependencies = {
  requireAccess(request: Request): Promise<SiteAccess>;
  assertMutation(request: Request, access: SiteAccess): Promise<Response | null>;
  revalidate(request: Request, access: SiteAccess): Promise<void>;
  normalizeRaster(bytes: Buffer): Promise<{ buffer: Buffer; width: number; height: number }>;
  validateProject(value: unknown): SiteGeneratedProject | null;
  attestApprovedProject(project: SiteGeneratedProject, accountId: string, sourceHash: string): SiteGeneratedProject;
  claimBase(access: SiteAccess, project: SiteGeneratedProject, sourceHash: string, signal: AbortSignal): Promise<string>;
};
const MAX_MAPPING_BYTES = 262_144;
const MAX_BODY_BYTES = SITE_IMPORT_MAX_UPLOAD_BYTES + MAX_MAPPING_BYTES + 16_384;

/** Count actual streamed bytes first. request.formData() never receives an unbounded network body. */
export async function readBoundedSiteImportForm(request: Request): Promise<FormData> {
  const type = request.headers.get("content-type") || "";
  if (!/^multipart\/form-data;\s*boundary=(?:[A-Za-z0-9'()+_,.\/:=?-]{1,100}|"[A-Za-z0-9'()+_,.\/:=?-]{1,100}")$/iu.test(type)) throw new SiteImportError("SITE_IMPORT_INVALID_FILE", 415);
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d{1,12}$/u.test(declared) || Number(declared) > MAX_BODY_BYTES)) throw new SiteImportError("SITE_IMPORT_FILE_TOO_LARGE", 413);
  const reader = request.body?.getReader(); if (!reader) throw new SiteImportError("SITE_IMPORT_INVALID_FILE");
  const timeout = AbortSignal.timeout(30_000), signal = AbortSignal.any([request.signal, timeout]), chunks: Uint8Array[] = [];
  const cancel = () => { void reader.cancel().catch(() => undefined); }; signal.addEventListener("abort", cancel, { once: true });
  let total = 0;
  try {
    signal.throwIfAborted();
    while (true) { const { value, done } = await reader.read(); signal.throwIfAborted(); if (done) break; total += value.byteLength; if (total > MAX_BODY_BYTES) { cancel(); throw new SiteImportError("SITE_IMPORT_FILE_TOO_LARGE", 413); } chunks.push(value); }
    try { return await new Request("https://import.invalid/", { method: "POST", headers: { "content-type": type }, body: Buffer.concat(chunks) }).formData(); }
    catch { throw new SiteImportError("SITE_IMPORT_INVALID_FILE"); }
  } finally { signal.removeEventListener("abort", cancel); reader.releaseLock(); }
}

export async function importSiteFileWith(request: Request, dependencies: SiteImportDependencies): Promise<SiteImportAnalysisResult | SiteImportConversionResult<SiteGeneratedProject> | Response> {
  const access = await dependencies.requireAccess(request), limited = await dependencies.assertMutation(request, access); if (limited) return limited;
  request.signal.throwIfAborted();
  const form = await readBoundedSiteImportForm(request), fields = [...form.keys()];
  if (fields.some(field => !["file", "action", "mapping"].includes(field)) || form.getAll("file").length !== 1 || form.getAll("action").length !== 1 || form.getAll("mapping").length > 1) throw new SiteImportError("SITE_IMPORT_INVALID_FILE");
  const file = form.get("file"), action = form.get("action"), rawMapping = form.get("mapping");
  if (!(file instanceof File) || !["analyze", "convert"].includes(String(action)) || action === "analyze" && rawMapping !== null || action === "convert" && typeof rawMapping !== "string") throw new SiteImportError("SITE_IMPORT_INVALID_FILE");
  if (!file.size || file.size > SITE_IMPORT_MAX_UPLOAD_BYTES) throw new SiteImportError("SITE_IMPORT_FILE_TOO_LARGE", 413);
  const mime = file.type.toLowerCase();
  if (mime && !["text/html", "text/plain", "application/zip", "application/x-zip-compressed", "application/octet-stream"].includes(mime)) throw new SiteImportError("SITE_IMPORT_UNSUPPORTED_FILE", 415);
  const source = readSiteImportSource(new Uint8Array(await file.arrayBuffer()), file.name), analysis = analyzeSiteImportSource(source);
  request.signal.throwIfAborted(); await dependencies.revalidate(request, access);
  if (action === "convert") {
    if (typeof rawMapping !== "string" || Buffer.byteLength(rawMapping) > MAX_MAPPING_BYTES) throw new SiteImportError("SITE_IMPORT_INVALID_MAPPING");
    let mapping: unknown; try { mapping = JSON.parse(rawMapping); } catch { throw new SiteImportError("SITE_IMPORT_INVALID_MAPPING"); }
    const converted = convertSiteImport(analysis, mapping), project = dependencies.validateProject(converted.project);
    if (!project) throw new SiteImportError("SITE_IMPORT_INVALID_MAPPING");
    request.signal.throwIfAborted(); await dependencies.revalidate(request, access);
    // Conversion has just re-extracted the file and validated every mapping/acknowledgement.
    const candidate = dependencies.attestApprovedProject(project, access.accountId, converted.sourceHash);
    const projectId = await dependencies.claimBase(access,project,converted.sourceHash,request.signal);
    const approved = projectId === project.id ? candidate : dependencies.attestApprovedProject({...project,id:projectId}, access.accountId, converted.sourceHash);
    return { ok: true, accountId: access.accountId, ...converted, project: approved };
  }
  const byPath = new Map(source.files.map(file => [file.path, file.bytes])), referenced = new Set(analysis.pages.flatMap(page => page.images.map(image => image.path).filter((path): path is string => !!path)));
  const candidates = [...analysis.assets].sort((a, b) => Number(referenced.has(b.path)) - Number(referenced.has(a.path)));
  let normalizedBytes = 0, tried = 0;
  for (const asset of candidates) {
    request.signal.throwIfAborted();
    if (++tried > SITE_IMPORT_MAX_ASSETS) continue;
    try {
      const normalized = await dependencies.normalizeRaster(byPath.get(asset.path)!);
      if (!normalized.buffer.length || normalizedBytes + normalized.buffer.length > SITE_IMPORT_MAX_ASSET_RESPONSE_BYTES) continue;
      normalizedBytes += normalized.buffer.length; asset.normalized = { base64: normalized.buffer.toString("base64"), width: normalized.width, height: normalized.height };
    } catch { /* The individual image is identified below. */ }
  }
  for (const asset of candidates) if (!asset.normalized) analysis.issues.push({ code:"images_unavailable", count:1, path:asset.path });
  // Keep the response bounded as well; large normalized photos stay explicitly excluded, never silently dropped.
  for (const asset of [...candidates].reverse()) {
    if (Buffer.byteLength(JSON.stringify(analysis)) <= 4 * 1024 * 1024) break;
    if (asset.normalized) { asset.normalized = null; analysis.issues.push({ code: "images_unavailable", count: 1, path: asset.path }); }
  }
  if (Buffer.byteLength(JSON.stringify(analysis)) > 4 * 1024 * 1024) throw new SiteImportError("SITE_IMPORT_HTML_TOO_COMPLEX");
  request.signal.throwIfAborted(); await dependencies.revalidate(request, access);
  return { ok: true, accountId: access.accountId, analysis };
}
