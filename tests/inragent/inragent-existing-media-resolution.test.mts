import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "./runtime-module-loader.mts";
import * as mediaUnderstanding from "../../lib/inrAgentMediaUnderstandingError.ts";
import { automaticInrAgentPublicationMediaMix, initialInrAgentPublicationMediaMix } from "../../lib/inrAgentPublicationMediaMix.ts";
import type { ImageBankAsset } from "../../lib/inrAgentPublicationPreparationTypes.ts";
import type { InrAgentAutomationSettings } from "../../lib/inrAgentSettings.ts";
import type { LibraryResolution } from "../../lib/inrAgentLibraryResolution.ts";
const { InrAgentMediaUnderstandingError } = mediaUnderstanding;

const asset = (id: string): ImageBankAsset => ({
  id, bucket: "inrcy-image-bank", storagePath: `immobilier/${id}.jpg`, url: "", title: "Maison",
  sector: "immobilier", job: "mandataire_immobilier", tags: [], orientation: "landscape", source: "freepik",
  librarySource: "inrcy_image_bank", mediaType: "image", kind: "image",
});
function libraryPhoto(photo: ImageBankAsset): LibraryResolution {
  return { choice: "librarySingle", exclusions: [], selection: {
    fallbackAssets: [photo],
    recentMediaUsage: { cutoffIso: "", rowsScanned: 0, proMediaIds: new Set(), imageBankIds: new Set(), storageKeys: new Set() },
    diversifiedMediaSelection: { media: photo, proCandidate: null, imageBankCandidate: null, diversificationTrace: {
      policyVersion: "library_import_v1", policy: "active_owner_imports_only", imageBankDiversificationRate: 0,
      sourceCandidates: { proMediaLibrary: true, imageBank: false }, proCandidateMatchLevel: "fresh", imageBankCandidateMatchLevel: "none",
      selectedByDiversification: false, roll: null, decisionReason: "fresh", attempts: [], preferredSource: "media_library",
    } },
  } };
}

function fixture(options: {
  bank?: ImageBankAsset[]; unreadable?: string[]; temporary?: string[];
  library?: (choice: string) => LibraryResolution | Promise<LibraryResolution>;
  bankQueryError?: Error;
} = {}) {
  const calls: string[] = [];
  const load = runtimeModules({
    "./inrAgentMediaUnderstandingError.ts": mediaUnderstanding,
    "@/lib/inrAgentLibraryResolution": { resolveInrAgentLibraryMedia: async (args: { userId: string; choice: string }) => {
      assert.equal(args.userId, "account"); calls.push(args.choice);
      return options.library?.(args.choice) ?? { choice: "singleImage", fallback: "ai", exclusions: [] };
    } },
    "@/lib/inrAgentPublicationMediaAnalysis": { prepareInrAgentExistingPublicationImages: async ([item]: ImageBankAsset[]) => {
      calls.push(`read:${item.id}`);
      if (options.unreadable?.includes(item.id)) throw new InrAgentMediaUnderstandingError("missing");
      if (options.temporary?.includes(item.id)) throw new InrAgentMediaUnderstandingError("storage");
      return { assets: [item], imagesForAI: new Map([[item, [{ dataUrl: "pixels" }]]]), replaced: false };
    } },
    "@/lib/inrAgentPublicationMediaSelection": {
      selectInrAgentPublicationMedia: async (args: { context: { accountId: string }; mediaChoice: string; reuseSelection: boolean }) => {
        assert.equal(args.context.accountId, "account"); assert.equal(args.mediaChoice, "imageBank"); calls.push("imageBank");
        if (options.bankQueryError) throw options.bankQueryError;
        return { fallbackAssets: args.reuseSelection ? [] : (options.bank || []).slice(0, 1), recentMediaUsage: {},
          diversifiedMediaSelection: { media: null, diversificationTrace: {}, proCandidate: null, imageBankCandidate: null } };
      },
      selectInrAgentReplacementImage: async ({ context, excluded, bankOnly }: { context: { accountId: string }; excluded: ImageBankAsset[]; bankOnly: boolean }) => {
        assert.equal(context.accountId, "account"); assert.equal(bankOnly, true);
        return (options.bank || []).find(item => !excluded.some(previous => previous.id === item.id)) || null;
      },
    },
  });
  const { resolveInrAgentExistingMedia } = load<typeof import("../../lib/inrAgentExistingMediaResolution.ts")>("lib/inrAgentExistingMediaResolution.ts");
  const baseMix = initialInrAgentPublicationMediaMix({ preferredMediaSource: "image_bank" });
  const automation = { publicationMediaMix: baseMix, preferredMediaSource: "image_bank", useImageBank: true } as InrAgentAutomationSettings;
  const base = { context: { accountId: "account", actorAuthUserId: "actor", isCron: true }, business: {}, automation, theme: "conseils" as const,
    choice: "imageBank" as const, channels: ["facebook" as const] };
  return { calls, base, automation, resolve: resolveInrAgentExistingMedia };
}

test("an empty or exhausted bank starts the AI safety net with every AI checkbox unchecked", async () => {
  const h = fixture();
  assert.equal(h.automation.publicationMediaMix!.singleImage, 0);
  assert.equal(h.automation.publicationMediaMix!.video8s, 0);
  const before = structuredClone(h.automation);
  assert.deepEqual(await h.resolve(h.base), { choice: "singleImage", fallback: "ai", exclusions: [] });
  assert.deepEqual(h.automation, before, "fallback must never save or enable a checkbox");
  assert.deepEqual(h.calls, ["imageBank"]);
});

