import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

type Row = Record<string, unknown>;
type Handler = (request: Request) => Promise<Response>;
const account = "account-one";
const base = { user_id: account, bucket_name: "inrcy-pro-media", source: "mediatheque", is_active: true, size_bytes: 10, media_type: "image" };
const api = "https://fixture.invalid/api/media-library/items";

function fixture() {
  const rows: Row[] = [
    { ...base, id: "foreign", user_id: "account-two", storage_path: "users/account-two/image/2026/other.jpg" },
    { ...base, id: "draft", source: "ai_media_generation_draft", storage_path: "users/account-one/ai-generated/image/2026/12/temp.jpg" },
    { ...base, id: "site", source: "site_asset", storage_path: "account-one/site-assets/cover.jpg", tags: ["mediatheque"] },
    { ...base, id: "derived", storage_path: "users/account-one/image/2026/copy.jpg", media_metadata: { library_optimization: true } },
    { ...base, id: "ai-key", storage_path: "users/account-one/image/2026/generated.jpg", client_media_key: "ai-media:private" },
    { ...base, id: "bad-kind", source: "ai_media_generation", storage_path: "users/account-one/ai-generated/video/2026/12/other.mp4" },
    { ...base, id: "ai-image", source: "ai_media_generation", storage_path: "users/account-one/ai-generated/image/2026/12/image.jpg", title: "Import", client_media_key: "ai-media:private" },
    { ...base, id: "ai-video", source: "ai_media_generation", media_type: "video", storage_path: "users/account-one/ai-generated/video/2026/12/video.mp4" },
    { ...base, id: "photo", storage_path: "users/account-one/image/2026/photo.jpg", title: "Création IA", client_media_key: "upload:private" },
    { ...base, id: "clip", media_type: "video", storage_path: "users/account-one/video/2026/clip.mp4", tags: ["Atelier"] },
    { ...base, id: "voice", media_type: "audio", storage_path: "users/account-one/audio/2026/audio.wav" },
    { ...base, id: "hidden", is_active: false, storage_path: "users/account-one/image/2026/hidden.jpg" },
  ];
  const signed: string[] = [], patches: Row[] = [];
  const db = { from(table: string) {
    assert.ok(["pro_media_library", "media_processing_jobs"].includes(table));
    const filters: Array<(row: Row) => boolean> = [];
    let maximum = Infinity, columns: string[] = [], patch: Row | undefined;
    const matches = () => (table === "pro_media_library" ? rows : []).filter(row => filters.every(filter => filter(row))).slice(0, maximum);
    const query = {
      select(fields: string) { columns = fields.split(","); return query; },
      eq(key: string, value: unknown) { filters.push(row => row[key] === value); return query; },
      neq(key: string, value: unknown) { filters.push(row => row[key] !== value); return query; },
      in(key: string, values: unknown[]) { filters.push(row => values.includes(row[key])); return query; },
      like(key: string, value: string) { filters.push(row => String(row[key]).startsWith(value.slice(0, -1))); return query; },
      or(expression: string) {
        const prefixes = expression.split(",").map(condition => condition.slice("storage_path.like.".length, -1));
        filters.push(row => prefixes.some(prefix => String(row.storage_path).startsWith(prefix)));
        return query;
      },
      limit(size: number) { maximum = size; return query; },
      order() { return query; },
      update(changes: Row) { patch = changes; patches.push(changes); return query; },
      maybeSingle() { return { data: matches()[0] ?? null, error: null }; },
      then(resolve: (result: unknown) => unknown) {
        const data = matches().map(row => {
          if (patch) Object.assign(row, patch);
          return Object.fromEntries(columns.map(key => [key, row[key]]));
        });
        return resolve({ data, error: null });
      },
    };
    return query;
  } };
  const load = runtimeModules({
    "next/server": { NextResponse: { json: Response.json } },
    "@/lib/requireUser": { requireUser: async () => ({ activeUserId: account }) },
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/mediaImageRecoverySummary": { getMediaImageRecoverySummary: () => ({}) },
    "@/lib/mediaLibraryContentUrl": { buildMediaLibraryContentUrl(id: string) { signed.push(id); return "/preview/" + id; } },
    "@/lib/mediaMetadataTransfer": { normalizeTransferredMediaMetadata: () => ({}) },
    "@/lib/mediaLibraryOptimizationPolicy": { MEDIA_LIBRARY_OPTIMIZATION_JOB_TYPES: [] },
    "@/lib/inrAgentVideoContextCache": {},
  });
  const { GET, PATCH } = load<{ GET: Handler; PATCH: Handler }>("app/api/media-library/items/route.ts");
  return {
    signed, patches, rows,
    get: (query: string) => GET(new Request(api + "?" + query)),
    edit: (body: Row) => PATCH(new Request(api, { method: "PATCH", body: JSON.stringify(body) })),
  };
}

