import test from "node:test";
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

const account = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const track = { id: "6rUPerw2po", title: "Test", mainArtists: ["Artiste"], genres: [{ name: "Pop" }], isPreviewOnly: false };
const id = "es-3672555065727732706f";
const media = "https://pdn.epidemicsound.com/test.mp3?token=private";
const waveformUrl = "https://pdn.epidemicsound.com/waveform.json?token=private";
const stream = "https://hls-storage.epidemicsite.com/test/master.m3u8";
const option = { id, label: "Test", description: "Artiste · Pop", durationSeconds: 24, audioPreview: "/api/booster/soundtracks/" + id + "/preview?v=24" };
const origin = "https://app.fixture.invalid";
const base = origin + "/api/booster/soundtracks";

function setup(t: import("node:test").TestContext) {
  const keys = ["EPIDEMIC_SOUND_API_KEY", "EPIDEMIC_SOUND_MODE", "EPIDEMIC_SOUND_ACCOUNTS", "VERCEL_ENV"];
  const before = keys.map(k => process.env[k]);
  t.after(() => keys.forEach((key, i) => { if (before[i] === undefined) delete process.env[key]; else process.env[key] = before[i]; }));
  const config = process.env;
  config.VERCEL_ENV = "preview";
  config.EPIDEMIC_SOUND_API_KEY = "fixture-secret";
  config.EPIDEMIC_SOUND_ACCOUNTS = account;
  config.EPIDEMIC_SOUND_MODE = "trial";
  const user = { activeUserId: account, authUserId: account, errorResponse: null as null | Response };
  const plan = { name: "Premium", active: true };
  const assets = new Map<string, Record<string, unknown>>(), files = new Map<string, Buffer>();
  const consent = new Set<string>();
  const providerSearches: URLSearchParams[] = [];
  const metadata: typeof track & { length?: number; waveformUrl?: string } = { ...track };
  const waveform = { data: [-128, 12, -32, 127, 0, 0], reads: 0 };
  let storageReads = 0;
  let calls = 0, downloads = 0, streams = 0, refuse = false, withdrawn = false;
  const db = {
    from(table: string) {
      const match: Record<string, unknown> = {};
      let changes: Record<string, unknown> | undefined;
      const q = {
        eq(k: string, v: unknown) { match[k] = v; return q; }, select() { return q; }, limit() { return q; },
        async upsert(value: Record<string, unknown>) {
          assert.equal(table, "epidemic_music_licenses");
          assert.equal(value.actor_id, user.authUserId);
          assert.equal(value.account_id, account);
          consent.add(user.authUserId); return { error: null };
        },
        insert(row: Record<string, unknown>) {
          const num = String(assets.size + 1);
          assets.set(num, { id: num, ...row, expires_at: new Date(Date.now() + 60_000).toISOString() });
          match.id = num;
          return q;
        },
        update(row: Record<string, unknown>) { changes = row; return q; },
        async single() { return q.maybeSingle(); },
        async maybeSingle(): Promise<{ data: Record<string, unknown> | null; error: null }> {
          if (table === "epidemic_music_licenses") {
            const actor = [...consent].find(id => !match.actor_id || match.actor_id === id);
            return { data: match.account_id === account && actor ? { actor_id: actor } : null, error: null };
          }
          assert.equal(table, "epidemic_music_assets");
          const row = [...assets.values()].find(r => Object.keys(match).every(k => r[k] === match[k]));
          if (changes && row) Object.assign(row, changes);
          return { data: row ? { ...row } : null, error: null };
        },
      };
      return q;
    },
    storage: { from(bucket: string) {
      assert.equal(bucket, "epidemic-project-audio");
      return {
        async upload(path: string, data: Buffer) { files.set(path, data); return { error: null }; },
        async download(path: string) { storageReads++; return { data: new Blob([new Uint8Array(files.get(path)!)]), error: null }; },
      };
    } },
  };
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    const url = new URL(input);
    calls++;
    assert.equal(init.redirect, "error");
    if (input === waveformUrl) {
      waveform.reads++;
      assert.equal(init.credentials, "omit");
      assert.equal(init.headers, undefined);
      return Response.json({ data: waveform.data, url: waveformUrl });
    }
    if (input === media) {
      assert.equal(init.headers, undefined);
      const data = Buffer.alloc(8192); data.write("ID3");
      return new Response(data, { headers: { "content-type": "audio/mpeg" } });
    }
    assert.equal(url.origin, "https://api.epidemicsound.com");
    const headers = new Headers(init.headers);
    assert.equal(headers.get("authorization"), "Bearer fixture-secret");
    assert.notEqual(headers.get("x-partner-user-id"), account);
    if (url.pathname === "/v0/tracks/parameters") {
      return Response.json({
        genres: [{id:"skate-punk",name:"Skate-Punk",parent:{id:"punk"}},{id:"bad/slug",name:"invalid"},{id:"skate-punk",name:"Skate-Punk"}],
        moods: [{id:"happy",name:"Happy"},{id:"laid-back",name:"Laid Back"}],
      });
    }
    if (url.pathname === "/v0/tracks/search") providerSearches.push(url.searchParams);
    if (url.pathname === "/v0/tracks/search" && url.searchParams.has("genre")) {
      assert.equal(url.searchParams.get("genre"), "skate-punk");
      assert.equal(url.searchParams.get("term"), "Summer");
      assert.equal(url.searchParams.get("offset"), "0");
      return Response.json({ tracks: [metadata] });
    }
    if (url.pathname === "/v0/tracks/search" && url.searchParams.get("term") === "Middle Eastern oud") {
      return Response.json({ tracks: [metadata] });
    }
    if (url.pathname === "/v0/tracks/search") {
      assert.equal(url.searchParams.get("term"), "Jazz & Pop");
      assert.equal(url.searchParams.get("limit"), "20");
      assert.equal(url.searchParams.get("offset"), "20");
      return Response.json({ tracks: [metadata,{...track,id:"../bad"},{...track,isExplicit:true}], links: { next:"/v0/tracks/search?offset=40" } });
    }
    if (url.pathname === "/v0/tracks/metadata") {
      assert.equal(url.searchParams.get("trackId"), track.id);
      return Response.json(withdrawn ? [] : [metadata]);
    }
    if (url.pathname === "/v0/usage" && init.method === "POST") return new Response(null, { status: 204 });
    if (url.pathname.endsWith("/stream")) { streams++; return Response.json({ url: stream }); }
    if (url.pathname.endsWith("/download")) {
      downloads++;
      if (refuse) throw new Error("ambiguous response");
      return Response.json({ url: media });
    }
    throw new Error("unexpected request");
  });
  const crypto = { assertCredentialEncryptionConfigured: () => {}, encryptToken: (url: string) => "fixture-" + url, decryptToken: (v: string) => v.slice(8) };
  const load = runtimeModules({
    "@/lib/requireUser": { requireUser: async () => user },
    "@/lib/premiumSocialAccess": { hasActivePremiumSubscription: async (accountId: string) =>
      accountId === account && plan.active && plan.name === "Premium" },
    "@/lib/rateLimit": { enforceRateLimit: async () => null },
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/oauthCrypto": crypto,
  });
  const api = load<typeof import("../../lib/epidemicSound.ts")>("lib/epidemicSound.ts");
  const route = load<typeof import("../../lib/epidemicAccess.ts")>("lib/epidemicAccess.ts");
  const audio = load<typeof import("../../lib/epidemicAudio.ts")>("lib/epidemicAudio.ts");
  const accept = (site = origin, licenseVersion: string | null = api.EPIDEMIC_LICENSE) => route.epidemicRoute(new Request(base, { method: "POST", headers: { "Content-Type": "application/json", origin: site }, body: JSON.stringify({ acceptEpidemic: true, licenseVersion }) }));
  return { api, route, audio, config, accept, user, plan, crypto, assets, files, providerSearches, metadata, waveform,
    storageReads: () => storageReads, refuse: () => { refuse = true; },
    withdraw: () => { withdrawn = true; }, counts: () => ({ calls, downloads, streams }) };
}

