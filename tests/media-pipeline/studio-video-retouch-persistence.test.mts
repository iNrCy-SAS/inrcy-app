import assert from "node:assert/strict";
import test from "node:test";
import { persistStudioVideoRetouch, prepareStudioVideoRetouchSource, recoverStudioVideoRetouch } from "../../lib/studioVideoRetouchPersistence.ts";
import type { BoosterVideoTransformedVariant } from "../../lib/boosterVideoTransforms.ts";

const sourceId = "11111111-1111-4111-8111-111111111111";
const outputId = "22222222-2222-4222-8222-222222222222";
const variant: BoosterVideoTransformedVariant = { key: "portrait", channel: "site_web", format: "9_16", adaptationMode: "cover_crop",
  signature: "portrait-crop", target: { format: "9_16", width: 720, height: 1280, aspectRatio: "9:16", label: "Portrait" },
  storagePath: "owned/generated.mp4", publicUrl: "https://storage.example.test/generated.mp4", contentType: "video/mp4", size: 4,
  duration: 12, generatedAt: "2026-11-02T12:00:00Z" };
function setup() {
  let current = true;
  let metadata: Record<string, unknown> = {};
  const calls: string[] = [];
  const options = { actorUserId: "actor-a", accountId: "account-a", sourceIdentity: sourceId,
    recovery: { attempts: [] } as Parameters<typeof persistStudioVideoRetouch>[0]["recovery"],
    sourceName: "original.mov", sourceMediaId: sourceId, channel: "site_web", format: "9_16", adaptationMode: "cover_crop", variants: [variant], isCurrent: () => current };
  const ports = {
    fetch: (async (input: string | URL | Request) => {
      const url = String(input); calls.push(url);
      if (url === variant.publicUrl) return new Response(new Uint8Array([1, 2, 3, 4]), { headers: { "Content-Type": "video/mp4" } });
      assert.equal(url, `/api/media-library/items?id=${outputId}`);
      return Response.json({ items: [{ id: outputId, user_id: "account-a", media_type: "video", size_bytes: 4, media_metadata: metadata }] });
    }) as typeof fetch,
    upload: async (file: File, input: { metadata: Record<string, unknown> }) => {
      calls.push("upload"); metadata = input.metadata;
      assert.equal((input as { accountId?: string }).accountId, "account-a");
      assert.equal(file.name, "original-retouche-9_16.mp4");
      assert.equal(file.type, "video/mp4");
      assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], [1, 2, 3, 4]);
      return { id: outputId };
    },
  };
  return { options, ports, calls, invalidate: () => { current = false; } };
}

test("an uploaded copy with a temporary confirmation failure resumes with GET only and preserves the original", async () => {
  const fixture = setup(), fetch = fixture.ports.fetch;
  let unavailable = true;
  fixture.ports.fetch = async (url, init) => String(url).startsWith("/api/") && unavailable
    ? new Response(null, { status: 503 }) : fetch(url, init);
  await assert.rejects(persistStudioVideoRetouch(fixture.options, fixture.ports), /présence exacte/);
  assert.equal(fixture.options.recovery.attempts[0].mediaId, outputId);
  unavailable = false;
  fixture.calls.length = 0;
  const saved = await recoverStudioVideoRetouch(fixture.options, fixture.ports);
  assert.equal(saved?.id, outputId);
  assert.deepEqual(fixture.calls, [`/api/media-library/items?id=${outputId}`]);
  fixture.calls.length = 0;
  assert.equal((await persistStudioVideoRetouch(fixture.options, fixture.ports)).id, outputId);
  assert.deepEqual(fixture.calls, [`/api/media-library/items?id=${outputId}`]);
  assert.equal(fixture.options.sourceMediaId, sourceId);
});

