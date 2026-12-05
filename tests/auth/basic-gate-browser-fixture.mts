import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import ts from "typescript";

const require = createRequire(import.meta.url);
const read = (file: string) => readFileSync(new URL("../../" + file, import.meta.url), "utf8");
const compile = (file: string) => ts.transpileModule(read(file), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
const packageSource = (name: string, file: string) => readFileSync(join(dirname(require.resolve(name + "/package.json")), "cjs", file), "utf8");
const moduleCss = (file: string, prefix: string) => read(file).replace(/\.[a-zA-Z_][a-zA-Z0-9_-]*/g, name => "." + prefix + name.slice(1));
const css = readFileSync(require.resolve("tailwindcss/preflight.css"), "utf8")
  + read("app/globals.css").replace('@import "tailwindcss";', "")
  + moduleCss("app/activer-mon-compte/activation.module.css", "plans_")
  + moduleCss("app/dashboard/_components/BasicSignupDashboardGate.module.css", "gate_")
  + moduleCss("app/dashboard/DrawerHeaderTabs.module.css", "header_")
  + moduleCss("app/dashboard/settings/_components/settingsContentLayout.module.css", "comparison_");
const auth = JSON.parse(read("messages/fr-FR/auth.json"));
const dashboard = JSON.parse(read("messages/fr-FR/dashboard.json"));
const catalogs = { "auth.directSignup": auth.directSignup, "dashboard.topbar": dashboard.topbar, "dashboard.accountTabs": dashboard.accountTabs, "dashboard.drawer": dashboard.drawer, settings: JSON.parse(read("messages/fr-FR/settings.json")) };
const sources = {
  react: packageSource("react", "react.development.js"), "react/jsx-runtime": packageSource("react", "react-jsx-runtime.development.js"),
  "react-dom": packageSource("react-dom", "react-dom.development.js"), "react-dom/client": packageSource("react-dom", "react-dom-client.development.js"), scheduler: packageSource("scheduler", "scheduler.development.js"),
  plans: compile("app/activer-mon-compte/DirectSignupPlans.tsx"), gate: compile("app/dashboard/_components/BasicSignupDashboardGate.tsx"),
  offers: compile("lib/subscriptionOffers.ts"), comparison: compile("app/dashboard/settings/_components/SubscriptionComparison.tsx"),
  media: compile("lib/aiMediaPlanLimits.ts"), edition: compile("lib/dashboardEdition.ts"), reviewer: compile("lib/reviewerAccess.ts"),
  navigation: compile("lib/basicNavigation.ts"), policy: compile("lib/directSignupPolicy.ts"),
  tabs: compile("app/dashboard/_components/DashboardAccountTabs.tsx"),
  drawer: compile("app/dashboard/SettingsDrawer.tsx"), locks: compile("lib/elementStyleLock.ts"),
};

export type BasicFixtureOptions = { locked?: boolean; checkout?: "success" | "cancel"; nativeFetch?: boolean; panel?: "compte" | "abonnement" };

function bootstrap(sources: Record<string, string>, catalogs: Record<string, Record<string, string>>, options: BasicFixtureOptions) {
  const locked = options.locked !== false;
  const cache: Record<string, { exports: unknown }> = {};
  const process = { env: { NODE_ENV: "development" } };
  const translators: Record<string, (key: string, args?: Record<string, unknown>) => string> = {};
  for (const [namespace, messages] of Object.entries(catalogs)) translators[namespace] = (key, args = {}) => {
    if (typeof messages[key] !== "string") throw Error("Missing translation " + namespace + "." + key);
    return Object.entries(args).reduce((text, [name, value]) => text.split("{" + name + "}").join(String(value)), messages[key]);
  };
  const cssModule = (prefix: string) => ({ __esModule: true, default: new Proxy({}, { get: (_, key) => prefix + String(key) }) });
  const params = new URL(location.href).searchParams;
  const dashboardCopy = { drawer: catalogs["dashboard.drawer"] };
  const modules: Record<string, unknown> = {
    "next-intl": { useTranslations: (namespace: string) => translators[namespace], useLocale: () => "fr-FR" },
    "next/navigation": { useSearchParams: () => params },
    "./activation.module.css": cssModule("plans_"), "./BasicSignupDashboardGate.module.css": cssModule("gate_"),
    "./settingsContentLayout.module.css": cssModule("comparison_"),
    "./subscriptionWorkspace.module.css": cssModule("compact_"),
    "./DrawerHeaderTabs.module.css": cssModule("header_"),
    "./_hooks/useDashboardI18n": { useDashboardI18n: () => dashboardCopy },
    "./_hooks/useInrAssistantLocalClose": { useInrAssistantLocalClose: () => undefined },
    "./_components/DashboardAssistantTrigger": { __esModule: true, default: () => null },
    "./SubscriptionWorkspace": { SubscriptionDetails: () => { throw Error("Unexpected managed-plan details"); } },
    "./DashboardViewerAccessProvider": { useDashboardViewerAccess: () => ({ paidActionsLocked: locked }) },
  };
  modules["@/app/dashboard/settings/_components/settingsContentLayout.module.css"] = modules["./settingsContentLayout.module.css"];
  const aliases: Record<string, string> = { "@/lib/subscriptionOffers": "offers", "@/lib/basicNavigation": "navigation", "@/lib/directSignupPolicy": "policy",
    "@/app/activer-mon-compte/DirectSignupPlans": "plans", "@/app/dashboard/settings/_components/SubscriptionComparison": "comparison",
    "@/lib/aiMediaPlanLimits": "media", "@/lib/dashboardEdition": "edition", "./reviewerAccess.ts": "reviewer", "@/lib/elementStyleLock": "locks" };
  function require(name: string): unknown {
    if (aliases[name]) return require(aliases[name]);
    if (Object.hasOwn(modules, name)) return modules[name];
    if (cache[name]) return cache[name].exports;
    if (!Object.hasOwn(sources, name)) throw Error("Unexpected product import " + name);
    const record = cache[name] = { exports: {} };
    new Function("require", "module", "exports", "process", sources[name])(require, record, record.exports, process);
    return record.exports;
  }
  const React = require("react") as typeof import("react");
  const ReactClient = require("react-dom/client") as typeof import("react-dom/client");
  const drawerContexts = { DrawerHeaderTabsContext: React.createContext(null), DrawerHeaderActionsContext: React.createContext(null), DrawerHeaderDetailsContext: React.createContext(null) };
  modules["./DrawerHeaderTabs"] = drawerContexts;
  modules["./DashboardSettingsTabs"] = { __esModule: true, default: ({ tabs, onSelect }: { tabs: Array<{ panel: string; label: string }>; onSelect(panel: string): void }) => React.createElement("nav", { role: "tablist" }, tabs.map(tab => React.createElement("button", { key: tab.panel, role: "tab", onClick: () => onSelect(tab.panel) }, tab.label))) };
  const Gate = (require("gate") as { default: typeof import("../../app/dashboard/_components/BasicSignupDashboardGate").default }).default;
  const Plans = (require("plans") as { default: typeof import("../../app/activer-mon-compte/DirectSignupPlans").default }).default;
  const Tabs = (require("tabs") as { default: typeof import("../../app/dashboard/_components/DashboardAccountTabs").default }).default;
  const Drawer = (require("drawer") as { default: typeof import("../../app/dashboard/SettingsDrawer").default }).default;
  type RequestRecord = { url: string; method: string; body: unknown; settled: boolean; credentials?: RequestCredentials; cache?: RequestCache; resolve(value: Response): void };
  const driver = window as unknown as Window & { requests: RequestRecord[]; reply(index: number, body: unknown, status?: number): void };
  driver.requests = [];
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, config = {}) => {
    const log = document.getElementById("fixture-network");
    if (log) log.textContent = (config.method || "GET") + " " + String(input) + " " + (config.body || "");
    if (options.nativeFetch) return nativeFetch(input, config);
    return new Promise((resolve, reject) => {
      const record = { url: String(input), method: config.method || "GET", body: config.body ? JSON.parse(String(config.body)) : null,
        settled: false, credentials: config.credentials, cache: config.cache, resolve };
      driver.requests.push(record);
      config.signal?.addEventListener("abort", () => { if (!record.settled) { record.settled = true; reject(new DOMException("Aborted", "AbortError")); } }, { once: true });
    });
  };
  driver.reply = (index, body, status = 200) => { const record = driver.requests[index]; record.settled = true; record.resolve(Response.json(body, { status })); };

  function Dashboard() {
    const [panel, setPanel] = React.useState<string | null>(options.panel || null);
    const [actions, setActions] = React.useState(0);
    const [passwordUpdates, setPasswordUpdates] = React.useState(0);
    const accountContent = React.createElement("div", { className: "fixture-account" },
      React.createElement(Tabs, { panel: panel ?? "compte", onSelect: setPanel }),
      panel === "abonnement" ? locked ? React.createElement(Plans, { email: "", checkout: null, mode: "panel" }) : React.createElement("p", null, "Abonnement actif — évolution disponible") :
        React.createElement("form", { onSubmit: event => { event.preventDefault(); setPasswordUpdates(value => value + 1); } },
          React.createElement("label", null, "Mot de passe", React.createElement("input", { type: "password", name: "synthetic-password" })),
          React.createElement("button", { type: "submit" }, "Modifier le mot de passe")),
      React.createElement("p", { id: "fixture-password-updates" }, "Modifications de test : " + passwordUpdates),
      React.createElement("button", { "data-dashboard-assistant-trigger": "", onClick: () => setActions(value => value + 1) }, "Assistant métier"));
    const drawerProps = { title: "Mon compte", isOpen: true, basicAccountAccess: locked, onClose: () => setPanel(null), children: accountContent };
    const account = panel ? React.createElement(Drawer, drawerProps) : null;
    return React.createElement(React.Fragment, null,
      React.createElement("header", { className: "fixture-topbar" }, React.createElement("strong", null, "iNrCy"), React.createElement("button", { "data-dashboard-action": "account", onClick: () => setPanel("compte") }, "Mon compte")),
      React.createElement("main", { className: "fixture-dashboard" }, React.createElement("h1", null, "Votre cockpit"),
        React.createElement("section", { className: "fixture-tools" }, ["Connecter mes canaux", "Publier", "iNr’Studio"].map(label => React.createElement("button", { key: label, onClick: () => setActions(value => value + 1) }, label))),
        React.createElement("p", { id: "fixture-executions" }, "Actions métier exécutées : " + actions)), account);
  }
  const gateProps = { locked, email: "synthetic@example.invalid", children: React.createElement(Dashboard) };
  ReactClient.createRoot(document.getElementById("root")!).render(React.createElement(React.StrictMode, null,
    React.createElement(Gate, gateProps)));
}

