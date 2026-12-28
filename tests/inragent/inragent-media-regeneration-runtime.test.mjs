import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { buildInrAgentMediaFormatPlan, bindInrAgentMediaFormatVariants } from "../../lib/inrAgentMediaFormats.ts";
import { getPublicationMaxImageCountForChannel } from "../../lib/mediaRules.ts";

const source = readFileSync(new URL("../../app/api/agent/actions/regenerate-channel/route.ts", import.meta.url), "utf8");
const parsed = ts.createSourceFile("route.ts", source, ts.ScriptTarget.Latest, true);
const names = ["currentPublicationImageCount", "regeneratedMediaIdea", "generatedItemToAgentMedia", "setChannelsValue"];
const helpers = parsed.statements.filter((node) => ts.isFunctionDeclaration(node) && names.includes(node.name?.text)).map((node) => node.getText(parsed)).join("\n");
assert.equal(names.filter((name) => helpers.includes(`function ${name}(`)).length, names.length);
const body = source.slice(source.indexOf("  const mediaTargetChannels"), source.lastIndexOf("}"));
const compiled = ts.transpileModule(`
${helpers}
return async function run(action, requestedScope = "publication", selectedChannel = "facebook", channels = ["facebook", "instagram"], recoveryToken) {
  const recovering = recoveryToken !== undefined, body = { recoveryToken };
  const payload = action.payload, nested = asRecord(payload.publishPayload) || {};
  const postByChannel = payload.postByChannel || nested.postByChannel || {};
  const channel = selectedChannel, actionChannels = channels;
  const actionId = action.id, activeUserId = "active-account", authUserId = "signed-in-user", theme = "conseils";
  const supabase = {};
  ${body}
};`, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;

const image = (id) => ({ id, kind: "image", media_type: "image", storagePath: `images/${id}`, url: `https://media.test/${id}` });
function action(images = [image("old-1"), image("old-2"), image("old-3")]) {
  return { id: "action-1", updatedAt: "2026-09-30T10:00:00Z", summary: "Conseil local vérifié", previewText: "Texte original", imageAssets: images,
    payload: { idea: "Expliquer les étapes d’un projet", images, mediaAssets: images,
      postByChannel: { facebook: { content: "Texte Facebook" }, instagram: { content: "Texte Instagram" } },
      imagesByChannel: { facebook: images, instagram: images }, mediaModeByChannel: { facebook: "images", instagram: "images" },
      scheduledFor: "2026-10-08T09:00:00Z" } };
}

function harness({ failAt = 0, saveStatus = 0, duplicate = false, wrongKind = false, wrongDuration = false, studioPreferences = null, imageFallback = false, missingFallbackMarker = false, contentRejected = false, recovered = null } = {}) {
  const calls = [], writes = [];
  const dependencies = {
    createInrAgentMediaRecovery: (scope, byFormat) => {
      assert.equal(scope.accountId, "active-account");
      assert.equal(scope.actorUserId, "signed-in-user");
      assert.ok(Object.values(byFormat).flat().length);
      return "recovery-receipt";
    },
    readInrAgentMediaRecovery: async (scope, token) => scope.actionId === "action-1" && token === "recovery-receipt" ? recovered : null,
    buildInrAgentMediaFormatPlan, bindInrAgentMediaFormatVariants,
    createHash,
    asRecord: (value) => value && typeof value === "object" && !Array.isArray(value) ? value : null,
    cleanText: (value, limit = 500) => String(value || "").trim().slice(0, limit),
    cleanPublishMedia: (value) => value && typeof value === "object" && (value.url || value.storagePath)
      ? { ...value, kind: value.kind || value.mediaType || value.media_type, duration: value.duration || value.duration_seconds } : null,
    readPublishChannelValue: (map, channel) => map[channel],
    readPublishPost: (map, channel) => map[channel] || {},
    readInrAgentThreadsPublicationSettings: () => ({ mode: "classic" }),
    INR_AGENT_IMAGES_PER_PUBLICATION: 1,
    INR_MEDIA_PUBLICATION_MAX_IMAGE_COUNT: 5,
    getPublicationMaxImageCountForChannel,
    NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200 }) },
    supabaseAdmin: {},
    isAdminUserForAi: async () => false,
    loadInrAgentStudioMediaPreferences: async () => studioPreferences,
    buildMediaLibraryContentUrl: (id) => `https://media.test/${id}`,
    buildPublishMediaReadiness: (channel, media) => ({ ready: Boolean(media) && (channel !== "youtube_shorts" || media.kind === "video") }),
    buildPublishMediaAdaptation: () => ({}),
    generateInrAgentMedia: async (args) => {
      calls.push(args);
      if (calls.length === failAt) return { item: null, kind: args.kind, outcome: "quota_reached" };
      if (contentRejected) return { item: null, kind: args.kind, outcome: "content_rejected", errorCode: "AI_MEDIA_CONTENT_POLICY_REJECTED" };
      const actualKind = imageFallback && args.kind === "video" ? "image" : args.kind;
      const actualFormat = imageFallback && args.kind === "video" ? args.imageFallbackFormat || args.outputFormat : args.outputFormat;
      return { outcome: "generated", kind: actualKind,
        ...(imageFallback && args.kind === "video" && !missingFallbackMarker ? { fallback: { fromKind: "video", reasonCode: "INR_AGENT_VIDEO_TECHNICAL_FAILURE", outputFormat: actualFormat } } : {}), item: {
        id: duplicate ? "same" : `new-${calls.length}`, bucket_name: "media", storage_path: `new/${calls.length}`,
        media_type: wrongKind ? "video" : actualKind,
        width: actualFormat === "story" ? 360 : 480,
        height: actualFormat === "story" ? 640 : 600,
        duration_seconds: wrongDuration ? 24 : args.videoDurationSeconds || 16,
      } };
    },
    persistAction: async (args) => {
      writes.push(args);
      if (saveStatus) throw Object.assign(new Error("save failed"), { status: saveStatus });
      return args;
    },
  };
  const run = new Function(...Object.keys(dependencies), compiled)(...Object.values(dependencies));
  return { run, calls, writes };
}

