import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import ts from "typescript";
import { persistIntegrationTokenRefresh, IntegrationTokenRefreshPersistenceError } from "../../lib/integrationTokenRefreshPersistence.ts";
import * as tikTokLifecycle from "../../lib/tiktokTokenLifecycle.ts";

type Row = Record<string, unknown>;
type Client = Parameters<typeof persistIntegrationTokenRefresh>[0]["supabase"];
type Guard = { assertOwned(): Promise<void> };
type Identity = { userId: string; provider: string; source: string; product: string };
type WithLock = <T>(identity: Identity, work: (guard: Guard) => Promise<T>) => Promise<T>;
type Inputs = { supabase: Client; userId: string; snapshot: Row };
type MicrosoftRefresh = (refreshToken: string, scope: string, signal: AbortSignal) => Promise<{ ok: boolean; data: unknown }>;
type MicrosoftRuntime = {
  refreshMicrosoftMailToken(args: Inputs & { refresh: MicrosoftRefresh }): Promise<string>;
  MicrosoftMailTokenRefreshError: new () => Error & { code: string; status: number; retryable: boolean };
};
type TikTokRuntime = { getOrganicTiktokAccessToken(args: Inputs): Promise<string> };
const text = (value: unknown) => typeof value === "string" ? value : "";
const record = (value: unknown): Row => value && typeof value === "object" ? value as Row : {};
const decrypt = (value: unknown) => text(value).replace(/^enc:/, "");
const encode = (value: string) => `enc:${value}`;

function evaluate<T>(source: string, modules: Row, bindings: Row = {}, env: Row = {}): T {
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  new Function("exports", "require", "process", ...Object.keys(bindings), compiled)(exports, (name: string) => {
    assert.ok(Object.hasOwn(modules, name), `Unexpected dependency ${name}`);
    return modules[name];
  }, { env: { NODE_ENV: "test", ...env } }, ...Object.values(bindings));
  return exports as T;
}
const source = (path: string) => fs.readFileSync(path, "utf8");