export function basicGateFixture(options: BasicFixtureOptions = {}) {
  const script = "(" + bootstrap.toString() + ")(" + JSON.stringify(sources) + "," + JSON.stringify(catalogs) + "," + JSON.stringify(options) + ");";
  return '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css
    + 'body{margin:0;background:#0c1a31;color:#f1f8ff;font-family:system-ui}.fixture-topbar{display:flex;justify-content:space-between;padding:24px}.fixture-dashboard{padding:30px}.fixture-tools{display:flex;gap:20px;flex-wrap:wrap;margin:30px 0}.fixture-tools button{min-height:130px;padding:24px;border:1px solid #6786ab;border-radius:20px;background:#1a3457;color:white;font:inherit}.fixture-topbar button,.fixture-account>button,.fixture-account nav button{padding:12px;border:1px solid #789;background:#183c53;color:white;border-radius:8px}.fixture-account{padding:24px;color:#f1f8ff}.fixture-account nav{display:flex;gap:12px;margin:20px 0}.fixture-account input{padding:10px;background:white;color:black}.fixture-log{position:fixed;bottom:0;left:0;z-index:99999;background:#fff;color:#123;font:11px monospace;max-width:100%;overflow-wrap:anywhere;pointer-events:none}</style></head><body><div id="root"></div><pre id="fixture-network" class="fixture-log">Test local : aucun compte ni paiement réel</pre><script>'
    + script.replace(/<\/script/gi, "<\\/script") + '</script></body></html>';
}
