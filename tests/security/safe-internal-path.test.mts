import assert from "node:assert/strict";
import test from "node:test";

import { safeInternalPath } from "../../lib/security.ts";

const origin = "https://app.fixture.example";

test("internal redirect preserves dashboard panels, Auth routes, queries and fragments", () => {
  for (const path of [
    "/",
    "/dashboard",
    "/dashboard?panel=mails&toast=connected",
    "/dashboard?panel=google_business&selected=one%2Ctwo#connections",
    "/auth/finish-reset/fr?next=%2Fdashboard%3Fpanel%3Dmails#password",
    "/auth/finish-invite/en?entry=basique",
    "/dashboard?next=https%3A%2F%2Fdocs.example%2Fhelp%3Fa%3D1",
    "/dashboard?search=a+b%20c&path=%5Cdocuments%5Cfile",
    "/m%C3%A9dias/photo%2Fone?label=%E2%9C%93#preview",
    "/dashboard//history",
  ]) {
    assert.equal(safeInternalPath(path), path);
    assert.equal(new URL(safeInternalPath(path), origin).origin, origin);
  }
  assert.equal(safeInternalPath("  /dashboard?panel=x#connected  "), "/dashboard?panel=x#connected");
});

test("external or ambiguous redirect targets use the caller's internal fallback", () => {
  const fallback = "/dashboard?panel=mails";
  for (const value of [
    "https://outside.example/path",
    "http://outside.example/path",
    "//outside.example/path",
    "///outside.example/path",
    "/\\outside.example/path",
    "\\outside.example/path",
    "/dashboard\\outside.example",
    "/dashboard?value=\\outside.example",
    "/dashboard\n?panel=mails",
    "/\toutside.example/path",
    "\r/dashboard",
    "/dashboard\u0000",
    "/dashboard\u007f",
    "/folder/..//outside.example/path",
    "/%2e%2e//outside.example/path",
    "javascript:alert(1)",
    "dashboard?panel=mails",
    "?panel=mails",
    "#connections",
    "",
    "   ",
  ]) {
    assert.equal(safeInternalPath(value, fallback), fallback, JSON.stringify(value));
    assert.equal(new URL(safeInternalPath(value, fallback), origin).origin, origin);
  }
});

test("non-text redirect input uses the default or provider fallback", () => {
  for (const value of [null, undefined, true, 1, {}, ["/dashboard"]]) {
    assert.equal(safeInternalPath(value), "/dashboard");
    assert.equal(safeInternalPath(value, "/dashboard?panel=tiktok"), "/dashboard?panel=tiktok");
  }
});
