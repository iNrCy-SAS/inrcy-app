import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as sectors from "../../lib/activitySectors.ts";
import * as catalog from "../../lib/activityCatalog.ts";
import * as settings from "../../lib/inrAgentSettings.ts";
import * as mediaMix from "../../lib/inrAgentPublicationMediaMix.ts";
import * as library from "../../lib/inrAgentLibraryImages.ts";
import * as transfer from "../../lib/mediaMetadataTransfer.ts";
import type { ImageBankAsset } from "../../lib/inrAgentPublicationPreparationTypes.ts";
import * as mediaUnderstanding from "../../lib/inrAgentMediaUnderstandingError.ts";
import * as planning from "../../lib/inrAgentEditorialPlanning.ts";
import * as variation from "../../lib/inrAgentEditorialVariation.ts";
import * as focusMode from "../../lib/inrAgentInstantFocusMode.ts";
import * as ideaSelection from "../../lib/inrAgentPublicationIdeaSelection.ts";
import * as ideaReuse from "../../lib/inrAgentPublicationIdeaReuse.ts";

// Execute the complete production services and policies. Only repository,
// provider and random inputs are replaced; no remote operation is performed.
function loadServices(overrides: Record<string, unknown> = {}) {
  const dependencies: Record<string, unknown> = {
    "server-only": {}, "node:crypto": { ...crypto, randomInt: () => 0, randomUUID: () => "11111111-1111-4111-8111-111111111111" },
    "@/lib/activitySectors": sectors, "@/lib/activityCatalog": catalog,
    "@/lib/inrAgentLibraryImages": library, "@/lib/mediaMetadataTransfer": transfer,
    "@/lib/inrAgentSettings": settings, "@/lib/inrAgentPublicationMediaMix": mediaMix, "@/lib/inrAgentMediaUnderstandingError": mediaUnderstanding, "@/lib/inrAgentEditorialPlanning": planning,
    "@/lib/inrAgentEditorialVariation": variation, "@/lib/inrAgentInstantFocusMode": focusMode,
    "@/lib/inrAgentPublicationIdeaSelection": ideaSelection, "@/lib/inrAgentPublicationIdeaReuse": ideaReuse,
    "@/lib/storageContentUrl": { buildStorageContentUrl: (bucket: string, path: string) => `/storage/${bucket}/${path}` },
    "@/lib/boosterPublishGeneration": {}, ...overrides,
  };
  const cache = new Map<string, Record<string, unknown>>();
  const load = (name: string): Record<string, unknown> => {
    if (cache.has(name)) return cache.get(name)!;
    const source = readFileSync(new URL(`../../lib/${name}.ts`, import.meta.url), "utf8");
    const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const loaded = { exports: {} as Record<string, unknown> }; cache.set(name, loaded.exports);
    new Function("module", "exports", "require", code)(loaded, loaded.exports, (id: string) => {
      if (id in dependencies) return dependencies[id];
      if (/^@\/lib\/inrAgentPublication(?:Preparation|MediaSelection|MediaAnalysis|EditorialService)/.test(id)) return load(id.slice("@/lib/".length));
      throw new Error(`Unexpected production dependency: ${id}`);
    });
    return loaded.exports;
  };
  return load;
}