test("case-sensitive identity, same origin preview, no provider secret or personal identifier in search", async t => {
  const { api, route, counts } = setup(t);
  assert.equal(api.providerTrackId(id), track.id);
  assert.equal(api.epidemicId(track.id), id);
  for (const bad of ["es-2f", "es-ffff", "es-20", "es-123", "es-zz", "none", "../test"]) assert.throws(() => api.providerTrackId(bad));
  for (const bad of ["http://pdn.epidemicsound.com/a", "https://pdn.epidemicsound.com.attacker.invalid/a", "https://user@pdn.epidemicsound.com", "https://127.0.0.1"]) assert.throws(() => api.validateEpidemicUrl(bad));
  const result = await route.epidemicRoute(new Request(base + "?provider=epidemic&q=Jazz%20%26%20Pop&offset=20"));
  assert.deepEqual(await result.json(), { ok:true, soundtracks:[option], nextOffset:40 });
  const preview = await route.epidemicRoute(new Request(base), id);
  assert.deepEqual(await preview.json(), { ok:true, url:stream });
  assert.equal(preview.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(counts(), { calls:3, streams:1, downloads:0 });
});

test("the source duration is independent of preview length and signed waveform URLs never reach a catalogue or saved draft", async t => {
  const { config, plan, metadata, route, accept, counts } = setup(t);
  config.EPIDEMIC_SOUND_MODE = "scale";
  metadata.length = 143.625;
  metadata.waveformUrl = waveformUrl;
  const pages = ["?provider=epidemic&q=Jazz%20%26%20Pop&offset=20", "?provider=epidemic&id=" + id];
  for (const name of ["Basique", "Standard", "Premium"]) {
    plan.name = name;
    for (const query of pages) {
      const response = await route.epidemicRoute(new Request(base + query));
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.deepEqual(body.soundtracks, [{ id, label: option.label, description: option.description, durationSeconds: 24 }]);
      assert.doesNotMatch(JSON.stringify(body), /waveform|token=private/);
    }
  }
  assert.equal((await accept()).status, 200);
  for (const query of pages) {
    const body = await (await route.epidemicRoute(new Request(base + query))).json();
    assert.deepEqual(body.soundtracks, [{ ...option, sourceSeconds: 143.625 }]);
    assert.doesNotMatch(JSON.stringify(body), /waveform|token=private/);
  }
  for (const length of [0, -1, 0.01, 86_401]) {
    metadata.length = length;
    const body = await (await route.epidemicRoute(new Request(base + pages[1]))).json();
    assert.deepEqual(body.soundtracks, [option]);
  }
  assert.deepEqual(counts(), { calls: 12, streams: 0, downloads: 0 });
});

test("only listeners get unsigned peaks, with no audio stream or purchase, even after an account or licence change", async t => {
  const { config, plan, user, route, accept, metadata, waveform, counts } = setup(t);
  config.EPIDEMIC_SOUND_MODE = "scale";
  config.VERCEL_ENV = "production";
  config.EPIDEMIC_SOUND_ACCOUNTS = "*";
  metadata.waveformUrl = waveformUrl;
  const peaks = () => route.epidemicRoute(new Request(base + "/" + id + "/preview?peaks=1"), id);
  for (const name of ["Basique", "Standard", "Premium"]) {
    plan.name = name;
    const denied = await peaks();
    assert.equal(denied.status, 403);
    assert.deepEqual(await denied.json(), { ok: false, code: name === "Premium" ? "epidemic_license_required" : "epidemic_access_required" });
  }
  assert.equal(counts().calls, 0);
  assert.equal((await accept()).status, 200);
  const response = await peaks();
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), { ok: true, peaks: [128, 127, 0] });
  user.authUserId = other;
  assert.equal((await peaks()).status, 403);
  user.authUserId = account;
  plan.active = false;
  assert.equal((await peaks()).status, 403);
  assert.equal(waveform.reads, 1);
  assert.deepEqual(counts(), { calls: 2, streams: 0, downloads: 0 });
});

