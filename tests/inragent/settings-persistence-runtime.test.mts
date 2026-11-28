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

function runtime() {
  const saved = fixture(), scheduler = reactScheduler(), cache = new Map<string, string>();
  cache.set("inrcy_agent_view_cache_v1", JSON.stringify({ version: 1, savedAt: Date.now(), settings: saved, connectedChannels: { facebook: true, pinterest: true } }));
  const requests: Value[] = [];
  const window = { addEventListener() {}, removeEventListener() {}, setTimeout() { return 0; }, setInterval() { return 0; }, clearInterval() {} };
  const fetch = async (url: string) => {
    if (["/api/agent/settings", "/api/integrations/channel-states"].includes(url)) return new Promise(resolve => requests.push({ url, resolve }));
    return response({ actions: [], scheduledActions: [], historyPublications: [] });
  };
  const load = modules({
    react: scheduler.react,
    "next-intl": { useTranslations: () => (key: string) => key },
    "../../_components/DashboardViewerAccessProvider": { useDashboardViewerAccess: () => ({ metaPilotEnabled: true, activeAccountId: "account-a" }) },
    "@/lib/browserAccountCache": {
      getActiveBrowserUserId: () => "account-a", readAccountCacheValue: (key: string) => cache.get(key),
      writeAccountCacheValue: (key: string, value: string) => cache.set(key, value),
    },
    "@/lib/channelConnectionUpdates": { subscribeToChannelConnectionUpdates: () => () => {} },
  }, { window, document: { visibilityState: "visible", addEventListener() {}, removeEventListener() {} }, fetch });
  const useRuntime = load("@/app/dashboard/agent/_hooks/useAgentRuntimeData.ts").useAgentRuntimeData;
  const render = (options = {}) => scheduler.render(() => useRuntime(options));
  render();
  return { saved, requests, cache, render };
}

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
