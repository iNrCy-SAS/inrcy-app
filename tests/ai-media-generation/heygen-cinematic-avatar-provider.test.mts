import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import {
  buildAiMediaVideoProviderContract,
  hashAiMediaCanonicalPrompt,
} from "../../lib/aiMediaVideoProviderContract.ts";
import { prepareAiMediaIdentityReferences } from "../../lib/aiMediaIdentityReferences.ts";
import { AiVideoProviderPending } from "../../lib/aiMediaPendingVideo.ts";
import * as pendingModule from "../../lib/aiMediaPendingVideo.ts";
import type { AiVideoProviderGenerationArgs } from "../../lib/aiVideoProviderTypes.ts";
import type * as Provider from "../../lib/aiVideoHeygenCinematicAvatar.ts";
import type * as Api from "../../lib/aiVideoHeygenApi.ts";
import type * as HeygenProvider from "../../lib/aiVideoProviderHeygen.ts";

async function fixture(
  options: {
    failRename?: boolean;
    uncertainPhoto?: boolean;
    rejectPhoto?: boolean;
  } = {}
) {
  const api = runtimeModules()<typeof Api>("lib/aiVideoHeygenApi.ts");
  const photos = await Promise.all(
    ["#d63892", "#289944", "#254dbf"].map((background) =>
      sharp({ create: { width: 73, height: 101, channels: 3, background } })
        .png()
        .toBuffer()
    )
  );
  const request = {
    kind: "video",
    operation: "generate",
    source: "studio",
    creationMode: "free",
    videoEngine: "heygen-avatar",
    heygenVideoMode: "cinematic",
    format: "story",
    durationSeconds: 8,
    videoResolution: "720p",
    teamVideoMode: "cinematic",
    teamVideoSpeechMode: "characters",
    identityConsent: true,
    teamVideoProviderConsent: "heygen-avatar",
    freePrompt:
      "David marche dans notre agence puis Kathia passe derrière le comptoir.",
    withNarration: false,
    withMusic: true,
    withSubtitles: false,
    withText: false,
    inspirationImages: [
      {
        role: "character",
        usage: "required",
        characterIndex: 2,
        characterName: "Kathia",
        voiceMode: "ai",
        aiVoiceGender: "female",
        aiVoiceVariant: "Kore",
      },
      { role: "environment", usage: "required" },
      {
        role: "character",
        usage: "required",
        characterIndex: 1,
        characterName: "David",
        voiceMode: "provided",
        voiceSample: { path: "private-recording" },
      },
    ].map((image, index) => ({
      ...image,
      data: photos[index].toString("base64"),
      mimeType: "image/png",
    })),
  } as AiVideoProviderGenerationArgs["request"];
  const canonicalPrompt = "Offline complete Cinematic Avatar request";
  const args = {
    accountId: "636340f6-2017-4b1c-b698-49b3e1c7c482",
    jobId: "12345678-1234-4234-8234-123456789012",
    request,
    canonicalPrompt,
    canonicalPromptSha256: hashAiMediaCanonicalPrompt(canonicalPrompt),
    providerContract: buildAiMediaVideoProviderContract({
      request,
      durationSeconds: 8,
      brandColors: [],
    }),
    plan: { scenes: [{ visualBrief: request.freePrompt, spokenLine: "" }] },
    contentLanguage: "fr",
    directVideo: true,
  } as AiVideoProviderGenerationArgs;
  const commits: number[] = [];
  const events: string[] = [],
    uploads: Buffer[] = [],
    looks: Array<{ asset: string; name: string }> = [];
  const client = {
    uploadImage: async (bytes: Buffer) => {
      uploads.push(Buffer.from(bytes));
      return { type: "asset_id", asset_id: "asset-" + uploads.length };
    },
    createPhotoAvatar: async (asset: { asset_id: string }, name: string) => {
      if (options.uncertainPhoto)
        throw new api.HeygenApiError(0, "transport_failed", true);
      if (options.rejectPhoto)
        throw new api.HeygenApiError(403, "permission_denied");
      looks.push({ asset: asset.asset_id, name });
      return { id: "look-" + looks.length, groupId: "group-" + looks.length };
    },
    waitForAvatar: async (id: string) => {
      events.push("ready:" + id);
    },
    nameAvatarLook: async (id: string, name: string) => {
      if (options.failRename)
        throw new api.HeygenApiError(403, "permission_denied");
      events.push("name:" + id + ":" + name);
    },
    publicVoices: async () => [
      {
        id: "public-female",
        name: "Professional",
        gender: "female",
        language: "fr",
        tags: ["confident"],
      },
    ],
    createVoice: async (
      _url: string,
      _name: string,
      _language: string,
      _key: string,
      _signal: unknown,
      created: (id: string) => void,
      wait: boolean
    ) => {
      assert.equal(wait, false);
      created("private-voice");
      events.push("clone");
      return "private-voice";
    },
    submitVideo: () => assert.fail("No Studio presenter submission"),
    submitCinematicAvatarVideo: () =>
      assert.fail("The worker must first persist the preparation"),
    deleteAvatarGroup: async (id: string) => {
      events.push("delete-group:" + id);
    },
    deleteVoice: async (id: string) => {
      events.push("delete-voice:" + id);
    },
    deleteAsset: async (id: string) => {
      events.push("delete-asset:" + id);
    },
  };
  const load = runtimeModules({
    "./aiMediaPendingVideo.ts": pendingModule,
    "@/lib/aiGatewayAccountGuard": {
      reserveAiGatewayAccountAttempt: async () => {
        events.push("reserve");
        return null;
      },
      rollbackAiGatewayAccountAttempt: async () => {
        events.push("rollback");
      },
      commitAiGatewayAccountAttempt: async (value: {
        actualCostMicroUsd: number;
      }) => {
        commits.push(value.actualCostMicroUsd);
      },
      recordAiGatewayAccountFailure: async () => {},
    },
    "./aiVideoHeygenApi.ts": {
      ...api,
      createHeygenApiClient: () => client,
    },
    "./aiMediaCharacterVoiceStorage.ts": {
      getAiMediaCharacterVoiceSignedUrls: async () => [
        undefined,
        undefined,
        "https://private.invalid/voice",
      ],
    },
    "@/lib/aiMediaGateway": {
      generateAiMediaImage: () =>
        assert.fail("No image regeneration or generated background"),
    },
  });
  return {
    args,
    events,
    uploads,
    looks,
    commits,
    runtime: load<typeof Provider>("lib/aiVideoHeygenCinematicAvatar.ts"),
  };
}

