import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import { chromium } from "@playwright/test";
import ts from "typescript";
import { IntlMessageFormat } from "intl-messageformat";
import { INR_AGENT_WORKSPACES } from "../../lib/inrAgentWorkspaces.ts";
import { inrAgentPublicationVideoPolicy } from "../../lib/inrAgentPublicationChannelSelection.ts";
import { canReviewCorrectedEditorialPreparation } from "../../lib/inrAgentEditorialManualReview.ts";
import { agentChannelLabel } from "../../app/dashboard/agent/_lib/agent.i18n.ts";

const sourceText = readFileSync(new URL("../../app/dashboard/agent/AgentClient.tsx", import.meta.url), "utf8");
const source = ts.createSourceFile("AgentClient.tsx", sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const css = readFileSync(new URL("../../app/dashboard/agent/agent.module.css", import.meta.url), "utf8").replace(/:global\(([^)]+)\)/g, "$1");
const catalog = JSON.parse(readFileSync(new URL("../../messages/fr-FR/agent.json", import.meta.url), "utf8"));
const headerSource = ts.createSourceFile("AgentWorkspaceHeader.tsx", readFileSync(new URL("../../app/dashboard/agent/_components/AgentWorkspaceHeader.tsx", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const headerFunction = headerSource.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "AgentWorkspaceHeader");
assert.ok(headerFunction);
const headerJs = ts.transpileModule(headerFunction.getText(headerSource).replace("export default ", ""), { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText;
const Header = new Function("React", "styles", "appStyles", "useTranslations", "INR_AGENT_WORKSPACES", "HelpButton", "DashboardAssistantTrigger", `${headerJs};return AgentWorkspaceHeader;`)(
  { createElement, Fragment }, new Proxy({}, { get: (_, name) => `workspaceHeader_${String(name)}` }), new Proxy({}, { get: (_, name) => String(name) }),
  () => (key: string) => key.split(".").reduce((value, part) => value?.[part], catalog.workspaces) || key,
  INR_AGENT_WORKSPACES, () => createElement("button", { type: "button" }, "?"), () => null,
);
const headerCss = readFileSync(new URL("../../app/dashboard/agent/_components/AgentWorkspaceHeader.module.css", import.meta.url), "utf8")
  .replace(/\.([_a-zA-Z][\w-]*)/g, ".workspaceHeader_$1");
// The channel map is a pure declaration. Extract it without loading the dashboard's Next aliases.
const configSource = ts.createSourceFile("agent.config.ts", readFileSync(new URL("../../app/dashboard/agent/_lib/agent.config.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const channelMap = configSource.statements.filter(ts.isVariableStatement).flatMap(statement => [...statement.declarationList.declarations])
  .find(node => node.name.getText(configSource) === "apiChannelToUi");
assert.ok(channelMap);
const bindings = new Map<string, ts.VariableDeclaration>();
let article: ts.JsxElement | undefined;
let reviewFooter: ts.JsxElement | undefined;
let filterEmpty: ts.JsxElement | undefined;
let failureNotice: ts.FunctionDeclaration | undefined;
let workingIndicator: ts.FunctionDeclaration | undefined;
let failureNoticeUses = 0;
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node)) bindings.set(node.name.getText(source), node);
  if (ts.isFunctionDeclaration(node) && node.name?.text === "PublicationFailureNotice") failureNotice = node;
  if (ts.isFunctionDeclaration(node) && node.name?.text === "AgentWorkingIndicator") workingIndicator = node;
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(source) === "PublicationFailureNotice") failureNoticeUses++;
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(source) === "article" &&
      node.openingElement.attributes.getText(source).includes("className={styles.publishPostCard}")) article = node;
  if (ts.isJsxElement(node) && node.openingElement.attributes.getText(source) === "className={styles.publicationFilterEmpty}") filterEmpty = node;
  if (ts.isJsxElement(node) && node.openingElement.attributes.getText(source).includes("styles.publishReviewFooter")) reviewFooter = node;
  ts.forEachChild(node, visit);
}
visit(source);
assert.ok(article, "render the production article and its real content branches");
assert.ok(reviewFooter, "render the production footer with all its sibling controls");
assert.ok(filterEmpty);
assert.ok(failureNotice);
assert.ok(workingIndicator);
const declaration = (name: string) => {
  const node = bindings.get(name);
  assert.ok(node, name);
  return `const ${node.getText(source)};`;
};

const compiled = ts.transpileModule(`const ${channelMap.getText(configSource)};
${failureNotice.getText(source)}
${workingIndicator.getText(source)}
function Publication(props) {
 const { publishPreparationState, publishFailureMessage, notice, scheduledEditSession, selectedPreparedAction,
   preparedChannelPreview, publishParagraphs, publishMediaPreview, activePublicationChannelEmpty, publishMediaOnly,
   activePreviewChannel = "site_web", pinterestBoardsError, noMatchingPublications = false, isInstantPublicationPreview = false } = props;
 const isPublishView = true, scheduledEditDirty = false, selectedPublicationRegenerating = false;
 const publishPreparationInProgress = publishPreparationState === "generating";
 const workspace = "publications", loadState = props.loadState || "ready", agentWorking = publishPreparationInProgress;
 const testNowKey = props.testNowKey, instantPublicationPreparing = isInstantPublicationPreview, hasCachedSettings = Boolean(props.hasCachedSettings);
 const agentWorkingLabel = i18nT("agent_working_preparing"), prepareProgress = { percent: 37 };
 const editorialGenerationActive = agentWorking, editorialQueueWaitingForCron = publishPreparationState === "queued";
 const activeAccountId = "fixture", publishPlacement = "story", manualPlanningOnly = false;
 const publicationVisibilityNow = Date.parse("2030-01-01T10:00:00Z");
 ${declaration("canRestoreEditorialPreparation")}
 const asRecord = value => value && typeof value === "object" ? value : null;
 ${["showEditorialCronWait", "workspaceStatus", "publishMediaRecoveryPending", "publishPreparationStatus", "showPublicationSpinner", "publicationAwaitingContent", "showGenerationProgress", "publicationPreparationMessage", "publicationErrorMessage", "publicationChannelMessage", "runtimeT", "libraryPolicy", "libraryExcluded", "libraryFallback", "libraryNotice", "publicationFeedbackMessage", "scheduledEditBanner", "publicationInfoBand"].map(declaration).join("\n")}
 return noMatchingPublications ? (${filterEmpty.getText(source)}) : (${article.getText(source)});
}`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText;
const Publication = new Function("canReviewCorrectedEditorialPreparation", "React", "styles", "i18nT", "inrAgentPublicationVideoPolicy", "agentChannelLabel", "PencilActionIcon", "exitScheduledEditSession", "AgentMediaImage", "renderRichInlineText", `${compiled};return Publication;`)(
  canReviewCorrectedEditorialPreparation,
  { createElement, Fragment }, new Proxy({}, { get: (_, name) => String(name) }),
  (key: string, values?: Record<string, string>) => values ? new IntlMessageFormat(catalog[key], "fr-FR").format(values) : catalog[key] || key,
  inrAgentPublicationVideoPolicy, agentChannelLabel,
  () => createElement("svg", { "aria-hidden": true }), () => {},
  ({ src, alt }: { src: string; alt: string }) => createElement("img", { src, alt }), (text: string) => text,
);

type State = { name: string; payload?: Record<string, unknown>; pending?: boolean; isInstantPublicationPreview?: boolean; publishPreparationState?: string; publishFailureMessage?: string; lastError?: string; notice?: string; scheduledEditSession?: object; activePublicationChannelEmpty?: boolean; publishMediaOnly?: boolean; activePreviewChannel?: string; pinterestBoardsError?: string; noMatchingPublications?: boolean };
const libraryVideo = {
  mediaChoice: "libraryVideo", libraryFallback: "video",
  video: { storagePath: "fixture/clip.mp4", kind: "video" },
  videoChannelExclusionSource: { storagePath: "fixture/clip.mp4" },
  videoChannelExclusions: [{ channel: "site_web" }, { channel: "facebook" }],
};
const states: State[] = [
  { name: "queued", pending: true, publishPreparationState: "queued" },
  { name: "generating", pending: true, publishPreparationState: "generating" },
  { name: "retry", pending: true, publishPreparationState: "retry", publishFailureMessage: "La préparation reprendra automatiquement." },
  { name: "ready-tiktok", publishPreparationState: "scheduling_retry", publishFailureMessage: catalog.publication_scheduling_tiktok_review, notice: "Réglages enregistrés." },
  { name: "ready" },
  { name: "scheduled-edit", scheduledEditSession: {}, notice: "Réglages enregistrés." },
  { name: "empty-channel", activePublicationChannelEmpty: true, notice: "Réglages enregistrés." },
  { name: "media-only", publishMediaOnly: true, notice: "Réglages enregistrés." },
  { name: "failed-generation", pending: true, publishPreparationState: "failed", publishFailureMessage: "La préparation a échoué." },
  { name: "failed-scheduling", publishPreparationState: "failed", publishFailureMessage: "La programmation a échoué." },
  { name: "pinterest", activePreviewChannel: "pinterest", pinterestBoardsError: "Tableau indisponible." },
  { name: "instant", pending: true, isInstantPublicationPreview: true },
  { name: "library-video", payload: libraryVideo },
  { name: "library-photo", payload: { libraryFallback: "image" } },
  { name: "library-ai", payload: { libraryFallback: "ai" } },
  { name: "accepted-media-recovery", pending: true, publishPreparationState: "retry", lastError: "Le média est en cours de finalisation ou de récupération. Les fichiers déjà créés sont conservés." },
  { name: "failed-manually-corrected", publishPreparationState: "failed", publishFailureMessage: "La préparation a échoué.",
    payload: { lastManualEdit: { editType: "publish_channel_text", editedAt: "2030-01-01T09:00:00Z" } } },
];

const preparedTitle = "Votre communication mérite de rayonner";
const preparedBody = "Du contenu utile pour votre entreprise.";
const placeholderTitle = "Publication iNr’Agent en préparation";
const placeholderBody = "iNr’Agent prépare ce contenu à l’avance selon vos critères.";
const image = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='800' height='600'%3E%3Crect width='800' height='600' fill='%23306488'/%3E%3C/svg%3E";
function renderPublication(state: State & { loadState?: string; testNowKey?: string; hasCachedSettings?: boolean }) {
  return renderToStaticMarkup(createElement(Publication, {
    ...state,
    selectedPreparedAction: {
      id: "publication", title: state.pending ? placeholderTitle : preparedTitle, summary: state.pending ? placeholderBody : preparedBody,
      automationKey: "publish", actionType: "publication", targetTool: "booster",
      status: state.publishPreparationState === "failed" ? "failed" : "pending_validation",
      scheduledFor: "2030-01-03T08:00:00Z", updatedAt: "2030-01-01T09:00:00Z",
      executionPolicy: "manual_validation", validationRequired: true, lastError: state.lastError,
      payload: { ...state.payload, editorialPlan: { state: state.pending || state.name === "failed-manually-corrected" ? "queued" : "ready" } },
    },
    preparedChannelPreview: state.pending ? null : { title: preparedTitle, body: preparedBody, hashtags: [] },
    publishParagraphs: state.pending ? [placeholderBody] : [preparedBody],
    publishMediaPreview: state.pending ? null : { url: image, kind: "image", activeIndex: 0, items: [{}], name: "Image de publication", typeLabel: "Image" },
  }));
}

const footerCode = ts.transpileModule(`function Footer({ messages, showFooterDate, canRestoreEditorialPreparation }) {
  const i18nT = key => messages[key], selected = { key: "publish" }, isPublishView = true, isCampaignView = false;
  const hasPreparedAction = true, selectedPreparedAction = {}, canEditSelectedPublication = true;
  const canReviewSelectedAction = !canRestoreEditorialPreparation, activePublicationReviewState = canRestoreEditorialPreparation ? "failed" : "pending";
  const publishValidationLabel = canRestoreEditorialPreparation ? messages.publication_status_failed : messages.publication_validation_pending;
  const selectedPublicationUsesTiktok = false, canReopenPublicationValidation = () => false, publicationVisibilityNow = 0;
  const scheduledEditSession = null, displayedPublicationScheduleItem = {}, selectedPublicationRegenerating = false;
  const canConfirmAdditionalChannels = false, selectedPublishChannels = ["facebook"], pendingPublicationChannels = [];
  const scheduleMutationState = "idle", actionMutationState = "idle", campaignDraftSaveState = "idle", validationScheduleState = "idle";
  const publicationRestoreState = "idle", tiktokSessionCheckState = "idle", publishMediaUploadState = "idle", publishSaveState = "idle";
  const publishRegeneration = null, savingDailymotionAudience = false, savingSnapchatMode = false, footerDateLabel = "24/11/2030 · 14:00";
  const CalendarMetaIcon = Icon, PencilActionIcon = Icon, SaveActionIcon = Icon, ShieldLineIcon = Icon, ValidateActionIcon = Icon, RefuseActionIcon = Icon;
  return (${reviewFooter.getText(source)});
}`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText;
const Footer = new Function("React", "styles", "Icon", footerCode + "; return Footer;")(
  { createElement, Fragment }, new Proxy({}, { get: (_, name) => String(name) }),
  () => createElement("svg", { width: 20, height: 20, "aria-hidden": true }),
);

function fixture(state: State, reviewMarkup?: string) {
  const header = renderToStaticMarkup(createElement(Header, { workspace: "publications", enabled: true, busy: false, preparing: false, prepareDisabled: false }));
  const cards = ["Liste des canaux", "Canal consulté", "Contenu", "Média", "Options"].map((label, index) =>
    `<article class="campaignInfoCard ${index === 4 ? "publicationFormatCard" : ""}"><small class="publicationCardHeading">${label}</small><span class="campaignInfoIcon">✦</span><span><strong>${index === 1 ? "Site web" : "Publication"}</strong></span></article>`).join("");
  return `<!doctype html><html lang="fr"><head><style>*{box-sizing:border-box}html,body{margin:0;min-height:100%;font-family:Arial,sans-serif}${css}${headerCss}</style></head>
  <body><main class="agentPage agentWorkspace" data-agent-workspace="publications"><section class="agentCanvas">${header}
  <div class="mainGrid"><div class="workColumn"><section class="previewCard previewCardNoFrame"><div class="previewBody">
  <div class="publishPreview"><nav class="publicationNavigation"><button>‹</button><strong>Publication 1 / 16</strong><button>›</button></nav>
  <div class="publishInfoGrid publishInfoGridWithFormat">${cards}</div>
  <div class="publishPostCarousel"><div class="publishPostStack">${renderPublication(state)}
  <div class="publishCtaStandalone"><div class="publishCtaLine"><span>CTA</span><strong>—</strong></div></div></div></div></div></div>
  ${reviewMarkup ?? '<footer class="previewMeta previewMetaPublish publishReviewFooter"><div class="dateItem"><strong>24 novembre à 14 h</strong></div><div class="publishFooterStatus"><strong>À valider</strong></div><div class="previewActions"><button>Valider</button></div></footer>'}
  </section></div></div></section></main></body></html>`;
}

test("the complete review label and neighbouring actions fit the publication footer in every language", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const languages = ["fr-FR", "nl-NL", "it-IT", "pt-PT", "de-DE", "en-GB", "es-ES", "tr-TR", "th-TH", "zh-CN"];
    const variants = languages.map(locale => {
      const messages = JSON.parse(readFileSync(new URL(`../../messages/${locale}/agent.json`, import.meta.url), "utf8"));
      return { locale, label: messages.publication_preparation_restore, markup: renderToStaticMarkup(createElement(Footer, {
        messages, canRestoreEditorialPreparation: true, showFooterDate: true,
      })) };
    });
    variants.push({ locale: "fr-FR", label: catalog.valider_be4220f7, markup: renderToStaticMarkup(createElement(Footer, {
      messages: catalog, canRestoreEditorialPreparation: false, showFooterDate: false,
    })) });
    await page.setContent(fixture({ name: "ready" }, variants[0].markup));
    for (const [width, height] of [[1707, 905], [2560, 1358], [1440, 900], [1280, 650], [1024, 768],
      [768, 1024], [761, 900], [760, 900], [501, 800], [390, 844], [320, 640]]) {
      await page.setViewportSize({ width, height });
      for (const { locale, markup, label } of variants) {
        const footer = page.locator(".publishReviewFooter");
        await footer.evaluate((element, next) => {
          document.documentElement.lang = next.locale;
          element.outerHTML = next.markup;
        }, { locale, markup });
        const primary = footer.getByRole("button", { name: label, exact: true });
        assert.equal(await primary.count(), 1, `${locale} at ${width}px — missing primary label`);
        const problems = await footer.evaluate(element => {
          const errors: string[] = [];
          const controls = [...element.querySelectorAll<HTMLElement>("button, .publishFooterStatus, .scheduledDateLabel")]
            .filter(control => control.getBoundingClientRect().width > 0);
          for (const [index, control] of controls.entries()) {
            const bounds = element.getBoundingClientRect();
            const box = control.getBoundingClientRect();
            if (box.left < Math.max(bounds.left, 0) - 1 || box.right > Math.min(bounds.right, innerWidth) + 1
                || box.top < bounds.top - 1 || box.bottom > bounds.bottom + 1) errors.push(control.className + " outside the footer");
            if (controls.slice(index + 1).some(other => {
              const next = other.getBoundingClientRect();
              return Math.min(box.right, next.right) - Math.max(box.left, next.left) > 1 &&
                Math.min(box.bottom, next.bottom) - Math.max(box.top, next.top) > 1;
            })) errors.push(control.className + " overlaps another control");
            if (control.matches("button:enabled")) {
              control.scrollIntoView({ block: "nearest", behavior: "instant" });
              const target = control.getBoundingClientRect();
              if (!control.contains(document.elementFromPoint(target.left + target.width / 2, target.top + target.height / 2))) {
                errors.push(control.className + " unreachable");
              }
            }
          }
          for (const button of element.querySelectorAll<HTMLButtonElement>(".previewActions > button")) {
            const box = button.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(button);
            if (innerWidth >= 1280 && button.classList.contains("publicationPreparationRestoreButton") &&
                range.getClientRects().length > 1) errors.push("unnecessary desktop wrapping");
            if ([...range.getClientRects()].some(r => r.left < box.left + 2 || r.right > box.right - 2 ||
                r.top < box.top || r.bottom > box.bottom)) errors.push(button.textContent + " overflows its button");
            if (box.height < 44 || parseFloat(getComputedStyle(button).fontSize) < 13) errors.push("unreadable action");
          }
          return errors;
        });
        assert.deepEqual(problems, [], `${locale} at ${width}px — ${problems.join(", ")}`);
        if (locale === "fr-FR") await primary.click({ trial: true, timeout: 2_000 });
      }
    }
  } finally { await browser.close(); }
});

test("the selected publication owns its messages and replaces the provisional content until prepared", () => {
  const cached = renderPublication({ name: "cached", loadState: "loading", hasCachedSettings: true });
  assert.ok(!cached.includes(catalog.synchronisation_60a2d2da));
  const checking = renderPublication({ name: "checking", loadState: "loading", testNowKey: "publish" });
  assert.ok(checking.includes(catalog.manual_credits_checking));
  assert.equal(failureNoticeUses, 1, "render each public error once");
  assert.match(sourceText, /status=\{isPublishView \? undefined : workspaceStatus\}/);
  assert.match(sourceText, /\{!isPublishView && notice &&/);
  assert.equal((sourceText.match(/\{publicationInfoBand\}/g) || []).length, 2, "the article and its mutually exclusive filtered empty state own the messages");
  for (const state of states) {
    const html = renderPublication(state);
    const expectedSpinners = ["queued", "generating", "instant"].includes(state.name) ? 1 : 0;
    assert.equal((html.match(/role="progressbar"/g) || []).length, expectedSpinners, state.name);
    assert.equal(html.includes('aria-valuenow="37"'), Boolean(state.isInstantPublicationPreview), state.name);
    assert.equal((html.match(/data-publication-info/g) || []).length, state.name === "ready" ? 0 : 1, state.name);
    assert.ok(!html.includes(placeholderTitle) && !html.includes(placeholderBody), state.name);
    if (!state.pending && !state.activePublicationChannelEmpty && !state.publishMediaOnly) {
      assert.ok(html.includes(preparedTitle) && html.includes(preparedBody), state.name);
    }
  }
  const readyWithError = renderPublication(states[3]);
  assert.equal((readyWithError.match(/role="alert"/g) || []).length, 1);
  assert.ok(readyWithError.includes(catalog.publication_scheduling_tiktok_review));
  assert.ok(readyWithError.includes(catalog.publication_scheduling_retry));
  const duplicate = renderPublication({ ...states[3], notice: catalog.publication_scheduling_tiktok_review });
  assert.equal(duplicate.split(catalog.publication_scheduling_tiktok_review).length - 1, 1);
  assert.ok(renderPublication(states[1]).includes("37%"));
  assert.equal((renderPublication(states[0]).match(/role="status"/g) || []).length, 1, "only the selected publication queue message is displayed");
  assert.equal((renderPublication(states[1]).match(/role="status"/g) || []).length, 1, "a live progress percentage replaces the generic preparation message");
  const filtered = renderPublication({ name: "filtered", noMatchingPublications: true, notice: "Réglages enregistrés." });
  assert.ok(filtered.includes("Réglages enregistrés.") && filtered.includes(catalog.publication_filter_empty));
  assert.equal(renderPublication(states[5]).split(catalog.quitter_l_edition_08b3f0cb).length - 1, 1);
  const recovering = renderPublication(states.find(state => state.name === "accepted-media-recovery")!);
  assert.ok(recovering.includes(catalog.publication_preparation_generating));
  assert.ok(!recovering.includes(catalog.publication_preparation_retry));
  assert.ok(!recovering.includes('role="alert"'), "an accepted render awaiting recovery is a preparation status, not a failure");
});

test("media fallback and exclusions are localized once and only for the prepared publication", () => {
  const video = renderPublication({ name: "library-video", payload: libraryVideo });
  const exclusion = catalog.publication_library_excluded.replace("{channels}", "Site Web, Facebook");
  assert.ok(video.includes(`${catalog.publication_library_fallback_video} ${exclusion}`));
  assert.equal((video.match(/role="status"/g) || []).length, 1);
  for (const fallback of ["image", "ai"]) {
    const html = renderPublication({ name: fallback, payload: { libraryFallback: fallback } });
    assert.ok(html.includes(catalog[`publication_library_fallback_${fallback}`]));
    assert.ok(!html.includes(exclusion));
  }
  for (const state of [{ name: "generating", pending: true, publishPreparationState: "generating" }, { name: "filtered", noMatchingPublications: true }]) {
    const html = renderPublication({ ...state, payload: libraryVideo });
    assert.ok(!html.includes(catalog.publication_library_fallback_video) && !html.includes(exclusion));
  }
});

test("the five controls, publication content and footer stay ordered and readable across screen sizes", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const viewport of [{ width: 2560, height: 1346 }, { width: 1440, height: 900 }, { width: 1280, height: 650 }, { width: 1024, height: 768 }, { width: 768, height: 1024 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport });
      try {
        for (const state of states) {
          await page.setContent(fixture(state));
          await page.locator(".publishInlineMediaStage img").evaluateAll(images => Promise.all(images.map(image => (image as HTMLImageElement).decode())));
          const geometry = await page.evaluate(() => {
            const rect = (selector: string) => {
              const r = document.querySelector(selector)?.getBoundingClientRect();
              return r && { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
            };
            return {
              nav: rect(".publicationNavigation")!, controls: rect(".publishInfoGrid")!,
              cards: [...document.querySelectorAll(".publishInfoGrid .campaignInfoCard")].map(node => node.getBoundingClientRect().bottom),
              hero: rect(".publishPostCard")!, band: rect("[data-publication-info]"),
              spinner: rect("[data-publication-spinner]"), status: rect("[data-publication-info] [role=status]"),
              title: rect(".publishTitleLine"), footer: rect(".publishReviewFooter")!, cta: rect(".publishCtaStandalone")!,
              scrollingPreview: (() => {
                const body = document.querySelector<HTMLElement>(".previewBody")!;
                return /auto|scroll/.test(getComputedStyle(body).overflowY) && body.scrollHeight > body.clientHeight + 1;
              })(),
              horizontalOverflow: document.documentElement.scrollWidth > innerWidth + 1,
            };
          });
          const context = `${viewport.width}x${viewport.height} ${state.name}: ${JSON.stringify(geometry)}`;
          assert.equal(geometry.horizontalOverflow, false, context);
          assert.equal(geometry.cards.length, 5, context);
          assert.ok(geometry.nav.bottom <= geometry.controls.top + 1, context);
          assert.ok(Math.max(...geometry.cards) <= geometry.hero.top + 1, context);
          const contentGap = geometry.hero.top - geometry.controls.bottom;
          assert.ok(contentGap >= -1 && contentGap <= 32, context);
          assert.ok(geometry.hero.height > 0, context);
          assert.ok(geometry.hero.bottom <= geometry.cta.top + 1, context);
          if (!geometry.scrollingPreview) assert.ok(geometry.cta.bottom <= geometry.footer.top + 1, context);
          // On desktop the preview body scrolls above a separate footer. Its
          // content may initially extend below that viewport; the entire CTA
          // must become visible through the real scroll owner without being
          // covered by the footer or another element.
          const cta = page.locator(".publishCtaStandalone");
          await cta.scrollIntoViewIfNeeded();
          const visibleCta = await cta.evaluate(node => {
            const box = node.getBoundingClientRect();
            const footer = document.querySelector(".publishReviewFooter")!.getBoundingClientRect();
            return { top: box.top, bottom: box.bottom, footerTop: footer.top,
              unobscured: [box.top + 2, box.top + box.height / 2, box.bottom - 2].every(y =>
                node.contains(document.elementFromPoint(box.left + box.width / 2, y))) };
          });
          const ctaContext = `${context}; scrolled CTA: ${JSON.stringify(visibleCta)}`;
          assert.ok(visibleCta.top >= 0 && visibleCta.bottom <= viewport.height + 1, ctaContext);
          assert.ok(visibleCta.bottom <= visibleCta.footerTop + 1, ctaContext);
          assert.ok(visibleCta.unobscured, ctaContext);
          if (geometry.spinner) {
            const spinner = geometry.spinner, hero = geometry.hero;
            assert.ok(Math.abs((spinner.left + spinner.right - hero.left - hero.right) / 2) <= 1, context);
            assert.ok(Math.abs((spinner.top + spinner.bottom - hero.top - hero.bottom) / 2) <= 1, context);
            assert.ok(geometry.status && geometry.status.top >= spinner.bottom, context);
          }
          if (geometry.band) {
            assert.ok(geometry.band.top >= geometry.hero.top - 1 && geometry.band.bottom <= geometry.hero.bottom + 1, context);
            assert.ok(geometry.band.left >= geometry.hero.left - 1 && geometry.band.right <= geometry.hero.right + 1, context);
            if (geometry.title) assert.ok(geometry.band.bottom <= geometry.title.top + 1, context);
            const messages = page.locator("[data-publication-info] [role=status], [data-publication-info] [role=alert]");
            assert.ok(await messages.count() > 0, context);
            for (const message of await messages.all()) {
              await message.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(error => {
                error.message = `${context}\n${error.message}`;
                throw error;
              });
              const unobscured = await message.evaluate(node => {
                const r = node.getBoundingClientRect();
                const topmost = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
                return r.width > 0 && r.height > 0 && node.contains(topmost);
              });
              assert.ok(unobscured, context);
            }
          }
        }
      } finally { await page.close(); }
    }
  } finally { await browser.close(); }
});