test("régénérer un carrousel crée trois parties différentes et remplace tous les canaux ensemble", async () => {
  const h = harness(), original = action();
  const response = await h.run(original);
  assert.equal(response.status, 200);
  assert.equal(h.calls.length, 3);
  assert.equal(new Set(h.calls.map((call) => call.idea)).size, 3);
  assert.equal(new Set(h.calls.map((call) => call.generationRequestId)).size, 3);
  assert.ok(h.calls.every((call) => call.accountId === "active-account" && call.kind === "image"));
  assert.equal(h.writes.length, 1);
  const saved = h.writes[0];
  assert.equal(saved.imageAssets.length, 3);
  assert.equal(saved.payload.imagesByChannel.facebook.length, 3);
  assert.deepEqual(saved.payload.imagesByChannel.facebook, saved.payload.imagesByChannel.instagram);
  assert.equal(saved.payload.postByChannel.facebook.content, "Texte Facebook");
  assert.equal(saved.previewText, original.previewText);
  assert.equal(saved.payload.scheduledFor, original.payload.scheduledFor);
  assert.equal(original.imageAssets[0].id, "old-1");
});

test("un conflit après génération conserve les médias sans réécriture ni nouvelle génération", async () => {
  for (const saveStatus of [409, 500]) {
    const h = harness({ saveStatus }), original = action(), snapshot = structuredClone(original);
    const result = await h.run(original);
    assert.equal(result.status, saveStatus === 409 ? 409 : 503);
    assert.equal(result.body.code, saveStatus === 409 ? "media_revision_conflict" : undefined);
    assert.equal(result.body.recoveryToken, saveStatus === 409 ? "recovery-receipt" : undefined);
    assert.equal(h.calls.length, 3);
    assert.equal(h.writes.length, 1);
    assert.deepEqual(original, snapshot);
  }
});