test("GET checks provenance before issuing previews or applying the requested page size", async () => {
  const h = fixture();
  for (const [query, expected] of [
    ["origin=import", ["photo", "clip"]],
    ["origin=import&limit=1", ["photo"]],
    ["origin=import&includeAudio=true", ["photo", "clip", "voice"]],
    ["origin=import&type=audio&includeAudio=true", ["voice"]],
    ["origin=import&type=video&q=atelier", ["clip"]],
    ["origin=import&id=ai-image", []],
    ["origin=ai", ["ai-image", "ai-video"]],
    ["origin=ai&limit=1", ["ai-image"]],
    ["origin=ai&type=video", ["ai-video"]],
    ["origin=ai&q=import", ["ai-image"]],
    ["origin=ai&id=photo", []],
    ["origin=all", ["site", "derived", "ai-key", "bad-kind", "ai-image", "ai-video", "photo", "clip"]],
  ] as const) {
    h.signed.length = 0;
    const response = await h.get(query);
    assert.equal(response.status, 200);
    const { items, stats } = await response.json();
    assert.deepEqual(items.map((item: Row) => item.id), expected, query);
    assert.deepEqual(h.signed, expected, query);
    assert.ok(items.every((item: Row) => !Object.hasOwn(item, "client_media_key")));
    assert.equal(stats.total, expected.length);
    assert.equal(stats.total_bytes, 10 * expected.length);
    assert.equal(stats.images + stats.videos + stats.audios, expected.length);
  }
  h.signed.length = 0;
  const hidden = await (await h.get("origin=import&active=inactive")).json();
  assert.deepEqual(hidden.items.map((row: Row) => row.id), ["hidden"]);
  assert.equal(hidden.items[0].signed_url, null);
  assert.equal((await h.get("origin=other")).status, 400);
  assert.deepEqual(h.signed, []);
});

test("PATCH never reclassifies AI creations as uploads, including during a valid metadata edit", async () => {
  const h = fixture();
  for (const source of ["mediatheque", "", null, "site_asset"]) {
    assert.equal((await h.edit({ id: "ai-image", title: "New title", source })).status, 400);
  }
  assert.equal((await h.edit({ id: "photo", source: "ai_media_generation" })).status, 400);
  assert.equal((await h.edit({ id: "draft", source: "mediatheque" })).status, 409);
  assert.equal((await h.edit({ id: "foreign", title: "Other" })).status, 404);
  assert.deepEqual(h.patches, []);
  assert.equal((await h.edit({ id: "ai-image", source: "ai_media_generation", title: "  Atelier  ", storage_path: "users/account-one/image/2026/fake.jpg" })).status, 200);
  assert.equal((await h.edit({ id: "photo", tags: ["Photo"] })).status, 200);
  assert.deepEqual(h.patches.map(patch => Object.keys(patch).sort()), [["title", "updated_at"], ["tags", "updated_at"]]);
  assert.equal(h.rows.find(row => row.id === "ai-image")?.title, "Atelier");
  assert.equal((await (await h.get("origin=import&id=ai-image")).json()).items.length, 0);
  assert.equal((await (await h.get("origin=ai&id=ai-image")).json()).items.length, 1);
});
