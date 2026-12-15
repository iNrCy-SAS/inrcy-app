import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("../../app/dashboard/agent/AgentClient.tsx", import.meta.url), "utf8");
const ast = ts.createSourceFile("AgentClient.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let declaration: ts.FunctionDeclaration | undefined;
const visit = (node: ts.Node) => {
  if (ts.isFunctionDeclaration(node) && node.name?.text === "applyCurrentPublishMediaEverywhere") declaration = node;
  ts.forEachChild(node, visit);
};
visit(ast);
assert.ok(declaration);
const compiled = ts.transpileModule(`(${declaration.getText(ast)})`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText.trim().replace(/;$/, "");

function harness(overrides: Record<string, unknown> = {}) {
  const media = { id: "second-image", kind: "image", url: "https://media.test/second.jpg" };
  const calls: unknown[][] = [], notices: string[] = [], saving: string[] = [], feedback: Array<{ tone: string; message: string; skipped?: string } | null> = [];
  const deps = {
    currentPublishMediaRecord: media, activePreviewChannel: "siteWeb", preparedChannels: ["siteWeb", "instagram"],
    publishMediaPreview: { kind: "image", activeIndex: 1 }, publishMediaActiveIndex: 1,
    selectedPreparedAction: { id: "publication" }, canEditSelectedPublication: true, publishMediaUploadState: "idle",
    scheduledEditSession: null, publishMediaApplyScope: "actor/account/publication/siteWeb/1",
    setPublishMediaApplyFeedback: (value: typeof feedback[number]) => feedback.push(value),
    setPublishMediaUploadState: (value: string) => saving.push(value), setNotice: () => {},
    savePublishMediaPatch: async (...args: unknown[]) => { calls.push(args); return { appliedChannels: ["instagram"], unchangedChannels: ["site_web"], skippedChannels: [] }; },
    showNotice: (value: string) => notices.push(value), i18nT: (key: string) => key, boosterT: (key: string) => key,
    agentChannelLabel: (channel: string) => channel, apiChannelToUi: { site_web: "siteWeb" }, runtimeT: () => "",
    getLocalizedErrorMessage: (error: Error) => error.message, locale: "fr-FR", ...overrides,
  };
  const apply = vm.runInNewContext(`(function(deps){with(deps){return ${compiled};}})`)(deps) as (mutation?: "append" | "replace") => Promise<void>;
  return { apply, calls, notices, saving, media, feedback };
}

test("the actual image copy callback adds the selected second image by default instead of replacing existing galleries", async () => {
  const h = harness();
  await h.apply();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0][0], h.media);
  assert.equal(h.calls[0][1], "append");
  assert.equal((h.calls[0][2] as { applyToAllChannels: boolean }).applyToAllChannels, true);
  assert.deepEqual(h.saving, ["saving", "idle"]);
  assert.equal(h.feedback.at(-1)?.tone, "success");
  assert.equal(h.feedback.at(-1)?.message, "media_apply_success");
});

test("replacement is a separate explicit choice and video remains a replacement", async () => {
  const image = harness(); await image.apply("replace"); assert.equal(image.calls[0][1], "replace");
  const video = harness({ publishMediaPreview: { kind: "video", activeIndex: 0 } });
  await video.apply(); assert.equal(video.calls[0][1], "replace");
});

test("a video-only destination does not prevent the copy request reaching the server’s per-channel image policy", async () => {
  const h = harness({ preparedChannels: ["siteWeb", "instagram", "youtube", "dailymotion"] });
  await h.apply();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0][1], "append");
});

test("the actual callback rejects busy or non-editable publications without a write", async () => {
  for (const patch of [{ publishMediaUploadState: "saving" }, { canEditSelectedPublication: false }, { currentPublishMediaRecord: null }]) {
    const h = harness(patch); await h.apply(); assert.equal(h.calls.length, 0); assert.deepEqual(h.saving, []);
  }
});

test("a failed copy keeps the API error visible and always clears the saving state", async () => {
  const h = harness({ savePublishMediaPatch: async () => { throw new Error("premium_required"); } });
  await h.apply();
  assert.deepEqual(h.notices, []);
  assert.equal(h.feedback.at(-1)?.message, "premium_required");
  assert.equal(h.feedback.at(-1)?.tone, "error");
  assert.deepEqual(h.saving, ["saving", "idle"]);
});

test("the inline confirmation distinguishes committed changes, unchanged media, skipped destinations and a local scheduled draft", async () => {
  const unchanged = harness({ savePublishMediaPatch: async () => ({ appliedChannels: [], unchangedChannels: ["site_web", "instagram"], skippedChannels: [] }) });
  await unchanged.apply(); assert.equal(unchanged.feedback.at(-1)?.tone, "info"); assert.equal(unchanged.feedback.at(-1)?.message, "media_apply_unchanged");
  const skipped = harness({ savePublishMediaPatch: async () => ({ appliedChannels: ["instagram"], unchangedChannels: ["site_web"], skippedChannels: [{ channel: "youtube_shorts", code: "video_required" }] }) });
  await skipped.apply(); assert.equal(skipped.feedback.at(-1)?.tone, "success"); assert.equal(skipped.feedback.at(-1)?.skipped, "media_apply_skipped");
  const rejected = harness({ savePublishMediaPatch: async () => ({ appliedChannels: [], unchangedChannels: [], skippedChannels: [{ channel: "youtube_shorts", code: "video_required" }] }) });
  await rejected.apply(); assert.equal(rejected.feedback.at(-1)?.tone, "error"); assert.equal(rejected.feedback.at(-1)?.message, "media_apply_no_compatible_channel");
  const scheduled = harness({ scheduledEditSession: { action: { id: "publication" } } });
  await scheduled.apply(); assert.equal(scheduled.feedback.at(-1)?.message, "media_apply_pending_success");
});