function fixture(provider: "tiktok" | "microsoft", failure?: "read" | "write" | "firstWrite", response: Row = {}) {
  const original: Row = { id: "integration-fixture", user_id: "account-fixture", provider, source: provider, product: provider, status: "connected", resource_id: "profile-fixture", account_email: "sender@example.test", access_token_enc: "enc:old-access", refresh_token_enc: "enc:old-refresh", expires_at: new Date(Date.now() - 60_000).toISOString(), settings: { scopes_raw: "Mail.Send offline_access" }, meta: { needs_reconnect: true } };
  const row: Row = structuredClone(original);
  let writes = 0;
  let writeAttempts = 0;
  const supabase = { from(table: string) {
    assert.equal(table, "integrations");
    const filters: Array<[string, unknown]> = [];
    let patch: Row | null = null;
    return {
      select(columns: string) {
        if (!patch) return this;
        assert.equal(columns, "id");
        if (++writeAttempts === 1 && failure === "firstWrite") return { data: null, error: { message: "storage busy" } };
        if (failure === "write") return { data: null, error: { message: "PRIVATE_DATABASE_DETAIL" } };
        if (!filters.every(([key, value]) => (row[key] ?? null) === value)) return { data: [], error: null };
        writes++; Object.assign(row, patch);
        return { data: [{ id: row.id }], error: null };
      },
      update(value: Row) { patch = value; return this; },
      eq(key: string, value: unknown) { filters.push([key, value]); return this; },
      is(key: string, value: null) { filters.push([key, value]); return this; },
      async maybeSingle() {
        if (failure === "read") return { data: null, error: { message: "PRIVATE_DATABASE_DETAIL" } };
        if (!filters.every(([key, value]) => (row[key] ?? null) === value)) return { data: null, error: null };
        return { data: structuredClone(row), error: null };
      },
    };
  } } as unknown as Client;
  const lock = evaluate<{ withIntegrationTokenRefreshLock: WithLock; INTEGRATION_TOKEN_REFRESH_REQUEST_TIMEOUT_MS: number }>(source("lib/integrationTokenRefreshLock.ts"), {
    "server-only": {}, "node:crypto": crypto,
    "@upstash/redis": { Redis: class { constructor() { assert.fail("No network Redis in fixture"); } } },
    "@/lib/upstashMode": { shouldBypassUpstashInCurrentEnv: () => true },
  });
  const identities: Identity[] = [];
  let ownershipChecks = 0;
  const guards = { ...lock, withIntegrationTokenRefreshLock: (<T,>(identity: Identity, work: (guard: Guard) => Promise<T>) => {
    identities.push(identity);
    return lock.withIntegrationTokenRefreshLock(identity, guard => work({ assertOwned: async () => { ownershipChecks++; await guard.assertOwned(); } }));
  }) as WithLock };
  const common = {
    "@/lib/tiktokTokenLifecycle": tikTokLifecycle,
    "@/lib/oauthCrypto": { encryptToken: encode, tryDecryptToken: decrypt },
    "@/lib/integrationTokenRefreshPersistence": { persistIntegrationTokenRefresh, IntegrationTokenRefreshPersistenceError },
    "@/lib/integrationTokenRefreshLock": guards,
  };
  let providerCalls = 0;
  let latestRefresh = "old-refresh";
  const rotate = async (token: string, signal: AbortSignal) => {
    assert.ok(signal instanceof AbortSignal);
    assert.equal(token, latestRefresh, "A second provider refresh with a replaced token must never start");
    providerCalls++;
    await new Promise(resolve => setTimeout(resolve, 5));
    latestRefresh = `new-refresh-${providerCalls}`;
    return { access_token: `new-access-${providerCalls}`, refresh_token: latestRefresh, expires_in: 3_600, refresh_expires_in: 86_400, ...response };
  };
  const tiktok = evaluate<TikTokRuntime>(source("lib/tiktokTokenRefresh.ts"), { ...common, "@/lib/tiktokOAuth": { refreshTiktokAccessToken: rotate } });
  const microsoft = evaluate<MicrosoftRuntime>(source("lib/microsoftMailTokenRefresh.ts"), common);
  const refresh: MicrosoftRefresh = async (token, scope, signal) => { assert.equal(scope, "Mail.Send offline_access"); return { ok: true, data: await rotate(token, signal) }; };
  return { original, row, supabase, identities, tiktok, microsoft, refresh, get providerCalls() { return providerCalls; }, get writes() { return writes; }, get ownershipChecks() { return ownershipChecks; } };
}

function campaignSender(h: ReturnType<typeof fixture>, onGraph: () => void, refresh: MicrosoftRefresh = h.refresh) {
  const senderSource = source("lib/inrsend/sendMailFromIntegration.ts");
  const ast = ts.createSourceFile("sender.ts", senderSource, ts.ScriptTarget.Latest, true);
  const fn = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "sendViaMicrosoft");
  assert.ok(fn);
  return evaluate<{ sendViaMicrosoft(account: Row, to: string, subject: string, html: string): Promise<unknown> }>(`export ${fn.getText(ast)}`, {}, {
    supabaseAdmin: h.supabase, asString: text, asRecord: record, tryDecryptToken: decrypt,
    isExpired: () => true, refreshMicrosoftMailToken: h.microsoft.refreshMicrosoftMailToken,
    refreshMicrosoftAccessToken: refresh,
    markMailAccountReconnectRequired: async () => assert.fail("A transient failure is not a revoked mailbox"),
    sendOutlookMailWithTransferBudget: async () => { onGraph(); return new Response(null, { status: 202 }); },
    createMailProviderSendError: () => new Error("fixture send failed"),
  });
}

