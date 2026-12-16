import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

// The production hooks run across mocked React scheduling and HTTP boundaries.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Value = any;
const repo = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);
const response = (payload: unknown, ok = true) => ({ ok, json: async () => payload });
const flush = () => new Promise(resolve => setImmediate(resolve));

function modules(mocks: Record<string, Value> = {}, globals: Record<string, Value> = {}) {
  const cache = new Map<string, Value>();
  const load = (name: string, parent = resolve(repo, "entry.ts")): Value => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (!name.startsWith(".") && !name.startsWith("@/")) return require(name);
    let file = name.startsWith("@/") ? resolve(repo, name.slice(2)) : resolve(dirname(parent), name);
    if (!existsSync(file)) file += ".ts";
    if (Object.hasOwn(mocks, file)) return mocks[file];
    if (cache.has(file)) return cache.get(file).exports;
    const loaded = { exports: {} as Value }; cache.set(file, loaded);
    const code = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    new Function("require", "module", "exports", ...Object.keys(globals), code)(
      (child: string) => load(child, file), loaded, loaded.exports, ...Object.values(globals),
    );
    return loaded.exports;
  };
  return load;
}

function reactScheduler() {
  const slots: Value[] = [];
  const pending: (() => void)[] = [];
  let cursor = 0;
  const react = {
    useState(initial: Value) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial;
      return [slots[index], (value: Value) => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
    },
    useRef(initial: Value) { const index = cursor++; return slots[index] ??= { current: initial }; },
    useMemo(create: () => Value) { cursor++; return create(); },
    useCallback(callback: Value, dependencies: Value[]) {
      const index = cursor++, previous = slots[index];
      if (!previous || dependencies.some((value, i) => !Object.is(value, previous.dependencies[i]))) {
        slots[index] = { callback, dependencies };
      }
      return slots[index].callback;
    },
    useEffect(create: () => Value, dependencies: Value[]) {
      const index = cursor++, previous = slots[index];
      if (!previous || dependencies.some((value, i) => !Object.is(value, previous.dependencies[i]))) {
        pending.push(() => { previous?.cleanup?.(); slots[index] = { dependencies, cleanup: create() }; });
      }
    },
    useEffectEvent(callback: Value) {
      const index = cursor++, event = slots[index] ??= {};
      event.current = callback;
      return (...args: Value[]) => event.current(...args);
    },
  };
  return { react, render<T>(hook: () => T): T { cursor = 0; const result = hook(); while (pending.length) pending.shift()!(); return result; } };
}

const actual = modules();
const settings = actual("@/lib/inrAgentSettings.ts");
const conversions = actual("@/app/dashboard/agent/_lib/agent.settings.ts");
const fixture = () => settings.sanitizeInrAgentSettings({
  ...settings.INR_AGENT_DEFAULT_SETTINGS,
  globalEnabled: true,
  automations: {
    ...settings.INR_AGENT_DEFAULT_SETTINGS.automations,
    publish: {
      ...settings.INR_AGENT_DEFAULT_SETTINGS.automations.publish,
      enabled: true, allowedChannels: ["facebook", "pinterest"], time: "09:00",
      metadata: { inrSearchChannelAdded: true, allPublishThemesEnabled: true },
    },
  },
});

function runtime({ warm = false, deferPlanning = false } = {}) {
  const saved = fixture(), scheduler = reactScheduler(), cache = new Map<string, string>();
  const account = { current: "account-a" };
  const cacheKey = (key: string) => account.current === "account-a" ? key : account.current + ":" + key;
  if (!warm) cache.set("inrcy_agent_view_cache_v1", JSON.stringify({ version: 1, savedAt: Date.now(), settings: saved, connectedChannels: { facebook: true, pinterest: true } }));
  const requests: Value[] = [];
  const window = { addEventListener() {}, removeEventListener() {}, setTimeout() { return 0; }, setInterval() { return 0; }, clearInterval() {} };
  const fetch = async (url: string) => {
    if (deferPlanning || ["/api/agent/settings", "/api/integrations/channel-states"].includes(url)) {
      return new Promise(resolve => requests.push({ url, resolve }));
    }
    return response({ actions: [], scheduledActions: [], historyPublications: [] });
  };
  const load = modules({
    react: scheduler.react,
    "next-intl": { useTranslations: () => (key: string) => key },
    "../../_components/DashboardViewerAccessProvider": { useDashboardViewerAccess: () => ({ metaPilotEnabled: true, activeAccountId: account.current }) },
    "@/lib/browserAccountCache": {
      getActiveBrowserUserId: () => account.current, readAccountCacheValue: (key: string) => cache.get(cacheKey(key)),
      writeAccountCacheValue: (key: string, value: string) => cache.set(cacheKey(key), value),
    },
    "@/lib/channelConnectionUpdates": { subscribeToChannelConnectionUpdates: () => () => {} },
  }, { window, document: { visibilityState: "visible", addEventListener() {}, removeEventListener() {} }, fetch });
  const { useAgentRuntimeData, warmAgentRuntimeSnapshot, writeCachedAgentViewSnapshot } = load("@/app/dashboard/agent/_hooks/useAgentRuntimeData.ts");
  const { useAgentManualCredits } = load("@/app/dashboard/agent/_hooks/useAgentManualCredits.ts");
  const warming = warm ? warmAgentRuntimeSnapshot() : null;
  const render = (options = {}) => scheduler.render(() => {
    const view = useAgentRuntimeData(options);
    const key = JSON.stringify([view.agentSettings, view.actions.map((item: Value) => item.id), view.saveState]);
    return { ...view, manualCredits: useAgentManualCredits(key, true, view.initialManualCredits) };
  });
  render();
  const reads = () => requests.filter(item => item.url === "/api/agent/settings");
  return { saved, requests, cache, render, reads, account, warming, writeCachedAgentViewSnapshot };
}

