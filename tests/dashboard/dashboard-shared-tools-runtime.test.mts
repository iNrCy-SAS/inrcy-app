import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { cloneElement, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import * as workspacePolicy from "../../lib/inrAgentWorkspaces.ts";
import * as editionPolicy from "../../lib/dashboardEdition.ts";
import * as mediaPlan from "../../lib/aiMediaPlanLimits.ts";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const require = createRequire(import.meta.url);
const dashboardMessages = JSON.parse(read("messages/fr-FR/dashboard.json"));
const shellMessages = JSON.parse(read("messages/fr-FR/shell.json"));
const localeMessages = new Map([["fr-FR", { dashboard: dashboardMessages, shell: shellMessages, agent: JSON.parse(read("messages/fr-FR/agent.json")), settings: JSON.parse(read("messages/fr-FR/settings.json")), booster: JSON.parse(read("messages/fr-FR/booster.json")) }]]);
function messagesFor(locale: string) {
  if (!localeMessages.has(locale)) localeMessages.set(locale, {
    dashboard: JSON.parse(read(`messages/${locale}/dashboard.json`)),
    shell: JSON.parse(read(`messages/${locale}/shell.json`)),
    agent: JSON.parse(read(`messages/${locale}/agent.json`)),
    settings: JSON.parse(read(`messages/${locale}/settings.json`)),
    booster: JSON.parse(read(`messages/${locale}/booster.json`)),
  });
  return localeMessages.get(locale)!;
}
const compiled = new Map<string, string>();
for (const file of ["DashboardModulesCard", "DashboardStandardModulesCard", "DashboardAgentLogoButton", "DashboardPremiumLockIcon", "DashboardPremiumCrown", "DashboardToolArtwork", "StudioIcon", "BoosterIcon"]) {
  compiled.set(file, ts.transpileModule(read(`app/dashboard/_components/${file}.tsx`), {
    fileName: `${file}.tsx`,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText);
}

type Props = Record<string, unknown>;
type Element = ReactElement<Props>;
type Effect = () => void | (() => void);
type HarnessOptions = {
  accountingAccess?: boolean;
  edition?: editionPolicy.DashboardEdition;
  subscriptionEdition?: editionPolicy.DashboardEdition;
  viewerIsAdmin?: boolean;
  paidActionsLocked?: boolean;
  adapter?: boolean;
  props?: Props;
  query?: string;
  pendingKey?: string | null;
  visibleKey?: string | null;
  pendingCount?: number;
  publicationPendingCount?: number;
  locale?: string;
};

function elements(tree: ReactNode): Element[] {
  if (Array.isArray(tree)) return tree.flatMap(elements);
  if (!isValidElement<Props>(tree)) return [];
  return [tree, ...elements(tree.props.children as ReactNode)];
}

function content(tree: ReactNode): string {
  if (Array.isArray(tree)) return tree.map(content).join("");
  if (typeof tree === "string" || typeof tree === "number") return String(tree);
  return isValidElement<Props>(tree) ? content(tree.props.children as ReactNode) : "";
}

function find(tree: ReactNode, predicate: (node: Element) => boolean): Element {
  const found = elements(tree).find(predicate);
  assert.ok(found, "Expected rendered control is missing");
  return found;
}

function hasClass(node: Element, name: string): boolean {
  return String(node.props.className ?? "").split(/\s+/u).includes(name);
}

function card(tree: ReactNode, name: string): Element {
  return find(tree, (node) => hasClass(node, name));
}

function action(tree: ReactNode, cardName: string): Element {
  const buttons = elements(card(tree, cardName)).filter((node) => node.type === "button" && !node.props["data-agent-workspace"] && !node.props["data-agent-planning-workspace"]);
  assert.ok(buttons.length, `No action in ${cardName}`);
  return buttons[buttons.length - 1];
}

function click(node: Element) {
  assert.equal(node.type, "button");
  assert.notEqual(node.props.disabled, true, "A disabled control must not be clicked");
  assert.equal(typeof node.props.onClick, "function");
  (node.props.onClick as () => void)();
}

/** Execute the real TSX with isolated hooks/navigation, retain its actual React elements
 * and callbacks, then use React's server renderer to validate the resulting markup.
 * No DOM, real account, network request or runtime production dependency is touched. */
function harness(options: HarnessOptions = {}) {
  const locale = options.locale ?? "fr-FR";
  const messages = messagesFor(locale);
  const calls = { routes: [] as string[], panels: [] as string[], warmups: [] as string[], begun: [] as string[], completed: [] as string[], enabled: [] as boolean[], callbacks: [] as string[] };
  const states: unknown[] = [];
  const modules = new Map<string, { default?: (props: Props) => ReactNode; [key: string]: unknown }>();
  let stateIndex = 0;
  let idIndex = 0;
  let effects: Effect[] = [];
  let pendingKey = options.pendingKey ?? null;
  let visibleKey = options.visibleKey ?? null;
  let pathname = "/dashboard";
  let query = new URLSearchParams(options.query);
  const pending = {
    get pendingKey() { return pendingKey; },
    beginAction(key: string) {
      if (pendingKey) return false;
      pendingKey = key;
      calls.begun.push(key);
      return true;
    },
    completeAction(key: string) { calls.completed.push(key); if (pendingKey === key) pendingKey = null; },
    isVisible(key: string) { return visibleKey === key; },
  };
  const mockRequire = (specifier: string): unknown => {
    if (specifier === "react/jsx-runtime") return require(specifier);
    if (specifier === "react") return {
      useId: () => `tools-test-${idIndex++}`,
      useState(initial: unknown) {
        const index = stateIndex++;
        if (!(index in states)) states[index] = typeof initial === "function" ? initial() : initial;
        return [states[index], (next: unknown) => { states[index] = typeof next === "function" ? next(states[index]) : next; }];
      },
      useEffect: (effect: Effect) => { effects.push(effect); },
    };
    if (specifier === "next-intl") return { useTranslations: (namespace: string) => (key: string, values: Props = {}) => {
      const value: unknown = `${namespace}.${key}`.split(".").reduce<unknown>((current, segment) => current && typeof current === "object" ? (current as Props)[segment] : undefined, messages);
      assert.equal(typeof value, "string", `Missing translation ${locale}/${namespace}.${key}`);
      return String(value).replace(/\{(\w+)\}/gu, (_, field) => String(values[field] ?? `{${field}}`));
    } };
    if (specifier === "next/navigation") return {
      usePathname: () => pathname, useSearchParams: () => query,
      useRouter: () => ({ replace: (path: string) => { calls.routes.push(path); } }),
    };
    if (specifier === "next/image") return { __esModule: true, default: ({ src, alt, width, height, className, title }: Props) => createElement("img", { src, alt, width, height, className, title }) };
    if (specifier === "next/dynamic") return { __esModule: true, default: () => (props: Props) => createElement("div", { "data-agent-planning": "true", "data-standard-mode": props.standardMode, "data-workspace": props.workspace }) };
    if (specifier.endsWith(".module.css")) return { __esModule: true, default: new Proxy({}, { get: (_target, key) => String(key) }) };
    if (specifier === "./WorkflowBaseModal") return { __esModule: true, default: (props: Props) => createElement("div", { role: "dialog", "aria-label": props.title, onClose: props.onClose }, props.headerActions as ReactNode, ...(Array.isArray(props.children) ? props.children : [props.children]) as ReactNode[]) };
    if (specifier === "./AdsChannelInfoModal") return { __esModule: true, default: (props: Props) => createElement("div", { role: "dialog", "aria-label": "iNr’ADS", onClick: props.onClose }) };
    if (specifier === "../_hooks/useDashboardI18n") return { useDashboardI18n: () => ({ ...messages.dashboard, locale }) };
    if (specifier === "../_hooks/useInrAgentPendingCount") return { useInrAgentPendingCount: (enabled: boolean, workspace?: "publications") => { calls.enabled.push(enabled); return enabled ? workspace === "publications" ? options.publicationPendingCount ?? 0 : options.pendingCount ?? 0 : 0; } };
    if (specifier === "./DashboardToolWarmup") return { requestDashboardToolWarmup: (path: string) => { calls.warmups.push(path); } };
    if (specifier === "@/hooks/useDelayedPendingAction") return { useDelayedPendingAction: () => pending };
    if (specifier === "@/lib/inrAgentWorkspaces") return workspacePolicy;
    if (specifier === "@/lib/dashboardEdition") return editionPolicy;
    if (specifier === "@/lib/aiMediaPlanLimits") return mediaPlan;
    if (specifier === "./DashboardViewerAccessProvider") return { useDashboardViewerAccess: () => ({
      viewerIsAdmin: options.viewerIsAdmin, paidActionsLocked: options.paidActionsLocked ?? false, accountingAccess: options.accountingAccess,
    }) };
    if (specifier === "./DashboardEditionProvider") return { useDashboardEdition: () => options.edition ?? "premium", useDashboardSubscriptionEdition: () => options.subscriptionEdition ?? options.edition ?? "premium" };
    if (specifier === "../dashboard.scroll") return { DASHBOARD_GEARBOX_ANCHOR_ID: "dashboard-gearbox" };
    const localName = specifier.replace(/^\.\//u, "");
    assert.ok(compiled.has(localName), `Unexpected dashboard dependency: ${specifier}`);
    return load(localName);
  };
  function load(name: string) {
    if (modules.has(name)) return modules.get(name)!;
    const record = { exports: {} as { default?: (props: Props) => ReactNode; [key: string]: unknown } };
    modules.set(name, record.exports);
    new Function("module", "exports", "require", compiled.get(name)!)(record, record.exports, mockRequire);
    return record.exports;
  }
  function expand(tree: ReactNode): ReactNode {
    if (Array.isArray(tree)) return tree.map(expand);
    if (!isValidElement<Props>(tree)) return tree;
    if (typeof tree.type === "function") return expand((tree.type as (props: Props) => ReactNode)(tree.props));
    const children = tree.props.children as ReactNode;
    // Keep static JSX siblings as separate arguments; replacing them with a new
    // dynamic array would manufacture React key warnings absent in the component.
    return Array.isArray(children)
      ? cloneElement(tree, {}, ...children.map(expand))
      : cloneElement(tree, {}, expand(children));
  }
  const component = load(options.adapter ? "DashboardStandardModulesCard" : "DashboardModulesCard").default!;
  return {
    calls,
    render() {
      stateIndex = 0;
      idIndex = 0;
      effects = [];
      const tree = expand(component({
        goToModule: (path: string) => { calls.routes.push(path); },
        openPanel: (panel: string) => { calls.panels.push(panel); },
        onOpenPremium: () => { calls.panels.push("abonnement"); },
        ...options.props,
      }));
      const html = renderToStaticMarkup(tree);
      return { tree, html };
    },
    flushEffects() { effects.forEach((effect) => effect()); },
    release() { pendingKey = null; visibleKey = null; },
    navigate(path: string, search = "") { pathname = path; query = new URLSearchParams(search); },
  };
}

const variants = [{ adapter: true, edition: "standard" as const }, { edition: "premium" as const }, { edition: "premium" as const }];
const basicVariants = [{ edition: "basic" as const }, { adapter: true, edition: "basic" as const }];

test("Basic keeps the shared cockpit, generator, Stats overview and its own Studio edition in both renderers", () => {
  for (const variant of basicVariants) {
    const { tree, html } = harness({ ...variant, props: {
      cockpit: createElement("section", { "data-slot": "cockpit" }, "Cockpit conservé"),
      generator: createElement("section", { "data-slot": "generator" }, "Générateur conservé"),
      overview: { leadsWeek: 125, leadsMonth: 689, oppTotal: 286, estimatedValue: 5720 },
    } }).render();
    const layout = card(tree, "lowerRow");
    assert.equal(layout.props["data-dashboard-basic-lower-blocks"], "true");
    const slots = elements(layout).filter((node) => node.props["data-slot"]);
    assert.deepEqual(slots.map((node) => node.props["data-slot"]), ["cockpit", "generator"]);
    assert.equal(layout.props["data-dashboard-standard-lower-blocks"], "true");
    assert.equal(elements(tree).some(node => node.props["data-dashboard-basic-media-tools"]), false);
    assert.doesNotMatch(html, /undefined|basicStatsGrid|basicMediaGrid|basicPremiumPanel/);
    const stats = find(tree, node => node.props["data-dashboard-relationship-tools"] === "true");
    const studio = find(card(stats, "studioCard"), node => hasClass(node, "studioEdition"));
    assert.equal(studio.props["data-studio-edition"], "basic");

    const overview = card(tree, "statsOverview");
    assert.ok(elements(card(stats, "statsCard")).includes(overview));
    assert.deepEqual(elements(overview).filter((node) => node.type === "dd").map(content), ["125", "689", "+286", `${(5720).toLocaleString("fr-FR")} €`]);
  }
});

test("Basic keeps publication, Stats, Studio, media library and Send history usable through either renderer", () => {
  for (const variant of basicVariants) {
    for (const [name, path] of [["statsCard", "/dashboard/stats"], ["studioCard", "/dashboard/generer-media"], ["sendCard", "/dashboard/mails?folder=publications&boxView=sent"]]) {
      const view = harness(variant);
      const tree = view.render().tree;
      const button = action(tree, name);
      assert.notEqual(button.props.disabled, true);
      assert.equal(button.props["data-dashboard-prefetch"], path);
      click(button);
      click(button);
      assert.deepEqual(view.calls.routes, [path], "repeat clicks stay guarded");
      assert.deepEqual(view.calls.warmups, [path]);
      assert.deepEqual(view.calls.panels, []);
      if (name === "sendCard") assert.equal(elements(card(tree, name)).filter((node) => hasClass(node, "settingsButton")).length, 0);
    }
    const libraryView = harness(variant);
    const library = find(card(libraryView.render().tree, "studioCard"), (node) => hasClass(node, "studioLibrary"));
    click(library);
    assert.deepEqual(libraryView.calls.routes, ["/dashboard/mediatheque"]);
    assert.deepEqual(libraryView.calls.warmups, ["/dashboard/mediatheque"]);

    const callbacks: string[] = [];
    const view = harness({ ...variant, props: {
      onOpenBoosterPublish: () => { callbacks.push("publish"); },
      onOpenBoosterStats: () => { callbacks.push("bilan"); },
      onOpenStats: () => { callbacks.push("stats"); },
      onOpenGeneratorSettings: () => { callbacks.push("settings"); },
    } });
    const tree = view.render().tree;
    click(find(tree, (node) => String(node.props["data-testid"]).endsWith("booster-publish")));
    view.release();
    click(find(tree, (node) => hasClass(node, "boosterStats")));
    view.release();
    click(action(tree, "statsCard"));
    view.release();
    click(find(tree, (node) => node.props["data-testid"] === "dashboard-stats-settings"));
    assert.deepEqual(callbacks, ["publish", "bilan", "stats", "settings"]);
    assert.deepEqual(view.calls.routes, []);
    assert.deepEqual(view.calls.panels, []);
  }
});

test("Basic previews all three agents disabled while keeping manual publication planning accessible", () => {
  for (const variant of basicVariants) {
    const view = harness(variant);
    const tree = view.render().tree;
    const agents = elements(tree).filter((node) => node.props["data-testid"] === "dashboard-agent-logo");
    assert.deepEqual(agents.map((node) => node.props["data-agent-workspace"]), ["publications", "stats", "campaigns"]);
    for (const agent of agents) {
      assert.equal(agent.props.disabled, true);
      assert.equal(agent.props["aria-disabled"], true);
      assert.equal(agent.props["data-dashboard-prefetch"], undefined);
      const availabilityHint = dashboardMessages.signatureTools.standardAgentHint;
      assert.equal(agent.props.title, availabilityHint);
      assert.ok(String(agent.props["aria-label"]).includes(availabilityHint));
    }
    const planning = elements(tree).filter((node) => node.props["data-agent-planning-workspace"]);
    assert.deepEqual(planning.map((node) => node.props["data-agent-planning-workspace"]), ["publications", "stats", "campaigns"]);
    assert.equal(planning[0].props.disabled, false);
    assert.equal(planning[1].props.disabled, true, "Basic cannot access the Standard Stats agent planning");
    assert.equal(planning[2].props.disabled, true, "Basic cannot access Premium campaigns planning");
    for (const control of planning.slice(1)) assert.equal(control.props["data-dashboard-prefetch"], undefined);
    assert.equal(elements(tree).some((node) => hasClass(node, "standardEditionBadge")), false);
    const contexts = elements(tree).filter((node) => hasClass(node, "contextual"));
    assert.equal(contexts.length, 3);
    for (const context of contexts) {
      assert.equal(context.props.title, dashboardMessages.signatureTools.standardAgentHint);
      assert.equal(elements(context).filter((node) => node.type === "img")[0].props.title, dashboardMessages.signatureTools.standardAgentHint);
    }
    assert.equal(content(tree).includes(dashboardMessages.signatureTools.standardAgentHint), false, "availability stays in accessible labels and tooltips, not visible dashboard copy");
    assert.equal(elements(tree).some((node) => node.props["data-agent-planning"] === "true"), false);
    assert.ok(view.calls.enabled.every((enabled) => enabled === false));
    assert.deepEqual(view.calls.routes, []);
    assert.deepEqual(view.calls.panels, []);
    assert.deepEqual(view.calls.warmups, []);
    click(planning[0]);
    assert.deepEqual(view.calls.routes, ["/dashboard/agent/publications"]);
    assert.deepEqual(view.calls.panels, []);
  }
});

test("Basic, Standard, Premium and Founder render the same signature cards, hierarchy and shared CSS", () => {
  const expected = ["boosterCard", "statsCard", "sendCard", "studioCard", "adsCard", "campaignCard", "calendarCard", "siteCard"];
  for (const variant of [...basicVariants, ...variants]) {
    const { tree, html } = harness(variant).render();
    const cards = elements(tree).flatMap((node) => expected.filter((name) => hasClass(node, name)));
    assert.deepEqual(cards, expected);
    assert.equal(elements(tree).filter((node) => hasClass(node, "signatureGrid")).length, 2);
    const toolsGrid = find(tree, (node) => node.props["data-dashboard-relationship-tools"] === "true");
    assert.deepEqual(elements(toolsGrid).filter((node) => node.type === "article").map((node) => expected.find((name) => hasClass(node, name))), ["statsCard", "sendCard", "studioCard"]);
    assert.equal(elements(tree).some(node => hasClass(node, "reputationCard")), false);
    const premiumGrid = find(tree, (node) => node.props["data-dashboard-premium-tools"] === "true");
    assert.deepEqual(elements(premiumGrid).filter((node) => node.type === "article").map((node) => expected.find((name) => hasClass(node, name))), ["adsCard", "campaignCard", "calendarCard", "siteCard"]);
    assert.equal(elements(premiumGrid).filter((node) => hasClass(node, "boosterCard")).length, 0);
    assert.ok(html.includes(dashboardMessages.signatureTools.premiumTitle));
    assert.ok(html.includes(dashboardMessages.signatureTools.pilotTitle));
    assert.doesNotMatch(html, /undefined|standardActionStack|premiumDashboardList/);
  }
});

test("the shared dashboard preserves supplied cockpit and generator content and shows real overview metrics only inside Stats", () => {
  for (const variant of variants) {
    const view = harness({ ...variant, props: {
      cockpit: createElement("section", { "data-slot": "cockpit" }, "Cockpit conservé"),
      generator: createElement("section", { "data-slot": "generator" }, "Générateur conservé"),
      overview: { leadsWeek: 125, leadsMonth: 689, oppTotal: 286, estimatedValue: 5720 },
    } });
    const { tree } = view.render();
    const layout = card(tree, "lowerRow");
    const children = elements(layout).filter((node) => node.props["data-slot"] || hasClass(node, "boosterCard") || hasClass(node, "creationPanel") || hasClass(node, "pilotPanel"));
    assert.deepEqual(children.map((node) => node.props["data-slot"] ?? ["boosterCard", "creationPanel", "pilotPanel"].find((name) => hasClass(node, name))), ["cockpit", "boosterCard", "generator", "creationPanel", "pilotPanel"]);
    const overview = card(tree, "statsOverview");
    assert.ok(elements(card(tree, "statsCard")).includes(overview));
    assert.deepEqual(elements(overview).filter((node) => node.type === "dd").map(content), ["125", "689", "+286", `${(5720).toLocaleString("fr-FR")} €`]);
    assert.equal(elements(tree).filter((node) => hasClass(node, "statsOverview")).length, 1);

    const unavailable = harness({ ...variant, props: { overview: { leadsWeek: null, leadsMonth: null, oppTotal: null, estimatedValue: null } } }).render().tree;
    assert.deepEqual(elements(card(unavailable, "statsOverview")).filter((node) => node.type === "dd").map(content), ["—", "—", "—", "—"]);
  }
});

test("Stats settings reuse the supplied generator settings action without intercepting Stats or agent navigation", () => {
  for (const variant of variants) {
    const callbacks: string[] = [];
    const view = harness({ ...variant, props: {
      onOpenGeneratorSettings: () => { callbacks.push("settings"); },
      onOpenStats: () => { callbacks.push("stats"); },
    } });
    const tree = view.render().tree;
    const settings = find(card(tree, "statsCard"), (node) => node.props["data-testid"] === "dashboard-stats-settings");
    assert.equal(settings.props["aria-haspopup"], "dialog");
    click(settings);
    assert.deepEqual(callbacks, ["settings"]);
    assert.deepEqual(view.calls.routes, []);
    assert.deepEqual(view.calls.panels, []);
    assert.deepEqual(view.calls.warmups, []);
    assert.deepEqual(view.calls.begun, []);

    click(action(tree, "statsCard"));
    assert.deepEqual(callbacks, ["settings", "stats"]);
    assert.deepEqual(view.calls.warmups, ["/dashboard/stats"]);
    view.release();
    click(find(card(tree, "statsCard"), (node) => node.props["data-agent-workspace"] === "stats"));
    assert.deepEqual(view.calls.routes, [workspacePolicy.INR_AGENT_WORKSPACES.stats.href]);

    const withoutCallback = harness(variant).render().tree;
    assert.equal(elements(withoutCallback).filter((node) => node.props["data-testid"] === "dashboard-stats-settings").length, 0);
  }
});

test("the shared visual copy and Ads channel information are translated in all ten locales", () => {
  const keys = ["createTitle", "pilotTitle", "basicActivityTitle", "basicMediaTitle", "standardAgentHint", "premiumTitle", "mailCampaigns", "mailCampaignDescription", "businessSpace", "amplify", "imagine", "automate", "adsDescription", "createCampaign", "comingSoon", "openStudio", "studioPlanDescription", "studioPlanLocked", "studioPlanAdmin", "access", "manage", "open", "viewStats", "dnaDescription"].sort();
  const adsInfoKeys = ["open", "title", "close", "google", "pinterest", "openai", "meta", "linkedin", "tiktok", "x"].sort();
  for (const locale of ["fr-FR", "en-GB", "de-DE", "es-ES", "it-IT", "nl-NL", "pt-PT", "th-TH", "zh-CN", "tr-TR"]) {
    const translated = messagesFor(locale).dashboard.signatureTools as Record<string, string | Record<string, string>>;
    assert.ok(translated, `${locale} signatureTools catalog`);
    assert.deepEqual(Object.keys(translated).sort(), [...keys, "adsInfo"].sort(), locale);
    for (const key of keys) assert.ok(typeof translated[key] === "string" && translated[key].trim(), `${locale}/${key}`);
    const adsInfo = translated.adsInfo as Record<string, string>;
    assert.deepEqual(Object.keys(adsInfo).sort(), adsInfoKeys, `${locale}/adsInfo`);
    for (const key of adsInfoKeys) assert.ok(adsInfo[key]?.trim(), `${locale}/adsInfo.${key}`);
    for (const variant of [...basicVariants, ...variants.slice(0, 2)]) {
      const { tree } = harness({ ...variant, locale }).render();
      const rendered = content(tree);
      for (const key of ["premiumTitle", "pilotTitle", "mailCampaigns", "adsDescription"]) {
        const expected = translated[key];
        assert.ok(typeof expected === "string" && rendered.includes(expected), `${locale} rendered ${key}`);
      }
    }
  }
});

test("Ads information stays disabled in Basic and Standard and opens without navigation for Premium and Founder", () => {
  for (const variant of [...basicVariants, ...variants]) {
    const view = harness(variant);
    const info = find(card(view.render().tree, "adsCard"), (node) => hasClass(node, "adsInfoButton"));
    assert.equal(info.props["aria-haspopup"], "dialog");
    if (variant.edition === "basic" || variant.edition === "standard") {
      assert.equal(info.props.disabled, true);
      assert.deepEqual(view.calls.routes, []);
      continue;
    }
    click(info);
    const dialog = find(view.render().tree, (node) => node.props.role === "dialog" && node.props["aria-label"] === "iNr’ADS");
    assert.ok(dialog);
    assert.deepEqual(view.calls.routes, []);
    assert.deepEqual(view.calls.panels, []);
  }
});

test("Standard Send opens publication history only without any settings control or Premium lock", () => {
  for (const variant of [variants[0], { edition: "standard" as const, props: { standardMode: false } }]) {
    const standard = harness(variant);
    const tree = standard.render().tree;
    const sendCard = card(tree, "sendCard");
    assert.equal(elements(sendCard).filter((node) => hasClass(node, "settingsButton")).length, 0);
    assert.equal(elements(sendCard).filter((node) => node.type === "button").length, 1);
    assert.doesNotMatch(renderToStaticMarkup(sendCard), /settingsButton|Premium|M8 10V7a4 4 0 0 1 8 0v3/);
    const send = action(tree, "sendCard");
    const path = "/dashboard/mails?folder=publications&boxView=sent";
    assert.equal(send.props["data-dashboard-prefetch"], path);
    click(send);
    assert.deepEqual(standard.calls.routes, [path]);
    assert.deepEqual(standard.calls.warmups, [path]);
    assert.deepEqual(standard.calls.panels, []);
  }
});

test("Basic and Standard keep Premium tools locked and open the offer from the section lock", () => {
  for (const variant of [...basicVariants, variants[0], { edition: "standard" as const }]) {
    const view = harness({ ...variant, query: "action=campaigns", props: { adsPilotEnabled: true } });
    view.render();
    view.flushEffects();
    const tree = view.render().tree;
    const premium = find(tree, node => node.props["data-dashboard-premium-tools"] === "true");
    assert.equal(premium.type, "fieldset");
    assert.ok(!premium.props.disabled);
    for (const name of ["adsCard", "calendarCard", "campaignCard"]) {
      const button = action(premium, name);
      assert.equal(button.props.disabled, true, name);
      assert.doesNotMatch(content(button), /Premium/);
      assert.equal(button.props["data-dashboard-prefetch"], undefined, name);
    }
    const calendarSettings = elements(card(tree, "calendarCard")).filter(node => hasClass(node, "settingsButton"));
    assert.equal(calendarSettings.length, 1);
    assert.equal(calendarSettings[0].props.disabled, true);
    assert.equal(elements(card(tree, "siteCard")).filter(node => hasClass(node, "settingsButton")).length, 0, "Sites must not gain a top settings lock");
    assert.equal(elements(premium).some(node => node.props["data-dashboard-prefetch"]), false);
    assert.equal(elements(tree).some(node => node.props.role === "dialog"), false, "direct campaign query stays locked");
    assert.deepEqual(view.calls.panels, []);
    const unlock = find(tree, node => node.props["data-testid"] === "dashboard-premium-unlock");
    assert.equal(unlock.props["aria-label"], dashboardMessages.helpCenter.viewOffers);
    const sites = action(premium, "siteCard");
    assert.equal(sites.props.disabled, true);
    assert.equal(sites.props.onClick, undefined);
    assert.equal(content(sites), dashboardMessages.siteWorkspace.cardAction + "→");
    assert.equal(elements(premium).includes(unlock), false, "the section lock stays outside the cards");
    click(unlock);
    assert.deepEqual(view.calls.panels, ["abonnement"]);
    assert.deepEqual(view.calls.begun, ["panel:abonnement"]);
    assert.deepEqual(view.calls.routes, []);
    assert.deepEqual(view.calls.warmups, []);
    assert.equal(elements(view.render().tree).some(node => node.props.role === "dialog"), false);
  }
});

test("Studio shows the subscription level and plan credits independently of temporary Premium access", () => {
  for (const locale of ["fr-FR", "de-DE", "en-GB", "it-IT", "es-ES", "nl-NL", "pt-PT", "th-TH", "zh-CN", "tr-TR"]) {
    const messages = messagesFor(locale);
    const icons = new Set<string>();
    for (const subscriptionEdition of mediaPlan.AI_MEDIA_EDITIONS) {
      const view = harness({ locale, edition: "premium", subscriptionEdition });
      const studio = card(view.render().tree, "studioCard");
      const badge = find(studio, node => node.props["data-studio-edition"] === subscriptionEdition);
      const label = subscriptionEdition === "basic" ? messages.settings.subscription_basic_name : subscriptionEdition === "standard" ? "Standard" : "Premium";
      const credits = mediaPlan.getAiMediaMonthlyCredits(subscriptionEdition).toLocaleString(locale);
      assert.equal(badge.type, "button");
      assert.equal(badge.props.type, "button");
      assert.equal(badge.props["data-inrcy-tooltip-toggle"], "");
      assert.equal(badge.props["aria-label"], "iNr’Studio — " + label);
      assert.equal(badge.props["data-inrcy-tooltip-title"], badge.props["aria-label"]);
      assert.equal(badge.props["data-inrcy-tooltip-description"], messages.dashboard.signatureTools.studioPlanDescription.replace("{credits}", credits));
      assert.ok(String(badge.props["data-inrcy-tooltip-description"]).includes(credits));
      assert.equal(badge.props["data-dashboard-prefetch"], undefined);
      assert.equal(badge.props.onClick, undefined, "only the shared tooltip handles this action");
      icons.add(String(find(badge, node => node.type === "path").props.d));
      assert.deepEqual(view.calls.routes, []);
      assert.deepEqual(view.calls.warmups, []);
    }
    assert.equal(icons.size, 3);
    for (const [options, expected] of [
      [{ viewerIsAdmin: true }, messages.dashboard.signatureTools.studioPlanAdmin],
      [{ paidActionsLocked: true }, messages.dashboard.signatureTools.studioPlanLocked],
    ] as const) {
      const badge = find(harness({ ...options, locale }).render().tree, node => hasClass(node, "studioEdition"));
      assert.ok(expected);
      assert.equal(badge.props["data-inrcy-tooltip-description"], expected);
    }
  }
});

test("Sites beta information is visible for every edition and only an authorized callback opens the workspace", () => {
  for (const variant of [...basicVariants, ...variants]) {
    const unavailable = harness(variant);
    const tree = unavailable.render().tree;
    const button = action(tree, "siteCard");
    assert.equal(button.props.disabled, true);
    assert.equal(button.props.onClick, undefined);
    assert.equal(button.props.onPointerEnter, undefined);
    assert.equal(button.props.onFocus, undefined);
    assert.equal(button.props["data-dashboard-prefetch"], undefined);
    assert.equal(content(button), dashboardMessages.siteWorkspace.cardAction + "→");
    const info = find(card(tree, "siteCard"), node => node.props["data-inrcy-tooltip-toggle"] === "");
    assert.equal(info.type, "button");
    assert.equal(info.props.type, "button");
    assert.equal(info.props.onPointerEnter, undefined);
    assert.equal(info.props.onFocus, undefined);
    assert.equal(info.props["data-dashboard-prefetch"], undefined);
    assert.equal(info.props["data-inrcy-tooltip-description"], dashboardMessages.siteWorkspace.cardBetaDescription);
    assert.equal(info.props["data-inrcy-tooltip-title"], dashboardMessages.siteWorkspace.cardBetaTitle);
    assert.equal(content(info), dashboardMessages.siteWorkspace.cardNew + "i");
    assert.equal(elements(card(tree, "siteCard")).filter(node => node.props["data-inrcy-tooltip-toggle"] === "").length, 1);
    assert.equal(elements(tree).filter(node => node.props["data-inrcy-tooltip-toggle"] === "").length, 2);
    assert.deepEqual(unavailable.calls.routes, []);
    assert.deepEqual(unavailable.calls.panels, []);
    assert.deepEqual(unavailable.calls.warmups, []);

    let opened = 0;
    const available = harness({ ...variant, props: { onOpenSites: () => { opened++; } } });
    const open = action(available.render().tree, "siteCard");
    assert.equal(open.props.disabled, false);
    assert.equal(open.props["data-dashboard-prefetch"], undefined);
    assert.equal(content(open), dashboardMessages.siteWorkspace.cardAction + "→");
    click(open);
    assert.equal(opened, 1);
    assert.deepEqual(available.calls.routes, []);
    assert.deepEqual(available.calls.panels, []);
    assert.deepEqual(available.calls.warmups, []);
  }
});

test("Sites waits for intent, prevents duplicate clicks, releases cancellation and follows the protected route", async () => {
  const key = "route:/dashboard/sites";
  let requests = 0;
  const props = { onOpenSites: async () => ++requests > 1 };
  const view = harness({ props });
  const button = action(view.render().tree, "siteCard");
  assert.deepEqual(view.calls.warmups, []);
  (button.props.onPointerEnter as () => void)();
  (button.props.onFocus as () => void)();
  assert.deepEqual(view.calls.warmups, ["/dashboard/sites", "/dashboard/sites"]);
  assert.equal(requests, 0);
  const open = button.props.onClick as () => Promise<void>;
  await Promise.all([open(), open()]);
  assert.equal(requests, 1);
  assert.deepEqual(view.calls.completed, [key], "refusal releases the button");
  await Promise.all([open(), open()]);
  assert.equal(requests, 2);
  assert.deepEqual(view.calls.begun, [key, key]);
  assert.deepEqual(view.calls.completed, [key], "approval waits for the actual route");
  view.navigate("/dashboard/sites");
  view.render();
  view.flushEffects();
  assert.deepEqual(view.calls.completed, [key, key]);
  const slow = action(harness({ props, pendingKey: key, visibleKey: key }).render().tree, "siteCard");
  assert.equal(slow.props.disabled, true);
  assert.equal(slow.props["aria-busy"], true);
  assert.ok(content(slow).includes(shellMessages.chargement_01cba1df));
});

test("Premium and Founder retain direct tool routes, settings panels and the real campaign chooser", () => {
  for (const edition of ["premium"] as const) {
    for (const [name, path] of [["sendCard", "/dashboard/mails"], ["calendarCard", "/dashboard/agenda"]]) {
      const unlocked = harness({ edition });
      click(action(unlocked.render().tree, name));
      assert.deepEqual(unlocked.calls.routes, [path]);
      assert.deepEqual(unlocked.calls.warmups, [path]);
    }
    for (const [name, panel] of [["sendCard", "mails"], ["calendarCard", "agenda"]]) {
      const unlocked = harness({ edition });
      const tree = unlocked.render().tree;
      assert.equal(elements(tree).filter((node) => hasClass(node, "settingsButton")).length, 4, "Send, Calendar, Studio library and Ads information remain available");
      const settings = find(card(tree, name), (node) => hasClass(node, "settingsButton"));
      assert.match(renderToStaticMarkup(settings), /M12 15\.5a3\.5 3\.5/);
      assert.doesNotMatch(renderToStaticMarkup(settings), /M8 10V7a4 4 0 0 1 8 0v3/);
      click(settings);
      assert.deepEqual(unlocked.calls.panels, [panel]);
    }
    for (const path of ["/dashboard/propulser", "/dashboard/fideliser"]) {
      const campaigns = harness({ edition });
      click(action(campaigns.render().tree, "campaignCard"));
      const chooser = campaigns.render().tree;
      assert.ok(elements(chooser).some((node) => node.props.role === "dialog"));
      campaigns.release();
      const label = path.endsWith("propulser") ? dashboardMessages.modules.propulserTitle : dashboardMessages.modules.fideliserTitle;
      click(find(chooser, (node) => node.type === "button" && content(node).includes(label)));
      assert.deepEqual(campaigns.calls.routes, [path]);
    }
  }
});

test("the mobile campaign destination opens the chooser, preserves unrelated query values on close and follows back navigation", () => {
  for (const edition of ["premium"] as const) {
    const view = harness({ edition, query: "action=campaigns&help=1" });
    view.render();
    view.flushEffects();
    const dialog = find(view.render().tree, (node) => node.props.role === "dialog");
    assert.ok(content(dialog).includes(dashboardMessages.modules.propulserTitle));
    assert.ok(content(dialog).includes(dashboardMessages.modules.fideliserTitle));
    (dialog.props.onClose as () => void)();
    assert.deepEqual(view.calls.routes, ["/dashboard?help=1"]);
    assert.equal(elements(view.render().tree).some((node) => node.props.role === "dialog"), false);

    const back = harness({ edition, query: "action=campaigns" });
    back.render();
    back.flushEffects();
    assert.ok(elements(back.render().tree).some((node) => node.props.role === "dialog"));
    back.navigate("/dashboard");
    back.render();
    back.flushEffects();
    assert.equal(elements(back.render().tree).some((node) => node.props.role === "dialog"), false);
  }
  for (const options of [{ edition: "standard" as const }, { edition: "premium" as const, adapter: true }]) {
    const view = harness({ ...options, query: "action=campaigns" });
    view.render();
    view.flushEffects();
    assert.equal(elements(view.render().tree).some((node) => node.props.role === "dialog"), false);
    assert.deepEqual(view.calls.routes, []);
  }
});

test("both editions preserve Booster publish, distinct Bilan and Stats callbacks plus their route fallbacks", () => {
  for (const variant of variants) {
    for (const [name, callbackName, fallback] of [
      ["publish", "onOpenBoosterPublish", "/dashboard?action=publish"],
      ["bilan", "onOpenBoosterStats", "/dashboard?stats=1"],
      ["stats", "onOpenStats", "/dashboard/stats"],
    ]) {
      for (const useCallback of [false, true]) {
        let count = 0;
        const view = harness({ ...variant, props: useCallback ? { [callbackName]: () => { count += 1; } } : {} });
        const tree = view.render().tree;
        const button = name === "bilan" ? find(tree, (node) => hasClass(node, "boosterStats")) : name === "publish" ? find(tree, (node) => String(node.props["data-testid"]).endsWith("booster-publish")) : action(tree, "statsCard");
        click(button);
        assert.equal(count, useCallback ? 1 : 0);
        assert.deepEqual(view.calls.routes, useCallback ? [] : [fallback]);
      }
    }
  }
});

test("Studio keeps its accessible route while Google reviews leave the dashboard cards in every edition", () => {
  for (const variant of variants) {
    for (const [name, path] of [["studioCard", "/dashboard/generer-media"]]) {
      const view = harness(variant);
      click(action(view.render().tree, name));
      assert.deepEqual(view.calls.routes, [path]);
      assert.deepEqual(view.calls.warmups, [path]);
      assert.equal(editionPolicy.isStandardDashboardRouteAllowed(path), true);
    }
  }
});

test("the Studio library shortcut opens the existing media library without replacing Studio or bypassing the action guard", () => {
  for (const variant of variants) {
    const view = harness(variant);
    const tree = view.render().tree;
    const library = find(card(tree, "studioCard"), (node) => hasClass(node, "studioLibrary"));
    assert.equal(library.props["aria-label"], dashboardMessages.userMenu.media);
    assert.equal(library.props.title, dashboardMessages.userMenu.media);
    assert.equal(library.props["data-dashboard-prefetch"], "/dashboard/mediatheque");
    click(library);
    click(library);
    assert.deepEqual(view.calls.routes, ["/dashboard/mediatheque"]);
    assert.deepEqual(view.calls.warmups, ["/dashboard/mediatheque"]);
    assert.deepEqual(view.calls.panels, []);

    view.release();
    click(action(tree, "studioCard"));
    assert.deepEqual(view.calls.routes, ["/dashboard/mediatheque", "/dashboard/generer-media"]);
    assert.deepEqual(view.calls.warmups, ["/dashboard/mediatheque", "/dashboard/generer-media"]);

    const loading = harness({ ...variant, visibleKey: "route:/dashboard/mediatheque" }).render().tree;
    const busyLibrary = find(card(loading, "studioCard"), (node) => hasClass(node, "studioLibrary"));
    assert.equal(busyLibrary.props.disabled, true);
    assert.equal(busyLibrary.props["aria-busy"], true);
    assert.notEqual(action(loading, "studioCard").props.disabled, true);
  }
});

test("the three contextual agents open the correct workspace and preserve campaign access", () => {
  for (const variant of variants) {
    for (const [workspace, path] of Object.entries(workspacePolicy.INR_AGENT_WORKSPACES)) {
      const view = harness(variant);
      const logo = find(view.render().tree, (node) => node.props["data-agent-workspace"] === workspace);
      const locked = variant.edition === "standard" && workspace === "campaigns";
      if (locked) assert.equal(logo.props.disabled, true);
      else click(logo);
      assert.deepEqual(view.calls.routes, locked ? [] : [path.href]);
      assert.deepEqual(view.calls.panels, []);
      assert.deepEqual(view.calls.warmups, locked ? [] : [path.href]);
    }
  }
});

test("planning shortcuts open a scoped read-only plan and keep Standard campaign access locked", () => {
  for (const variant of variants) {
    for (const workspace of Object.keys(workspacePolicy.INR_AGENT_WORKSPACES)) {
      const view = harness(variant);
      const icon = find(view.render().tree, (node) => node.props["data-agent-planning-workspace"] === workspace);
      const locked = variant.edition === "standard" && workspace === "campaigns";
      if (locked) { assert.equal(icon.props.disabled, true); assert.deepEqual(view.calls.panels, []); }
      else {
        click(icon);
        const planning = find(view.render().tree, (node) => node.props["data-agent-planning"] === "true");
        assert.equal(planning.props["data-workspace"], workspace);
      }
      assert.deepEqual(view.calls.routes, []);
    }
  }
});

test("available Ads opens for Premium and Founder while Standard stays locked, including for a Sites pilot", () => {
  for (const variant of variants) for (const sitesPilot of [false, true]) {
    const onOpenSites = sitesPilot ? () => assert.fail("Ads must not dispatch the Sites action") : undefined;
    const unavailable = harness({ ...variant, props: { onOpenSites } });
    const coming = action(unavailable.render().tree, "adsCard");
    assert.equal(coming.props.disabled, true);
    assert.equal(coming.props.onClick, undefined);
    assert.equal(coming.props["data-dashboard-prefetch"], undefined);
    assert.match(content(coming), /À venir/);
    const available = harness({ ...variant, props: { adsPilotEnabled: true, onOpenSites } });
    const button = action(available.render().tree, "adsCard");
    const standard = variant.edition === "standard";
    assert.equal(button.props.disabled, standard);
    if (!standard) click(button);
    assert.deepEqual(available.calls.routes, standard ? [] : ["/dashboard/ads"]);
    assert.deepEqual(available.calls.panels, []);
    assert.equal(button.props["data-dashboard-prefetch"], standard ? undefined : "/dashboard/ads");
  }
  assert.equal(editionPolicy.isStandardDashboardRouteAllowed("/dashboard/ads"), false);
  assert.equal(editionPolicy.isStandardApiRouteAllowed("/api/ads/campaigns"), false);
});

test("the provider remains fail-closed when Standard is rendered directly or overrides a Founder preview", () => {
  for (const options of [{ edition: "standard" as const, props: { standardMode: false } }, { edition: "premium" as const, adapter: true }]) {
    const view = harness(options);
    const tree = view.render().tree;
    const sites = action(tree, "siteCard");
    assert.equal(sites.props.disabled, true);
    assert.equal(sites.props.onClick, undefined);
    assert.equal(content(sites), dashboardMessages.siteWorkspace.cardAction + "→");
    assert.deepEqual(view.calls.panels, []);
    assert.deepEqual(view.calls.routes, []);
  }
  for (const variant of [...variants, { edition: "premium" as const, adapter: true }]) {
    for (const accountingAccess of [false, true]) {
      const cash = harness({ ...variant, accountingAccess, query: "action=cash" });
      cash.render();
      cash.flushEffects();
      const hasCash = elements(cash.render().tree).some((node) => node.props.role === "dialog");
      assert.equal(hasCash, accountingAccess);
    }
  }
});

test("contextual icons remain distinct and disabled when account access is unavailable", () => {
  for (const variant of variants) {
    for (const enabled of [true, false]) {
      const view = harness({ ...variant, props: { inrAgentEnabled: enabled } });
      const tree = view.render().tree;
      const logos = elements(tree).filter((node) => node.props["data-testid"] === "dashboard-agent-logo");
      assert.equal(logos.length, 3);
      logos.forEach((logo) => assert.equal(logo.props.disabled, !enabled || variant.edition === "standard" && logo.props["data-agent-workspace"] === "campaigns"));
      const sources = elements(tree).filter((node) => node.type === "img" && String(node.props.src).startsWith("/agent/agent-")).map((node) => node.props.src);
      assert.equal(new Set(sources).size, 3);
      // A global count must not be repeated as the count of every specialist.
      assert.equal(elements(tree).filter((node) => node.props["data-testid"] === "dashboard-agent-pending-badge").length, 0);
      if (!enabled) assert.ok(logos.every((logo) => logo.props["data-dashboard-prefetch"] === undefined));
    }
  }
});

test("Automatiser affiche uniquement les publications à valider, masque zéro et respecte l'accès du compte", () => {
  for (const variant of variants) {
    for (const publicationPendingCount of [0, 7, 105]) {
      const tree = harness({ ...variant, pendingCount: 31, publicationPendingCount }).render().tree;
      const badges = elements(tree).filter(node => node.props["data-testid"] === "dashboard-agent-publication-pending-badge");
      assert.equal(badges.length, publicationPendingCount > 0 ? 1 : 0);
      if (publicationPendingCount > 0) {
        const expected = publicationPendingCount > 99 ? "99+" : String(publicationPendingCount);
        assert.equal(content(badges[0]), expected);
        const publicationButton = find(tree, node => node.type === "button" && node.props["data-agent-workspace"] === "publications");
        assert.ok(elements(publicationButton).includes(badges[0]));
        assert.ok(String(publicationButton.props["aria-label"]).includes(expected));
      }
      for (const node of elements(tree).filter(node => node.type === "button" && ["stats", "campaigns"].includes(String(node.props["data-agent-workspace"])))) {
        assert.equal(elements(node).filter(child => child.props["data-testid"] === "dashboard-agent-publication-pending-badge").length, 0);
      }
    }
    const disabledTree = harness({ ...variant, props: { inrAgentEnabled: false }, publicationPendingCount: 7 }).render().tree;
    assert.equal(elements(disabledTree).filter(node => node.props["data-testid"] === "dashboard-agent-publication-pending-badge").length, 0);
  }
  for (const variant of basicVariants) {
    const tree = harness({ ...variant, publicationPendingCount: 7 }).render().tree;
    assert.equal(elements(tree).filter(node => node.props["data-testid"] === "dashboard-agent-publication-pending-badge").length, 0);
  }
});

test("the shared delayed action guard blocks repeat clicks and preserves Standard publish panel completion", () => {
  for (const variant of variants) {
    const view = harness(variant);
    const button = action(view.render().tree, "studioCard");
    click(button);
    click(button);
    assert.deepEqual(view.calls.routes, ["/dashboard/generer-media"]);
    assert.deepEqual(view.calls.begun, ["route:/dashboard/generer-media"]);
    view.navigate("/dashboard/generer-media");
    view.render();
    view.flushEffects();
    assert.deepEqual(view.calls.completed, ["route:/dashboard/generer-media"]);

    const publish = harness({ ...variant, pendingKey: "modal:publish", query: "panel=abonnement" });
    publish.render();
    publish.flushEffects();
    assert.deepEqual(publish.calls.completed, variant.edition === "standard" ? ["modal:publish"] : []);

    const busy = harness({ ...variant, visibleKey: "route:/dashboard/agent/publications" });
    const busyTree = busy.render().tree;
    const busyAgent = find(busyTree, (node) => node.props["data-agent-workspace"] === "publications");
    assert.equal(busyAgent.props.disabled, true);
    assert.equal(busyAgent.props["aria-busy"], true);
  }
});
