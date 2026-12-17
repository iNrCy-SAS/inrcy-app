import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test, { type TestContext } from "node:test";
import { chromium } from "@playwright/test";

import { runtimeModules } from "../inragent/runtime-module-loader.mts";

type Row = Record<string, unknown>;
type Handler = (request: Request) => Promise<Response>;
const origin = "https://app.inrcy.com";
const endpoint = origin + "/api/admin/tiktok-video-test";
const actorId = "11111111-1111-4111-8111-111111111111", userId = "22222222-2222-4222-8222-222222222222";
const sourceId = "33333333-3333-4333-8333-333333333333", mediaId = "44444444-4444-4444-8444-444444444444";
const testId = "55555555-5555-4555-8555-555555555555", publishId = "v_pub_url~v2.456";
const videoUrl = origin + "/api/media/tiktok?private_video=fixture-link.secret";
const send = "action=send&test=" + testId + "&confirm=yes", status = "action=status&test=" + testId;
const content = "Légende privée de test", sha256 = "a".repeat(64), sizeBytes = 1_437_072;
const settings = {
  privacyLevel: "SELF_ONLY", allowComments: false, allowDuo: false, allowStitch: false,
  commercialContent: "self", aiContent: true, musicUsageConfirmed: true, photoAutoMusic: false,
};

function fixture(t: TestContext, options: { admin?: boolean; authenticated?: boolean; preflightFails?: boolean; unconfirmed?: boolean } = {}) {
  const calls = { sends: [] as Row[], checks: [] as Row[], statuses: [] as string[], reservations: 0, writes: [] as Row[] };
  const lock = {
    id: testId, user_id: userId, scope: "tiktok_private_video_test", idempotency_key: sourceId,
    expires_at: new Date(Date.now() + 3_600_000).toISOString(), status: "running",
    metadata: { actorId, mediaId, username: "@fixture", sha256, captionHash: createHash("sha256").update(content).digest("hex") },
    result: { phase: "ready" } as Row,
  };
  const source = {
    id: sourceId, user_id: userId, content, video_path: userId + "/fixture.mp4",
    video_size: sizeBytes, video_duration_seconds: 12, media_type: "video",
  };
  const media = { id: mediaId, user_id: userId, is_active: true, storage_path: source.video_path, size_bytes: sizeBytes, content_hash_sha256: sha256 };
  const previous = {
    username: "@fixture", external_id: "v_pub_file~v2.123",
    diagnostics: { transfer: "FILE_UPLOAD", privacyLevel: "SELF_ONLY", publicationSettings: { ...settings } },
  };
  const tables: Record<string, Row> = {
    execution_idempotency_locks: lock, publications: source, pro_media_library: media,
    app_events: { id: sourceId, user_id: userId, type: "publish", module: "booster",
      payload: { publication_id: sourceId, attemptedChannels: ["tiktok"], results: { tiktok: previous } } },
    integrations: { id: "integration", user_id: userId, provider: "tiktok", product: "tiktok", source: "tiktok", status: "connected" },
  };
  const supabaseAdmin = {
    from(table: string) {
      const row = tables[table];
      assert.ok(row, table);
      const filters = new Map<string, unknown>();
      let patch: Row | undefined;
      let expiresAfter = "";
      // Evaluate predicates against the latest committed phase, not a read snapshot.
      function execute() {
        if (expiresAfter && String(row.expires_at) <= expiresAfter) return null;
        for (const [key, expected] of filters) {
          const value = key.split("->>").reduce<unknown>((current, field) => (current as Row)?.[field], row);
          if (value !== expected) return null;
        }
        if (patch) {
          assert.equal(table, "execution_idempotency_locks");
          if ((patch.result as Row)?.phase === "sending") {
            assert.equal(filters.get("result->>phase"), "ready");
            calls.reservations++;
          }
          calls.writes.push(structuredClone(patch));
          Object.assign(row, structuredClone(patch));
        }
        return structuredClone(row);
      }
      const query = {
        select() { return query; },
        gt(key: string, value: string) { assert.equal(key, "expires_at"); expiresAfter = value; return query; },
        eq(key: string, value: unknown) { filters.set(key, value); return query; },
        update(value: Row) { patch = value; return query; },
        async maybeSingle() { return { data: execute(), error: null }; },
        then(resolve: (result: { data: Row[]; error: null }) => void) {
          const data = execute();
          resolve({ data: data ? [data] : [], error: null });
        },
      };
      return query;
    },
  };
  const network = t.mock.method(globalThis, "fetch", async () => { throw new Error("unexpected network"); });
  t.after(() => { assert.equal(network.mock.callCount(), 0); });
  const load = runtimeModules({
    "@/lib/adminSecurity": { requireAdminApi: async () => options.admin === false
      ? { ok: false, response: new Response(null, { status: 403 }) } : { ok: true } },
    "@/lib/requireUser": { requireUser: async () => options.authenticated === false
      ? { errorResponse: new Response(null, { status: 401 }), authUserId: "" }
      : { user: { id: actorId }, activeUserId: userId, authUserId: actorId, errorResponse: null } },
    "@/lib/supabaseAdmin": { supabaseAdmin },
    "@/lib/tiktokPrivateVideoMedia": { buildPrivateVideoUrl: () => videoUrl },
    "@/lib/tiktokPrivateVideoPreflight": { verifyPrivateVideoUrl: async (url: string, expected: Row) => {
      calls.checks.push({ url, ...expected });
      if (options.preflightFails) throw new Error("fixture-link.secret");
    } },
    "@/lib/tiktokTokenRefresh": { getOrganicTiktokAccessToken: async () => "fixture-token" },
    "@/lib/tiktokPublish": {
      tiktokDirectPostPrivateVideoLink: async (args: Row & { onAccepted: (id: string) => Promise<void> }) => {
        calls.sends.push({ ...args, phase: lock.result.phase });
        if (options.unconfirmed) return { ok: false, raw: { code: "init_unconfirmed" } };
        await args.onAccepted(publishId);
        return { ok: true, publishId, privacyLevel: "SELF_ONLY", status: {
          ok: true, complete: false, pending: true, failed: false, status: "PROCESSING_DOWNLOAD",
        }, raw: { transfer: "PULL_FROM_URL" } };
      },
      fetchTiktokPublishStatus: async (_token: string, id: string) => {
        calls.statuses.push(id);
        return { ok: true, complete: true, pending: false, failed: false, status: "PUBLISH_COMPLETE", downloadedBytes: sizeBytes };
      },
    },
  });
  const route = load<{ GET: Handler; POST: Handler }>("app/api/admin/tiktok-video-test/route.ts");
  const get = () => route.GET(new Request(endpoint));
  const post = (body: string, requestOrigin: string | null = origin) => route.POST(new Request(endpoint, {
    method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded", ...(requestOrigin && { Origin: requestOrigin }) },
  }));
  return { get, post, calls, lock, source, media, previous };
}