test("a missing server application report never produces a false saved confirmation", async () => {
  const h = harness({ savePublishMediaPatch: async () => undefined });
  await h.apply(); assert.equal(h.feedback.at(-1)?.tone, "error");
});

test("the source record is the exact visible item after legacy records have been filtered", () => {
  let initializer: ts.Expression | undefined;
  const find = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "currentPublishMediaRecord") initializer = node.initializer;
    ts.forEachChild(node, find);
  };
  find(ast); assert.ok(initializer);
  const record = { id: "second-visible", url: "https://media.test/second.jpg" };
  const visible = { items: [{ record: { id: "first-visible" } }, { record }], activeIndex: 1 };
  const selected = vm.runInNewContext(initializer.getText(ast), { publishMediaPreview: visible });
  assert.equal(selected, record);
});

test("the actual library selection explicitly replaces a video with an image, while another image is appended", async () => {
  let picker: ts.FunctionDeclaration | undefined;
  const find = (node: ts.Node) => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === "selectPublishMediaFromLibrary") picker = node;
    ts.forEachChild(node, find);
  };
  find(ast); assert.ok(picker);
  const js = ts.transpileModule(`(${picker.getText(ast)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText.trim().replace(/;$/, "");
  for (const kind of ["image", "video"]) {
    const calls: unknown[][] = [], index: number[] = [];
    const choose = vm.runInNewContext(`(function(deps){with(deps){return ${js};}})`)({
      activePreviewChannel: "siteWeb", publishMediaPreview: { kind }, publishImageLimitReached: false,
      publishImageCount: kind === "image" ? 1 : 0, publishImageMaxCount: 5,
      setPublishMediaUploadState: () => {}, setPublishMediaActiveIndex: (value: number) => index.push(value),
      savePublishMediaPatch: async (...args: unknown[]) => { calls.push(args); },
      mediaPatchFromLibraryItem: (item: unknown) => item, showNotice: () => {}, i18nT: (key: string) => key,
    }) as (item: { media_type: string }) => Promise<boolean>;
    assert.equal(await choose({ media_type: "image" }), true);
    assert.equal(calls[0][1], kind === "video" ? "replace" : "append");
    assert.deepEqual(index, [kind === "video" ? 0 : 1]);
  }
});

test("a failed video-to-image library replacement remains visible inside the media modal", async () => {
  let picker: ts.FunctionDeclaration | undefined;
  const find = (node: ts.Node) => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === "selectPublishMediaFromLibrary") picker = node;
    ts.forEachChild(node, find);
  };
  find(ast); assert.ok(picker);
  const js = ts.transpileModule(`(${picker.getText(ast)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText.trim().replace(/;$/, "");
  const feedback: Array<{ tone: string; scope: string; message: string }> = [];
  const choose = vm.runInNewContext(`(function(deps){with(deps){return ${js};}})`)({
    activePreviewChannel: "siteWeb", publishMediaPreview: { kind: "video" }, publishImageLimitReached: false,
    publishImageCount: 0, publishImageMaxCount: 5, publishMediaApplyScope: "actor/account/publication/siteWeb/0",
    setPublishMediaUploadState: () => {}, setPublishMediaActiveIndex: () => assert.fail("A failed replacement cannot select a new image"),
    savePublishMediaPatch: async () => { throw new Error("Choisissez un format classique pour utiliser une photo"); },
    mediaPatchFromLibraryItem: (item: unknown) => item, showNotice: () => {}, i18nT: (key: string) => key,
    setPublishMediaApplyFeedback: (value: typeof feedback[number]) => feedback.push(value),
    getLocalizedErrorMessage: (error: Error) => error.message, locale: "fr-FR",
  }) as (item: { media_type: string }) => Promise<boolean>;
  assert.equal(await choose({ media_type: "image" }), false);
  assert.equal(feedback.length, 1);
  assert.equal(feedback[0].tone, "error");
  assert.equal(feedback[0].scope, "actor/account/publication/siteWeb/0");
  assert.equal(feedback[0].message, "Choisissez un format classique pour utiliser une photo");
});

test("the inline success scope survives a saved updatedAt change but is isolated to the account publication channel and selected medium", () => {
  let initializer: ts.Expression | undefined;
  const find = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "publishMediaApplyScope") initializer = node.initializer;
    ts.forEachChild(node, find);
  };
  find(ast); assert.ok(initializer);
  const deps = { actorUserId: "actor", activeAccountId: "account", selectedPreparedAction: { id: "publication", updatedAt: "v1" }, activePreviewChannel: "siteWeb", publishMediaPreview: { activeIndex: 1 }, currentPublishMediaRecord: { id: "selected-image" }, firstSafeString: (...values: unknown[]) => values.find(Boolean) || "" };
  const scope = (patch: Record<string, unknown> = {}) => vm.runInNewContext(initializer!.getText(ast), { ...deps, ...patch });
  assert.equal(scope({ selectedPreparedAction: { id: "publication", updatedAt: "v2" } }), scope());
  for (const patch of [{ activeAccountId: "other" }, { actorUserId: "other" }, { selectedPreparedAction: { id: "other" } }, { activePreviewChannel: "instagram" }, { publishMediaPreview: { activeIndex: 0 } }, { currentPublishMediaRecord: { id: "other" } }]) assert.notEqual(scope(patch), scope());
});