test("Cinematic Avatar sends the original normalized photos and preserves reordered character voice bindings in its durable payload", async () => {
  const h = await fixture(),
    before = structuredClone(h.args.request);
  const expected = await prepareAiMediaIdentityReferences(
    h.args.request.inspirationImages,
    { format: "png" }
  );
  let pending: AiVideoProviderPending | undefined;
  await assert.rejects(
    h.runtime.generateHeygenCinematicAvatarVideo(h.args, [
      { reference: 3, text: "Bienvenue dans notre agence.", offscreen: false },
      { reference: 1, text: "Entrez, nous vous attendons.", offscreen: false },
    ]),
    (error) => {
      assert.ok(error instanceof AiVideoProviderPending, String(error));
      pending = error;
      return true;
    }
  );
  assert.deepEqual(h.uploads, expected.buffers);
  assert.deepEqual(
    h.looks.map((look) => look.asset),
    ["asset-1", "asset-3"]
  );
  assert.deepEqual(h.args.request, before);
  assert.equal(pending!.task.model, "heygen-cinematic-avatar");
  const preparation = pending!.preparation!;
  assert.equal(preparation.version, 2);
  if (preparation.version !== 2)
    throw new Error("Expected Cinematic preparation");
  assert.deepEqual(preparation.input.avatar_id, ["look-1", "look-2"]);
  assert.deepEqual(preparation.input.references, [
    { type: "asset_id", asset_id: "asset-2" },
  ]);
  assert.deepEqual(preparation.voiceBindings, [
    { groupId: "group-1", lookId: "look-1", voiceId: "public-female" },
    { groupId: "group-2", lookId: "look-2", voiceId: "private-voice" },
  ]);
  assert.equal(preparation.input.model, "heygen_video_1");
  assert.equal(preparation.input.enhance_prompt, true);
  assert.match(preparation.input.prompt, /SPOKEN WORDS/);
  assert.ok(
    preparation.input.prompt.indexOf("Bienvenue dans notre agence.") <
      preparation.input.prompt.indexOf("Entrez, nous vous attendons.")
  );
  assert.match(preparation.input.prompt, /David marche dans notre agence/);
  assert.match(preparation.input.prompt, /foreground occlusion/);
  assert.equal(Object.hasOwn(preparation.input, "scenes"), false);
  assert.equal(Object.hasOwn(preparation.input, "background"), false);
  assert.equal(
    h.events.some((event) => event.startsWith("delete-")),
    false
  );
});

test("unsupported settings narration and oversized prompts fail before the supplier reservation or creation of a paid look", async () => {
  for (const change of [
    { videoResolution: "1080p" },
    { durationSeconds: 16 },
    { format: "square" },
    { withNarration: true },
    { freePrompt: "x".repeat(10_001) },
  ]) {
    const h = await fixture();
    Object.assign(h.args.request, change);
    await assert.rejects(
      h.runtime.generateHeygenCinematicAvatarVideo(h.args, [])
    );
    assert.equal(h.events.length, 0);
    assert.equal(h.uploads.length, 0);
  }
});

