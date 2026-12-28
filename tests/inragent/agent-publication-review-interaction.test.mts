import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as validation from "../../app/dashboard/agent/_lib/agent.publication-validation.ts";
import * as visibility from "../../app/dashboard/agent/_lib/agent.publication-visibility.ts";
import * as carousel from "../../app/dashboard/agent/_lib/agent.publication-carousel.ts";
import * as selection from "../../lib/inrAgentPublicationChannelSelection.ts";
import { canReviseInrAgentPublication } from "../../lib/inrAgentPublicationRevision.ts";
import { runtimeModules } from "./runtime-module-loader.mts";

const source = ts.createSourceFile("AgentClient.tsx", readFileSync(new URL("../../app/dashboard/agent/AgentClient.tsx", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const bindings = new Map<string, string>();
const controls = new Map<string, ts.JsxOpeningElement>();
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node)) bindings.set(node.name.getText(source), `const ${node.getText(source)};`);
  if (ts.isFunctionDeclaration(node) && node.name) bindings.set(node.name.text, node.getText(source));
  if (ts.isJsxOpeningElement(node)) {
    const cls = node.attributes.properties.find(p => ts.isJsxAttribute(p) && p.name.getText(source) === "className");
    if (cls && ts.isJsxAttribute(cls) && cls.initializer && ts.isJsxExpression(cls.initializer)) {
      const name = cls.initializer.expression?.getText(source);
      if (name === "styles.publishPlacementSelect" && node.getText(source).includes("savePublishPlacement(")) controls.set(name, node);
      if (name && ["styles.validateButton", "styles.refuseButton", "styles.publishFooterStatus", "styles.publishInlineMediaOpen"].includes(name)) controls.set(name, node);
    }
  }
  ts.forEachChild(node, visit);
}
visit(source);
function binding(name: string) {
  const value = bindings.get(name);
  assert.ok(value, name);
  return value;
}
function attribute(control: string, key: string) {
  const element = controls.get(`styles.${control}`);
  const attr = element?.attributes.properties.find(p => ts.isJsxAttribute(p) && p.name.getText(source) === key);
  assert.ok(attr && ts.isJsxAttribute(attr) && attr.initializer && ts.isJsxExpression(attr.initializer) && attr.initializer.expression, `${control}.${key}`);
  return attr.initializer.expression.getText(source);
}