test("waveforms are optional, size-limited, downsampled and validated without falling back to the MP3", async t => {
  const { api, metadata, waveform, counts } = setup(t);
  assert.deepEqual(await api.epidemicPeaks(account, id), []);
  metadata.waveformUrl = "https://pdn.epidemicsound.com.invalid/waveform.json";
  await assert.rejects(api.epidemicPeaks(account, id), /epidemic_media_unavailable/);
  assert.equal(counts().calls, 2, "Only metadata was requested");
  metadata.waveformUrl = waveformUrl;
  waveform.data = Array.from({ length: 800 }, (_, index) => index % 4 === 3 ? -89 : 4);
  assert.deepEqual(await api.epidemicPeaks(account, id), Array(200).fill(89));
  for (const data of [[2], [0, 0.25], [-129, 1], [1, 128], Array(110_000).fill(0)]) {
    waveform.data = data;
    assert.deepEqual(await api.epidemicPeaks(account, id), []);
  }
  assert.equal(waveform.reads, 6);
  assert.deepEqual(counts(), { calls: 14, streams: 0, downloads: 0 });
});

test("the public catalogue supplies genre names, combines filters and preserves metadata-only access", async t => {
  const { route, config, plan, counts } = setup(t);
  config.EPIDEMIC_SOUND_MODE = "scale";
  plan.name = "Standard";
  const search = async (filters: string) => route.epidemicRoute(new Request(base + "?provider=epidemic&" + filters));
  const first = await (await search("q=Jazz%20%26%20Pop&offset=20&includeGenres=1")).json();
  assert.deepEqual(first.genres, [{id:"skate-punk",name:"Skate-Punk"}]);
  assert.deepEqual(first.moods, [{id:"happy",name:"Happy"},{id:"laid-back",name:"Laid Back"}]);
  assert.equal(first.soundtracks[0].audioPreview, undefined);
  const second = await (await search("genre=skate-punk&q=Summer&includeGenres=1")).json();
  assert.deepEqual(second.genres, first.genres);
  assert.deepEqual(second.moods, first.moods);
  assert.deepEqual(second.soundtracks, first.soundtracks);
  assert.deepEqual((await (await search("genre=middle-east&q=oud")).json()).soundtracks, first.soundtracks);
  assert.equal((await search("genre=rock%26offset%3D5")).status, 400);
  assert.deepEqual(counts(), { calls:4, streams:0, downloads:0 });
});

