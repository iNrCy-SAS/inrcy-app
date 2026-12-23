import assert from "node:assert/strict";
import * as accountPolicy from "../../lib/accountSubscriptionPolicy.ts";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { NextRequest, NextResponse } from "next/server.js";
import * as policy from "../../lib/directSignupPolicy.ts";
import * as navigation from "../../lib/basicNavigation.ts";
import * as editions from "../../lib/dashboardEdition.ts";
import * as reviewer from "../../lib/reviewerAccess.ts";
import * as normalize from "../../lib/multicompte/normalize.ts";

const USER = "11111111-1111-4111-8111-111111111111", SECONDARY = "22222222-2222-4222-8222-222222222222";
const marker = { [policy.DIRECT_SIGNUP_METADATA_KEY]: { version: 1, entry: "basique", created_at: "2026-11-19T12:00:00.000Z" } };
const compiled = ts.transpileModule(readFileSync("proxy.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
type Options = { legacyTrial?: boolean; paid?: boolean; activeWithoutContract?: boolean; secondary?: boolean; status?: string; contract?: boolean };

async function request(path: string, method = "POST", options: Options = {}) {
  const dependencies = {
    "next/server": { NextRequest, NextResponse }, "./lib/directSignupPolicy": policy,
    "./lib/basicNavigation": navigation,
    "./lib/accountSubscriptionPolicy": accountPolicy,
    "@supabase/ssr": { createServerClient: () => ({ auth: { getClaims: async () => ({ data: { claims: {
      sub: USER, app_metadata: options.legacyTrial ? {} : marker, user_metadata: { direct_signup: false, paid: true, plan: "Premium" },
    } }, error: null }) } }) },
    "./lib/accountingAccess": { hasAccountAccountingAccess: async () => false },
    "./lib/dashboardEdition": editions, "./lib/reviewerAccess": reviewer, "./lib/multicompte/normalize": normalize,
    "./lib/multicompte/constants": { ACTIVE_INRCY_ACCOUNT_COOKIE: "inrcy_uid" },
    "./lib/rateLimit": { enforceQuota: async () => null, enforceRateLimit: async () => null },
    "./lib/actusWidgetEmbed": { isPublicEmbedPath: () => false },
    "./lib/checkoutReturnRouting": { CHECKOUT_RETURN_HEADER: "checkout-return", checkoutReturnQuery: () => "" },
    "./i18n/config": { APP_LOCALE_COOKIE: "app-locale", APP_LOCALE_COOKIE_MAX_AGE: 3600, APP_LOCALE_QUERY_PARAMS: ["lang"], APP_LOCALE_REQUEST_HEADER: "app-locale", APP_LOCALE_SHARED_DOMAIN: ".inrcy.com", LEGACY_APP_LOCALE_COOKIE: "legacy-app-locale", tryNormalizeAppLocale: () => null },
  };
  const fetcher = async (input: string) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/app_settings")) return Response.json([{ maintenance_mode: false }]);
    if (url.pathname.endsWith("/profiles")) return Response.json([{ role: "user" }]);
    if (url.pathname.endsWith("/inrcy_account_subscriptions")) return Response.json(options.secondary ? [{ account_id: SECONDARY, auth_user_id: USER, status: "active", plan: "Premium", app_edition: "premium", stripe_subscription_id: "sub_secondary" }] : []);
    if (url.pathname.endsWith("/inrcy_account_members")) {
      if (url.searchParams.get("role") === "eq.owner") return Response.json([{ account_id: SECONDARY, auth_user_id: USER, role: "owner" }]);
      return Response.json([{ account_id: USER, auth_user_id: USER, role: "owner", is_default: true, inrcy_accounts: { display_name: "Principal" } },
        ...(options.secondary ? [{ account_id: SECONDARY, auth_user_id: USER, role: "owner", is_default: false, inrcy_accounts: { display_name: "Secondary" } }] : [])]);
    }
    assert.ok(url.pathname.endsWith("/subscriptions"), `Unexpected proxy read ${url.pathname}`);
    assert.equal(url.searchParams.get("user_id"), `eq.${USER}`);
    return Response.json([{ status: options.status || (options.legacyTrial ? "trialing" : options.paid || options.activeWithoutContract ? "active" : "incomplete"),
      plan: options.legacyTrial ? "Trial" : "Basic", app_edition: options.legacyTrial ? "standard" : "basic",
      trial_end_at: options.legacyTrial ? new Date(Date.now() + 21 * 86400_000).toISOString() : null, stripe_subscription_id: options.paid || options.contract ? "sub_verified" : null }]);
  };
  const output = { exports: {} as { proxy(value: NextRequest): Promise<NextResponse> } };
  new Function("module", "exports", "require", "fetch", "process", compiled)(output, output.exports, (name: string) => {
    assert.ok(Object.hasOwn(dependencies, name), `Unexpected proxy dependency ${name}`); return dependencies[name as keyof typeof dependencies];
  }, fetcher, { env: { NODE_ENV: "production", NEXT_PUBLIC_SUPABASE_URL: "https://fixture.invalid", NEXT_PUBLIC_SUPABASE_ANON_KEY: "synthetic-key" } });
  return output.exports.proxy(new NextRequest(`https://app.inrcy.com${path}`, { method,
    headers: { cookie: `inrcy_uid=${options.secondary ? SECONDARY : USER}`, accept: "text/html" } }));
}

test("the unpaid shell permits its display reads but no product settings writes", async () => {
  const dashboard = await request("/dashboard", "GET");
  assert.equal(dashboard.status, 200); assert.equal(dashboard.headers.get("x-middleware-next"), "1");
  const incompleteContract = await request("/dashboard", "GET", { status: "incomplete", contract: true });
  assert.equal(incompleteContract.status, 200); assert.equal(incompleteContract.headers.get("x-middleware-next"), "1");
  assert.equal((await request("/api/media-generation/generate", "POST", { status: "incomplete", contract: true })).status, 403);
  for (const contract of [false, true]) {
    const expired = await request("/dashboard", "GET", { status: "incomplete_expired", contract });
    assert.equal(expired.status, 200); assert.equal(expired.headers.get("x-middleware-next"), "1");
    assert.equal((await request("/api/booster/generate", "POST", { status: "incomplete_expired", contract })).status, 403);
  }
  for (const path of ["/api/ai-memory", "/api/ai-memory/analyze-channels", "/api/billing/account-subscription", "/api/booster/cta-defaults", "/api/booster/metrics", "/api/business-location", "/api/dashboard/cache-status", "/api/integrations/channel-states", "/api/integrations/status", "/api/media-generation/preferences", "/api/media-library/items", "/api/me/role", "/api/multicompte/accounts", "/api/notifications/feed", "/api/notifications/preferences", "/api/profile/versions"]) {
    const read = await request(path, "GET"); assert.equal(read.status, 200, path);
    const write = await request(path, "POST"); assert.equal(write.status, 403, path);
  }
  for (const [path, method] of [["/api/ai-memory", "PUT"], ["/api/business-location", "PUT"], ["/api/media-generation/preferences", "PATCH"]] as const) {
    const response = await request(path, method); assert.equal(response.status, 403, `${method} ${path}`);
  }
  for (const [path, method] of [["/api/ai-memory/analyze-channels", "POST"], ["/api/business-location", "POST"], ["/api/media-generation/generate", "POST"], ["/api/notifications/preferences", "PUT"]] as const) {
    const response = await request(path, method); assert.equal(response.status, 403, `${method} ${path}`);
  }
});

test("direct discovery blocks unreviewed APIs by default, including assistant and future expensive routes", async () => {
  for (const path of ["/api/assistant/chat", "/api/assistant/attachments", "/api/voice/transcribe", "/api/ai-memory/read", "/api/e-reputation/reviews", "/api/agent/actions/prepare-publish", "/api/agent/actions/regenerate-channel", "/api/media-generation/generate", "/api/boutique/order", "/api/bubble-access/ensure", "/api/loyalty/weekly-summary", "/api/stats/dashboard-bulk", "/api/integrations/pinterest/status", "/api/future-paid-operation"]) {
    for (const method of ["GET", "POST"]) {
      const response = await request(path, method); assert.equal(response.status, 403, `${method} ${path}`);
      const body = await response.json(); assert.equal(body.code, "DIRECT_SIGNUP_PAYMENT_REQUIRED"); assert.equal(body.redirectTo, "/dashboard");
      assert.equal(response.headers.get("x-middleware-next"), null);
    }
  }
  const forged = await request("/dashboard?checkout=success&paid=true&status=active", "GET", { activeWithoutContract: true });
  assert.equal(new URL(forged.headers.get("location")!).pathname, "/dashboard");
  assert.equal((await request("/api/booster/generate", "POST", { activeWithoutContract: true })).status, 403);
});

test("dashboard activity reaches its route for discovery, trials and paid accounts", async () => {
  const path = "/api/profile/last-active";
  for (const options of [{}, { status: "incomplete_expired" }, { legacyTrial: true }, { paid: true }, { secondary: true }]) {
    const response = await request(path, "POST", options);
    assert.equal(response.headers.get("x-middleware-next"), "1", JSON.stringify(options));
  }
  assert.equal((await request(path, "GET")).status, 403);
  assert.equal((await request(`${path}/other`, "POST")).status, 403);
});

test("non-active and unverified contracts get only the locked shell, never product actions", async () => {
  for (const options of [{ status: "past_due", contract: true }, { activeWithoutContract: true }, { status: "canceled" }]) {
    const response = await request("/dashboard", "GET", options);
    assert.equal(response.headers.get("x-middleware-next"), "1", JSON.stringify(options));
    const api = await request("/api/media-generation/generate", "POST", options);
    assert.equal(api.status, 403);
    assert.equal((await api.json()).redirectTo, "/dashboard");
  }
});

test("native channel activation and OAuth connection require a subscription", async () => {
  for (const [path, method] of [
    ["/api/native-channels/settings", "POST"], ["/api/inrbadge/settings", "PATCH"], ["/api/inr-search/settings", "POST"],
    ["/api/widgets/issue-token", "GET"],
    ["/api/integrations/google-business/start", "GET"], ["/api/integrations/facebook/start", "GET"],
    ["/api/integrations/pinterest/start", "GET"], ["/api/integrations/linkedin/start", "GET"],
  ] as const) {
    const blocked = await request(path, method);
    assert.equal(blocked.status, 403, `${method} ${path}`);
    assert.equal((await blocked.json()).redirectTo, "/dashboard");
    for (const options of [{ legacyTrial: true }, { paid: true }]) {
      const allowed = await request(path, method, options);
      assert.equal(allowed.headers.get("x-middleware-next"), "1", `${method} ${path} ${JSON.stringify(options)}`);
    }
  }
});

test("authentication, subscription status and payment recovery remain reachable without allowing paid tools", async () => {
  for (const path of ["/api/auth/direct-signup/status", "/api/auth/change-password", "/api/auth/sign-out", "/api/billing/checkout", "/api/billing/portal", "/api/public/basic-signup", "/api/stripe/webhook"]) {
    const response = await request(path); assert.equal(response.status, 200, path); assert.equal(response.headers.get("x-middleware-next"), "1", path);
  }
});

test("legacy trials, verified paid Basic and approved secondary contracts keep their own existing access", async () => {
  for (const options of [{ legacyTrial: true }, { paid: true }, { secondary: true }]) {
    const response = await request("/api/assistant/chat", "POST", options);
    assert.equal(response.status, 200, JSON.stringify(options)); assert.equal(response.headers.get("x-middleware-next"), "1");
  }
});

test("an unpaid account can open account security and Basic billing, but no tool through a direct URL", async () => {
  for (const path of ["/dashboard/booster/publier", "/dashboard/settings?section=abonnement", "/dashboard?panel=preferences", "/dashboard?action=publish", "/dashboard?checkout=success&billing=yearly&checkout_plan=Premium"]) {
    const response = await request(path, "GET");
    assert.equal(response.status, 307, path);
    const destination = new URL(response.headers.get("location")!);
    assert.equal(destination.pathname, "/dashboard");
    assert.equal(destination.searchParams.has("panel"), false);
    assert.equal(destination.searchParams.has("checkout_plan"), false);
    if (path.includes("checkout=success")) assert.equal(destination.searchParams.get("checkout"), "success");
  }
  for (const path of ["/dashboard?panel=compte", "/dashboard?panel=compte&panelSource=settings", "/dashboard?panel=abonnement", "/dashboard?panel=compte&_rsc=next-cache-key", "/dashboard?_rsc=next-cache-key"]) {
    const account = await request(path, "GET");
    assert.equal(account.headers.get("x-middleware-next"), "1", path);
  }
  const paid = await request("/dashboard?panel=abonnement", "GET", { paid: true });
  assert.equal(paid.headers.get("x-middleware-next"), "1");
});