test("two organic TikTok callers serialize the whole rotation and reread the durable fresh pair", async () => {
  const h = fixture("tiktok");
  const first = structuredClone(h.original), second = structuredClone(h.original);
  const tokens = await Promise.all([first, second].map(snapshot => h.tiktok.getOrganicTiktokAccessToken({ supabase: h.supabase, userId: "account-fixture", snapshot })));
  assert.deepEqual(tokens, ["new-access-1", "new-access-1"]);
  assert.equal(h.providerCalls, 1);
  assert.equal(h.writes, 1);
  assert.equal(h.row.refresh_token_enc, "enc:new-refresh-1");
  assert.equal(h.ownershipChecks, 2);
  assert.deepEqual(h.identities[0], h.identities[1]);
  assert.equal(record(first.meta).needs_reconnect, undefined);
  assert.equal(record(second.meta).refresh_expires_at, record(h.row.meta).refresh_expires_at);
});

test("TikTok token deadlines accept both TTL aliases and reject malformed durations", () => {
  const now = Date.parse("2026-12-01T10:00:00Z");
  for (const field of ["refresh_expires_in", "refresh_token_expires_in"]) {
    const token = tikTokLifecycle.readTikTokTokens({ expires_in: "3600", [field]: "86400" }, now);
    assert.equal(token.expiresAt, "2026-12-01T11:00:00.000Z");
    assert.equal(token.refreshExpiresAt, "2026-12-02T10:00:00.000Z");
  }
  assert.equal(tikTokLifecycle.readTikTokTokens({ refresh_expires_in: 86400, refresh_token_expires_in: 900 }, now).refreshExpiresIn, 900);
  for (const value of [0, -1, 0.1, true, "not-a-number", "1e10", Number.MAX_SAFE_INTEGER, Infinity]) {
    const parsed = tikTokLifecycle.readTikTokTokens({ expires_in: value, refresh_expires_in: value }, now);
    assert.equal(parsed.expiresAt, null);
    assert.equal(parsed.refreshExpiresAt, null);
  }
});

test("TikTok rotates once under concurrent calls despite a transient write failure and a different expiry alias", async () => {
  const h = fixture("tiktok", "firstWrite", { refresh_expires_in: undefined, refresh_token_expires_in: "43200" });
  const rotate = (snapshot: Row) => h.tiktok.getOrganicTiktokAccessToken({ supabase: h.supabase, userId: "account-fixture", snapshot });
  const tokens = await Promise.all([rotate(structuredClone(h.original)), rotate(structuredClone(h.original))]);
  assert.deepEqual(tokens, ["new-access-1", "new-access-1"]);
  assert.equal(h.providerCalls, 1);
  assert.equal(h.writes, 1);
  assert.equal(h.ownershipChecks, 3);
  assert.equal(h.row.refresh_token_enc, "enc:new-refresh-1");
  const meta = record(h.row.meta);
  assert.equal(meta.refresh_expires_in, 43200);
  assert.equal(Date.parse(text(meta.refresh_expires_at)) - Date.parse(text(meta.tiktok_token_refreshed_at)), 43_200_000);
});

test("social TikTok never replays an omitted refresh credential after a successful access rotation", async () => {
  const h = fixture("tiktok", undefined, { refresh_token: undefined });
  const rotate = () => h.tiktok.getOrganicTiktokAccessToken({ supabase: h.supabase, userId: "account-fixture", snapshot: structuredClone(h.original) });
  assert.equal(await rotate(), "new-access-1");
  assert.equal(h.row.refresh_token_enc, null);
  assert.equal(record(h.row.meta).refresh_expires_at, null);
  h.row.expires_at = new Date(Date.now() - 1000).toISOString();
  await assert.rejects(rotate(), IntegrationTokenRefreshPersistenceError);
  assert.equal(h.providerCalls, 1);
});

