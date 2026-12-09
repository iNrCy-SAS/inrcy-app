import { inflateRawSync } from "node:zlib";
import { createHash } from "node:crypto";
import { SITE_IMPORT_MAX_UPLOAD_BYTES, SITE_IMPORT_MAX_ENTRIES, SITE_IMPORT_MAX_ENTRY_BYTES, SITE_IMPORT_MAX_EXPANDED_BYTES, SITE_IMPORT_MAX_HTML_BYTES } from "./siteImportContracts.ts";
import { SiteImportError } from "./siteImportErrors.ts";

export type SiteImportSourceFile = { path: string; bytes: Buffer };
export type SiteImportSource = { name: string; sha256: string; kind: "html" | "zip"; entryCount: number; expandedBytes: number; files: SiteImportSourceFile[] };
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => { let value = n; for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ value >>> 1 : value >>> 1; return value >>> 0; });
export function siteImportCrc32(bytes: Uint8Array): number { let value = 0xffffffff; for (const byte of bytes) value = crcTable[(value ^ byte) & 255] ^ value >>> 8; return (value ^ 0xffffffff) >>> 0; }
export const siteImportSha256 = (bytes: Uint8Array | string): string => createHash("sha256").update(bytes).digest("hex");
const invalidZip = (): never => { throw new SiteImportError("SITE_IMPORT_INVALID_ZIP"); };