const load = runtimeModules();
const catalog = JSON.parse(readFileSync(new URL("../../messages/fr-FR/agent.json", import.meta.url), "utf8"));
const baseContext = {
  ...validation, ...visibility, ...selection, ...carousel,
  ...load<Record<string, unknown>>("app/dashboard/agent/_lib/agent.settings.ts"),
  ...load<Record<string, unknown>>("app/dashboard/agent/_lib/agent.config.ts"),
  ...load<Record<string, unknown>>("app/dashboard/agent/_lib/agent.campaign-preview.ts"),
  snapchatAccess: false, isPublishView: true, selectedKey: "publish", selected: { key: "publish" },
  scheduledEditSession: null, publishPlacementSaveState: "idle", publishChannelSelectionSaving: false,
  publishRegeneration: null, actionMutationState: "idle", canReviseInrAgentPublication,
  firstSafeString: (...values: unknown[]) => values.find(value => typeof value === "string" && value.trim()) || "",
  savingDailymotionAudience: false, savingSnapchatMode: false, agentPublishScheduleItems: [],
  selectedChannelByAutomation: {}, tiktokSessionCheckState: "idle", publicationRestoreState: "idle",
  tiktokSessionCheckInFlightRef: { current: false }, selectedAvailableChannels: ["siteWeb", "instagram", "tiktok"],
  selectedConfigChannels: ["siteWeb", "instagram", "tiktok"], loadState: "ready",
  connectedChannelsLoadState: "ready", hasCachedSettings: false,
  asRecord: (value: unknown) => typeof value === "object" && value !== null ? value : null,
  useMemo: (calculate: () => unknown) => calculate(), i18nT: (key: string) => catalog[key],
  setPublishMediaActiveIndex() {},
};
const names = [
  "isAgentActionAwaitingValidation", "isRobotPlannedPublication", "publicationStatusCounts", "publicationCarouselActions", "isInstantPublicationPreview",
  "selectedPreparedActionFromActions", "selectedPreparedAction", "selectedPublicationActionId", "selectedPublicationRegenerating",
  "hasPreparedAction", "canReviewSelectedAction", "canEditSelectedPublication", "publicationViewerActions",
  "preparedChannels", "pendingPublicationChannels", "unvalidatedPublicationChannels", "selectedPublishChannels", "publicationPreviewChannels",
  "canEditPublicationChannels", "selectablePreviewChannels", "displayChannels", "previewNavigationChannels", "placeholderPreviewChannels", "selectedAutomationChannel",
  "activePreviewChannel", "activePublicationReviewState", "automaticTiktokReview", "canConfirmAdditionalChannels", "publishValidationLabel",
  "canNavigatePublications", "movePublication", "movePreviewChannel",
];
const js = ts.transpileModule(`function inspect(ctx) {
  const { ${Object.keys(baseContext).filter(name => !names.includes(name) && name !== "default").join(", ")},
    actions, allPublicationCarouselActions, publicationVisibilityNow, publicationStatusFilters, selectedPreparedActionId, selectedChannelByAction,
    instantPublishPreparationInProgress, setSelectedPreparedActionId, selectPreviewChannel, savePublicationChannelSelection, confirmRobotPlannedPublication } = ctx;
  ${names.map(binding).join("\n")}
  return { id: selectedPreparedAction?.id, ids: publicationViewerActions.map(item => item.id),
    counts: publicationStatusCounts, channels: publicationPreviewChannels, active: activePreviewChannel,
    footer: ${attribute("publishFooterStatus", "data-validation-state")}, label: publishValidationLabel,
    edit: canEditSelectedPublication, channelsEditable: canEditPublicationChannels,
    placementDisabled: ${attribute("publishPlacementSelect", "disabled")}, mediaDisabled: ${attribute("publishInlineMediaOpen", "disabled")},
    validateDisabled: ${attribute("validateButton", "disabled")}, refuseDisabled: ${attribute("refuseButton", "disabled")},
    validate: ${attribute("validateButton", "onClick")}, movePublication, movePreviewChannel };
}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const inspect = new Function(`${js};return inspect;`)();
const clock = Date.parse("2027-01-01T10:00:00Z");
const base = { automationKey: "publish", actionType: "publication", targetTool: "booster",
  scheduledFor: new Date(clock + 3_600_000).toISOString(), targetChannels: ["site_web", "instagram", "tiktok"],
  payload: { editorialPlan: { state: "ready" } }, status: "prepared", executionPolicy: "manual_validation", validationRequired: true };
const actions = [
  { ...base, id: "mixte", status: "scheduled", executionPolicy: "automatic_after_settings", validationRequired: false,
    payload: { ...base.payload, publicationChannelSelection: { version: 1, availableChannels: base.targetChannels, unvalidatedChannels: ["tiktok"] } } },
  { ...base, id: "manuelle", targetChannels: ["instagram"] },
  { ...base, id: "brouillon", status: "draft", payload: { editorialPlan: { state: "queued" } } },
  { ...base, id: "bloquee", status: "failed", payload: { editorialPlan: { state: "queued" } } },
  { ...base, id: "refusee", status: "refused" },
];

test("les filtres du carrousel déterminent le canal visible, le statut et la portée du bouton Valider", () => {
  const all = { validated: true, pending: true, creating: true, failed: true, refused: true };
  const one = (state: keyof typeof all) => ({ validated: false, pending: false, creating: false, failed: false, refused: false, [state]: true });
  let selectedId = "mixte";
  const channels: Record<string, string> = { mixte: "siteWeb" };
  const calls: string[] = [];
  const view = (filters = all, instant = false, saving: Partial<typeof baseContext> = {}) => inspect({
    ...baseContext, ...saving, actions, allPublicationCarouselActions: actions, publicationVisibilityNow: clock, publicationStatusFilters: filters,
    selectedPreparedActionId: selectedId, selectedChannelByAction: channels, instantPublishPreparationInProgress: instant,
    setSelectedPreparedActionId: (id: string) => { selectedId = id; },
    selectPreviewChannel: (channel: string) => { channels[selectedId] = channel; },
    savePublicationChannelSelection: () => { calls.push("confirmer les canaux retenus"); },
    confirmRobotPlannedPublication: () => { calls.push("valider la publication manuelle"); },
  });

  let screen = view();
  assert.deepEqual(screen.ids, ["mixte", "manuelle", "brouillon", "bloquee", "refusee"]);
  assert.deepEqual(screen.counts, { validated: 1, pending: 2, creating: 1, failed: 1, refused: 1 });
  assert.equal(screen.active, "siteWeb");
  assert.equal(screen.label, "Validée");
  assert.ok(screen.validateDisabled && screen.refuseDisabled);

  screen = view(one("pending"));
  assert.deepEqual(screen.ids, ["mixte", "manuelle"]);
  assert.deepEqual(screen.channels, ["tiktok"]);
  assert.equal(screen.active, "tiktok");
  assert.equal(screen.footer, "pending");
  assert.equal(screen.label, "À valider");
  assert.equal(screen.validateDisabled, false);
  assert.equal(screen.refuseDisabled, true, "un refus global toucherait les canaux déjà programmés");
  assert.equal(view(one("pending"), false, { savingDailymotionAudience: true }).validateDisabled, true);
  assert.equal(view(one("pending"), false, { savingSnapchatMode: true }).validateDisabled, true);
  screen.validate();
  screen.movePublication(1);
  screen = view(one("pending"));
  assert.equal(screen.id, "manuelle");
  assert.equal(screen.active, "instagram");
  assert.equal(screen.validateDisabled, false);
  assert.equal(screen.refuseDisabled, false);
  screen.validate();
  assert.deepEqual(calls, ["confirmer les canaux retenus", "valider la publication manuelle"]);

  screen = view(one("validated"));
  assert.deepEqual(screen.ids, ["mixte"]);
  assert.deepEqual(screen.channels, ["siteWeb", "instagram"]);
  assert.equal(screen.active, "siteWeb");
  selectedId = screen.id;
  screen.movePreviewChannel(1);
  screen = view(one("validated"));
  assert.equal(screen.active, "instagram");
  assert.equal(screen.footer, "validated");
  assert.ok(screen.validateDisabled && screen.refuseDisabled);

  for (const [state, id, label] of [["creating", "brouillon", "En création"], ["failed", "bloquee", "Bloquée"], ["refused", "refusee", "Refusée"]] as const) {
    screen = view(one(state));
    assert.deepEqual(screen.ids, [id]);
    assert.equal(screen.footer, state);
    assert.equal(screen.label, label);
    assert.ok(screen.validateDisabled && screen.refuseDisabled);
  }
  selectedId = carousel.INSTANT_PUBLICATION_PREPARATION_ID;
  screen = view(one("creating"), true);
  assert.deepEqual(screen.ids, [selectedId, "brouillon"]);
  assert.equal(screen.counts.creating, 2);
  assert.equal(screen.active, null);
  assert.equal(screen.footer, "creating");
  assert.ok(screen.validateDisabled && screen.refuseDisabled);
});

test("la régénération verrouille l’action source jusqu’à l’échec, y compris les canaux et le placement", async () => {
  const action = actions[1];
  const regenerationInFlight = { current: null as string | null };
  let publishRegeneration: unknown = null;
  const view = (id = action.id, scheduledEditSession: unknown = null) => inspect({
    ...baseContext, actions, allPublicationCarouselActions: actions, publicationVisibilityNow: clock,
    publicationStatusFilters: { validated: false, pending: true, creating: false, failed: false, refused: false },
    selectedPreparedActionId: id, selectedChannelByAction: {}, instantPublishPreparationInProgress: false,
    publishRegeneration, scheduledEditSession,
  });
  let requests = 0;
  const pending = Promise.withResolvers<Response>();
  const context = {
    selectedPreparedAction: action, selectedPublicationActionId: action.id, regenerationInFlight,
    publishRegeneration, canRegenerateSelectedPublication: true, actionMutationState: "idle", scheduledEditSession: null,
    activeMetaPublicationChannel: "instagram", publishPlacementSaveState: "idle",
    activeAccountId: "account", actorUserId: "actor", scheduledEditorScopeRef: { current: { activeAccountId: "account", actorUserId: "actor" } },
    setNotice() {}, showNotice() {}, setPublishRegeneration(value: unknown) { publishRegeneration = value; },
    flushPublishSoundtrackSaves: async () => action, boosterChannelKeyFromAgentChannel: (key: string) => key,
    fetch(url: string) { assert.equal(url, "/api/agent/actions/regenerate-channel"); requests++; return pending.promise; },
    locale: "fr-FR", getLocalizedErrorMessage: () => "indisponible", i18nT: (key: string) => key,
  };
  const code = ts.transpileModule([binding("performPublishChannelRegeneration"), binding("savePublishPlacement")].join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const handlers = new Function(...Object.keys(context), code + ";return {performPublishChannelRegeneration, savePublishPlacement};")(...Object.values(context));
  assert.equal(view().placementDisabled, false);
  const running = handlers.performPublishChannelRegeneration("media", "instagram", "publication");
  await handlers.performPublishChannelRegeneration("media", "instagram", "publication");
  await handlers.savePublishPlacement("classic", true);
  assert.equal(requests, 1);
  for (const screen of [view(), view(action.id, { action: { ...action, id: "scheduled", payload: { sourceActionId: action.id } } })]) {
    assert.ok(!screen.edit && !screen.channelsEditable && screen.placementDisabled && screen.mediaDisabled);
    assert.ok(screen.validateDisabled && screen.refuseDisabled);
  }
  assert.equal(view("mixte").validateDisabled, false, "une autre publication reste disponible");
  pending.resolve(new Response("{}", { status: 503 }));
  await running;
  assert.equal(regenerationInFlight.current, null);
  assert.equal(publishRegeneration, null);
  const unlocked = view();
  assert.ok(unlocked.edit && unlocked.channelsEditable && !unlocked.placementDisabled && !unlocked.mediaDisabled);
  assert.ok(!unlocked.validateDisabled && !unlocked.refuseDisabled);
  assert.equal(requests, 1);
});

test("une réussite tardive laisse intactes une autre sélection et une édition quittée volontairement", async () => {
  const action = actions[1];
  const code = ts.transpileModule(binding("performPublishChannelRegeneration"), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  for (const scheduledEditSession of [null, { action }]) {
    const calls: string[] = [];
    const context = {
      selectedPreparedAction: action, selectedPublicationActionId: action.id, regenerationInFlight: { current: null },
      visiblePublicationId: { current: scheduledEditSession ? action.id : "mixte" },
      publishRegeneration: null, canRegenerateSelectedPublication: true, actionMutationState: "idle", scheduledEditSession,
      activeAccountId: "account", actorUserId: "actor", scheduledEditorScopeRef: { current: { activeAccountId: "account", actorUserId: "actor", session: null } },
      setNotice() {}, showNotice() {}, setPublishRegeneration() {}, setMediaRecovery() {}, i18nT: (key: string) => key,
      flushPublishSoundtrackSaves: async () => action, boosterChannelKeyFromAgentChannel: (key: string) => key,
      fetch: async () => Response.json({ action }), setActions: () => calls.push("actions"), refreshScheduledActions: () => calls.push("planning"),
      setSelectedPreparedActionId: () => calls.push("selection"), setScheduledEditSession: () => calls.push("session"),
      setPublishMediaActiveIndex: () => calls.push("index"),
    };
    const run = new Function(...Object.keys(context), code + ";return performPublishChannelRegeneration;")(...Object.values(context));
    await run("media", "instagram", "publication");
    assert.deepEqual(calls, ["actions", "planning"]);
    assert.equal(context.regenerationInFlight.current, null);
  }
});

test("après un conflit le client attend la confirmation et utilise uniquement la reprise sur la révision affichée", async () => {
  const code = ts.transpileModule(binding("performPublishChannelRegeneration"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const action = { id: "publication", updatedAt: "first" };
  const requests: Record<string, unknown>[] = [];
  const notices: string[] = [];
  const recoveries: Array<{ token: string }> = [];
  const scope = { activeAccountId: "account", actorUserId: "actor", session: null };
  const context = {
    ...scope, selectedPreparedAction: action, selectedPublicationActionId: action.id, regenerationInFlight: { current: null },
    publishRegeneration: null, canRegenerateSelectedPublication: true, actionMutationState: "idle", scheduledEditSession: null,
    scheduledEditorScopeRef: { current: scope }, visiblePublicationId: { current: action.id },
    setNotice() {}, showNotice: (notice: string) => notices.push(notice), setPublishRegeneration() {}, i18nT: (key: string) => key,
    setMediaRecovery(value: { token: string }) { if (typeof value !== "function") recoveries.push(value); },
    flushPublishSoundtrackSaves: async () => action, boosterChannelKeyFromAgentChannel: (key: string) => key,
    async fetch(_url: string, init: { body: string }) {
      requests.push(JSON.parse(init.body));
      return requests.length === 1
        ? Response.json({ code: "media_revision_conflict", recoveryToken: "receipt" }, { status: 409 })
        : Response.json({ action });
    },
    refreshActions: async () => { action.updatedAt = "refreshed"; },
    refreshScheduledActions() {}, setSelectedPreparedActionId() {}, setActions() {}, setPublishMediaActiveIndex() {},
  };
  const run = new Function(...Object.keys(context), code + ";return performPublishChannelRegeneration;")(...Object.values(context));
  await run("media", "instagram", "publication");
  assert.equal(requests.length, 1);
  assert.equal(recoveries.length, 1);
  assert.equal(recoveries[0].token, "receipt");
  await run("media", "instagram", "publication", recoveries[0].token);
  assert.deepEqual(requests.map(r => [r.kind, r.expectedUpdatedAt, r.recoveryToken]), [
    ["media", "first", undefined], ["recover_media", "refreshed", "receipt"],
  ]);
  assert.deepEqual(notices, ["media_recovery_available", "media_recovery_done"]);
  scope.activeAccountId = "changed";
  await run("media", "instagram", "publication", "receipt");
  assert.equal(requests.length, 2);
});

test("le raccourci Bloquée sélectionne son filtre puis rétablit les cinq statuts", () => {
  let expression: ts.Expression | undefined;
  const find = (node: ts.Node) => {
    if (ts.isJsxAttribute(node) && node.name.getText(source) === "onFilterFocus" && node.initializer && ts.isJsxExpression(node.initializer)) expression = node.initializer.expression;
    ts.forEachChild(node, find);
  };
  find(source); assert.ok(expression);
  const js = ts.transpileModule(`const focus = ${expression.getText(source)};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  let filters = { validated: true, pending: true, creating: true, failed: true, refused: true };
  const focus = new Function("setPublicationStatusFilters", `${js};return focus;`)((update: (current: typeof filters) => typeof filters) => { filters = update(filters); });
  focus("failed");
  assert.deepEqual(filters, { validated: false, pending: false, creating: false, failed: true, refused: false });
  focus("failed");
  assert.ok(Object.values(filters).every(Boolean));
  assert.equal(Object.keys(filters).length, 5);
});
