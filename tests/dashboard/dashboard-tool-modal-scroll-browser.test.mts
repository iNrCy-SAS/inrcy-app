import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement as h } from "react";
import { chromium, webkit, expect, type Page } from "@playwright/test";
import { responsiveSurfaceFixture } from "../helpers/responsive-surface-fixture.mts";
import { waitForNativeScrollRest } from "../helpers/native-scroll-rest.mts";

const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const sizes = [{ width: 375, height: 600 }, { width: 820, height: 600 }, { width: 1180, height: 600 }, { width: 1440, height: 400 }];
type Family = "workflow" | "workflow-step" | "crm" | "agenda";

function markup(family: Family, width: number) {
  const fixture = responsiveSurfaceFixture("fr-FR");
  fixture.stylesheet("app/dashboard/dashboard.module.css");
  fixture.stylesheet("app/dashboard/_components/ResponsiveBottomNav.module.css");
  const fields = (classes: Record<string, string>, count: number) => Array.from({ length: count }, (_, index) => h("label", { className: [classes.label ?? classes.field, classes.mfName].filter(Boolean).join(" "), key: index },
    h("span", null, `Information ${index + 1}`), h("input", { className: classes.input, defaultValue: "Une information complète conservée dans la fenêtre" })));
  const close = (className?: string) => h("button", { type: "button", className, "data-modal-header-close": true }, "Fermer");
  const submit = (className?: string) => h("button", { type: "button", className, key: "submit", "data-modal-bottom-action": true }, "Enregistrer");
  let view;
  if (family === "workflow" || family === "workflow-step") {
    const styles = fixture.stylesheet("app/dashboard/dashboard.module.css");
    const stepWorkspace = family === "workflow-step";
    const content = [h("button", { type: "button", "data-modal-keyboard-anchor": true, key: "anchor" }, "Vérifier les informations"),
      ...Array.from({ length: 28 }, (_, index) => h("p", { key: index }, "Les informations et les actions doivent rester accessibles lorsque la fenêtre devient moins haute. Aucun contenu ne doit être écrasé ou remplacé pour tenir dans la zone disponible.")), submit(styles.primaryBtn)];
    view = fixture.element("app/dashboard/_components/WorkflowBaseModal.tsx", {
      title: "Réglages du workflow", moduleLabel: "Fenêtre de travail", onClose: fixture.noop, stepWorkspace,
      // Step workspaces explicitly own their internal viewport; ordinary
      // long content delegates scrolling to the shared modal body.
      children: h("section", { className: styles.blockCard, style: stepWorkspace ? { flex: "1 1 auto", minHeight: 0, display: "flex", flexDirection: "column" } : undefined },
        stepWorkspace ? h("div", { style: { flex: "1 1 auto", minHeight: 0, overflowY: "auto" } }, content) : content),
    });
  } else if (family === "crm") {
    // Same production modal hierarchy and classes, with synthetic contact data.
    // Assert the structural anchors so this fixture fails if that hierarchy moves.
    const source = read("app/dashboard/crm/_components/CRMContactModal.tsx");
    for (const anchor of ["<div data-inrcy-tool-overlay className={styles.modalOverlay}", "<div data-inrcy-tool-dialog className={styles.modalCard}",
      "<div className={styles.modalHead}>", "<div className={styles.modalFooter}>", "styles.mobileModalForm", "styles.formGrid", "styles.mfName"]) assert.ok(source.includes(anchor), anchor);
    const s = fixture.stylesheet("app/dashboard/crm/crm.module.css");
    view = h("div", { "data-inrcy-tool-overlay": true, className: s.modalOverlay, role: "dialog", "aria-modal": true },
      h("div", { "data-inrcy-tool-dialog": true, className: s.modalCard },
        h("div", { className: s.modalHead }, h("div", { className: s.modalTitle }, "Modifier un contact"), close(s.modalClose)),
        h("div", { className: width <= 900 ? s.mobileModalForm : s.formGrid }, ...fields(s, 36)),
        h("div", { className: s.modalFooter }, h("button", { type: "button", className: s.ghostBtn }, "Annuler"), submit(s.primaryBtn))));
  } else {
    const source = read("app/dashboard/agenda/agenda.ui.tsx");
    for (const anchor of ["<div data-inrcy-tool-overlay className={styles.modalOverlay}", "<div data-inrcy-tool-dialog className={styles.modal}>",
      "<div className={styles.modalHeader}>", "<div className={styles.modalBody}>", "<div className={styles.modalFooter}>", "styles.guestCard", "styles.formGrid2"]) assert.ok(source.includes(anchor), anchor);
    const s = fixture.stylesheet("app/dashboard/agenda/agenda.module.css");
    view = h("div", { "data-inrcy-tool-overlay": true, className: s.modalOverlay, role: "dialog", "aria-modal": true },
      h("div", { "data-inrcy-tool-dialog": true, className: s.modal },
        h("div", { className: s.modalHeader }, h("strong", null, "Modifier l’événement"), close(s.btnGhost)),
        h("div", { className: s.modalBody },
          h("section", { className: s.formSection }, ...fields(s, 4)),
          h("section", { className: s.formSection }, ...Array.from({ length: 8 }, (_, index) => h("div", { className: s.guestCard, key: index },
            h("div", { className: s.guestHeader }, h("strong", null, `Invité ${index + 1}`), h("button", { type: "button", className: s.btnGhost }, "Retirer")),
            h("div", { className: s.formGrid2 }, ...fields(s, 2)))))),
        h("div", { className: s.modalFooter }, h("div", { className: s.modalFooterInner },
          h("label", { className: s.reminderToggle }, h("input", { type: "checkbox" }), "Rappels activés"),
          h("div", { className: s.modalFooterActions }, h("button", { type: "button", className: `${s.btnGhost} ${s.modalFooterBtn}` }, "Annuler"), submit(`${s.btnPrimary} ${s.modalFooterBtn}`))))));
  }
  return fixture.markup(view).replace("<body>", '<body style="padding:0;margin:0">');
}

