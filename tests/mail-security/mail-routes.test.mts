import assert from "node:assert/strict";
import test from "node:test";
import * as errors from "../../lib/mailConnectionErrors.ts";
import { evaluate, networkRuntime, type Dict } from "./runtime.mts";

const requestBody = () => ({
  accountId: "fixture-integration", login: "sender@example.test", password: "synthetic-password",
  imap_host: "imap.example.com", imap_port: 143, imap_secure: false,
  smtp_host: "smtp.example.com", smtp_port: 587, smtp_secure: false, smtp_starttls: false,
});

function routeRuntime(route: "connect" | "test", failure?: "imap-certificate" | "smtp-certificate" | "private-dns", authorized = true) {
  let imapCalls = 0, smtpCalls = 0, smtpClosed = 0, writes = 0;
  const imapConfigs: Dict[] = [], smtpConfigs: Dict[] = [], filters: Array<[string, unknown]> = [];
  let saved: Dict = {};
  const network = networkRuntime(async () => [{ address: failure === "private-dns" ? "127.0.0.1" : "8.8.8.8", family: 4 }]);
  const certificateError = () => Object.assign(new Error("PRIVATE_CERTIFICATE_DETAIL synthetic-password"), { code: "CERT_HAS_EXPIRED" });
  const existing = { id: "fixture-integration", account_email: "sender@example.test", refresh_token_enc: "fixture-encrypted-password", settings: { unrelated_setting: "preserved", mailbox_feedback_scan_paused_until: "2030-01-01" } };
  const query = {
    select() { return this; }, eq(key: string, value: unknown) { filters.push([key, value]); return this; },
    order() { return this; }, async limit() { return { data: [existing], error: null }; },
    update(payload: Dict) { saved = payload; return this; }, insert() { assert.fail("Existing integration must be updated"); },
    async single() { writes++; return { data: { id: existing.id }, error: null }; },
  };
  const jsonError = (message: string, options: { status: number; code: string }) => Response.json({ error: message, code: options.code }, { status: options.status });
  const api = evaluate<{ POST(request: Request): Promise<Response> }>(`app/api/integrations/imap/${route}/route.ts`, {
    "next/server": { NextResponse: Response },
    "@/lib/apiUserFacingErrors": {
      jsonUserFacingError: jsonError,
      buildUserFacingErrorBody: (message: string, options: { code: string }) => ({ error: message, code: options.code }),
    },
    "@/lib/requireUser": { requireUser: async () => ({ errorResponse: authorized ? null : jsonError("Unauthorized", { status: 401, code: "auth_required" }) }) },
    "@/lib/observability/withApi": { withApi: (handler: unknown) => handler },
    "@/lib/mailNetworkTarget": network,
    "@/lib/mailConnectionErrors": errors,
    "@/lib/imapClient": { withImap: async (config: Dict, work: (client: unknown) => Promise<unknown>) => {
      imapCalls++; imapConfigs.push(config);
      await network.resolveMailNetworkTarget(config.host, config.port);
      if (failure === "imap-certificate") throw certificateError();
      return work({ mailboxOpen: async (folder: string) => assert.equal(folder, "INBOX") });
    } },
    "@/lib/userMailSmtp": { createUserMailSmtpTransport: async (config: Dict) => {
      await network.resolveMailNetworkTarget(config.host, config.port);
      smtpCalls++; smtpConfigs.push(config);
      return { verify: async () => { if (failure === "smtp-certificate") throw certificateError(); return true; }, close: () => { smtpClosed++; } };
    } },
    "@/lib/supabaseServer": { createSupabaseServer: async () => ({ auth: { getUser: async () => ({ data: { user: authorized ? { id: "fixture-owner" } : null } }) } }) },
    "@/lib/supabaseAdmin": { supabaseAdmin: { from: (table: string) => { assert.equal(table, "integrations"); return query; } } },
    "@/lib/imapCrypto": { decryptSecret: (value: string) => { assert.equal(value, existing.refresh_token_enc); return "synthetic-stored-password"; }, encryptSecret: () => "fixture-new-encrypted-password" },
    "@/lib/connectionVersions": { withCurrentConnectionVersion: (kind: string, settings: Dict) => { assert.equal(kind, "mail:imap"); return settings; } },
    "@/lib/multicompte/server": { resolveActiveInrcyAccountId: async () => "fixture-owner" },
    "@/lib/tsSafe": { asRecord: (value: unknown) => value && typeof value === "object" ? value : {}, asString: (value: unknown) => typeof value === "string" ? value : null },
  });
  return {
    async request(body: Dict = requestBody()) { return api.POST(new Request("https://fixture.example/api/mail", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } })); },
    imapConfigs, smtpConfigs, filters,
    get imapCalls() { return imapCalls; }, get smtpCalls() { return smtpCalls; },
    get smtpClosed() { return smtpClosed; }, get writes() { return writes; }, get saved() { return saved; },
  };
}

