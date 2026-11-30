import { readFileSync as readSubmissionSource } from "node:fs";
const submission = readSubmissionSource(new URL("../../app/dashboard/booster/publier/publicationSubmission.ts", import.meta.url), "utf8");
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import { durationReviewItems } from "../dashboard/booster-duration-readiness-fixture.mts";
import {
  canContinueWithIsolatedVideoPreparationFailures,
  isVideoPreparationReady,
  shouldRetryVideoVariantGeneration,
} from "../../lib/boosterVideoPreparationRecovery.ts";

const ROOT = new URL("../../", import.meta.url);

async function read(relativePath: string) {
  return await readFile(new URL(relativePath, ROOT), "utf8");
}

function validationReviews(source: string, items: ReturnType<typeof durationReviewItems>) {
  const ast = ts.createSourceFile("PublishValidationBoard.tsx", source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
  let expression: ts.Expression | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === "reviews") expression = node.initializer;
    ts.forEachChild(node, visit);
  };
  visit(ast); assert.ok(expression, "The real Validation aggregation must exist");
  const compiled = ts.transpileModule(`const reviews = ${expression.getText(ast)};`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const scope = { items, getMode: (channel: string) => channel === "gmb" ? "video" : "none", getSelectedImageKeys: () => [], imageKeys: [], videoPreviewUrl: "blob:fixture-video", optionWarningsByChannel: {}, t: (key: string) => key };
  return new Function(...Object.keys(scope), `${compiled}\nreturn reviews;`)(...Object.values(scope)) as Array<{
    item: ReturnType<typeof durationReviewItems>[number]; tone: string; messages: string[];
  }>;
}

test("missing or incompatible variants are recoverable", () => {
  assert.equal(shouldRetryVideoVariantGeneration([]), true);
  assert.equal(
    shouldRetryVideoVariantGeneration([{ reason: "variant_missing" }]),
    true,
  );
  assert.equal(
    shouldRetryVideoVariantGeneration([{ reason: "video_format_invalid" }]),
    true,
  );
  assert.equal(
    shouldRetryVideoVariantGeneration([{ reason: "video_duration_unknown" }]),
    true,
  );
});

test("hard duration constraints are not transcoded pointlessly", () => {
  assert.equal(
    shouldRetryVideoVariantGeneration([
      { reason: "video_duration_too_long" },
      { reason: "video_duration_too_short" },
      { reason: "video_duration_long_upload_not_allowed" },
    ]),
    false,
  );
  assert.equal(
    shouldRetryVideoVariantGeneration([
      { reason: "video_duration_too_long" },
      { reason: "variant_missing" },
    ]),
    true,
  );
});

test("a partial preparation can continue only when failures are isolated by channel", () => {
  assert.equal(
    isVideoPreparationReady({
      ok: true,
      status: "ready",
      invalidSignatures: [],
    }),
    true,
  );
  assert.equal(
    canContinueWithIsolatedVideoPreparationFailures({
      ok: false,
      status: "partial",
      invalidChannels: [
        { channel: "pinterest", reason: "video_duration_too_long" },
      ],
    }),
    true,
  );
  assert.equal(
    canContinueWithIsolatedVideoPreparationFailures({
      ok: false,
      status: "partial",
      invalidChannels: [{ reason: "video_duration_too_long" }],
    }),
    false,
  );
  assert.equal(
    canContinueWithIsolatedVideoPreparationFailures({
      ok: false,
      status: "failed",
      invalidChannels: [{ channel: "pinterest" }],
    }),
    false,
  );
});