async function scrollTotal(page: Page) {
  return page.evaluate(() => [...document.querySelectorAll<HTMLElement>("*")].reduce((sum, node) => sum + node.scrollTop, 0));
}
async function onScreen(page: Page, selector: string, bottom: number) {
  return page.locator(selector).evaluate((element, viewportBottom) => {
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.left >= -1 && rect.right <= innerWidth + 1 && rect.top >= -1 && rect.bottom <= viewportBottom + 1;
  }, bottom);
}
async function wheel(page: Page, direction: number) {
  await waitForNativeScrollRest(page);
  const bounds = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-inrcy-tool-dialog], [data-inrcy-tool-dialog] *")]
    .filter(element => /auto|scroll/.test(getComputedStyle(element).overflowY) && element.scrollHeight > element.clientHeight + 5)
    .sort((a, b) => b.clientHeight - a.clientHeight).map(element => { const r = element.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })[0]);
  assert.ok(bounds, "A real scroll owner must exist; hidden overflow cannot substitute for scrolling");
  await page.mouse.move(bounds.x + bounds.width - 9, bounds.y + bounds.height * 0.6);
  for (let index = 0; index < 6; index++) { await page.mouse.wheel(0, direction * 1800); await page.waitForTimeout(35); }
}

for (const [name, engine] of [["Chromium", chromium], ["WebKit", webkit]] as const) {
  test(`${name}: shared Workflow CRM and Agenda modals retain real wheel keyboard and final-action access at narrow or short sizes`, { timeout: 180_000 }, async () => {
    const browser = await engine.launch({ headless: true });
    const failures: string[] = [];
    try {
      for (const size of sizes) for (const family of ["workflow", "workflow-step", "crm", "agenda"] as const) {
        const page = await browser.newPage({ viewport: size });
        const errors: string[] = [], apiRequests: string[] = [];
        page.on("pageerror", error => errors.push(error.message));
        await page.route("**/*", route => { if (new URL(route.request().url()).pathname.startsWith("/api/")) apiRequests.push(route.request().url()); return route.abort(); });
        try {
          await page.setContent(markup(family, size.width));
          const usefulBottom = size.height - (size.width <= 1100 ? 50 : 0);
          const dialog = page.locator("[data-inrcy-tool-dialog]");
          const bounds = await dialog.boundingBox(); assert.ok(bounds, `${family}: modal remains rendered`);
          assert.ok(bounds.x >= -1 && bounds.y >= -1 && bounds.x + bounds.width <= size.width + 1 && bounds.y + bounds.height <= usefulBottom + 1,
            `${family}/${size.width}x${size.height}: the common surface remains inside its useful viewport`);
          const workflow = family === "workflow" || family === "workflow-step";
          const header = workflow ? '[data-inrcy-tool-dialog] [aria-label="Fermer"]' : "[data-modal-header-close]";
          const keyboardAnchor = workflow ? "[data-modal-keyboard-anchor]" : header;
          if (family === "workflow-step") assert.ok(await page.locator("[data-inrcy-tool-body] > div").evaluate(element => Math.abs(element.clientHeight - element.parentElement!.clientHeight) < 30), "the step workspace retains its bounded full-height viewport");
          assert.ok(await onScreen(page, header, usefulBottom), `${family}: header initially reachable`);
          await page.locator(keyboardAnchor).focus();
          await waitForNativeScrollRest(page);
          const beforeKeyboard = await scrollTotal(page);
          await page.keyboard.press("PageDown");
          await expect.poll(() => scrollTotal(page), { timeout: 3000,
            message: `${family}: PageDown scrolls an actual production container` }).toBeGreaterThan(beforeKeyboard + 10);
          await waitForNativeScrollRest(page);
          for (let index = 0; index < 3; index++) {
            await page.keyboard.press("PageUp");
            await waitForNativeScrollRest(page);
          }
          await expect.poll(() => onScreen(page, header, usefulBottom), { timeout: 3000,
            message: `${family}: keyboard returns to the header` }).toBe(true);
          await waitForNativeScrollRest(page);
          assert.ok(!await onScreen(page, "[data-modal-bottom-action]", usefulBottom), `${family}: the long fixture genuinely requires scrolling`);
          await wheel(page, 1);
          await expect.poll(() => onScreen(page, "[data-modal-bottom-action]", usefulBottom), { timeout: 3000,
            message: `${family}: wheel reaches the final action` }).toBe(true);
          await waitForNativeScrollRest(page);
          assert.ok(await page.locator("[data-modal-bottom-action]").evaluate(element => { const r = element.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return hit === element || Boolean(hit && element.contains(hit)); }), `${family}: the last action is not covered`);
          await wheel(page, -1);
          await expect.poll(() => onScreen(page, header, usefulBottom), { timeout: 3000,
            message: `${family}: wheel returns to the header` }).toBe(true);
          await waitForNativeScrollRest(page);
          assert.deepEqual(errors, []); assert.deepEqual(apiRequests, []);
        } catch (error) {
          const diagnostics = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-inrcy-tool-dialog], [data-inrcy-tool-body], [data-modal-header-close], [data-modal-bottom-action]")].map(element => {
            const rect = element.getBoundingClientRect(), style = getComputedStyle(element);
            return { tag: element.tagName, className: element.className, top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right,
              height: element.clientHeight, scrollHeight: element.scrollHeight, scrollTop: element.scrollTop, overflow: style.overflowY };
          }));
          failures.push(`${name}/${family}/${size.width}x${size.height}: ${error instanceof Error ? error.message : String(error)} ${JSON.stringify(diagnostics)}`);
        }
        finally { await page.close(); }
      }
      assert.deepEqual(failures, []);
    } finally { await browser.close(); }
  });
}
