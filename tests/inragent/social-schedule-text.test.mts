import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "./runtime-module-loader.mts";

type Row = Record<string, unknown>;
const load = runtimeModules({
  "@/lib/supabaseAdmin": { supabaseAdmin: {} },
  "@/lib/boosterCtaDefaultsServer": { async loadBoosterCtaDefaults({ userId }: { userId: string }) {
    assert.equal(userId, "owned");
    return { phone: "+33123456789", preferredWebsiteUrl: "https://example.test", siteWebUrl: "https://example.test" };
  } },
});
const { scheduledPublicationPreflight } = load<typeof import("../../lib/inrAgentSchedulePreflight.ts")>("lib/inrAgentSchedulePreflight.ts");
const { getBoosterInstagramCaptionState, buildBoosterMessage } = load<typeof import("../../lib/boosterCta.ts")>("lib/boosterCta.ts");
const check = (payload: Row, channels = ["instagram", "tiktok"]) => scheduledPublicationPreflight("owned", payload, channels);

test("the 2,200 boundary retains selected Instagram hashtags, drops only optional TikTok hashtags and counts paragraph separators", async () => {
  const post = { title: "ABC", content: "x".repeat(2195), hashtags: ["local"] };
  assert.deepEqual((await check({ post }))?.issues, [{ channel: "instagram", field: "caption", length: 2208, limit: 2200 }]);
  assert.equal(await check({ post: { ...post, hashtags: [] } }), null);
  const body = "x".repeat(2196);
  const result = await check({ post: { ...post, content: body, hashtags: [] } });
  assert.deepEqual(result?.issues, ["instagram", "tiktok"].map(channel => ({ channel, field: "caption", length: 2201, limit: 2200 })));
  assert.doesNotMatch(JSON.stringify(result), /xxx|ABC/);
  assert.deepEqual(post.hashtags, ["local"]);
});

test("custom CTA and the account phone match the messages produced by the real publisher", async () => {
  for (const cta of [{ ctaMode: "custom", cta: "Découvrir", ctaUrl: "https://example.test/info" }, { ctaMode: "call", cta: "Appeler" }]) {
    const post = { content: "x".repeat(2199), ...cta };
    const context = { phone: "+33123456789", websiteUrl: "https://example.test" };
    const expected = [
      { channel: "instagram", length: getBoosterInstagramCaptionState(post, context).length },
      { channel: "tiktok", length: buildBoosterMessage("tiktok", post, context).length },
    ].filter(issue => issue.length > 2200);
    assert.ok(expected.length);
    const result = await check({ postByChannel: { instagram: post, tiktok: post } });
    assert.deepEqual(result?.issues, expected.map(issue => ({ ...issue, field: "caption", limit: 2200 })));
    assert.doesNotMatch(JSON.stringify(result), /example|Appeler|331234/);
  }
});

test("only the chosen Instagram image contributes its interaction link and a video never borrows it", async () => {
  const images = [{ imageMeta: { interactions: { version: 1, items: [{ text: "Visiter notre site", linkUrl: "https://example.test/offre" }] } } }];
  const payload = { post: { content: "x".repeat(2194) }, images };
  const original = structuredClone(payload);
  const result = await check(payload, ["instagram"]);
  assert.equal(result?.issues[0]?.field, "caption");
  assert.ok((result?.issues[0]?.length ?? 0) > 2200);
  assert.equal(await check({ ...payload, mediaType: "video" }, ["instagram"]), null);
  assert.equal(await check({ ...payload, mediaModeByChannel: { instagram: "video" } }, ["instagram"]), null);
  assert.equal(await check({ ...payload, imagesByChannel: { instagram: [] } }, ["instagram"]), null);
  assert.deepEqual(payload, original);
});

test("legacy and v2 Instagram Stories have no caption. Combined selections check only the requested feed or Reel", async () => {
  const post = { content: "z".repeat(2300) };
  for (const instagramPublicationSettings of [{ placement: "story" }, { mode: "stories" }, { placements: ["story"] }, { primaryPlacement: "story" }]) {
    assert.equal(await scheduledPublicationPreflight("owned", { post, instagramPublicationSettings }, ["instagram"], async () => {
      throw new Error("Stories do not read account details");
    }), null);
  }
  for (const primaryPlacement of ["classic", "reel"]) {
    const mixed = { post, instagramPublicationSettings: { primaryPlacement, includeStory: true } };
    assert.equal((await check(mixed, ["instagram"]))?.issues.length, 1);
    const story = { channel: "instagram", placement: "story" };
    assert.equal(await check({ ...mixed, publicationTargets: [story] }, ["instagram"]), null);
    assert.equal((await check({ ...mixed, publicationTargets: [story, { channel: "instagram", placement: primaryPlacement }] }, ["instagram"]))?.issues.length, 1);
    assert.equal(await check(mixed, ["facebook"]), null);
  }
});

test("TikTok photo titles use Unicode code points and are independent of video captions", async () => {
  const post = { title: "🌻".repeat(90), content: "Description" };
  assert.equal(await check({ post }, ["tiktok"]), null);
  post.title += "!";
  const result = await check({ post, mediaType: "video", mediaModeByChannel: { tiktok: "images" } }, ["tiktok"]);
  assert.deepEqual(result?.issues, [{ channel: "tiktok", field: "title", length: 91, limit: 90 }]);
  assert.equal(await check({ post, mediaType: "video" }, ["tiktok"]), null);
  assert.equal(post.title, "🌻".repeat(90) + "!");
});
