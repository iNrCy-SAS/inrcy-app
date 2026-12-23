import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

import {
  buildBoosterPublicHistoryUrl,
  isPrivateHistoryStoragePathOwned,
  parseHistoricalSupabaseSignedUrl,
  sanitizeInrSendHistoryStorageUrls,
} from "../../lib/inrsend/historyStorageUrls.ts";

const SUPABASE_URL = "https://project-ref.supabase.co";
const USER_ID = "11111111-1111-4111-8111-111111111111";

function signedUrl(bucket: string, path: string, token = "historical-token") {
  const encodedPath = path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `${SUPABASE_URL}/storage/v1/object/sign/${bucket}/${encodedPath}?token=${token}`;
}

test("reconstruit les anciens liens signés Booster en URL publique durable", async () => {
  const historicalUrl = signedUrl(
    "booster",
    `${USER_ID}/booster-prepublish/photo été.jpg`,
  );
  const expected = `${SUPABASE_URL}/storage/v1/object/public/booster/${USER_ID}/booster-prepublish/photo%20%C3%A9t%C3%A9.jpg`;
  let privateResolutionCount = 0;

  const [item] = await sanitizeInrSendHistoryStorageUrls(
    [{
      id: "event-1",
      attachments: [{ url: historicalUrl, downloadUrl: historicalUrl }],
      detailHtml: `<img src="${historicalUrl}">`,
      raw: { payload: { images: [historicalUrl] } },
    }],
    {
      activeUserId: USER_ID,
      supabaseUrl: SUPABASE_URL,
      resolvePrivateUrl: async () => {
        privateResolutionCount += 1;
        return null;
      },
    },
  );

  assert.equal(item.attachments[0].url, expected);
  assert.equal(item.attachments[0].downloadUrl, expected);
  assert.equal(item.raw.payload.images[0], expected);
  assert.equal(item.detailHtml, `<img src="${expected}">`);
  assert.equal(privateResolutionCount, 0);
  assert.doesNotMatch(JSON.stringify(item), /historical-token|object\/sign/);
});

test("sonde et renouvelle un lien privé une seule fois par URL historique", async () => {
  const path = `users/${USER_ID}/workspace-source/image/photo.jpg`;
  const historicalUrl = signedUrl("inrcy-pro-media", path);
  const calls: Array<[string, string]> = [];
  const freshUrl = signedUrl("inrcy-pro-media", path, "fresh-token");

  const [item] = await sanitizeInrSendHistoryStorageUrls(
    [{
      id: "event-2",
      attachments: [{ url: historicalUrl, thumbnailUrl: historicalUrl }],
      raw: { payload: { image: historicalUrl } },
    }],
    {
      activeUserId: USER_ID,
      supabaseUrl: SUPABASE_URL,
      resolvePrivateUrl: async (bucket, storagePath) => {
        calls.push([bucket, storagePath]);
        return freshUrl;
      },
    },
  );

  assert.deepEqual(calls, [["inrcy-pro-media", path]]);
  assert.equal(item.attachments[0].url, freshUrl);
  assert.equal(item.attachments[0].thumbnailUrl, freshUrl);
  assert.equal(item.raw.payload.image, freshUrl);
  assert.doesNotMatch(JSON.stringify(item), /historical-token/);
});

test("retourne null pour un objet privé absent et pour un média marqué removed", async () => {
  const path = `users/${USER_ID}/workspace-source/image/missing.jpg`;
  const historicalUrl = signedUrl("inrcy-pro-media", path);
  let calls = 0;

  const [item] = await sanitizeInrSendHistoryStorageUrls(
    [{
      id: "event-3",
      attachments: [
        { url: historicalUrl },
        { upload_status: "removed", url: historicalUrl },
      ],
      raw: { payload: { image: historicalUrl } },
    }],
    {
      activeUserId: USER_ID,
      supabaseUrl: SUPABASE_URL,
      resolvePrivateUrl: async () => {
        calls += 1;
        return null;
      },
    },
  );

  assert.equal(calls, 1);
  assert.equal(item.attachments[0].url, null);
  assert.equal(item.attachments[1].url, null);
  assert.equal(item.raw.payload.image, null);
  assert.doesNotMatch(JSON.stringify(item), /historical-token/);
});