const credits = { ready: true, allowed: true, unlimited: false, remaining: 42, required: 7 };

test("warmup, hydration and the initial manual balance share one GET without waiting for channel states", async () => {
  const h = runtime({ warm: true });
  const opening = h.render();
  assert.equal(opening.hasCachedSettings, false);
  const earlyClick = opening.checkOpeningCredits();
  assert.equal(h.reads().length, 1);
  h.reads()[0].resolve(response({ settings: h.saved, manualPublishCredits: credits }));
  assert.deepEqual(await earlyClick, credits);
  await flush();
  assert.equal(h.render().loadState, "ready");
  const view = h.render();
  assert.deepEqual(view.manualCredits.availability, credits);
  assert.equal(h.reads().length, 1);
  const fresh = view.manualCredits.refresh();
  assert.equal(h.reads().length, 2, "a manual credit check always revalidates");
  h.reads()[1].resolve(response({ manualPublishCredits: { ...credits, allowed: false, remaining: 0 } }));
  assert.equal((await fresh).allowed, false);
  view.setSaveState("saved");
  h.render();
  assert.equal(h.reads().length, 3, "a settings mutation cannot reuse the initial balance");
  assert.equal(h.render().manualCredits.availability, null);
});

test("opening planning during warmup shares each live resource and renders fast results independently", async () => {
  const h = runtime({ warm: true, deferPlanning: true });
  h.render().refreshPlanning();
  assert.deepEqual(h.requests.map(r => r.url.split("?")[0]).sort(), [
    "/api/agent/actions", "/api/agent/publication-history", "/api/agent/scheduled-actions",
    "/api/agent/settings", "/api/integrations/channel-states",
  ]);
  h.requests.find(r => r.url === "/api/agent/actions").resolve(response({ actions: [{ id: "first" }] }));
  h.requests.find(r => r.url === "/api/agent/scheduled-actions").resolve(response({ scheduledActions: [{ id: "scheduled" }] }));
  await flush();
  const view = h.render();
  assert.equal(view.loadState, "loading", "settings were deliberately left pending");
  assert.equal(view.actionsLoadState, "ready");
  assert.equal(view.actions[0].id, "first");
  assert.equal(view.scheduledActions[0].id, "scheduled");
});

test("a settings-only cache does not report an empty calendar and a switch immediately hides the old workspace", async () => {
  const h = runtime({ warm: true, deferPlanning: true });
  h.reads()[0].resolve(response({ settings: h.saved, manualPublishCredits: credits }));
  await flush();
  const partial = JSON.parse(h.cache.get("inrcy_agent_view_cache_v1")!);
  assert.equal(partial.actions, undefined);
  assert.equal(partial.scheduledActions, undefined);
  const view = h.render();
  view.setActions([{ id: "private" }]);
  view.setScheduledActions([{ id: "private-calendar" }]);
  assert.equal(h.render().actions[0].id, "private");
  h.account.current = "account-b";
  for (const other of [h.render(), h.render()]) {
    assert.equal(other.hasCachedSettings, false);
    assert.equal(other.initialManualCredits, null);
    assert.deepEqual(other.actions, []);
    assert.deepEqual(other.scheduledActions, []);
  }
});

test("a post-mutation refresh and local calendar edits win over earlier background reads", async () => {
  const h = runtime({ warm: true, deferPlanning: true });
  const view = h.render();
  const pending = h.requests.filter(r => r.url === "/api/agent/actions");
  assert.equal(pending.length, 1);
  view.setScheduledActions([{ id: "new-plan" }]);
  const fresh = view.refreshActions(true, false);
  const reads = h.requests.filter(r => r.url === "/api/agent/actions");
  assert.equal(reads.length, 2, "an explicit refresh always starts a new GET");
  reads[1].resolve(response({ actions: [{ id: "saved" }] }));
  await fresh;
  reads[0].resolve(response({ actions: [{ id: "old" }] }));
  h.requests.find(r => r.url === "/api/agent/scheduled-actions").resolve(response({ scheduledActions: [{ id: "old-plan" }] }));
  await flush();
  assert.equal(h.render().actions[0].id, "saved");
  assert.equal(h.render().scheduledActions[0].id, "new-plan");
});

