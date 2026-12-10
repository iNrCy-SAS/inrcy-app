import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as safe from "../../lib/tsSafe.ts";
import type * as Versions from "../../lib/connectionVersions.ts";
import type * as Callback from "../../app/api/integrations/facebook/callback/route.ts";
import type * as Assets from "../../lib/metaBusinessAssets.ts";

type Row = Record<string, unknown>;
type Reply = { data: Row | null; error: Row | null };
type Options = {
  mode?: "standard" | "business"; noExisting?: boolean; noSelection?: boolean; pendingSelection?: boolean;
  absent?: boolean; wrongPage?: boolean; noPageToken?: boolean; discoveryStatus?: number; discoveryTimeout?: boolean;
  partial?: boolean; permissionStatus?: number; declinedPermission?: boolean; concurrentWrite?: boolean;
  badReadback?: boolean; invalidState?: boolean; wrongAccount?: boolean;
};
const accountId = "active-account", actorId = "authenticated-actor", pageId = "33000111222";
const newUserToken = "fixture-new-user-token", newPageToken = "fixture-new-page-token", oldPageToken = "encrypted:fixture-revoked-page-token";
const originalVersion = "2026-11-26T18:00:00.000Z";
const scopes = ["pages_show_list", "pages_read_engagement", "pages_manage_posts"];

