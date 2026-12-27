import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { prepareMedia } from "../../lib/bluesky/media.ts";
import { deleteRecord, publishRecord, type PublishContext } from "../../lib/bluesky/publisher.ts";
import { assertOwnedPost, linkText, postFacets, postKey, postResult, readStats } from "../../lib/bluesky/protocol.ts";
import type { PremiumSocialPublishInput } from "../../lib/premiumSocialTypes.ts";

const did = "did:plc:abcdefghijklmnopqrstuvwx";
const base: PremiumSocialPublishInput = { accountId: "team", text: "Bonjour", mediaKind: "none", mediaUrls: [], language: "tr-TR" };

test("Bluesky measures graphemes, preserves Turkish characters and indexes links and hashtags in UTF-8 bytes", () => {
  const full = "🛠️".repeat(300);
  assert.equal(linkText({ ...base, text: full }), full);
  assert.throws(() => linkText({ ...base, text: full + "x" }), /text_limit/);
  assert.throws(() => linkText({ ...base, text: full, link: "https://example.org" }), /text_limit/);
  assert.throws(() => linkText({ ...base, link: "javascript:alert()" }), /invalid_link/);
  const text = linkText({ ...base, text: "☕ Çay #İstanbul", link: "https://example.org" });
  assert.equal(text, "☕ Çay #İstanbul\n\nhttps://example.org");
  assert.equal(linkText({ ...base, text, link: "https://example.org" }), text);
  const facets = postFacets(text);
  assert.deepEqual(facets.map(({ index }) => Buffer.from(text).subarray(index.byteStart, index.byteEnd).toString()),
    ["#İstanbul", "https://example.org"]);
  assert.throws(() => linkText({ ...base, text: "" }), /empty_post/);
  assert.throws(() => linkText({ ...base, mediaKind: "image", mediaUrls: Array(5).fill("a") }), /media_limit/);
  assert.throws(() => linkText({ ...base, mediaKind: "video", mediaUrls: ["a", "b"] }), /media_limit/);
});

test("idempotency is scoped to the account, DID and publication, with strict ownership on deletion and stats", async () => {
  const key = postKey("team", did, "scheduled-1");
  assert.equal(postKey("team", did, "scheduled-1"), key);
  assert.notEqual(postKey("other", did, "scheduled-1"), key);
  assert.notEqual(postKey("team", did, "scheduled-2"), key);
  const { externalId } = postResult(did, key);
  assert.equal(assertOwnedPost(did, externalId), key);
  assert.throws(() => assertOwnedPost(did, externalId + "/more"), /post_mismatch/);
  assert.throws(() => assertOwnedPost(did + "other", externalId), /post_mismatch/);
  const stats = readStats({ uri: externalId, likeCount: 0, repostCount: 2, replyCount: 4, quoteCount: 3 }, externalId);
  assert.deepEqual(stats, { likes: 0, shares: 2, replies: 4, quotes: 3 });
  assert.throws(() => readStats({ uri: externalId + "other" }, externalId), /post_unavailable/);
  let deletions = 0;
  const session: PublishContext["session"] = {
    sub: did, async fetchHandler(path, init) {
      assert.equal(path, "/xrpc/com.atproto.repo.deleteRecord");
      assert.deepEqual(JSON.parse(String(init?.body)), { repo: did, collection: "app.bsky.feed.post", rkey: key });
      deletions++;
      return Response.json({});
    },
  };
  await assert.rejects(deleteRecord(session, externalId.replace(did, "other")), /post_mismatch/);
  await deleteRecord(session, externalId);
  assert.equal(deletions, 1);
});

test("a lost response and another scheduled attempt only create one record", async () => {
  let records = 0;
  const input = { ...base, idempotencyKey: "scheduled-2" };
  const expected = postResult(did, postKey("team", did, input.idempotencyKey));
  const ctx: PublishContext = {
    async getMedia() { throw new Error("No media expected"); },
    async beforeWrite() {},
    session: {
      sub: did,
      async fetchHandler(path, init) {
        if (path.includes("getRecord")) return records
          ? Response.json({ uri: expected.externalId, value: { text: base.text } })
          : Response.json({ error: "RecordNotFound" }, { status: 400 });
        assert.equal(path, "/xrpc/com.atproto.repo.createRecord");
        const body = JSON.parse(String(init?.body));
        assert.deepEqual(body.record.langs, ["tr"]);
        assert.equal(body.record.embed, undefined);
        assert.equal(body.record.text, input.text);
        records++;
        throw new Error("Response lost");
      },
    },
  };
  assert.deepEqual(await publishRecord(input, ctx), expected);
  assert.deepEqual(await publishRecord(input, ctx), expected);
  await assert.rejects(publishRecord({ ...input, text: "Changed after submission" }, ctx), /post_mismatch/);
  assert.equal(records, 1);
});

