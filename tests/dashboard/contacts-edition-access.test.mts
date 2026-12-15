import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import {
  hasAccountingDashboardAccess,
  hasPremiumDashboardAccess,
  isApiRouteAllowedForEdition,
  isDashboardRouteAllowedForEdition,
  isPotentialEditionRestrictedApiPath,
  resolveDashboardEdition,
} from "../../lib/dashboardEdition.ts";

test("Contacts page and exact manual API are available with real commercial edition resolution", () => {
  for (const [plan, expected] of [["Basique", "basic"], ["Standard", "standard"], ["Premium", "premium"], ["Founder", "founder"]] as const) {
    const edition = resolveDashboardEdition({ plan, production: true });
    assert.equal(edition, expected);
    assert.equal(isDashboardRouteAllowedForEdition("/dashboard/crm", undefined, edition), true, plan);
    assert.equal(isApiRouteAllowedForEdition("/api/crm/contacts", new URLSearchParams("page=1&query=Marie"), edition), true, plan);
    assert.equal(isApiRouteAllowedForEdition("/api/e-reputation/google/reviews", undefined, edition), true, plan);
    assert.equal(hasPremiumDashboardAccess(edition), expected === "premium" || expected === "founder");
    assert.equal(hasAccountingDashboardAccess(edition), false);
    assert.equal(hasAccountingDashboardAccess(edition, true), true);
  }
  // The endpoint still traverses proxy subscription/account checks; this is no API bypass.
  assert.equal(isPotentialEditionRestrictedApiPath("/api/crm/contacts"), true);
});

test("Basic and Standard grant no CRM suffix, campaign retry, calendar or mail API rights", () => {
  for (const edition of ["basic", "standard"] as const) {
    for (const path of ["/api/crm", "/api/crm/contacts/", "/api/crm/contacts/123", "/api/crm/contacts/export", "/api/crm/contacts-retry", "/api/crm/campaigns", "/api/crm/campaigns/123/retry", "/api/calendar/events", "/api/mails/send", "/api/propulser/campaigns", "/api/documents"]) {
      assert.equal(isApiRouteAllowedForEdition(path, undefined, edition), false, `${edition} ${path}`);
    }
    for (const path of ["/dashboard/crm/", "/dashboard/crm/campaigns", "/dashboard/agenda", "/dashboard/fideliser", "/dashboard/propulser", "/dashboard/devis", "/dashboard/factures"]) {
      assert.equal(isDashboardRouteAllowedForEdition(path, undefined, edition), false, `${edition} ${path}`);
    }
  }
  for (const path of ["/api/crm/campaigns", "/api/crm/campaigns/123/retry", "/api/calendar/events", "/api/mails/send"]) {
    assert.equal(isApiRouteAllowedForEdition(path, undefined, "premium"), true, path);
  }
  assert.equal(isApiRouteAllowedForEdition("/api/documents", undefined, "premium"), false);
  assert.equal(isApiRouteAllowedForEdition("/api/documents", undefined, "founder"), false);
  assert.equal(isApiRouteAllowedForEdition("/api/documents", undefined, "founder", true), true);
});

test("Contacts title already exists in all shipped language catalogues", () => {
  const root = new URL("../../messages/", import.meta.url);
  const locales = readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory());
  assert.equal(locales.length, 10);
  for (const locale of locales) {
    const messages = JSON.parse(readFileSync(new URL(`${locale.name}/crm.json`, root), "utf8"));
    assert.equal(typeof messages.contacts_b0dd615c, "string", locale.name);
    assert.ok(messages.contacts_b0dd615c.trim(), locale.name);
  }
});
