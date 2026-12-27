import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { IntegrationTokenRefreshPersistenceError, persistIntegrationTokenRefresh } from "../../lib/integrationTokenRefreshPersistence.ts";

type Row = Record<string, unknown>;
type Client = Parameters<typeof persistIntegrationTokenRefresh>[0]["supabase"];
const snapshot = () => ({ id: "integration-fixture", user_id: "account-fixture", provider: "tiktok", source: "tiktok", product: "tiktok", status: "connected", access_token_enc: "encrypted-old-access", refresh_token_enc: "encrypted-old-refresh" });

function fixture(initial: Row, failure?: "database" | "transport") {
  const row = { ...initial };
  const filters: Array<{ kind: "eq" | "is"; key: string; value: unknown }> = [];
  let writes = 0;
  let patch: Row = {};
  const query = {
    update(value: Row) { patch = value; return this; },
    eq(key: string, value: unknown) { filters.push({ kind: "eq", key, value }); return this; },
    is(key: string, value: null) { filters.push({ kind: "is", key, value }); return this; },
    async select(columns: string) {
      assert.equal(columns, "id");
      if (failure === "transport") throw new Error("PRIVATE_DATABASE_DETAIL");
      if (failure === "database") return { data: null, error: { message: "PRIVATE_DATABASE_DETAIL" } };
      if (!filters.every(({ key, value }) => (row[key] ?? null) === value)) return { data: [], error: null };
      writes++;
      Object.assign(row, patch);
      return { data: [{ id: row.id }], error: null };
    },
  };
  const supabase = { from(table: string) { assert.equal(table, "integrations"); return query; } } as unknown as Client;
  return { supabase, row, filters, get writes() { return writes; } };
}

test("a token pair is saved only for the owning account and the exact credential snapshot", async () => {
  const previous = snapshot();
  const db = fixture(previous);
  await persistIntegrationTokenRefresh({ supabase: db.supabase, userId: previous.user_id, snapshot: previous, patch: { access_token_enc: "encrypted-new-access", refresh_token_enc: "encrypted-new-refresh" } });
  assert.equal(db.writes, 1);
  assert.equal(db.row.refresh_token_enc, "encrypted-new-refresh");
  for (const key of ["id", "user_id", "access_token_enc", "refresh_token_enc", "status"]) assert.ok(db.filters.some((item) => item.key === key));
});

test("the installed client PATCH accepts an empty array without requesting a singular response and rejects unverified writes", async () => {
  const previous = snapshot();
  const row = { id: previous.id };
  for (const data of [[], [row], [row, row], [{ id: "different-id" }], [null], [{}], row, null]) {
    const requests: { method?: string; accept: string | null }[] = [];
    const supabase = createClient("https://fixture.supabase.co", "fixture-key", {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: async (_input, init) => {
        requests.push({ method: init?.method, accept: new Headers(init?.headers).get("accept") });
        return Response.json(data);
      } },
    });
    const write = persistIntegrationTokenRefresh({ supabase, userId: previous.user_id, snapshot: previous, patch: { access_token_enc: "new" } });
    if (Array.isArray(data) && data.length === 1 && data[0] === row) await write;
    else {
      const code = Array.isArray(data) && data.length === 0 ? "connection_changed" : "storage_unavailable";
      await assert.rejects(write, (error: unknown) => error instanceof IntegrationTokenRefreshPersistenceError && error.code === code);
    }
    assert.equal(requests.length, 1);
    assert.equal(requests[0].method, "PATCH");
    assert.doesNotMatch(requests[0].accept || "", /vnd\.pgrst\.object/);
  }
});

for (const changed of ["access_token_enc", "refresh_token_enc", "status", "user_id", "id"] as const) {
  test(`a newer or disconnected integration cannot be overwritten when ${changed} changes`, async () => {
    const previous = snapshot();
    const db = fixture({ ...previous, [changed]: "changed-after-provider-request" });
    await assert.rejects(persistIntegrationTokenRefresh({ supabase: db.supabase, userId: previous.user_id, snapshot: previous, patch: { access_token_enc: "encrypted-stale-access" } }), (error: unknown) => error instanceof IntegrationTokenRefreshPersistenceError && error.code === "connection_changed");
    assert.equal(db.writes, 0);
    assert.equal(db.row[changed], "changed-after-provider-request");
  });
}

for (const failure of ["database", "transport"] as const) {
  test(`a ${failure} failure cannot be reported as a successful durable refresh or expose its details`, async () => {
    const previous = snapshot();
    const db = fixture(previous, failure);
    await assert.rejects(persistIntegrationTokenRefresh({ supabase: db.supabase, userId: previous.user_id, snapshot: previous, patch: { access_token_enc: "encrypted-new-access" } }), (error: unknown) => {
      assert.ok(error instanceof IntegrationTokenRefreshPersistenceError);
      assert.equal(error.code, "storage_unavailable");
      assert.doesNotMatch(error.message, /PRIVATE|encrypted-/);
      return true;
    });
    assert.equal(db.writes, 0);
  });
}

test("the legacy TikTok selector is bounded to its full product tuple when no id was selected", async () => {
  const previous = snapshot();
  const db = fixture(previous);
  await persistIntegrationTokenRefresh({ supabase: db.supabase, userId: previous.user_id, snapshot: { ...previous, id: undefined }, provider: "tiktok", source: "tiktok", product: "tiktok", patch: { expires_at: "2030-01-01T00:00:00.000Z" } });
  assert.equal(db.writes, 1);
  for (const key of ["user_id", "provider", "source", "product"]) assert.ok(db.filters.some((item) => item.key === key));
  await assert.rejects(persistIntegrationTokenRefresh({ supabase: db.supabase, userId: previous.user_id, snapshot: { ...previous, id: undefined }, patch: {} }), IntegrationTokenRefreshPersistenceError);
});

test("null credentials use IS NULL and guarded partial status patches preserve the pair", async () => {
  const previous = { ...snapshot(), refresh_token_enc: null };
  const db = fixture(previous);
  await persistIntegrationTokenRefresh({ supabase: db.supabase, userId: previous.user_id, snapshot: previous, patch: { status: "needs_update" } });
  assert.deepEqual(db.filters.find((item) => item.key === "refresh_token_enc"), { kind: "is", key: "refresh_token_enc", value: null });
  assert.equal(db.row.access_token_enc, previous.access_token_enc);
  assert.equal(db.row.refresh_token_enc, null);
  assert.equal(db.row.status, "needs_update");
});