/** A common namespace for archive and relative asset paths, never a filesystem destination. */
export function safeSiteImportPath(value: string, directory = false): string {
  const path = value.normalize("NFC");
  const normalized = path.normalize("NFKC");
  if (!path || path.length > 240 || /[\u0000-\u001f\u007f<>:"|?*\\%\u202a-\u202e\u2066-\u2069]/u.test(normalized) || normalized.startsWith("/") || normalized.includes("//")) throw new SiteImportError("SITE_IMPORT_UNSAFE_PATH");
  const segments = (directory && path.endsWith("/") ? path.slice(0, -1) : path).split("/");
  if (segments.some(segment => !segment || [".", ".."].includes(segment.normalize("NFKC")) || /[. ]$/u.test(segment) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(segment))) throw new SiteImportError("SITE_IMPORT_UNSAFE_PATH");
  return path;
}
function nameFromBytes(bytes: Buffer, utf8: boolean): string {
  if (!utf8 && bytes.some(byte => byte > 127)) throw new SiteImportError("SITE_IMPORT_ZIP_UNSUPPORTED");
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return invalidZip(); }
}
function validateExtra(buffer: Buffer) {
  for (let cursor = 0; cursor < buffer.length;) {
    if (cursor + 4 > buffer.length) invalidZip();
    const tag = buffer.readUInt16LE(cursor), size = buffer.readUInt16LE(cursor + 2); cursor += 4;
    if (tag === 1 || tag === 0x7075) throw new SiteImportError("SITE_IMPORT_ZIP_UNSUPPORTED");
    if (cursor + size > buffer.length) invalidZip(); cursor += size;
  }
}
type Entry = { path: string; name: Buffer; offset: number; compressed: number; size: number; method: number; flags: number; crc: number; directory: boolean };

function readZip(buffer: Buffer): Omit<SiteImportSource, "name" | "sha256" | "kind"> {
  let end = -1;
  for (let index = buffer.length - 22; index >= Math.max(0, buffer.length - 65_557); index--) if (buffer.readUInt32LE(index) === 0x06054b50 && index + 22 + buffer.readUInt16LE(index + 20) === buffer.length) { end = index; break; }
  if (end < 0 || buffer.readUInt16LE(end + 4) || buffer.readUInt16LE(end + 6)) invalidZip();
  const count = buffer.readUInt16LE(end + 10), directoryOffset = buffer.readUInt32LE(end + 16), directorySize = buffer.readUInt32LE(end + 12);
  if (count === 0xffff || directoryOffset === 0xffffffff || directorySize === 0xffffffff) throw new SiteImportError("SITE_IMPORT_ZIP_UNSUPPORTED");
  if (!count || count > SITE_IMPORT_MAX_ENTRIES) throw new SiteImportError("SITE_IMPORT_ARCHIVE_TOO_LARGE");
  if (count !== buffer.readUInt16LE(end + 8) || directoryOffset + directorySize !== end) invalidZip();
  const entries: Entry[] = [], names = new Set<string>(); let cursor = directoryOffset, declaredBytes = 0;
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > end || buffer.readUInt32LE(cursor) !== 0x02014b50) invalidZip();
    const needed = buffer.readUInt16LE(cursor + 6), flags = buffer.readUInt16LE(cursor + 8), method = buffer.readUInt16LE(cursor + 10), crc = buffer.readUInt32LE(cursor + 16);
    const compressed = buffer.readUInt32LE(cursor + 20), size = buffer.readUInt32LE(cursor + 24), nameLength = buffer.readUInt16LE(cursor + 28), extraLength = buffer.readUInt16LE(cursor + 30), commentLength = buffer.readUInt16LE(cursor + 32);
    const offset = buffer.readUInt32LE(cursor + 42), next = cursor + 46 + nameLength + extraLength + commentLength;
    if (needed > 20 || flags & ~0x080e || ![0, 8].includes(method) || buffer.readUInt16LE(cursor + 34) || compressed === 0xffffffff || size === 0xffffffff || offset === 0xffffffff) throw new SiteImportError("SITE_IMPORT_ZIP_UNSUPPORTED");
    if (next > end || !nameLength || nameLength > 512 || offset + 30 > directoryOffset) invalidZip();
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength), decoded = nameFromBytes(name, !!(flags & 0x0800)), isDirectory = decoded.endsWith("/");
    const path = safeSiteImportPath(decoded, isDirectory), collisionKey = path.replace(/\/$/u, "").normalize("NFKC").toLowerCase();
    const unixType = buffer.readUInt32LE(cursor + 38) >>> 16 & 0xf000;
    if (unixType && unixType !== (isDirectory ? 0x4000 : 0x8000)) throw new SiteImportError("SITE_IMPORT_UNSAFE_PATH");
    if (names.has(collisionKey)) invalidZip(); names.add(collisionKey);
    if (size > SITE_IMPORT_MAX_ENTRY_BYTES || compressed > buffer.length || (declaredBytes += size) > SITE_IMPORT_MAX_EXPANDED_BYTES) throw new SiteImportError("SITE_IMPORT_ARCHIVE_TOO_LARGE");
    if (isDirectory && (size !== 0 || compressed !== 0)) invalidZip();
    validateExtra(buffer.subarray(cursor + 46 + nameLength, cursor + 46 + nameLength + extraLength));
    entries.push({ path, name, offset, compressed, size, method, flags, crc, directory: isDirectory }); cursor = next;
  }
  if (cursor !== end) invalidZip();
  entries.sort((a, b) => a.offset - b.offset);
  const files: SiteImportSourceFile[] = []; let expandedBytes = 0, previousEnd = 0;
  for (const entry of entries) {
    if (entry.offset !== previousEnd || buffer.readUInt32LE(entry.offset) !== 0x04034b50) invalidZip();
    const flags = buffer.readUInt16LE(entry.offset + 6), method = buffer.readUInt16LE(entry.offset + 8), localCrc = buffer.readUInt32LE(entry.offset + 14), localCompressed = buffer.readUInt32LE(entry.offset + 18), localSize = buffer.readUInt32LE(entry.offset + 22);
    const nameLength = buffer.readUInt16LE(entry.offset + 26), extraLength = buffer.readUInt16LE(entry.offset + 28), start = entry.offset + 30 + nameLength + extraLength, finish = start + entry.compressed;
    if (flags !== entry.flags || method !== entry.method || finish > directoryOffset || !buffer.subarray(entry.offset + 30, entry.offset + 30 + nameLength).equals(entry.name)) invalidZip();
    validateExtra(buffer.subarray(entry.offset + 30 + nameLength, start));
    if (flags & 8) {
      if (![0, entry.crc].includes(localCrc) || ![0, entry.compressed].includes(localCompressed) || ![0, entry.size].includes(localSize)) invalidZip();
      const descriptor = finish + (finish + 4 <= directoryOffset && buffer.readUInt32LE(finish) === 0x08074b50 ? 4 : 0);
      if (descriptor + 12 > directoryOffset || buffer.readUInt32LE(descriptor) !== entry.crc || buffer.readUInt32LE(descriptor + 4) !== entry.compressed || buffer.readUInt32LE(descriptor + 8) !== entry.size) invalidZip();
      previousEnd = descriptor + 12;
    } else { if (localCrc !== entry.crc || localCompressed !== entry.compressed || localSize !== entry.size) invalidZip(); previousEnd = finish; }
    if (entry.directory) continue;
    const data = buffer.subarray(start, finish), maximum = Math.min(SITE_IMPORT_MAX_ENTRY_BYTES, SITE_IMPORT_MAX_EXPANDED_BYTES - expandedBytes, entry.size);
    let bytes: Buffer;
    try {
      // The inflater itself enforces the real output ceiling, including when a hostile ZIP lies about its sizes.
      bytes = method === 0 ? data : inflateRawSync(data, { maxOutputLength: Math.max(1, maximum) });
    } catch { throw new SiteImportError("SITE_IMPORT_ARCHIVE_TOO_LARGE"); }
    if (bytes.length > maximum || bytes.length !== entry.size || siteImportCrc32(bytes) !== entry.crc) invalidZip();
    expandedBytes += bytes.length;
    files.push({ path: entry.path, bytes });
  }
  if (previousEnd !== directoryOffset) invalidZip();
  return { entryCount: count, expandedBytes, files };
}
export function readSiteImportSource(input: Uint8Array, filename: string): SiteImportSource {
  if (!input.byteLength) throw new SiteImportError("SITE_IMPORT_INVALID_FILE");
  if (input.byteLength > SITE_IMPORT_MAX_UPLOAD_BYTES) throw new SiteImportError("SITE_IMPORT_FILE_TOO_LARGE", 413);
  if (typeof filename !== "string" || filename.length > 180 || /[\u0000-\u001f\u007f/\\<>\u202a-\u202e\u2066-\u2069]/u.test(filename)) throw new SiteImportError("SITE_IMPORT_INVALID_FILE");
  const buffer = Buffer.from(input), name = filename.normalize("NFC"), sha256 = siteImportSha256(buffer);
  if (/\.zip$/iu.test(name)) { if (buffer.length < 22 || buffer.readUInt32LE(0) !== 0x04034b50) invalidZip(); return { name, sha256, kind: "zip", ...readZip(buffer) }; }
  if (!/\.html?$/iu.test(name)) throw new SiteImportError("SITE_IMPORT_UNSUPPORTED_FILE", 415);
  if (buffer.length > SITE_IMPORT_MAX_HTML_BYTES) throw new SiteImportError("SITE_IMPORT_FILE_TOO_LARGE", 413);
  return { name, sha256, kind: "html", entryCount: 1, expandedBytes: buffer.length, files: [{ path: safeSiteImportPath(name), bytes: buffer }] };
}