function load<T>(file: string, modules: Record<string, unknown>, fetcher: typeof fetch): T {
  const compiled = ts.transpileModule(readFileSync(new URL(`../../${file}`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const record = { exports: {} };
  new Function("module", "exports", "require", "fetch", "process", compiled)(record, record.exports,
    (id: string) => { if (id === "server-only") return {}; assert.ok(Object.hasOwn(modules, id), `Unexpected dependency ${id}`); return modules[id]; },
    fetcher, { env: { NEXT_PUBLIC_SITE_URL: "https://app.fixture.test", FACEBOOK_APP_ID: "fixture-app", FACEBOOK_APP_SECRET: "fixture-secret" } });
  return record.exports as T;
}

function runtime(options: Options = {}) {
  const meta: Row = { selected: true, picked: "page", page_url: `https://www.facebook.com/${pageId}`,
    connection_version: 1, connection_version_updated_at: originalVersion, needs_reconnect: true,
    standard_user_access_token_enc: "encrypted:previous-standard", business_user_access_token_enc: "encrypted:previous-business",
    ads: { unchanged: "ads-metadata" }, publication_preferences: { placement: "classic" } };
  if (options.pendingSelection) { meta.pending_page_id = pageId; meta.pending_page_name = "Selected Page"; }
  const row: Row = { id: "facebook-integration", user_id: accountId, provider: "facebook", source: "facebook", product: "facebook",
    resource_id: options.noSelection || options.pendingSelection ? null : pageId, resource_label: options.noSelection || options.pendingSelection ? null : "Selected Page",
    access_token_enc: oldPageToken, status: "connected", updated_at: originalVersion, meta };
  const other: Row = { id: "other-account", user_id: "foreign-account", provider: "facebook", source: "facebook", product: "facebook", meta: { untouched: true } };
  const ads: Row = { id: "ads-integration", user_id: accountId, provider: "facebook", source: "ads", product: "ads", access_token_enc: "encrypted:ads-token", meta: { untouched: true } };
  const integrations = options.noExisting ? [other, ads] : [row, other, ads];
  const configs: Row[] = [{ user_id: accountId, settings: { facebook: { accountConnected: true, pageConnected: true, pageId }, unrelated: { keep: true } } }];
  const writes: Array<{ table: string; op: string; payload: Row; matched: number }> = [], logs: unknown[] = [];
  const requests: Array<{ path: string; token: string | null }> = [];
  let caches = 0, concurrentApplied = false;
  class Query implements PromiseLike<Reply> {
    op = "select"; payload: Row = {}; filters: Array<[string, unknown]> = []; required = false;
    readonly table: string;
    constructor(table: string) { this.table = table; }
    select() { return this; }
    eq(key: string, value: unknown) { this.filters.push([key, value]); return this; }
    is(key: string, value: unknown) { return this.eq(key, value); }
    maybeSingle() { return this; }
    single() { this.required = true; return this; }
    update(payload: Row) { this.op = "update"; this.payload = payload; return this; }
    insert(payload: Row) { this.op = "insert"; this.payload = payload; return this; }
    upsert(payload: Row) { this.op = "upsert"; this.payload = payload; return this; }
    run(): Reply {
      assert.ok(["integrations", "pro_tools_configs"].includes(this.table));
      const rows = this.table === "integrations" ? integrations : configs;
      if (this.table === "integrations" && this.op !== "select" && options.concurrentWrite && !concurrentApplied) {
        concurrentApplied = true; row.updated_at = "2026-12-10T12:00:00Z";
        row.meta = { ...meta, business_user_access_token_enc: "encrypted:concurrent-new-business", ads: { newer: true } };
      }
      let matched = rows.filter(item => this.filters.every(([key, value]) => {
        if (key === "meta" && typeof value === "string") return JSON.stringify(item.meta) === JSON.stringify(JSON.parse(value));
        return (item[key] ?? null) === value;
      }));
      if (this.op === "update") for (const item of matched) Object.assign(item, structuredClone(this.payload));
      if (this.op === "insert") { const next = { id: "new-facebook", ...structuredClone(this.payload) }; rows.push(next); matched = [next]; }
      if (this.op === "upsert") { const current = rows.find(item => item.user_id === this.payload.user_id); if (current) { Object.assign(current, structuredClone(this.payload)); matched = [current]; } }
      if (this.op !== "select") writes.push({ table: this.table, op: this.op, payload: structuredClone(this.payload), matched: matched.length });
      const result = matched[0] ? structuredClone(matched[0]) : null;
      if (result && this.table === "integrations" && this.op !== "select" && options.badReadback) result.access_token_enc = oldPageToken;
      return { data: result, error: this.required && matched.length !== 1 ? { code: "PGRST116" } : null };
    }
    then<T = Reply, U = never>(fulfilled?: ((value: Reply) => T | PromiseLike<T>) | null, rejected?: ((reason: unknown) => U | PromiseLike<U>) | null): Promise<T | U> {
      return Promise.resolve().then(() => this.run()).then(fulfilled, rejected);
    }
  }
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://graph.facebook.fixture", "No live provider call");
    assert.equal(init?.method || "GET", "GET", "OAuth/discovery never publishes");
    assert.equal(init?.cache, "no-store");
    const path = url.pathname.replace(/^\/v25\.0\//, "");
    const token = url.searchParams.get("access_token") || new Headers(init?.headers).get("authorization")?.replace(/^Bearer /, "") || null;
    requests.push({ path, token });
    if (path === "oauth/access_token") return Response.json({ access_token: url.searchParams.has("grant_type") ? newUserToken : "fixture-short-user", expires_in: 3600 });
    if (path === "me/permissions") {
      assert.equal(token, newUserToken);
      if (options.permissionStatus) return Response.json({ error: { code: options.permissionStatus === 503 ? 2 : 200, message: "permission check refused" } }, { status: options.permissionStatus });
      return Response.json({ data: scopes.map(permission => ({ permission, status: options.declinedPermission && permission === "pages_manage_posts" ? "declined" : "granted" })) });
    }
    if (path === "me/accounts") {
      assert.equal(token, newUserToken, "The old Page and user tokens must never enter renewal");
      if (options.discoveryTimeout) throw new Error("fixture page discovery timeout");
      if (options.discoveryStatus || url.searchParams.has("after")) return Response.json({ error: { code: options.discoveryStatus === 403 ? 200 : 2, message: "page discovery refused" } }, { status: options.discoveryStatus || 503 });
      const page = { id: options.wrongPage || options.partial ? "44000111222" : pageId, name: "Selected Page", ...(options.noPageToken ? {} : { access_token: newPageToken }) };
      return Response.json({ data: options.absent ? [] : [page], ...(options.partial ? { paging: { next: `https://graph.facebook.fixture/v25.0/me/accounts?after=next&access_token=${newUserToken}` } } : {}) });
    }
    if (path === "me/assigned_pages" || path === "me/businesses") { assert.equal(token, newUserToken); return Response.json({ data: [] }); }
    if (path === "debug_token") return Response.json({ data: { is_valid: true, app_id: "fixture-app", type: "USER", user_id: "55000111222", scopes, granular_scopes: [] } });
    if (/^\d+$/.test(path)) { assert.equal(token, newUserToken); return Response.json({ id: path, name: "Selected Page", ...(options.noPageToken ? {} : { access_token: newPageToken }) }); }
    if (path === "me") return Response.json(url.searchParams.get("fields") === "id" ? { id: "55000111222" } : { id: "55000111222", name: "Fixture", email: "fixture@example.test" });
    assert.fail(`Unexpected provider path ${path}`);
  };
  const graph = { buildMetaGraphUrl: (path: string) => `https://graph.facebook.fixture/v25.0/${path}` };
  const versions = load<typeof Versions>("lib/connectionVersions.ts", { "@/lib/tsSafe": safe }, fetcher);
  const assets = load<typeof Assets>("lib/metaBusinessAssets.ts", { "@/lib/observability/fetch": { fetchWithRetry: fetcher }, "@/lib/tsSafe": safe, "@/lib/metaGraphApi": graph }, fetcher);
  const supabase = { auth: { getUser: async () => ({ data: { user: { id: actorId } }, error: null }) } };
  const modules = {
    "next/server": { NextResponse: { redirect: (url: URL) => Object.assign(new Response(null, { status: 307, headers: { location: String(url) } }), { cookies: { set() {} } }) } },
    "@/lib/supabaseServer": { createSupabaseServer: async () => supabase },
    "@/lib/supabaseAdmin": { supabaseAdmin: { from: (table: string) => new Query(table) } },
    "@/lib/statsCache": { clearAllToolCaches: async () => { caches++; } },
    "@/lib/oauthCrypto": { encryptToken: (token: string) => `encrypted:${token}` },
    "@/lib/rateLimit": { enforceRateLimit: async () => null, getClientIp: () => "fixture-ip" },
    "@/lib/security": { safeInternalPath: (path: string) => path, verifyOAuthState: () => ({ ok: !options.invalidState, cookieName: "fixture-state", state: { accountId }, returnTo: `/dashboard?panel=facebook${options.mode === "business" ? "&fb_mode=business" : ""}` }) },
    "@/lib/tsSafe": safe, "@/lib/metaGraphApi": graph, "@/lib/metaBusinessAssets": assets, "@/lib/connectionVersions": versions,
    "@/lib/observability/oauth": { oauthCallbackEvent: (_request: Request, event: unknown) => logs.push(event), oauthCallbackException: (_request: Request, _provider: string, _error: unknown, context: unknown) => logs.push(context) },
    "@/lib/userFacingErrors": { getSimpleFrenchErrorMessage: (message: unknown, fallback: string) => typeof message === "string" ? message : fallback },
    "@/lib/multicompte/server": { resolveOAuthBoundInrcyAccountId: async (client: unknown, actor: string, bound: string) => { assert.equal(client, supabase); assert.equal(actor, actorId); assert.equal(bound, accountId); if (options.wrongAccount) throw Error("scope denied"); return accountId; } },
  };
  const callback = load<typeof Callback>("app/api/integrations/facebook/callback/route.ts", modules, fetcher);
  return { row, integrations, configs, writes, logs, requests, get caches() { return caches; },
    run: async () => new URL((await callback.GET(new Request("https://app.fixture.test/api/integrations/facebook/callback?code=fixture-code&state=fixture-state"))).headers.get("location")!) };
}

test("standard and business reconnections renew only the selected Page using the new native user token and preserve other metadata", async () => {
  for (const mode of ["standard", "business"] as const) {
    const h = runtime({ mode }); const result = await h.run(); const meta = safe.asRecord(h.row.meta);
    assert.equal(result.searchParams.get("ok"), "1"); assert.equal(result.searchParams.has("fb_mode"), false);
    assert.equal(h.row.resource_id, pageId); assert.equal(h.row.status, "connected");
    assert.equal(h.row.access_token_enc, `encrypted:${newPageToken}`); assert.notEqual(h.row.access_token_enc, oldPageToken);
    assert.equal(meta[`${mode}_user_access_token_enc`], `encrypted:${newUserToken}`);
    assert.equal(meta[`${mode === "standard" ? "business" : "standard"}_user_access_token_enc`], `encrypted:previous-${mode === "standard" ? "business" : "standard"}`);
    assert.deepEqual(meta.ads, { unchanged: "ads-metadata" }); assert.deepEqual(meta.publication_preferences, { placement: "classic" });
    assert.equal(meta.needs_reconnect, undefined); assert.notEqual(meta.connection_version_updated_at, originalVersion);
    assert.equal(h.integrations.find(row => row.id === "ads-integration")?.access_token_enc, "encrypted:ads-token");
    assert.deepEqual(h.integrations.find(row => row.id === "other-account")?.meta, { untouched: true });
    assert.equal(h.caches, 1); assert.ok(!JSON.stringify(h.logs).includes(newUserToken) && !JSON.stringify(h.logs).includes(newPageToken));
  }
});

test("an absent inaccessible or non-publishable Page cannot silently retain its revoked token or select a same-name Page", async () => {
  for (const options of [{ absent: true }, { wrongPage: true }, { noPageToken: true }, { declinedPermission: true }, { discoveryStatus: 403 }, { permissionStatus: 403 }]) {
    const h = runtime(options), result = await h.run(), meta = safe.asRecord(h.row.meta);
    assert.equal(result.searchParams.get("ok"), "0"); assert.equal(result.searchParams.get("error"), "facebook_page_reselection_required");
    assert.equal(h.row.status, "account_connected"); assert.equal(h.row.resource_id, null); assert.equal(h.row.resource_label, null);
    assert.equal(h.row.access_token_enc, `encrypted:${newUserToken}`); assert.equal(meta.pending_page_id, pageId);
    assert.equal(meta.needs_reconnect, true); assert.equal(meta.connection_version_updated_at, originalVersion);
    assert.equal(safe.asRecord(safe.asRecord(h.configs[0].settings).facebook).pageConnected, false);
    assert.equal(h.logs.some(value => safe.asRecord(value).outcome === "success"), false);
  }
});

test("a transient or partial Meta inspection leaves every existing credential target and version unchanged", async () => {
  for (const options of [{ discoveryStatus: 503 }, { discoveryStatus: 429 }, { discoveryTimeout: true }, { partial: true }, { permissionStatus: 503 }]) {
    const h = runtime(options), original = structuredClone(h.row), result = await h.run();
    assert.equal(result.searchParams.get("ok"), "0"); assert.equal(result.searchParams.get("error"), "facebook_page_verification_unavailable");
    assert.deepEqual(h.writes, []); assert.deepEqual(h.row, original); assert.equal(h.caches, 0);
    assert.ok(h.requests.every(request => request.token !== "fixture-revoked-page-token" && request.token !== "previous-standard" && request.token !== "previous-business"));
  }
});

test("a pending exact Page is renewed without choosing a different Page and a first connection never selects automatically", async () => {
  const pending = runtime({ pendingSelection: true }); assert.equal((await pending.run()).searchParams.get("ok"), "1");
  assert.equal(pending.row.resource_id, pageId); assert.equal(safe.asRecord(pending.row.meta).pending_page_id, null);
  for (const options of [{ noExisting: true }, { noSelection: true }]) {
    const h = runtime(options); assert.equal((await h.run()).searchParams.get("ok"), "1");
    const saved = h.integrations.find(row => row.user_id === accountId && row.source === "facebook")!;
    assert.equal(saved.status, "account_connected"); assert.equal(saved.resource_id, null); assert.equal(saved.access_token_enc, `encrypted:${newUserToken}`);
  }
});

test("a concurrent metadata or connection update wins and a wrong token acknowledgement cannot announce success", async () => {
  const h = runtime({ concurrentWrite: true }); assert.equal((await h.run()).searchParams.get("ok"), "0");
  assert.equal(safe.asRecord(h.row.meta).business_user_access_token_enc, "encrypted:concurrent-new-business");
  assert.deepEqual(safe.asRecord(h.row.meta).ads, { newer: true }); assert.equal(h.row.access_token_enc, oldPageToken);
  assert.equal(h.writes.filter(write => write.table === "integrations" && write.matched > 0).length, 0);
  const bad = runtime({ badReadback: true }); const result = await bad.run();
  assert.equal(result.searchParams.get("ok"), "0"); assert.equal(result.searchParams.get("error"), "db_postcondition_failed");
  assert.equal(bad.caches, 0);
});

test("invalid state and an unowned bound account cannot call Meta or write any connection", async () => {
  for (const options of [{ invalidState: true }, { wrongAccount: true }]) {
    const h = runtime(options); await h.run(); assert.deepEqual(h.requests, []); assert.deepEqual(h.writes, []);
  }
});