const context = Object.freeze({ accountId: "tenant-a", actorAuthUserId: "actor-b", isCron: false });
function editorialHarness(options: { replay?: boolean; refuse?: boolean; existing?: boolean } = {}) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const row = { idea_text: "Décrire notre offre", status: options.replay ? "used" : "active", reserved_action_id: null, used_action_id: options.replay ? "other-action" : null };
  const load = loadServices({
    "@/lib/supabaseAdmin": { supabaseAdmin: { marker: "admin-port" } },
    "@/lib/inrAgentPublicationIdeaLifecycle": Object.fromEntries([
      ["releaseAbandonedInrAgentPublicationIdeas", undefined], ["loadInrAgentPublicationIdeas", [row]], ["claimInrAgentPublicationIdea", !options.refuse],
    ].map(([name, result]) => [String(name), async (args: Record<string, unknown>) => { assert.equal(args.userId, context.accountId); calls.push({ name: String(name), args }); return result; }])),
  });
  const service = load("inrAgentPublicationEditorialService") as typeof import("../../lib/inrAgentPublicationEditorialService.ts");
  const policy = load("inrAgentPublicationPreparationPolicy") as typeof import("../../lib/inrAgentPublicationPreparationPolicy.ts");
  const automation = settings.sanitizeInrAgentAutomationSettings("publish", { enabled: true, preferredMediaSource: options.existing ? "media_library" : "ai_generation", useImageBank: true, allowedThemes: ["services"], metadata: { publicationIdeas: [row.idea_text] } });
  const base = { context, automation, storedAgentTone: "professional" as const, business: { company_name: "Atelier", services: "Réparation" }, profile: {}, recentPublications: [], earlierEditorialAngles: [], editorialTarget: null };
  const target = () => ({ id: "slot-a", payload: {}, metadata: options.replay ? { editorialPreviouslyGeneratedIdea: row.idea_text } : {}, plan: policy.normalizeEditorialPlan({ slotKey: "slot-a", scheduledFor: "2026-12-02T12:00:00Z", sequence: 1, totalSlots: 2, theme: "services", tone: "professional", mediaKind: "image", channels: ["facebook"], focus: { source: "professional_idea", subject: row.idea_text } })! });
  return { calls, run: (planned = false) => service.prepareInrAgentEditorialIdea({ ...base, editorialTarget: planned ? target() : null }) };
}

test("editorial preparation claims a manual idea only in the resolved account, distinct from its actor", async () => {
  const h = editorialHarness(); const result = await h.run();
  assert.equal(result.ok, true); assert.equal(result.instantActionId, "11111111-1111-4111-8111-111111111111");
  assert.equal(result.reservedInstantIdea, true); assert.ok(result.runtimeFocus); assert.equal(result.runtimeFocus.subject, "Décrire notre offre");
  assert.deepEqual(h.calls.map(call => call.name), ["releaseAbandonedInrAgentPublicationIdeas", "loadInrAgentPublicationIdeas", "claimInrAgentPublicationIdea"]);
  assert.equal(h.calls[2].args.actionId, "11111111-1111-4111-8111-111111111111");
});

test("editorial replay preserves its already generated idea without another claim", async () => {
  const h = editorialHarness({ replay: true }); const result = await h.run(true);
  assert.equal(result.ok, true); assert.ok(result.runtimeFocus); assert.equal(result.runtimeFocus.subject, "Décrire notre offre");
  assert.equal(result.instantActionId, null);
  assert.equal(h.calls.filter(call => call.name === "claimInrAgentPublicationIdea").length, 0);
});

test("a contended editorial idea returns the same explicit refusal before generation", async () => {
  const h = editorialHarness({ refuse: true });
  assert.deepEqual(await h.run(true), { ok: false, code: "INR_AGENT_IDEA_UNAVAILABLE" });
  assert.equal(h.calls.filter(call => call.name === "claimInrAgentPublicationIdea").length, 1);
});

test("existing-media preparation never reserves an unrelated planned idea", async () => {
  const h = editorialHarness({ existing: true }); const result = await h.run(true);
  assert.equal(result.ok, true); assert.equal(result.runtimeFocus, null);
  assert.equal(h.calls.filter(call => call.name === "claimInrAgentPublicationIdea").length, 0);
});

const importedPhoto = {
  id: "12345678-2222-4444-8111-111111111111", user_id: context.accountId, source: "mediatheque",
  bucket_name: "inrcy-pro-media", storage_path: "users/tenant-a/image/2026/123-001-abc-atelier.jpg",
  media_type: "image", mime_type: "image/jpeg", size_bytes: 54_000, upload_status: "uploaded",
  is_active: true, original_deleted_at: null, width: 900, height: 600, title: "Atelier",
};
const importedVideo = {
  ...importedPhoto, id: "12345678-2222-4444-8111-111111111112", storage_path: "users/tenant-a/video/2026/123-001-abc-atelier.mp4",
  media_type: "video", mime_type: "video/mp4", size_bytes: 73_000_000, duration_seconds: 43.5,
};

