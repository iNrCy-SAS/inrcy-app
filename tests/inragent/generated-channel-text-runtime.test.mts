import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "./runtime-module-loader.mts";
import type { ChannelPost } from "../../lib/boosterPublishGeneration.ts";

const userId = "00000000-0000-4000-8000-000000000001";
const actionId = "00000000-0000-4000-8000-000000000003";
const defaultUrl = "https://example.com/nos-services";
const defaults = { preferredWebsiteUrl: defaultUrl, siteWebUrl: defaultUrl, preferredWebsiteLabel: "", phone: "", preferredCta: "site" as const };
const facebook = {
  title: "Préparer chaque étape de votre projet",
  content: "Notre équipe vous accompagne dans votre projet et vous aide à choisir une solution adaptée à vos besoins. ".repeat(5).trim(),
  hashtags: ["Projet", "Conseil"], cta: "Découvrir notre offre",
};
const tags = Array.from({ length: 8 }, (_, i) => "Projet".repeat(6) + i);
const post = { ...facebook, title: "Les étapes de votre projet ".repeat(7), hashtags: tags };
const formats = runtimeModules();
const { buildBoosterXPostText } = formats<typeof import("../../lib/boosterCta.ts")>("lib/boosterCta.ts");
const { getXPostTextMetrics } = formats<typeof import("../../lib/xChannel.ts")>("lib/xChannel.ts");
const { buildPinterestPublicationText } = formats<typeof import("../../lib/pinterestTextRules.ts")>("lib/pinterestTextRules.ts");
const { fitInrAgentGeneratedPost } = formats<typeof import("../../lib/inrAgentGeneratedPublicationText.ts")>("lib/inrAgentGeneratedPublicationText.ts");

function assertFits(channel: "x" | "pinterest", result: ChannelPost) {
  assert.ok(result.title.trim() && result.content.trim());
  if (channel === "x") {
    const text = buildBoosterXPostText(result);
    assert.ok(getXPostTextMetrics(text).valid);
    assert.ok(text.includes(result.ctaUrl!));
  } else {
    const pin = buildPinterestPublicationText(result, {}, { includeTitle: false });
    assert.deepEqual(pin.issues, []);
    assert.ok(pin.description.includes(result.cta));
    assert.ok(!pin.description.includes(result.ctaUrl!), "the URL belongs in the native link field");
  }
}

test("Agent prepares missing X and Pinterest for review from safe copy in the same response, with one writer call", async () => {
  let calls = 0;
  const load = runtimeModules({
    "@/lib/aiGatewayClient": { aiGenerateJSON: async (args: { normalizeResponseBeforeValidation(value: unknown): unknown }) => {
      calls++;
      return args.normalizeResponseBeforeValidation({ versions: { facebook } });
    } },
    "@/lib/aiGatewayPolicy": { createAiOperationBudget: () => ({ startedAt: Date.now(), maxDurationMs: 120_000 }) },
    "@/lib/aiMediaUnderstandingCache": {},
  });
  const { generateSharedBoosterPosts } = load<typeof import("../../lib/boosterPublishGeneration.ts")>("lib/boosterPublishGeneration.ts");
  const args = { idea: "Préparer votre projet avec notre équipe", theme: "conseil" as const, profile: {}, business: { emoji_level: "none" }, ctaDefaults: defaults };
  const result = await generateSharedBoosterPosts({ ...args, aiFeature: "agent.publish", channels: ["x", "facebook", "pinterest"] });
  assert.equal(calls, 1);
  assert.deepEqual(result.recoveredChannels.sort(), ["pinterest", "x"]);
  assert.deepEqual(result.versions.facebook, facebook);
  for (const channel of ["x", "pinterest"] as const) {
    const prepared = result.versions[channel]!;
    assert.equal(prepared.ctaUrl, defaultUrl);
    assert.ok(prepared.content.startsWith("Notre équipe"));
    assertFits(channel, prepared);
  }
  const onlyFacebook = await generateSharedBoosterPosts({ ...args, aiFeature: "agent.publish", channels: ["facebook"] });
  assert.deepEqual(Object.keys(onlyFacebook.versions), ["facebook"]);
  await assert.rejects(generateSharedBoosterPosts({ ...args, aiFeature: "booster.publish", channels: ["facebook", "x"] }));
});

