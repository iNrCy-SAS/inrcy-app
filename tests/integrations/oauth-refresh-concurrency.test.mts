import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as safe from "../../lib/tsSafe.ts";
import * as persistence from "../../lib/integrationTokenRefreshPersistence.ts";
import * as linkedInAdsPolicy from "../../lib/adsLinkedInPolicy.ts";
import * as tikTokAdsPolicy from "../../lib/adsTikTokPolicy.ts";
import * as tikTokLifecycle from "../../lib/tiktokTokenLifecycle.ts";

type Dict = Record<string, unknown>;
type Api = {
  getXAccessToken?: (params: { userId: string; forceRefresh?: boolean }) => Promise<unknown>;
  getLinkedInAccessToken?: (params: { userId: string; forceRefresh?: boolean }) => Promise<unknown>;
  getPinterestAccessToken?: (userId: string) => Promise<unknown>;
  linkedInAdsAuthorization?: (userId: string) => Promise<unknown>;
  tikTokAdsAccessToken?: (userId: string) => Promise<unknown>;
};
type Provider = { name: string; file: string; provider: string; source: string; product: string;
  call(api: Api, force?: boolean): Promise<unknown> };
const owner = "fixture-owner";
const providers: Provider[] = [
  { name: "X", file: "xOAuth", provider: "x", source: "x", product: "x", call: (api, force) => api.getXAccessToken!({ userId: owner, forceRefresh: force }) },
  { name: "LinkedIn", file: "linkedinOAuth", provider: "linkedin", source: "linkedin", product: "linkedin", call: (api, force) => api.getLinkedInAccessToken!({ userId: owner, forceRefresh: force }) },
  { name: "Pinterest", file: "pinterestOAuth", provider: "pinterest", source: "pinterest", product: "pinterest", call: (api) => api.getPinterestAccessToken!(owner) },
  { name: "LinkedIn Ads", file: "adsLinkedInServer", provider: "linkedin_ads", source: "linkedin_ads", product: "ads", call: (api) => api.linkedInAdsAuthorization!(owner) },
  { name: "TikTok Ads", file: "adsTikTokServer", provider: "tiktok", source: "tiktok_ads", product: "ads", call: (api) => api.tikTokAdsAccessToken!(owner) },
];
const oldAccess = "fixture-old-access", oldRefresh = "fixture-old-refresh";
const nextAccess = "fixture-next-access", nextRefresh = "fixture-next-refresh";
const cipher = (value: string) => `fixture-cipher:${value}`;

