import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as linkedInPolicy from "../../lib/adsLinkedInPolicy.ts";
import * as pinterestPolicy from "../../lib/adsPinterestPolicy.ts";
import * as tikTokPolicy from "../../lib/adsTikTokPolicy.ts";
import * as tikTokLifecycle from "../../lib/tiktokTokenLifecycle.ts";
import * as persistence from "../../lib/integrationTokenRefreshPersistence.ts";

type Provider = "LinkedIn" | "Pinterest" | "TikTok";
type Branch = "access" | "refresh" | "long-lived";
type Dict = Record<string, unknown>;
type CryptoApi = typeof import("../../lib/oauthCrypto.ts");
type Api = {
  linkedInAdsAuthorization?: (userId: string) => Promise<{ token: string }>;
  pinterestAdsAccessToken?: (userId: string) => Promise<string>;
  tikTokAdsAccessToken?: (userId: string) => Promise<string>;
};
type Row = {
  id: string; user_id: string; provider: string; source: string; product: string;
  status: string; access_token_enc: string | null; refresh_token_enc: string | null;
  expires_at: string | null; scopes: string; meta: Dict;
};
type QueryResult = { data: Row; error: null };
type Query = {
  select(columns: string): Query;
  eq(key: string, value: unknown): Query;
  is(key: string, value: unknown): Query;
  update(patch: Dict): Query;
  maybeSingle(): Promise<QueryResult>;
  then: Promise<{ data: Row[]; error: null }>["then"];
};
const owner = "fixture-ads-owner";
const key = Buffer.alloc(32, 7).toString("base64");
const scenarios: Array<{ provider: Provider; branch: Branch }> = [
  { provider: "LinkedIn", branch: "access" }, { provider: "LinkedIn", branch: "refresh" },
  { provider: "Pinterest", branch: "access" }, { provider: "Pinterest", branch: "refresh" },
  { provider: "TikTok", branch: "access" }, { provider: "TikTok", branch: "refresh" },
  { provider: "TikTok", branch: "long-lived" },
];