test("la reprise restaure fil et Story sans génération ni écrasement du texte modifié", async () => {
  const original = Object.assign(videoAction(), { status: "pending_validation", executionPolicy: "manual_validation" });
  original.payload.postByChannel.facebook.content = "Texte révisé";
  const channels = ["facebook", "instagram", "tiktok", "youtube_shorts"];
  const row = (id, width, height) => ({ id, width, height, bucket_name: "media", storage_path: "saved/" + id, media_type: "image" });
  const recovered = { portrait: [row("portrait", 480, 600)], story: [row("story", 360, 640)] };
  const h = harness({ recovered });
  const result = await h.run(original, "publication", "facebook", channels, "recovery-receipt");
  assert.equal(result.status, 200);
  assert.equal(h.calls.length, 0);
  assert.equal(h.writes.length, 1);
  const saved = h.writes[0].payload;
  assert.equal(saved.postByChannel.facebook.content, "Texte révisé");
  assert.equal(saved.imagesByChannel.instagram[0].id, "portrait");
  assert.equal(saved.imagesByChannel.tiktok[0].id, "story");
  assert.equal(saved.videoByChannel.youtube_shorts.id, "old-video");
  for (const [status, token, items] of [
    ["scheduled", "recovery-receipt", recovered], ["validated", "recovery-receipt", recovered],
    ["pending_validation", "expired", recovered], ["pending_validation", "recovery-receipt", null],
    ["pending_validation", "recovery-receipt", { portrait: recovered.portrait }],
  ]) {
    const invalid = harness({ recovered: items });
    const rejected = await invalid.run({ ...original, status }, "publication", "facebook", channels, token);
    assert.notEqual(rejected.status, 200);
    assert.deepEqual(invalid.calls, []);
    assert.deepEqual(invalid.writes, []);
  }
});

test("une régénération ciblée conserve les cinq médias du canal voisin et respecte le plafond local", async () => {
  const originals = Array.from({ length: 5 }, (_, i) => image("original-" + i));
  for (const [channel, count] of [["instagram",5],["x",4],["gmb",1]]) {
    const original = action(originals);
    original.payload.imagesByChannel[channel] = originals;
    original.payload.mediaModeByChannel[channel] = "images";
    const h = harness();
    const response = await h.run(original, "channel", channel, ["facebook", channel]);
    assert.equal(response.status, 200);
    assert.equal(h.calls.length, count);
    const saved = h.writes[0].payload;
    assert.equal(saved.imagesByChannel[channel].length, count);
    assert.deepEqual(saved.imagesByChannel.facebook, originals);
  }
});

test("quota ou série incomplète conservent les originaux et les identifiants de reprise", async () => {
  for (const failAt of [1, 2, 3]) {
    const h = harness({ failAt }), original = action();
    const snapshot = structuredClone(original);
    const response = await h.run(original);
    assert.equal(response.status, 429);
    assert.equal(h.calls.length, failAt);
    assert.equal(h.writes.length, 0);
    assert.deepEqual(original, snapshot);
    const retry = harness();
    await retry.run(original);
    assert.deepEqual(retry.calls.slice(0, failAt).map((call) => call.generationRequestId), h.calls.map((call) => call.generationRequestId));
    assert.deepEqual(retry.calls.slice(0, failAt).map((call) => call.variantSeed), h.calls.map((call) => call.variantSeed));
  }
  for (const options of [{ duplicate: true }, { wrongKind: true }]) {
    const h = harness(options);
    assert.equal((await h.run(action())).status, 503);
    assert.equal(h.writes.length, 0);
  }
});

test("une nouvelle régénération après remplacement utilise une nouvelle révision sans réduire la série", async () => {
  const original = action(), first = harness(), next = harness();
  await first.run(original);
  await next.run({ ...original, updatedAt: "2026-09-30T10:05:00Z" });
  assert.equal(first.calls.length, 3);
  assert.equal(next.calls.length, 3);
  assert.notEqual(first.calls[0].generationRequestId, next.calls[0].generationRequestId);
  const single = harness();
  await single.run(action([image("single")]));
  assert.equal(single.calls.length, 1);
  const excessive = harness();
  assert.equal((await excessive.run(action(Array.from({ length: 6 }, (_, index) => image(String(index)))))).status, 409);
  assert.equal(excessive.calls.length, 0);
});

