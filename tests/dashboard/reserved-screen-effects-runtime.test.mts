import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { chromium, type Page } from "@playwright/test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, "../..");
const screens = {
  agenda: ["app/dashboard/agenda/AgendaClient.tsx", "AgendaClient", "rdvOpen,rdvSummary,rdvEventId,rdvMode,rdvRemindersEnabled,setRdvSummary,openCreateRdv,openEditRdv,selectedDate"],
  reviews: ["app/dashboard/e-reputation/EReputationReviewsClient.tsx", "EReputationReviewsClient", "replyText,selectedId,detailsOpen,refreshing,publishing,setReplyText,setPublishing,openDetails,items"],
  memory: ["app/dashboard/settings/_components/AiMemoryContent.tsx", "AiMemoryContent", "loaded,memory,analysisJob,analyzing,analysisProgress,workspaceSaving,hasWorkspaceChanges,setMissionRichField,setAnalysisProgress,discardAllWorkspaceChanges,saveWorkspace,companyCompletion,completionContext"],
} as const;

function compile(file: string, screen?: keyof typeof screens) {
  let source = readFileSync(path.join(root, file), "utf8");
  if (screen) {
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    let component: ts.FunctionDeclaration | ts.FunctionExpression | undefined;
    const visit = (node: ts.Node) => {
      if ((ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node)) && node.name?.text === screens[screen][1]) component = node;
      ts.forEachChild(node, visit);
    };
    visit(ast);
    const finalReturn = component?.body?.statements.findLast(ts.isReturnStatement);
    assert.ok(finalReturn, "Missing component return in " + file);
    // Keep the real component controller and every hook, replacing only its view.
    source = source.slice(0, finalReturn.getStart(ast)) + "window.screenState={" + screens[screen][2] + "}; return null;" + source.slice(finalReturn.end);
  }
  return ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
}
const packageSource = (name: string, file: string) => readFileSync(path.join(path.dirname(require.resolve(name + "/package.json")), "cjs", file), "utf8");
const sources: Record<string, string> = {
  react: packageSource("react", "react.production.js"),
  "react-dom": packageSource("react-dom", "react-dom.production.js"),
  "react-dom/client": packageSource("react-dom", "react-dom-client.production.js"),
  "react/jsx-runtime": packageSource("react", "react-jsx-runtime.production.js"),
  scheduler: packageSource("scheduler", "scheduler.production.js"),
};
for (const file of ["app/dashboard/_hooks/useInrAssistantLocalInterface.ts", "app/dashboard/_hooks/useInrAssistantLocalClose.ts", "app/dashboard/_hooks/useInrAssistantBusinessFormCommands.ts", "app/dashboard/_hooks/useInrAssistantRefresh.ts", "app/dashboard/_components/DashboardAssistantCommandContext.tsx", "app/dashboard/_components/DashboardAssistantScreenContext.tsx", "lib/inrAssistantLocalInterface.ts", "lib/inrAssistantBusinessFormUiCommands.ts", "lib/inrAssistantRequestClauses.ts", "lib/inrAssistantRefresh.ts", "app/dashboard/agenda/agenda.shared.ts", "lib/inrCalendarGoogleSyncConstants.ts", "lib/visioAppointmentLifecycle.ts", "lib/aiMemory.ts", "lib/businessDnaRichText.ts", "lib/businessWeeklySchedule.ts", "lib/aiPromptBudget.ts", "lib/businessDnaManualAnalysisJob.ts", "lib/businessDnaChannelAvailability.ts", "lib/reconcileSavedDraft.ts", "app/dashboard/e-reputation/review-page-cache.ts"]) sources[file] = compile(file);
// The live memory controller now calculates completion from these pure native
// modules. Load the real functions instead of an unmounted-view placeholder.
for (const file of ["lib/personalizationCompletion.ts", "lib/aiChannelCtaPreferences.ts", "lib/ctaPhoneNumbers.ts", "lib/boosterWhatsappCta.ts", "lib/siteWebChannel.ts", "lib/boosterCtaActions.ts", "lib/metaChannelUiAccess.ts", "lib/socialChannelRelease.ts"]) sources[file] = compile(file);

async function setup(page: Page, screen: keyof typeof screens, scenario = "") {
  await page.clock.install();
  await page.route("**/*", route => route.request().resourceType() === "document" ? route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }) : route.abort());
  await page.goto("https://reserved-screen.fixture.invalid/dashboard");
  await page.evaluate(({ bundled, screenFile, screenName, scenarioName }) => {
    Object.assign(window, { bundledSources: bundled, screenFile, screenName, scenario: scenarioName });
  }, { bundled: { ...sources, [screens[screen][0]]: compile(screens[screen][0], screen) }, screenFile: screens[screen][0], screenName: screen, scenarioName: scenario });
  await page.addScriptTag({ content: readFileSync(path.join(import.meta.dirname, "fixtures/reserved-screen-effects.js"), "utf8") });
  await page.waitForFunction("window.screenState || window.errors.length");
  assert.deepEqual(await page.evaluate("window.errors"), []);
}

test("agenda routed drafts survive settings hydration and request links do not reopen on form updates", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const scenario of ["new", "request"]) {
      const page = await browser.newPage();
      await setup(page, "agenda", scenario);
      await page.waitForFunction("window.screenState.rdvOpen && window.replaces.length === 1");
      await page.evaluate("window.screenState.setRdvSummary('Unsaved appointment')");
      await page.waitForFunction("window.screenState.rdvSummary === 'Unsaved appointment'");
      await page.evaluate("window.resolveSettings()");
      await page.waitForFunction("window.screenState.rdvRemindersEnabled === false");
      assert.equal(await page.evaluate("window.screenState.rdvSummary"), "Unsaved appointment");
      assert.equal(await page.evaluate("window.replaces.length"), 1);
      assert.deepEqual(await page.evaluate("window.errors"), []);
      await page.close();
    }
  } finally { await browser.close(); }
});

