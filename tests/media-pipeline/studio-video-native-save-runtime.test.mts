import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { createTranslator } from "next-intl";
import { userFacingErrorsFixture } from "../helpers/user-facing-errors-fixture.mts";
import { persistStudioVideoRetouch, prepareStudioVideoRetouchSource, recoverStudioVideoRetouch, type StudioVideoRetouchRecoveryState } from "../../lib/studioVideoRetouchPersistence.ts";

const i18nT = createTranslator({ locale: "fr-FR", messages: JSON.parse(readFileSync(new URL("../../messages/fr-FR/shell.json", import.meta.url), "utf8")) });

const filename = "app/dashboard/_components/MediaVideoRetoucher.tsx";
const source = readFileSync(filename, "utf8"), ast = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let initializer: ts.Expression | undefined;
const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(ast) === "save") initializer = node.initializer; ts.forEachChild(node, visit); };
visit(ast); assert.ok(initializer);
const code = ts.transpileModule(`const handler = ${initializer.getText(ast)};`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;

function harness(onSaved?: (value: unknown, options: { isCurrent: () => boolean }) => unknown) {
  const source = { name: "A.mp4" }, state = { source, format: "9_16", adaptationMode: "cover_crop", channel: "site_web", mounted: true };
  const calls: unknown[][] = [], saveState = { current: state }, saveLock = { current: false };
  const variables = { source, format: state.format, adaptationMode: state.adaptationMode, channel: state.channel, saving: false,
    i18nT, getSafeClientErrorMessage: userFacingErrorsFixture.getClientUserFacingErrorMessage,
    saveState, saveLock, savedCopy: { current: null }, onSaved, initialContext: null, sourceVariants: [], sourceMatchesInitial: false, acceptMode: "library",
    setSaving: (value: boolean) => calls.push(["busy", value]), setSaved: (value: boolean) => calls.push(["saved", value]), setError: (value: string) => calls.push(["error", value]) };
  const run = new Function(...Object.keys(variables), `${code}\nreturn handler;`)(...Object.values(variables)) as (options?: { isCurrent?: () => boolean }) => Promise<boolean>;
  return { run, calls, saveState, saveLock };
}

test("actual native save requires a persisted media ID before marking a standalone retouch saved", async () => {
  for (const receipt of [undefined, { mediaId: "output-owned-id" }]) {
    const fixture = harness(async () => receipt);
    assert.equal(await fixture.run(), Boolean(receipt));
    assert.equal(fixture.calls.some(call => call[0] === "saved"), Boolean(receipt));
    assert.deepEqual(fixture.calls.filter(call => call[0] === "busy"), [["busy", true], ["busy", false]]);
    assert.equal(fixture.saveLock.current, false);
  }
});

test("actual native save rejects duplicate concurrent execution and a changed source after await", async () => {
  let resolve!: (value: { mediaId: string }) => void;
  const fixture = harness(() => new Promise(done => { resolve = done; }));
  const first = fixture.run();
  assert.equal(await fixture.run(), false);
  fixture.saveState.current = { ...fixture.saveState.current, source: { name: "B.mp4" } };
  resolve({ mediaId: "saved-A" });
  assert.equal(await first, false);
  assert.equal(fixture.calls.some(call => call[0] === "saved"), false);
  assert.equal(fixture.saveLock.current, false);
});

test("actual native save does not apply late success after scope invalidation or unmount", async () => {
  for (const unmount of [false, true]) {
    let resolve!: (value: { mediaId: string }) => void, active = true;
    const fixture = harness(() => new Promise(done => { resolve = done; }));
    const pending = fixture.run({ isCurrent: () => active });
    if (unmount) fixture.saveState.current.mounted = false; else active = false;
    resolve({ mediaId: "saved-A" });
    assert.equal(await pending, false);
    assert.equal(fixture.calls.some(call => call[0] === "saved"), false);
    assert.equal(fixture.saveLock.current, false);
    if (unmount) assert.deepEqual(fixture.calls.filter(call => call[0] === "busy"), [["busy", true]]);
  }
});

test("actual native failure clears its operation lock and retains the unsaved form", async () => {
  const fixture = harness(async () => { throw new Error("native save failed"); });
  assert.equal(await fixture.run(), false);
  const publicError = userFacingErrorsFixture.getClientUserFacingErrorMessage(new Error("native save failed"), i18nT("media_ui_e2056e9248"));
  assert.notEqual(publicError, "native save failed", "the technical save diagnostic must stay private");
  assert.deepEqual(fixture.calls, [["busy", true], ["error", ""], ["error", publicError], ["busy", false]]);
  assert.equal(fixture.saveLock.current, false);
});

test("standalone video stays open and reselecting saved settings restores the verified status without another upload", async () => {
  let nativeCalls = 0;
  const fixture = harness(async (_value, options) => {
    assert.equal("keepOpen" in options && options.keepOpen, true);
    nativeCalls++;
    return { mediaId: "owned-copy" };
  });
  assert.equal(await fixture.run(), true);
  assert.equal(await fixture.run(), true);
  assert.equal(nativeCalls, 1);
  assert.deepEqual(fixture.calls.filter(call => call[0] === "saved"), [["saved", true], ["saved", true]]);
});

test("the actual standalone Studio saver always prepares the variant even if a stale handoff requested deferred publication", async () => {
  const file = "app/dashboard/generer-media/MediaGeneratorStudioClient.tsx", text = readFileSync(file, "utf8");
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let initializer: ts.Expression | undefined;
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(tree) === "saveRetouchedVideo") initializer = node.initializer; ts.forEachChild(node, visit); };
  visit(tree); assert.ok(initializer);
  let transformed = 0, persisted = 0;
  const ports = {
    useCallback: (callback: unknown) => callback, handoff: null, scopeRef: { current: { mounted: true, actorUserId: "actor-a", activeAccountId: "account-a" } },
    videoRetouchRecoveryRef: { current: { attempts: [] } }, recoverStudioVideoRetouch: async () => null,
    router: { replace() { throw new Error("keepOpen must not navigate"); } }, deliverReturnedMedia() { throw new Error("standalone must persist"); },
    uploadFileToMediaLibrary() { throw new Error("existing source must not reupload"); },
    requestBoosterVideoTransforms: async () => { transformed++; return { ok: true, variants: [{ format: "9_16" }] }; },
    mergeVideoVariants: (_old: unknown, generated: unknown) => generated,
    persistStudioVideoRetouch: async (value: { variants: unknown[] }) => { persisted++; assert.deepEqual(value.variants, [{ format: "9_16" }]); return { id: "new-copy" }; },
    fetch() { throw new Error("helper owns network"); },
  };
  const code = ts.transpileModule(`const handler = ${initializer.getText(tree)};`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  const run = new Function(...Object.keys(ports), `${code}\nreturn handler;`)(...Object.values(ports));
  const result = await run({ source: { file: null, storagePath: "owned/source.mp4", url: "/api/media-library/content?id=A", name: "A.mp4", libraryItem: { id: "A" } }, format: "9_16", adaptationMode: "cover_crop", channel: "site_web", transformedVariants: [], deferTechnicalPreparationUntilPublish: true }, { keepOpen: true, isCurrent: () => true });
  assert.deepEqual(result, { mediaId: "new-copy" });
  assert.equal(transformed, 1); assert.equal(persisted, 1);
});