test("un changement Studio après échec partiel crée une nouvelle intention, une reprise identique conserve les clés", async () => {
  const original = action();
  const studioPreferences = { blocks: { 3: { saved: true, defaults: { visualStyle: "premium", creativity: "balanced" } } } };
  const first = harness({ failAt: 2, studioPreferences });
  assert.equal((await first.run(original)).status, 429);
  assert.equal(first.writes.length, 0);

  const retry = harness({ studioPreferences: structuredClone(studioPreferences) });
  assert.equal((await retry.run(original)).status, 200);
  for (let index = 0; index < first.calls.length; index += 1) {
    assert.equal(retry.calls[index].generationRequestId, first.calls[index].generationRequestId);
    assert.equal(retry.calls[index].variantSeed, first.calls[index].variantSeed);
  }

  const changedPreferences = structuredClone(studioPreferences);
  changedPreferences.blocks[3].defaults.visualStyle = "editorial";
  const changed = harness({ studioPreferences: changedPreferences });
  assert.equal((await changed.run(original)).status, 200);
  assert.equal(changed.calls.length, 3);
  for (let index = 0; index < first.calls.length; index += 1) {
    assert.notEqual(changed.calls[index].generationRequestId, first.calls[index].generationRequestId);
    assert.notEqual(changed.calls[index].variantSeed, first.calls[index].variantSeed);
    assert.deepEqual(changed.calls[index].studioPreferences, changedPreferences);
  }
  assert.equal(original.updatedAt, "2026-09-30T10:00:00Z");
});

test("la vidéo courte reste à huit secondes et une sortie incompatible ne remplace rien", async () => {
  const original = action([]);
  original.payload.mediaType = "video";
  original.payload.video = { id: "clip", kind: "video", url: "https://media.test/clip", duration: 8 };
  original.payload.mediaModeByChannel = { facebook: "video", instagram: "video" };
  for (const wrongDuration of [false, true]) {
    const h = harness({ wrongDuration });
    assert.equal((await h.run(original)).status, wrongDuration ? 503 : 200);
    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0].videoDurationSeconds, 8);
    assert.equal(h.writes.length, wrongDuration ? 0 : 1);
  }
});

test("régénérer seulement Facebook préserve les médias, formats, textes et dates des autres canaux", async () => {
  const original = action();
  original.payload.mediaFormatVariants = { version: 1, kind: "image", defaultFormat: "portrait", byFormat: { portrait: original.imageAssets } };
  original.payload.imagesByPlacement = { instagram: { classic: original.imageAssets } };
  const before = structuredClone(original), h = harness();
  const response = await h.run(original, "channel");
  assert.equal(response.status, 200);
  assert.equal(response.body.scope, "channel");
  assert.deepEqual(response.body.channels, ["facebook"]);
  assert.equal(h.calls.length, 3);
  assert.ok(h.calls.every(call => call.generationRequestId.includes(":facebook:")));
  const saved = h.writes[0];
  assert.equal(saved.imageAssets, undefined);
  assert.deepEqual(saved.payload.images, before.payload.images);
  assert.deepEqual(saved.payload.mediaFormatVariants, before.payload.mediaFormatVariants);
  assert.deepEqual(saved.payload.imagesByChannel.instagram, before.payload.imagesByChannel.instagram);
  assert.deepEqual(saved.payload.postByChannel.instagram, before.payload.postByChannel.instagram);
  assert.deepEqual(saved.payload.imagesByPlacement.instagram, before.payload.imagesByPlacement.instagram);
  assert.equal(saved.payload.mediaFormatVariantsByChannel.facebook.version, 1);
  assert.notEqual(saved.payload.imagesByChannel.facebook[0].id, "old-1");
  assert.equal(saved.payload.scheduledFor, before.payload.scheduledFor);
  assert.deepEqual(original, before);
});