test("ne signe jamais un chemin privé appartenant à un autre compte", async () => {
  const otherUserId = "22222222-2222-4222-8222-222222222222";
  const historicalUrl = signedUrl(
    "inrcy-pro-media",
    `users/${otherUserId}/workspace-source/image/private.jpg`,
  );
  let calls = 0;

  const [item] = await sanitizeInrSendHistoryStorageUrls(
    [{ id: "event-4", attachments: [{ url: historicalUrl }] }],
    {
      activeUserId: USER_ID,
      supabaseUrl: SUPABASE_URL,
      resolvePrivateUrl: async () => {
        calls += 1;
        return "https://should-not-be-used.test";
      },
    },
  );

  assert.equal(calls, 0);
  assert.equal(item.attachments[0].url, null);
  assert.equal(
    isPrivateHistoryStoragePathOwned(USER_ID, `users/${USER_ID}/media/file.jpg`),
    true,
  );
  assert.equal(
    isPrivateHistoryStoragePathOwned(USER_ID, `users/${otherUserId}/media/file.jpg`),
    false,
  );
});

test("supprime un lien signé d'un autre projet et conserve les URL externes", async () => {
  const foreignSignedUrl =
    "https://foreign-project.supabase.co/storage/v1/object/sign/booster/file.jpg?token=old";
  const externalUrl = "https://cdn.example.test/image.jpg";

  const [item] = await sanitizeInrSendHistoryStorageUrls(
    [{
      id: "event-5",
      attachments: [{ url: foreignSignedUrl }, { url: externalUrl }],
    }],
    {
      activeUserId: USER_ID,
      supabaseUrl: SUPABASE_URL,
      resolvePrivateUrl: async () => null,
    },
  );

  assert.equal(item.attachments[0].url, null);
  assert.equal(item.attachments[1].url, externalUrl);
});

test("parse les formes object/sign et render/image/sign sans conserver la query", () => {
  const path = `${USER_ID}/folder/image name.jpg`;
  assert.deepEqual(
    parseHistoricalSupabaseSignedUrl(signedUrl("booster", path), SUPABASE_URL),
    { bucket: "booster", path },
  );
  assert.deepEqual(
    parseHistoricalSupabaseSignedUrl(
      `/storage/v1/render/image/sign/booster/${USER_ID}/folder/image%20name.jpg?token=old&width=800`,
      SUPABASE_URL,
    ),
    { bucket: "booster", path },
  );
  assert.equal(
    buildBoosterPublicHistoryUrl(SUPABASE_URL, `${USER_ID}/folder/image name.jpg`),
    `${SUPABASE_URL}/storage/v1/object/public/booster/${USER_ID}/folder/image%20name.jpg`,
  );
});

