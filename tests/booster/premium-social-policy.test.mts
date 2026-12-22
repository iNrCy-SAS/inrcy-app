import { test } from "node:test";
import assert from "node:assert/strict";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import { isActivePremiumContract, validatePremiumSocialPost } from "../../lib/premiumSocialPolicy.ts";
import { normalizeBoosterPublishChannel, INR_AGENT_TO_BOOSTER_PUBLISH_CHANNEL } from "../../lib/inrAgentPublishChannels.ts";
import { filterInrAgentPublicationChannels } from "../../lib/inrAgentPublicationChannelSelection.ts";
import { preparedAgentChannelUsingExistingMedia } from "../../lib/inrAgentNewPublicationChannel.ts";
import { buildInrAgentMediaFormatPlan, bindInrAgentMediaFormatVariants } from "../../lib/inrAgentMediaFormats.ts";
import { parseBusinessDnaAnalysisSelection } from "../../lib/businessDnaAnalysisSelection.ts";

test("Premium contract classification ignores edition and untrusted role fields", () => {
  const now = Date.parse("2026-01-02T18:00:00Z");
  const premium = { plan: "Premium", status: "active", start_date: "2026-01-01", end_date: "2026-01-02" };
  assert.equal(isActivePremiumContract(premium, now), true);
  assert.equal(isActivePremiumContract(premium, Date.parse("2026-01-03T00:00:00Z")), false);
  assert.equal(isActivePremiumContract(null, now), false);
  for (const patch of [{ start_date: "2026-01-03" }, { end_date: "invalid" }, { start_date: "invalid" },
    { plan: "Founder" }, { plan: "Basic", app_edition: "premium" }, { plan: "Standard", role: "admin" },
    { plan: "premium-test" }, ...["trialing", "paused", "past_due", "unpaid", "canceled"].map(status => ({ status }))]) {
    assert.equal(isActivePremiumContract({ ...premium, ...patch }, now), false, JSON.stringify(patch));
  }
});

test("secondary accounts cannot inherit a legacy subscription, including on owner lookup failure", async () => {
  let membership = { account_id: "secondary", auth_user_id: "owner", is_default: false };
  let subscription: Record<string, unknown> | null = null;
  let unavailable = false, legacyCalls = 0;
  const load = runtimeModules({
    "@/lib/supabaseAdmin": { supabaseAdmin: { from(table: string) {
      return {
        select() { return this; }, eq() { return this; }, abortSignal() { return this; },
        maybeSingle() {
          if (table === "inrcy_account_members") return { data: membership };
          assert.equal(table, "subscriptions"); legacyCalls++;
          return { data: { user_id: "owner", status: "active", plan: "Premium" } };
        }
      };
    } } },
    "@/lib/accountBillingSubscriptionServer": { getApprovedAccountSubscription(account: string, owner: string) {
      assert.equal(account, "secondary"); assert.equal(owner, "owner");
      if (unavailable) throw Error("offline");
      return subscription;
    } }
  });
  const { hasPremiumSocialAccess } = load<typeof import("../../lib/premiumSocialAccess.ts")>("lib/premiumSocialAccess.ts");
  assert.equal(await hasPremiumSocialAccess("secondary"), false);
  subscription = { plan: "Premium", status: "active" };
  assert.equal(await hasPremiumSocialAccess("secondary"), true);
  assert.equal(await hasPremiumSocialAccess("different"), false);
  membership = { ...membership, is_default: true };
  subscription = { plan: "Standard", status: "active" };
  assert.equal(await hasPremiumSocialAccess("secondary"), false);
  subscription = null; unavailable = true;
  assert.equal(await hasPremiumSocialAccess("secondary"), false);
  assert.equal(legacyCalls, 0);
  unavailable = false;
  assert.equal(await hasPremiumSocialAccess("secondary"), true);
  assert.equal(legacyCalls, 1);
});