test("an uncertain or rejected upload never creates a second copy on a repeated save", async () => {
  for (const error of [new Error("network acknowledgement lost"), new Error("upload rejected")]) {
    const fixture = setup(); let uploads = 0;
    fixture.ports.upload = async () => { uploads++; throw error; };
    await assert.rejects(persistStudioVideoRetouch(fixture.options, fixture.ports), error);
    await assert.rejects(recoverStudioVideoRetouch(fixture.options, fixture.ports), /n’a pas été confirmé/);
    await assert.rejects(persistStudioVideoRetouch(fixture.options, fixture.ports), /n’a pas été confirmé/);
    assert.equal(uploads, 1);
    assert.equal(fixture.options.recovery.busy, false);
  }
});

test("the source upload preserves its scoped acknowledgement and never repeats an uncertain source import", async () => {
  const fixture = setup(); let uploads = 0;
  const item = { id: sourceId, storage_path: "owned/source.mp4" };
  const upload = async () => { uploads++; return item; };
  assert.deepEqual(await prepareStudioVideoRetouchSource(fixture.options, upload), item);
  assert.deepEqual(await prepareStudioVideoRetouchSource({ ...fixture.options, format: "1_1" }, upload), item);
  assert.equal(uploads, 1);
  const unknown = setup(); let unknownUploads = 0;
  const fail = async () => { unknownUploads++; throw new Error("lost source ACK"); };
  await assert.rejects(prepareStudioVideoRetouchSource(unknown.options, fail), /lost source ACK/);
  await assert.rejects(prepareStudioVideoRetouchSource(unknown.options, fail), /source n’a pas été confirmé/);
  assert.equal(unknownUploads, 1);
  for (const change of [{ actorUserId: "actor-b" }, { accountId: "account-b" }, { sourceIdentity: "other-source" }]) {
    await prepareStudioVideoRetouchSource({ ...fixture.options, ...change }, upload);
  }
  assert.equal(uploads, 4, "a different actor, account or source cannot borrow the original upload acknowledgement");
});

test("actor, account, source and changed retouch inputs cannot borrow another copy's receipt", async () => {
  const fixture = setup(); await persistStudioVideoRetouch(fixture.options, fixture.ports);
  for (const change of [{ actorUserId: "actor-b" }, { accountId: "account-b" }, { sourceIdentity: "other-source" },
    { sourceMediaId: "other-media" }, { sourceName: "other.mov" }, { channel: "facebook" }, { format: "1_1" }, { adaptationMode: "safe_frame" }]) {
    fixture.calls.length = 0;
    assert.equal(await recoverStudioVideoRetouch({ ...fixture.options, ...change }, fixture.ports), null);
    assert.deepEqual(fixture.calls, []);
  }
  for (const change of [{ signature: "new-transform" }, { storagePath: "other/output.mp4" }, { size: 5 }]) {
    fixture.calls.length = 0;
    await assert.rejects(persistStudioVideoRetouch({ ...fixture.options, variants: [{ ...variant, ...change }] }, fixture.ports), /variante préparée a changé/);
    assert.deepEqual(fixture.calls, []);
  }
});

test("switching from unconfirmed format A to saved format B and back verifies A without another upload", async () => {
  const fixture = setup(), otherId = "33333333-3333-4333-8333-333333333333";
  const items = new Map<string, Record<string, unknown>>();
  let uploads = 0, rejectA = true;
  const reads: string[] = [];
  const ports = {
    upload: async (_file: File, input: { metadata: Record<string, unknown> }) => {
      const id = uploads++ === 0 ? outputId : otherId;
      items.set(id, { id, user_id: "account-a", media_type: "video", size_bytes: 4, media_metadata: input.metadata });
      return { id };
    },
    fetch: (async (input: string | URL | Request) => {
      const url = String(input);
      if (!url.startsWith("/api/")) return new Response(new Uint8Array([1, 2, 3, 4]), { headers: { "Content-Type": "video/mp4" } });
      const id = new URL(url, "https://fixture.invalid").searchParams.get("id")!;
      reads.push(id);
      return id === outputId && rejectA ? new Response(null, { status: 503 }) : Response.json({ items: [items.get(id)] });
    }) as typeof fetch,
  };
  await assert.rejects(persistStudioVideoRetouch(fixture.options, ports), /présence exacte/);
  const other = { ...fixture.options, format: "1_1", variants: [{ ...variant, format: "1_1" as const, signature: "square-crop", storagePath: "owned/square.mp4" }] };
  assert.equal((await persistStudioVideoRetouch(other, ports)).id, otherId);
  rejectA = false; reads.length = 0;
  assert.equal((await recoverStudioVideoRetouch(fixture.options, ports))?.id, outputId);
  assert.deepEqual(reads, [outputId]); assert.equal(uploads, 2);
  assert.equal(fixture.options.recovery.attempts.length, 2);
});