test("la route d'historique applique la sanitation après les URLs de documents", () => {
  const route = readFileSync(
    new URL("../../app/api/inrsend/history/route.ts", import.meta.url),
    "utf8",
  );
  const statsHydration = route.indexOf("await withStatsReportContentUrls(items)");
  const storageSanitation = route.indexOf(
    "items = await sanitizeInrSendHistoryStorageUrls(items",
  );

  assert.ok(statsHydration >= 0);
  assert.ok(storageSanitation > statsHydration);
  assert.match(route, /createSafeStorageSignedUrl\(/);
  assert.doesNotMatch(route, /probeStorageObject\(bucket, storagePath\)/);
});

test("les caches de médias ignorent les signatures anciennes sans supprimer les URL applicatives", () => {
  const cached = new Map<string, string>();
  const cache = runtimeModules({
    "@/lib/browserAccountCache": {
      readAccountCacheValue: (key: string) => cached.get(key),
      writeAccountCacheValue: (key: string, value: string) => cached.set(key, value),
      removeAccountCacheValue: (key: string) => cached.delete(key),
    },
  })<typeof import("../../lib/browserModuleSnapshotCache.ts")>("lib/browserModuleSnapshotCache.ts");
  for (const key of [cache.MODULE_SNAPSHOT_KEYS.inrSendDefault, cache.MODULE_SNAPSHOT_KEYS.mediaLibraryDefault]) {
    const stable = { items: [{ url: "/api/media-library/items/123/content?token=application" }] };
    cache.writeModuleSnapshot(key, stable);
    assert.deepEqual(cache.readModuleSnapshot(key)?.data, stable);
    const [storageKey] = cached.keys();
    const old = signedUrl("inrcy-pro-media", "users/" + USER_ID + "/video.mp4");
    const unsafe = { items: [{ raw: { payload: { video: { url: old } } } }] };
    cached.set(storageKey, JSON.stringify({ cachedAt: 1, data: unsafe }));
    assert.equal(cache.readModuleSnapshot(key), null);
    assert.equal(cached.size, 0);
    cache.writeModuleSnapshot(key, stable);
    cache.writeModuleSnapshot(key, { html: '<img src="' + old.replace("object/sign", "render/image/sign") + '">' });
    assert.equal(cached.size, 0);
  }
});

test("Booster renouvelle les médias d'un brouillon possédé sans modifier le contenu ni signer de chemin arbitraire", async t => {
  const previous = process.env.NEXT_PUBLIC_SUPABASE_URL;
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE_URL;
  t.after(() => {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = previous;
  });
  const bucket = "inrcy-pro-media";
  const path = "users/" + USER_ID + "/";
  const movie = signedUrl(bucket, path + "film.mp4");
  const photo = signedUrl("booster", USER_ID + "/booster-prepublish/photo.jpg");
  const outside = "https://cdn.example.test/photo.jpg";
  const payload = {
    content: "Texte non édité " + photo,
    videoDraft: { url: movie, publicUrl: movie, transformedVariants: [{ url: signedUrl("booster", USER_ID + "/variant.mp4") }] },
    imageDrafts: [
      { publicUrl: photo }, { url: outside }, { url: signedUrl(bucket, path + "canonical.jpg") },
      { url: signedUrl(bucket, "users/other/private.jpg") },
      { url: signedUrl("booster", "other/private.jpg") },
      { url: signedUrl(bucket, path + "_composition-recovery/input") },
      { url: signedUrl(bucket, path + "deleted.jpg"), removed: true },
      { url: signedUrl(bucket, path + "unknown.jpg") },
      { url: signedUrl("logos", USER_ID + "/logo.jpg") },
    ],
  };
  const original = JSON.stringify(payload);
  const reads: string[] = [];
  let unavailable = false;
  function from(table: string) {
    const filters = new Map<string, string | boolean>();
    const query = {
      select: () => query,
      eq(key: string, value: string | boolean) { filters.set(key, value); return query; },
      limit: () => query,
      async maybeSingle() {
        assert.equal(filters.get(table === "media_variants" ? "account_id" : "user_id"), USER_ID);
        if (table === "app_events") return { data: { id: "draft", payload } };
        assert.equal(filters.get("bucket_name"), bucket);
        const source = String(filters.get("storage_path"));
        reads.push(source);
        if (unavailable) return { error: new Error("storage query failed") };
        if (table === "pro_media_library") {
          assert.equal(filters.get("is_active"), true);
          assert.equal(filters.get("upload_status"), "uploaded");
          return { data: source === path + "film.mp4" ? { id: "video" } : null };
        }
        assert.equal(table, "media_variants");
        assert.equal(filters.get("status"), "ready");
        assert.equal(filters.get("purpose"), "canonical");
        return { data: source === path + "canonical.jpg" ? { media_id: "image" } : null };
      },
    };
    return query;
  }
  const route = runtimeModules({
    "next/server": { NextResponse: Response },
    "@/lib/requireUser": { requireUser: async () => ({ activeUserId: USER_ID, supabase: { from } }) },
    "@/lib/boosterVideoStorageCleanup": {}, "@/lib/videoAiContextReference": {}, "@/lib/apiUserFacingErrors": {},
    "@/lib/supabaseAdmin": { supabaseAdmin: { from } },
    "@/lib/mediaLibraryContentUrl": { buildMediaLibraryContentUrl: (id: string) => "/api/media-library/items/" + id + "/content?token=application" },
  })<typeof import("../../app/api/booster/events/route.ts")>("app/api/booster/events/route.ts");
  const get = () => route.GET(new Request("https://app.test/api/booster/events?draftId=draft"));
  const response = await get();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control") || "", /no-store/);
  const result = await response.json();
  assert.deepEqual(result.event.payload, result.payload);
  assert.equal(result.payload.content, payload.content);
  assert.equal(result.payload.videoDraft.url, "/api/media-library/items/video/content?token=application");
  assert.equal(result.payload.videoDraft.publicUrl, result.payload.videoDraft.url);
  assert.match(result.payload.videoDraft.transformedVariants[0].url, /\/object\/public\/booster\//);
  assert.match(result.payload.imageDrafts[0].publicUrl, /\/object\/public\/booster\//);
  assert.equal(result.payload.imageDrafts[1].url, outside);
  assert.equal(result.payload.imageDrafts[2].url, "/api/media-library/items/image/content?token=application&variant=canonical");
  for (const image of result.payload.imageDrafts.slice(3)) assert.equal(image.url, null);
  assert.equal(reads.filter(value => value === path + "film.mp4").length, 1);
  assert.ok(reads.every(value => ["film.mp4", "canonical.jpg", "unknown.jpg"].includes(value.slice(path.length))));
  unavailable = true;
  assert.equal((await get()).status, 503);
  assert.equal(JSON.stringify(payload), original);
  unavailable = false;
  reads.length = 0;
  payload.imageDrafts = Array.from({ length: 100 }, (_, i) => ({ url: signedUrl(bucket, path + i + ".jpg") }));
  assert.equal((await get()).status, 503);
  assert.ok(new Set(reads).size <= 32);
});
