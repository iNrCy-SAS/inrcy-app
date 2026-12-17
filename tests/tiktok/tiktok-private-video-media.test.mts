import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

function fixture(t: TestContext) {
  const previous = process.env.TIKTOK_MEDIA_SIGNING_SECRET;
  process.env.TIKTOK_MEDIA_SIGNING_SECRET = randomBytes(32).toString("hex");
  t.after(() => {
    if (previous === undefined) delete process.env.TIKTOK_MEDIA_SIGNING_SECRET;
    else process.env.TIKTOK_MEDIA_SIGNING_SECRET = previous;
  });
  const userId = randomUUID();
  const mediaId = randomUUID();
  const bytes = Buffer.concat([Buffer.from("000000186674797069736f6d", "hex"), randomBytes(48)]);
  const input = { userId, mediaId, sha256: createHash("sha256").update(bytes).digest("hex"), sizeBytes: bytes.length };
  const path = "users/" + userId + "/video/sample.mp4";
  const row: Record<string, unknown> = {
    id: mediaId, user_id: userId, storage_path: path, bucket_name: "inrcy-pro-media",
    is_active: true, mime_type: "video/mp4", media_type: "video", size_bytes: bytes.length, upload_status: "uploaded",
  };
  const calls = { reads: 0, downloads: 0, file: bytes };
  const supabaseAdmin = {
    from(table: string) {
      assert.equal(table, "pro_media_library");
      calls.reads++;
      const filters: Record<string, string> = {};
      return {
        select() { return this; },
        eq(name: string, value: string) { filters[name] = value; return this; },
        async maybeSingle() {
          assert.equal(filters.id, mediaId);
          assert.equal(filters.user_id, userId);
          return { data: row, error: null };
        },
      };
    },
    storage: {
      from(bucket: string) {
        assert.equal(bucket, "inrcy-pro-media");
        return { download(key: string) {
          calls.downloads++;
          assert.equal(key, path);
          return { async asStream() {
            const data = new ReadableStream({
              start(controller) {
                controller.enqueue(calls.file.subarray(0, 7));
                controller.enqueue(calls.file.subarray(7));
                controller.close();
              },
            });
            return { data, error: null };
          } };
        } };
      },
    },
  };
  const load = runtimeModules({ "@/lib/supabaseAdmin": { supabaseAdmin } });
  const media = load<typeof import("../../lib/tiktokPrivateVideoMedia.ts")>("lib/tiktokPrivateVideoMedia.ts");
  const route = load<typeof import("../../app/api/media/tiktok/route.ts")>("app/api/media/tiktok/route.ts");
  const url = media.buildPrivateVideoUrl(input);
  const get = (range?: string) => route.GET(new Request(url, { headers: range ? { Range: range } : {} }));
  const head = () => route.HEAD(new Request(url, { method: "HEAD" }));
  return { media, route, url, input, row, bytes, get, head, calls };
}

test("private MP4 links conceal the owner and serve the verified bytes without a redirect or cache", async t => {
  const { media, url, bytes, input, head, get } = fixture(t);
  assert.equal(media.isPrivateVideoUrl(url), true);
  const token = new URL(url).searchParams.get("private_video")!;
  const payload = Buffer.from(token.split(".")[0], "base64url").toString("utf8");
  for (const secret of [input.userId, input.mediaId, "users/"]) {
    assert.ok(!url.includes(secret) && !payload.includes(secret));
  }
  const metadata = await head();
  assert.equal(metadata.body, null);
  const file = await get();
  for (const response of [metadata, file]) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("location"), null);
    assert.match(response.headers.get("cache-control")!, /private, no-store/);
    assert.equal(response.headers.get("content-type"), "video/mp4");
    assert.equal(response.headers.get("content-length"), String(bytes.length));
    assert.equal(response.headers.get("accept-ranges"), "bytes");
  }
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
});

test("single byte ranges include their final byte, support suffixes and reject invalid ranges", async t => {
  const { get, bytes } = fixture(t);
  for (const [range, from, to] of [["0-0", 0, 0], ["4-7", 4, 7], ["54-", 54, 59], ["-2", 58, 59], ["57-80", 57, 59]] as const) {
    const response = await get("bytes=" + range);
    assert.equal(response.status, 206);
    assert.equal(response.headers.get("content-range"), "bytes " + from + "-" + to + "/" + bytes.length);
    assert.equal(response.headers.get("content-length"), String(to - from + 1));
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes.subarray(from, to + 1));
  }
  for (const invalid of ["bytes=60-", "bytes=-0", "bytes=-", "bytes=4-2", "bytes=1-2,3-4", "items=0-4"]) {
    const response = await get(invalid);
    assert.equal(response.status, 416);
    assert.equal(response.headers.get("content-range"), "bytes */" + bytes.length);
    assert.equal(response.body, null);
  }
});

test("tampering, mixed photo queries and expired links are rejected before any storage or account read", async t => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const { media, url, route, input, calls } = fixture(t);
  for (const bad of [url.slice(0, -1) + (url.endsWith("A") ? "B" : "A"), url + "&path=photo.jpg",
    url + "&private_video=", url.replace("app.inrcy.com", "example.invalid")]) {
    assert.equal(media.isPrivateVideoUrl(bad), false);
    const response = await route.GET(new Request(bad));
    assert.equal(response.status, 403);
    assert.match(response.headers.get("cache-control")!, /no-store/);
  }
  for (const sizeBytes of [0, -1, 0.5, 4 * 1024 * 1024 + 1]) {
    assert.throws(() => media.buildPrivateVideoUrl({ ...input, sizeBytes }));
  }
  assert.throws(() => media.buildPrivateVideoUrl({ ...input, sha256: "invalid" }));
  now += 90 * 60 * 1000 - 1;
  assert.equal(media.isPrivateVideoUrl(url), true);
  now++;
  assert.equal((await route.GET(new Request(url))).status, 403);
  assert.equal(calls.reads, 0);
  assert.equal(calls.downloads, 0);
});

test("a link cannot follow a changed owner, inactive media, bucket, path, type or recorded length", async t => {
  const { row, calls, head } = fixture(t);
  for (const [key, value] of Object.entries({
    user_id: randomUUID(), id: randomUUID(), bucket_name: "booster", storage_path: "users/other/video.mp4",
    upload_status: "pending", media_type: "photo", mime_type: "video/webm", is_active: false, size_bytes: 1,
  })) {
    const original = row[key];
    row[key] = value;
    assert.equal((await head()).status, 404, key);
    row[key] = original;
  }
  assert.equal(calls.downloads, 0);
});

test("no partial bytes escape if the object is replaced, truncated or larger than signed", async t => {
  const { get, head, bytes, calls } = fixture(t);
  const replacement = Buffer.from(bytes);
  replacement[replacement.length - 1] ^= 1;
  for (const file of [replacement, bytes.subarray(0, -1), Buffer.concat([bytes, Buffer.of(0)])]) {
    calls.file = file;
    const response = await get("bytes=0-1");
    assert.equal(response.status, 404);
    assert.equal(response.body, null);
    assert.equal((await head()).status, 404);
  }
});