test("receipt storage is bounded and rejects a new operation before any side effect without evicting old receipts", async () => {
  const fixture = setup(); await persistStudioVideoRetouch(fixture.options, fixture.ports);
  const first = fixture.options.recovery.attempts[0];
  fixture.options.recovery.attempts = Array.from({ length: 32 }, (_, index) => ({ ...first, scope: { ...first.scope, sourceName: String(index) } }));
  fixture.calls.length = 0;
  await assert.rejects(persistStudioVideoRetouch(fixture.options, fixture.ports), /copies de cette session/);
  assert.equal(fixture.options.recovery.attempts.length, 32);
  assert.deepEqual(fixture.calls, []);
});

test("confirmation never accepts another account, a corrupt copy or altered provenance and never reuploads it", async () => {
  const fixture = setup(), fetch = fixture.ports.fetch;
  await persistStudioVideoRetouch(fixture.options, fixture.ports);
  const valid = await (await fetch(`/api/media-library/items?id=${outputId}`)).json();
  const item = valid.items[0];
  for (const change of [{ user_id: "account-b" }, { user_id: undefined }, { is_active: false }, { size_bytes: 5 },
    { media_type: "image" }, { media_metadata: { ...item.media_metadata, source_media_id: "other-source" } },
    { media_metadata: { ...item.media_metadata, source_name: "other.mov" } },
    { media_metadata: { ...item.media_metadata, channel: "facebook" } },
    { media_metadata: { ...item.media_metadata, transformation_signature: "other" } }]) {
    fixture.calls.length = 0;
    fixture.ports.fetch = async () => Response.json({ items: [{ ...item, ...change }] });
    await assert.rejects(recoverStudioVideoRetouch(fixture.options, fixture.ports), /présence exacte/);
    assert.deepEqual(fixture.calls, []);
    assert.equal(fixture.options.recovery.attempts[0].mediaId, outputId);
  }
});

test("a concurrent helper save cannot start a second upload while the first acknowledgement is pending", async () => {
  const fixture = setup(), upload = fixture.ports.upload;
  let resolve!: (value: { id: string }) => void, uploads = 0;
  fixture.ports.upload = async (file, input) => { uploads++; await upload(file, input); return new Promise(done => { resolve = done; }); };
  const first = persistStudioVideoRetouch(fixture.options, fixture.ports);
  for (let i = 0; i < 30 && !resolve; i++) await Promise.resolve();
  assert.ok(resolve);
  await assert.rejects(persistStudioVideoRetouch(fixture.options, fixture.ports), /déjà en cours/);
  resolve({ id: outputId });
  assert.equal((await first).id, outputId);
  assert.equal(uploads, 1);
});

test("saves the actual generated bytes as a new owned item and verifies its format, preserving the original", async () => {
  const fixture = setup();
  const result = await persistStudioVideoRetouch(fixture.options, fixture.ports);
  assert.equal(result.id, outputId);
  assert.deepEqual(fixture.calls, [variant.publicUrl, "upload", `/api/media-library/items?id=${outputId}`]);
  assert.equal(fixture.options.sourceMediaId, sourceId);
});

for (const change of [{ variants: [] }, { format: "1_1" }, { adaptationMode: "safe_frame" }, { channel: "facebook" }]) {
  test(`rejects absent or mismatching transformed variant: ${JSON.stringify(change)}`, async () => {
    const fixture = setup();
    await assert.rejects(persistStudioVideoRetouch({ ...fixture.options, ...change }, fixture.ports), /Aucune variante/);
    assert.deepEqual(fixture.calls, []);
  });
}

