import test from "node:test";
import assert from "node:assert/strict";
import { createDecipheriv } from "node:crypto";
import {
  api, authorizationUrl, describeSnap, discoverProfiles, parseReference, publicationReference, snapConfig,
  spotlightStats, spotlightStatus, uploadMedia, type SnapRequest, SNAP_CALLBACK, PROFILE_SCOPE,
} from "../../lib/snapchat/protocol.ts";

const profile = "18cd95bb-b9e3-4a43-9923-e9ab00b08d89";
const media = "a41b80cd-a328-4123-a094-f6427390aa20";
const multipart = "/us/v1/public_profiles/" + profile + "/media/" + media + "/multipart-upload";
const origin = "https://app.example.test";
const initialSnapchatEnabled = process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
test.beforeEach(() => {
  process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED = "true";
});
test.afterEach(() => {
  if (initialSnapchatEnabled === undefined) delete process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
  else process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED = initialSnapchatEnabled;
});
const fixture = { NODE_ENV: "test" as const, SNAPCHAT_CLIENT_ID: "fixture", SNAPCHAT_CLIENT_SECRET: "server-only",
  SNAPCHAT_REDIRECT_URI: origin + SNAP_CALLBACK, INRCY_CREDENTIALS_SECRET: Buffer.alloc(32, 1).toString("base64") };

test("Snap OAuth requires server credentials, fixed HTTPS callback and least privilege", () => {
  for (const uri of ["", "http://example.test" + SNAP_CALLBACK, origin + "/other", origin + SNAP_CALLBACK + "?redirect=yes"])
    assert.equal(snapConfig({ ...fixture, SNAPCHAT_REDIRECT_URI: uri }), null);
  assert.equal(snapConfig({ ...fixture, SNAPCHAT_CLIENT_SECRET: "" }), null);
  assert.equal(snapConfig({ ...fixture, INRCY_CREDENTIALS_SECRET: "" }), null);
  const auth = authorizationUrl(snapConfig(fixture)!, "challenge");
  assert.equal(auth.origin, "https://accounts.snapchat.com");
  assert.equal(auth.searchParams.get("scope"), "snapchat-profile-api");
  assert.equal(auth.searchParams.get("state"), "challenge");
  assert.equal(auth.href.includes("server-only"), false);
  assert.deepEqual(snapConfig({ ...fixture, SNAPCHAT_ORGANIZATION_DISCOVERY: "true" })?.scopes,
    ["snapchat-profile-api", "snapchat-marketing-api"]);
});

test("profile discovery de-duplicates and follows cursors on the provider origin only", async () => {
  const calls: string[] = [];
  const own = { id: profile, organization_id: media, snap_user_name: "inrcy-test", display_name: "iNrCy" };
  const profiles = await discoverProfiles(async path => {
    calls.push(path);
    if (path.endsWith("my_profile")) return { public_profile: own };
    if (path.endsWith("cursor=next")) return { public_profiles: [
      { sub_request_status: "SUCCESS", public_profile: { ...own, id: media, snap_user_name: "a?b" } },
      { sub_request_status: "ERROR", public_profile: { ...own, display_name: "forbidden" } },
    ] };
    return { public_profiles: [{ sub_request_status: "SUCCESS", public_profile: own }],
      paging: { next_link: "https://other.invalid/?cursor=next" } };
  }, [PROFILE_SCOPE]);
  assert.equal(profiles.length, 2);
  assert.equal(profiles[0].url, "https://www.snapchat.com/add/inrcy-test");
  assert.equal(profiles[1].url, null);
  assert.ok(calls.every(path => path.startsWith("/v1/")));
  assert.ok(calls.every(path => !path.includes("other.invalid")));
  await assert.rejects(api("test")("//other.invalid/v1"), /invalid_path/);
});

test("the Story supports a silent photo while Spotlight requires a video and a locale", () => {
  const base = { accountId: "a", mediaUrls: ["https://example.test/1.jpg"], mediaKind: "image", text: "" } as const;
  const post = { ...base, mediaUrls: [...base.mediaUrls] };
  assert.deepEqual(describeSnap(post).extras, {});
  assert.throws(() => describeSnap({ ...post, format: "spotlight" }), /video_required/);
  assert.throws(() => describeSnap({ ...post, text: "Bonjour\nmonde" }), /caption/);
  for (const text of ["Test 👑", "Xin 🇹🇷", "广州", "ภาษาไทย", "abc\tdef", "🚀"]) {
    assert.throws(() => describeSnap({ ...post, text }), /caption/);
  }
  for (const text of ["Merhaba, İzmir!", "Привет Москва.", "Καλημέρα", "1 — 2, #café", "e\u0301".repeat(250)]) {
    assert.deepEqual(describeSnap({ ...post, text }).extras, { captions: [{ text: text.normalize("NFC") }] });
  }
  assert.throws(() => describeSnap({ ...post, text: "a".repeat(251) }), /caption/);
  assert.throws(() => describeSnap({ ...post, link: "javascript:alert(1)" }), /invalid_link/);
  assert.throws(() => describeSnap({ ...post, mediaUrls: ["a", "b"] }), /single_media/);
  const spotlight = { ...post, mediaKind: "video", format: "spotlight", text: "Merhaba", language: "tr-TR" } as const;
  assert.deepEqual(describeSnap(spotlight).extras, { description: "Merhaba", locale: "tr_TR" });
  assert.throws(() => describeSnap({ ...spotlight, text: "é".repeat(161) }), /text_limit/);
  assert.equal(describeSnap({ ...spotlight, link: "https://example.test" }).overlay, true);
});

