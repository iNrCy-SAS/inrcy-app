import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const bucket = "inrcy-pro-media";
const root = "users/customer/image/2026/";
const staged = root + "1234567890123-001-abcde123-4-file.jpg";
const original = root + "first.jpg";
const upload = { accountId: "customer", mediaType: "image" as const, sizeBytes: 4, storagePath: staged, tags: ["tag"] };
const item = {
  id: "original", storage_path: original, user_id: "customer", bucket_name: bucket,
  media_type: "image", size_bytes: 4, tags: ["tag"], source: "mediatheque", is_active: true,
  upload_status: "uploaded", original_deleted_at: null, original_retention_until: null,
};
const script = ts.transpileModule(readFileSync(new URL("../../lib/mediaLibraryImportReuse.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function fixture(rows: Record<string, unknown>[], files: Record<string, string> = {}) {
  const reads: string[] = [];
  const removed: string[] = [];
  const db = {
    from(table: string) {
      assert.equal(table, "pro_media_library");
      let candidates = rows;
      const filter = (key: string, value: unknown) => {
        candidates = candidates.filter(row => row[key] === value);
        return query;
      };
      const query = {
        select() { return this; }, order() { return this; }, eq: filter, is: filter,
        range(start: number, end: number) { return { data: candidates.slice(start, end + 1) }; },
        limit(n: number) { return { data: candidates.slice(0, n) }; },
      };
      return query;
    },
    storage: {
      from(name: string) {
        assert.equal(name, bucket);
        return {
          download(path: string) {
            reads.push(path);
            return { asStream: async () => ({ data: path in files ? new Blob([files[path]]).stream() : null }) };
          },
          async remove(paths: string[]) { removed.push(...paths); },
        };
      },
    },
  };
  const record = { exports: {} };
  new Function("exports", "require", script)(record.exports, (name: string) => {
    if (name === "node:crypto") return crypto;
    assert.equal(name, "@/lib/supabaseAdmin");
    return { supabaseAdmin: db };
  });
  return { runtime: record.exports as typeof import("../../lib/mediaLibraryImportReuse.ts"), reads, removed };
}

test("reuses identical renamed originals after the first page even without a saved digest", async () => {
  const skipped = Array.from({ length: 40 }, () => ({ ...item, tags: [] }));
  const { runtime, reads } = fixture([...skipped, item], { [original]: "jpeg", [staged]: "jpeg" });
  assert.equal((await runtime.findReusableLibraryUpload(upload))?.id, item.id);
  assert.deepEqual(reads, [staged, original]);
});

test("never trusts size, an old digest, a partial read or an unavailable original", async () => {
  const content_hash_sha256 = crypto.createHash("sha256").update("jpeg").digest("hex");
  for (const contents of ["Jpeg", "jpe", "jpeg!", null]) {
    const files: Record<string, string> = { [staged]: "jpeg" };
    if (contents) files[original] = contents;
    const { runtime } = fixture([{ ...item, content_hash_sha256 }], files);
    assert.equal(await runtime.findReusableLibraryUpload(upload), null);
  }
});

test("skips other accounts, tags, sizes, sources and unavailable rows before reading bytes", async () => {
  const rows = [
    { user_id: "other" }, { storage_path: "users/other/image/photo.jpg" }, { tags: ["another"] },
    { source: "booster" }, { upload_status: "pending" }, { is_active: false }, { size_bytes: 3 },
    { original_deleted_at: "today" }, { original_retention_until: "tomorrow" },
  ].map(change => ({ ...item, ...change }));
  const { runtime, reads } = fixture(rows);
  assert.equal(await runtime.findReusableLibraryUpload(upload), null);
  assert.deepEqual(reads, []);
});

test("finalization retries and cleanup never delete registered or unrelated paths", async () => {
  const { runtime, removed } = fixture([{ ...item, storage_path: staged }]);
  assert.equal((await runtime.findReusableLibraryUpload(upload))?.id, item.id);
  for (const path of [original, staged, staged.replace("customer", "other"), root + "canonical.jpg"]) {
    await runtime.discardUnregisteredLibraryUpload("customer", path);
  }
  assert.deepEqual(removed, []);
  const transient = staged.replace("001-", "002-");
  await runtime.discardUnregisteredLibraryUpload("customer", transient);
  assert.deepEqual(removed, [transient]);
});
