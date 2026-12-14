import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import type { ImageBankAsset } from "../../lib/inrAgentPublicationPreparationTypes.ts";
import { runtimeModules } from "./runtime-module-loader.mts";

const original: ImageBankAsset = {
  id: "original", storagePath: "users/account/image/2026/original", bucket: "inrcy-pro-media",
  title: "", orientation: "", sector: "", job: "", tags: [], url: "",
  source: "pro_media_library", librarySource: "pro_media_library", mediaType: "image",
};
const replacement = { ...original, id: "replacement", storagePath: "users/account/image/2026/replacement" };

function analysis(format: string, bytes: Buffer, overrides: Record<string, unknown> = {}) {
  const load = runtimeModules({
    "@/lib/safeStorageSignedUrl": { probeStorageObject: () => "exists" },
    "@/lib/supabaseAdmin": { supabaseAdmin: { storage: { from: () => ({
      download(path: string) {
        const content = path === original.storagePath ? bytes.subarray(0, Math.floor(bytes.length / 2)) : bytes;
        return { data: new Blob([new Uint8Array(content)], { type: "image/" + format }) };
      },
    }) } } },
    "@/lib/inrAgentVideoPreparation": {}, "@/lib/inrAgentVideoContextCache": {},
    ...overrides,
  });
  return load<typeof import("../../lib/inrAgentPublicationMediaAnalysis.ts")>("lib/inrAgentPublicationMediaAnalysis.ts")
    .prepareInrAgentExistingPublicationImages;
}

for (const format of ["png", "webp", "gif"] as const) {
  test("replaces a truncated imported " + format + " and sends the readable original bytes unchanged", async () => {
    const bytes = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#114499" } }).toFormat(format).toBuffer();
    const result = await analysis(format, bytes)([original], async excluded => {
      assert.deepEqual(excluded, [original]);
      return replacement;
    });
    assert.equal(result.replaced, true);
    assert.deepEqual(result.assets, [replacement]);
    assert.equal(result.imagesForAI.has(original), false);
    assert.equal(result.imagesForAI.get(replacement)?.[0].dataUrl, "data:image/" + format + ";base64," + bytes.toString("base64"));
  });
}

test("a temporary decoder failure stays retryable without selecting a different file", async () => {
  const prepare = analysis("png", Buffer.from("sample"), {
    sharp: () => { throw new Error("unable to allocate memory"); },
  });
  await assert.rejects(prepare([original], async () => assert.fail("unexpected replacement")), {
    code: "inr_agent_media_understanding_unavailable", reason: "storage",
  });
});

test("the imported photo check does not alter native AI or bank image handling", async () => {
  const prepare = analysis("png", Buffer.from("fixture"), {
    sharp: () => assert.fail("the imported media decoder should not run"),
  });
  const assets = [
    { ...original, source: "ai_media_generation" },
    { ...original, source: "freepik", librarySource: "inrcy_image_bank" as const },
  ];
  const result = await prepare(assets, async () => assert.fail("unexpected replacement"));
  assert.equal(result.replaced, false);
  assert.deepEqual(result.assets, assets);
  assert.equal(result.imagesForAI.size, 2);
});