test("Snap media is AES-256-CBC encrypted before sequential ADD and FINALIZE", async () => {
  const bytes = Buffer.alloc(32 * 1024 * 1024, 42);
  const chunks: Buffer[] = [];
  let key = "", iv = "", finalized = false;
  const request: SnapRequest = async (path, body) => {
    if (!(body instanceof FormData)) {
      assert.equal(path, "/v1/public_profiles/" + profile + "/media");
      assert.equal(body?.type, "VIDEO");
      key = String(body?.key);
      iv = String(body?.iv);
      return { media_id: media, add_path: multipart, finalize_path: multipart };
    }
    assert.equal(path, multipart);
    if (body.get("action") === "FINALIZE") {
      assert.equal(chunks.length, 2);
      finalized = true;
    } else {
      assert.equal(body.get("action"), "ADD");
      assert.equal(body.get("part_number"), String(chunks.length + 1));
      const file = body.get("file");
      assert.ok(file instanceof Blob);
      chunks.push(Buffer.from(await file.arrayBuffer()));
    }
    return {};
  };
  assert.equal(await uploadMedia(request, profile, bytes, true), media);
  assert.ok(finalized);
  assert.deepEqual(chunks.map(part => part.length), [32 * 1024 * 1024, 16]);
  const decrypt = createDecipheriv("aes-256-cbc", Buffer.from(key, "base64"), Buffer.from(iv, "base64"));
  assert.ok(Buffer.concat([...chunks.map(chunk => decrypt.update(chunk)), decrypt.final()]).equals(bytes));
});

test("a multipart redirect cannot receive the media or OAuth token", async () => {
  for (const path of ["https://bad.invalid" + multipart, "//bad.invalid" + multipart, multipart.replace(media, profile)]) {
    let calls = 0;
    await assert.rejects(uploadMedia(async () => {
      calls++;
      return { add_path: path, finalize_path: multipart, media_id: media };
    }, profile, Buffer.from("photo"), false), /upload_path_invalid/);
    assert.equal(calls, 1);
  }
});

test("Story request receipts are distinct from Spotlight assets and scoped to the selected profile", () => {
  const story = publicationReference(profile, "story", { request_id: media });
  assert.deepEqual(parseReference(profile, story), { kind: "receipt", id: media });
  assert.throws(() => parseReference(media, story), /invalid_reference/);
  assert.throws(() => publicationReference(profile, "spotlight", { request_id: media }), /unconfirmed/);
  assert.throws(() => parseReference(profile, story + "/other"), /invalid_reference/);
  assert.throws(() => parseReference(profile, story + ":other"), /invalid_reference/);
});

test("spotlight metrics keep explicit zero values and exclude other assets", () => {
  const field = (name: string, value: string) => ({ field: { field_name: name }, stats: [{ value }] });
  const asset = { asset_type: "SPOTLIGHT", asset_id: "abc", sub_request_status: "SUCCESS",
    timeseries: [{ fields: [field("SPOTLIGHT_VIEWS", "12"), field("SPOTLIGHT_FAVORITES", "0"),
      field("SPOTLIGHT_SHARES", "2"), field("SPOTLIGHT_PAID_VIEWS", "200")] }] };
  assert.deepEqual(spotlightStats({ assets: [asset, { ...asset, asset_id: "other" }] }, "abc"),
    { views: 12, likes: 0, shares: 2 });
  assert.deepEqual(spotlightStats({ assets: [asset] }, "other"), {});
});

test("only a matching approved Spotlight can be reported live", () => {
  const live = { id: "abc", profile_id: profile, status: "LIVE" };
  const data = { spotlights: [
    { sub_request_status: "ERROR", spotlight: live },
    { sub_request_status: "SUCCESS", spotlight: { ...live, id: "other" } },
    { sub_request_status: "SUCCESS", spotlight: { ...live, profile_id: media } },
  ] };
  assert.equal(spotlightStatus(data, profile, "abc"), "processing");
  data.spotlights.push({ sub_request_status: "SUCCESS", spotlight: live });
  assert.equal(spotlightStatus(data, profile, "abc"), "published");
});

test("PARTIAL profile responses expose only successful subrequests, never a successful write", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({
    request_status: "PARTIAL", public_profiles: [
      { sub_request_status: "ERROR", public_profile: { id: profile } },
      { sub_request_status: "SUCCESS", public_profile: { id: media, display_name: "Atelier" } },
    ],
  }));
  const request = api("fixture");
  const profiles = await discoverProfiles(async path => path.endsWith("my_profile")
    ? { public_profile: { organization_id: profile } } : request(path), [PROFILE_SCOPE]);
  assert.deepEqual(profiles.map(item => item.id), [media]);
  await assert.rejects(request("/v1/public_profiles/" + profile + "/stories", { media_id: media }), /request_failed/);
});
