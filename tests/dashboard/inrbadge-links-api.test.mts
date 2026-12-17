import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

type Row = Record<string, unknown>;
const account = "10000000-0000-4000-8000-000000000001";
const actor = "20000000-0000-4000-8000-000000000002";
const chat = { label: "WhatsApp", url: "https://wa.me/33612345678", icon: "whatsapp", enabled: true };
const shop = { label: "Boutique", url: "https://atelier.example/shop", icon: "shop", enabled: false };
const initial = {
  inrBadgeTheme: { id: "forest", identityColors: null },
  inrBadgeShareSettings: { logo: false, snapchat: false, future: true },
  inrBadgeLinks: [chat],
  privateTool: { state: "private_setting" },
};
const payload = {
  expectedLinksAccountId: account, expectedLinksActorId: actor, expectedExtraLinks: [chat], extraLinks: [chat, shop],
};

// Use the installed PostgREST builder so that the test checks the actual HTTP
// condition, including timestamp encoding and the zero-matched-rows response.
function fixture(settings: Row | null = structuredClone(initial)) {
  const state = {
    settings, revision: "2026-12-17T10:11:12.123456+00:00", writes: 0, attempts: 0,
    accountEdition: "premium", actorEdition: "premium", race: null as Row | null,
  };
  const supabase = createClient("https://db.example.invalid", "test-key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input)), params = url.searchParams;
        assert.equal(url.pathname, "/rest/v1/pro_tools_configs");
        assert.equal(params.has("settings"), false);
        assert.doesNotMatch(url.toString(), /private_setting|wa.me|33612345678/);
        if (init?.method !== "POST") assert.equal(params.get("user_id"), "eq." + account);
        if (init?.method === "GET") {
          const selected = params.get("select")?.split(",") ?? [];
          assert.ok(selected.includes("settings"));
          const row = { settings: state.settings, ...(selected.includes("updated_at") ? { updated_at: state.revision } : {}) };
          return Response.json(state.settings ? [row] : []);
        }
        state.attempts++;
        if (state.race) {
          state.settings = state.race;
          state.race = null;
          state.revision = "2026-12-17T10:11:12.123457+00:00";
        }
        assert.equal(params.get("select"), "user_id");
        const body = JSON.parse(String(init?.body));
        if (init?.method === "POST") {
          assert.equal(body.user_id, account);
          assert.doesNotMatch(new Headers(init.headers).get("prefer") ?? "", /merge-duplicates/);
          if (state.settings) return Response.json({ code: "23505" }, { status: 409 });
        } else {
          assert.equal(init?.method, "PATCH");
          assert.deepEqual(Object.keys(body), ["settings"]);
          if (params.get("updated_at") !== "eq." + state.revision) {
            return Response.json({ code: "PGRST116", details: "The result contains 0 rows" }, { status: 406 });
          }
        }
        state.settings = body.settings;
        state.revision = new Date(Date.UTC(2026, 11, 18, 0, 0, ++state.writes)).toISOString();
        return Response.json({ user_id: account });
      },
    },
  });
  const load = runtimeModules({
    "next/server": { NextResponse: { json: Response.json } },
    "@/lib/requireUser": { requireUser: async () => ({ supabase, activeUserId: account, authUserId: actor, user: { id: actor } }) },
    "@/lib/dashboardEditionServer": {
      getDashboardEditionForAccountId: async (id: string) => { assert.equal(id, account); return state.accountEdition; },
      getDashboardEditionForAuthUser: async (id: string) => { assert.equal(id, actor); return state.actorEdition; },
    },
    "@/lib/metaChannelRolloutServer": { isMetaChannelPilotEnabledForActorAndAccount: async () => false },
    "@/lib/xChannelAccess": { hasXChannelAccess: async () => false },
    "@/lib/premiumSocialAccess": { hasPremiumSocialAccess: async () => false, hasSnapchatAccess: async () => false },
    "@/lib/apiUserFacingErrors": { jsonUserFacingError: (error: unknown) => { throw error; } },
  });
  const route = load<typeof import("../../app/api/inrbadge/settings/route.ts")>("app/api/inrbadge/settings/route.ts");
  const read = async () => (await route.GET()).json();
  const patch = (body: Row, signal?: AbortSignal) => route.PATCH(new Request("https://app.example.invalid/api/inrbadge/settings", {
    method: "PATCH", body: JSON.stringify(body), headers: { "content-type": "application/json" }, signal,
  }));
  return { state, read, patch };
}

