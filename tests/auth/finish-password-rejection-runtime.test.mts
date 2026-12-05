import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { NextRequest, NextResponse } from "next/server.js";
import ts from "typescript";
import { evaluatePassword } from "../../lib/passwordPolicy.ts";
import * as passwordWrites from "../../lib/verifiedPasswordWrite.ts";
import { TEMPORARY_PASSWORD_METADATA_KEY } from "../../lib/temporaryPasswordPolicy.ts";

const EMAIL = "synthetic@example.invalid", TOKEN = "a".repeat(64), PASSWORD = "Synthetic-New42!";
const SESSION = { access_token: "synthetic-private-access-token", refresh_token: "synthetic-private-refresh-token" };

function fixture(temporary: boolean, rejection: unknown) {
  const calls: string[] = [], continuations: unknown[] = [], logs: unknown[] = [];
  const user = { id: "synthetic-user", email: EMAIL, app_metadata: temporary ? { [TEMPORARY_PASSWORD_METADATA_KEY]: { version: 1 } } : {} };
  const modules: Record<string, unknown> = {
    "next/server": { NextRequest, NextResponse },
    "@/lib/temporaryPasswordPolicy": { TEMPORARY_PASSWORD_METADATA_KEY },
    "@/lib/passwordPolicy": { evaluatePassword },
    "@/lib/verifiedPasswordWrite": passwordWrites,
    "@supabase/supabase-js": { createClient: () => ({ auth: {
      verifyOtp: async () => { calls.push("verify otp"); return { data: { user, session: SESSION }, error: null }; },
      setSession: async () => { calls.push("establish session"); return { data: { user, session: SESSION }, error: null }; },
      getSession: async () => { calls.push("get session"); return { data: { session: SESSION }, error: null }; },
      updateUser: async () => { calls.push("session password write"); return { error: rejection }; },
      signInWithPassword: () => assert.fail("a rejected password cannot be tried as an alternate login"),
    } }) },
    "@/lib/supabaseAdmin": { supabaseAdmin: {
      auth: { admin: { updateUserById: async () => { calls.push("admin password write"); return { error: rejection }; } } },
      from: () => assert.fail("a rejected password cannot provision profile state"),
    } },
    "@/lib/notifications": { ensureNotificationPreferences: () => assert.fail("no provisioning after refusal") },
    "@/lib/ensureProfileRow": { ensureProfileRow: () => assert.fail("no provisioning after refusal") },
    "@/lib/interruptedInviteSignupRecoveryServer": { recoverInterruptedPublicInviteSignupForUser: async () => "not_needed" },
    "@/lib/rateLimit": { getClientIp: () => "synthetic", enforceRateLimit: async () => null },
    "@/lib/userFacingErrors": { getSimpleFrenchErrorMessage: (_error: unknown, fallback: string) => fallback },
    "@/lib/observability/logger": { log: { warn: (...input: unknown[]) => logs.push(input), error: (...input: unknown[]) => logs.push(input), info: () => {} } },
    "@/lib/metaConversionOutbox": { enqueueMetaConversionEvent: () => assert.fail("no conversion after refusal") },
    "@/lib/authPasswordContinuation": {
      PASSWORD_FINISH_COOKIE: "synthetic-finish", PASSWORD_FINISH_CONTINUATION_TTL_SECONDS: 1800,
      openPasswordFinishContinuation: () => null, passwordLinkFingerprint: () => "synthetic-link-fingerprint",
      sealPasswordFinishContinuation: (input: unknown) => { continuations.push(input); return "opaque-synthetic-continuation"; },
    },
    "@/i18n/config": { DEFAULT_APP_LOCALE: "fr-FR", appLanguageFromLocale: () => "fr", tryNormalizeAppLocale: () => "fr-FR" },
  };
  const source = ts.transpileModule(readFileSync("app/api/auth/finish-password/route.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const output = { exports: {} as { POST(request: NextRequest): Promise<Response> } };
  new Function("module", "exports", "require", source)(output, output.exports, (name: string) => {
    assert.ok(Object.hasOwn(modules, name), `Unmocked finish-password dependency: ${name}`); return modules[name];
  });
  return { calls, continuations, logs,
    post: (mode: "invite" | "reset") => output.exports.POST(new NextRequest("https://app.example.invalid/api/auth/finish-password", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode, token_hash: TOKEN, type: mode === "invite" ? "invite" : "recovery", email: EMAIL, password: PASSWORD }),
    })),
  };
}

for (const mode of ["invite", "reset"] as const) {
  test(`${mode} keeps its verified continuation when Auth rejects a compromised password, for permanent and temporary credentials`, async () => {
    for (const temporary of [false, true]) {
      const f = fixture(temporary, { code: "weak_password", reasons: ["pwned"], message: `private provider detail ${PASSWORD}` });
      const response = await f.post(mode); const body = await response.json();
      assert.equal(response.status, 400); assert.equal(body.code, "password_compromised");
      assert.equal(body.continuation_available, true); assert.equal(body.retryable, true);
      assert.equal(f.calls.filter(call => call === "verify otp").length, 1);
      assert.equal(f.calls.filter(call => call.endsWith("password write")).length, 1, "no admin retry after an explicit policy refusal");
      assert.ok(f.calls.includes(temporary ? "admin password write" : "session password write"));
      assert.equal(f.continuations.length, 1);
      assert.equal((f.continuations[0] as { mode: string }).mode, mode);
      assert.match(response.headers.get("set-cookie") || "", /synthetic-finish=opaque-synthetic-continuation;.*HttpOnly/i);
      for (const secret of [PASSWORD, SESSION.access_token, SESSION.refresh_token, TOKEN, "private provider detail"]) {
        assert.equal(JSON.stringify(body).includes(secret), false); assert.equal(JSON.stringify(f.logs).includes(secret), false);
      }
    }
  });
}

test("other weak-password reasons retain the existing policy-mismatch response and never fall back to admin", async () => {
  const f = fixture(false, { code: "weak_password", reasons: ["length"] });
  const response = await f.post("reset"); const body = await response.json();
  assert.equal(response.status, 503); assert.equal(body.code, "password_policy_mismatch");
  assert.equal(body.continuation_available, true); assert.equal(f.calls.includes("admin password write"), false);
});