test("does not upload a missing, wrong-sized or non-video output", async () => {
  for (const response of [new Response(null, { status: 404 }), new Response("short", { headers: { "Content-Type": "video/mp4" } }), new Response("1234", { headers: { "Content-Type": "text/html" } })]) {
    const fixture = setup(); fixture.ports.fetch = async () => response;
    await assert.rejects(persistStudioVideoRetouch(fixture.options, fixture.ports));
    assert.deepEqual(fixture.calls, []);
  }
});

test("cannot report save success from an upload without the exact owned read-back", async () => {
  for (const item of [null, { id: outputId, media_type: "image", size_bytes: 4 }, { id: sourceId, media_type: "video", size_bytes: 4 }, { id: outputId, media_type: "video", size_bytes: 4, media_metadata: { format: "1_1" } }]) {
    const fixture = setup(), read = fixture.ports.fetch;
    fixture.ports.fetch = async (url, init) => String(url).startsWith("/api/") ? Response.json({ items: [item].filter(Boolean) }) : read(url, init);
    await assert.rejects(persistStudioVideoRetouch(fixture.options, fixture.ports), /présence exacte/);
  }
});

test("an upload response naming the original is never accepted as a new copy", async () => {
  const fixture = setup(); fixture.ports.upload = async () => ({ id: sourceId });
  await assert.rejects(persistStudioVideoRetouch(fixture.options, fixture.ports), /nouvelle copie/);
  assert.deepEqual(fixture.calls, [variant.publicUrl]);
});

test("the original imported from a local file cannot be accepted as its own retouched copy", async () => {
  const fixture = setup(); fixture.ports.upload = async () => ({ id: sourceId });
  await assert.rejects(persistStudioVideoRetouch({ ...fixture.options, sourceMediaId: undefined, originalMediaId: sourceId }, fixture.ports), /nouvelle copie/);
  assert.deepEqual(fixture.calls, [variant.publicUrl]);
});

for (const stage of ["before", "download", "upload", "readback"]) {
  test(`source/account invalidation at ${stage} prevents a successful continuation`, async () => {
    const fixture = setup(), fetch = fixture.ports.fetch, upload = fixture.ports.upload;
    if (stage === "before") fixture.invalidate();
    fixture.ports.fetch = async (url, init) => {
      const response = await fetch(url, init);
      if (stage === "download" && String(url) === variant.publicUrl || stage === "readback" && String(url).startsWith("/api/")) fixture.invalidate();
      return response;
    };
    fixture.ports.upload = async (file, options) => { const result = await upload(file, options); if (stage === "upload") fixture.invalidate(); return result; };
    await assert.rejects(persistStudioVideoRetouch(fixture.options, fixture.ports), /compte a changé/);
    if (stage === "before" || stage === "download") assert.ok(!fixture.calls.includes("upload"));
    if (stage === "upload") assert.ok(!fixture.calls.some(value => value.startsWith("/api/")));
  });
}

for (const at of ["download", "readback"]) {
  test(`bounds ${at} response bodies and does not retry an uncertain upload`, async context => {
    context.mock.timers.enable({ apis: ["setTimeout"] });
    const fixture = setup(), fetch = fixture.ports.fetch;
    let signal: AbortSignal | undefined;
    fixture.ports.fetch = async (url, init) => {
      if (at === "download" || String(url).startsWith("/api/")) {
        signal = init?.signal as AbortSignal;
        return { ok: true, blob: () => new Promise(() => {}), json: () => new Promise(() => {}) } as Response;
      }
      return fetch(url, init);
    };
    const pending = persistStudioVideoRetouch(fixture.options, fixture.ports);
    for (let i = 0; i < 30 && !signal; i++) await Promise.resolve();
    assert.ok(signal);
    const rejected = assert.rejects(pending, /délai prévu/);
    context.mock.timers.tick(at === "download" ? 120_000 : 15_000);
    await rejected;
    assert.equal(signal.aborted, true);
    assert.equal(fixture.calls.filter(value => value === "upload").length, at === "download" ? 0 : 1);
  });
}