test("generated variants keep valid text, protect complete links and count the full Unicode caption", () => {
  const url = "https://example.com/" + "destination/".repeat(20);
  const cta = { ctaMode: "custom" as const, cta: "Découvrir notre projet et nos services", ctaUrl: url };
  for (const channel of ["x", "pinterest"] as const) {
    const original = { ...post, ...cta, content: "Notre équipe vous accompagne à chaque étape 🧑‍🎨. ".repeat(16) };
    const copy = structuredClone(original);
    const fitted = fitInrAgentGeneratedPost(channel, original, {});
    assertFits(channel, fitted);
    assert.equal(fitted.ctaUrl, url);
    assert.equal(fitted.cta, cta.cta);
    assert.equal(fitted.content.isWellFormed(), true);
    assert.deepEqual(original, copy);
    assert.deepEqual(fitInrAgentGeneratedPost(channel, fitted, {}), fitted);
    assert.throws(() => fitInrAgentGeneratedPost(channel, { ...original, content: original.content + " https://example.com/preserve" }, {}), /lien/);
  }
});

test("Agent finishes complete words and emoji clusters without spaces and refuses an impossible CTA", () => {
  const emoji = "👩🏽‍🎨";
  for (const channel of ["x", "pinterest"] as const) {
    const text = { title: "我们一起设计并准备您的项目".repeat(12), content: emoji.repeat(120), ctaMode: "none", hashtags: [] };
    const fitted = fitInrAgentGeneratedPost(channel, text, {});
    assert.ok(fitted.title.length > 0 && fitted.content.length > 0);
    assert.equal(fitted.content.replaceAll(emoji, ""), "");
    assert.ok(fitted.content.isWellFormed());
  }
  assert.throws(() => fitInrAgentGeneratedPost("x", {
    ...facebook, ctaMode: "custom", cta: "项目".repeat(89), ctaUrl: defaultUrl,
  }, {}), /place/);
});

test("Agent generation can load and fit whole emoji clusters without Intl.Segmenter", () => {
  const descriptor = Object.getOwnPropertyDescriptor(Intl, "Segmenter");
  Object.defineProperty(Intl, "Segmenter", { configurable: true, value: undefined });
  try {
    const isolated = runtimeModules()<typeof import("../../lib/inrAgentGeneratedPublicationText.ts")>("lib/inrAgentGeneratedPublicationText.ts");
    const emoji = "👩🏽‍🎨";
    for (const channel of ["x", "pinterest"] as const) {
      const fitted = isolated.fitInrAgentGeneratedPost(channel, { ...facebook, content: emoji.repeat(120) }, {});
      assert.ok(fitted.content.length > 0);
      assert.equal(fitted.content.replaceAll(emoji, ""), "");
    }
  } finally {
    if (descriptor) Object.defineProperty(Intl, "Segmenter", descriptor);
    else Reflect.deleteProperty(Intl, "Segmenter");
  }
});