for (const route of ["connect", "test"] as const) {
  test(`${route}: unauthenticated callers cannot open either mail transport`, async () => {
    const runtime = routeRuntime(route, undefined, false);
    assert.equal((await runtime.request()).status, 401);
    assert.equal(runtime.imapCalls, 0);
    assert.equal(runtime.smtpCalls, 0);
  });

  test(`${route}: private literals, malformed ports and private DNS answers cannot persist a connection`, async () => {
    for (const patch of [{ imap_host: "127.0.0.1" }, { smtp_host: "::ffff:169.254.169.254" }, { imap_port: 993.5 }, { smtp_port: 0 }]) {
      const runtime = routeRuntime(route);
      assert.equal((await runtime.request({ ...requestBody(), ...patch })).status, 400);
      assert.equal(runtime.imapCalls, 0);
      assert.equal(runtime.smtpCalls, 0);
      assert.equal(runtime.writes, 0);
    }
    const dns = routeRuntime(route, "private-dns");
    const response = await dns.request();
    assert.equal(response.status, 400);
    assert.match(JSON.stringify(await response.json()), /adresse publique/);
    assert.equal(dns.smtpCalls, 0);
    assert.equal(dns.writes, 0);
  });

  for (const failure of ["imap-certificate", "smtp-certificate"] as const) {
    test(`${route}: ${failure} is rejected once with a fixed message and no database write`, async () => {
      const runtime = routeRuntime(route, failure);
      const response = await runtime.request();
      assert.equal(response.status, 400);
      const body = JSON.stringify(await response.json());
      assert.match(body, /certificat TLS/);
      assert.doesNotMatch(body, /PRIVATE|synthetic-password|technical_error|CERT_HAS_EXPIRED/);
      assert.equal(runtime.imapCalls, 1);
      assert.equal(runtime.smtpCalls, failure === "imap-certificate" ? 0 : 1);
      assert.equal(runtime.smtpClosed, failure === "imap-certificate" ? 0 : 1);
      assert.equal(runtime.writes, 0);
      assert.ok(runtime.imapConfigs.every(config => !("tls" in config)));
    });
  }
}

test("connect: an existing mailbox preserves its encrypted password, owner, settings and logical hostnames", async () => {
  const runtime = routeRuntime("connect");
  const response = await runtime.request({ ...requestBody(), password: "" });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, id: "fixture-integration", updated: true });
  assert.equal(runtime.writes, 1);
  assert.equal(runtime.smtpClosed, 1);
  assert.equal(runtime.saved.refresh_token_enc, "fixture-encrypted-password");
  assert.equal(runtime.saved.user_id, "fixture-owner");
  const settings = runtime.saved.settings as Dict;
  assert.equal(settings.unrelated_setting, "preserved");
  assert.equal(settings.mailbox_feedback_scan_paused_until, undefined);
  assert.deepEqual(settings.imap, { host: "imap.example.com", port: 143, secure: false });
  assert.deepEqual(settings.smtp, { host: "smtp.example.com", port: 587, secure: false, starttls: true });
  assert.ok(runtime.filters.some(([key, value]) => key === "user_id" && value === "fixture-owner"));
  assert.ok(runtime.filters.some(([key, value]) => key === "id" && value === "fixture-integration"));
  assert.equal(runtime.smtpConfigs[0].host, "smtp.example.com");
});

test("test: a successful test verifies both transports and never writes an integration", async () => {
  const runtime = routeRuntime("test");
  assert.equal((await runtime.request()).status, 200);
  assert.equal(runtime.imapCalls, 1);
  assert.equal(runtime.smtpCalls, 1);
  assert.equal(runtime.smtpClosed, 1);
  assert.equal(runtime.writes, 0);
});