test("publication and scheduling defer adaptations while keeping durable sources and legacy recovery", async () => {
  const modal = await read("app/dashboard/booster/publier/PublishModal.tsx");
  const publishRoute = await read("app/api/booster/publish-now/route.ts");
  assert.doesNotMatch([modal, submission].join("\n"), /startBackgroundVideoPrewarm/);
  assert.doesNotMatch([modal, submission].join("\n"), /prepareCutoverVideoVariants/);
  const immediatePublish = submission.slice(
    submission.indexOf("const runPublish = async"),
    submission.indexOf("const performSchedulePublication = async"),
  );
  assert.doesNotMatch(
    immediatePublish,
    /ensureCutoverVideoVariantsReady|prewarmPersistentMediaWorkspace/,
  );
  const scheduledPublish = submission.slice(submission.indexOf("const performSchedulePublication = async"));
  const sourceCheck = scheduledPublish.indexOf("await waitForPersistentWorkspaceReadiness(");
  const recordSchedule = scheduledPublish.indexOf("await postBoosterScheduledAction(");
  assert.ok(sourceCheck >= 0 && recordSchedule > sourceCheck);
  assert.match(modal, /await verifyPersistentWorkspaceSources\(sourceExpectations/);
  assert.doesNotMatch(scheduledPublish, /ensureCutoverVideoVariantsReady|prewarmPersistentMediaWorkspace/);
  assert.match(scheduledPublish, /if \(shouldBuildScheduleVideoFallback\)[\s\S]*preparePublicationVideoVariants\(/);
  assert.match(scheduledPublish, /videoSettingsByChannel: buildChannelUnknownRecord\(\s*scheduleVideoSettingsByChannel/);
  assert.match(publishRoute, /preparePublicationVariants\(\s*internalAsyncPreparationDispatch,?\s*\)/);
  assert.match(publishRoute, /preflightFailuresByChannel/);
  assert.match(publishRoute, /buildBoosterPublicationDispatchPlan/);
  assert.match(
    immediatePublish,
    /if \(shouldBuildVideoFallbackPayload\)[\s\S]*preparePublicationVideoVariants\(/,
  );
});

test("duration-invalid channels show one global refusal before dispatch and are reported as failed", async () => {
  const shared = await read(
    "app/dashboard/booster/publier/publishModal.shared.tsx",
  );
  const modal = await read("app/dashboard/booster/publier/PublishModal.tsx");
  const layer = await read(
    "app/dashboard/_components/DashboardBoosterModalLayer.tsx",
  );
  const validationBoard = await read(
    "app/dashboard/booster/publier/components/PublishValidationBoard.tsx",
  );

  assert.match(
    shared,
    /validateVideoDurationForChannel/,
  );
  assert.match(shared, /durationValidation\.message/);
  assert.match(shared, /durationValidation\.reason/);
  assert.match(shared, /mediaBlockers\.push\(message\)/);
  assert.match(submission, /const preflightFailedChannels = reviewItems/);
  assert.match(submission, /item\.blockerCodes\?\.\[0\]/);
  assert.match(
    modal,
    /<PublishValidationBoard\s+items=\{publishReadinessItems\}/,
  );
  assert.match(modal, /const publishReadinessItems = buildFinalReviewItems\(\s*buildPreparedPostsByChannel\(\)/);
  const invalid = validationReviews(validationBoard, durationReviewItems(31));
  const invalidGmb = invalid.find(review => review.item.channel === "gmb")!;
  assert.equal(invalidGmb.item.publishable, false);
  assert.ok(invalidGmb.item.mediaBlockerCodes.length > 0);
  assert.ok(invalidGmb.item.mediaBlockers.length > 0);
  assert.equal(invalidGmb.tone, "blocked", "The real duration policy reaches the global channel status");
  for (const message of invalidGmb.item.mediaBlockers) assert.ok(invalidGmb.messages.includes(message), "The refusal preserves its actionable duration explanation");
  assert.equal(invalid.find(review => review.item.channel === "facebook")!.tone, "ready", "A duration refusal remains isolated to its channel");
  const validGmb = validationReviews(validationBoard, durationReviewItems(30)).find(review => review.item.channel === "gmb")!;
  assert.equal(validGmb.item.publishable, true);
  assert.equal(validGmb.tone, "ready", "The same channel becomes ready at its valid duration boundary");
  assert.equal(validGmb.messages.length, 0);
  assert.equal((validationBoard.match(/<ReviewStatus\s/g) || []).length, 1, "The card renders exactly one aggregate status");
  assert.match(validationBoard, /data-channel-global-status data-tone=\{tone\}><ReviewStatus tone=\{tone\}/);
  assert.match(validationBoard, /aria-describedby=\{id\} aria-controls=\{id\}/);
  assert.match(validationBoard, /messages\.map\(\(message\) =>/);
  assert.match(validationBoard, /messages=\{messages\}/);
  assert.match(validationBoard, /role="tooltip"/);
  assert.match(layer, /mergePreflightFailuresIntoPublicationSummary/);
  assert.doesNotMatch(layer, /status:\s*"skipped"/);
});

test("only the durable preparation worker may generate variants and failures stay isolated", async () => {
  const route = await read("app/api/booster/publish-now/route.ts");
  assert.match(
    route,
    /preparePublicationVariants\(\s*internalAsyncPreparationDispatch,?\s*\)/,
  );
  assert.doesNotMatch(route, /preparePublicationVariants\(true\)/);
  assert.match(route, /Only the durable preparation worker may run FFmpeg/);
  assert.match(route, /preflightFailuresByChannel/);
  assert.match(route, /buildBoosterPublicationDispatchPlan/);
});

test("safe video preparation errors are no longer hidden as a generic action failure", async () => {
  const errors = await read("lib/userFacingErrors.ts");
  assert.match(errors, /variante vidéo/);
  assert.match(errors, /doit être préparée en mp4/);
  const safeBlock = errors.indexOf('"variante vidéo"');
  const genericPublishBlock = errors.indexOf('"photo upload failed"');
  assert.ok(safeBlock >= 0 && genericPublishBlock > safeBlock);
});


test("heavy work stays in prewarm while an explicit adaptation never falls back to the source", async () => {
  const prewarm = await read("app/api/media-pipeline/workspace/prewarm/route.ts");
  assert.match(
    prewarm,
    /allowsOriginalVideoFallback[\s\S]*sourceValidation\.ok/,
  );
  const route = await read("app/api/booster/publish-now/route.ts");
  const channelContext = await read(
    "app/api/booster/publish-now/publishNow.channel-context.ts",
  );
  const collectStart = route.indexOf("const collectInvalidVideoChannels");
  const collectEnd = route.indexOf(
    "// Only the durable preparation worker may run FFmpeg",
    collectStart,
  );
  assert.ok(collectStart >= 0 && collectEnd > collectStart);
  const adaptationValidation = route.slice(collectStart, collectEnd);
  assert.doesNotMatch(route, /requiresPreparedNetworkVideoVariant/);
  assert.doesNotMatch(adaptationValidation, /sourceValidation/);
  assert.match(adaptationValidation, /reason:\s*"video_variant_required"/);
  assert.match(route, /usesOriginalSource && sourceDirectlyPublishable/);
  assert.match(channelContext, /const usesOriginalSource = settings\.format === "original"/);
  const originalSelectionStart = channelContext.indexOf("if (usesOriginalSource) {");
  const variantSelectionStart = channelContext.indexOf(
    "const variant = getVariantForChannel(",
    originalSelectionStart,
  );
  assert.ok(originalSelectionStart >= 0 && variantSelectionStart > originalSelectionStart);
  const originalSelection = channelContext.slice(originalSelectionStart, variantSelectionStart);
  assert.match(
    originalSelection,
    /if \(usesOriginalSource\) \{\s*if \(channel !== "gmb"\) \{\s*return sourceValidation\.ok \? publicationVideo : null;\s*\}/,
  );
  assert.match(originalSelection, /const preparation = getGoogleBusinessVideoPreparationDecision\(\{/);
  assert.match(originalSelection, /if \(preparation\.action === "block"\) return null;/);
  assert.match(
    originalSelection,
    /if \(sourceValidation\.ok && preparation\.action === "direct"\) \{\s*return publicationVideo;\s*\}/,
  );
  assert.match(
    channelContext,
    /if \(!variant\?\.publicUrl \|\| !variant\?\.storagePath\) \{\s*return null;\s*\}/,
  );
  assert.doesNotMatch(route, /generationAttempted:\s*boolean/);
});

test("video variant planning deduplicates before the ten-signature cap", async () => {
  const server = await read("lib/boosterVideoVariantServer.ts");
  assert.match(server, /MAX_VARIANTS_PER_REQUEST = 10/);
  assert.match(
    server,
    /buildVideoTransformPlan\(params\.variants\)\.slice\([\s\S]*MAX_VARIANTS_PER_REQUEST/,
  );
  assert.doesNotMatch(
    server,
    /buildVideoTransformPlan\([\s\S]{0,80}params\.variants\.slice/,
  );
});

test("dedicated Google cached derivatives are validated without poisoning shared social variants", async () => {
  const server = await read("lib/boosterVideoVariantServer.ts");
  assert.match(server, /const validatesDedicatedChannel =/);
  assert.match(server, /const cachedValidation = validatesDedicatedChannel && variant\.channel/);
  assert.match(
    server,
    /if \(cachedValidation\.ok\) \{[\s\S]*readyVariants\.push\(cachedVariant\);[\s\S]*else \{[\s\S]*missingPlan\.push\(variant\)/,
  );
});