function noDispatch(calls: ReturnType<typeof fixture>["calls"]) {
  assert.deepEqual(calls.sends, []);
  assert.deepEqual(calls.statuses, []);
  assert.deepEqual(calls.checks, []);
  assert.equal(calls.reservations, 0);
  assert.deepEqual(calls.writes, []);
}

for (const options of [{ admin: false }, { authenticated: false }]) {
  test("private video test denies " + (options.admin === false ? "non-admins" : "expired sessions"), async t => {
    const { get, post, calls } = fixture(t, options);
    for (const response of [await get(), await post(send), await post(status)]) {
      assert.ok([401, 403].includes(response.status));
    }
    noDispatch(calls);
  });
}

test("viewing the test form never checks the video or submits a post", async t => {
  const { get, calls } = fixture(t);
  const response = await get();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("referrer-policy"), "same-origin");
  const html = await response.text();
  assert.match(html, /name="action" value="send"/);
  assert.match(html, /name="confirm" value="yes"/);
  assert.doesNotMatch(html, /fixture-link|fixture-token/);
  noDispatch(calls);
});

test("the browser sends the required origin for both private test forms", async t => {
  const { get, post, calls } = fixture(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ serviceWorkers: "block" });
  const origins: string[] = [];
  await page.route("**/*", async route => {
    const request = route.request();
    if (request.url() !== endpoint) return route.abort();
    const source = (await request.allHeaders()).origin;
    if (request.method() === "POST") origins.push(source);
    const response = request.method() === "GET" ? await get() : await post(request.postData() ?? "", source ?? null);
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
  });
  await page.goto(endpoint);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Publier une copie privée par lien" }).click();
  assert.deepEqual(origins, [origin]);
  await page.getByRole("button", { name: "Vérifier le statut" }).click();
  assert.deepEqual(origins, [origin, origin]);
  assert.equal(calls.sends.length, 1);
  assert.deepEqual(calls.statuses, [publishId]);
});

