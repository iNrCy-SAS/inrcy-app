import { createECDH, createPrivateKey } from "node:crypto";
import {
  buildAtprotoLoopbackClientMetadata, JoseKey, NodeOAuthClient, requestLocalLock,
  type NodeSavedSession, type NodeSavedSessionStore, type NodeSavedState, type OAuthClientMetadataInput,
} from "@atproto/oauth-client-node";
import { BSKY_APPVIEW, BSKY_ISSUER, trustedBlueskyEndpoint } from "./protocol.ts";

export const CALLBACK_PATH = "/api/integrations/bluesky/callback";
export const OAUTH_SCOPE = "atproto repo:app.bsky.feed.post?action=create&action=delete blob:image/jpeg blob:video/mp4";

const localHostname = (url: URL) => url.hostname === "localhost" || url.hostname === "127.0.0.1";

/** The OAuth client and the background refresh worker must resolve the same
 * identity, even when no incoming Request is available. The dev server often
 * inherits the public site's variables, which cannot receive its cookies. */
export function blueskyOrigin() {
  const url = URL.parse((process.env.BLUESKY_OAUTH_ORIGIN || process.env.NEXT_PUBLIC_SITE_URL || "").trim());
  if (process.env.NODE_ENV === "development") {
    const port = process.env.PORT || (url && localHostname(url) && url.port) || "3000";
    if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) throw new Error("bluesky_invalid_origin");
    return new URL("http://127.0.0.1:" + port).origin;
  }
  if (!url || url.search || url.hash || url.pathname !== "/" || url.username || url.password) {
    throw new Error("bluesky_configuration_missing");
  }
  if (url.protocol === "https:" && !localHostname(url)) return url.origin;
  if (process.env.NODE_ENV !== "production" && url.protocol === "http:" && localHostname(url)) {
    url.hostname = "127.0.0.1";
    return url.origin;
  }
  throw new Error("bluesky_invalid_origin");
}

/** NextURL can normalize 127.0.0.1 to localhost. Accept the original Host only
 * from the two fixed loopback names on this server's configured port. */
export function blueskyRequestOrigin(request: Request): string | null {
  const configured = new URL(blueskyOrigin());
  const actual = new URL(request.url);
  const host = request.headers.get("host")?.toLowerCase() ?? actual.host;
  if (configured.protocol === "http:" && actual.protocol === "http:" && localHostname(actual)
    && actual.port === configured.port) {
    if (host === configured.host) return configured.origin;
    configured.hostname = "localhost";
    return host === configured.host ? configured.origin : null;
  }
  return actual.origin === configured.origin && host === configured.host ? configured.origin : null;
}

/** Both representations carry the same ES256 private key. Never log the input
 * or forward a parser error that could disclose a secret. */
function signingPem() {
  const value = process.env.BLUESKY_OAUTH_PRIVATE_KEY?.trim();
  if (!value) throw new Error("bluesky_configuration_missing");
  try {
    if (/^[A-Za-z0-9_-]{43}$/.test(value)) {
      const scalar = Buffer.from(value, "base64url");
      if (scalar.length !== 32 || scalar.toString("base64url") !== value) throw new Error();
      const curve = createECDH("prime256v1");
      // setPrivateKey also verifies that the scalar is in [1, order - 1].
      curve.setPrivateKey(scalar);
      const point = curve.getPublicKey(undefined, "uncompressed");
      const key = createPrivateKey({ format: "jwk", key: {
        kty: "EC", crv: "P-256", d: value,
        x: point.subarray(1, 33).toString("base64url"),
        y: point.subarray(33).toString("base64url"),
      } });
      return key.export({ type: "pkcs8", format: "pem" }).toString();
    }
    const pem = value.replace(/\\n/g, "\n").replace(/\r\n/g, "\n").trim();
    if (!/^-----BEGIN PRIVATE KEY-----\n[A-Za-z0-9+/\n]+={0,2}\n-----END PRIVATE KEY-----$/.test(pem)) throw new Error();
    const key = createPrivateKey(pem);
    if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") throw new Error();
    return pem;
  } catch {
    throw new Error("bluesky_invalid_signing_key");
  }
}

