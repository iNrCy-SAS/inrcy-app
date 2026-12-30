import { readFileSync as readSubmissionSource } from "node:fs";
const submission = readSubmissionSource(new URL("../../app/dashboard/booster/publier/publicationSubmission.ts", import.meta.url), "utf8");
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { getMetaImageMotionDuration } from "../../lib/metaImageMotionTiming.ts";
import {
  DEFAULT_INSTAGRAM_PUBLICATION_PREFERENCES,
  coerceInstagramPublicationPlacement,
  getEnabledInstagramPublicationPlacements,
  normalizeInstagramPublicationPreferences,
} from "../../lib/instagramPublicationPreferences.ts";

function read(relativePath: string) {
  return readFileSync(new URL(`../../${relativePath}`, import.meta.url), "utf8");
}

const editor = read(
  "app/dashboard/booster/publier/components/PublishContentEditorPanel.tsx",
);
const modal = read("app/dashboard/booster/publier/PublishModal.tsx");
const route = read("app/api/booster/publish-now/route.ts");
const foundations = read(
  "app/api/booster/publish-now/publishNow.foundations.ts",
);
const ingress = read("lib/boosterPublicationIngress.ts");
const motion = read("lib/instagramImageMotionVideo.ts");
const preferencesRoute = read(
  "app/api/integrations/instagram/publication-preferences/route.ts",
);
const channelWorkspace = read("app/dashboard/_components/DashboardChannelWorkspace.tsx");
const channelBubble = read("app/dashboard/_components/DashboardFluxBubble.tsx");
const publicationTypes = read("app/dashboard/_components/ChannelPublicationTypes.tsx");
const instagramHook = read("app/dashboard/_hooks/channels/useInstagramChannel.ts");
const dashboardClient = read("app/dashboard/DashboardClient.tsx");
const finalReview = read(
  "app/dashboard/booster/publier/components/PublishFinalReviewModal.tsx",
);
const scheduleReview = read("app/dashboard/_components/PublishScheduleModal.tsx");
const preferencesSql = read(
  "ops/sql/2026-09-07_instagram_publication_preferences.sql",
);
const preferencesPostflight = read(
  "ops/sql/2026-09-07_instagram_publication_preferences_postflight_read_only.sql",
);

test("Validation exposes Instagram formats and an independent Story option while Contents preserves Story-only protection", () => {
  const options=read('app/dashboard/booster/publier/components/PublishValidationChannelOptions.tsx');
  assert.match(options,/data-channel-validation-options=\{channel\}/);assert.match(options,/role="radiogroup"/);
  assert.match(options,/value="classic" checked=\{placement === "classic"\}/);assert.match(options,/value="reel" checked=\{placement === "reel"\}/);
  assert.match(options,/type="checkbox" checked=\{placement === "story" \|\| storyEnabled\}/);assert.match(options,/onPlacement\(value\)/);assert.match(options,/onStory\(event.target.checked\)/);
  assert.match(options,/publication_reel_duration_hint/);assert.match(options,/publication_story_duration_hint/);
  assert.doesNotMatch(editor,/MetaPublicationFormatControls|instagram_image_motion_notice|instagram_image_story_sequence_notice/);
  assert.match(editor,/const activeStoryOnly =/);assert.match(editor,/disabled=\{activeStoryOnly\}/);assert.match(editor,/data-meta-story-only-content/);
});