test("a usable bank photo is read and retained without any generated substitute", async () => {
  const photo = asset("valid");
  const h = fixture({ bank: [photo] });
  const result = await h.resolve(h.base);
  assert.equal(result.choice, "imageBank"); assert.equal(result.fallback, undefined);
  assert.deepEqual(result.selection!.fallbackAssets, [photo]);
  assert.equal(result.preparedImages!.imagesForAI.get(photo)!.length, 1);
  assert.deepEqual(h.calls, ["imageBank", "read:valid"]);
});

test("permanently missing bank objects try other candidates before generation", async () => {
  const h = fixture({ bank: [asset("gone"), asset("also-gone"), asset("valid")], unreadable: ["gone", "also-gone"] });
  const result = await h.resolve(h.base);
  assert.equal(result.choice, "imageBank");
  assert.equal(result.selection!.fallbackAssets[0].id, "valid");
  assert.deepEqual(h.calls, ["imageBank", "read:gone", "read:also-gone", "read:valid"]);
  const exhausted = fixture({ bank: [asset("gone")], unreadable: ["gone"] });
  assert.equal((await exhausted.resolve(exhausted.base)).fallback, "ai");
});

test("empty private photo library also gets an AI image with generation unchecked", async () => {
  const h = fixture();
  h.automation.publicationMediaMix = automaticInrAgentPublicationMediaMix({ ...h.automation.publicationMediaMix!, imageBank: 0, librarySingle: 100 });
  const before = structuredClone(h.automation);
  assert.equal((await h.resolve({ ...h.base, choice: "librarySingle" })).choice, "singleImage");
  assert.deepEqual(h.calls, ["librarySingle"], "an unchecked bank must not be used");
  assert.deepEqual(h.automation, before);
});

test("mixed sources prefer another selected existing source and use AI only after all are empty", async () => {
  const photo = asset("private");
  const imported = libraryPhoto(photo);
  for (const available of [true, false]) {
    const h = fixture({ library: () => available ? imported : { choice: "singleImage", fallback: "ai", exclusions: [] } });
    h.automation.publicationMediaMix!.librarySingle = 50; h.automation.publicationMediaMix!.imageBank = 50;
    const result = await h.resolve(h.base);
    assert.equal(result.choice, available ? "librarySingle" : "singleImage");
    assert.equal(result.fallback, available ? "image" : "ai");
    assert.deepEqual(h.calls, ["imageBank", "librarySingle"]);
  }
  const h = fixture({ bank: [asset("valid")] });
  h.automation.publicationMediaMix!.librarySingle = 50;
  assert.equal((await h.resolve({ ...h.base, choice: "librarySingle" })).choice, "imageBank");
  assert.deepEqual(h.calls, ["librarySingle", "imageBank", "read:valid"]);
});

test("a transient storage outage is retried before any billing but a healthy selected alternative can be used", async () => {
  const h = fixture({ bank: [asset("temporary")], temporary: ["temporary"] });
  await assert.rejects(h.resolve(h.base), { code: "inr_agent_media_understanding_unavailable" });
  const healthy = libraryPhoto(asset("private"));
  const alternative = fixture({ bankQueryError: new InrAgentMediaUnderstandingError("storage"), library: () => healthy });
  alternative.automation.publicationMediaMix!.librarySingle = 50;
  assert.equal((await alternative.resolve(alternative.base)).choice, "librarySingle");
  const unexpected = fixture({ bankQueryError: new Error("unknown provider failure") });
  await assert.rejects(unexpected.resolve(unexpected.base), /unknown provider failure/);
});

test("a paid fallback checkpoint keeps its choice even after new bank and library assets arrive", async () => {
  for (const choice of ["singleImage", "video8s"] as const) {
    const h = fixture({ bank: [asset("new")] });
    assert.deepEqual(await h.resolve({ ...h.base, snapshot: { mediaChoice: choice, libraryFallback: "ai", existingAssets: [] } }),
      { choice, fallback: "ai", exclusions: [] });
    assert.deepEqual(h.calls, []);
  }
});

test("historical bank snapshots keep readable assets and missing ones can now use generation", async () => {
  const prior = asset("prior");
  const h = fixture({ bank: [asset("new")] });
  assert.equal((await h.resolve({ ...h.base, snapshot: { mediaChoice: "imageBank", existingAssets: [prior] } })).selection!.fallbackAssets[0].id, "prior");
  const gone = fixture({ bank: [], unreadable: ["prior"] });
  assert.equal((await gone.resolve({ ...gone.base, snapshot: { mediaChoice: "imageBank", existingAssets: [prior] } })).fallback, "ai");
  // The old BANK_UNAVAILABLE return occurred before any snapshot was saved.
  const legacy = fixture();
  assert.equal((await legacy.resolve({ ...legacy.base, snapshot: undefined })).fallback, "ai");
});

test("video-only channels get a compatible 8-second safety net without a useless image render", async () => {
  const h = fixture();
  assert.deepEqual(await h.resolve({ ...h.base, choice: "libraryVideo", channels: ["youtube_shorts", "dailymotion"] }),
    { choice: "video8s", fallback: "ai", exclusions: [] });
  assert.deepEqual(h.calls, ["libraryVideo"]);
});