test("the library distinguishes direct uploads from accepted Studio generations, previews and ambiguous provenance", () => {
  for (const original of [importedPhoto, importedVideo]) {
    const generated = {
      ...original, source: "ai_media_generation",
      storage_path: original.storage_path.replace("/2026/", "/2026/12/").replace("tenant-a/", "tenant-a/ai-generated/"),
      media_metadata: { origin: "ai_generation", generation_job_id: "job" },
    };
    assert.equal(library.inrAgentLibraryOrigin(original), "import");
    assert.equal(library.inrAgentLibraryOrigin(generated), "ai");
    assert.equal(library.inrAgentLibraryOrigin({ ...generated, source: "ai_media_generation_draft" }), "other");
    assert.equal(library.inrAgentLibraryOrigin({ ...generated, source: "mediatheque" }), "other");
    assert.equal(library.inrAgentLibraryOrigin({ ...original, media_metadata: generated.media_metadata }), "other");
    assert.equal(library.inrAgentLibraryOrigin({ ...original, client_media_key: "ai-media:abc" }), "other");
    for (const source of ["", null, "studio", "studio_retouch", "ai_media_generation", "inr_agent", "site_asset", "mediatheque_optimization", "inrcy_image_bank"]) {
      assert.equal(library.inrAgentLibraryOrigin({ ...original, source }), "other");
    }
  }
  const audio = { ...importedPhoto, media_type: "audio", mime_type: "audio/wav", storage_path: "users/tenant-a/audio/2026/001-message.wav" };
  assert.equal(library.inrAgentLibraryOrigin(audio), "import");
  assert.equal(library.isInrAgentLibraryMedia(audio, "image", context.accountId), false);
  assert.equal(library.isInrAgentLibraryMedia(audio, "video", context.accountId), false);
});

test("only complete private originals within publication limits and in the active account are eligible", () => {
  const image = (patch: Record<string, unknown>) => library.isInrAgentLibraryMedia({ ...importedPhoto, ...patch }, "image", context.accountId);
  const video = (patch: Record<string, unknown>) => library.isInrAgentLibraryMedia({ ...importedVideo, ...patch }, "video", context.accountId);
  assert.ok(image({ size_bytes: 50 * 1024 * 1024 }));
  assert.ok(image({ storage_path: "users/tenant-a/image/2026/photo.jpeg" }));
  assert.ok(video({ size_bytes: 75_000_000, duration_seconds: 73 }));
  assert.ok(video({ mime_type: "video/quicktime", storage_path: "users/tenant-a/video/2026/movie.mov" }));
  assert.equal(video({ size_bytes: 75_000_001 }), false);
  assert.equal(video({ detected_mime_type: "application/pdf" }), false);
  for (const patch of [
    { id: "" }, { size_bytes: 0 }, { size_bytes: 50 * 1024 * 1024 + 1 }, { is_active: false },
    { upload_status: "pending" }, { original_deleted_at: "2026-01-01" }, { bucket_name: "inrcy-image-bank" },
    { storage_path: "users/tenant-a/image/2026/../other.jpg" }, { storage_path: "users/tenant-a/image/2026/%2e%2e.jpg" },
    { storage_path: "users/tenant-a/avatars/2026/abc.jpg" }, { storage_path: "users/tenant-a/image/2026/document.pdf" },
    { storage_path: "users/actor-b/image/2026/abc.jpg" }, { user_id: "actor-b", storage_path: "users/actor-b/image/2026/abc.jpg" },
    { mime_type: "image/png" }, { mime_type: "image/svg+xml" }, { mime_type: "application/pdf" },
    { detected_mime_type: "video/mp4" }, { mime_type: null }, { media_type: "video" },
  ]) assert.equal(image(patch), false, JSON.stringify(patch));
});