test("failed preparation retains the supplier cost of an accepted or uncertain photo creation and prevents automatic retry", async () => {
  for (const options of [{ failRename: true }, { uncertainPhoto: true }]) {
    const h = await fixture(options);
    await assert.rejects(
      h.runtime.generateHeygenCinematicAvatarVideo(h.args, []),
      (error) => {
        assert.match(String(error), /photo_preparation_incomplete:0/);
        return true;
      }
    );
    assert.deepEqual(h.commits, [1_320_000]);
    assert.equal(h.events.includes("rollback"), false);
  }
  const rejected = await fixture({ rejectPhoto: true });
  await assert.rejects(
    rejected.runtime.generateHeygenCinematicAvatarVideo(rejected.args, []),
    /permission_denied/
  );
  assert.deepEqual(rejected.commits, []);
  assert.equal(rejected.events.includes("rollback"), true);
});

test("explicit silence retains every cast photo but supplies no spoken words", async () => {
  const h = await fixture();
  h.args.request.spokenScript = "";
  const prompt = h.runtime.buildHeygenCinematicAvatarPrompt(
    h.args,
    [
      { reference: 1, lookName: "Kathia" },
      { reference: 3, lookName: "David" },
    ],
    []
  );
  assert.match(prompt, /No dialogue, narration or intelligible speech/);
  assert.doesNotMatch(prompt, /SPOKEN WORDS|Write concise speech/);
});

test("speech subtitles remain independent from the visual Texts control", async () => {
  const h = await fixture();
  h.args.request.withSubtitles = true;
  const prompt = h.runtime.buildHeygenCinematicAvatarPrompt(h.args, [
    { reference: 1, lookName: "Kathia" },
    { reference: 3, lookName: "David" },
  ], [{ reference: 1, text: "Bienvenue.", offscreen: false }]);
  assert.match(prompt, /do not add titles, callouts or promotional text/);
  assert.match(prompt, /Add synchronized subtitles faithful to the speech in fr/);
  assert.doesNotMatch(prompt, /do not add visible text/);
});

test("technical upload adaptation preserves PNG bytes and alpha, and only resizes an oversized image without a palette", async () => {
  const h = await fixture();
  const small = Buffer.from(h.args.request.inspirationImages[0].data, "base64");
  assert.equal(await h.runtime.prepareHeygenCinematicAvatarImage(small), small);
  const large = await sharp(randomBytes(1280 * 1280 * 4), {
    raw: { width: 1280, height: 1280, channels: 4 },
  })
    .png()
    .toBuffer();
  assert.ok(large.length > 4 * 1024 * 1024);
  const output = await h.runtime.prepareHeygenCinematicAvatarImage(large);
  const metadata = await sharp(output).metadata();
  assert.ok(output.length <= 4 * 1024 * 1024);
  assert.equal(metadata.width, 960);
  assert.equal(metadata.height, 960);
  assert.equal(metadata.hasAlpha, true);
  assert.equal(metadata.isPalette, false);
});

test("new HeyGen mode changes the provider contract without changing an old request", async () => {
  const h = await fixture();
  const next = buildAiMediaVideoProviderContract({
    request: h.args.request,
    durationSeconds: 8,
    brandColors: [],
  });
  delete h.args.request.heygenVideoMode;
  const old = buildAiMediaVideoProviderContract({
    request: h.args.request,
    durationSeconds: 8,
    brandColors: [],
  });
  assert.notEqual(next.sha256, old.sha256);
  assert.match(next.parameters, /heygen_video_mode=cinematic/);
  assert.doesNotMatch(old.parameters, /heygen_video_mode/);
});

test("the actual HeyGen entry route accepts an automatic two-person cinematic cast and preserves explicit speaker slots", async () => {
  const h = await fixture();
  const received: Array<
    readonly { reference: number; text: string; offscreen: boolean }[]
  > = [];
  const load = runtimeModules({
    "@/lib/aiGatewayAccountGuard": {},
    "@/lib/aiMediaGateway": {
      generateAiMediaImage: () => assert.fail("No image request"),
    },
    "./aiMediaCharacterVoiceStorage.ts": {},
    "./aiVideoHeygenCinematicAvatar.ts": {
      generateHeygenCinematicAvatarVideo: async (
        _args: unknown,
        turns: (typeof received)[number]
      ) => {
        received.push(turns);
        throw new Error("offline-cinematic-route");
      },
    },
  });
  const entry = load<typeof HeygenProvider>("lib/aiVideoProviderHeygen.ts");
  h.args.request.creationMode = "guided";
  h.args.plan.scenes[0].spokenLine =
    "Parole automatique sans locuteur assigné.";
  await assert.rejects(
    entry.heygenAiVideoProvider.generate(h.args),
    /offline-cinematic-route/
  );
  assert.deepEqual(received[0], []);
  h.args.request.exactDialogue = [
    {
      speaker: "character",
      characterIndex: 1,
      text: "David parle en premier.",
    },
    { speaker: "character", characterIndex: 2, text: "Kathia répond ensuite." },
  ];
  await assert.rejects(
    entry.heygenAiVideoProvider.generate(h.args),
    /offline-cinematic-route/
  );
  assert.deepEqual(
    received[1].map((turn) => ({ reference: turn.reference, text: turn.text })),
    [
      { reference: 3, text: "David parle en premier." },
      { reference: 1, text: "Kathia répond ensuite." },
    ]
  );
});