test("a lost refresh guard before create is distinct from an unverified write", async () => {
  const lockError = Object.assign(new Error("refresh lock lost"), { code: "refresh_lock_lost", retryable: true });
  let blocked = true, creates = 0;
  const context: PublishContext = {
    async beforeWrite() { if (blocked) throw lockError; },
    async getMedia() { throw new Error("No media expected"); },
    session: { sub: did, async fetchHandler(path) {
      if (path.includes("getRecord")) throw new Error("unavailable");
      creates++;
      throw lockError;
    } },
  };
  await assert.rejects(publishRecord(base, context), { code: "refresh_lock_lost", retryable: true });
  assert.equal(creates, 0);
  blocked = false;
  await assert.rejects(publishRecord(base, context), {
    code: "bluesky_publication_unconfirmed", retryable: false, requestMayHaveSucceeded: true,
  });
  assert.equal(creates, 1);
});

test("four ordered photos with alt text, or a single MP4, are uploaded before the post", async () => {
  const jpeg = await sharp({ create: { width: 20, height: 10, channels: 3, background: "blue" } }).png().toBuffer();
  const mp4 = Buffer.from("000000186674797069736f6d0000000069736f6d69736f32", "hex");
  for (const kind of ["image", "video"] as const) {
    const count = kind === "image" ? 4 : 1;
    let uploads = 0;
    let checks = 0;
    const ctx: PublishContext = {
      async beforeWrite() { checks++; },
      async getMedia() { return new Response(kind === "image" ? new Uint8Array(jpeg) : mp4); },
      session: {
        sub: did,
        async fetchHandler(path, init) {
          if (path.includes("uploadBlob")) {
            const mimeType = new Headers(init?.headers).get("Content-Type");
            assert.equal(mimeType, kind === "image" ? "image/jpeg" : "video/mp4");
            const size = (init!.body as Uint8Array).byteLength;
            assert.ok(size > 0);
            return Response.json({ blob: { $type: "blob", ref: { $link: "blob-" + ++uploads }, mimeType, size } });
          }
          assert.equal(path, "/xrpc/com.atproto.repo.createRecord");
          const { record, rkey } = JSON.parse(String(init?.body));
          assert.equal(uploads, count);
          if (kind === "image") {
            assert.equal(record.embed.$type, "app.bsky.embed.images");
            assert.equal(record.embed.images[0].alt, "Premier ☀️");
            assert.equal(record.embed.images[3].image.ref.$link, "blob-4");
            assert.deepEqual(record.embed.images[2].aspectRatio, { width: 20, height: 10 });
          } else {
            assert.equal(record.embed.$type, "app.bsky.embed.video");
            assert.equal(record.embed.video.ref.$link, "blob-1");
          }
          return Response.json({ uri: postResult(did, rkey).externalId, cid: "cid" });
        },
      },
    };
    const result = await publishRecord({
      ...base, text: "", mediaKind: kind, mediaUrls: Array(count).fill("https://cdn.example.org/item"), altTexts: ["Premier ☀️"],
    }, ctx);
    assert.equal(result.status, "published");
    assert.equal(checks, count + 1);
  }
});

test("unreadable media, excessive size and revoked access stop before a post", async () => {
  await assert.rejects(prepareMedia(new Response("not a video"), "video"), /mp4_required/);
  await assert.rejects(prepareMedia(new Response("", { headers: { "content-length": "100000001" } }), "video"), /too_large/);
  await assert.rejects(prepareMedia(new Response(null, { status: 404 }), "image"), /unavailable/);
  let calls = 0;
  const ctx: PublishContext = {
    async beforeWrite() { throw new Error("denied"); },
    async getMedia() { throw new Error("invalid"); },
    session: { sub: did, async fetchHandler() { calls++; return Response.json({}); } },
  };
  await assert.rejects(publishRecord(base, ctx), /denied/);
  await assert.rejects(publishRecord({ ...base, mediaKind: "image", mediaUrls: ["file:///tmp/image"] }, ctx), /media_url/);
  assert.equal(calls, 0);
});