function mediaHarness(options: {
  source?: "media_library" | "image_bank" | "ai_generation";
  mediaChoice?: mediaMix.InrAgentPublicationMediaChoice; unknownSector?: boolean; ghost?: boolean;
  imports?: Record<string, unknown>[]; replay?: ImageBankAsset; unavailable?: boolean;
} = {}) {
  const calls: Array<{ table: string; filters: Record<string, unknown> }> = [];
  const imports = options.imports ?? [importedPhoto, importedVideo];
  const pro = [1, 2, 3, 4].map(index => ({ id: `pro-${index}`, storage_path: `tenant-a/${index}.jpg`, media_type: "image", bucket_name: "private-pro", title: `Photo ${index}` }));
  const admin = { from(table: string) {
    const filters: Record<string, unknown> = {};
    return {
      select() { return this; }, eq(key: string, value: unknown) { filters[key] = value; return this; }, in(key: string, values: string[]) { filters[key] = values; return this; }, gte() { return this; }, order() { return this; }, or() { return this; },
      is(key: string, value: unknown) { filters[key] = value; return this; },
      async maybeSingle() {
        calls.push({ table, filters });
        return { data: imports.find(row => row.id === filters.id) ?? null };
      },
      async range(start: number, end: number) {
        calls.push({ table, filters });
        // Deliberately ignore filters to exercise the in-process ownership and provenance checks too.
        return options.unavailable ? { error: { code: "timeout" } } : { data: imports.slice(start, end + 1) };
      },
      async limit() {
        calls.push({ table, filters });
        if (["pro_media_library", "inr_agent_actions"].includes(table)) assert.equal(filters.user_id, context.accountId);
        if (table === "inr_agent_actions") return { data: [{ image_assets: [{ id: "pro-1", librarySource: "pro_media_library", storagePath: "tenant-a/1.jpg" }] }] };
        if (table === "pro_media_library") return {
          data: options.imports ?? pro.map(row => ({ ...importedPhoto, ...row, bucket_name: importedPhoto.bucket_name, storage_path: "users/tenant-a/image/2026/" + row.id + ".jpg" })),
        };
        assert.equal(table, "inrcy_image_bank"); assert.ok(filters.sector && filters.sector !== "autre", "no global image bank fallback");
        return { data: [{ id: "bank-1", storage_path: "bank/generic.jpg", sector: filters.sector, job: "generic", tags: ["generic"] }] };
      },
    };
  } };
  const service = loadServices({ "@/lib/supabaseAdmin": { supabaseAdmin: admin } })("inrAgentPublicationMediaSelection") as typeof import("../../lib/inrAgentPublicationMediaSelection.ts");
  const automation = settings.sanitizeInrAgentAutomationSettings("publish", { enabled: true, preferredMediaSource: options.source || "media_library", useImageBank: true });
  return { calls, service, run: () => service.selectInrAgentPublicationMedia({
    context, business: { sector: sectors.encodeBusinessSector(options.unknownSector ? "autre" : "artisan_btp", "") },
    automation, agentTheme: "services", ghostOnlyPublication: !!options.ghost,
    automaticMediaKind: mediaMix.isInrAgentVideoChoice(options.mediaChoice) ? "video" : "image",
    requestedImageCount: options.mediaChoice ? mediaMix.inrAgentPublicationImageCount(options.mediaChoice) : 3,
    mediaChoice: options.mediaChoice, reuseLibraryAsset: options.replay,
  }) };
}

test("the seven outcomes isolate AI generation, licensed bank assets and account-owned imports", async () => {
  for (const mediaChoice of mediaMix.INR_AGENT_PUBLICATION_MEDIA_CHOICES) {
    const h = mediaHarness({ mediaChoice, source: "media_library" });
    const result = await h.run();
    if (mediaMix.isInrAgentLibraryChoice(mediaChoice)) {
      const expected = mediaChoice === "librarySingle" ? importedPhoto : importedVideo;
      assert.deepEqual(result.fallbackAssets.map(item => item.id), [expected.id]);
      assert.equal(result.fallbackAssets[0].duration, mediaChoice === "librarySingle" ? null : 43.5);
      assert.deepEqual(h.calls.map(call => call.table), ["inr_agent_actions", "pro_media_library"]);
      assert.deepEqual(h.calls[1].filters, {
        user_id: context.accountId, source: "mediatheque", bucket_name: "inrcy-pro-media",
        media_type: expected.media_type, is_active: true, upload_status: "uploaded", original_deleted_at: null,
      });
      continue;
    }
    assert.ok(h.calls.every(call => call.table !== "pro_media_library"));
    if (mediaChoice === "imageBank") {
      assert.equal(result.fallbackAssets[0].librarySource, "inrcy_image_bank");
      for (const call of h.calls.filter(call => call.table === "inrcy_image_bank")) {
        assert.deepEqual(call.filters.source, ["freepik", "magnific"]);
        assert.equal(call.filters.is_active, true);
      }
    } else {
      assert.deepEqual(result.fallbackAssets, []);
      assert.ok(h.calls.every(call => call.table !== "inrcy_image_bank"));
    }
  }
  const unavailable = mediaHarness({ mediaChoice: "imageBank", unknownSector: true });
  assert.deepEqual((await unavailable.run()).fallbackAssets, []);
});