test("catalogue combines text, genre, mood, tempo and vocals in one provider search", async t => {
  const { route, providerSearches } = setup(t);
  const query = base + "?provider=epidemic&genre=skate-punk&q=Summer&mood=laid-back";
  for (const [tempo, vocals, bpm] of [
    ["fast", "NONE", "bpmMin=120"],
    ["medium", "LEAD", "bpmMin=90&bpmMax=119"],
    ["slow", "PRESENCE", "bpmMax=89"],
  ] as const) {
    const response = await route.epidemicRoute(new Request(query + "&tempo=" + tempo + "&vocals=" + vocals));
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).soundtracks, [option]);
    assert.equal(providerSearches.length, 1);
    const expected = new URLSearchParams("limit=20&offset=0&genre=skate-punk&term=Summer&mood=laid-back&" + bpm + "&vocalType=" + vocals);
    assert.deepEqual([...providerSearches.shift()!].sort(), [...expected].sort());
  }
});

test("catalogue rejects invalid tempo, mood and vocals before provider access", async t => {
  const { route, counts } = setup(t);
  for (const filter of ["tempo=rapid", "mood=laid-back%26offset%3D5", "vocals=CHOIR"]) {
    const response = await route.epidemicRoute(new Request(base + "?provider=epidemic&genre=skate-punk&q=Summer&" + filter));
    assert.equal(response.status, 400, filter);
  }
  assert.deepEqual(counts(), { calls:0, streams:0, downloads:0 });
});

test("trial cannot render, delegation cannot access trial, public or unsigned scale cannot consume credits", async t => {
  const { audio, route, config, counts, accept, user } = setup(t);
  await assert.rejects(audio.assertEpidemicSelection(account, id));
  config.VERCEL_ENV = "production";
  assert.equal((await route.epidemicRoute(new Request(base), id)).status,403);
  config.VERCEL_ENV = "preview";
  user.authUserId = "delegate";
  assert.equal((await route.epidemicRoute(new Request(base), id)).status,403);
  user.authUserId = account;
  config.EPIDEMIC_SOUND_ACCOUNTS = "*";
  assert.equal((await route.epidemicRoute(new Request(base), id)).status,403);
  config.EPIDEMIC_SOUND_MODE = "scale";
  assert.equal((await accept()).status,403);
  config.EPIDEMIC_SOUND_ACCOUNTS = account;
  assert.equal((await accept("https://example.invalid")).status,400);
  assert.equal((await accept(origin, "older-version")).status,400);
  assert.equal((await accept(origin, null)).status,400);
  const premium = await route.describeEpidemicAccess();
  assert.equal(premium.mode, "scale");
  assert.equal(premium.accepted, false);
  assert.equal(premium.licenseVersion, "scale-2026-12-02");
  assert.equal((await route.epidemicRoute(new Request(base), id)).status,403);
  await assert.rejects(audio.assertEpidemicSelection(account, id));
  user.errorResponse = new Response(null, {status:401});
  assert.equal((await route.epidemicRoute(new Request(base), id)).status,401);
  assert.equal(counts().calls,0);
});

