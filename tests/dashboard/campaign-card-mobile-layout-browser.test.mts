import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, webkit, type Page } from "@playwright/test";
import ts from "typescript";
import * as workspacePolicy from "../../lib/inrAgentWorkspaces.ts";
import * as editionPolicy from "../../lib/dashboardEdition.ts";
import * as mediaPlan from "../../lib/aiMediaPlanLimits.ts";

const require = createRequire(import.meta.url);
const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const css = read("app/dashboard/_components/DashboardSignatureTools.module.css") +
  read("app/dashboard/_components/DashboardAgentLogoButton.module.css").replace(/\.([a-zA-Z_][\w-]*)/g, ".agent-$1");
const compiled = new Map<string, string>();
for (const name of ["DashboardModulesCard", "DashboardAgentLogoButton", "DashboardPremiumLockIcon", "DashboardPremiumCrown", "DashboardToolArtwork", "StudioIcon", "BoosterIcon"]) {
  compiled.set(name, ts.transpileModule(read(`app/dashboard/_components/${name}.tsx`), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText);
}
type Props = Record<string, unknown>;

/** Real tool/agent markup and styles; only routing, entitlement and account hooks are isolated. */
function markup(locale: string, standard: boolean, sites = false, basic = false, openingSites = false) {
  const edition = basic ? "basic" : standard ? "standard" : "premium";
  const messages = Object.fromEntries(["dashboard", "shell", "agent", "settings"].map(name => [name, JSON.parse(read(`messages/${locale}/${name}.json`))]));
  const cache = new Map<string, { exports: { default?: ComponentType<Props> } }>();
  const noOp = () => {};
  function load(name: string) {
    if (cache.has(name)) return cache.get(name)!.exports;
    assert.ok(compiled.has(name), `Unexpected tool component ${name}`);
    const record: { exports: { default?: ComponentType<Props> } } = { exports: {} };
    cache.set(name, record);
    new Function("module", "exports", "require", compiled.get(name)!)(record, record.exports, (id: string): unknown => {
      if (id === "react" || id === "react/jsx-runtime") return require(id);
      if (id.endsWith(".module.css")) return { __esModule: true, default: new Proxy({}, { get: (_, key) => (id.includes("DashboardAgentLogoButton") ? "agent-" : "") + String(key) }) };
      if (id === "next/image") return { __esModule: true, default: ({ src, alt, className, width, height }: Props) => createElement("img", { src, alt, className, width, height }) };
      if (id === "next/dynamic") return { __esModule: true, default: () => () => null };
      if (id === "next/navigation") return { usePathname: () => "/dashboard", useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace: noOp }) };
      if (id === "next-intl") return { useTranslations: (namespace: string) => (key: string, values: Props = {}) => {
        const label = `${namespace}.${key}`.split(".").reduce<unknown>((value, part) => value && typeof value === "object" ? (value as Props)[part] : undefined, messages);
        return typeof label === "string" ? label.replace(/\{(\w+)\}/gu, (_, field) => String(values[field] ?? `{${field}}`)) : label;
      } };
      if (id === "../_hooks/useDashboardI18n") return { useDashboardI18n: () => ({ ...messages.dashboard, locale }) };
      if (id === "../_hooks/useInrAgentPendingCount") return { useInrAgentPendingCount: () => 0 };
      if (id === "./DashboardViewerAccessProvider") return { useDashboardViewerAccess: () => ({ paidActionsLocked: false }) };
      if (id === "./DashboardEditionProvider") return { useDashboardEdition: () => edition, useDashboardSubscriptionEdition: () => edition };
      if (id === "./DashboardToolWarmup") return { requestDashboardToolWarmup: noOp };
      if (id === "@/hooks/useDelayedPendingAction") return { useDelayedPendingAction: () => ({
        pendingKey: openingSites ? "route:/dashboard/sites" : null, beginAction: () => true, completeAction: noOp,
        isVisible: (key: string) => openingSites && key === "route:/dashboard/sites",
      }) };
      if (id === "@/lib/inrAgentWorkspaces") return workspacePolicy;
      if (id === "@/lib/dashboardEdition") return editionPolicy;
      if (id === "@/lib/aiMediaPlanLimits") return mediaPlan;
      if (id === "../dashboard.scroll") return { DASHBOARD_GEARBOX_ANCHOR_ID: "gearbox" };
      if (id === "./WorkflowBaseModal" || id === "./AdsChannelInfoModal") return { __esModule: true, default: () => null };
      return load(id.replace(/^\.\//, ""));
    });
    return record.exports;
  }
  return renderToStaticMarkup(createElement(load("DashboardModulesCard").default!, { goToModule: noOp, openPanel: noOp, standardMode: standard, onOpenSites: sites ? noOp : undefined,
    overview: { leadsWeek: 125, leadsMonth: 689, oppTotal: 286, estimatedValue: 5720 },
  }));
}

async function checkToolBadges(page: Page, context: string) {
  const site = await page.locator(".siteCard").evaluate(root => {
    const info = root.querySelector<HTMLButtonElement>("button[data-inrcy-tooltip-toggle]")!;
    const b = info.getBoundingClientRect(), card = root.getBoundingClientRect();
    const overlaps = [...root.querySelectorAll(".signatureLogo, h4, p, .pilotArtwork, .toolButton")].filter(element => {
      const rect = element.getBoundingClientRect();
      return rect.left < b.right && rect.right > b.left && rect.top < b.bottom && rect.bottom > b.top;
    }).map(element => element.tagName);
    return {
      label: info.innerText.trim(), title: info.dataset.inrcyTooltipTitle, description: info.dataset.inrcyTooltipDescription,
      icon: info.querySelector("[aria-hidden]")?.textContent,
      top: b.top - card.top, right: card.right - b.right, overlaps,
      inside: b.width > 0 && b.height > 0 && b.left >= card.left && b.right <= card.right && b.bottom <= root.querySelector(".signatureCopy p")!.getBoundingClientRect().top + 1,
      badgeOverflow: info.scrollWidth - info.clientWidth,
      cardOverflow: root.scrollWidth - root.clientWidth,
    };
  });
  const details = context + " " + JSON.stringify(site);
  assert.ok(site.label && site.title && site.description && site.inside, details);
  assert.ok(site.badgeOverflow <= 1 && site.cardOverflow <= 1, details);
  assert.equal(site.icon, "i", details);
  assert.ok(site.top >= 0 && site.top <= 16 && site.right >= 0 && site.right <= 16, details);
  assert.deepEqual(site.overlaps, [], details);
  const studio = await page.locator(".studioCard").evaluate(root => {
    const badge = root.querySelector<HTMLButtonElement>("[data-studio-edition]")!;
    const b = badge.getBoundingClientRect(), card = root.getBoundingClientRect();
    const heading = root.querySelector("h4")!.getBoundingClientRect();
    const clear = [...root.querySelectorAll(".signatureLogo, h4, p, .studioLibrary, .pilotArtwork, .toolButton")].every(el => {
      const rect = el.getBoundingClientRect();
      return rect.left >= b.right || rect.right <= b.left || rect.top >= b.bottom || rect.bottom <= b.top;
    });
    return {
      round: b.width === b.height && b.width >= 32 && getComputedStyle(badge).borderRadius === "50%",
      inside: b.top >= card.top && b.right <= card.right && b.bottom <= card.bottom && b.left >= card.left,
      gap: b.left - heading.right, centered: Math.abs(heading.top + heading.height / 2 - b.top - b.height / 2) <= 1, clear,
    };
  });
  assert.ok(studio.round && studio.inside && studio.centered && studio.clear && studio.gap >= 4 && studio.gap <= 10,
    context + " " + JSON.stringify(studio));
}

/** Compile once, then let each document load its own copy of the real provider. */
function tooltipScript() {
  const compile = (file: string) => ts.transpileModule(read(file), {
    fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const pkg = (name: string, file: string) => readFileSync(path.join(path.dirname(require.resolve(name + "/package.json")), "cjs", file), "utf8");
  const sources = {
    react: pkg("react", "react.production.js"), "react/jsx-runtime": pkg("react", "react-jsx-runtime.production.js"),
    "react-dom": pkg("react-dom", "react-dom.production.js"), "react-dom/client": pkg("react-dom", "react-dom-client.production.js"),
    scheduler: pkg("scheduler", "scheduler.production.js"),
    "@/lib/inrcyTooltip": compile("lib/inrcyTooltip.ts"), provider: compile("app/_components/InrcyTooltipProvider.tsx"),
  };
  function mount(sources: Record<string, string>) {
    const cache = new Map<string, { exports: Record<string, unknown> }>();
    function load(name: string) {
      if (name.endsWith(".module.css")) return { default: new Proxy({}, { get: (_, key) => key }) };
      if (cache.has(name)) return cache.get(name)!.exports;
      const record = { exports: {} };
      cache.set(name, record);
      if (!sources[name]) throw new Error("Missing tooltip module " + name);
      new Function("require", "module", "exports", sources[name])(load, record, record.exports);
      return record.exports;
    }
    new Function("require", `
      const React = require("react");
      const Provider = require("provider").default;
      const root = require("react-dom/client").createRoot(document.body.appendChild(document.createElement("div")));
      require("react-dom").flushSync(() => root.render(React.createElement(Provider)));
    `)(load);
  }
  return `(${mount.toString()})(${JSON.stringify(sources)});`;
}

test("Studio level supports desktop hover, keyboard, click and WebKit tap with accessible dismissal", async () => {
  const script = tooltipScript();
  const styles = css + read("app/_components/InrcyTooltipProvider.module.css");
  const origin = "https://dashboard.example.test";
  for (const engine of [chromium, webkit]) {
    const touch = engine === webkit;
    const browser = await engine.launch();
    try {
      for (const edition of mediaPlan.AI_MEDIA_EDITIONS) {
        const page = await browser.newPage({ viewport: { width: touch ? 320 : 1440, height: 900 }, isMobile: touch, hasTouch: touch, deviceScaleFactor: 2 });
        page.setDefaultTimeout(5000);
        const context = engine.name() + " / " + edition;
        const errors: string[] = [];
        page.on("pageerror", error => errors.push(error.stack || error.message));
        // A single navigation owns the markup, styles and deferred mount. With
        // setContent on about:blank the relative artwork had no usable base URL
        // and the load event preceded the separate injection of the provider.
        const html = `<!doctype html><html lang="fr-FR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
          <style>*{box-sizing:border-box}body{margin:0;padding:10px;background:#09132e;color:white;font:14px Arial}${styles}</style>
          <script defer src="/tooltips.js"></script></head><body>${markup("fr-FR", edition === "standard", false, edition === "basic")}</body></html>`;
        await page.route("**/*", route => {
          const url = new URL(route.request().url());
          if (url.origin !== origin) return route.abort();
          if (url.pathname === "/dashboard") return route.fulfill({ contentType: "text/html", body: html });
          if (url.pathname === "/tooltips.js") return route.fulfill({ contentType: "application/javascript", body: script });
          if (/^\/(?:[\w-]+\/)*[\w-]+\.(?:png|webp)$/.test(url.pathname)) return route.fulfill({ path: path.join("public", url.pathname) });
          return route.abort();
        });
        await page.goto(origin + "/dashboard", { waitUntil: "load" });
        const state = await page.evaluate(() => ({
          ready: document.documentElement.hasAttribute("data-inrcy-tooltips-ready"),
          managed: Array.from(document.querySelectorAll("[data-studio-edition][data-inrcy-tooltip-managed]"), b => b.getAttribute("data-studio-edition")),
          brokenImages: [...document.images].filter(img => !img.naturalWidth).map(img => img.src),
        }));
        assert.deepEqual({ ...state, errors }, { ready: true, managed: [edition], brokenImages: [], errors: [] }, context);
        const badge = page.locator(`[data-studio-edition="${edition}"]`);
        await badge.waitFor({ state: "visible" });
        const tip = page.getByRole("tooltip");
        await badge.evaluate(button => button.scrollIntoView({ block: "center", behavior: "instant" }));
        // Check the actual hit target after scroll, then tap it in visual viewport
        // coordinates. This also catches overlays that cover a visible badge.
        const tapBadge = async () => {
          const point = await badge.evaluate(async button => {
            await new Promise(resolve => requestAnimationFrame(resolve));
            const before = button.getBoundingClientRect();
            await new Promise(resolve => requestAnimationFrame(resolve));
            const rect = button.getBoundingClientRect();
            if (rect.left !== before.left || rect.top !== before.top || rect.width !== before.width || rect.height !== before.height)
              throw new Error("Unstable Studio badge");
            const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
            return { x, y, hit: button.contains(document.elementFromPoint(x, y)), enabled: !button.matches(":disabled") };
          });
          assert.ok(point.hit && point.enabled, JSON.stringify({ edition, point }));
          await page.touchscreen.tap(point.x, point.y);
        };
        const shown = async () => {
          await tip.waitFor();
          assert.equal(await tip.getAttribute("id"), await badge.getAttribute("aria-describedby"));
          assert.equal(await tip.locator("strong").textContent(), await badge.getAttribute("aria-label"));
          assert.equal(await tip.locator(".description").textContent(), await badge.getAttribute("data-inrcy-tooltip-description"));
          assert.ok(await tip.evaluate(el => {
            const box = el.getBoundingClientRect();
            return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight;
          }));
        };
        const hidden = async () => {
          await tip.waitFor({ state: "detached" });
          assert.equal(await badge.getAttribute("aria-describedby"), null);
        };
        if (touch) await tapBadge();
        else await badge.hover();
        await shown();
        if (process.env.INRCY_STUDIO_BADGE_SCREENSHOTS) {
          const card = (await page.locator(".studioCard").boundingBox())!, bubble = (await tip.boundingBox())!;
          const viewport = page.viewportSize()!;
          const x = Math.max(0, Math.min(card.x, bubble.x) - 8), y = Math.max(0, Math.min(card.y, bubble.y) - 8);
          const width = Math.min(viewport.width, Math.max(card.x + card.width, bubble.x + bubble.width) + 8) - x;
          const height = Math.min(viewport.height, Math.max(card.y + card.height, bubble.y + bubble.height) + 8) - y;
          await page.screenshot({ animations: "disabled", clip: { x, y, width, height }, path: path.join(process.env.INRCY_STUDIO_BADGE_SCREENSHOTS, `studio-${edition}-${engine.name()}.png`) });
        }
        if (touch) {
          await tapBadge();
          await hidden();
          await tapBadge();
          await shown();
          await page.touchscreen.tap(2, 2);
        } else {
          await badge.click();
          await page.mouse.move(2, 2);
          await shown();
          await badge.click();
          await hidden();
          await page.mouse.move(2, 2);
          await page.keyboard.press("Tab");
          await page.keyboard.press("Shift+Tab");
          await shown();
          await page.keyboard.press("Escape");
          await hidden();
          await page.keyboard.press("Enter");
          await shown();
          await page.keyboard.press("Space");
        }
        await hidden();
        assert.deepEqual(errors, [], context);
        await page.close();
      }
    } finally { await browser.close(); }
  }
});

test("Basic shares the Standard tool layout and the Sites card keeps its artwork clear of the controls", async()=>{
  const browser=await chromium.launch();
  try{
    const page=await browser.newPage();
    await page.route("**/*",route=>route.abort());
    const basicLayouts = new Map<string, { name: string; x: number; y: number; width: number; height: number }[]>();
    for (const edition of ["basic", "standard", "premium"]) for (const admin of [false, true]) {
     const allowed = admin;
     await page.setContent(`<style>*{box-sizing:border-box}body{background:#10182b;color:white;font:14px Arial}${css}</style>${markup("fr-FR", edition === "standard", allowed, edition === "basic")}`);
     const panel = page.getByRole("region", {name: "Outils Premium"});
     const card = panel.locator("article").filter({has:page.getByTestId("dashboard-sites-open")});
     const open = card.getByRole("button", {name: "Ouvrir — Site Web", exact:true});
     const info = card.getByRole("button", {name: "Nouveau — Version bêta", exact:true});
     assert.ok(await info.isEnabled());
     assert.equal(await info.getAttribute("data-dashboard-prefetch"), null);
     assert.equal(await open.isEnabled(), allowed);
     assert.equal(await open.getAttribute("data-dashboard-prefetch"), null);
     for(const width of [1440,768,390,320]){
      await page.setViewportSize({width,height:900});
       await checkToolBadges(page, `${edition}, admin=${admin}, ${width}px`);
       assert.equal(await card.getByText("À venir", {exact:true}).count(), 0);
       assert.ok(await info.getByText("Nouveau", {exact:true}).isVisible());
       assert.match(await open.innerText(), /Ouvrir/);
      const art=await card.locator("svg.pilotArtwork").boundingBox(),button=await card.getByTestId("dashboard-sites-open").boundingBox(),copy=await card.locator(".signatureCopy p").boundingBox();
      if (edition !== "premium") {
        const pilot = page.locator("[data-dashboard-relationship-tools]");
        const premium = panel.locator("[data-dashboard-premium-tools]");
        assert.equal(await pilot.locator("article").count(), 3);
        assert.equal(await premium.locator("article").count(), 4);
        const unlock = panel.getByTestId("dashboard-premium-unlock");
        assert.ok(await unlock.isVisible() && await unlock.isEnabled(), "the subscription lock remains usable");
        assert.equal(await premium.locator("[data-dashboard-prefetch]").count(), 0);
        assert.equal(await premium.locator("button:enabled:not([data-inrcy-tooltip-toggle])").count(), allowed ? 1 : 0, "Sites opens only when the server supplies its action");
        assert.equal(await premium.locator("button:enabled[data-inrcy-tooltip-toggle]").count(), 1);
        const layout = await page.locator(".signatureCard").evaluateAll(cards => cards.map(article => {
          const { x, y, width, height } = article.getBoundingClientRect();
          return { name: article.className, x, y, width, height };
        }));
        assert.ok(layout.every(item => item.width > 0 && item.height > 0 && item.x >= 0 && item.x + item.width <= width + 1));
        const key = `${admin}-${width}`;
        if (edition === "basic") basicLayouts.set(key, layout);
        else assert.deepEqual(layout, basicLayouts.get(key), `Basic and Standard have identical card positions at ${width}px`);
      }
      assert.ok(art&&copy&&button&&art.width>0&&art.height>0,JSON.stringify({width,art,button,copy}));
      assert.ok(art.y>=copy.y+copy.height-1,`illustration below description at ${width}`);
      assert.ok(art.x+art.width<=button.x+1||art.y+art.height<=button.y+1,`separate CTA at ${width}`);
      if(process.env.INRCY_SITE_RESULT_SCREENSHOTS && edition === "premium" && !admin && [1440,390].includes(width)) await card.screenshot({path:process.env.INRCY_SITE_RESULT_SCREENSHOTS+"/inrcy-tuile-"+(width===1440?"ordinateur":"mobile")+".png"});
     }
    }
  }finally{await browser.close();}
});

test("Sites keeps the loading action and its badge clear at narrow breakpoints", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.route("**/*", route => route.abort());
    for (const locale of ["fr-FR", "de-DE", "en-GB", "it-IT", "es-ES", "nl-NL", "pt-PT", "th-TH", "zh-CN", "tr-TR"]) {
      await page.setContent(`<html lang="${locale}"><style>*{box-sizing:border-box}body{margin:0;padding:10px;font:14px Arial}${css}</style>${markup(locale, false, true, false, true)}</html>`);
      for (const width of [320, 701, 1101, 1280]) {
        await page.setViewportSize({ width, height: 768 });
        const context = `${locale} ${width}px`;
        await checkToolBadges(page, context);
        const action = await page.getByTestId("dashboard-sites-open").evaluate(button => {
          const art = button.parentElement!.querySelector(".pilotArtwork")!.getBoundingClientRect();
          const box = button.getBoundingClientRect();
          return {
            disabled: button.matches(":disabled[aria-busy=true]"),
            clear: art.right <= box.left + 1 || art.bottom <= box.top + 1,
            animation: getComputedStyle(button.querySelector("span")!).animationName,
          };
        });
        assert.deepEqual(action, { disabled: true, clear: true, animation: "none" }, context);
      }
    }
  } finally { await browser.close(); }
});

test("Campaigns mail keeps its artwork and agent clear of both touch actions on narrow phones", async t => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const locale of ["fr-FR", "de-DE", "en-GB", "it-IT", "es-ES", "nl-NL", "pt-PT", "th-TH", "zh-CN", "tr-TR"]) {
      for (const edition of ["basic", "standard", "premium"]) {
        const page = await browser.newPage();
        await page.route("**/*", route => route.abort());
        await page.setContent(`<html lang="${locale}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;padding:10px;background:#09132e;color:white;font:14px Arial}button{font-family:inherit}${css}</style></head><body>${markup(locale, edition === "standard", false, edition === "basic")}</body></html>`);
        const card = page.locator(".campaignCard");
        for (const width of [320, 360, 375, 390]) {
          await page.setViewportSize({ width, height: 800 });
          const bounds = await card.evaluate(root => {
            const rect = (selector: string) => { const e = root.querySelector(selector)!; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, right: b.right, bottom: b.bottom, width: b.width, height: b.height }; };
            const b = root.getBoundingClientRect();
            return { card: { x: b.x, y: b.y, right: b.right, bottom: b.bottom }, manual: rect(".manualToolActions > button"), pilot: rect("[data-agent-workspace=campaigns]"), robot: rect(".compactCampaignAgent img"), art: rect(".pilotArtwork"), description: rect(".signatureCopy"), copy: rect(".signatureCopy p"), heading: rect(".signatureCopy h4"), calendar: rect(".planningButton"), overflow: root.scrollWidth > root.clientWidth + 1 };
          });
          const context = `${locale}, ${edition}, ${width}px`;
          await checkToolBadges(page, context);
          for (const [name, rect] of Object.entries({ manual: bounds.manual, pilot: bounds.pilot, robot: bounds.robot, art: bounds.art })) {
            assert.ok(rect.x >= bounds.card.x && rect.right <= bounds.card.right + 1 && rect.y >= bounds.card.y && rect.bottom <= bounds.card.bottom + 1, `${context}: ${name} stays inside its card`);
          }
          for (const button of [bounds.manual, bounds.pilot]) {
            for (const decoration of [bounds.robot, bounds.art]) assert.ok(decoration.bottom <= button.y - 7 || decoration.right <= button.x - 7 || decoration.x >= button.right + 7, `${context}: decoration cannot cover an action`);
            assert.ok(button.height >= 44 && button.width >= 80, `${context}: both actions remain touch sized`);
          }
          assert.ok(bounds.manual.right <= bounds.pilot.x - 7, `${context}: actions keep an independent gap`);
          assert.ok(Math.max(bounds.copy.right, bounds.heading.right) <= bounds.calendar.x - 4, `${context}: the calendar cannot hide campaign text`);
          assert.ok(bounds.art.bottom <= bounds.manual.y - 7, `${context}: the envelopes sit above Choose`);
          assert.ok(bounds.robot.bottom <= bounds.pilot.y - 7, `${context}: the mascot sits above Pilot`);
          assert.ok(Math.min(bounds.art.y, bounds.robot.y) >= bounds.description.bottom + 7, `${context}: the decorations leave the description clear`);
          assert.ok(bounds.manual.x <= bounds.card.x + 20, `${context}: Choose starts at the left content edge`);
          assert.equal(bounds.overflow, false, `${context}: no clipped horizontal content`);
        }
        await page.close();
      }
    }
    t.diagnostic("120 layouts across 10 languages, Basic, Standard and Premium at 320, 360, 375 and 390px. Real TSX and CSS, no account or provider calls.");
  } finally { await browser.close(); }
});

