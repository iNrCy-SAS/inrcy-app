import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { createElement as h } from "react";
import { chromium, webkit, type Page } from "@playwright/test";
import { responsiveSurfaceFixture } from "../helpers/responsive-surface-fixture.mts";

const source = readFileSync(new URL("../../app/dashboard/agent/AgentClient.tsx", import.meta.url), "utf8");

/** Production workspace hierarchy and real view components, without account APIs.
 * Only the publication's data and inline content are synthetic; no CSS layout is
 * substituted. Keep the wrappers anchored to AgentClient rather than a toy grid.
 */
function publication() {
  const fixture = responsiveSurfaceFixture("fr-FR");
  const dashboard = fixture.stylesheet("app/dashboard/dashboard.module.css");
  const dock = fixture.stylesheet("app/dashboard/_components/ResponsiveBottomNav.module.css");
  const s = fixture.stylesheet("app/dashboard/agent/agent.module.css");
  const layout = readFileSync(new URL("../../app/dashboard/layout.tsx", import.meta.url), "utf8");
  assert.ok(layout.includes("styles.mobileViewport") && layout.includes("inrcy-dashboard-shell"));
  for (const name of ["agentPage", "agentCanvas", "mainGrid", "workColumn", "previewCardNoFrame", "previewBody", "publishPreview",
    "publishInfoGridWithFormat", "publishPostCarousel", "publishPostStack", "publishInlineMediaStage", "publicationContentColumn", "publishReviewFooter"]) {
    assert.ok(source.includes(`styles.${name}`), `${name} remains a real Agent workspace wrapper`);
  }
  const header = fixture.element("app/dashboard/agent/_components/AgentWorkspaceHeader.tsx", {
    workspace: "publications", campaignMode: "grow", enabled: true, busy: false, preparing: false, prepareDisabled: false,
    onCampaignMode: fixture.noop, onHelp: fixture.noop, onIdeas: fixture.noop, onPrepare: fixture.noop,
    onPlanning: fixture.noop, onSettings: fixture.noop, onClose: fixture.noop, onToggle: fixture.noop,
  });
  const navigation = fixture.element("app/dashboard/agent/_components/AgentPublicationNavigation.tsx", {
    current: 1, total: 14, canNavigate: true, onMove: fixture.noop, disabled: false,
    counts: { validated: 8, pending: 4, creating: 2, failed: 0, refused: 0 },
    filters: { validated: true, pending: true, creating: true, failed: true, refused: true },
    onFilterChange: fixture.noop, onFilterFocus: fixture.noop,
  });
  const channel = fixture.element("app/dashboard/agent/_components/AgentPublicationChannelList.tsx", {
    channels: [{ key: "facebook", label: "Facebook", src: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>", connected: true, prepared: true }],
    selectedChannels: ["facebook"], disabled: false, saving: false, preparingChannel: null, onChange: fixture.noop,
  });
  const card = (label: string, value: string) => h("button", { type: "button", className: s.campaignInfoCard, key: label },
    h("span", { className: s.campaignInfoIcon, "aria-hidden": true }, "◉"), h("span", null, h("small", null, label), h("strong", null, value)));
  const picture = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000"><rect width="800" height="1000" fill="#407e96"/><rect x="80" y="100" width="640" height="800" fill="#97bea4"/></svg>')}`;
  const paragraphs = Array.from({ length: 10 }, (_, index) => h("p", { key: index },
    "Un aperçu complet aide à vérifier les informations et les médias avant toute validation. Le contenu déjà préparé reste disponible lorsque la fenêtre change de largeur."));
  const copy = h("div", { className: s.publicationContentColumn }, h("div", { className: s.publishPostText },
    h("div", { className: s.publishTitleLine }, h("span", null, "Titre"), h("strong", null, "Les étapes d’une rénovation")),
    h("div", { className: s.publishPostContent }, ...paragraphs)));
  const media = h("section", { className: s.publishInlineMedia, "data-media-kind": "image" },
    h("div", { className: s.publishInlineMediaStage, "data-tablet-picture": true }, h("img", { src: picture, alt: "Aperçu de la publication" })));
  const post = h("article", { className: s.publishPostCard, "data-has-media": "true", "data-media-only": "false", "data-preparing": "false", "data-tablet-preview": true }, media, copy);
  const cta = h("div", { className: s.publishCtaStandalone, "data-tablet-content-cta": true }, h("strong", null, "Contactez-nous pour votre projet"));
  const carousel = h("div", { className: s.publishPostCarousel }, h("div", { className: s.publishPostStack }, post, cta));
  const cards = h("div", { className: `${s.publishInfoGrid} ${s.publishInfoGridWithFormat}`, "data-tablet-cards": true },
    channel, card("Contenu", "Texte et image"), card("Médias", "1 image"), card("Format", "Classique"), card("Musique", "Sans musique"));
  const body = h("div", { className: s.previewBody }, h("div", { className: s.publishPreview }, navigation, cards, carousel));
  const footer = h("div", { className: `${s.previewMeta} ${s.previewMetaPublish} ${s.publishReviewFooter}`, "data-has-date": "true", "data-tablet-footer": true },
    h("div", { className: `${s.metaItem} ${s.dateItem}` }, h("span", { className: s.scheduledDateLabel }, h("small", null, "Date prévue"), h("strong", null, "9 décembre à 09:00"))),
    h("div", { className: s.publishFooterStatus, "data-validation-state": "pending", role: "status" }, h("span", { className: s.publishFooterStatusText }, h("small", null, "Statut"), h("strong", null, "À valider"))),
    h("div", { className: s.previewActions }, h("button", { type: "button", className: s.validateButton, "data-tablet-primary": true }, "Valider"), h("button", { type: "button", className: s.refuseButton }, "Refuser")));
  const view = h("main", { className: `${s.agentPage} ${s.agentWorkspace}`, "data-agent-workspace": "publications" },
    h("section", { className: s.agentCanvas }, header, h("div", { className: s.mainGrid }, h("div", { className: s.workColumn },
      h("section", { className: `${s.previewCard} ${s.previewCardNoFrame}` }, body, footer)))));
  // The helper's padding belongs to its generic showcase, not the actual full-screen page.
  const shell = h("div", { className: `${dashboard.shell} inrcy-dashboard-shell` },
    h("div", { className: dashboard.mobileViewport }, view),
    h("nav", { className: dock.root, "data-dashboard-mobile-nav": true, "aria-label": "Navigation mobile" },
      h("div", { className: dock.bar }, ...["Accueil", "Assistant", "Studio", "Notifications", "Menu"].map(label => h("button", { key: label, type: "button" }, label)))));
  return fixture.markup(shell).replace("<body>", '<body style="padding:0;margin:0">');
}

async function waitForScrollRest(page: Page) {
  await page.evaluate(async () => {
    const positions = () => [window.scrollY, ...[...document.querySelectorAll<HTMLElement>("*")].map(element => element.scrollTop)].join(",");
    const started = performance.now();
    let previous = positions(), stableSince = started;
    while (performance.now() - started < 2500) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const current = positions(), now = performance.now();
      if (current !== previous) { previous = current; stableSince = now; }
      if (now - stableSince >= 150) return;
    }
    throw new Error("Native scrolling did not settle before the next input");
  });
}

async function resetScroll(page: Page) {
  // Finish the previous native animation before resetting. Otherwise a late
  // wheel frame could be mistaken for the following keyboard input's effect.
  await waitForScrollRest(page);
  await page.evaluate(async () => {
    window.scrollTo({ top: 0, behavior: "instant" });
    for (const element of document.querySelectorAll<HTMLElement>("*")) if (element.scrollTop) element.scrollTo({ top: 0, behavior: "instant" });
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
}

async function scrollPosition(page: Page) {
  return page.evaluate(() => window.scrollY + [...document.querySelectorAll<HTMLElement>("*")].filter(element => element !== document.scrollingElement).reduce((sum, element) => sum + element.scrollTop, 0));
}

async function waitForInputScroll(page: Page, required: boolean) {
  if (required) {
    // Native wheel/PageDown scrolling is asynchronous in WebKit. Observe its
    // effect rather than sampling after an arbitrary 100 ms on a busy CI host.
    await page.waitForFunction(() => window.scrollY + [...document.querySelectorAll<HTMLElement>("*")]
      .filter(element => element !== document.scrollingElement).reduce((sum, element) => sum + element.scrollTop, 0) > 0,
    undefined, { timeout: 2000 }).catch(() => undefined);
  }
  await waitForScrollRest(page);
  return scrollPosition(page);
}

for (const [name, engine] of [["Chromium", chromium], ["WebKit", webkit]] as const) test(`${name}: narrowing the actual Agent workspace keeps wheel keyboard preview and footer access usable`, async t => {
  if (!existsSync(engine.executablePath())) { t.skip(`${name} is not installed; no browser installation is permitted by this test.`); return; }
  const browser = await engine.launch({ headless: true });
  const failures: string[] = [], records: unknown[] = [];
  try {
    const page = await browser.newPage();
    await page.route("**/*", route => route.abort());
    await page.setContent(publication());
    for (const height of [700, 600]) for (const width of [1480, 1440, 1250, 1180, 1101, 1100, 1024, 820, 390]) {
      await page.setViewportSize({ width, height }); await resetScroll(page);
      const before = await page.locator("[data-tablet-picture]").boundingBox();
      const geometry = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth > innerWidth + 1,
        scrollHeight: document.scrollingElement?.scrollHeight,
        viewport: innerHeight,
        picture: document.querySelector("[data-tablet-picture]")!.getBoundingClientRect().height,
        preview: document.querySelector("[data-tablet-preview]")!.getBoundingClientRect().height,
        previewTop: document.querySelector("[data-tablet-preview]")!.getBoundingClientRect().top,
        cards: (() => { const element = document.querySelector<HTMLElement>("[data-tablet-cards]")!;
          const box = element.getBoundingClientRect(), style = getComputedStyle(element);
          return { top: box.top, height: box.height, childrenBottom: Math.max(...[...element.children].map(child => child.getBoundingClientRect().bottom)),
            navigationBottom: Math.max(...[element.previousElementSibling!, ...element.previousElementSibling!.querySelectorAll("*")]
              .filter(child => { const bounds = child.getBoundingClientRect(), computed = getComputedStyle(child);
                return bounds.width > 2 && bounds.height > 2 && computed.visibility !== "hidden" && computed.clipPath === "none";
              }).map(child => child.getBoundingClientRect().bottom)),
            gridRows: style.gridTemplateRows, maxHeight: style.maxHeight, cssHeight: style.height };
        })(),
        ctaTop: document.querySelector("[data-tablet-content-cta]")!.getBoundingClientRect().top,
        previewBottom: document.querySelector("[data-tablet-preview]")!.getBoundingClientRect().bottom,
        page: (() => { const element = document.querySelector<HTMLElement>("[data-agent-workspace]")!; const style = getComputedStyle(element); return {
          position: style.position, overflow: style.overflowY, client: element.clientHeight, scroll: element.scrollHeight,
        }; })(),
        footer: document.querySelector("[data-tablet-footer]")!.getBoundingClientRect().toJSON(),
      }));
      const context = `${name} ${width}×${height}`;
      if (geometry.overflow) failures.push(`${context}: horizontal overflow`);
      if (!before || before.height < 179) failures.push(`${context}: image preview collapsed to ${before?.height ?? 0}px`);
      if (geometry.preview < 179) failures.push(`${context}: publication preview collapsed to ${geometry.preview}px`);
      if (geometry.previewTop < geometry.cards.childrenBottom - 1) failures.push(`${context}: preview overlaps the visible criteria cards by ${(geometry.cards.childrenBottom - geometry.previewTop).toFixed(1)}px`);
      if (geometry.cards.top < geometry.cards.navigationBottom - 1) failures.push(`${context}: criteria cards overlap the navigation`);
      if (geometry.ctaTop < geometry.previewBottom - 1) failures.push(`${context}: the content CTA overlaps the publication preview`);
      const wheel: Record<string, number> = {};
      for (const [origin, selector] of [["header", "[data-agent-workspace-header]"], ["cards", "[data-tablet-cards]"]] as const) {
        await resetScroll(page);
        const bounds = await page.locator(selector).boundingBox();
        if (!bounds) { failures.push(`${context}: missing ${origin}`); continue; }
        await page.mouse.move(Math.max(8, Math.min(width - 8, bounds.x + bounds.width / 2)), Math.max(8, Math.min(height - 8, bounds.y + bounds.height / 2)));
        const required = width <= 1250 && (origin === "cards" || width <= 1100);
        await page.mouse.wheel(0, height);
        wheel[origin] = await waitForInputScroll(page, required);
        if (required && wheel[origin] < 1) failures.push(`${context}: wheel from ${origin} cannot scroll (${wheel[origin]}px)`);
      }
      await resetScroll(page);
      await page.locator("[data-agent-workspace-header] button").first().focus();
      await resetScroll(page);
      await page.keyboard.press("PageDown");
      const keyboard = await waitForInputScroll(page, width <= 1100);
      if (width <= 1100 && keyboard < 1) failures.push(`${context}: PageDown from header cannot scroll (${keyboard}px)`);
      await resetScroll(page);
      await page.locator("[data-tablet-cards] button:visible").first().focus();
      await resetScroll(page);
      await page.keyboard.press("PageDown");
      const cardKeyboard = await waitForInputScroll(page, width <= 1250);
      if (width <= 1250 && cardKeyboard < 1) failures.push(`${context}: PageDown from cards cannot scroll (${cardKeyboard}px)`);
      await page.locator("[data-tablet-primary]").focus();
      await page.waitForFunction(() => { const box = document.querySelector("[data-tablet-primary]")!.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight; }, undefined, { timeout: 800 }).catch(() => undefined);
      const action = await page.locator("[data-tablet-primary]").boundingBox();
      if (!action || action.y < -1 || action.y + action.height > height + 1 || action.height < 39) failures.push(`${context}: footer action is not reachable by keyboard`);
      const ancestors = height === 700 && [1100, 390].includes(width) ? await page.locator("[data-tablet-picture]").evaluate(element => {
        const result: unknown[] = [];
        for (let node: Element | null = element; node; node = node.parentElement) {
          const box = node.getBoundingClientRect(), style = getComputedStyle(node);
          result.push({ element: node.tagName + "." + node.className, top: box.top, height: box.height,
            client: node.clientHeight, scroll: node.scrollHeight, scrollTop: node.scrollTop,
            overflow: style.overflowY, cssHeight: style.height, position: style.position });
        }
        return result;
      }) : undefined;
      records.push({ width, height, picture: geometry.picture, preview: geometry.preview, previewTop: geometry.previewTop, cards: geometry.cards, page: geometry.page,
        wheel, keyboard, cardKeyboard, footerY: geometry.footer.y, actionY: action?.y, ancestors });
      const directory = process.env.INRCY_AGENT_TABLET_SCREENSHOT_DIR;
      if (directory && height === 700 && [1250, 1100, 390].includes(width)) {
        mkdirSync(directory, { recursive: true }); await page.waitForTimeout(300); await resetScroll(page);
        await page.screenshot({ path: path.join(directory, `agent-scroll-${name.toLowerCase()}-${width}.png`) });
      }
      if (directory && height === 600 && width === 1250) {
        mkdirSync(directory, { recursive: true }); await page.waitForTimeout(300); await resetScroll(page);
        await page.screenshot({ path: path.join(directory, `agent-scroll-${name.toLowerCase()}-1250-600-top.png`) });
        await page.locator("[data-tablet-cards] button:visible").first().focus();
        await page.keyboard.press("PageDown"); await page.waitForTimeout(200);
        await page.screenshot({ path: path.join(directory, `agent-scroll-${name.toLowerCase()}-1250-600-preview.png`) });
      }
    }
    t.diagnostic(failures.length ? JSON.stringify(records) : `${records.length} real Dashboard/Agent layouts; resize, wheel, PageDown and footer focus verified; all remote requests aborted.`);
    assert.deepEqual(failures, []);
  } finally { await browser.close(); }
});
