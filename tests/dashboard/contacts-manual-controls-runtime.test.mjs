import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import * as React from "react";
import ts from "typescript";
import { hasAccountingDashboardAccess, hasPremiumDashboardAccess } from "../../lib/dashboardEdition.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);
const messages = JSON.parse(readFileSync(resolve(root, "messages/fr-FR/crm.json"), "utf8"));
const styles = new Proxy({}, { get: (_, key) => String(key) });
const copy = key => messages[key] || key;

// Render the shipped TSX and click its actual handlers. Only styling/i18n and
// unrelated modal browser effects are replaced; there is no auth or backend fixture.
function fixture(edition = "basic", accountingAccess = false) {
  const cache = new Map(), calls = [];
  const call = name => (...args) => { calls.push({ name, args }); };
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const loaded = { exports: {} }; cache.set(file, loaded);
    const source = ts.transpileModule(readFileSync(file, "utf8"), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    new Function("module", "exports", "require", source)(loaded, loaded.exports, id => {
      if (id === "react") return { ...React, useMemo: fn => fn(), useState: initial => [typeof initial === "function" ? initial() : initial, () => {}], useLayoutEffect: () => {} };
      if (id === "next-intl") return { useTranslations: () => copy };
      if (id.endsWith(".css")) return { __esModule: true, default: styles };
      if (id.endsWith("useUnsavedExitGuard")) return { useUnsavedExitGuard: () => ({ confirmExit: call("confirmExit") }) };
      if (id === "@/lib/inrcyDialog") return { confirmInrcy: async () => false };
      if (id.endsWith("/HelpButton")) return { __esModule: true, default: props => React.createElement("button", { onClick: props.onClick }, props.title) };
      if (id.endsWith("/DashboardToolHeading")) return { __esModule: true, default: props => React.createElement("div", null, props.children) };
      if (id.startsWith(".")) {
        const path = resolve(dirname(file), id), target = [path, path + ".ts", path + ".tsx"].find(existsSync);
        assert.ok(target, id); return load(target);
      }
      return require(id);
    });
    return loaded.exports;
  }
  const contact = { id: "11111111-1111-4111-8111-111111111111", first_name: "Marie", last_name: "Dupont", company_name: "", email: "marie@example.invalid", phone: "0102030405", category: "particulier", contact_type: "client", notes: "Note manuelle", important: false };
  const props = { communicationEnabled: hasPremiumDashboardAccess(edition), documentsEnabled: hasAccountingDashboardAccess(edition, accountingAccess), isResponsive: false, saving: false, importing: false, loading: false, total: 1, exportingFormat: "", exportOpen: true, statsOpen: false, headerSearchOpen: false, query: "", statsItems: [], selectedCount: 1, visibleContacts: [contact], actionsOpen: true, mobileFiltersOpen: true, desktopFiltersOpen: true, activeFiltersCount: 0, activeFilterChips: [], actionEmails: [contact.email], primaryContact: contact, pageSize: 20, page: 1, pageCount: 1, categoryFilter: "", typeFilter: "", departmentFilter: "", importantOnly: false, selectedContactIds: new Set([contact.id]), expandedMobileContactId: contact.id, emptyMessage: "", mobileHasMore: false, allVisibleSelected: true, showDesktopEmptyMessage: false, desktopRowHeight: 30, desktopPlaceholderRows: [] };
  for (const name of ["setExportOpen", "setStatsOpen", "setHeaderSearchOpen", "setHelpOpen", "setQuery", "triggerImport", "exportExcel", "exportCsv", "startNew", "openAddModal", "setActionsOpen", "setMobileFiltersOpen", "setDesktopFiltersOpen", "clearSelection", "selectAllVisible", "removeSelected", "sendMailToAction", "goNewDevis", "goNewFacture", "goPlanifierIntervention", "setPage", "setPageSize", "setCategoryFilter", "setTypeFilter", "setDepartmentFilter", "setImportantOnly", "setExpandedMobileContactId", "toggleSelect", "sendMailToContact", "startEdit", "toggleImportant", "remove", "toggleSelectAllVisible"]) props[name] = call(name);
  for (const name of ["exportRef", "statsRef", "headerSearchRef", "headerSearchInputRef", "actionsRef", "desktopFiltersRef", "mobileLoadMoreRef"]) props[name] = { current: null };
  return { component: name => load(resolve(root, `app/dashboard/crm/_components/${name}.tsx`)).default, props, calls, contact };
}
function expand(value) { if (Array.isArray(value)) return value.map(expand); if (!React.isValidElement(value)) return value; if (typeof value.type === "function") return expand(value.type(value.props)); return React.cloneElement(value, {}, expand(value.props.children)); }
function nodes(value) { if (Array.isArray(value)) return value.flatMap(nodes); return React.isValidElement(value) ? [value, ...nodes(value.props.children)] : []; }
function text(value) { if (Array.isArray(value)) return value.map(text).join(""); return React.isValidElement(value) ? text(value.props.children) : typeof value === "string" ? value : ""; }
const buttons = tree => nodes(tree).filter(node => node.type === "button");
const button = (tree, label) => buttons(tree).find(node => text(node).trim() === copy(label));

