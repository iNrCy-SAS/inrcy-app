import assert from "node:assert/strict";
import { createHash, createPrivateKey, generateKeyPairSync, randomBytes } from "node:crypto";
import test from "node:test";
import * as sdk from "@atproto/oauth-client-node";
import {
  blueskyOrigin, blueskyRequestOrigin, CALLBACK_PATH, createBlueskyOAuth, isBlueskyConfigured, OAUTH_SCOPE, type OAuthFlow, validateGrant,
} from "../../lib/bluesky/oauth.ts";
import { BSKY_ISSUER, normalizeHandle, trustedBlueskyEndpoint } from "../../lib/bluesky/protocol.ts";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

const origin = "https://app.example.org";
const did = "did:plc:abcdefghijklmnopqrstuvwx";
const pds = "https://example.us-east.host.bsky.network";
const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();

function configure(t: test.TestContext, extra: Record<string, string> = {}) {
  const values = {
    NODE_ENV: "test", BLUESKY_OAUTH_ORIGIN: origin, BLUESKY_OAUTH_PRIVATE_KEY: key,
    INRCY_CREDENTIALS_SECRET: randomBytes(32).toString("base64"),
    ...extra,
  };
  for (const [name, value] of Object.entries(values)) {
    const old = process.env[name];
    process.env[name] = value;
    t.after(() => { if (old === undefined) delete process.env[name]; else process.env[name] = old; });
  }
}

test("public metadata and SDK agree on their discoverable identity, callback, public signing key and least permissions", async t => {
  configure(t);
  const load = runtimeModules({ "@atproto/oauth-client-node": sdk });
  const { GET } = load<typeof import("../../app/oauth-client-metadata.json/route.ts")>("app/oauth-client-metadata.json/route.ts");
  const request = new Request(origin + "/oauth-client-metadata.json");
  const response = await GET(request);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type")!, /application\/json/);
  const document = await response.json();
  const client = await createBlueskyOAuth();
  assert.deepEqual(document, JSON.parse(JSON.stringify(client.clientMetadata)));
  assert.equal(document.client_id, origin + "/oauth-client-metadata.json");
  assert.equal(document.client_uri, origin);
  assert.equal(document.application_type, "web");
  assert.deepEqual(document.redirect_uris, [origin + "/api/integrations/bluesky/callback"]);
  assert.deepEqual(document.grant_types, ["authorization_code", "refresh_token"]);
  assert.deepEqual(document.response_types, ["code"]);
  assert.equal(document.token_endpoint_auth_method, "private_key_jwt");
  assert.equal(document.token_endpoint_auth_signing_alg, "ES256");
  assert.equal(document.dpop_bound_access_tokens, true);
  assert.equal(document.scope, "atproto repo:app.bsky.feed.post?action=create&action=delete blob:image/jpeg blob:video/mp4");
  assert.deepEqual(document.jwks, JSON.parse(JSON.stringify(client.jwks)));
  assert.equal(document.jwks.keys.length, 1);
  assert.equal(document.jwks.keys[0].crv, "P-256");
  assert.equal(document.jwks.keys[0].d, undefined);
  assert.ok(!JSON.stringify(document).includes("PRIVATE KEY"));
  assert.equal((await GET(new Request("https://other.example.org/oauth-client-metadata.json"))).status, 403);
  delete process.env.BLUESKY_OAUTH_PRIVATE_KEY;
  assert.equal(isBlueskyConfigured(), false);
  assert.equal((await GET(request)).status, 503);
});

test("compact P-256 secret and multiline or escaped PKCS8 PEM have exactly the same public JWKS", async t => {
  configure(t);
  const original = JSON.stringify((await createBlueskyOAuth()).jwks);
  const d = createPrivateKey(key).export({format: "jwk"}).d!;
  assert.equal(d.length, 43);
  for (const encoded of [d, key.replace(/\n/g, "\\n"), key.replace(/\n/g, "\r\n")]) {
    process.env.BLUESKY_OAUTH_PRIVATE_KEY = encoded;
    assert.equal(isBlueskyConfigured(), true);
    const client = await createBlueskyOAuth();
    assert.equal(JSON.stringify(client.jwks), original);
    assert.ok(!JSON.stringify(client.clientMetadata).includes(d));
  }
});