test("Only a verified platform admin on their own primary account bypasses the subscription", async t => {
  const snap = process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
  delete process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
  const prior = process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED;
  delete process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED;
  t.after(() => {
    if (snap === undefined) delete process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
    else process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED = snap;
    if (prior === undefined) delete process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED;
    else process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED = prior;
  });
  const primary = "primary";
  const member = { account_id: primary, auth_user_id: primary, is_default: true };
  const contract = { plan: "Standard", status: "active" };
  let role = "admin", failedTable = "";
  const load = runtimeModules({
    "@/lib/supabaseServer": {},
    "@/lib/supabaseAdmin": { supabaseAdmin: { from(table: string) {
      return {
        select() { return this; }, eq() { return this; }, abortSignal() { return this; },
        maybeSingle() {
          const error = table === failedTable ? new Error("offline") : null;
          if (table === "inrcy_account_members") return { data: member, error };
          if (table === "profiles") return { data: { role }, error };
          throw new Error(table);
        }
      };
    } } },
    "@/lib/accountBillingSubscriptionServer": { getApprovedAccountSubscription: async () => contract }
  });
  const { hasPremiumSocialAccess: access, hasActivePremiumSubscription } = load<typeof import("../../lib/premiumSocialAccess.ts")>("lib/premiumSocialAccess.ts");
  assert.equal(await hasActivePremiumSubscription(primary), false, "admin privileges never include licensed music");
  const social = ["snapchat", "bluesky"];
  assert.equal(await access(primary, ["bluesky"], primary), true);
  assert.equal(await access(primary, social, primary), true, "verified admin can test Snapchat");
  assert.equal(await access(primary, ["snapchat"]), true, "deferred jobs check the same admin account");
  contract.plan = "Premium";
  assert.equal(await hasActivePremiumSubscription(primary), true);
  assert.equal(await access(primary, social, "colleague"), false, "actor does not inherit the admin role");
  member.is_default = false;
  assert.equal(await access(primary, social, primary), false, "secondary account");
  member.is_default = true;
  role = "user";
  assert.equal(await access(primary, social, primary), false, "even an active Premium subscription must wait");
  assert.equal(await access(primary, ["snapchat"]), false, "deferred jobs cannot reopen Snapchat");
  assert.equal(await access(primary, ["bluesky"], primary), true);
  for (const plan of ["Basic", "Standard", "Founder"]) {
    contract.plan = plan;
    assert.equal(await access(primary, ["bluesky"], primary), true, plan);
    assert.equal(await access(primary, ["bluesky"]), true, "deferred Bluesky publication");
    assert.equal(await access(primary), false, "Bluesky must not unlock Premium rights on " + plan);
    assert.equal(await access(primary, social, primary), false, "mixed selection on " + plan);
  }
  contract.plan = "Standard";
  role = "admin";
  process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED = "true";
  assert.equal(await access(primary, social, primary), true, "verified admin on their current Standard account");
  assert.equal(await access(primary, social), true, "deferred jobs use their target account");
  assert.equal(await access(primary, social, "colleague"), false, "member cannot assume admin identity");
  assert.equal(await access(primary, ["dailymotion"], primary), false, "unreleased channel");
  for (const table of ["profiles", "inrcy_account_members"]) {
    failedTable = table;
    assert.equal(await access(primary, social, primary), false, table);
  }
  failedTable = "";
  member.is_default = false;
  assert.equal(await access(primary, social, primary), false);
  member.account_id = "secondary";
  assert.equal(await access("secondary", social, primary), false);
  assert.equal(await access("secondary", social), false);
  member.account_id = primary;
  member.is_default = true;
  for (role of ["staff", "reviewer", "owner", "user"]) {
    assert.equal(await access(primary, social, primary), false, role);
    assert.equal(await access(primary, social), false, "revoked admin access");
  }
  contract.plan = "Premium";
  assert.equal(await access(primary, social, primary), true);
  contract.status = "canceled";
  assert.equal(await access(primary, social, primary), false);
});

