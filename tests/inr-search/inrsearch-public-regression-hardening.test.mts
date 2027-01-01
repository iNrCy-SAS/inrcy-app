import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { getEmbedActusLabels } from "../../app/embed/actus/_lib/i18n.ts";
import { modules } from "../sites/import-ai.fixture.mjs";

const root = process.cwd();

function read(relativePath: string) {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

test("website embeds renew private booster and universal media URLs from durable storage references", () => {
  const render = read("app/embed/actus/_lib/render.ts");
  const mediaRoute = read("app/embed/actus/media/route.ts");
  const helper = read("lib/embedActusMedia.ts");

  assert.match(render, /article\.video_path/);
  assert.match(render, /metadataVideo\.storagePath/);
  assert.match(render, /metadataVideo\.bucket/);
  assert.match(render, /buildStableEmbedActusMediaUrl/);
  assert.match(helper, /"booster", "inrcy-pro-media"/);
  assert.match(helper, /createHmac\("sha256"/);
  assert.match(mediaRoute, /verifyEmbedActusMediaToken/);
  assert.match(mediaRoute, /parsedLegacyReference\?\.bucket === "booster"/);
  assert.match(mediaRoute, /createSafeStorageSignedUrl/);
  assert.doesNotMatch(render, /Vidï¿½o|actualitï¿½|prï¿½cï¿½dente/);
  const { renderEmbedHtml } = modules()("app/embed/actus/_lib/render.ts") as typeof import("../../app/embed/actus/_lib/render.ts");
  const html = renderEmbedHtml({
    title: "Actualités", language: "fr", layout: "list", font: "site", theme: "white",
    articles: [{ title: "Vidéo de l’atelier", video_url: "https://media.example.test/atelier.mp4" }],
  });
  assert.equal(getEmbedActusLabels("fr").videoUnavailable, "Vidéo indisponible");
  assert.match(html, /<div class="mediaFallback"[^>]*>Vidéo indisponible<\/div>/u);
});

test("the iNrSearch information panel remains readable and has no directory settings", () => {
  const source = read("app/dashboard/settings/_components/InrSearchSettingsContent.tsx");
  const css = read("app/dashboard/_components/ChannelParametersDialog.module.css");
  const information = source.slice(source.indexOf("  const parameters = "), source.indexOf("  return <>"));

  assert.match(source, /parametersLabel: i18nT\("search_information"\)/);
  assert.match(source, /parametersIcon: "info"/);
  assert.match(source, /parametersAlwaysVisible: true/);
  assert.match(information, /i18nT\("a_quoi_sert_inr_apos_search_c32318a6"\)/);
  assert.match(information, /i18nT\("search_intro"\)/);
  assert.match(information, /i18nT\("search_explainer"\)/);
  assert.match(information, /lineHeight: 1\.7/);
  assert.doesNotMatch(information, /<(?:button|input|select|form)\b|directoryButton|whiteSpace: "nowrap"/);
  assert.match(css, /\.content\s*\{[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto/);
  assert.match(css, /\.content button,\.content select,\.content input,\.content textarea[^}]*max-width:\s*100%/);
});

test("public iNrSearch logos can fall back from the account profile to the owner profile", () => {
  const publicData = read("lib/inrSearchPublic.ts");
  const logoHelpers = read("lib/profileLogo.ts");

  assert.match(publicData, /const accountProfile/);
  assert.match(publicData, /const ownerProfile/);
  assert.match(publicData, /const logoCandidates/);
  assert.match(publicData, /probeStorageObject/);
  assert.match(publicData, /objectState === "missing"/);
  assert.match(logoHelpers, /extractLogoPathFromUrl\(source\?\.logo_path/);
});

test("mobile iNrSearch always paints an opaque dark surface between horizontal scenes", () => {
  const page = read("app/entreprises/[slug]/page.tsx");
  const css = read("app/entreprises/[slug]/inrSearchPublic.module.css");
  const experience = read("app/entreprises/[slug]/InrSearchExperience.tsx");
  const marker = "/* iNrSearch — Étape 4 : surface mobile opaque et compositing sans flash blanc. */";
  const block = css.slice(css.indexOf(marker));

  assert.ok(block.startsWith(marker));
  assert.match(page, /html,body\{background:#050b2b!important/);
  assert.match(block, /\.orbitViewport\s*\{[\s\S]*#050b2b !important/);
  assert.match(block, /flex:\s*0 0 100% !important/);
  assert.match(block, /width:\s*100% !important/);
  assert.match(block, /-webkit-overflow-scrolling:\s*auto !important/);
  assert.match(experience, /item\.setAttribute\("aria-hidden", "true"\)/);
  assert.match(experience, /item\.setAttribute\("inert", ""\)/);
  assert.doesNotMatch(
    experience,
    /item\.setAttribute\("inert", ""\)[\s\S]{0,80}item\.removeAttribute\("inert"\)/,
  );
});

test("iNrSearch news renews publication media from durable storage before historical URLs", () => {
  const publicData = read("lib/inrSearchPublic.ts");

  assert.match(publicData, /collectImageStorageCandidates/);
  assert.match(publicData, /post\.storagePaths/);
  assert.match(publicData, /post\.publishableStoragePaths/);
  assert.match(publicData, /post\.socialFeedStoragePaths/);
  assert.match(publicData, /collectVideoStorageCandidates/);
  assert.match(publicData, /collectThumbnailStorageCandidates/);
  assert.match(publicData, /createSafeStorageSignedUrl\([\s\S]*MEDIA_SIGNED_URL_TTL_SECONDS/);
  assert.match(publicData, /const storageUrl = await resolveInrSearchStorageMediaUrl\(collectVideoStorageCandidates\(videoRecords\), media\.storage\)/);
  assert.match(publicData, /normalizeBoosterPublicationEvents\(events\.filter\([\s\S]*?scope\)/);
  assert.match(publicData, /newsStorageDependencies\(storageMediaDependencies, scope, id\)/);
  assert.match(publicData, /loadPublishedNews\(\{ accountId, pageUrl, requestedMedia \}\)/);
  assert.match(publicData, /normalizeDurableInrSearchPublications/);
  assert.match(publicData, /"inr-search-public-page-v7"/);
  assert.match(publicData, /if \(cachedPage\) return cachedPage/);
  assert.match(publicData, /return loadInrSearchPublicPageUncached\(slug\)/);
  assert.doesNotMatch(publicData, /inr_search_page_missing_do_not_cache/);
  const publicPage = read("app/entreprises/[slug]/page.tsx");
  assert.match(publicPage, /export const dynamic = "force-dynamic"/);
  assert.match(publicPage, /export const revalidate = 0/);
});

test("public iNrSearch news keeps all media contained and exposes video controls", () => {
  const showcase = read("app/entreprises/[slug]/InrSearchNewsShowcase.tsx");
  const css = read("app/entreprises/[slug]/inrSearchPublic.module.css");
  const marker = "/* === iNrSearch media framing hardening ===";
  const block = css.slice(css.indexOf(marker));

  assert.ok(block.startsWith(marker));
  assert.match(showcase, /className=\{styles\.newsOrbitFocusVideo\}[\s\S]{0,400}controls/);
  assert.match(showcase, /onClick=\{\(event\) => event\.stopPropagation\(\)\}/);
  assert.match(showcase, /!activePublication\.videoUrl \? <span className=\{styles\.newsOrbitFocusShade\}/);
  assert.match(block, /newsOrbitFocusMedia > img,[\s\S]*newsOrbitModalMedia video[\s\S]*object-fit:\s*contain !important/);
  assert.match(block, /object-position:\s*center center !important/);
  assert.match(block, /newsOrbitFocus:hover[\s\S]*transform:\s*none !important/);
});

test("public iNrSearch news uses one full stage and ten direct number controls", () => {
  const showcase = read("app/entreprises/[slug]/InrSearchNewsShowcase.tsx");
  const css = read("app/entreprises/[slug]/inrSearchPublic.module.css");
  const marker = "/* === iNrSearch news single-stage and direct-number navigation ===";
  const block = css.slice(css.indexOf(marker));

  assert.ok(block.startsWith(marker));
  assert.doesNotMatch(showcase, /styles\.newsOrbitSecondary/);
  assert.doesNotMatch(showcase, /<strong>\{publication\.title\}<\/strong>/);
  assert.doesNotMatch(showcase, /formatShortDate/);
  assert.match(showcase, /aria-current=\{index === activeIndex/);
  assert.match(block, /newsOrbitStage[\s\S]*grid-template-columns:\s*minmax\(0, 1fr\) !important/);
  assert.match(block, /newsOrbitRailItem\[data-active="true"\]/);
  assert.match(block, /grid-template-columns:\s*minmax\(0, 1fr\) !important/);
  assert.match(block, /newsOrbitRailItem > span:first-child[\s\S]*place-items:\s*center/);
  assert.match(block, /grid-template-columns:\s*repeat\(5, minmax\(0, 1fr\)\)/);
  assert.match(block, /newsOrbitModalMedia > img,[\s\S]*position:\s*absolute !important/);
  assert.match(block, /newsOrbitModalMedia > video[\s\S]*height:\s*100% !important/);
});

test("long presentation facts float without overlapping and news titles keep words whole", () => {
  const page = read("app/entreprises/[slug]/page.tsx");
  const css = read("app/entreprises/[slug]/inrSearchPublic.module.css");
  const marker = "/* Keep the two variable-length identity facts in normal flow while leaving";
  const block = css.slice(css.indexOf(marker));

  assert.ok(block.startsWith(marker));
  assert.match(page, /className=\{styles\.presentationFactRail\}/);
  assert.match(block, /\.presentationFactRail\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;[^}]*overflow-y:\s*auto;/);
  assert.match(block, /\.presentationFactRail\s*\{[^}]*gap:\s*42px;/);
  assert.match(block, /\.presentationFactRail \.presentationSatellite\[data-kind\]\s*\{[^}]*position:\s*relative !important;/);
  assert.doesNotMatch(block.split("@media (min-width: 901px) and (prefers-reduced-motion: reduce)")[0], /transform:\s*none !important;|animation:\s*none !important;/);
  assert.match(css, /@keyframes presentationSatelliteFloat/);
  assert.match(css, /\.presentationSatellite\[data-kind="strengths"\]\s*\{[^}]*transform:\s*rotate\(-4deg\) !important;/);
  assert.match(css, /\.presentationSatellite\[data-kind="availability"\]\s*\{[^}]*transform:\s*rotate\(4deg\) !important;/);
  assert.match(block, /\.newsOrbitFocusContent > strong\s*\{[^}]*overflow-wrap:\s*normal;[^}]*word-break:\s*normal;/);
});

test("successful iNrSearch deliveries have a durable text and media recovery path", () => {
  const publishRoute = read("app/api/booster/publish-now/route.ts");
  const publicData = read("lib/inrSearchPublic.ts");

  assert.match(publishRoute, /const inrSearchSnapshot = inrSearchSelected/);
  assert.match(
    publishRoute,
    /publicationInsert\.media_metadata\s*=\s*\{\s*inrSearch:\s*inrSearchSnapshot\s*\}/,
  );
  assert.match(publishRoute, /publishableStoragePaths/);
  assert.match(publicData, /from\("publication_deliveries"\)/);
  assert.match(publicData, /normalizeDurableInrSearchPublications/);
  assert.match(publicData, /mergeInrSearchPublicationFeeds/);
});