test("a failed GET leaves the same-account preview read-only and retry fetches fresh rights and credits", async () => {
  const h = runtime();
  assert.equal(h.render().hasCachedSettings, true);
  const earlyClick = h.render().checkOpeningCredits();
  h.reads()[0].resolve(response({ manualPublishCredits: credits }));
  assert.equal(await earlyClick, null);
  await flush();
  const failed = h.render();
  assert.equal(failed.loadState, "error");
  assert.equal(failed.hasCachedSettings, true);
  assert.equal(failed.initialManualCredits, null);
  failed.retrySettings();
  h.render();
  assert.equal(h.render().loadState, "loading");
  assert.equal(h.reads().length, 2);
  const access = { highFrequency: false, automaticPublish: true };
  h.reads()[1].resolve(response({ settings: h.saved, manualPublishCredits: credits, publicationOptionAccess: access }));
  await flush();
  const loaded = h.render();
  assert.equal(loaded.loadState, "ready");
  assert.deepEqual(loaded.serverPublicationOptionAccess, access);
  assert.deepEqual(loaded.initialManualCredits, credits);
  assert.equal(h.reads().length, 2);
});

test("a new account cannot inherit the preview, pending settings response, credits or permissions", async () => {
  const h = runtime();
  assert.equal(h.render().hasCachedSettings, true);
  const earlyClick = h.render().checkOpeningCredits();
  h.account.current = "account-b";
  assert.equal(h.render().hasCachedSettings, false);
  assert.equal(h.reads().length, 2);
  h.reads()[0].resolve(response({ settings: h.saved, manualPublishCredits: credits,
    publicationOptionAccess: { highFrequency: true, automaticPublish: true } }));
  assert.equal(await earlyClick, null);
  await flush();
  const pending = h.render();
  assert.equal(pending.loadState, "loading");
  assert.equal(pending.serverPublicationOptionAccess, null);
  assert.equal(pending.initialManualCredits, null);
  const other = fixture();
  other.automations.publish.time = "15:00";
  h.reads()[1].resolve(response({ settings: other }));
  await flush();
  assert.equal(h.render().configs.publish.time, "15:00");
});

test("a late prefetch cannot overwrite newer saved settings even if channel warmup finishes last", async () => {
  const h = runtime({ warm: true });
  const saved = fixture();
  saved.automations.publish.time = "17:00";
  h.writeCachedAgentViewSnapshot({ settings: saved });
  h.reads()[0].resolve(response({ settings: h.saved, manualPublishCredits: credits }));
  for (const request of h.requests.filter(item => item.url === "/api/integrations/channel-states")) {
    request.resolve(response({ facebook: { connected: true } }));
  }
  await h.warming;
  await flush();
  assert.equal(h.render().initialManualCredits, null);
  assert.equal(JSON.parse(h.cache.get("inrcy_agent_view_cache_v1")!).settings.automations.publish.time, "17:00");
});

test("cached unavailable Pinterest and later healthy connections never clear saved selections", async () => {
  const h = runtime();
  let view = h.render();
  assert.equal(view.loadState, "loading", "a cache is for display; saving requires the authoritative settings read");
  assert.equal(view.agentConnectedChannels.pinterest, false, "real cache reader marks Pinterest availability unknown");
  assert.deepEqual(view.configs.publish.channels, ["facebook", "pinterest"]);
  h.requests.find(request => request.url === "/api/integrations/channel-states").resolve(response({ facebook: { connected: true }, pinterest: { connected: true, default_board_id: "board" } }));
  await flush(); view = h.render();
  assert.equal(view.agentConnectedChannels.pinterest, true);
  assert.deepEqual(view.configs.publish.channels, ["facebook", "pinterest"]);
  assert.deepEqual(conversions.toggleChannelItem(view.configs.publish.channels, "instagram", ["facebook", "instagram"]), ["facebook", "instagram", "pinterest"]);
});