for (const local of [false, true]) for (const failure of ["confirmation", "upload"] as const) test(`the actual Studio saver resumes ${failure} uncertainty for a ${local ? "local" : "library"} video without repeating source preparation or upload`, async () => {
  const file = "app/dashboard/generer-media/MediaGeneratorStudioClient.tsx", text = readFileSync(file, "utf8");
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let initializer: ts.Expression | undefined;
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(tree) === "saveRetouchedVideo") initializer = node.initializer; ts.forEachChild(node, visit); };
  visit(tree); assert.ok(initializer);
  const id = "22222222-2222-4222-8222-222222222222", sourceId = "11111111-1111-4111-8111-111111111111";
  const variant = { channel: "site_web", format: "9_16", adaptationMode: "cover_crop", signature: "portrait-crop", target: { width: 720, height: 1280 },
    storagePath: "owned/output.mp4", publicUrl: "https://fixture.invalid/output", contentType: "video/mp4", size: 4, duration: 4 };
  const recovery: StudioVideoRetouchRecoveryState = { attempts: [] };
  let transformed = 0, uploaded = 0, sourceUploads = 0, confirmations = 0, allowRead = false;
  let metadata: Record<string, unknown> = {};
  const navigations: string[] = [];
  const ports = {
    useCallback: (callback: unknown) => callback, handoff: null,
    scopeRef: { current: { mounted: true, actorUserId: "actor-a", activeAccountId: "account-a" } },
    videoRetouchRecoveryRef: { current: recovery }, persistStudioVideoRetouch, prepareStudioVideoRetouchSource, recoverStudioVideoRetouch,
    router: { replace: (href: string) => navigations.push(href) }, deliverReturnedMedia() { throw new Error("standalone must persist"); },
    uploadFileToMediaLibrary: async (_file: File, options: { accountId: string; metadata: Record<string, unknown> }) => {
      assert.equal(options.accountId, "account-a"); uploaded++; metadata = options.metadata;
      if (options.metadata.studio_action === "retouch_video_source") {
        uploaded--; sourceUploads++;
        return { id: sourceId, bucket_name: "inrcy-pro-media", storage_path: "owned/source.mp4", signed_url: "/api/media-library/content?id=A" };
      }
      if (failure === "upload") throw new Error("upload acknowledgement lost");
      return { id };
    },
    requestBoosterVideoTransforms: async (args: { source: { bucket: string; storagePath: string } }) => {
      assert.equal(args.source.bucket, "inrcy-pro-media"); assert.equal(args.source.storagePath, "owned/source.mp4");
      transformed++; return { ok: true, variants: [variant] };
    },
    mergeVideoVariants: (_old: unknown, generated: unknown) => generated,
    fetch: async (url: string) => {
      if (url === variant.publicUrl) return new Response(new Uint8Array([1, 2, 3, 4]), { headers: { "Content-Type": "video/mp4" } });
      assert.equal(url, `/api/media-library/items?id=${id}`); confirmations++;
      return allowRead ? Response.json({ items: [{ id, user_id: "account-a", media_type: "video", size_bytes: 4, media_metadata: metadata }] }) : new Response(null, { status: 503 });
    },
  };
  const code = ts.transpileModule(`const handler = ${initializer.getText(tree)};`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  const run = new Function(...Object.keys(ports), `${code}\nreturn handler;`)(...Object.values(ports));
  const original = new File([new Uint8Array([5, 6, 7, 8])], "A.mp4", { type: "video/mp4" });
  const value = { source: { file: local ? original : null, storagePath: local ? null : "owned/source.mp4", url: local ? "blob:original" : "/api/media-library/content?id=A", name: "A.mp4", libraryItem: local ? null : { id: sourceId, bucket_name: "inrcy-pro-media" } },
    format: "9_16", adaptationMode: "cover_crop", channel: "site_web", transformedVariants: [], deferTechnicalPreparationUntilPublish: false };
  await assert.rejects(run(value, { isCurrent: () => true }));
  assert.deepEqual(navigations, []); assert.equal(transformed, 1); assert.equal(uploaded, 1);
  allowRead = true;
  if (failure === "confirmation") {
    assert.deepEqual(await run(value, { isCurrent: () => true }), { mediaId: id });
    assert.equal(confirmations, 2); assert.deepEqual(navigations, []);
  } else {
    await assert.rejects(run(value, { isCurrent: () => true }), /n’a pas été confirmé/);
    assert.equal(confirmations, 0); assert.deepEqual(navigations, []);
  }
  assert.equal(transformed, 1); assert.equal(uploaded, 1);
  assert.equal(sourceUploads, Number(local));
  assert.equal(value.source.libraryItem?.id, local ? undefined : sourceId);
  assert.equal(value.source.file, local ? original : null);
});