test("all plans can browse Scale metadata, only active Premium with consent can listen, select and render", async t => {
  const { config, route, audio, plan, accept, counts } = setup(t);
  config.EPIDEMIC_SOUND_MODE = "scale";
  config.VERCEL_ENV = "production";
  config.EPIDEMIC_SOUND_ACCOUNTS = "*";
  const search = () => route.epidemicRoute(new Request(base + "?provider=epidemic&q=Jazz%20%26%20Pop&offset=20"));
  const preview = () => route.epidemicRoute(new Request(base), id);
  const source = { userId: account, projectId: "studio:premium", id, durationSeconds: 24 as const };
  const meta = { id, label: option.label, description: option.description, durationSeconds: 24 };
  for (const name of ["Basique", "Standard", "Premium"]) {
    plan.name = name;
    const access = await route.describeEpidemicAccess();
    assert.equal(access.mode, name === "Premium" ? "scale" : "locked");
    const page = await search();
    assert.equal(page.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await page.json(), { ok: true, soundtracks: [meta], nextOffset: 40 });
    const saved = await route.epidemicRoute(new Request(base + "?provider=epidemic&id=" + id));
    assert.deepEqual((await saved.json()).soundtracks, [meta]);
    if (name !== "Premium") assert.equal((await accept()).status, 403);
    assert.equal((await preview()).status, 403);
    await assert.rejects(audio.assertEpidemicSelection(account, id, account));
    await assert.rejects(audio.resolveEpidemicAudio(source));
  }
  assert.deepEqual(counts(), { calls: 6, streams: 0, downloads: 0 });
  assert.equal((await accept()).status, 200);
  assert.deepEqual((await (await search()).json()).soundtracks, [option]);
  assert.equal((await preview()).status, 200);
  await audio.assertEpidemicSelection(account, id, account);
  assert.equal(counts().downloads, 0);
  const asset = await audio.resolveEpidemicAudio(source);
  await asset.cleanup!();
  assert.equal(counts().downloads, 1);
  for (const name of ["Standard", "Basique", "Premium"]) {
    plan.name = name;
    plan.active = name !== "Premium";
    assert.deepEqual(await route.describeEpidemicAccess(), { mode: "locked" });
    assert.equal((await preview()).status, 403);
    await assert.rejects(audio.assertEpidemicSelection(account, id, account));
    await assert.rejects(audio.resolveEpidemicAudio({ ...source, expectedSha256: asset.sha256 }));
    await assert.rejects(audio.resolveEpidemicAudio({ ...source, projectId: "booster:later" }));
  }
  assert.equal(counts().downloads, 1);
  assert.equal(counts().streams, 1);
});

test("Scale Preview rejects delegates and other accounts even with past production consent", async t => {
  const { config, user, route, api, audio, accept, counts } = setup(t);
  config.EPIDEMIC_SOUND_MODE = "scale";
  config.VERCEL_ENV = "production";
  config.EPIDEMIC_SOUND_ACCOUNTS = "*";
  user.authUserId = other;
  assert.equal((await accept()).status, 200);
  await route.assertEpidemicLicense(account, other);
  await assert.rejects(route.assertEpidemicLicense(account, account));
  config.VERCEL_ENV = "preview";
  config.EPIDEMIC_SOUND_ACCOUNTS = account;
  await assert.rejects(route.describeEpidemicAccess());
  assert.equal((await accept()).status, 403);
  assert.equal((await route.epidemicRoute(new Request(base), id)).status, 403);
  await assert.rejects(audio.assertEpidemicSelection(account, id, other));
  await assert.rejects(route.assertEpidemicLicense(account));
  user.authUserId = account;
  assert.equal((await accept()).status, 200);
  await route.assertEpidemicLicense(account);
  for (const list of ["", "*", account + ", *", other]) {
    config.EPIDEMIC_SOUND_ACCOUNTS = list;
    await assert.rejects(api.searchEpidemic(account, "", 0), { status: 403 });
    await assert.rejects(api.epidemicStream(account, id), { status: 403 });
    await assert.rejects(api.downloadEpidemicTrack(account, id), { status: 403 });
    await assert.rejects(api.reportEpidemicUsage(account, "LOCAL", [id]), { status: 403 });
  }
  assert.equal(counts().calls, 0);
});

