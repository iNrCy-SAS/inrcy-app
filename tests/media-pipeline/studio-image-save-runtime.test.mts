import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

type Row = Record<string, unknown>;

test("a lost response for the same Studio image adjustment returns the original owned ID and cleans only the unregistered retry", async () => {
  const rows: Row[] = [];
  const discarded: string[] = [];
  const account = "account-a";
  const client = {
    from(table: string) {
      assert.equal(table, "pro_media_library");
      const filters: Row = {};
      return {
        insert(row: Row) {
          return { select: () => ({ single: async () => {
            if (rows.some(old => old.client_media_key && old.client_media_key === row.client_media_key)) {
              return { error: { code: "23505" } };
            }
            const data = { ...row, id: randomUUID() };
            rows.push(data);
            return { data };
          } }) };
        },
        select() { return this; },
        eq(name: string, value: unknown) { filters[name] = value; return this; },
        async maybeSingle() {
          assert.equal(filters.user_id, account);
          assert.equal(filters.is_active, true);
          assert.equal(filters.source, "studio_retouch");
          return { data: rows.find(row => Object.entries(filters).every(([key, value]) => row[key] === value)) };
        },
      };
    },
  };
  const modules: Row = {
    "next/server": { NextResponse: Response },
    "@/lib/requireUser": { requireUser: async () => ({ activeUserId: account }) },
    "@/lib/supabaseAdmin": { supabaseAdmin: client },
    "@/lib/mediaLibraryContentUrl": { buildMediaLibraryContentUrl: (id: string) => `/content/${id}` },
    "@/lib/mediaStoredUploadIntegrity": { verifyMediaLibraryStoredUpload: async () => true },
    "@/lib/mediaLibraryImportReuse": { discardUnregisteredLibraryUpload: async (_account: string, path: string) => discarded.push(path) },
    "@/lib/mediaImageNormalizationQueue": { enqueueImageNormalization: async () => ({ enabled: false }) },
    "@/lib/mediaRules": { INR_MEDIA_UPLOAD_BATCH_SIZE: 30 },
    "@/lib/mediaLibraryOptimizationPolicy": { MEDIA_LIBRARY_IMAGE_SOURCE_MAX_BYTES: 10_000 },
    "@/lib/mediaLibraryAudio": { detectMediaLibraryAudioType: () => null },
    "@/lib/mediaUploadPolicy": { detectUniversalUploadMediaType: () => "image" },
  };
  const source = readFileSync("app/api/media-library/upload/route.ts", "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const route = {} as { POST: (request: Request) => Promise<Response> };
  new Function("exports", "require", code)(route, (name: string) => modules[name] || {});
  const finalize = async (id: string, name: string) => {
    const body = { mode: "finalize", source: "studio_retouch", uploads: [{
      client_id: id, storage_path: `users/${account}/image/${name}`, original_name: name,
      mime_type: "image/png", size_bytes: 110, width: 10, height: 11,
    }] };
    const response = await route.POST(new Request("https://fixture.invalid/api/media-library/upload", {
      method: "POST", body: JSON.stringify(body), headers: { "X-Inrcy-Account-Id": account },
    }));
    return (await response.json()).results[0];
  };
  const id = randomUUID();
  const original = await finalize(id, "first.png");
  assert.equal(original.ok, true);
  const retry = await finalize(id, "retry.png");
  assert.equal(retry.id, original.id);
  assert.equal(retry.reused, true);
  assert.equal(retry.storage_path, original.storage_path);
  assert.equal(rows.length, 1);
  assert.deepEqual(discarded, [`users/${account}/image/retry.png`]);
  const changed = await finalize(randomUUID(), "changed.png");
  assert.equal(changed.ok, true);
  assert.notEqual(changed.id, original.id);
  assert.equal(rows.length, 2);
});