test("Campaigns mail keeps its two actions legible on compact desktop cards", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.route("**/*", route => route.abort());
    for (const locale of ["fr-FR", "de-DE", "es-ES", "en-GB", "it-IT", "nl-NL", "pt-PT", "th-TH", "zh-CN", "tr-TR"]) {
      await page.setContent(`<html lang="${locale}"><style>*{box-sizing:border-box}body{margin:0;padding:16px 32px;font:14px Arial}${css}</style>${markup(locale, false)}</html>`);
      for (const [width, height] of [[1101, 768], [1152, 864], [1280, 720], [1366, 768], [1440, 900], [1536, 864], [1920, 1080]]) {
        await page.setViewportSize({ width, height });
        const info = await page.locator(".campaignCard").evaluate(root => {
          const rect = (selector: string) => {
            const el = root.querySelector(selector)!;
            const { x, y, right, bottom, width } = el.getBoundingClientRect();
            return { x, y, right, bottom, width, overflow: el.scrollWidth > el.clientWidth + 1 };
          };
          const heading = document.createRange();
          heading.selectNodeContents(root.querySelector(".signatureCopy h4")!);
          return {
            manual: rect(".manualToolActions button"), agent: rect("[data-agent-workspace=campaigns]"),
            art: rect(".pilotArtwork"), robot: rect(".compactCampaignAgent img"),
            titleRight: heading.getBoundingClientRect().right, calendar: rect(".planningButton"),
            description: rect(".signatureCopy p"), overflow: root.scrollWidth > root.clientWidth + 1,
          };
        });
        const context = `${locale} ${width}×${height} ${JSON.stringify(info)}`;
        await checkToolBadges(page, context);
        assert.ok(!info.overflow && !info.agent.overflow && !info.manual.overflow, context);
        assert.ok(info.titleRight <= info.calendar.x - 3 && info.description.y >= info.calendar.bottom + 2, context);
        assert.ok(info.manual.width >= 60 && info.agent.width >= 60 && info.manual.right <= info.agent.x - 7, context);
        assert.ok(Math.min(info.robot.y, info.art.y) >= info.description.bottom + 3, context);
        for (const button of [info.manual, info.agent]) {
          for (const art of [info.art, info.robot]) {
            assert.ok(art.bottom <= button.y - 3 || art.right <= button.x - 3 || art.x >= button.right + 3, context);
          }
          assert.ok(button.y >= info.description.bottom + 3, context);
        }
      }
    }
  } finally { await browser.close(); }
});