for (const edition of ["basic", "standard"]) {
  test(`${edition} Contacts keeps desktop/mobile selection and delete while communication controls are absent`, () => {
    const f = fixture(edition);
    for (const isResponsive of [false, true]) {
      const tree = expand(f.component("CRMToolbar")({ ...f.props, isResponsive }));
      assert.doesNotMatch(text(tree), /Envoyer un mail|Planifier un rendez-vous|Devis|Factures/);
      assert.equal(nodes(tree).filter(node => node.props?.role === "menu").length, 0);
      assert.equal(f.calls.length, 0);
      const deletion = buttons(tree).find(node => node.props.onClick === f.props.removeSelected);
      assert.ok(deletion); assert.equal(deletion.props.disabled, false); deletion.props.onClick();
      assert.equal(f.calls.pop().name, "removeSelected");
    }
  });
  test(`${edition} mobile contact keeps edit, importance and selection without mail/calendar/documents`, () => {
    const f = fixture(edition), tree = expand(f.component("CRMContactsView")({ ...f.props, isResponsive: true }));
    for (const key of ["mail_92379cbb", "agenda_891e9d6d", "devis_f7622f90", "facture_3953b9f5"]) assert.equal(button(tree, key), undefined, key);
    assert.equal(f.calls.length, 0);
    button(tree, "modifier_f260e757").props.onClick({ stopPropagation() {} });
    assert.equal(f.calls[0].name, "startEdit"); assert.equal(f.calls[0].args[0].id, f.contact.id);
    nodes(tree).find(node => node.type === "input" && node.props.type === "checkbox").props.onChange();
    assert.equal(f.calls[1].name, "toggleSelect");
    button(tree, "mettre_e1ba02e1").props.onClick({ stopPropagation() {} });
    assert.equal(f.calls[2].name, "toggleImportant");
  });
}

for (const accountingAccess of [false, true]) {
  const edition = "premium";
  test(`${edition} retains mail/calendar callbacks with independent accounting access ${accountingAccess}`, () => {
    const f = fixture(edition, accountingAccess);
    for (const isResponsive of [false, true]) {
      const tree = expand(f.component("CRMToolbar")({ ...f.props, isResponsive }));
      button(tree, "envoyer_un_mail_11b84670").props.onClick();
      assert.equal(f.calls.pop().name, "sendMailToAction");
      button(tree, "planifier_un_rendez_vous_9f9bb5ac").props.onClick();
      assert.equal(f.calls.pop().name, "goPlanifierIntervention");
      assert.equal(Boolean(button(tree, "devis_9676cd7e")), accountingAccess);
      assert.equal(Boolean(button(tree, "factures_d37c472b")), accountingAccess);
    }
    const tree = expand(f.component("CRMContactsView")({ ...f.props, isResponsive: true }));
    button(tree, "mail_92379cbb").props.onClick({ stopPropagation() {} }); assert.equal(f.calls.pop().name, "sendMailToContact");
    button(tree, "agenda_891e9d6d").props.onClick({ stopPropagation() {} }); assert.equal(f.calls.pop().name, "goPlanifierIntervention");
    assert.equal(Boolean(button(tree, "devis_f7622f90")), accountingAccess);
    assert.equal(Boolean(button(tree, "facture_3953b9f5")), accountingAccess);
  });
}

test("optional communication prop preserves existing callers, and document entitlement cannot enable communication", () => {
  const f = fixture("premium", true);
  for (const name of ["CRMToolbar", "CRMContactsView"]) {
    const legacy = { ...f.props };
    delete legacy.communicationEnabled;
    assert.equal(text(expand(f.component(name)({ ...legacy, isResponsive: true }))), text(expand(f.component(name)({ ...f.props, isResponsive: true }))));
    const standard = fixture("standard", true);
    const tree = expand(standard.component(name)({ ...standard.props, isResponsive: true }));
    assert.equal(button(tree, name === "CRMToolbar" ? "envoyer_un_mail_11b84670" : "mail_92379cbb"), undefined);
    assert.equal(button(tree, name === "CRMToolbar" ? "planifier_un_rendez_vous_9f9bb5ac" : "agenda_891e9d6d"), undefined);
    assert.ok(button(tree, name === "CRMToolbar" ? "devis_9676cd7e" : "devis_f7622f90"));
  }
});

test("manual Contacts import/export/add callbacks remain explicit", () => {
  const f = fixture(), tree = expand(f.component("CRMHeader")(f.props));
  assert.equal(f.calls.length, 0);
  const add = buttons(tree).find(node => text(node).includes(copy("ajouter_un_contact_4e03ad0c"))) || buttons(tree).find(node => String(node.props.onClick).includes("startNew"));
  assert.ok(add); add.props.onClick(); assert.deepEqual(f.calls.map(call => call.name), ["startNew", "openAddModal"]); f.calls.length = 0;
  const upload = buttons(tree).find(node => node.props.onClick === f.props.triggerImport);
  assert.ok(upload); upload.props.onClick(); assert.deepEqual(f.calls.map(call => call.name), ["triggerImport"]);
});