test("regeneration and channel addition fit only the requested version, preserving media and the effective CTA", async () => {
  for (const channel of ["x", "pinterest"] as const) for (const adding of [false, true]) {
    const savedUrl = "https://example.com/retained";
    const savedCta = "Découvrir toutes les étapes de ce projet auprès de notre équipe de professionnels";
    const old = { ...facebook, ctaMode: "custom", cta: savedCta, ctaUrl: savedUrl };
    const images = [{ id: "image", kind: "image", url: "https://example.com/image.jpg" }];
    const channels = adding ? ["facebook"] : ["facebook", channel];
    const payload = { selectedChannels: channels, images, postByChannel: { facebook, ...(adding ? {} : { [channel]: old }) } };
    const before = structuredClone(payload);
    const row = { id: actionId, user_id: userId, automation_key: "publish", action_type: "publication", target_tool: "booster",
      title: "Projet", summary: "Préparer votre projet", target_channels: channels, image_assets: images, payload,
      status: adding ? "scheduled" : "pending_validation", updated_at: "2026-10-19T12:00:00Z" };
    let result: (ChannelPost & { body: string; text: string; subject: string }) | undefined;
    let calls = 0;
    const db = {
      from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }) }) }),
      rpc: async (_name: string, args: { p_user_id: string | null; p_channels: string[]; p_prepared_channel: { post: typeof result; imagesByChannel: unknown } }) => {
        if (args.p_user_id === null) return { data: { outcome: "invalid_request" }, error: null };
        assert.ok(adding);
        assert.deepEqual(args.p_channels, ["facebook"]);
        assert.deepEqual(args.p_prepared_channel.imagesByChannel, images);
        result = args.p_prepared_channel.post;
        return { data: { outcome: "saved", action: row, scheduledActions: [] }, error: null };
      },
    };
    const load = runtimeModules({
      "@/lib/requireUser": { requireUser: async () => ({ supabase: db, activeUserId: userId, authUserId: userId }) },
      "@/lib/supabaseAdmin": { supabaseAdmin: db },
      "@/lib/rateLimit": { enforceRateLimit: async () => null },
      "@/lib/aiUsageQuota": { reserveAiCredits: async () => ({ reservation: { id: "quota" } }), computeBoosterAiCredits: () => 1,
        commitAiCredits: async () => {}, rollbackAiCredits: async () => {} },
      "@/lib/boosterGenerationContext": { getBoosterGenerationContext: async () => ({ profile: {}, business: {}, recentPublications: [] }) },
      "@/lib/boosterCtaDefaultsServer": { loadBoosterCtaDefaults: async () => defaults },
      "@/lib/boosterPublishGeneration": { generateSharedBoosterPosts: async (args: { channels: string[] }) => {
        calls++;
        assert.deepEqual(args.channels, [channel]);
        return { versions: { [channel]: { ...post, ctaMode: "website", ctaUrl: defaultUrl, cta: "Découvrir nos services" } } };
      } },
      "@/lib/inrAgentMediaGeneration": {}, "@/lib/inrAgentMediaFormats": {}, "@/lib/inrAgentMediaPreferencesServer": {},
      "@/lib/inrAgentEditorialPlanning": { INR_AGENT_IMAGES_PER_PUBLICATION: 3 },
      "@/app/api/booster/connected-channels/route": { GET: async () => Response.json({ channels: { [channel]: true } }) },
      "@/lib/inrAgentPublicationRevisionServer": { saveInrAgentPublicationRevision: async (args: { payload: { postByChannel: Record<string, typeof result> }; action: object }) => {
        assert.ok(!adding);
        assert.deepEqual(args.payload.postByChannel.facebook, facebook);
        result = args.payload.postByChannel[channel];
        return { ...args.action, payload: args.payload };
      } },
    });
    const { POST } = load<{ POST(req: Request): Promise<Response> }>("app/api/agent/actions/regenerate-channel/route.ts");
    const response = await POST(new Request("http://localhost/api/agent/actions/regenerate-channel", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ actionId, channel, kind: "content", scope: "channel", prepareMissingChannel: adding }),
    }));
    assert.equal(response.status, 200);
    assert.equal(calls, 1);
    assert.ok(result);
    assert.equal(result.ctaUrl, adding ? defaultUrl : savedUrl);
    assert.equal(result.cta, adding ? "Découvrir nos services" : savedCta);
    assert.equal(result.body, result.content);
    assert.equal(result.text, result.content);
    assert.equal(result.subject, result.title);
    assertFits(channel, result);
    assert.deepEqual(payload, before);
  }
});