test("Instagram publication is blocked without the selected image or video in every mode", () => {
  assert.match(
    read("app/dashboard/booster/publier/publishModal.shared.tsx"),
    /const instagramMediaMissing =[\s\S]*?channel === "instagram"[\s\S]*?mediaMode === "none"[\s\S]*?mediaMode === "images" && !hasImage[\s\S]*?mediaMode === "video" && !hasVideo[\s\S]*?addMediaBlocker\([\s\S]*?"instagram_media_required"/,
  );
});

test("Classique is always enabled and remains the safe default", () => {
  assert.equal(DEFAULT_INSTAGRAM_PUBLICATION_PREFERENCES.defaultMode, "classic");
  assert.deepEqual(
    getEnabledInstagramPublicationPlacements(
      normalizeInstagramPublicationPreferences({
        reelsEnabled: false,
        storiesEnabled: false,
        defaultMode: "story",
      }),
    ),
    ["classic"],
  );
  assert.equal(
    coerceInstagramPublicationPlacement("reel", {
      ...DEFAULT_INSTAGRAM_PUBLICATION_PREFERENCES,
      reelsEnabled: false,
    }),
    "classic",
  );
  assert.match(publicationTypes, /mode: "classic", label: "instagram_classic_mode", checked: true/);
  assert.match(publicationTypes, /type="checkbox" checked=\{option\.checked\} disabled=\{busy \|\| option\.mode === "classic"\}/);
  assert.match(publicationTypes, /instagram_default_publication_mode/);
  assert.match(modal, /buildMetaPublicationSelection\(/);
  assert.match(foundations, /\["classic", "classique", "normal", "feed"\]/);
});

test("the Instagram bubble preserves format preferences and their load/save handlers", () => {
  const instagramBubble = channelWorkspace.slice(
    channelWorkspace.indexOf('case "instagram":'),
    channelWorkspace.indexOf('case "linkedin":'),
  );
  assert.match(instagramBubble, /publicationTypes: \{ value: ig\.instagramPublicationPreferences/);
  assert.match(instagramBubble, /onLoad: ig\.loadInstagramPublicationPreferences/);
  assert.match(instagramBubble, /onChange: ig\.saveInstagramPublicationPreferences/);
  assert.match(channelBubble, /connection\?\.publicationTypes && hasResource \? <ChannelPublicationTypes name=\{item\.name\} channel=\{item\.key\} settings=\{connection\.publicationTypes\}/);
  assert.match(publicationTypes, /then\(settings\.onLoad\)/);
  assert.match(publicationTypes, /await settings\.onChange\(patch\)/);
  assert.match(publicationTypes, /checked: settings\.value\.reelsEnabled, key: "reelsEnabled"/);
  assert.match(publicationTypes, /checked: settings\.value\.storiesEnabled, key: "storiesEnabled"/);
  assert.match(publicationTypes, /change\(\{ \[option\.key\]: event\.target\.checked \}\)/);
  assert.match(publicationTypes, /change\(\{ defaultMode: option\.mode \}\)/);
  assert.match(instagramHook, /const loadInstagramPublicationPreferences = useCallback/);
  assert.match(instagramHook, /const saveInstagramPublicationPreferences = useCallback/);
  assert.match(instagramHook, /\/api\/integrations\/instagram\/publication-preferences/);
});

test("Instagram mode preferences are account-scoped, preserved and atomic", () => {
  const updateRootSettingsStart = dashboardClient.indexOf(
    "const updateRootSettingsKey = useCallback(",
  );
  const updateRootSettingsEnd = dashboardClient.indexOf(
    "\nconst {",
    updateRootSettingsStart,
  );
  assert.notEqual(updateRootSettingsStart, -1);
  assert.notEqual(updateRootSettingsEnd, -1);
  const updateRootSettingsSource = dashboardClient.slice(
    updateRootSettingsStart,
    updateRootSettingsEnd,
  );
  const patchPreferencesStart = preferencesRoute.indexOf(
    "async function patchPreferences",
  );
  const patchPreferencesEnd = preferencesRoute.indexOf(
    "export const GET",
    patchPreferencesStart,
  );
  assert.notEqual(patchPreferencesStart, -1);
  assert.notEqual(patchPreferencesEnd, -1);
  const patchPreferencesSource = preferencesRoute.slice(
    patchPreferencesStart,
    patchPreferencesEnd,
  );
  const missingRpcDetectorStart = preferencesRoute.indexOf(
    "function isMissingAtomicRpc",
  );
  const missingRpcDetectorEnd = preferencesRoute.indexOf(
    "\nasync function getPreferences",
    missingRpcDetectorStart,
  );
  assert.notEqual(missingRpcDetectorStart, -1);
  assert.notEqual(missingRpcDetectorEnd, -1);
  const missingRpcDetector = preferencesRoute.slice(
    missingRpcDetectorStart,
    missingRpcDetectorEnd,
  );

  assert.match(preferencesRoute, /requireUser\(\)/);
  assert.match(preferencesRoute, /\.eq\("user_id", activeUserId\)/);
  assert.match(
    preferencesRoute,
    /inrcy_set_instagram_publication_preferences/,
  );
  assert.match(
    missingRpcDetector,
    /return error\.code === "PGRST202";/,
  );
  assert.doesNotMatch(missingRpcDetector, /42883|\.includes\s*\(/);
  assert.doesNotMatch(patchPreferencesSource, /\.from\("pro_tools_configs"\)/);
  assert.doesNotMatch(
    patchPreferencesSource,
    /\.(?:upsert|insert|update|delete)\s*\(/,
  );
  assert.match(
    patchPreferencesSource,
    /INSTAGRAM_PUBLICATION_PREFERENCES_MIGRATION_REQUIRED/,
  );
  assert.match(patchPreferencesSource, /\{ status: 503 \}/);

  assert.equal(
    (updateRootSettingsSource.match(/resolveActiveBrowserUserId\(user\.id\)/g) || [])
      .length,
    1,
  );
  assert.match(
    updateRootSettingsSource,
    /const scopedUserId = resolveActiveBrowserUserId\(user\.id\);[\s\S]*?\.eq\("user_id", scopedUserId\)[\s\S]*?user_id: scopedUserId/,
  );
  assert.match(
    dashboardClient,
    /key === "instagram" \|\| key === "facebook"[\s\S]*?currentChannel\.publicationPreferences[\s\S]*?preservedPublicationPreferences/,
  );
  assert.doesNotMatch(
    dashboardClient,
    /\[key\]: \{ \.\.\.currentChannel, \.\.\.nextChannel \}/,
  );
  assert.match(preferencesSql, /for update;/i);
  assert.match(preferencesSql, /security invoker/i);
  assert.match(preferencesSql, /set search_path = ''/i);
  assert.match(preferencesSql, /inrcy_can_access_account/);
  assert.match(
    preferencesSql,
    /for update;[\s\S]*?if not found then[\s\S]*?INSTAGRAM_PUBLICATION_PREFERENCES_ACCOUNT_FORBIDDEN/,
  );
  assert.match(
    preferencesSql,
    /update public\.pro_tools_configs[\s\S]*?returning config\.settings -> 'instagram' -> 'publicationPreferences'[\s\S]*?into v_result;[\s\S]*?if not found then[\s\S]*?INSTAGRAM_PUBLICATION_PREFERENCES_ACCOUNT_FORBIDDEN/,
  );
  assert.match(
    preferencesSql,
    /p_preferences is null[\s\S]{0,700}?then[\s\S]{0,180}?errcode = '22023'[\s\S]{0,180}?INSTAGRAM_PUBLICATION_PREFERENCES_INVALID/i,
  );
  assert.match(
    preferencesSql,
    /if jsonb_typeof\(v_root\) <> 'object' then[\s\S]{0,220}?errcode = 'P0001'[\s\S]{0,220}?INSTAGRAM_PUBLICATION_PREFERENCES_SETTINGS_INVALID/i,
  );
  assert.match(
    preferencesSql,
    /elsif jsonb_typeof\(v_instagram\) <> 'object' then[\s\S]{0,220}?errcode = 'P0001'[\s\S]{0,220}?INSTAGRAM_PUBLICATION_PREFERENCES_SETTINGS_INVALID/i,
  );
  assert.match(preferencesPostflight, /begin transaction read only;/i);
  assert.match(preferencesPostflight, /to_regprocedure/);
  assert.match(preferencesPostflight, /function_exists/);
  assert.match(preferencesPostflight, /function_empty_search_path/);
  assert.match(
    preferencesPostflight,
    /p\.proconfig @> array\['search_path=""'\]/,
  );
  assert.match(preferencesPostflight, /service_role_can_execute/);
  for (const privilege of ["SELECT", "INSERT", "UPDATE"]) {
    assert.match(
      preferencesPostflight,
      new RegExp(
        `has_table_privilege\\('authenticated', 'public\\.pro_tools_configs', '${privilege}'\\)`,
        "i",
      ),
    );
  }
  assert.match(preferencesPostflight, /from pg_policies/);
  assert.match(
    preferencesPostflight,
    /cmd in \('SELECT', 'INSERT', 'UPDATE', 'ALL'\)/,
  );
  assert.match(preferencesPostflight, /policyname,[\s\S]*?cmd,[\s\S]*?roles,[\s\S]*?qual,[\s\S]*?with_check/);
  assert.match(preferencesPostflight, /inrcy_can_access_account/);
  assert.match(preferencesPostflight, /authenticated_update_is_account_scoped/);
});

test("publish-now enforces account Instagram preferences only for Reel and Story", () => {
  const preflightHelperStart = route.indexOf(
    "async function getInstagramPlacementPreflightFailure",
  );
  const preflightHelperEnd = route.indexOf(
    "\nasync function publishNowHandler",
    preflightHelperStart,
  );
  assert.notEqual(preflightHelperStart, -1);
  assert.notEqual(preflightHelperEnd, -1);
  const preflightHelper = route.slice(preflightHelperStart, preflightHelperEnd);

  const requestGuardStart = route.indexOf(
    "const requestedInstagramPublicationSelection",
  );
  const requestGuardEnd = route.indexOf(
    "const dispatchableSelected",
    requestGuardStart,
  );
  assert.notEqual(requestGuardStart, -1);
  assert.notEqual(requestGuardEnd, -1);
  const requestGuard = route.slice(requestGuardStart, requestGuardEnd);

  assert.match(
    preflightHelper,
    /\.from\("pro_tools_configs"\)[\s\S]*?\.select\("settings"\)[\s\S]*?\.eq\("user_id", args\.userId\)[\s\S]*?\.maybeSingle\(\)/,
  );
  assert.match(
    preflightHelper,
    /normalizeInstagramPublicationPreferences\([\s\S]*?instagramSettings\.publicationPreferences/,
  );
  assert.match(
    preflightHelper,
    /isInstagramPublicationPlacementEnabled\(args\.placement, preferences\)/,
  );
  assert.match(
    preflightHelper,
    /if \(error\)[\s\S]*?instagram_publication_preferences_unavailable[\s\S]*?retryable: true/,
  );
  assert.match(
    preflightHelper,
    /instagram_publication_mode_disabled[\s\S]*?retryable: false/,
  );

  assert.match(
    requestGuard,
    /normalizeMetaPublicationSelection\(body\.instagramPublicationSettings\)/,
  );
  assert.match(
    requestGuard,
    /for \(const placement of requestedInstagramPlacements\)\s*\{\s*if \(placement === "classic"\s*\|\|\s*\(isolateScheduledChannelFailures && clientPreflightFailuresByTarget\[`instagram:\$\{placement\}`\]\)\) continue;\s*const instagramPreflightFailure =\s*await getInstagramPlacementPreflightFailure\(\{ userId, placement \}\)/,
  );
  assert.match(
    requestGuard,
    /if \(instagramPreflightFailure\s*&&\s*\(!isolateScheduledChannelFailures \|\| instagramPreflightFailure\.retryable !== true\)\)\s*\{\s*clientPreflightFailuresByTarget\[`instagram:\$\{placement\}`\] = instagramPreflightFailure;/,
  );
  assert.match(
    route,
    /const isolateScheduledChannelFailures =\s*selected\.length > 1 && Boolean\(asRecord\(body\.origin\)\.scheduledActionId\)/,
  );
  assert.ok(
    requestGuardStart < route.indexOf("enqueueBoosterPublication({"),
    "the server preference gate must run before durable ingress",
  );
});

test("validation and scheduled review keep Story warnings and Pinterest board details before a compact confirmation", () => {
  assert.match(
    modal,
    /const instagramStoryAlsoPublished =[\s\S]*?channel === "instagram" && instagramStoryEnabled;/,
  );
  assert.doesNotMatch(
    [modal, submission].join("\n"),
    /const instagramMediaOnly =[\s\S]*?resolveChannelMediaMode\(channel\) !== "none";/,
  );
  assert.match(modal, /instagram_review_media_only_warning/);
  assert.match(modal, /pinterest_review_board/);
  assert.match(finalReview, /details\?: string\[\]/);
  assert.match(finalReview, /role="alertdialog"/);
  assert.match(finalReview, /wizard_confirm_publication/);
  assert.doesNotMatch(finalReview, /<table|\.blockers\.map|\.warnings\.map/);
  assert.match(scheduleReview, /reviewWarnings/);
  assert.match(scheduleReview, /reviewDetails/);
  assert.match(scheduleReview, /showReviewSummary/);
  assert.match(scheduleReview, /createPortal\(/);
  assert.match(scheduleReview, /data-publish-schedule-dialog/);
});

test("new Instagram format settings survive immediate and scheduled durable dispatch", () => {
  assert.ok(
    (submission.match(/instagramPublicationSettings:/g) || []).length >= 2,
    "immediate and scheduled payloads must both carry the setting",
  );
  assert.match(ingress, /instagramPublicationSettings: body\.instagramPublicationSettings/);
  assert.match(route, /normalizeMetaPublicationSelection\(body\.instagramPublicationSettings\)/);
  assert.match(route, /channel === "instagram"[\s\S]*?getMetaTargetSettings\(target\.placement\)/);
  assert.match(route, /channel === "instagram" && targetInstagramPublicationSettings/);
  assert.match(foundations, /mediaType: story \? "STORIES" : "REELS"/);
  assert.match(foundations, /mediaOnly: story/);
});

test("ordered Instagram Reel images become one vertical MP4 while Reels retain their caption", () => {
  const instagramBranchStart = route.indexOf('if (ch === "instagram") {');
  const instagramBranchEnd = route.indexOf('if (ch === "linkedin") {', instagramBranchStart);
  assert.notEqual(instagramBranchStart, -1);
  assert.ok(instagramBranchEnd > instagramBranchStart);
  const instagramBranch = route.slice(instagramBranchStart, instagramBranchEnd);
  assert.match(
    instagramBranch,
    /instagramPublicationSettings &&[\s\S]*?mediaModeByChannel\[ch\] === "images"[\s\S]*?createInstagramImageMotionVideo/,
  );
  assert.match(instagramBranch, /instagram_image_motion_preparation_failed/);
  // Runtime boundaries, corrected retries and Story-only exemption are covered
  // by instagram-caption-native-validation.test.mts. This checks that dispatch
  // actually uses that same validated caption rather than rebuilding it later.
  assert.match(
    instagramBranch,
    /const instagramCaptionState = instagramPublicationSettings\?\.placement === "story"\s*\? null\s*:\s*getBoosterInstagramCaptionState\(channelPost, validatedInstagramCtaContext \?\?/,
  );
  assert.match(instagramBranch, /if \(instagramCaptionState\?\.issue\) \{[\s\S]*?await setDelivery\(ch, \{ status: "failed", error: issue\.message \}\);[\s\S]*?retryable: false[\s\S]*?continue;[\s\S]*?const instagramCaption = instagramCaptionState\?\.caption \|\| "";/);
  for (const publisher of ["instagramCreateVideoCheckpointWithTokenFallback", "instagramPublishVideoCheckpointWithTokenFallback", "instagramPublishImagesBestEffortWithTokenFallback"]) {
    assert.match(instagramBranch, new RegExp(`${publisher}\\(\\{[\\s\\S]*?caption: instagramCaption`));
  }
  assert.ok(instagramBranch.indexOf("const instagramCaption =") < instagramBranch.indexOf("createInstagramImageMotionVideo("), "invalid copy is rejected before a motion video is prepared");
  assert.doesNotMatch(instagramBranch, /caption:\s*(?:canonMessage|channelPost\.content|buildBoosterInstagramCaption\()/);
  assert.match(motion, /imageStoragePaths[\s\S]*?\.slice\(0, 5\)/);
  assert.match(motion, /const startMs = soundtrack\?\.startMs \?\? 0/);
  assert.match(motion, /buildMotionFilter\(framePaths\.length, durationSeconds, position, startMs\)/);
  assert.doesNotMatch(motion, /zoompan=/, "The video must preserve the approved vertical frame throughout the clip");
  assert.match(motion, /const startSeconds = startMs \/ 1000 \+ \(position\?\.index \?\? 0\) \* outputDurationSeconds/);
  assert.match(motion, /const OUTPUT_WIDTH = 1_080/);
  assert.match(motion, /const OUTPUT_HEIGHT = 1_920/);
  assert.match(motion, /getMetaImageMotionDuration\(imageStoragePaths\.length, args\.placement\)/);
  assert.equal(getMetaImageMotionDuration(5, "reel"), 15); assert.equal(getMetaImageMotionDuration(1, "story"), 4);
  assert.match(motion, /"libx264"/);
  assert.match(motion, /"aac"/);
  assert.match(motion, /loadAiMediaSoundtrack/);
  assert.match(motion, /upsert: false/);
});

test("Instagram image jobs keep one stable storage source across Reel and Story continuations", () => {
  assert.match(
    foundations,
    /usesInstagramDerivative[\s\S]*?\? imageSet\.publishableStoragePaths\.length[\s\S]*?\? imageSet\.publishableStoragePaths[\s\S]*?: imageSet\.storagePaths/,
  );
  assert.match(
    foundations,
    /storagePath:\s*storagePath \|\| undefined[\s\S]*?publicationReady:\s*Boolean\(storagePath\)/,
  );
  assert.match(
    route,
    /selected[\s\S]*?\.filter\(\(channel\) => mediaModeByChannel\[channel\] === "images"\)[\s\S]*?buildAsyncPreparedImagePayloads\([\s\S]*?channel,[\s\S]*?rawChannelImages,[\s\S]*?imageSet/,
  );
  assert.match(
    route,
    /instagramSourceStoragePaths[\s\S]*?createInstagramImageMotionVideo\([\s\S]*?imageStoragePaths:\s*instagramSourceStoragePaths/,
  );
});