test("cron scopes both Supabase reads to Preview accounts and preserves production cleanup and reporting", async t => {
  const { config, counts } = setup(t);
  config.EPIDEMIC_SOUND_MODE = "scale";
  const reads: Array<[string, string | null]> = [], removed: string[] = [];
  // Use the real query builder with an in-memory transport, including Storage.
  const supabaseAdmin = createClient(origin, "fixture", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      const table = url.pathname.split("/").at(-1)!;
      if (init?.method === "GET") {
        const filter = url.searchParams.get("account_id");
        reads.push([table, filter]);
        const account_id = filter ? account : other;
        return Response.json([{ id: account_id, account_id, track_ids: [id], platform: "LOCAL", attempts: 0 }]);
      }
      if (init?.method === "PATCH") return Response.json({ id: account });
      if (init?.method === "DELETE") {
        if (table === "epidemic-project-audio") removed.push(...JSON.parse(String(init.body)).prefixes);
        return Response.json([]);
      }
      throw new Error("unexpected Supabase call");
    } },
  });
  const load = runtimeModules({
    "@/lib/cronAuth": { isAuthorizedCronRequest: () => true },
    "@/lib/supabaseAdmin": { supabaseAdmin }, "@/lib/epidemicAccess": {}, "@/lib/oauthCrypto": {},
  });
  const cron = load<typeof import("../../app/api/cron/epidemic-music/route.ts")>("app/api/cron/epidemic-music/route.ts");
  const run = async () => (await cron.GET(new Request(origin))).json();
  for (const invalid of ["", "*", account + ", *"]) {
    config.EPIDEMIC_SOUND_ACCOUNTS = invalid;
    assert.deepEqual(await run(), { ok: true, expired: 0, exports: { sent: 0, failed: 0 } });
  }
  assert.deepEqual(reads, []);
  const second = "33333333-3333-4333-8333-333333333333";
  config.EPIDEMIC_SOUND_ACCOUNTS = account + ", " + second;
  const scope = "in.(" + account + "," + second + ")";
  assert.deepEqual(await run(), { ok: true, expired: 1, exports: { sent: 1, failed: 0 } });
  assert.deepEqual(reads.splice(0).sort(), [["epidemic_music_assets", scope], ["epidemic_music_exports", scope]]);
  assert.deepEqual(removed.splice(0), [account + ".mp3"]);
  config.VERCEL_ENV = "production";
  config.EPIDEMIC_SOUND_ACCOUNTS = "";
  assert.deepEqual(await run(), { ok: true, expired: 1, exports: { sent: 1, failed: 0 } });
  assert.deepEqual(reads.splice(0).sort(), [["epidemic_music_assets", null], ["epidemic_music_exports", null]]);
  config.EPIDEMIC_SOUND_MODE = "";
  assert.deepEqual(await run(), { ok: true, expired: 1, exports: { sent: 0, failed: 0 } });
  assert.deepEqual(reads, [["epidemic_music_assets", null]]);
  assert.deepEqual(removed, [other + ".mp3", other + ".mp3"]);
  assert.equal(counts().calls, 2);
});