test("the dashboard tool cards keep their actions visible in touch WebKit tablet layouts", async t => {
  const browser = await webkit.launch({ headless: true });
  try {
    for (const locale of ["fr-FR", "de-DE"]) {
      const page = await browser.newPage({ isMobile: true, hasTouch: true });
      await page.route("**/*", route => route.abort());
      await page.setContent(`<html lang="${locale}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;padding:10px;background:#09132e;color:white;font:14px Arial}button{font-family:inherit}${css}</style></head><body>${markup(locale, false)}</body></html>`);
      for (const viewport of [{ width: 768, height: 1024 }, { width: 820, height: 1180 }, { width: 834, height: 1194 }, { width: 1024, height: 768 }]) {
        await page.setViewportSize(viewport);
        await checkToolBadges(page, `WebKit ${locale}, ${viewport.width}px`);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, `${locale}, ${viewport.width}px: the dashboard has no horizontal page scroll`);
        const cards = await page.locator(".signatureCard, .boosterCard").evaluateAll(elements => elements.map(root => {
          const rectangle = (e: Element) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, right: b.right, bottom: b.bottom, width: b.width, height: b.height }; };
          const visible = (e: Element) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
          return { title: root.querySelector("h4")?.textContent, bounds: rectangle(root), buttons: [...root.querySelectorAll("button")].filter(visible).map(e => ({ ...rectangle(e), label: e.getAttribute("aria-label") || e.textContent })), decorations: [...root.querySelectorAll(".pilotArtwork, .agent-contextualRobot")].filter(visible).map(rectangle) };
        }));
        const overlaps = (a: { x: number; y: number; right: number; bottom: number }, b: { x: number; y: number; right: number; bottom: number }) => Math.min(a.right, b.right) - Math.max(a.x, b.x) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > 1;
        for (const card of cards) {
          const context = `${locale}, ${viewport.width}×${viewport.height}, ${card.title}`;
          assert.ok(card.bounds.x >= 0 && card.bounds.right <= viewport.width + 1, `${context}: card stays inside the viewport`);
          for (const [index, button] of card.buttons.entries()) {
            assert.ok(button.x >= card.bounds.x && button.right <= card.bounds.right + 1 && button.y >= card.bounds.y && button.bottom <= card.bounds.bottom + 1, `${context}: ${button.label} stays inside its card`);
            for (const other of card.buttons.slice(index + 1)) assert.equal(overlaps(button, other), false, `${context}: actions ${button.label} / ${other.label} cannot overlap`);
            for (const decoration of card.decorations) assert.equal(overlaps(button, decoration), false, `${context}: artwork cannot cover ${button.label}`);
          }
        }
      }
      await page.close();
    }
    t.diagnostic("8 touch WebKit layouts: French/German, iPad portrait 768/820/834 and landscape 1024; actual dashboard tool and agent markup.");
  } finally { await browser.close(); }
});