test("private video requires the exact origin and a single explicit confirmation", async t => {
  const { post, calls } = fixture(t);
  for (const wrongOrigin of [null, "null", origin + ".example", "http://app.inrcy.com"]) {
    assert.equal((await post(send, wrongOrigin)).ok, false);
  }
  for (const body of [send.replace("&confirm=yes", ""), send + "&action=status", send + "&videoUrl=other", send + "&confirm=yes", send.replace(testId, sourceId), status + "&confirm=yes"]) {
    assert.equal((await post(body)).ok, false);
  }
  noDispatch(calls);
});

test("a stale source, altered consent or another administrator cannot authorize the private post", async t => {
  const { lock, post, source, media, previous, calls } = fixture(t);
  for (const [object, field, changed] of [
    [lock.metadata, "actorId", userId], [lock, "expires_at", new Date(0).toISOString()],
    [source, "content", "Replaced"], [media, "content_hash_sha256", "b".repeat(64)],
    [previous, "username", "@other"], [previous.diagnostics, "transfer", "PULL_FROM_URL"],
    [previous.diagnostics.publicationSettings, "privacyLevel", "PUBLIC_TO_EVERYONE"],
  ] as [Row, string, unknown][]) {
    const saved = object[field];
    object[field] = changed;
    assert.equal((await post(send)).ok, false, field);
    object[field] = saved;
    noDispatch(calls);
  }
});

test("two simultaneous confirmations reserve one send and status never replays it", async t => {
  const { post, calls, lock } = fixture(t);
  await post(status);
  noDispatch(calls);
  const results = await Promise.all([post(send), post(send)]);
  assert.equal(calls.reservations, 1);
  assert.equal(calls.sends.length, 1);
  assert.ok(results.some(response => response.ok));
  const sent = calls.sends[0];
  assert.equal(sent.phase, "sending");
  assert.equal(sent.title, content);
  assert.equal(sent.videoUrl, videoUrl);
  assert.deepEqual(sent.publicationSettings, settings);
  assert.deepEqual(calls.checks[0], { url: videoUrl, userId, mediaId, sizeBytes, sha256 });
  assert.equal(sent.expectedUsername, "@fixture");
  assert.equal(sent.videoDurationSeconds, 12);
  assert.equal(lock.result.phase, "accepted");
  assert.equal(lock.result.publishId, publishId);
  assert.equal((await post(status + "&confirm=yes")).ok, false);
  assert.equal((await post(status + "&test=" + testId)).ok, false);
  assert.deepEqual(calls.statuses, []);
  const check = await post(status);
  assert.ok(check.ok);
  assert.equal(lock.result.phase, "finished");
  assert.equal(lock.result.status, "PUBLISH_COMPLETE");
  assert.deepEqual(calls.statuses, [publishId]);
  await post(status);
  await post(send);
  assert.equal(calls.sends.length, 1);
  assert.equal(calls.reservations, 1);
  assert.deepEqual(calls.statuses, [publishId]);
  for (const response of [...results, check]) assert.doesNotMatch(await response.text(), /fixture-link|fixture-token/);
  assert.doesNotMatch(JSON.stringify({ lock, writes: calls.writes }), /fixture-link|fixture-token/);
});

test("an uncertain provider response keeps the reservation and prohibits replay", async t => {
  const { get, post, lock, calls } = fixture(t, { unconfirmed: true });
  await post(send);
  assert.equal(lock.result.phase, "unconfirmed");
  assert.doesNotMatch(await (await get()).text(), /name="action" value="send"/);
  assert.equal((await post(send)).ok, false);
  assert.equal((await post(status)).ok, false);
  assert.equal(calls.reservations, 1);
  assert.equal(calls.sends.length, 1);
  assert.deepEqual(calls.statuses, []);
});

test("a failed private video check prevents dispatch and hides the signed link", async t => {
  const { post, calls } = fixture(t, { preflightFails: true });
  const response = await post(send);
  assert.equal(response.status, 422);
  assert.equal(calls.reservations, 0);
  assert.equal(calls.checks.length, 1);
  assert.equal(calls.sends.length, 0);
  assert.doesNotMatch(await response.text(), /fixture-link|fixture-token/);
  assert.doesNotMatch(JSON.stringify(calls.writes), /fixture-link|fixture-token/);
});