test("initial GET cannot replace a newer draft or a completed save and its cache", async () => {
  for (const completedSave of [false, true]) {
    const h = runtime(); let view = h.render();
    view.setConfigs((current: Value) => ({ ...current, publish: { ...current.publish, time: "14:00" } }));
    if (completedSave) {
      const saved = structuredClone(h.saved); saved.automations.publish.time = "14:00";
      view.setAgentSettings(saved);
      h.cache.set("inrcy_agent_view_cache_v1", JSON.stringify({ version: 1, savedAt: Date.now(), settings: saved }));
    }
    h.requests.find(request => request.url === "/api/agent/settings").resolve(response({ settings: h.saved }));
    await flush(); view = h.render();
    assert.equal(view.configs.publish.time, "14:00");
    if (completedSave) {
      assert.equal(view.agentSettings.automations.publish.time, "14:00");
      assert.equal(JSON.parse(h.cache.get("inrcy_agent_view_cache_v1")!).settings.automations.publish.time, "14:00");
    }
    view = h.render({ standardMode: true });
    assert.equal(view.configs.publish.time, "14:00", "view-policy changes cannot rehydrate an old cached draft");
  }
});

function controller(options: { loadState?: string } = {}) {
  const scheduler = reactScheduler(), saved = fixture(), requests: Value[] = [], notices: string[] = [];
  const state = { settings: saved, configs: conversions.settingsToConfigs(saved), saveState: "idle", closed: false };
  const revision = { current: 0 };
  const account = { current: "account-a" };
  const load = modules({
    react: scheduler.react,
    "next-intl": { useTranslations: () => (key: string) => key },
    "./useAgentRuntimeData": { writeCachedAgentViewSnapshot() {} },
    "@/lib/browserAccountCache": { getActiveBrowserUserId: () => account.current },
  }, { fetch: async (_url: string, options: RequestInit) => new Promise(resolve => requests.push({ body: JSON.parse(String(options.body)), resolve })) });
  const useController = load("@/app/dashboard/agent/_hooks/useAgentAutomationController.ts").useAgentAutomationController;
  const api = scheduler.render(() => useController({
    agentSettings: saved, configs: state.configs, settingsRevisionRef: revision,
    loadState: options.loadState ?? "ready",
    setAgentSettings: (value: Value) => { state.settings = value; },
    setConfigs: (value: Value) => { revision.current++; state.configs = typeof value === "function" ? value(state.configs) : value; },
    agentConnectedChannels: { facebook: true, pinterest: false }, connectedChannelsLoadState: "ready", saveState: "idle",
    setSaveState: (value: string) => { state.saveState = value; }, setTableMissing() {}, setNotice() {},
    setSettingsKey: (value: Value) => { state.closed = value === null; }, pendingActionsByAutomation: {},
    setActions() {}, refreshActions: async () => {}, setSelectedKey() {}, selectedPreparedActionId: null,
    setSelectedPreparedActionId() {}, showNotice: (message: string) => notices.push(message),
  }));
  return { api, state, requests, notices, revision, account };
}

test("save is serialized and unavailable channels survive the request; editing cannot unlock pending save", async () => {
  const h = controller(), first = h.api.saveSettings();
  assert.equal(h.state.saveState, "saving");
  assert.deepEqual(h.requests[0].body.settings.automations.publish.allowedChannels, ["facebook", "pinterest"]);
  h.api.updateConfig("publish", { time: "14:00" });
  h.api.updateConfigFrequency("publish", "Tous les jours");
  assert.equal(h.state.configs.publish.time, "09:00");
  assert.equal(h.state.saveState, "saving");
  await h.api.saveSettings();
  assert.equal(h.requests.length, 1);
  assert.equal(h.revision.current, 1);
  h.requests[0].resolve(response({ settings: h.requests[0].body.settings }));
  await first;
  assert.equal(h.state.saveState, "saved");
  assert.equal(h.state.closed, true);
});

test("failed persistence keeps the draft open, exposes the error, and releases the save lock for retry", async () => {
  const h = controller(), first = h.api.saveSettings();
  h.requests[0].resolve(response({ error: "Settings update conflict; reload and retry." }, false));
  await first;
  assert.equal(h.state.closed, false);
  assert.equal(h.state.saveState, "error");
  assert.equal(h.notices.at(-1), "Settings update conflict; reload and retry.");
  const retry = h.api.saveSettings();
  assert.equal(h.requests.length, 2);
  h.requests[1].resolve(response({ settings: h.requests[1].body.settings }));
  await retry;
  assert.equal(h.state.closed, true);
});

test("cached or failed initial reads cannot submit settings before the authoritative load succeeds", async () => {
  for (const loadState of ["loading", "error"]) {
    const h = controller({ loadState });
    await h.api.saveSettings();
    assert.equal(h.requests.length, 0);
    assert.equal(h.state.closed, false);
  }
});

test("a response for an account left during save cannot update the next account or close its editor", async () => {
  const h = controller(), pending = h.api.saveSettings(), original = h.state.settings;
  h.account.current = "account-b";
  h.requests[0].resolve(response({ settings: h.requests[0].body.settings }));
  await pending;
  assert.equal(h.state.settings, original);
  assert.equal(h.state.closed, false);
  assert.ok(!h.notices.includes("agent_settings_saved"));
});