test("invalid passage offsets never reserve or fetch audio and changing the excerpt reuses the same project source", async t => {
  const { audio, config, accept, metadata, counts, files, assets, storageReads } = setup(t);
  config.EPIDEMIC_SOUND_MODE = "scale";
  assert.equal((await accept()).status, 200);
  const source = { userId: account, projectId: "studio:passage", id, durationSeconds: 16 as const };
  for (const startMs of [-1, 0.1, NaN, Infinity, 86_400_001]) {
    await assert.rejects(audio.resolveEpidemicAudio({ ...source, startMs }), /ai_soundtrack_start_invalid/);
  }
  assert.equal(counts().calls, 0, "Invalid millisecond values do not require even a metadata request");
  await assert.rejects(audio.resolveEpidemicAudio({ ...source, startMs: 1 }), /ai_soundtrack_start_invalid/);
  metadata.length = 143.625;
  for (const startMs of [143_625, 143_626, 86_400_000]) {
    await assert.rejects(audio.resolveEpidemicAudio({ ...source, startMs }), /ai_soundtrack_start_invalid/);
  }
  assert.equal(counts().downloads, 0);
  assert.equal(assets.size, 0);
  assert.equal(files.size, 0);
  assert.equal(storageReads(), 0);
  const original = await audio.resolveEpidemicAudio({ ...source, startMs: 42_500 });
  await original.cleanup!();
  assert.equal(counts().downloads, 1);
  for (const expectedSha256 of [undefined, original.sha256]) {
    const resume = { ...source, expectedSha256 };
    const before = storageReads();
    await assert.rejects(audio.resolveEpidemicAudio({ ...resume, startMs: 143_625 }), /ai_soundtrack_start_invalid/);
    assert.equal(storageReads(), before, "Reject an invalid offset before fetching the cached file");
    const moved = await audio.resolveEpidemicAudio({ ...resume, startMs: 143_624 });
    await moved.cleanup!();
    assert.equal(moved.sha256, original.sha256);
  }
  assert.equal(assets.size, 1);
  assert.equal(files.size, 1);
  assert.equal(storageReads(), 2);
  assert.equal(counts().downloads, 1);
});

test("same project reuses immutable private asset, recovery rejects corrupted or missing source without spending again", async t => {
  const { audio, config, counts, accept, files, assets, withdraw } = setup(t);
  config.EPIDEMIC_SOUND_MODE = "scale";
  assert.equal((await accept()).status,200);
  const source = { userId:account, projectId:"studio:demo", id, durationSeconds:24 as const };
  const first = await audio.resolveEpidemicAudio(source);
  assert.equal(first.sha256.length,64);
  assert.equal(first.attribution,"Artiste / Test / courtesy of Epidemic Sound");
  assert.equal((await readFile(first.absolutePath)).length,8192);
  assert.equal(assets.get("1")?.encrypted_source,null);
  await first.cleanup!();
  await assert.rejects(stat(first.absolutePath));
  const resume = { ...source, expectedSha256:first.sha256 };
  const second = await audio.resolveEpidemicAudio(resume);
  await second.cleanup!();
  assert.equal(first.sha256,second.sha256);
  await assert.rejects(audio.resolveEpidemicAudio({...resume,projectId:"booster:another"}));
  files.get("1.mp3")![20] = 4;
  await assert.rejects(audio.resolveEpidemicAudio(resume));
  files.get("1.mp3")![20] = 0;
  withdraw();
  await assert.rejects(audio.resolveEpidemicAudio(resume), /epidemic_track_unavailable/);
  assert.equal(counts().downloads,1);
});

test("missing encryption credentials fail before reserving or purchasing a track", async t => {
  const { audio, config, counts, accept, crypto, assets } = setup(t);
  config.EPIDEMIC_SOUND_MODE = "scale";
  await accept();
  crypto.assertCredentialEncryptionConfigured = () => { throw new Error("credentials missing"); };
  await assert.rejects(audio.resolveEpidemicAudio({ userId:account, projectId:"studio:demo", id, durationSeconds:24 }), /credentials missing/);
  assert.equal(counts().downloads, 0);
  assert.equal(assets.size, 0);
});

test("failed download with uncertain billing never triggers another charge", async t => {
  const { audio, config, counts, accept, refuse } = setup(t);
  config.EPIDEMIC_SOUND_MODE = "scale";
  await accept();
  refuse();
  const source = { userId:account, projectId:"booster:demo", id, durationSeconds:24 as const };
  await assert.rejects(audio.resolveEpidemicAudio(source));
  t.mock.timers.enable({ apis:["setTimeout"] });
  const pending = assert.rejects(audio.resolveEpidemicAudio(source));
  for (let i=0;i<18;i++) { await new Promise(resolve => setImmediate(resolve)); t.mock.timers.tick(1000); }
  await pending;
  assert.equal(counts().downloads,1);
});