test("a social renewal missing access or its TTL saves the rotated refresh only and cannot reuse the previous one", async () => {
  for (const response of [{ access_token: "" }, { expires_in: null }]) {
    const h = fixture("tiktok", undefined, { ...response, refresh_expires_in: undefined });
    h.row.meta = { refresh_expires_at: new Date(Date.now() + 60_000).toISOString() };
    const rotate = () => h.tiktok.getOrganicTiktokAccessToken({ supabase: h.supabase, userId: "account-fixture", snapshot: structuredClone(h.original) });
    await assert.rejects(rotate(), /durée valides/);
    assert.equal(h.row.refresh_token_enc, "enc:new-refresh-1");
    assert.equal(h.row.access_token_enc, "enc:old-access");
    assert.equal(record(h.row.meta).refresh_expires_at, null);
    await assert.rejects(rotate(), /durée valides/);
    assert.equal(h.row.refresh_token_enc, "enc:new-refresh-2");
  }
});

test("TikTok refresh does not replace a different profile reconnected before the lease was acquired", async () => {
  const h = fixture("tiktok");
  h.row.resource_id = "new-profile";
  await assert.rejects(h.tiktok.getOrganicTiktokAccessToken({ supabase: h.supabase, userId: "account-fixture", snapshot: h.original }), IntegrationTokenRefreshPersistenceError);
  assert.equal(h.providerCalls, 0);
  assert.equal(h.writes, 0);
});

for (const provider of ["tiktok", "microsoft"] as const) for (const failure of ["read", "write"] as const) {
  test(`${provider}: a ${failure} failure aborts instead of returning an unpersisted token`, async () => {
    const h = fixture(provider, failure);
    const args = { supabase: h.supabase, userId: "account-fixture", snapshot: h.original };
    await assert.rejects(provider === "tiktok" ? h.tiktok.getOrganicTiktokAccessToken(args) : h.microsoft.refreshMicrosoftMailToken({ ...args, refresh: h.refresh }), (error: unknown) => {
      assert.ok(error instanceof IntegrationTokenRefreshPersistenceError);
      assert.equal(error.code, "storage_unavailable");
      assert.doesNotMatch(error.message, /PRIVATE|enc:|old-refresh|new-refresh/);
      return true;
    });
    assert.equal(h.writes, 0);
  });
}

test("concurrent Microsoft send and bounce callers use one mailbox lock and retain its replacement token", async () => {
  const h = fixture("microsoft");
  const tokens = await Promise.all([1, 2].map(() => h.microsoft.refreshMicrosoftMailToken({ supabase: h.supabase, userId: "account-fixture", snapshot: structuredClone(h.original), refresh: h.refresh })));
  assert.deepEqual(tokens, ["new-access-1", "new-access-1"]);
  assert.equal(h.providerCalls, 1);
  assert.equal(h.row.refresh_token_enc, "enc:new-refresh-1");
  assert.deepEqual(h.identities[0], { userId: "account-fixture", provider: "microsoft", source: "mail", product: "integration-fixture" });
  assert.deepEqual(h.identities[0], h.identities[1]);
});

test("Microsoft preserves the stored refresh token when the provider omits a replacement", async () => {
  const h = fixture("microsoft");
  const token = await h.microsoft.refreshMicrosoftMailToken({ supabase: h.supabase, userId: "account-fixture", snapshot: h.original, refresh: async () => ({ ok: true, data: { access_token: "new-access", expires_in: 3_600 } }) });
  assert.equal(token, "new-access");
  assert.equal(h.row.refresh_token_enc, "enc:old-refresh");
});

test("Microsoft cannot send as a different mailbox reconnected under the same row", async () => {
  const h = fixture("microsoft");
  h.row.account_email = "different@example.test";
  await assert.rejects(h.microsoft.refreshMicrosoftMailToken({ supabase: h.supabase, userId: "account-fixture", snapshot: h.original, refresh: h.refresh }), IntegrationTokenRefreshPersistenceError);
  assert.equal(h.providerCalls, 0);
});

test("the actual campaign sender never dispatches Graph mail when token persistence fails", async () => {
  const h = fixture("microsoft", "write");
  let graphCalls = 0;
  const sender = campaignSender(h, () => { graphCalls++; });
  await assert.rejects(sender.sendViaMicrosoft(h.original, "recipient@example.test", "fixture", "<p>fixture</p>"), IntegrationTokenRefreshPersistenceError);
  assert.equal(graphCalls, 0);
});

