import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("../../app/dashboard/agent/AgentClient.tsx", import.meta.url), "utf8");
const ast = ts.createSourceFile("AgentClient.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function compileCallback(name: string) {
  let declaration: ts.FunctionDeclaration | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) declaration = node;
    ts.forEachChild(node, visit);
  };
  visit(ast);
  assert.ok(declaration, name);
  return ts.transpileModule(`(${declaration.getText(ast)})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText.trim().replace(/;$/, "");
}
const compiled = compileCallback("applyCurrentPublishMediaEverywhere");
const compiledRemoval = compileCallback("removePublishMediaEverywhere");

function harness(overrides: Record<string, unknown> = {}) {
  const media = { id: "second-image", kind: "image", url: "https://media.test/second.jpg" };
  const calls: unknown[][] = [], notices: string[] = [], saving: string[] = [], feedback: Array<{ tone: string; message: string; skipped?: string; scope: string; removed?: boolean } | null> = [];
  const confirmations: Record<string, unknown>[] = [], indices: number[] = [];
  const pendingRemoval: { current: string | null } = { current: null };
  const deps = {
    currentPublishMediaRecord: media, activePreviewChannel: "siteWeb", preparedChannels: ["siteWeb", "instagram"],
    publishMediaPreview: { kind: "image", activeIndex: 1 }, publishMediaActiveIndex: 1,
    selectedPreparedAction: { id: "publication" }, canEditSelectedPublication: true, publishMediaUploadState: "idle",
    scheduledEditSession: null, publishMediaApplyScope: "actor/account/publication/siteWeb/1",
    publishMediaRemovalScope: "actor/account/publication/siteWeb", pendingRemoval, publishImageCount: 2,
    confirmInrcy: async (options: Record<string, unknown>) => { confirmations.push(options); return true; },
    setPublishMediaActiveIndex: (index: number) => indices.push(index),
    setPublishMediaApplyFeedback: (value: typeof feedback[number]) => feedback.push(value),
    setPublishMediaUploadState: (value: string) => saving.push(value), setNotice: () => {},
    savePublishMediaPatch: async (...args: unknown[]) => { calls.push(args); return { appliedChannels: ["instagram"], unchangedChannels: ["site_web"], skippedChannels: [] }; },
    showNotice: (value: string) => notices.push(value), i18nT: (key: string) => key, boosterT: (key: string) => key,
    agentChannelLabel: (channel: string) => channel, apiChannelToUi: { site_web: "siteWeb" }, runtimeT: () => "",
    getLocalizedErrorMessage: (error: Error) => error.message, locale: "fr-FR", ...overrides,
  };
  const apply = vm.runInNewContext(`(function(deps){with(deps){return ${compiled};}})`)(deps) as (mutation?: "append" | "replace") => Promise<void>;
  const remove = vm.runInNewContext(`(function(deps){with(deps){return ${compiledRemoval};}})`)(deps) as () => Promise<void>;
  return { apply, remove, calls, notices, saving, media, feedback, confirmations, indices, pendingRemoval };
}

test("remove everywhere confirms once and submits only the visible image or video on the current publication", async () => {
  for (const kind of ["image", "video"]) {
    const activeIndex = kind === "image" ? 1 : 0;
    const record = { id: "visible-" + kind, kind, storagePath: "account/original-" + kind };
    const h = harness({
      currentPublishMediaRecord: record, publishMediaPreview: { kind, activeIndex },
      publishImageCount: kind === "image" ? 2 : 0, publishMediaActiveIndex: 4,
    });
    const pending = h.remove();
    assert.equal(h.calls.length, 0);
    await Promise.all([pending, h.remove()]);
    assert.equal(h.confirmations.length, 1);
    assert.equal(h.confirmations[0].variant, "danger");
    assert.equal(h.confirmations[0].confirmLabel, "media_remove_everywhere");
    assert.deepEqual(structuredClone(h.calls), [[null, "remove", {
      actionId: "publication", channel: "siteWeb", mediaIndex: activeIndex, removalTarget: record,
      requireExactTarget: true, applyToAllChannels: true,
    }]]);
    assert.deepEqual(h.indices, [0]);
    assert.deepEqual(h.saving, ["saving", "idle"]);
    assert.equal(h.feedback.at(-1)?.message, "media_remove_all_done");
    assert.equal(h.feedback.at(-1)?.removed, true);
    assert.equal(h.feedback.at(-1)?.scope, "actor/account/publication/siteWeb");
    assert.equal(h.pendingRemoval.current, null);
  }
});

test("cancelled or stale removal confirmations cannot start a mutation", async () => {
  const cancelled = harness({ confirmInrcy: async () => false });
  await cancelled.remove();
  const stale = harness();
  const pending = stale.remove();
  assert.equal(stale.confirmations.length, 1);
  // The modal effect clears the pending scope if the item or account changes.
  stale.pendingRemoval.current = null;
  await pending;
  for (const h of [cancelled, stale]) {
    assert.equal(h.pendingRemoval.current, null);
    assert.deepEqual(h.calls, []);
    assert.deepEqual(h.indices, []);
    assert.deepEqual(h.saving, []);
    assert.deepEqual(h.feedback, []);
  }
});

test("busy, read-only, empty and single-channel states do not offer a destructive confirmation", async () => {
  for (const patch of [{ publishMediaUploadState: "saving" }, { canEditSelectedPublication: false },
    { preparedChannels: ["siteWeb"] }, { currentPublishMediaRecord: null }, { selectedPreparedAction: null },
    { activePreviewChannel: null }, { publishMediaPreview: null }]) {
    const h = harness(patch);
    await h.remove();
    assert.deepEqual(h.confirmations, []);
    assert.deepEqual(h.calls, []);
  }
});

test("removal distinguishes updated channels, a scheduled draft, protected destinations and no changes", async () => {
  for (const scheduled of [false, true]) {
    const h = harness({
      scheduledEditSession: scheduled ? { action: { id: "publication" } } : null,
      savePublishMediaPatch: async () => ({ appliedChannels: ["site_web", "instagram"], unchangedChannels: [],
        skippedChannels: [{ channel: "snapchat", code: "premium_required" }] }),
    });
    await h.remove();
    assert.equal(h.feedback.at(-1)?.message, scheduled ? "media_remove_all_pending" : "media_remove_all_success");
    assert.equal(h.feedback.at(-1)?.tone, "success");
    assert.equal(h.feedback.at(-1)?.skipped, "media_apply_skipped");
  }
  const unchanged = harness({ savePublishMediaPatch: async () => ({ appliedChannels: [], unchangedChannels: ["site_web"], skippedChannels: [] }) });
  await unchanged.remove();
  assert.equal(unchanged.feedback.at(-1)?.tone, "info");
  assert.equal(unchanged.feedback.at(-1)?.message, "media_remove_all_unchanged");
  assert.deepEqual(unchanged.indices, []);
});

test("failed or unreported removal never advances the preview or reports success", async () => {
  for (const missingReport of [false, true]) {
    const h = harness({ savePublishMediaPatch: async () => {
      if (missingReport) return undefined;
      throw new Error("media_remove_all_missing");
    } });
    await h.remove();
    assert.equal(h.feedback.at(-1)?.tone, "error");
    assert.equal(h.feedback.at(-1)?.message, missingReport ? "publish_media_remove_failed" : "media_remove_all_missing");
    assert.equal(h.feedback.at(-1)?.scope, "actor/account/publication/siteWeb/1");
    assert.deepEqual(h.indices, []);
    assert.deepEqual(h.saving, ["saving", "idle"]);
  }
});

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
