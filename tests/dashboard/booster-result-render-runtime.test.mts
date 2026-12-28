/* eslint-disable @typescript-eslint/no-explicit-any -- the TSX module is rendered through isolated framework adapters */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { IntlMessageFormat } from "intl-messageformat";
import * as storyRetry from "../../lib/publicationStorySequenceRetry.ts";
import { classifyBoosterPublicationResult } from "../../lib/boosterPublicationOutcome.ts";
import { isBoosterPublishFailureRetryable } from "../../lib/boosterPublicationPolicy.ts";
import { normalizeMetaPublicationRestrictionResult } from "../../lib/metaGraphErrorClassification.ts";

const nodeRequire = createRequire(import.meta.url);
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
let activeLocale = "fr-FR";
const catalogs = Object.fromEntries(["fr-FR", "en-GB", "es-ES", "it-IT", "de-DE", "nl-NL", "pt-PT", "th-TH", "zh-CN", "tr-TR"].map((locale) => [locale, JSON.parse(read(`messages/${locale}/booster.json`)) as Record<string, string>]));
const load = (path: string, dependencies: Record<string, any>, globals: Record<string, unknown> = {}) => {
  const exports: Record<string, any> = {};
  const code = ts.transpileModule(read(path), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText;
  const require = (name: string) => {
    if (name === "./metaGraphErrorClassification.ts") return load("lib/metaGraphErrorClassification.ts", {});
    if (name in dependencies) return dependencies[name];
    if (name === "react" || name === "react/jsx-runtime") return nodeRequire(name);
    throw new Error(`Unexpected renderer dependency: ${name}`);
  };
  new Function("require", "exports", ...Object.keys(globals), code)(require, exports, ...Object.values(globals));
  return exports;
};
const wizard = {
  __esModule: true,
  default: ({ children, footer }: any) => createElement("div", { "data-publish-wizard": true }, children, createElement("footer", null, footer)),
  PublishWizardScreen: ({ children }: any) => createElement("section", { "data-wizard-screen": "results" }, children),
};
const cssModule = { __esModule: true, default: new Proxy({}, { get: (_, key) => String(key) }) };
const intl = { useLocale: () => activeLocale, useTranslations: () => (key: string, values: Record<string, string | number> = {}) => new IntlMessageFormat(catalogs[activeLocale][key] || key, activeLocale).format(values) };
const userFacingErrors = load("lib/userFacingErrors.ts", {
  "@/lib/appLanguage": load("lib/appLanguage.ts", {}),
  "@/lib/publicationErrorFrench": load("lib/publicationErrorFrench.ts", {}),
  "@/lib/metaGraphErrorClassification": load("lib/metaGraphErrorClassification.ts", {}),
});
const resultDependencies = {
  "../_hooks/usePaidMediaAction": { __esModule: true, default: () => ({ paidActionsLocked: false, subscriptionLabel: "Mon abonnement", openSubscription() { assert.fail("Subscribed fixture must not open subscription"); } }) },
  "@/lib/inrcyDialog": { confirmInrcy: async () => false },
  "@/lib/publicationStorySequenceRetry": storyRetry,
  "./DashboardViewerAccessProvider": { useDashboardViewerAccess: () => ({ metaPilotEnabled: true }) },
  "@/lib/metaChannelUiAccess": { isMetaPilotChannelVisible: () => true },
  "next-intl": intl,
  "../booster/publier/components/PublishWizardFrame": wizard,
  "@/lib/publicationErrorFrench": load("lib/publicationErrorFrench.ts", {}),
  "@/lib/userFacingErrors": userFacingErrors,
  "@/lib/boosterPublicationStatus": load("lib/boosterPublicationStatus.ts", {}),
  "./PublishExecutionResultModal.module.css": cssModule,
  "./PublishExecutionProgress.module.css": cssModule,
  "./PublishExecutionProgress": load("app/dashboard/_components/PublishExecutionProgress.tsx", {
    "next-intl": intl, "./PublishExecutionProgress.module.css": cssModule,
    "@/lib/boosterPublicationStatus": load("lib/boosterPublicationStatus.ts", {}),
  }),
};
const resultModule = load("app/dashboard/_components/PublishExecutionResultModal.tsx", resultDependencies);
const Component = resultModule.default;
const Actions = resultModule.PublishExecutionResultActions;

const render = (summary: Record<string, unknown> | null, options: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(Component, {
  styles: {}, summary, onClose() {}, onOpenInrSend() {}, ...options,
}));
const renderCompactActions = (summary: Record<string, unknown> | null, publicationDestinations: Array<{ key: string; label: string }> = []) => renderToStaticMarkup(createElement(Actions, {
  summary, publicationDestinations, compact: true, onRetryFailed() {}, onOpenInrSend() {},
}));

test("a skipped YouTube destination explains the missing video without inviting a retry", () => {
  const youtube = {
    channel: "youtube_shorts", label: "YouTube", status: "skipped", code: "youtube_video_required",
    ok: false, retryable: false, error: "PRIVATE", blockers: ["PRIVATE"],
  };
  const summary = { entries: [{ channel: "facebook", label: "Facebook", status: "published", ok: true }, youtube] };
  for (const locale of Object.keys(catalogs)) {
    activeLocale = locale;
    try {
      const reason = catalogs[locale].requirement_youtube_video_required;
      const full = render(summary);
      const embedded = render(summary, { embedded: true });
      assert.equal(full.split(reason).length - 1, 1, locale);
      assert.ok(embedded.includes(`<p>${reason}</p>`), locale);
      assert.doesNotMatch(full + embedded, /PRIVATE|Merci de réessayer/);
      assert.ok(!render({ entries: [{ ...youtube, status: "failed" }] }).includes(reason));
    } finally { activeLocale = "fr-FR"; }
  }
});

test("Snapchat shows localized rejection details and reserves the moderation notice for confirmed uploads", () => {
  const snap = { channel: "snapchat", label: "Snapchat" };
  for (const locale of Object.keys(catalogs)) {
    activeLocale = locale;
    try {
      const notice = catalogs[locale].snapchat_spotlight_processing;
      const pending = render({ entries: [{ ...snap, ok: true, status: "processing" }] });
      assert.ok(pending.includes(notice), locale);
      assert.ok(!render({ entries: [{ ...snap, status: "processing", technicalStatus: "preparing" }] }).includes(notice));
      const code = "snapchat_spotlight_rejected";
      const failed = render({ entries: [{ ...snap, status: "failed", ok: false, code, error: "PRIVATE" }] });
      assert.ok(failed.includes(userFacingErrors.getLocalizedErrorMessage({ code }, locale)), locale);
      assert.ok(!failed.includes(notice));
      assert.doesNotMatch(failed, /PRIVATE|snapchat_spotlight_rejected/);
    } finally { activeLocale = "fr-FR"; }
  }
});

test("the real MPS result cards show separate localized account actions and retain successful channels", () => {
  const entries = [
    { channel: "facebook", targetKey: "facebook:classic", placement: "classic", label: "Facebook", ok: false, status: "failed", retryable: false, code: "facebook_identity_confirmation_required", error: "PRIVATE_PROVIDER_TOKEN Bearer secret" },
    { channel: "instagram", targetKey: "instagram:classic", placement: "classic", label: "Instagram", ok: false, status: "failed", retryable: false, code: "instagram_account_restricted", error: "PRIVATE_PROVIDER_TOKEN Bearer secret" },
    { channel: "gmb", label: "Google Business", ok: true, status: "published" },
    { channel: "site_web", label: "Site web", ok: true, status: "published" },
  ];
  for (const locale of Object.keys(catalogs)) {
    activeLocale = locale;
    try {
      const html = render({ entries }, { onRetryFailed() {} });
      for (const code of ["facebook_identity_confirmation_required", "instagram_account_restricted"]) {
        const copy = userFacingErrors.getLocalizedErrorMessage({ code }, locale);
        assert.ok(html.includes(copy), `${locale}: ${code}`);
      }
      assert.ok(html.includes(catalogs[locale].execution_result_account_action_retry));
      assert.doesNotMatch(html, /PRIVATE|Bearer|secret|OAuthException|2207050/);
      assert.match(html, /2\/4/);
    } finally { activeLocale = "fr-FR"; }
  }
});

test("standalone and shared result headers count every selected Meta placement and retain failed blocks", () => {
  const facebook = [
    { channel: "facebook", targetKey: "facebook:classic", placement: "classic", label: "Facebook", status: "published", ok: true },
    { channel: "facebook", targetKey: "facebook:story", placement: "story", label: "Facebook", status: "published", ok: true },
  ];
  const instagram = [
    { channel: "instagram", targetKey: "instagram:reel", placement: "reel", label: "Instagram", status: "published", ok: true },
    { channel: "instagram", targetKey: "instagram:story", placement: "story", label: "Instagram", status: "published", ok: true },
  ];
  for (const entries of [facebook, [...facebook, ...instagram]]) {
    const summary = { total: 1, successCount: 1, entries };
    const expected = new RegExp(`${entries.length}/${entries.length} publiés`);
    assert.match(render(summary), expected);
    assert.match(renderCompactActions(summary), expected);
  }
  const partial = { entries: [facebook[0], { ...facebook[1], status: "failed", ok: false }] };
  assert.match(render(partial), /1\/2 publié/);
  assert.match(renderCompactActions(partial), /1\/2 publié/);
});

test("real aggregation and both backend summaries carry 5/5 Story success into the result cards without offering retry", () => {
  function callable<T>(file: string, name: string): T {
    const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.ES2022, true);
    let found: ts.FunctionDeclaration | undefined;
    const visit = (node: ts.Node) => { if (ts.isFunctionDeclaration(node) && node.name?.text === name) found = node; ts.forEachChild(node, visit); };
    visit(source); assert.ok(found, name);
    const context = { cleanString: (value: unknown) => String(value ?? "").trim(), asRecord: (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value : {}, CHANNEL_LABELS: { facebook: "Facebook", instagram: "Instagram" }, getTargetResultLabel: (state: { placement: string }) => state.placement, classifyBoosterPublicationResult, isBoosterPublishFailureRetryable, normalizeMetaPublicationRestrictionResult };
    const code = ts.transpileModule(`return (${found.getText(source).replace(/^export\s+/, "")});`, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    return new Function(...Object.keys(context), code)(...Object.values(context));
  }
  const aggregate = callable<(channel: string, states: unknown[]) => Record<string, unknown>>("lib/boosterAsyncPublication.ts", "aggregateChannelTargetResults");
  const reference = "11111111-1111-4111-8111-111111111111";
  for (const channel of ["facebook", "instagram"]) for (const includeReel of [false, true]) {
    const storyResult = { ok: true, external_id: "story-1", story_ids: ["story-1", "story-2", "story-3", "story-4", "story-5"], story_sequence_resume_ref: reference, published_image_count: 5, expected_image_count: 5 };
    const states = [
      ...(includeReel ? [{ channel, placement: "reel", targetKey: channel + ":reel", status: "completed", result: { ok: true, external_id: "reel-confirmed" } }] : []),
      { channel, placement: "story", targetKey: channel + ":story", status: "completed", result: storyResult },
    ];
    const combined = aggregate(channel, states);
    assert.equal(combined.ok, true); assert.equal(combined.story_sequence_resume_ref, reference);
    assert.equal(combined.published_image_count, 5); assert.equal(combined.expected_image_count, 5);
    for (const [file, name] of [["lib/boosterAsyncPublication.ts", "buildAsyncPublicationSummary"], ["app/api/booster/publish-now/publishNow.foundations.ts", "buildResultsSummary"]]) {
      const summary = callable<(results: unknown, selected: string[]) => { entries: Array<Record<string, unknown>> }>(file, name)({ [channel]: combined }, [channel]);
      const storyEntry = summary.entries.find((entry) => entry.story_sequence_resume_ref === reference);
      assert.ok(storyEntry, "The Story target retains its own confirmation checkpoint");
      assert.deepEqual(storyRetry.publicationStorySequenceCounts(storyEntry), { confirmed: 5, expected: 5 });
      for (const embedded of [false, true]) {
        const html = render(summary, { embedded, onRetryFailed() {} });
        assert.match(html, /data-story-confirmed-count[^>]*>5\/5 Stories confirmées/);
        assert.doesNotMatch(html, /class="retryButton"|Retenter/);
      }
    }
  }
});

test("real result cards show confirmed Story counts for partial, complete and unconfirmed failures without inventing counts", () => {
  for (const embedded of [false, true]) for (const [confirmed, status, ok] of [[3, "failed", false], [5, "published", true], [0, "failed", false]] as const) {
    const html = render({ entries: [{ channel: "instagram", label: "Instagram", ok, status, published_image_count: confirmed, expected_image_count: 5 }] }, { embedded });
    assert.match(html, new RegExp(`data-story-confirmed-count[^>]*>${confirmed}/5 Stories confirmées`));
    assert.equal((html.match(/data-story-confirmed-count/g) || []).length, 1);
  }
  for (const invalid of [
    { published_image_count: -1, expected_image_count: 5 }, { published_image_count: 6, expected_image_count: 5 },
    { published_image_count: 1.5, expected_image_count: 5 }, { published_image_count: 3, expected_image_count: 0 },
    { published_image_count: 3, expected_image_count: 6 }, { published_image_count: "3", expected_image_count: 5 },
    { published_image_count: 3, expected_image_count: "5" }, { expected_image_count: 5, story_ids: ["one", "two", "three"] },
    { published_image_count: null, expected_image_count: 5 }, {},
  ]) for (const embedded of [false, true]) {
    assert.doesNotMatch(render({ entries: [{ channel: "facebook", label: "Facebook", ok: false, status: "failed", ...invalid }] }, { embedded }), /data-story-confirmed-count|Stories confirmées/);
  }
  assert.doesNotMatch(render({ entries: [{ channel: "gmb", label: "Google", ok: true, status: "published", published_image_count: 3, expected_image_count: 5 }] }), /Stories confirmées/);
});

test("a published Reel with a retryable incomplete Story sequence exposes targeted repair without resending a complete channel", () => {
  const entry = { channel: "instagram", label: "Instagram", ok: true, status: "published_with_warning", warning: "meta_placement_partial_failure", retryable: true, story_sequence_resume_ref: "10000000-0000-4000-8000-000000000001" };
  assert.match(renderCompactActions({ entries: [entry] }), /class="retryButton"/);
  assert.doesNotMatch(renderCompactActions({ entries: [{ ...entry, retryable: false }] }), /class="retryButton"/);
  assert.doesNotMatch(renderCompactActions({ entries: [{ ...entry, retryable: undefined }] }), /class="retryButton"/);
  assert.doesNotMatch(renderCompactActions({ entries: [{ ...entry, status: "published", warning: null }] }), /class="retryButton"/);
});

test("result renders real published channels, their logos and external destination without duplicating the CTA", () => {
  const html = render({ successCount: 1, entries: [{ channel: "facebook", label: "Facebook", ok: true, status: "published" }], channelLinks: { facebook: "https://www.facebook.com/example/posts/1" } }, { wizardSteps: ["channels", "content", "publication"] });
  assert.match(html, /1\/1 publié/);
  assert.match(html, /data-result-tone="published"/);
  assert.match(html, /src="\/icons\/facebook.png"/);
  assert.match(html, /Facebook — Publié/);
  assert.match(html, /href="https:\/\/www.facebook.com\/example\/posts\/1" target="_blank" rel="noopener noreferrer"/);
  assert.equal((html.match(/class="inrSendButton"/g) || []).length, 1);
  assert.match(html, /<footer>.*class="inrSendButton"/);
});

test("pending jobs with ok=true are never rendered as published", () => {
  const html = render({ successCount: 1, pendingCount: 1, entries: [{ channel: "tiktok", label: "TikTok", ok: true, status: "processing", warning_kind: "pending" }] });
  assert.match(html, /0\/1 publié/);
  assert.match(html, /data-result-tone="pending"/);
  assert.match(html, /TikTok — En attente/);
  assert.match(html, /Suivi en direct/);
  assert.doesNotMatch(html, /publication[s]? en ligne|TikTok — Publié|Tout est en ligne/);
});

test("each Meta format keeps its own result card, logo and count when another format on the same channel fails", () => {
  const entries = [
    { channel: "facebook", label: "Facebook", targetKey: "facebook:classic", placement: "classic", ok: true, status: "published" },
    { channel: "facebook", label: "Facebook", targetKey: "facebook:story", placement: "story", ok: false, status: "failed" },
    { channel: "instagram", label: "Instagram", targetKey: "instagram:reel", placement: "reel", ok: true, status: "published" },
    { channel: "instagram", label: "Instagram", targetKey: "instagram:story", placement: "story", ok: true, status: "processing" },
    { channel: "threads", label: "Threads", targetKey: "threads", threads_publication_mode: "ghost", ok: true, status: "published" },
  ];
  const destinations = ["facebook", "instagram", "threads"].map((key) => ({ key, label: key }));
  const summary = { entries, successCount: 3, failureCount: 1, pendingCount: 1 };
  for (const embedded of [false, true]) {
    const html = render(summary, { embedded, publicationDestinations: destinations });
    for (const [label, status] of [["Facebook · Classique", "Publié"], ["Facebook · Stories", "Échec"], ["Instagram · Reels", "Publié"], ["Instagram · Stories", "En attente"], ["Threads · Ghost", "Publié"]]) {
      assert.ok(html.includes(`${label} — ${status}`), `${label} retains ${status}`);
    }
    assert.equal((html.match(/src="\/icons\/facebook.png"/g) || []).length, 2);
    assert.equal((html.match(/src="\/icons\/instagram.jpg"/g) || []).length, 2);
    if (embedded) {
      assert.match(html, /data-channel="facebook:classic" data-status="published"/);
      assert.match(html, /data-channel="facebook:story" data-status="failed"/);
      assert.equal((html.match(/<li\b[^>]+data-channel=/g) || []).length, 5);
    } else {
      assert.match(html, /data-tone="published" data-channel="facebook" data-target-key="facebook:classic"/);
      assert.match(html, /data-tone="failed" data-channel="facebook" data-target-key="facebook:story"/);
      assert.equal((html.match(/class="channelCard"/g) || []).length, 5);
    }
  }
  assert.match(renderCompactActions(summary, destinations), /3\/5 publiés/);
});

test("known video rule codes render concrete localized requirements while provider diagnostics stay private", () => {
  const originalLocale = activeLocale;
  try {
    for (const locale of Object.keys(catalogs)) {
      activeLocale = locale;
      const message = (key: string, values: Record<string, string | number>) => new IntlMessageFormat(catalogs[locale][key], locale).format(values) as string;
      for (const channel of ["facebook", "instagram"]) {
        const label = `${channel === "facebook" ? "Facebook" : "Instagram"} · ${catalogs[locale].instagram_stories}`;
        const html = render({ entries: [{ channel, label: channel === "facebook" ? "Facebook" : "Instagram", placement: "story", targetKey: `${channel}:story`, ok: false, status: "failed",
          code: `${channel}_story_video_duration_out_of_range`, error: "Facebook — Story : la vidéo dure 69,58 s. private-provider-token=do-not-display" }] }, { embedded: true });
        assert.ok(html.includes(message("execution_result_video_duration_rule", { channel: label, min: 3, max: 60 })), locale);
        assert.ok(html.includes(message("execution_result_video_measured_duration", { duration: new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(69.58) })), locale);
        assert.doesNotMatch(html, /private-provider-token|do-not-display/);
      }
    }
    activeLocale = "fr-FR";
    for (const [code, placement, expected] of [
      ["facebook_vertical_duration_invalid", "story", "3 à 60 s"],
      ["facebook_reel_video_duration_out_of_range", "reel", "3 à 90 s"],
      ["facebook_story_video_resolution", "story", "540 × 960 px"],
      ["facebook_story_video_aspect_ratio", "story", "verticale au format 9:16"],
      ["facebook_story_video_frame_rate", "story", "24 à 60 images/s"],
      ["instagram_story_video_frame_rate", "story", "23 à 60 images/s"],
      ["instagram_story_video_size", "story", "100 Mo maximum"],
      ["instagram_story_video_width", "story", "1920 px maximum"],
      ["instagram_story_video_aspect_ratio", "story", "entre 0,1:1 et 10:1"],
    ]) {
      const channel = code.startsWith("facebook") ? "facebook" : "instagram";
      const html = render({ entries: [{ channel, label: channel, placement, code, ok: false, status: "failed", error: "private-provider-diagnostic" }] }, { embedded: true });
      assert.ok(html.includes(expected), code);
      assert.doesNotMatch(html, /private-provider-diagnostic/);
    }
  } finally { activeLocale = originalLocale; }
});

test("mixed outcomes preserve each status, expandable failure details and the targeted retry action", () => {
  const html = render({ successCount: 2, pendingCount: 1, failureCount: 1, retryableFailureCount: 1, entries: [
    { channel: "facebook", label: "Facebook", ok: true, status: "published" },
    { channel: "tiktok", label: "TikTok", ok: true, status: "queued" },
    { channel: "gmb", label: "Google Business", ok: false, status: "failed", error: "Une erreur empêche la publication." },
  ] }, { onRetryFailed() {}, retrying: true });
  assert.match(html, /1\/3 publié/);
  assert.match(html, /Facebook — Publié/);
  assert.match(html, /TikTok — En attente/);
  assert.match(html, /Google Business — Échec/);
  assert.match(html, /aria-expanded="false" aria-controls=/);
  assert.match(html, /class="retryButton" disabled="" aria-busy="true"/);
  assert.doesNotMatch(html, /Tout est en ligne/);
});

test("failed, skipped and warning outcomes remain distinct and an absent summary never announces success", () => {
  const failed = render({ allFailed: true, failureCount: 1, entries: [{ channel: "x", label: "X", status: "failed", ok: false }] });
  assert.match(failed, /0\/1 publié/);
  assert.match(failed, /data-result-tone="failed"/);
  assert.doesNotMatch(failed, /publication[s]? en ligne/);
  const skipped = render({ skippedCount: 1, entries: [{ channel: "youtube", label: "YouTube", status: "skipped", ok: false, blockers: ["Vidéo obligatoire"] }] });
  assert.match(skipped, /Non envoyé/);
  assert.match(skipped, /YouTube — Ignoré avant envoi/);
  assert.match(skipped, /Ajoutez une vidéo avant de publier/);
  const warning = render({ successCount: 1, warningCount: 1, entries: [{ channel: "pinterest", label: "Pinterest", status: "published_with_warning", ok: true, warning_message: "Un média n’a pas été publié." }] });
  assert.match(warning, /1\/1 publié/);
  assert.match(warning, /Publié avec avertissement/);
  assert.doesNotMatch(warning, /Tout est en ligne/);
  const empty = render(null);
  assert.match(empty, /Bilan de publication/);
  assert.doesNotMatch(empty, /avec succès|publication[s]? en ligne|Tout est en ligne/);
});

test("embedded results leave the single publication recap to the compact footer without another dialog or action bar", () => {
  const summary = { successCount: 1, retryableFailureCount: 1, entries: [
    { channel: "site_web", label: "Site Web", ok: true, status: "published" },
  ] };
  const destinations = [{ key: "site_web", label: "Site Web" }];
  const html = render(summary, { embedded: true, publicationDestinations: destinations, wizardSteps: ["channels", "content", "results"], onRetryFailed() {} });
  const footer = renderCompactActions(summary, destinations);
  assert.match(html, /class="resultBody immersive" data-result-tone="published"/);
  assert.doesNotMatch(html, /1\/1 publié|data-publication-hub-summary/);
  assert.equal((footer.match(/1\/1 publié/g) || []).length, 1);
  assert.equal((footer.match(/data-publication-hub-summary/g) || []).length, 1);
  assert.match(footer, /data-publication-result-footer/);
  assert.match(html, /Site web — Publié/);
  assert.equal((html.match(/data-publication-visual-hub/g) || []).length, 1);
  assert.doesNotMatch(html, /class="channelGrid"|class="channelCard"/);
  assert.doesNotMatch(html, /role="dialog"|aria-modal=|data-publish-wizard|data-wizard-screen|publish-result-close/);
  assert.doesNotMatch(html, /class="(?:overlay|shell|scrollSurface|standaloneFooter|inrSendButton|retryButton)"|data-publish-result-actions/);
  assert.doesNotMatch(html, /BOOSTER|🚀|Tout est en ligne/);
});

test("the shared result hub keeps all eleven destinations in their initial order and separates completed processing from ten successful publications", () => {
  const destinations = [
    ["site_web", "Site Web"], ["gmb", "Google Business"], ["inr_search", "iNr’Search"],
    ["facebook", "Facebook"], ["instagram", "Instagram"], ["threads", "Threads"],
    ["linkedin", "LinkedIn"], ["tiktok", "TikTok"], ["youtube_shorts", "YouTube"],
    ["pinterest", "Pinterest"], ["x", "X"],
  ].map(([key, label]) => ({ key, label }));
  const entries = destinations.map(({ key, label }, index) => ({ channel: key, label, ok: index !== 1, status: index === 1 ? "failed" : "published", error: index === 1 ? "Une erreur empêche la publication." : null })).reverse();
  const summary = { successCount: 10, failureCount: 1, entries, channelLinks: { facebook: "https://www.facebook.com/example/posts/1" } };
  const html = render(summary, { embedded: true, publicationDestinations: destinations });
  const footer = renderCompactActions(summary, destinations);
  assert.doesNotMatch(html, /10\/11 publiés|data-publication-hub-summary/);
  assert.equal((footer.match(/10\/11 publiés/g) || []).length, 1);
  assert.match(html, /Bilan prêt/);
  assert.equal((html.match(/<li\b/g) || []).length, 11);
  const renderedOrder = [...html.matchAll(/<li\b[^>]+data-channel="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(renderedOrder, destinations.map(({ key }) => key));
  assert.equal((html.match(/<li\b[^>]+data-status="published"/g) || []).length, 10);
  assert.equal((html.match(/<li\b[^>]+data-status="failed"/g) || []).length, 1);
  assert.match(html, /Google Business — Échec/);
  assert.match(html, /Google Business n’a pas pu publier/);
  assert.match(html, /aria-label="Voir Facebook"/);
  assert.match(html, /class="corePercent">100<span>%/);
  assert.doesNotMatch(html, /11\/11 publiés|Tout est en ligne/);
  assert.doesNotMatch(footer, /11\/11 publiés|Tout est en ligne/);
});

test("result aliases reuse their original destination and pending or missing channels never count as published", () => {
  const summary = { successCount: 2, pendingCount: 1, entries: [
    { channel: "youtube", label: "YouTube", ok: true, status: "published" },
    { channel: "google_business", label: "Google Business", ok: true, status: "processing" },
  ] };
  const destinations = [
    { key: "gmb", label: "Google Business" }, { key: "youtube_shorts", label: "YouTube" }, { key: "x", label: "X" },
  ];
  const html = render(summary, { embedded: true, publicationDestinations: destinations });
  const footer = renderCompactActions(summary, destinations);
  assert.equal((html.match(/<li\b/g) || []).length, 3);
  assert.doesNotMatch(html, /1\/3 publié|data-publication-hub-summary/);
  assert.equal((footer.match(/1\/3 publié/g) || []).length, 1);
  assert.match(html, /Bilan prêt/);
  assert.match(html, /data-complete="false"/);
  assert.match(html, /Google Business — En attente/);
  assert.doesNotMatch(html, /Google Business — Publié|X — Publié/);
  assert.equal((html.match(/<li\b[^>]+data-status="published"/g) || []).length, 1);
  assert.equal((html.match(/<li\b[^>]+data-status="pending"/g) || []).length, 2);
  assert.match(html, /X — En attente/);
  assert.match(footer, /<strong>2<\/strong><span>en traitement/);
});

test("unknown results stay pending while confirmed technical outcomes retain their real state", () => {
  const summary = { successCount: 4, entries: [
    { channel: "facebook", label: "Facebook", ok: true },
    { channel: "tiktok", label: "TikTok", ok: true, status: "awaiting_platform" },
    { channel: "gmb", label: "Google Business", ok: true, technicalStatus: "published" },
    { channel: "pinterest", label: "Pinterest", ok: true, technicalStatus: "failed" },
  ] };
  for (const embedded of [true, false]) {
    const html = render(summary, { embedded });
    assert.match(html, /Facebook — En attente/);
    assert.match(html, /TikTok — En attente/);
    assert.match(html, /Google Business — Publié/);
    assert.match(html, /Pinterest — Échec/);
    assert.doesNotMatch(html, /Facebook — Publié|TikTok — Publié|Pinterest — Publié/);
    if (embedded) {
      assert.doesNotMatch(html, /1\/4 publié|data-publication-hub-summary/);
      assert.match(renderCompactActions(summary), /1\/4 publié/);
    } else {
      assert.match(html, /1\/4 publié/);
    }
  }
});

test("the compact footer updates real publication counts and retry eligibility after a polled result changes", () => {
  const destinations = [{ key: "tiktok", label: "TikTok" }];
  const pending = { publicationId: "job-pending", successCount: 1, pendingCount: 1, entries: [
    { channel: "tiktok", label: "TikTok", ok: true, status: "processing" },
  ] };
  const before = renderCompactActions(pending, destinations);
  assert.match(before, /0\/1 publié/);
  assert.match(before, /<strong>1<\/strong><span>en traitement/);
  assert.doesNotMatch(before, /class="retryButton"/);

  const published = resultModule.mergePublicationResultSnapshot(pending, { entries: [
    { channel: "tiktok", label: "TikTok", ok: true, status: "published" },
  ] }, "job-pending");
  const after = renderCompactActions(published, destinations);
  assert.match(after, /1\/1 publié/);
  assert.doesNotMatch(after, /en traitement|class="retryButton"/);

  const failed = resultModule.mergePublicationResultSnapshot(pending, { entries: [
    { channel: "tiktok", label: "TikTok", ok: false, status: "failed", retryable: true },
  ] }, "job-pending");
  const failureFooter = renderCompactActions(failed, destinations);
  assert.match(failureFooter, /0\/1 publié/);
  assert.match(failureFooter, /class="retryButton"/);
  assert.match(failureFooter, /aria-label="Retenter 1 publication en échec"/);
  assert.doesNotMatch(failureFooter, /en traitement/);
});

test("exported result actions preserve retry eligibility, busy state and the iNrSend callback", () => {
  const renderActions = (options: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(Actions, {
    summary: { retryableFailureCount: 2 }, onOpenInrSend() {}, onRetryFailed() {}, ...options,
  }));
  const ready = renderActions();
  assert.equal((ready.match(/class="inrSendButton"/g) || []).length, 1);
  assert.match(ready, /Retenter 2 publications en échec/);
  assert.doesNotMatch(ready, /data-publication-hub-summary|class="footerRecap"/);
  assert.doesNotMatch(ready, /disabled=""/);
  assert.match(renderActions({ retrying: true }), /class="retryButton" disabled="" aria-busy="true"/);
  assert.doesNotMatch(renderActions({ summary: { retryableFailureCount: 0 } }), /class="retryButton"/);
  assert.doesNotMatch(renderActions({ onRetryFailed: undefined }), /class="retryButton"/);
  let retries = 0;
  let navigations = 0;
  const IsolatedActions = load("app/dashboard/_components/PublishExecutionResultModal.tsx", {
    ...resultDependencies, react: { ...nodeRequire("react"), useRef: () => ({ current: false }) },
  }).PublishExecutionResultActions;
  const actions = IsolatedActions({
    summary: { retryableFailureCount: 1 },
    onRetryFailed: () => { retries += 1; },
    onOpenInrSend: () => { navigations += 1; },
  });
  const buttons = actions.props.children.filter(Boolean);
  buttons.find((button: any) => button.props.className === "retryButton").props.onClick();
  buttons.find((button: any) => button.props.className === "inrSendButton").props.onClick();
  assert.equal(retries, 1);
  assert.equal(navigations, 1);
});

test("compact result actions retain full accessible retry wording and expose a short mobile label", () => {
  const html = renderToStaticMarkup(createElement(Actions, {
    summary: { retryableFailureCount: 1 }, compact: true, onRetryFailed() {}, onOpenInrSend() {},
  }));
  assert.match(html, /data-compact="true"/);
  assert.match(html, /aria-label="Retenter 1 publication en échec"/);
  assert.match(html, /class="actionCompactLabel" aria-hidden="true">1 échec/);
  assert.match(html, /Voir dans iNr’Send/);
});

test("mounting an embedded completed result never takes focus or changes document scrolling", () => {
  const effects: Array<() => void | (() => void)> = [];
  const forbidDocumentAccess = new Proxy({}, { get: (_, key) => assert.fail(`Embedded result accessed document.${String(key)}`) });
  const IsolatedResult = load("app/dashboard/_components/PublishExecutionResultModal.tsx", {
    ...resultDependencies,
    react: { ...nodeRequire("react"), useEffect: (effect: () => void | (() => void)) => effects.push(effect) },
  }, {
    document: forbidDocumentAccess,
    window: new Proxy({}, { get: (_, key) => assert.fail(`Embedded result accessed window.${String(key)}`) }),
    fetch: () => assert.fail("Completed results do not need polling"),
  }).default;
  renderToStaticMarkup(createElement(IsolatedResult, {
    styles: {}, embedded: true, summary: { successCount: 1, entries: [
      { channel: "site_web", label: "Site Web", ok: true, status: "published" },
    ] }, onClose() {}, onOpenInrSend() {},
  }));
  assert.ok(effects.length > 0, "the component must register its real effects");
  for (const effect of effects) effect()?.();
});

test("standalone results retain their scroll lock and restore prior focus on unmount", () => {
  const effects: Array<() => void | (() => void)> = [];
  const focusCalls: unknown[] = [];
  class Focusable {
    isConnected = true;
    focus(options: unknown) { focusCalls.push(options); }
  }
  const document = {
    activeElement: new Focusable(),
    documentElement: { style: { overflow: "auto" } },
    body: { style: { overflow: "scroll" } },
  };
  const IsolatedResult = load("app/dashboard/_components/PublishExecutionResultModal.tsx", {
    ...resultDependencies,
    react: { ...nodeRequire("react"), useEffect: (effect: () => void | (() => void)) => effects.push(effect) },
  }, { document, HTMLElement: Focusable }).default;
  renderToStaticMarkup(createElement(IsolatedResult, { styles: {}, summary: null, onClose() {}, onOpenInrSend() {} }));
  const cleanups = effects.map((effect) => effect());
  assert.equal(document.documentElement.style.overflow, "hidden");
  assert.equal(document.body.style.overflow, "hidden");
  for (const cleanup of cleanups.reverse()) cleanup?.();
  assert.equal(document.documentElement.style.overflow, "auto");
  assert.equal(document.body.style.overflow, "scroll");
  assert.deepEqual(focusCalls, [{ preventScroll: true }]);
});

test("standalone, embedded and compact results render localized copy and real ICU plurals in all ten languages", () => {
  const summary = { entries: [
    { channel: "site_web", label: "Site Web", status: "published", ok: true },
    { channel: "facebook", label: "Facebook", status: "published_with_warning", ok: true },
    { channel: "tiktok", label: "TikTok", status: "processing", ok: true },
    { channel: "x", label: "X", status: "failed", ok: false, retryable: true },
    { channel: "youtube", label: "YouTube", status: "skipped", ok: false },
  ] };
  try {
    for (const locale of Object.keys(catalogs)) {
      activeLocale = locale;
      const format = (key: string, values: Record<string, string | number> = {}) => new IntlMessageFormat(catalogs[locale][key], locale).format(values) as string;
      const html = render(summary, { onRetryFailed() {} });
      const embedded = render(summary, { embedded: true });
      const footer = renderCompactActions(summary);
      assert.ok(html.includes(format("execution_result_compact_count", { count: 2, total: 5 })), locale);
      assert.ok(footer.includes(format("execution_result_compact_count", { count: 2, total: 5 })), locale);
      assert.ok(html.includes(format("execution_result_published_warning")), locale);
      assert.ok(html.includes(format("execution_result_not_sent")), locale);
      assert.ok(embedded.includes(format("execution_result_ready")), locale);
      assert.ok(footer.includes(format("execution_result_retry", { count: 1 })), locale);
      for (const output of [html, embedded, footer]) {
        assert.doesNotMatch(output, /execution_(?:result|progress)_|\{count[,}]|\{channel\}/, locale);
        if (locale !== "fr-FR") assert.doesNotMatch(output, /Bilan prêt|en traitement|à revoir|Retenter|canaux en échec|Publié avec avertissement|Site Web/, locale);
      }
    }
    activeLocale = "en-GB";
    assert.match(renderCompactActions({ retryableFailureCount: 2 }), /Retry 2 failed posts/);
    assert.match(render({ entries: [{ channel: "facebook", label: "Facebook", status: "published", ok: true }] }), /1\/1 published/);
  } finally {
    activeLocale = "fr-FR";
  }
});

test("English failure details localize known error classes and video requirements without showing provider diagnostics", () => {
  activeLocale = "en-GB";
  try {
    const known = render({ entries: [{ channel: "facebook", label: "Facebook", status: "failed", ok: false, error: "rate limit exceeded" }] });
    assert.match(known, /The service is busy right now/);
    assert.doesNotMatch(known, /Le service est|Merci de/);
    const unknown = render({ entries: [{ channel: "youtube", label: "YouTube", status: "skipped", ok: false, blockers: ["Vidéo obligatoire, format vertical 9:16"] }] });
    assert.match(unknown, /Add a vertical video in 9:16 format/);
    assert.doesNotMatch(unknown, /Vidéo obligatoire|<details\b|Technical details/);
  } finally {
    activeLocale = "fr-FR";
  }
});

test("all ten result locales keep raw errors, warnings and blockers out of markup and tooltips while preserving internal payloads", () => {
  const summary = { entries: [
    { channel: "facebook", label: "Facebook", status: "failed", ok: false, retryable: true, error: "TypeError: private-response client_secret=sensitive-example at /var/app/private.ts:45:9" },
    { channel: "youtube", label: "YouTube", status: "skipped", ok: false, blockers: ["Réponse privée du fournisseur à diagnostiquer", "opaque_provider_failure_reason"] },
    { channel: "pinterest", label: "Pinterest", status: "published_with_warning", ok: true, warning: "private provider response not intended for customers" },
  ] };
  const snapshot = structuredClone(summary);
  try {
    for (const locale of Object.keys(catalogs)) {
      activeLocale = locale;
      for (const options of [{}, { embedded: true, publicationDestinations: [{ key: "facebook", label: "Facebook" }, { key: "youtube", label: "YouTube" }, { key: "pinterest", label: "Pinterest" }] }]) {
        const html = render(summary, options);
        assert.doesNotMatch(html, /sensitive-example|private-response|TypeError|client_secret|opaque_provider|Réponse privée|not intended for customers|\/var\/app/, locale);
        const fallback = new IntlMessageFormat(catalogs[locale].execution_result_blocker_message, locale).format({ channel: "YouTube" }) as string;
        assert.ok(html.includes(fallback), locale);
      }
      assert.deepEqual(summary, snapshot, "diagnostic payload remains available internally");
    }
  } finally { activeLocale = "fr-FR"; }
});