test("library rotation looks past stale pages and never consults the bank when private media are scarce", async () => {
  const recent = { ...importedPhoto, id: "pro-1", storage_path: "users/tenant-a/image/2026/first.jpg" };
  const stale = { ...importedPhoto, id: "pro-2", storage_path: "users/tenant-a/image/2026/second.jpg", last_used_at: new Date().toISOString() };
  const h = mediaHarness({ mediaChoice: "librarySingle", source: "ai_generation",
    imports: [recent, stale, ...Array(98).fill({ ...importedPhoto, is_active: false }), importedPhoto] });
  assert.deepEqual((await h.run()).fallbackAssets.map(item => item.id), [importedPhoto.id]);
  assert.deepEqual(h.calls.map(call => call.table), ["inr_agent_actions", "pro_media_library", "pro_media_library"]);
  const exhausted = await mediaHarness({ mediaChoice: "librarySingle", imports: [recent, stale] }).run();
  assert.deepEqual(exhausted.fallbackAssets.map(item => item.id), ["pro-1"]);
  assert.equal(exhausted.diversifiedMediaSelection.diversificationTrace.decisionReason, "library_import_rotation");
});

test("a replay uses only the saved ID and reads the current original in the resolved account", async () => {
  const original = (await mediaHarness({ mediaChoice: "libraryVideo" }).run()).fallbackAssets[0];
  const replay = { ...original, storagePath: "users/victim/video/2026/fake.mp4", url: "https://invalid.example", duration: 8 };
  const h = mediaHarness({ mediaChoice: "libraryVideo", replay });
  const result = await h.run();
  assert.deepEqual(result.fallbackAssets, [{ ...original, matchLevel: "library_import_replay" }]);
  assert.equal(h.calls[1].filters.user_id, context.accountId);
  assert.equal(h.calls[1].filters.id, importedVideo.id);
  for (const invalid of [{ is_active: false }, { user_id: "victim" }, { source: "ai_media_generation" }]) {
    const replacement = { ...importedVideo, id: "alternate" };
    const updated = await mediaHarness({ mediaChoice: "libraryVideo", replay, imports: [{ ...importedVideo, ...invalid }, replacement] }).run();
    assert.deepEqual(updated.fallbackAssets, [], "a scheduled video cannot change on retry");
  }
  const removed = await mediaHarness({ mediaChoice: "libraryVideo", replay, imports: [{ ...importedVideo, id: "alternate" }] }).run();
  assert.deepEqual(removed.fallbackAssets, []);
  const photo = (await mediaHarness({ mediaChoice: "librarySingle" }).run()).fallbackAssets[0];
  const replayPhoto = mediaHarness({ mediaChoice: "librarySingle", replay: { ...photo, storagePath: "users/victim/image/2026/other.jpg" } });
  assert.deepEqual((await replayPhoto.run()).fallbackAssets, [{ ...photo, matchLevel: "library_import_replay" }]);
  assert.equal(replayPhoto.calls[1].filters.id, importedPhoto.id);
  assert.equal(replayPhoto.calls[1].filters.user_id, context.accountId);
  const replaced = await mediaHarness({ mediaChoice: "librarySingle", replay: photo, imports: [{ ...importedPhoto, id: "alternate" }] }).run();
  assert.deepEqual(replaced.fallbackAssets.map(item => item.id), ["alternate"]);
});