function videoAction(includeYoutubeVideo = true) {
  const original = action([]);
  const clip = { id: "old-video", kind: "video", url: "https://media.test/old-video", duration: 8 };
  original.payload = { ...original.payload, mediaType: "video", ...(includeYoutubeVideo ? { video: clip } : {}),
    editorialPlan: { state: "ready", mediaKind: "video", videoDurationSeconds: 8 },
    mediaModeByChannel: { facebook: "video", instagram: "video", youtube_shorts: "video" },
    videoByChannel: { facebook: clip, instagram: clip, ...(includeYoutubeVideo ? { youtube_shorts: clip } : {}) },
    postByChannel: { ...original.payload.postByChannel, youtube_shorts: { content: "Texte YouTube conservé", ...(includeYoutubeVideo ? { video: clip } : {}) } },
  };
  return original;
}

test("la régénération n’active le choix des nouveaux moteurs que pour un payload version 2", async () => {
  for (const settings of [{}, { mediaEnginePolicyVersion: 2 }, { publishPayload: { mediaEnginePolicyVersion: 2 } }]) {
    const h = harness(), original = action([image("single")]);
    Object.assign(original.payload, settings);
    assert.equal((await h.run(original)).status, 200);
    assert.equal(h.calls[0].enginePolicyVersion, Object.keys(settings).length ? 2 : undefined);
  }
});

test("un secours image technique remplace la vidéo des canaux compatibles avec ses vrais types et formats", async () => {
  const h = harness({ imageFallback: true }), original = videoAction();
  const before = structuredClone(original);
  const response = await h.run(original);
  assert.equal(response.status, 200);
  assert.equal(response.body.mediaKind, "image");
  assert.equal(h.calls[0].allowImageFallback, true);
  const saved = h.writes[0];
  assert.equal(saved.payload.mediaType, "image");
  assert.equal(saved.payload.mediaFormatVariants.fallbackFromVideo, true);
  assert.equal(saved.payload.mediaFormatVariants.kind, "image");
  assert.equal(saved.payload.mediaFormatVariants.defaultFormat, "portrait");
  assert.equal(saved.payload.mediaModeByChannel.facebook, "images");
  assert.equal(saved.payload.postByChannel.facebook.image.kind, "image");
  assert.equal(saved.payload.postByChannel.facebook.video, null);
  assert.equal(saved.payload.imagesByChannel.instagram[0].kind, "image");
  assert.equal(saved.payload.videoByChannel.instagram, null);
  assert.equal(saved.payload.postByChannel.instagram.content, before.payload.postByChannel.instagram.content);
  assert.deepEqual(original, before);
});

test("le secours global préserve une vraie vidéo YouTube et ne lui attache aucune image", async () => {
  const h = harness({ imageFallback: true }), original = videoAction();
  original.payload.publishPayload = structuredClone(original.payload);
  const response = await h.run(original, "publication", "facebook", ["facebook", "instagram", "youtube_shorts"]);
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.channels, ["facebook", "instagram"]);
  const saved = h.writes[0].payload;
  for (const payload of [saved, saved.publishPayload]) {
    assert.equal(payload.mediaModeByChannel.youtube_shorts, "video");
    assert.equal(payload.videoByChannel.youtube_shorts.id, "old-video");
    assert.deepEqual(payload.imagesByChannel.youtube_shorts, []);
    assert.equal(payload.postByChannel.youtube_shorts.video.id, "old-video");
    assert.equal(payload.postByChannel.youtube_shorts.content, "Texte YouTube conservé");
    assert.equal(payload.mediaReadinessByChannel.youtube_shorts.ready, true);
  }
});