test("review refresh preserves a reply and keyboard navigation sees live busy and dirty state", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await setup(page, "reviews");
    await page.evaluate("window.screenState.openDetails(window.screenState.items[0])");
    await page.waitForFunction("window.screenState.detailsOpen");
    await page.evaluate("window.screenState.setReplyText('My unsaved reply')");
    await page.waitForFunction("window.screenState.replyText === 'My unsaved reply'");
    await page.evaluate("window.resolveReviews()");
    await page.waitForFunction("window.screenState.refreshing === false");
    assert.equal(await page.evaluate("window.screenState.replyText"), "My unsaved reply");
    await page.evaluate("window.screenState.setPublishing(true)");
    await page.waitForFunction("window.screenState.publishing");
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.evaluate("window.screenState.selectedId"), "google:locations/a/reviews/a");
    await page.evaluate("window.screenState.setPublishing(false);window.allowConfirm=false");
    await page.waitForFunction("!window.screenState.publishing");
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction("window.confirmations.length === 1");
    assert.equal(await page.evaluate("window.screenState.selectedId"), "google:locations/a/reviews/a");
    await page.evaluate("window.allowConfirm=true");
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction("window.screenState.selectedId === 'google:locations/a/reviews/b'");
    assert.notEqual(await page.evaluate("window.screenState.replyText"), "My unsaved reply");
    assert.deepEqual(await page.evaluate("window.errors"), []);
  } finally { await browser.close(); }
});

test("ADN saves only dirty drafts at fixed 30-second ticks and preserves newer edits", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await setup(page, "memory");
    await page.waitForFunction("window.screenState.loaded");
    assert.equal(await page.evaluate("window.screenState.companyCompletion.maxPoints"), 75);
    const writeCount = () => page.evaluate<number>("window.calls.filter(c=>c.method==='PUT').length");
    const editMission = (text: string) => page.evaluate(value => {
      const { screenState } = window as unknown as { screenState: { setMissionRichField: (content: { text: string; html: string }) => void } };
      screenState.setMissionRichField({ text: value, html: `<p>${value}</p>` });
    }, text);
    await page.clock.runFor(31_000);
    assert.equal(await writeCount(), 0, "A clean workspace makes no save request at the first tick");
    await editMission("New mission");
    await page.waitForFunction("window.screenState.hasWorkspaceChanges");
    await page.clock.runFor(20_000);
    assert.equal(await writeCount(), 0, "Editing has no immediate save");
    await page.evaluate("window.delayDnaWrite=true; window.screenState.setAnalysisProgress(9)");
    await editMission("Second edit");
    await page.waitForFunction("window.screenState.analysisProgress === 9");
    await page.clock.runFor(10_000);
    assert.equal(await writeCount(), 1, "The tick is fixed even after a recent edit");
    await page.waitForFunction("window.resolveDnaWrite && window.screenState.workspaceSaving");
    assert.equal(await page.evaluate("window.calls.find(c=>c.method==='PUT').body.memory.mission"), "Second edit");
    await editMission("Keep this newer edit");
    await page.clock.runFor(30_000);
    assert.equal(await writeCount(), 1, "An in-flight save blocks overlap at the next tick");
    await page.evaluate("window.delayDnaWrite=false; window.resolveDnaWrite()");
    await page.waitForFunction("!window.screenState.workspaceSaving && window.screenState.hasWorkspaceChanges");
    assert.equal(await page.evaluate("window.screenState.memory.mission"), "Keep this newer edit");
    assert.equal(await page.evaluate("window.screenState.saveWorkspace()"), true);
    assert.equal(await writeCount(), 2, "Manual save writes immediately");
    await editMission("Discard this");
    await page.waitForFunction("window.screenState.hasWorkspaceChanges");
    await page.evaluate("window.screenState.discardAllWorkspaceChanges()");
    await page.clock.runFor(31_000);
    assert.equal(await page.evaluate("window.screenState.memory.mission"), "Keep this newer edit");
    assert.equal(await writeCount(), 2, "Discarded edits are not submitted at a later tick");
    assert.deepEqual(await page.evaluate("window.errors"), []);
  } finally { await browser.close(); }
});

test("ADN polling does not loop on equivalent job objects and stops after completion", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await setup(page, "memory", "poll");
    await page.waitForFunction("window.screenState.loaded && window.calls.filter(c=>c.url.endsWith('analyze-channels')).length === 2");
    await page.clock.runFor(2900);
    assert.equal(await page.evaluate("window.calls.filter(c=>c.url.endsWith('analyze-channels')).length"), 2);
    await page.evaluate("window.job={...window.job,status:'succeeded'};window.serverMemory={mission:'Analyzed mission'}");
    await page.clock.runFor(101);
    await page.waitForFunction("window.screenState.analysisJob.status === 'succeeded'");
    assert.equal(await page.evaluate("window.screenState.memory.mission"), "Analyzed mission");
    await page.clock.runFor(6000);
    assert.equal(await page.evaluate("window.calls.filter(c=>c.url.endsWith('analyze-channels')).length"), 3);
    assert.deepEqual(await page.evaluate("window.errors"), []);
  } finally { await browser.close(); }
});