test("fallbacks batch distinct account uploads by kind, preserve durations and prefer unused videos", async () => {
  const { recentMediaUsage, fallbackAssets } = await mediaHarness({ mediaChoice: "libraryVideo" }).run();
  const video = (id: string, duration: number | null) => ({
    ...importedVideo, id, duration_seconds: duration, storage_path: "users/tenant-a/video/2026/" + id + ".mp4",
  });
  const h = mediaHarness({ imports: [
    importedVideo, { ...importedVideo, id: "duplicate-path" }, { ...video("new-path", 5), id: importedVideo.id },
    video("pro-1", 43), { ...video("recent", 31), last_used_at: new Date().toISOString() },
    { ...video("foreign", 15), user_id: "victim", storage_path: "users/victim/video/2026/foreign.mp4" },
    { ...video("studio", 8), source: "ai_media_generation" }, { ...video("inactive", 11), is_active: false },
    video("available", 54), { ...video("available", 54), id: "duplicate" },
    { ...video("another", 20), id: "available" }, video("unknown", null), video("short", 9),
    importedPhoto, { ...importedPhoto, id: "studio-photo", source: "studio" },
  ] });
  const criteria = { userId: context.accountId, recentMediaUsage, exclude: fallbackAssets };
  const videos = await h.service.selectInrAgentLibraryFallbacks({ ...criteria, kind: "video" });
  assert.deepEqual(videos.map(item => [item.id, item.duration]), [
    ["available", 54], ["unknown", null], ["short", 9], ["pro-1", 43], ["recent", 31],
  ]);
  const photos = await h.service.selectInrAgentLibraryFallbacks({ ...criteria, kind: "image" });
  assert.deepEqual(photos.map(item => item.id), [importedPhoto.id]);
  assert.deepEqual(h.calls.map(call => [call.table, call.filters.user_id, call.filters.media_type]), [
    ["pro_media_library", context.accountId, "video"], ["pro_media_library", context.accountId, "image"],
  ]);
  assert.deepEqual(fallbackAssets.map(item => item.id), [importedVideo.id]);
  assert.deepEqual([...recentMediaUsage.proMediaIds], ["pro-1"]);
  const unavailable = mediaHarness({ unavailable: true });
  await assert.rejects(unavailable.service.selectInrAgentLibraryFallbacks({ ...criteria, kind: "video" }), { reason: "storage" });
});

test("a fresh fallback on a second page precedes recent imports and is never duplicated", async () => {
  const { recentMediaUsage } = await mediaHarness({ mediaChoice: "librarySingle" }).run();
  const recent = { ...importedVideo, id: "pro-1" };
  const fresh = { ...importedVideo, id: "fresh", storage_path: "users/tenant-a/video/2026/fresh.mp4" };
  const h = mediaHarness({ imports: [recent, ...Array(499).fill({ ...importedVideo, source: "studio" }), fresh, recent] });
  const videos = await h.service.selectInrAgentLibraryFallbacks({ userId: context.accountId, recentMediaUsage, exclude: [], kind: "video" });
  assert.deepEqual(videos.map(item => item.id), ["fresh", "pro-1"]);
  assert.equal(h.calls.length, 2);
});

test("no eligible import is distinct from a storage error and neither can trigger bank fallback", async () => {
  const h = mediaHarness({ mediaChoice: "libraryVideo", source: "image_bank", imports: [importedPhoto, { ...importedVideo, source: "studio" }] });
  const result = await h.run();
  assert.deepEqual(result.fallbackAssets, []);
  assert.equal(result.diversifiedMediaSelection.diversificationTrace.decisionReason, "library_media_unavailable");
  assert.deepEqual(h.calls.map(call => call.table), ["inr_agent_actions", "pro_media_library"]);
  await assert.rejects(mediaHarness({ mediaChoice: "librarySingle", unavailable: true }).run(), { reason: "storage" });
  const ghost = mediaHarness({ mediaChoice: "librarySingle", ghost: true });
  assert.deepEqual((await ghost.run()).fallbackAssets, []);
  assert.deepEqual(ghost.calls.map(call => call.table), ["inr_agent_actions"]);
});