function load<T>(file: string, modules: Dict, variables: Record<string, string | undefined>): T {
  const compiled = ts.transpileModule(readFileSync(new URL(`../../lib/${file}.ts`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const loaded = { exports: {} as T };
  new Function("module", "exports", "require", "process", "fetch", compiled)(loaded, loaded.exports, (name: string) => {
    assert.ok(Object.hasOwn(modules, name), `Unexpected dependency ${name}`);
    return modules[name];
  }, { env: variables }, modules.fixtureFetch);
  return loaded.exports;
}

function runtime(provider: Provider, branch: Branch, options: { secret?: string; corruptStoredToken?: boolean } = {}) {
  const validCrypto = load<CryptoApi>("oauthCrypto", { "server-only": {}, crypto }, { INRCY_CREDENTIALS_SECRET: key });
  const activeCrypto = load<CryptoApi>("oauthCrypto", { "server-only": {}, crypto }, { INRCY_CREDENTIALS_SECRET: options.secret });
  const access = validCrypto.encryptToken("fixture-access");
  const refresh = validCrypto.encryptToken("fixture-refresh");
  const future = new Date(Date.now() + 3_600_000).toISOString();
  let row: Row = {
    id: "fixture-integration", user_id: owner,
    provider: provider === "LinkedIn" ? "linkedin_ads" : provider.toLowerCase(),
    source: `${provider.toLowerCase()}_ads`, product: "ads", status: "connected",
    access_token_enc: branch === "refresh" && provider === "Pinterest" ? null : access,
    refresh_token_enc: branch === "long-lived" ? null : refresh,
    expires_at: branch === "long-lived" ? null : branch === "refresh" ? new Date(0).toISOString() : future,
    scopes: provider === "Pinterest" ? pinterestPolicy.PINTEREST_ADS_SCOPES.join(",") : "r_ads r_ads_reporting rw_ads",
    meta: { refresh_expires_at: future, ...(branch === "long-lived" ? { token_lifecycle: "long_lived" } : {}) },
  };
  if (options.corruptStoredToken) {
    if (branch === "refresh") row.refresh_token_enc = "fixture-corrupt-payload";
    else { row.access_token_enc = "fixture-corrupt-payload"; row.refresh_token_enc = null; }
  }
  const original = structuredClone(row);
  const writes: Dict[] = [];
  let requests = 0, leases = 0;
  let decryptionError: unknown;
  function from(table: string): Query {
    assert.equal(table, "integrations");
    let patch: Dict | undefined;
    const filters: Array<[string, unknown]> = [];
    const result = (): QueryResult => {
      assert.ok(filters.some(([name, value]) => name === "user_id" && value === owner));
      for (const [name, value] of filters) assert.equal(row[name as keyof Row], value);
      if (patch) { writes.push(structuredClone(patch)); row = { ...row, ...patch }; }
      return { data: structuredClone(row), error: null };
    };
    const query: Query = {
      select: () => query,
      eq: (name, value) => { filters.push([name, value]); return query; },
      is: (name, value) => { filters.push([name, value]); return query; },
      update: (value) => { patch = value; return query; },
      maybeSingle: async () => result(),
      then: (fulfilled, rejected) => Promise.resolve({ data: [result().data], error: null }).then(fulfilled, rejected),
    };
    return query;
  }
  const fetchImpl: typeof fetch = async (input, init) => {
    requests++;
    assert.equal(init?.method, "POST");
    const url = new URL(String(input));
    const expectedPath = provider === "LinkedIn" ? "/oauth/v2/accessToken" : provider === "Pinterest"
      ? "/v5/oauth/token" : "/open_api/v1.3/oauth2/refresh_token/";
    assert.equal(url.pathname, expectedPath, "no other provider call is allowed");
    const body = provider === "TikTok" ? JSON.parse(String(init?.body)) as Dict : Object.fromEntries(new URLSearchParams(String(init?.body)));
    assert.equal(body.refresh_token, "fixture-refresh");
    return provider === "TikTok" ? Response.json({ code: 40001, message: "refresh token invalid" }, { status: 401 })
      : Response.json({ error: "invalid_grant" }, { status: 400 });
  };
  const modules: Dict = {
    "server-only": {}, fixtureFetch: fetchImpl,
    "@/lib/supabaseAdmin": { supabaseAdmin: { from } },
    "@/lib/oauthCrypto": {
      ...activeCrypto,
      decryptToken: (value: string) => {
        try { return activeCrypto.decryptToken(value); }
        catch (error) { decryptionError = error; throw error; }
      },
    },
    "@/lib/adsLinkedInPolicy": linkedInPolicy,
    "@/lib/adsPinterestPolicy": pinterestPolicy,
    "@/lib/adsTikTokPolicy": tikTokPolicy,
    "@/lib/tiktokTokenLifecycle": tikTokLifecycle,
    "@/lib/integrationTokenRefreshPersistence": persistence,
    "@/lib/integrationTokenRefreshLock": {
      async withIntegrationTokenRefreshLock<T>(identity: Dict, work: (guard: { assertOwned(): Promise<void> }) => Promise<T>): Promise<T> {
        assert.deepEqual(identity, { userId: owner, provider: row.provider, source: row.source, product: row.product });
        leases++;
        return work({ assertOwned: async () => {} });
      },
    },
  };
  const variables = { LINKEDIN_ADS_CLIENT_ID: "fixture-client", LINKEDIN_ADS_CLIENT_SECRET: "fixture-secret",
    PINTEREST_CLIENT_ID: "fixture-client", PINTEREST_CLIENT_SECRET: "fixture-secret",
    TIKTOK_ADS_APP_ID: "fixture-client", TIKTOK_ADS_SECRET: "fixture-secret" };
  const api = load<Api>(`ads${provider}Server`, modules, variables);
  const call = () => {
    if (provider === "LinkedIn") { assert.ok(api.linkedInAdsAuthorization); return api.linkedInAdsAuthorization(owner); }
    if (provider === "Pinterest") { assert.ok(api.pinterestAdsAccessToken); return api.pinterestAdsAccessToken(owner); }
    assert.ok(api.tikTokAdsAccessToken); return api.tikTokAdsAccessToken(owner);
  };
  return { call, original, row: () => row, writes, counts: () => ({ requests, leases }),
    decryptionError: () => decryptionError, isConfigurationError: activeCrypto.isOAuthConfigurationError };
}

for (const { provider, branch } of scenarios) {
  for (const secret of [undefined, "fixture-invalid-key"]) {
    test(`${provider} ${branch}: ${secret ? "invalid" : "missing"} encryption configuration preserves the connection`, async () => {
      const run = runtime(provider, branch, { secret });
      await assert.rejects(run.call(), (error: unknown) => {
        assert.ok(run.isConfigurationError(error), "keep the recognizable server configuration error");
        assert.equal(error, run.decryptionError(), "rethrow the original error without classifying it as a revoked token");
        return true;
      });
      assert.deepEqual(run.row(), run.original);
      assert.deepEqual(run.writes, []);
      assert.equal(run.counts().requests, 0, "never send unusable credentials to an OAuth provider");
      if (branch !== "refresh" || provider === "Pinterest") assert.equal(run.counts().leases, 0);
    });
  }

  test(`${provider} ${branch}: genuinely corrupt encrypted credentials still require reconnection`, async () => {
    const run = runtime(provider, branch, { secret: key, corruptStoredToken: true });
    await assert.rejects(run.call(), (error: unknown) => {
      assert.ok(error && typeof error === "object" && "code" in error);
      assert.equal(error.code, "needs_reconnect");
      assert.equal(run.isConfigurationError(error), false);
      return true;
    });
    assert.equal(run.writes.length, 1);
    assert.equal(run.row().status, "needs_update");
    assert.equal(run.counts().requests, 0);
    assert.equal(run.row().access_token_enc, run.original.access_token_enc);
    assert.equal(run.row().refresh_token_enc, run.original.refresh_token_enc);
  });
}

for (const provider of ["LinkedIn", "Pinterest", "TikTok"] as const) {
  test(`${provider}: a real provider refresh refusal still marks reconnection`, async () => {
    const run = runtime(provider, "refresh", { secret: key });
    await assert.rejects(run.call(), (error: unknown) => {
      assert.ok(error && typeof error === "object" && "code" in error);
      assert.equal(error.code, provider === "TikTok" ? "needs_reconnect" : "authorization_invalid");
      return true;
    });
    assert.equal(run.counts().requests, 1);
    assert.equal(run.writes.length, 1);
    assert.equal(run.row().status, "needs_update");
  });

  test(`${provider}: a healthy encrypted access token remains read-only`, async () => {
    const run = runtime(provider, "access", { secret: key });
    const result = await run.call();
    assert.equal(typeof result === "string" ? result : result.token, "fixture-access");
    assert.deepEqual(run.row(), run.original);
    assert.deepEqual(run.writes, []);
    assert.deepEqual(run.counts(), { requests: 0, leases: 0 });
  });
}