function runtime(provider: Provider, options: { storageFailure?: boolean; zeroRows?: boolean; reconnectDuringRefresh?: boolean;
  firstWriteFailure?: boolean; tokenOverrides?: Dict;
  rejectOldRefresh?: boolean; loseLeaseAfterProvider?: boolean; omitRefreshToken?: boolean; noncedEncryption?: boolean } = {}) {
  const future = () => new Date(Date.now() + 3_600_000).toISOString();
  let row: Dict | null = {
    id: "fixture-integration", user_id: owner, provider: provider.provider, source: provider.source, product: provider.product,
    status: "connected", access_token_enc: cipher(oldAccess), refresh_token_enc: cipher(oldRefresh),
    expires_at: new Date(Date.now() - 3_600_000).toISOString(), scopes: "r_ads r_ads_reporting rw_ads",
    provider_account_id: "fixture-member", resource_id: "fixture-member", resource_label: "Fixture account",
    meta: { refresh_expires_at: future(), pinterest_api_environment: "production", profile_urn: "urn:li:person:fixture-member" },
  };
  let reads = 0, requests = 0, attempts = 0, saves = 0, assertions = 0, encryptions = 0;
  const ciphertexts = new Map<string, string>();
  const encrypt = (value: string) => {
    encryptions++;
    if (!options.noncedEncryption) return cipher(value);
    const encrypted = `fixture-nonce:${encryptions}:${value}`;
    ciphertexts.set(encrypted, value);
    return encrypted;
  };
  const decrypt = (value: unknown) => typeof value === "string"
    ? ciphertexts.get(value) ?? (value.startsWith("fixture-cipher:") ? value.slice("fixture-cipher:".length) : null) : null;
  const timeouts: number[] = [];
  const scopes: unknown[] = [];
  const copy = (value: Dict | null) => value ? structuredClone(value) : null;
  function from(table: string) {
    assert.equal(table, "integrations");
    let patch: Dict | undefined;
    const filters: Array<[string, unknown]> = [];
    const result = () => {
      if (!patch) { reads++; return { data: copy(row), error: null }; }
      attempts++;
      if (options.storageFailure || (options.firstWriteFailure && attempts === 1)) return { data: null, error: { message: "fixture-sensitive-db-detail" } };
      if (options.zeroRows || !row || !filters.every(([key, value]) => row![key] === value)) return { data: null, error: null };
      assert.ok(filters.some(([key, value]) => key === "user_id" && value === owner));
      assert.ok(filters.some(([key]) => key === "access_token_enc"));
      assert.ok(filters.some(([key]) => key === "refresh_token_enc"));
      assert.ok(filters.some(([key]) => key === "status"));
      row = { ...row, ...structuredClone(patch) }; saves++;
      return { data: { id: row.id }, error: null };
    };
    const query = {
      select: (columns?: string) => {
        if (!patch) return query;
        assert.equal(columns, "id");
        const value = result();
        return { ...value, data: value.data ? [value.data] : [] };
      },
      eq: (key: string, value: unknown) => { filters.push([key, value]); return query; },
      is: (key: string, value: unknown) => { filters.push([key, value]); return query; },
      order: () => query,
      update: (value: Dict) => { patch = value; return query; },
      limit: async () => { const value = result(); return { ...value, data: value.data ? [value.data] : [] }; },
      maybeSingle: async () => result(),
    };
    return query;
  }
  let tail = Promise.resolve();
  const lock = {
    INTEGRATION_TOKEN_REFRESH_REQUEST_TIMEOUT_MS: 30_000,
    async withIntegrationTokenRefreshLock<T>(identity: unknown, work: (guard: { assertOwned(): Promise<void> }) => Promise<T>): Promise<T> {
      scopes.push(identity);
      assert.deepEqual(identity, { userId: owner, provider: provider.provider, source: provider.source, product: provider.product });
      const previous = tail;
      let release!: () => void;
      tail = new Promise<void>((resolve) => { release = resolve; });
      await previous;
      try {
        return await work({ assertOwned: async () => {
          assertions++;
          if (options.loseLeaseAfterProvider && requests > 0) throw new Error("Fixture refresh lease expired");
        } });
      } finally { release(); }
    },
  };
  const modules: Dict = {
    "server-only": {}, crypto: {},
    "@/lib/supabaseAdmin": { supabaseAdmin: { from } },
    "@/lib/oauthCrypto": {
      encryptToken: encrypt,
      decryptToken: (value: string) => { const plaintext = decrypt(value); assert.ok(plaintext); return plaintext; },
      tryDecryptToken: decrypt,
    },
    "@/lib/observability/logger": { log: { info() {}, warn() {}, error() {} } },
    "@/lib/tsSafe": safe,
    "@/lib/integrationTokenRefreshPersistence": persistence,
    "@/lib/integrationTokenRefreshLock": lock,
    "@/lib/adsLinkedInPolicy": linkedInAdsPolicy,
    "@/lib/adsTikTokPolicy": tikTokAdsPolicy,
    "@/lib/tiktokTokenLifecycle": tikTokLifecycle,
  };
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    assert.equal(init?.method, "POST");
    assert.ok(init?.signal, "every provider request must have a bounded timeout");
    if (url.pathname.endsWith("/introspectToken")) {
      assert.equal(provider.name, "LinkedIn Ads");
      return Response.json({ active: true, client_id: "fixture-client", auth_type: "3L", scope: "r_ads,r_ads_reporting,rw_ads" });
    }
    assert.ok(["/2/oauth2/token", "/oauth/v2/accessToken", "/v5/oauth/token", "/open_api/v1.3/oauth2/refresh_token/"].includes(url.pathname), "Unmocked provider request prohibited");
    assert.ok(assertions > 0, "lease ownership must be checked before contacting the provider");
    const body = provider.name === "TikTok Ads" ? JSON.parse(String(init?.body)) as Dict : Object.fromEntries(new URLSearchParams(String(init?.body)));
    assert.equal(body.refresh_token, oldRefresh);
    requests++;
    if (options.reconnectDuringRefresh) row = { ...row, access_token_enc: cipher("fixture-reconnected-access"), refresh_token_enc: cipher("fixture-reconnected-refresh"), expires_at: future() };
    if (options.rejectOldRefresh) return provider.name === "TikTok Ads"
      ? Response.json({ code: 40001, message: "refresh token invalid" }, { status: 401 })
      : Response.json({ error: "invalid_grant" }, { status: 400 });
    const data = { access_token: nextAccess, ...(options.omitRefreshToken ? {} : { refresh_token: nextRefresh }), expires_in: 3600, refresh_token_expires_in: 86400, ...options.tokenOverrides };
    return Response.json(provider.name === "TikTok Ads" ? { code: 0, data } : data);
  };
  const variables = { X_CLIENT_ID: "fixture-client", LINKEDIN_CLIENT_ID: "fixture-client", LINKEDIN_CLIENT_SECRET: "fixture-secret",
    PINTEREST_CLIENT_ID: "fixture-client", PINTEREST_CLIENT_SECRET: "fixture-secret", LINKEDIN_ADS_CLIENT_ID: "fixture-client",
    LINKEDIN_ADS_CLIENT_SECRET: "fixture-secret", TIKTOK_ADS_APP_ID: "fixture-client", TIKTOK_ADS_SECRET: "fixture-secret" };
  const output = ts.transpileModule(readFileSync(new URL(`../../lib/${provider.file}.ts`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const loaded = { exports: {} as Api };
  new Function("module", "exports", "require", "fetch", "process", "AbortSignal", output)(loaded, loaded.exports, (name: string) => {
    assert.ok(Object.hasOwn(modules, name), `Unexpected dependency ${name}`); return modules[name];
  }, fetchImpl, { env: variables }, { timeout: (milliseconds: number) => { timeouts.push(milliseconds); return AbortSignal.timeout(milliseconds); } });
  const call = async (force = false) => {
    try {
      const result = await provider.call(loaded.exports, force);
      const data = safe.asRecord(result);
      return { token: typeof result === "string" ? result : typeof data.token === "string" ? data.token : data.accessToken,
        error: data.error || null, snapshot: data.row ? copy(safe.asRecord(data.row)) : null };
    } catch (error) { return { token: null, error, snapshot: null }; }
  };
  return { call, row: () => row, counts: () => ({ reads, requests, attempts, saves, assertions, encryptions }), scopes, timeouts };
}

test("TikTok Ads retries only the conditional storage operation, retaining the rotated pair and alternate TTL", async () => {
  const run = runtime(providers.find(item => item.name === "TikTok Ads")!, {
    firstWriteFailure: true, noncedEncryption: true, tokenOverrides: { refresh_expires_in: 7200, refresh_token_expires_in: undefined },
  });
  const before = Date.now();
  assert.equal((await run.call()).token, nextAccess);
  const expires = Date.parse(String(safe.asRecord(run.row()?.meta).refresh_expires_at));
  assert.ok(expires >= before + 7_200_000 && expires <= Date.now() + 7_200_000);
  assert.equal(run.counts().requests, 1);
  assert.equal(run.counts().attempts, 2);
  assert.equal(run.counts().encryptions, 2);
  assert.equal(run.counts().saves, 1);
});

test("a TikTok Ads rotation missing a valid access deadline never reuses a replaced refresh token or its deadline", async () => {
  const run = runtime(providers.find(item => item.name === "TikTok Ads")!, {
    tokenOverrides: { expires_in: -1, refresh_token_expires_in: undefined },
  });
  const result = await run.call();
  assert.ok(result.error);
  assert.equal(result.token, null);
  assert.equal(run.row()?.access_token_enc, cipher(oldAccess));
  assert.equal(run.row()?.refresh_token_enc, cipher(nextRefresh));
  assert.equal(safe.asRecord(run.row()?.meta).refresh_expires_at, null);
  assert.equal(run.counts().requests, 1);
});

for (const provider of providers) {
  test(`${provider.name}: refresh returns a token only after its rotated pair is durably stored`, async () => {
    const run = runtime(provider);
    const result = await run.call();
    assert.equal(result.error, null); assert.equal(result.token, nextAccess);
    assert.equal(run.row()?.access_token_enc, cipher(nextAccess));
    assert.equal(run.row()?.refresh_token_enc, cipher(nextRefresh));
    assert.equal(run.counts().saves, 1); assert.ok(run.counts().reads >= 2);
    assert.ok(run.counts().assertions >= 2); assert.ok(run.timeouts.every((value) => value > 0 && value <= 30_000));
  });

  test(`${provider.name}: two complete refresh callers serialize and reuse the first caller's saved pair`, async () => {
    const run = runtime(provider);
    const results = await Promise.all([run.call(true), run.call(true)]);
    assert.deepEqual(results.map((value) => value.token), [nextAccess, nextAccess]);
    assert.ok(results.every((value) => value.error === null));
    assert.equal(run.counts().requests, 1); assert.equal(run.counts().saves, 1);
    assert.equal(run.scopes.length, 2);
  });

  test(`${provider.name}: a provider that omits its refresh token preserves the stored refresh credential`, async () => {
    const run = runtime(provider, { omitRefreshToken: true });
    const result = await run.call();
    assert.equal(result.error, null); assert.equal(result.token, nextAccess);
    assert.equal(run.row()?.refresh_token_enc, cipher(oldRefresh));
    assert.equal(run.counts().saves, 1);
  });

  test(`${provider.name}: storage failure and a zero-row CAS cannot report a successful refresh`, async () => {
    for (const options of [{ storageFailure: true }, { zeroRows: true }, { loseLeaseAfterProvider: true }]) {
      const run = runtime(provider, options); const result = await run.call();
      assert.ok(result.error); assert.ok(!result.token); assert.equal(run.counts().saves, 0);
      assert.equal(run.row()?.refresh_token_enc, cipher(oldRefresh));
      assert.equal(String(result.error).includes("fixture-sensitive-db-detail"), false);
    }
  });

  test(`${provider.name}: an in-flight response cannot overwrite a newer reconnected pair`, async () => {
    const run = runtime(provider, { reconnectDuringRefresh: true });
    const result = await run.call();
    assert.ok(result.error); assert.ok(!result.token); assert.equal(run.counts().saves, 0);
    assert.equal(run.row()?.access_token_enc, cipher("fixture-reconnected-access"));
    assert.equal(run.row()?.refresh_token_enc, cipher("fixture-reconnected-refresh"));
    const latest = await run.call();
    assert.equal(latest.token, "fixture-reconnected-access"); assert.equal(run.counts().requests, 1);
  });
}

for (const provider of providers.filter((value) => value.product === "ads")) {
  test(`${provider.name}: rejection of an old refresh cannot mark a newer connection as needing authorization`, async () => {
    const run = runtime(provider, { reconnectDuringRefresh: true, rejectOldRefresh: true });
    const result = await run.call();
    assert.ok(result.error); assert.equal(run.row()?.status, "connected");
    assert.equal(run.counts().saves, 0); assert.equal(run.row()?.refresh_token_enc, cipher("fixture-reconnected-refresh"));
  });
}

for (const provider of providers.filter((value) => ["X", "LinkedIn"].includes(value.name))) {
  test(`${provider.name}: the returned row is the durable snapshot even when encryption uses a fresh nonce each time`, async () => {
    const run = runtime(provider, { noncedEncryption: true });
    const result = await run.call();
    assert.equal(result.error, null); assert.equal(result.token, nextAccess);
    assert.equal(run.counts().encryptions, 2, "encrypt each credential once and reuse the saved ciphertext in the returned row");
    assert.deepEqual(result.snapshot, run.row());
    assert.notEqual(result.snapshot?.access_token_enc, cipher(nextAccess));
    assert.notEqual(result.snapshot?.refresh_token_enc, cipher(nextRefresh));
  });
}