test("native destinations share prepared assets, preserve ordering and honour pending approval", () => {
  assert.equal(Object.keys(INR_AGENT_TO_BOOSTER_PUBLISH_CHANNEL).length, 14);
  const channels = ["instagram", "snapchat", "bluesky"];
  for (const channel of channels) assert.equal(normalizeBoosterPublishChannel(channel), channel);
  const payload = { publicationChannelSelection: { version: 1, pendingChannels: ["snapchat"] } };
  assert.deepEqual(filterInrAgentPublicationChannels(payload, channels), ["instagram", "bluesky"]);
  const plan = buildInrAgentMediaFormatPlan({ kind: "image", channels });
  assert.deepEqual(plan.formats, ["portrait", "story"]);
  const images = Array.from({ length: 5 }, (_, id) => ({ id, kind: "image" }));
  const story = images.map(({ id }) => ({ id: id + 20, kind: "image" }));
  const mapped = bindInrAgentMediaFormatVariants({ channels, variants: { version: 1, kind: "image",
    defaultFormat: "portrait", byFormat: { portrait: images, story } } });
  assert.deepEqual(mapped.imagesByChannel.snapchat, story.slice(0, 1));
  assert.deepEqual(mapped.imagesByChannel.bluesky, images.slice(0, 4));
  assert.deepEqual(mapped.imagesByChannel.instagram, images);
  for (const channel of ["snapchat", "bluesky"]) {
    const next = preparedAgentChannelUsingExistingMedia({ channel, post: {}, payload, imageAssets: images });
    assert.ok("imagesByChannel" in next);
    assert.equal(next.imagesByChannel.length, channel === "snapchat" ? 1 : 4);
  }
  assert.equal(images.length, 5);
});

test("Bluesky counts graphemes, UTF-8 bytes, links and attachment limits", () => {
  const post = { accountId: "a", mediaKind: "none" as const, mediaUrls: [], text: "e\u0301".repeat(300) };
  assert.equal(validatePremiumSocialPost("bluesky", post), null);
  assert.equal(validatePremiumSocialPost("bluesky", { ...post, link: "https://example.com" }), "bluesky_text_limit");
  assert.equal(validatePremiumSocialPost("bluesky", { ...post, text: "👨‍👨‍👧‍👦".repeat(160) }), "bluesky_text_limit");
  assert.equal(validatePremiumSocialPost("bluesky", { ...post, text: "" }), "bluesky_empty_post");
  assert.equal(validatePremiumSocialPost("bluesky", { ...post, mediaKind: "image", mediaUrls: Array(5).fill("a") }), "bluesky_media_limit");
});

test("Snapchat accepts silent stories and requires a video for Spotlight", () => {
  const image = { accountId: "a", mediaKind: "image" as const, mediaUrls: ["a"], text: "" };
  assert.equal(validatePremiumSocialPost("snapchat", image), null);
  for (const text of ["x\na", "🇫🇷", "🤗", "x".repeat(251), "x\u2028a", "1️⃣"]) {
    assert.equal(validatePremiumSocialPost("snapchat", { ...image, text }), "snapchat_story_caption_invalid");
  }
  assert.equal(validatePremiumSocialPost("snapchat", { ...image, format: "spotlight" }), "snapchat_spotlight_video_required");
  assert.equal(validatePremiumSocialPost("snapchat", { ...image, format: "spotlight", mediaKind: "video", text: "x".repeat(161) }), "snapchat_spotlight_text_limit");
  assert.equal(validatePremiumSocialPost("snapchat", { ...image, mediaUrls: ["a","b"] }), "snapchat_single_media_required");
});

test("all thirteen eligible Business DNA sources can be selected in one operation", () => {
  const selectedChannels = Object.values(INR_AGENT_TO_BOOSTER_PUBLISH_CHANNEL).filter(channel => channel !== "inr_search");
  assert.equal(parseBusinessDnaAnalysisSelection({ selectedChannels })?.length, 13);
});