test("sans ancienne vidéo, YouTube reste en attente et non prêt lorsque les autres canaux reçoivent une image", async () => {
  const h = harness({ imageFallback: true }), original = videoAction(false);
  assert.equal((await h.run(original, "publication", "facebook", ["facebook", "instagram", "youtube_shorts"])).status, 200);
  const saved = h.writes[0].payload;
  assert.deepEqual(saved.publicationChannelSelection.pendingChannels, ["youtube_shorts"]);
  assert.equal(saved.mediaReadinessByChannel.youtube_shorts.ready, false);
  assert.equal(saved.videoByChannel.youtube_shorts, null);
  assert.deepEqual(saved.imagesByChannel.youtube_shorts, []);
  assert.equal(saved.postByChannel.youtube_shorts.image, null);
  assert.equal(saved.postByChannel.youtube_shorts.video, null);
});

test("une régénération YouTube seule ne peut jamais être remplacée par une image", async () => {
  const h = harness({ imageFallback: true }), original = videoAction();
  const before = structuredClone(original);
  const response = await h.run(original, "channel", "youtube_shorts", ["facebook", "instagram", "youtube_shorts"]);
  assert.equal(h.calls[0].allowImageFallback, false);
  assert.equal(response.status, 503);
  assert.equal(h.writes.length, 0);
  assert.deepEqual(original, before);
});

test("le secours d’un seul canal préserve le média global et ne rouvre jamais un refus de sécurité", async () => {
  const original = videoAction(), before = structuredClone(original);
  const h = harness({ imageFallback: true });
  assert.equal((await h.run(original, "channel")).status, 200);
  const saved = h.writes[0];
  assert.equal(saved.imageAssets, undefined);
  assert.deepEqual(saved.payload.video, before.payload.video);
  assert.deepEqual(saved.payload.videoByChannel.instagram, before.payload.videoByChannel.instagram);
  assert.equal(saved.payload.mediaFormatVariantsByChannel.facebook.fallbackFromVideo, true);
  for (const options of [{ imageFallback: true, missingFallbackMarker: true }, { contentRejected: true }]) {
    const rejected = harness(options);
    assert.equal((await rejected.run(original, "channel")).status, 503);
    assert.equal(rejected.writes.length, 0);
    assert.equal(rejected.calls.length, 1);
  }
});

test("le secours vidéo prépare les formats image natifs manquants une seule fois avec des clés de reprise stables", async () => {
  const original = videoAction();
  const channels = ["facebook", "instagram", "tiktok", "youtube_shorts"];
  const h = harness({ imageFallback: true });
  const response = await h.run(original, "publication", "facebook", channels);
  assert.equal(response.status, 200);
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[0].kind, "video");
  assert.equal(h.calls[0].imageFallbackFormat, "portrait");
  assert.equal(h.calls[1].kind, "image");
  assert.equal(h.calls[1].outputFormat, "story");
  assert.equal(h.calls[1].allowImageFallback, false);
  assert.equal(h.calls[1].engineSeed, h.calls[0].engineSeed);
  assert.equal(h.calls[1].variantSeed, h.calls[0].variantSeed);
  const saved = h.writes[0].payload;
  assert.deepEqual(Object.keys(saved.mediaFormatVariants.byFormat).sort(), ["portrait", "story"]);
  assert.equal(saved.imagesByChannel.instagram[0].width / saved.imagesByChannel.instagram[0].height, 4 / 5);
  assert.equal(saved.imagesByChannel.facebook[0].width / saved.imagesByChannel.facebook[0].height, 4 / 5);
  assert.equal(saved.imagesByChannel.tiktok[0].width / saved.imagesByChannel.tiktok[0].height, 9 / 16);
  assert.deepEqual(saved.imagesByChannel.youtube_shorts, []);
  assert.equal(saved.videoByChannel.youtube_shorts.id, "old-video");
  const failed = harness({ imageFallback: true, failAt: 2 });
  const before = structuredClone(original);
  assert.equal((await failed.run(original, "publication", "facebook", channels)).status, 429);
  assert.equal(failed.writes.length, 0);
  assert.deepEqual(original, before);
  assert.deepEqual(failed.calls.map(call => call.generationRequestId), h.calls.map(call => call.generationRequestId));
});