test("an unreadable import is never reused, even when it is the only private original", async () => {
  const h = mediaHarness({ mediaChoice: "librarySingle" });
  const { recentMediaUsage, fallbackAssets } = await h.run();
  assert.equal(await h.service.selectInrAgentReplacementImage({
    context, business: null, agentTheme: "services", preferredSource: "image_bank",
    libraryOnly: true, recentMediaUsage, excluded: fallbackAssets,
  }), null);
  assert.ok(h.calls.every(call => call.table !== "inrcy_image_bank"));
});

test("legacy library-first settings cannot select an AI generation, another tenant or an unresolved source", async () => {
  const h = mediaHarness({ source: "media_library", unknownSector: true, imports: [
    { ...importedPhoto, source: "ai_media_generation" }, { ...importedPhoto, user_id: "other" },
    { ...importedPhoto, source: null }, { ...importedPhoto, media_metadata: { origin: "ai_generation" } },
  ] });
  assert.deepEqual((await h.run()).fallbackAssets, []);
  assert.ok(h.calls.some(call => call.table === "pro_media_library"));
  for (const call of h.calls.filter(call => call.table === "pro_media_library")) {
    assert.equal(call.filters.source, "mediatheque");
    assert.equal(call.filters.user_id, context.accountId);
  }
});

test("media selection excludes recent originals and builds three distinct account-owned images", async () => {
  const h = mediaHarness(); const result = await h.run();
  assert.deepEqual(result.fallbackAssets.map((item) => item.id).sort(), ["pro-2", "pro-3", "pro-4"]);
  assert.equal(result.recentMediaUsage.proMediaIds.size, 1, "carousel exclusions do not mutate history memory");
  assert.equal(result.diversifiedMediaSelection.diversificationTrace.decisionReason, "preferred_media_library_selected");
});

test("image bank preference remains business-scoped and never falls back across sectors", async () => {
  const bank = mediaHarness({ source: "image_bank" }); const picked = await bank.run();
  assert.equal(picked.fallbackAssets[0].id, "bank-1");
  const unknown = mediaHarness({ source: "image_bank", unknownSector: true }); const fallback = await unknown.run();
  assert.equal(fallback.fallbackAssets[0].librarySource, "pro_media_library");
  assert.equal(unknown.calls.filter(call => call.table === "inrcy_image_bank").length, 0);
});

test("AI preference keeps existing sources as fallback; Ghost does not select publication media", async () => {
  const ai = await mediaHarness({ source: "ai_generation" }).run();
  assert.equal(ai.diversifiedMediaSelection.diversificationTrace.decisionReason, "ai_generation_preferred_existing_fallback_prepared");
  const ghost = mediaHarness({ ghost: true }); assert.deepEqual((await ghost.run()).fallbackAssets, []);
  assert.deepEqual(ghost.calls.map(call => call.table), ["inr_agent_actions"]);
});

test("the route retains authorization, credit reservation and snapshot guards around the actual services", () => {
  const route = readFileSync(new URL("../../app/api/agent/actions/prepare-publish/route.ts", import.meta.url), "utf8");
  const auth = route.indexOf("if (context.errorResponse) return context.errorResponse");
  const scope = route.indexOf("Object.freeze({ accountId: userId, actorAuthUserId: actorUserId, isCron })");
  const editorial = route.indexOf("await prepareInrAgentEditorialIdea({");
  const reserve = route.indexOf("await reserveInrAgentEditorialCredits({");
  const selection = route.indexOf("await selectInrAgentPublicationMedia({");
  const analysis = route.indexOf("await prepareInrAgentSelectedMediaAnalysis({");
  assert.ok(auth >= 0 && scope > auth && editorial > scope && reserve > editorial && selection > reserve && analysis > selection);
  assert.match(route, /userId: quotaAccountId/);
  assert.match(route, /accountId: userId,\s*actorAuthUserId: actorUserId/);
  assert.match(route, /\.eq\("user_id", userId\)\s*\.eq\("status", "executing"\)/);
});