export function isBlueskyConfigured() {
  try {
    const origin = blueskyOrigin();
    return Buffer.from(process.env.INRCY_CREDENTIALS_SECRET || "", "base64").length === 32
      && (origin.startsWith("http:") || Boolean(signingPem()));
  } catch {
    return false;
  }
}

export function blueskyFetch(input: string | Request | URL, options: RequestInit = {}) {
  trustedBlueskyEndpoint(input);
  const externalSignal = options.signal ?? (input instanceof Request ? input.signal : null);
  const timeout = AbortSignal.timeout(options.body instanceof Uint8Array ? 60_000 : 20_000);
  return fetch(input, {
    ...options,
    cache: "no-store",
    redirect: "error",
    signal: externalSignal ? AbortSignal.any([externalSignal, timeout]) : timeout,
  });
}

function loopbackMetadata(origin: string) {
  return buildAtprotoLoopbackClientMetadata({
    scope: OAUTH_SCOPE,
    redirect_uris: [(origin + CALLBACK_PATH) as `http://127.0.0.1:${string}`],
  });
}

export function blueskyClientId() {
  const origin = blueskyOrigin();
  return origin.startsWith("http:") ? loopbackMetadata(origin).client_id : origin + "/oauth-client-metadata.json";
}

export async function oauthConfiguration() {
  const origin = blueskyOrigin();
  if (origin.startsWith("http:")) return { clientMetadata: loopbackMetadata(origin) };
  const key = await JoseKey.fromPKCS8(signingPem(), "ES256", "inrcy-bluesky-1");
  return {
    keyset: [key],
    // The SDK projects the keyset to public JWKs in the client metadata.
    clientMetadata: {
      client_id: blueskyClientId(),
      client_name: "iNrCy",
      client_uri: origin,
      redirect_uris: [origin + CALLBACK_PATH],
      scope: OAUTH_SCOPE,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      application_type: "web",
      token_endpoint_auth_method: "private_key_jwt",
      token_endpoint_auth_signing_alg: "ES256",
      dpop_bound_access_tokens: true,
    } satisfies OAuthClientMetadataInput,
  };
}

export interface PendingState { id: string; value: NodeSavedState }
export interface OAuthFlow { pending?: PendingState; authorized?: NodeSavedSession }

/** One SDK instance per request. Server operations hold the per-account distributed
 * integration lock around all access to persisted sessions. Login is isolated
 * from the old session until callback validation has succeeded. */
export async function createBlueskyOAuth(flow: OAuthFlow = {}, store?: NodeSavedSessionStore) {
  const configuration = await oauthConfiguration();
  return new NodeOAuthClient({
    ...configuration,
    requestLock: requestLocalLock,
    fetch: blueskyFetch,
    handleResolver: BSKY_APPVIEW,
    stateStore: {
      async get(id) { return id === flow.pending?.id ? flow.pending.value : undefined; },
      async set(id, value) { flow.pending = { id, value }; },
      async del(id) { if (id === flow.pending?.id) delete flow.pending; },
    },
    sessionStore: store ?? {
      async get(sub) { return sub === flow.authorized?.tokenSet.sub ? flow.authorized : undefined; },
      async set(sub, value) {
        if (sub !== value.tokenSet.sub) throw new Error("bluesky_identity_mismatch");
        flow.authorized = value;
      },
      async del(sub) { if (sub === flow.authorized?.tokenSet.sub) delete flow.authorized; },
    },
  });
}

export function validateGrant(value: NodeSavedSession, did: string) {
  const { tokenSet } = value;
  const scopes = new Set(tokenSet.scope.split(" "));
  if (tokenSet.iss !== BSKY_ISSUER || tokenSet.sub !== did || !tokenSet.refresh_token
    || !tokenSet.access_token || tokenSet.token_type !== "DPoP" || !value.dpopJwk || !("d" in value.dpopJwk) || !value.dpopJwk.d
    || !OAUTH_SCOPE.split(" ").every(scope => scopes.has(scope))) {
    throw new Error("bluesky_grant_incomplete");
  }
  const service = trustedBlueskyEndpoint(tokenSet.aud);
  if ((service.origin !== BSKY_ISSUER && !service.hostname.endsWith(".host.bsky.network"))
    || service.pathname !== "/" || service.search || service.hash) throw new Error("bluesky_untrusted_endpoint");
}
