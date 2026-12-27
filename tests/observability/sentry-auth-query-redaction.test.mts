import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as Sentry from "@sentry/node";
import type { ErrorEvent, SpanJSON, TransactionEvent } from "@sentry/core";
import ts from "typescript";
import * as sentrySampling from "../../lib/observability/sentrySampling.ts";

type RecordLike = Record<string, unknown>;
type SdkOptions = NonNullable<Parameters<typeof Sentry.init>[0]>;
const PROOF = "SYNTHETIC_AUTH_PROOF_012345";
const EMAIL = "synthetic+auth@example.test";
const authUrl = `https://app.example.test/auth/confirm?token_hash=${PROOF}&email=${encodeURIComponent(EMAIL)}&type=recovery&safe=keep`;
const refreshWriteUrl = `https://database.example.test/rest/v1/integrations?access_token_enc=eq.enc.${PROOF}&refresh_token_enc=eq.enc.${PROOF}&user_id=eq.synthetic-account`;

function evaluate<T>(relative: string, modules: RecordLike): T {
  const source = readFileSync(new URL(`../../${relative}`, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  new Function("exports", "require", "process", compiled)(exports, (name: string) => {
    assert.ok(Object.hasOwn(modules, name), `Unexpected dependency: ${name}`);
    return modules[name];
  }, { env: { SENTRY_DSN: "https://syntheticpublic@example.invalid/1", NEXT_PUBLIC_SENTRY_DSN: "https://syntheticpublic@example.invalid/1", NODE_ENV: "test" } });
  return exports as T;
}

const helpers = evaluate<{
  filterSentryEvent: <T>(event: T, options?: RecordLike) => T | null;
  scrubSentrySpan: <T>(span: T) => T;
}>("lib/observability/sentryEventFilter.ts", {
  "@/lib/clientExpectedErrors": { isExpectedRateLimitError: () => false, isTransientBrowserNetworkError: () => false },
});

function callbacks(relative: string): SdkOptions {
  let options: SdkOptions | undefined;
  evaluate(relative, {
    "@sentry/nextjs": { init: (input: SdkOptions) => { options = input; }, captureRouterTransitionStart() {} },
    "@/lib/observability/sentryEventFilter": helpers,
    "@/lib/observability/sentrySampling": sentrySampling,
    "@/lib/clientExpectedErrors": { installExpectedClientRejectionGuard() {} },
  });
  assert.ok(options);
  return options;
}

function assertPrivate(value: unknown): void {
  const serialized = JSON.stringify(value);
  for (const secret of [PROOF, EMAIL, encodeURIComponent(EMAIL)]) {
    assert.equal(serialized.includes(secret), false, `Sensitive fixture retained: ${secret}`);
  }
}

test("Auth URL redaction covers absolute, relative, duplicate, encoded and fragment parameters", () => {
  for (const url of [
    authUrl,
    `/auth/confirm?TOKEN_HASH=${PROOF}&%65mail=${encodeURIComponent(EMAIL)}&safe=keep`,
    `https://app.example.test/auth/confirm?token_hash=${PROOF}&token_hash=${PROOF}&email=${EMAIL}&safe=keep`,
    `/auth/confirm#token_hash=${PROOF}&email=${EMAIL}&safe=keep`,
    `https://app.example.test/auth/confirm#token_hash=${PROOF}&email=${EMAIL}&safe=keep`,
  ]) {
    const filtered = helpers.filterSentryEvent({ request: { url } });
    assert.ok(filtered);
    assertPrivate(filtered);
    assert.match(filtered.request.url, /safe=keep/);
    assert.match(filtered.request.url, /auth\/confirm/);
  }
});

test("Database refresh snapshots stay private in URLs, traces and structured metadata", () => {
  const filtered = helpers.filterSentryEvent({
    request: { url: refreshWriteUrl, query_string: { access_token_enc: PROOF, refresh_token_enc: PROOF, user_id: "eq.synthetic-account" } },
    contexts: { refresh: { access_token_enc: PROOF, refresh_token_enc: PROOF, status: 503 } },
    tags: { refresh_token_enc: PROOF, code: "storage_unavailable" },
    spans: [{ description: `PATCH ${refreshWriteUrl}`, data: { "url.full": refreshWriteUrl, "http.request.method": "PATCH", "http.response.status_code": 503 } }],
  });
  assert.ok(filtered);
  assertPrivate(filtered);
  assert.equal(new URL(filtered.request.url).searchParams.get("user_id"), "eq.synthetic-account");
  assert.equal(filtered.request.query_string.user_id, "eq.synthetic-account");
  assert.equal(filtered.tags.code, "storage_unavailable");
  assert.equal(filtered.spans[0].data["http.response.status_code"], 503);
});

test("Auth query strings cover string, object and tuple forms without losing useful values", () => {
  const fixtures = [
    `token_hash=${PROOF}&email=${encodeURIComponent(EMAIL)}&type=recovery&safe=keep`,
    `?TOKEN%5fHASH=${PROOF}&%65mail=${EMAIL}&safe=keep`,
    { token_hash: PROOF, email: EMAIL, type: "recovery", safe: "keep" },
    [["token_hash", PROOF], ["TOKEN_HASH", PROOF], ["%65mail", EMAIL], ["safe", "keep"]],
  ];
  for (const query_string of fixtures) {
    const filtered = helpers.filterSentryEvent({ request: { query_string } });
    assert.ok(filtered);
    assertPrivate(filtered);
    assert.match(JSON.stringify(filtered), /keep/);
  }
});

test("Auth URLs embedded in diagnostics retain the failure and safe context only", () => {
  for (const url of [authUrl, `/auth/confirm?TOKEN%5fHASH=${PROOF}&%65mail=${EMAIL}&safe=keep`]) {
    const filtered = helpers.filterSentryEvent({
      message: `Confirmation failed at ${url} after 503`,
      transaction: `GET ${url}`,
      exception: { values: [{ type: "AuthError", value: `Failure ${url}` }] },
      breadcrumbs: [{ message: `GET ${url}`, data: { endpoint: url, status: 503 } }],
      extra: { endpoint: url, status: 503 },
    });
    assert.ok(filtered);
    assertPrivate(filtered);
    assert.match(filtered.message, /Confirmation failed/);
    assert.match(filtered.message, /after 503/);
    assert.equal(filtered.extra.status, 503);
    assert.equal(filtered.breadcrumbs[0].data.status, 503);
  }
});

test("Nested diagnostic URLs cannot hide Auth query credentials behind a safe outer parameter", () => {
  const filtered = helpers.filterSentryEvent({ message: `Failed /redirect?next=${authUrl} after timeout` });
  assert.ok(filtered);
  assertPrivate(filtered);
  assert.match(filtered.message, /after timeout/);
  assert.match(filtered.message, /safe=keep/);
});

test("Structured Auth metadata is scrubbed in breadcrumbs, contexts, tags and scrubbed headers", () => {
  const filtered = helpers.filterSentryEvent({
    user: { id: "synthetic-user", email: EMAIL },
    request: { headers: { Referer: authUrl, AUTHORIZATION: PROOF, COOKIE: PROOF, Accept: "application/json" } },
    breadcrumbs: [{ data: { email: EMAIL, token_hash: PROOF, nested: { email: EMAIL, token_hash: PROOF, status: 503 }, email_provider: "smtp", count: 2 } }],
    contexts: { auth: { email: EMAIL, token_hash: PROOF, "user.email": EMAIL, status: 503 } },
    tags: { email: EMAIL, token_hash: PROOF, code: "AUTH_RETRY", environment: "test" },
    extra: { email: EMAIL, token_hash: PROOF, count: 2 },
  }, { scrubHeaders: true });
  assert.ok(filtered);
  assertPrivate(filtered);
  assert.equal(filtered.user.id, "synthetic-user");
  assert.equal(filtered.request.headers.Accept, "application/json");
  assert.equal(filtered.breadcrumbs[0].data.email_provider, "smtp");
  assert.equal(filtered.breadcrumbs[0].data.count, 2);
  assert.equal(filtered.contexts.auth.status, 503);
  assert.equal(filtered.tags.code, "AUTH_RETRY");
  assert.equal(filtered.tags.environment, "test");
});

test("Every actual SDK config scrubs Auth error, transaction and span credentials", async () => {
  for (const relative of ["sentry.server.config.ts", "sentry.edge.config.ts", "instrumentation-client.ts"]) {
    const options = callbacks(relative);
    const error: ErrorEvent = { type: undefined, message: `Failed ${authUrl}`, request: { url: authUrl, query_string: `token_hash=${PROOF}&email=${EMAIL}&safe=keep` } };
    const filtered = await options.beforeSend!(error, {});
    assert.ok(filtered);
    assertPrivate(filtered);
    const span: SpanJSON = {
      span_id: "fedcba9876543210", trace_id: "0123456789abcdef0123456789abcdef", parent_span_id: "0123456789abcdef",
      op: "http.client", description: `GET ${authUrl}`, start_timestamp: 1, timestamp: 2,
      data: { "url.full": authUrl, "url.query": `token_hash=${PROOF}&email=${EMAIL}&safe=keep`, "http.response.status_code": 503 },
    };
    const scrubbedSpan = options.beforeSendSpan!(span);
    assertPrivate(scrubbedSpan);
    const transaction: TransactionEvent = { type: "transaction", transaction: `GET ${authUrl}`, start_timestamp: 1, timestamp: 2,
      spans: [span], contexts: { trace: { trace_id: "0123456789abcdef0123456789abcdef", span_id: "0123456789abcdef", data: { "url.full": authUrl, email: EMAIL, token_hash: PROOF, count: 3 } } },
      sdkProcessingMetadata: { dynamicSamplingContext: { transaction: `GET ${authUrl}` } },
    };
    const scrubbedTransaction = await options.beforeSendTransaction!(transaction, {});
    assert.ok(scrubbedTransaction);
    assertPrivate(scrubbedTransaction);
    assert.equal(scrubbedTransaction.contexts?.trace?.trace_id, "0123456789abcdef0123456789abcdef");
    assert.equal((scrubbedTransaction.contexts?.trace?.data as RecordLike).count, 3);
    assert.equal(scrubbedTransaction.spans?.[0]?.data["http.response.status_code"], 503);
  }
});

test("The installed Sentry SDK exports Auth failures through memory without proofs or addresses", async () => {
  const envelopes: unknown[] = [];
  const configured = callbacks("sentry.server.config.ts");
  Sentry.init({ ...configured, defaultIntegrations: false, sendClientReports: false,
    transport: () => ({ send(envelope) { envelopes.push(envelope); return Promise.resolve({ statusCode: 200 }); }, flush() { return Promise.resolve(true); } }),
  });
  try {
    Sentry.captureEvent({ message: `Synthetic auth failure ${authUrl}`, request: { url: authUrl, query_string: `token_hash=${PROOF}&email=${encodeURIComponent(EMAIL)}&safe=keep` }, tags: { flow: "recovery" } });
    Sentry.captureEvent({ message: `Synthetic database refresh ${refreshWriteUrl}`, request: { url: refreshWriteUrl } });
    await Sentry.flush(3000);
    assert.ok(envelopes.length > 0);
    assertPrivate(envelopes);
    assert.match(JSON.stringify(envelopes), /Synthetic auth failure/);
    assert.match(JSON.stringify(envelopes), /recovery/);
    assert.match(JSON.stringify(envelopes), /Synthetic database refresh/);
  } finally {
    await Sentry.close(3000);
  }
});