test("Premium badge links can be added, edited, hidden and removed without altering existing channels or unrelated tools", async () => {
  const { state, read, patch } = fixture();
  const response = await patch({ ...payload, extraLinks: [chat, { ...shop, label: " Boutique ", url: "atelier.example/shop" }] });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true, accountId: account, actorAuthUserId: actor, extraLinksAllowed: true, extraLinks: [chat, shop],
  });
  assert.deepEqual(state.settings, { ...initial, inrBadgeLinks: [chat, shop] });
  assert.deepEqual((await read()).extraLinks, [chat, shop]);
  const edited = { ...shop, label: "Ma boutique", enabled: true };
  assert.equal((await patch({ ...payload, expectedExtraLinks: [chat, shop], extraLinks: [edited] })).status, 200);
  assert.deepEqual((await read()).extraLinks, [edited]);
  assert.equal((await patch({ ...payload, expectedExtraLinks: [edited], extraLinks: [] })).status, 200);
  assert.deepEqual(state.settings, { ...initial, inrBadgeLinks: [] });
  assert.equal(state.writes, 3);
});

test("Basic, Standard and unknown editions neither expose nor change dormant links, including after a downgrade", async () => {
  const { state, read, patch } = fixture();
  assert.equal((await read()).extraLinksAllowed, true);
  for (const field of ["accountEdition", "actorEdition"] as const) {
    for (const edition of ["basic", "standard", "unknown"]) {
      state[field] = edition;
      const data = await read();
      assert.equal(data.extraLinksAllowed, false);
      assert.deepEqual(data.extraLinks, []);
      assert.equal((await patch(payload)).status, 403);
      const legacy = await patch({ settings: { name: false, extraLinks: [] }, role: "admin", extraLinksAllowed: true });
      assert.equal(legacy.status, 200);
      assert.deepEqual((await legacy.json()).extraLinks, []);
      assert.deepEqual(state.settings?.inrBadgeLinks, [chat]);
    }
    state[field] = "premium";
  }
  assert.deepEqual((await read()).extraLinks, [chat]);
  assert.equal(state.writes, 6);
});

test("Link edits require the displayed account, actor, previous ordered list and isolated valid payload", async () => {
  const { state, patch } = fixture();
  for (const change of [
    { expectedLinksAccountId: actor }, { expectedLinksActorId: account }, { expectedLinksActorId: undefined },
    { expectedExtraLinks: undefined }, { expectedExtraLinks: [] }, { expectedExtraLinks: [{ ...chat, enabled: false }] },
  ]) assert.equal((await patch({ ...payload, ...change })).status, 409);
  for (const change of [
    { extraLinks: undefined }, { expectedExtraLinks: null }, { extraLinks: [chat, chat] },
    { extraLinks: [{ ...shop, url: "javascript:void(0)" }] }, { settings: { phone: false } }, { theme: {} },
  ]) assert.equal((await patch({ ...payload, ...change })).status, 400);
  assert.equal((await patch(payload, AbortSignal.abort())).status, 409);
  assert.equal(state.attempts, 0);
  assert.deepEqual(state.settings, initial);
});

test("Concurrent link writes and first-row insert races preserve the winner and return a conflict", async () => {
  for (const firstSave of [true, false]) {
    const { state, patch } = fixture(firstSave ? null : structuredClone(initial));
    const winner = { ...initial, inrBadgeLinks: [shop] };
    state.race = winner;
    const result = await patch({ ...payload, expectedExtraLinks: firstSave ? [] : [chat] });
    assert.equal(result.status, 409);
    assert.equal((await result.json()).code, "badge_links_scope_changed");
    assert.deepEqual(state.settings, winner);
    assert.equal(state.attempts, 1);
    assert.equal(state.writes, 0);
  }
  const { state, patch } = fixture(null);
  assert.equal((await patch({ ...payload, expectedExtraLinks: [] })).status, 200);
  assert.deepEqual(state.settings, { inrBadgeLinks: [chat, shop] });
});

test("A legacy autosave racing a link edit merges against the fresh revision, never blindly upserting", async () => {
  const { state, patch } = fixture();
  state.race = { ...initial, inrBadgeLinks: [shop] };
  const result = await patch({ settings: { phone: false } });
  assert.equal(result.status, 200);
  assert.equal((state.settings?.inrBadgeShareSettings as Row).phone, false);
  assert.deepEqual(state.settings?.inrBadgeLinks, [shop]);
  assert.deepEqual((await result.json()).extraLinks, [shop]);
  assert.equal(state.attempts, 2);
  assert.equal(state.writes, 1);
});
