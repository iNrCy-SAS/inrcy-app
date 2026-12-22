import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";

const root = process.env.SITE_ADMIN_TEST_ROOT
  ?? path.resolve(import.meta.dirname, "../..");
const require = createRequire(path.join(root, "package.json"));
const ts = require("typescript");
const sourcePath = path.join(root, "app/dashboard/DashboardClient.tsx");
const source = ts.createSourceFile(sourcePath, fs.readFileSync(sourcePath, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const callbacks = [];
const siteEntries = [];
function visit(node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(source) === "openPanel"
    && node.initializer && ts.isCallExpression(node.initializer)
    && node.initializer.expression.getText(source) === "useCallback") {
    callbacks.push(node.initializer.arguments[0]);
  }
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(source) === "DashboardChannelsSection") {
    const attribute = node.attributes.properties.find(value => ts.isJsxAttribute(value) && value.name.getText(source) === "onOpenSites");
    if (attribute && attribute.initializer && ts.isJsxExpression(attribute.initializer)) siteEntries.push(attribute.initializer.expression);
  }
  ts.forEachChild(node, visit);
}
visit(source);
assert.equal(callbacks.length, 1, "Exercise the actual DashboardClient navigation callback");
const compiled = ts.transpileModule(`const selected = ${callbacks[0].getText(source)};`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const instantiate = new Function("siteAdminPilotIdentity", "actorUserId", "activeAccountId", "openCurrentPanel", "requestNavigation", "router", `${compiled}\nreturn selected;`);
assert.equal(siteEntries.length, 1, "Exercise the actual Sites card entry prop");
const entryCode = ts.transpileModule(`const selected = ${siteEntries[0].getText(source)};`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const instantiateEntry = new Function("siteAdminPilotIdentity", "actorUserId", "activeAccountId", "openPanel", `${entryCode}\nreturn selected;`);
const admin = "636340f6-2017-4b1c-b698-49b3e1c7c482";
const other = "a5dc8c3f-7bd0-4a07-8840-d7cc28050778";
const identity = { actorId: admin, accountId: admin };

function fixture({ serverIdentity = identity, actor = admin, account = admin } = {}) {
  const calls = { old: [], routes: [], pending: [] };
  const callback = instantiate(serverIdentity, actor, account,
    name => { calls.old.push(name); return "existing-panel-result"; },
    action => new Promise(resolve => calls.pending.push(allowed => {
      if (allowed) action();
      resolve(allowed);
    })),
    { push: href => calls.routes.push(href) });
  return { callback, calls };
}

for (const [label, options] of [
  ["non-pilot identity", { serverIdentity: null }],
  ["another signed-in actor", { actor: other }],
  ["another establishment owned by the selected admin", { account: other }],
  ["unresolved viewer account", { account: null }],
]) test(`${label} keeps the original Site Web callback and result`, () => {
  const view = fixture(options);
  assert.equal(view.callback("site_web"), "existing-panel-result");
  assert.deepEqual(view.calls, { old: ["site_web"], routes: [], pending: [] });
});

test("the selected pair waits for unsaved-navigation approval before opening Sites", async () => {
  const view = fixture();
  const result = view.callback("site_web");
  assert.deepEqual(view.calls.routes, []);
  assert.deepEqual(view.calls.old, []);
  assert.equal(view.calls.pending.length, 1);
  view.calls.pending.shift()(true);
  assert.equal(await result, true);
  assert.deepEqual(view.calls.routes, ["/dashboard/sites"]);
});

test("refusing unsaved-navigation approval opens neither Sites nor the old panel", async () => {
  const view = fixture();
  const result = view.callback("site_web");
  view.calls.pending.shift()(false);
  assert.equal(await result, false);
  assert.deepEqual(view.calls.routes, []);
  assert.deepEqual(view.calls.old, []);
});

test("other dashboard panels keep their original callback even for the selected pair", () => {
  const view = fixture();
  assert.equal(view.callback("instagram"), "existing-panel-result");
  assert.deepEqual(view.calls, { old: ["instagram"], routes: [], pending: [] });
});

for (const [label, serverIdentity, actor, account] of [
  ["non-pilot", null, admin, admin],
  ["another actor", identity, other, admin],
  ["another establishment", identity, admin, other],
]) test(`${label} receives no Sites card callback`, () => {
  const callback = instantiateEntry(serverIdentity, actor, account, () => assert.fail("No navigation allowed"));
  assert.equal(callback, undefined);
});

test("the matching Sites card delegates to the existing protected Site Web callback", () => {
  const opened = [];
  const decision = Promise.resolve(false);
  const callback = instantiateEntry(identity, admin, admin, panel => { opened.push(panel); return decision; });
  assert.equal(typeof callback, "function");
  assert.deepEqual(opened, []);
  assert.equal(callback(), decision, "the button receives the guard decision");
  assert.deepEqual(opened, ["site_web"]);
});

test("a server-approved Premium member opens the selected establishment and cannot reuse a card after switching", () => {
  const member = "23232323-2323-4232-8232-232323232323";
  const granted = { actorId: member, accountId: other };
  const opened = [];
  instantiateEntry(granted, member, other, panel => opened.push(panel))();
  assert.deepEqual(opened, ["site_web"]);
  assert.equal(instantiateEntry(granted, member, admin, () => assert.fail()), undefined);
});