for (const failure of ["network", "provider-503"] as const) {
  test(`the actual Microsoft token wrapper performs one POST on ${failure}`, async () => {
    let posts = 0;
    const fetchRuntime = evaluate<{ fetchWithRetry(input: RequestInfo | URL, init: RequestInit): Promise<Response> }>(source("lib/observability/fetch.ts"), {
      "@/lib/observability/logger": { log: { error() {} } },
    }, {
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        posts++;
        assert.equal(String(input), "https://login.microsoftonline.com/common/oauth2/v2.0/token");
        assert.equal(init?.method, "POST");
        assert.ok(init?.signal instanceof AbortSignal);
        assert.equal((init.body as URLSearchParams).get("grant_type"), "refresh_token");
        if (failure === "network") throw new TypeError("fixture fetch failed");
        return Response.json({ error: "temporarily_unavailable" }, { status: 503 });
      },
    });
    const wrapperSource = source("app/api/inbox/microsoft/send/route.ts");
    const ast = ts.createSourceFile("wrapper.ts", wrapperSource, ts.ScriptTarget.Latest, true);
    const fn = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "refreshAccessToken");
    assert.ok(fn);
    const wrapper = evaluate<{ refreshAccessToken(token: string, scope: string, signal: AbortSignal): Promise<{ ok: boolean; status: number }> }>(`export ${fn.getText(ast)}`, {}, {
      fetchWithRetry: fetchRuntime.fetchWithRetry,
    }, { MICROSOFT_CLIENT_ID: "fixture-client", MICROSOFT_CLIENT_SECRET: "fixture-secret" });
    const refresh = wrapper.refreshAccessToken("fixture-refresh", "Mail.Send", AbortSignal.timeout(30_000));
    if (failure === "network") await assert.rejects(refresh, TypeError);
    else {
      const response = await refresh;
      assert.equal(response.ok, false);
      assert.equal(response.status, 503);
    }
    assert.equal(posts, 1);
  });
}

test("a transient Microsoft refresh failure preserves sending with a token still valid inside the refresh skew", async () => {
  const h = fixture("microsoft");
  const expiry = new Date(Date.now() + 30_000).toISOString();
  h.row.expires_at = expiry;
  h.original.expires_at = expiry;
  let graphCalls = 0;
  const sender = campaignSender(h, () => { graphCalls++; }, async () => ({ ok: false, data: { error: "temporarily_unavailable" } }));
  const result = await sender.sendViaMicrosoft(h.original, "recipient@example.test", "fixture", "<p>fixture</p>");
  assert.equal(record(result).provider, "microsoft");
  assert.equal(graphCalls, 1);
  assert.equal(h.writes, 0);
  assert.equal(h.row.status, "connected");
});

for (const failure of ["network", "provider-503"] as const) {
  test(`a ${failure} Microsoft refresh failure never sends an expired token or marks a false reconnect`, async () => {
    const h = fixture("microsoft");
    let graphCalls = 0;
    const sender = campaignSender(h, () => { graphCalls++; }, async () => {
      if (failure === "network") throw new TypeError("PRIVATE_UPSTREAM_DETAIL");
      return { ok: false, data: { error: "PRIVATE_UPSTREAM_DETAIL" } };
    });
    await assert.rejects(sender.sendViaMicrosoft(h.original, "recipient@example.test", "fixture", "<p>fixture</p>"), (error: unknown) => {
      assert.ok(error instanceof h.microsoft.MicrosoftMailTokenRefreshError);
      assert.equal(error.status, 503);
      assert.equal(error.retryable, true);
      assert.doesNotMatch(error.message, /PRIVATE|old-access|refresh-/);
      return true;
    });
    assert.equal(graphCalls, 0);
    assert.equal(h.row.status, "connected");
    assert.equal(h.writes, 0);
  });
}