test("incomplete PEM, malformed, padded, non-canonical and invalid P-256 scalars are rejected", async t => {
  configure(t);
  const d = createPrivateKey(key).export({format: "jwk"}).d!;
  const wrongCurve = generateKeyPairSync("ec", { namedCurve: "secp384r1" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  for (const invalid of [key.slice(0, 60), key.split("\n")[1], d.slice(0, 42), d + "=", d.slice(0, 42) + "+",
    d.slice(0,42) + "B", Buffer.alloc(32).toString("base64url"), Buffer.alloc(32,255).toString("base64url"), wrongCurve]) {
    process.env.BLUESKY_OAUTH_PRIVATE_KEY = invalid;
    assert.equal(isBlueskyConfigured(), false);
    await assert.rejects(createBlueskyOAuth(), { message: "bluesky_invalid_signing_key" });
  }
});

test("handles, callback origins and upstream services are restricted", () => {
  assert.equal(normalizeHandle(null), "");
  assert.equal(normalizeHandle("@Maison.Example"), "maison.example");
  for (const handle of ["@","bad handle", "name", "https://bad.example", "123.123.123.123", "a..b"]) {
    assert.throws(() => normalizeHandle(handle), /invalid_handle/);
  }
  assert.equal(trustedBlueskyEndpoint(pds).origin, pds);
  for (const value of ["https://service.invalid", "https://bsky.social.invalid", "https://user@bsky.social", "http://bsky.social", pds + ":9443"]) {
    assert.throws(() => trustedBlueskyEndpoint(value), /untrusted_endpoint/);
  }
});

function mockProvider(t: test.TestContext, local = false) {
  let challenge = "";
  let state = "";
  let grants = 0;
  let revoked = 0;
  let tokenError = "";
  let clientId = "";
  const callback = (local ? "http://127.0.0.1:3000" : origin) + CALLBACK_PATH;
  const previous = globalThis.fetch;
  t.after(() => { globalThis.fetch = previous; });
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const response = (data: unknown, status = 200) => {
      const r = Response.json(data, { status });
      Object.defineProperty(r, "url", { value: url.href });
      return r;
    };
    if (url.pathname === "/.well-known/oauth-protected-resource") {
      return response({ resource: url.origin, authorization_servers: [BSKY_ISSUER] });
    }
    if (url.pathname === "/.well-known/oauth-authorization-server") return response({
      issuer: BSKY_ISSUER, client_id_metadata_document_supported: true,
      authorization_endpoint: BSKY_ISSUER + "/oauth/authorize", token_endpoint: BSKY_ISSUER + "/oauth/token",
      pushed_authorization_request_endpoint: BSKY_ISSUER + "/oauth/par", revocation_endpoint: BSKY_ISSUER + "/oauth/revoke",
      token_endpoint_auth_methods_supported: ["private_key_jwt", "none"], token_endpoint_auth_signing_alg_values_supported: ["ES256"],
      response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"],
      require_pushed_authorization_requests: true, code_challenge_methods_supported: ["S256"],
      dpop_signing_alg_values_supported: ["ES256"], authorization_response_iss_parameter_supported: true,
    });
    if (url.hostname === "plc.directory") return response({
      id: did, alsoKnownAs: ["at://example.bsky.social"],
      service: [{ id: "#atproto_pds", type: "AtprotoPersonalDataServer", serviceEndpoint: pds }],
    });
    if (url.pathname === "/xrpc/com.atproto.identity.resolveHandle") return response({ did });
    if (url.pathname === "/xrpc/app.bsky.actor.getProfile") return response({ did, handle: "example.bsky.social" });
    const body = new URLSearchParams(await request.text());
    if (url.pathname === "/oauth/par") {
      assert.ok(request.headers.get("DPoP"));
      assert.equal(body.has("client_assertion"), !local);
      assert.equal(body.get("redirect_uri"), callback);
      clientId = body.get("client_id")!;
      assert.equal(body.get("scope"), OAUTH_SCOPE);
      assert.equal(body.get("code_challenge_method"), "S256");
      challenge = body.get("code_challenge")!;
      state = body.get("state")!;
      return response({ request_uri: "urn:ietf:params:oauth:request_uri:fixture", expires_in: 60 }, 201);
    }
    if (url.pathname === "/oauth/token") {
      assert.ok(request.headers.get("DPoP"));
      assert.equal(body.get("client_id"), clientId);
      assert.equal(body.has("client_assertion"), !local);
      if (!grants) {
        assert.equal(body.get("grant_type"), "authorization_code");
        assert.equal(body.get("redirect_uri"), callback);
        assert.equal(createHash("sha256").update(body.get("code_verifier")!).digest("base64url"), challenge);
      } else {
        assert.equal(body.get("grant_type"), "refresh_token");
        assert.equal(body.get("refresh_token"), "refresh-" + grants);
        if (tokenError) return response({ error: tokenError }, tokenError === "invalid_grant" ? 400 : 503);
      }
      grants++;
      return response({ sub: did, token_type: "DPoP", access_token: "access-" + grants,
        refresh_token: "refresh-" + grants, scope: OAUTH_SCOPE, expires_in: local && grants === 1 ? 1 : 3600 });
    }
    if (url.pathname === "/oauth/revoke") { revoked++; return response({}); }
    throw new Error("Unmocked endpoint " + url.pathname);
  };
  return {
    get state() { return state; }, get grants() { return grants; }, get revoked() { return revoked; },
    get clientId() { return clientId; }, setTokenError(value: string) { tokenError = value; },
  };
}

test("official OAuth client completes a simulated PAR, PKCE, DPoP login, refresh and revocation without a live account", async t => {
  configure(t);
  const provider = mockProvider(t);
  const flow: OAuthFlow = {};
  const authorization = await createBlueskyOAuth(flow);
  const login = await authorization.authorize(BSKY_ISSUER);
  assert.equal(login.origin, BSKY_ISSUER);
  assert.ok(flow.pending && provider.state === flow.pending.id);
  const callback = await createBlueskyOAuth(flow);
  const params = new URLSearchParams({ state: provider.state, iss: BSKY_ISSUER, code: "fixture-code" });
  const { session } = await callback.callback(params);
  assert.equal(session.sub, did);
  assert.equal(flow.pending, undefined);
  await assert.rejects(callback.callback(params));
  assert.ok(flow.authorized);
  validateGrant(flow.authorized, did);
  for (const aud of ["https://public.api.bsky.app", "https://plc.directory", pds + "/xrpc", pds + "?next=untrusted"]) {
    const invalid = { ...flow.authorized, tokenSet: { ...flow.authorized.tokenSet, aud } };
    assert.throws(() => validateGrant(invalid, did), /untrusted_endpoint/);
  }
  assert.throws(() => validateGrant(flow.authorized!, "other-account"), /grant_incomplete/);
  await (await createBlueskyOAuth(flow)).restore(did, true);
  assert.equal(provider.grants, 2);
  assert.equal(flow.authorized.tokenSet.refresh_token, "refresh-2");
  await callback.revoke(did);
  assert.equal(provider.revoked, 1);
  assert.equal(flow.authorized, undefined);
});

test("the configured server port is the only permitted local destination and production never enables loopback", t => {
  configure(t, { NODE_ENV: "development", PORT: "3017", BLUESKY_OAUTH_PRIVATE_KEY: "" });
  assert.equal(blueskyOrigin(), "http://127.0.0.1:3017");
  assert.equal(isBlueskyConfigured(), true);
  const url = "http://localhost:3017";
  for (const host of ["evil.example:3017", "localhost:3018", "127.0.0.1:3000", "127.0.0.1:3017@evil.example"]) {
    assert.equal(blueskyRequestOrigin(new Request(url, { headers: { host } })), null);
  }
  assert.equal(blueskyRequestOrigin(new Request("http://localhost:3000")), null);
  assert.equal(blueskyRequestOrigin(new Request("https://evil.example", { headers: { host: "localhost:3017" } })), null);
  Object.assign(process.env, { NODE_ENV: "production", BLUESKY_OAUTH_PRIVATE_KEY: key });
  assert.equal(blueskyOrigin(), origin);
  assert.equal(blueskyRequestOrigin(new Request(url)), null);
  for (const local of ["http://localhost:3017", "http://127.0.0.1:3017", "https://localhost:3017"]) {
    process.env.BLUESKY_OAUTH_ORIGIN = local;
    assert.equal(isBlueskyConfigured(), false);
  }
});

// Keep the real route handlers, SDK, DPoP, state cookies, encryption and
// refresh logic. Only replace the provider and platform service boundaries.
function localApp(t: test.TestContext) {
  configure(t, { NODE_ENV: "development", PORT: "3000", BLUESKY_OAUTH_PRIVATE_KEY: "" });
  const provider = mockProvider(t, true);
  let row: Record<string, unknown> | null = null;
  const load = runtimeModules({
    "@atproto/oauth-client-node": sdk,
    "@/lib/multicompte/server": {
      getCurrentInrcyAccountScope: async () => ({ user: { id: "operator" }, scope: { activeUserId: "team" }, supabase: {} }),
    },
    "@/lib/premiumSocialAccess": { hasPremiumSocialAccess: async () => true },
    "@/lib/appBubbleAccessServer": { isAppBubbleEnabledForUser: async () => true },
    "@/lib/statsCache": { clearAllToolCaches: async () => {} },
    "@/lib/rateLimit": { enforceRateLimit: async () => null, getClientIp: () => "test" },
    "@/lib/integrationTokenRefreshLock": {
      withIntegrationTokenRefreshLock: async (_: unknown, run: (guard: unknown) => unknown) => run({ assertOwned: async () => {} }),
    },
    "@/lib/supabaseAdmin": {
      supabaseAdmin: {
        from() {
          let changes: Record<string, unknown> | undefined;
          let deleting = false;
          let matches = false;
          const query = {
            select() { return query; },
            update(payload: Record<string, unknown>) { changes = payload; return query; },
            delete() { deleting = true; return query; },
            match(fields: Record<string, unknown>) {
              matches = Object.entries(fields).every(([key, value]) => row?.[key] === value);
              if (deleting && matches) row = null;
              return query;
            },
            async upsert(payload: Record<string, unknown>) { row = { ...payload, id: "id" }; return { error: null }; },
            async maybeSingle() {
              if (changes && matches) row = { ...row, ...changes };
              return { data: matches ? row : null, error: null };
            },
          };
          return query;
        },
      },
    },
  });
  const route = (name: string) => "app/api/integrations/bluesky/" + name + "/route.ts";
  const metadata = load<typeof import("../../app/oauth-client-metadata.json/route.ts")>("app/oauth-client-metadata.json/route.ts").GET;
  const start = load<typeof import("../../app/api/integrations/bluesky/start/route.ts")>(route("start")).GET;
  const callback = load<typeof import("../../app/api/integrations/bluesky/callback/route.ts")>(route("callback")).GET;
  const status = load<typeof import("../../app/api/integrations/bluesky/status/route.ts")>(route("status")).GET;
  const disconnect = load<typeof import("../../app/api/integrations/bluesky/disconnect/route.ts")>(route("disconnect")).POST;
  const store = load<typeof import("../../lib/bluesky/store.ts")>("lib/bluesky/store.ts");
  return { metadata, start, callback, status, disconnect, store, provider, get row() { return row; } };
}

for (const host of ["localhost:3000", "127.0.0.1:3000"]) {
  test("complete OAuth using " + host + " with Next's normalized URL and a numeric redirect", async t => {
    const app = localApp(t);
    const normalized = "http://localhost:3000";
    const appOrigin = "http://" + host;
    const numeric = "127.0.0.1:3000";
    const metadata = await app.metadata(new Request(normalized + "/oauth-client-metadata.json", { headers: { host } }));
    assert.equal(metadata.status, 200);
    assert.equal(metadata.headers.get("cache-control"), "no-store");
    const client = await metadata.json();
    assert.deepEqual(client.redirect_uris, ["http://" + numeric + CALLBACK_PATH]);
    assert.equal(client.token_endpoint_auth_method, "none");
    assert.equal(client.jwks, undefined);
    assert.equal(new URL(client.client_id).searchParams.get("scope"), OAUTH_SCOPE);
    assert.equal(new URL(client.client_id).searchParams.get("redirect_uri"), client.redirect_uris[0]);

    const start = await app.start(new Request(normalized + "/api/integrations/bluesky/start?returnTo=/dashboard/channels", {
      headers: { host },
    }));
    assert.equal(new URL(start.headers.get("location")!).origin, BSKY_ISSUER);
    assert.equal(app.provider.clientId, client.client_id);
    const cookieHeader = start.headers.get("set-cookie")!;
    assert.match(cookieHeader, /HttpOnly/i);
    assert.doesNotMatch(cookieHeader, /;\s*Secure/i);
    const cookie = cookieHeader.split(";")[0];
    const params = new URLSearchParams({ state: app.provider.state, code: "fixture-code", iss: BSKY_ISSUER, extra: "untrusted" });
    const callback = normalized + CALLBACK_PATH + "?" + params;
    let response = await app.callback(new Request(callback, {
      headers: host === numeric ? { host, cookie } : { host: numeric },
    }));
    if (host !== numeric) {
      assert.equal(response.status, 303);
      assert.equal(response.headers.get("referrer-policy"), "no-referrer");
      assert.equal(response.headers.get("cache-control"), "no-store");
      const location = new URL(response.headers.get("location")!);
      assert.equal(location.origin, normalized);
      assert.equal(location.pathname, CALLBACK_PATH);
      assert.equal(location.searchParams.has("extra"), false);
      assert.equal(app.provider.grants, 0);
      const noCookie = await app.callback(new Request(location));
      assert.match(noCookie.headers.get("location")!, /dashboard.*bluesky=error/);
      response = await app.callback(new Request(location, { headers: { host, cookie } }));
    }
    const target = new URL(response.headers.get("location")!);
    assert.equal(target.origin, appOrigin);
    assert.equal(target.pathname, "/dashboard/channels");
    assert.equal(target.searchParams.get("bluesky"), "connected");
    assert.equal(target.searchParams.has("code"), false);
    assert.match(response.headers.get("set-cookie")!, /Max-Age=0/);
    assert.equal(app.provider.grants, 1);
    assert.equal((await (await app.status()).json()).connection_status, "connected");
    assert.doesNotMatch(JSON.stringify(app.row), /access-1|refresh-1|dpopJwk/);

    const run = () => app.store.withBlueskySession("team", async session => session.sub);
    if (host === numeric) {
      app.provider.setTokenError("temporarily_unavailable");
      await assert.rejects(run());
      assert.equal((await (await app.status()).json()).connection_status, "connected");
      app.provider.setTokenError("invalid_grant");
      await assert.rejects(run(), /bluesky_reconnect_required/);
      assert.equal(app.row?.access_token_enc, null);
      assert.equal(app.row?.refresh_token_enc, null);
      assert.equal((await (await app.status()).json()).connection_status, "needs_update");
    } else {
      assert.equal(await run(), did);
      assert.equal(await run(), did);
      assert.equal(app.provider.grants, 2);
      assert.doesNotMatch(JSON.stringify(app.row), /access-2|refresh-2|dpopJwk/);
    }
    const disconnect = (from: string) => app.disconnect(new Request(normalized + "/api/integrations/bluesky/disconnect", {
      method: "POST", headers: { host, origin: from },
    }));
    assert.equal((await disconnect("https://other.example")).status, 403);
    assert.equal((await disconnect(appOrigin)).status, 200);
    assert.equal(app.row, null);
    assert.equal(app.provider.revoked, host === numeric ? 0 : 1);
    assert.equal((await (await app.status()).json()).connection_status, "disconnected");
  });
}
