import { NextResponse } from "next/server";
import { createSupabaseServer } from "@/lib/supabaseServer";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTemporaryPasswordMetadata, TEMPORARY_PASSWORD_METADATA_KEY } from "@/lib/temporaryPasswordPolicy";
import { evaluatePassword } from "@/lib/passwordPolicy";
import { getPasswordWriteDiagnostic } from "@/lib/verifiedPasswordWrite";
import { enforceRateLimit, getClientIp } from "@/lib/rateLimit";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store, max-age=0", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" };
const RECENT_LOGIN_SECONDS = 15 * 60;

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers });
}

// The initial GET only controls presentation. Check the authenticated account,
// server-managed temporary flag and the signed session again on every POST.
async function welcomeAccess(request: Request) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (((origin || request.method === "POST") && origin !== new URL(request.url).origin) || (site && site !== "same-origin")) {
    return json({ code: "forbidden" }, 403);
  }
  const { auth } = await createSupabaseServer();
  const { data: { user }, error } = await auth.getUser();
  if (error || !user?.email) return json({ code: "auth_required" }, 401);
  const temporary = getTemporaryPasswordMetadata(user.app_metadata);
  if (!temporary) return request.method === "GET" ? json({ required: false }) : json({ code: "not_temporary" }, 409);

  const { data, error: claimsError } = await auth.getClaims();
  const claims = data?.claims;
  const now = Date.now();
  // AMR dates the actual password login or email OTP used by signup-access.
  // Refreshing a JWT changes iat but must never extend this window.
  const recent = Array.isArray(claims?.amr) && claims.amr.some(entry =>
    entry && typeof entry === "object" && ["password", "otp", "magiclink"].includes(entry.method)
    && Number.isSafeInteger(entry.timestamp) && entry.timestamp <= Math.floor(now / 1000)
    && entry.timestamp >= Math.floor(Date.parse(temporary.issued_at) / 1000)
    && entry.timestamp + RECENT_LOGIN_SECONDS > Math.floor(now / 1000));
  const mfaRequired = user.factors?.some(factor => factor.status === "verified") && claims?.aal !== "aal2";
  if (mfaRequired || claimsError || !recent || !claims?.session_id || claims.sub !== user.id
    || claims.email?.toLowerCase() !== user.email.toLowerCase()
    || !temporary.welcome_id || getTemporaryPasswordMetadata(claims.app_metadata)?.welcome_id !== temporary.welcome_id
    || Date.parse(temporary.issued_at) > now || Date.parse(temporary.expires_at) <= now) {
    return json({ required: true, code: mfaRequired ? "mfa_required" : "reauth_required" }, request.method === "GET" ? 200 : 403);
  }
  return { auth, userId: user.id, welcomeId: temporary.welcome_id };
}

export async function GET(request: Request) {
  const access = await welcomeAccess(request);
  return access instanceof Response ? access : json({ required: true, canChange: true });
}

export async function POST(request: Request) {
  const access = await welcomeAccess(request);
  if (access instanceof Response) return access;
  const { auth, userId, welcomeId } = access;
  const limited = await enforceRateLimit({ name: "change_password", identifier: `${userId}:${getClientIp(request)}`, limit: 5, window: "10 m", failClosed: true });
  if (limited) return limited;
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return json({ code: "invalid_request" }, 415);
  const body = await request.json().catch(() => null);
  // A tab may still be open on a different account. The submitted id is only a
  // consistency check. It can never select the user whose password is updated.
  if (body?.welcomeId !== welcomeId) return json({ code: "account_mismatch" }, 409);
  const password = body.password;
  if (typeof password !== "string" || password.length > 128 || !evaluatePassword(password).isAcceptable) {
    return json({ code: "password_rejected" }, 400);
  }

  // Auth checks reuse, compromised passwords and reauthentication against this
  // very session. Never retry a rejected write with elevated privileges.
  const updated = await auth.updateUser({ password }).catch(() => null);
  const diagnostic = getPasswordWriteDiagnostic(updated?.error);
  if (diagnostic.code === "same_password") return json({ code: "same_password" }, 400);
  if (diagnostic.code === "weak_password") {
    return json({ code: diagnostic.reasons?.includes("pwned") ? "password_compromised" : "password_rejected" }, 400);
  }
  if (diagnostic.code === "insufficient_aal") return json({ code: "mfa_required" }, 403);
  if (["reauthentication_needed", "reauthentication_not_valid", "current_password_required", "session_not_found"].includes(diagnostic.code ?? "")) {
    return json({ code: "reauth_required" }, 403);
  }
  if (!updated || updated.error || updated.data.user?.id !== userId) return json({ code: "password_update_failed" }, 503);

  // The Auth audit trigger normally clears the flag. Audit storage can be
  // disabled, so confirm the current record before clearing this welcome only.
  const admin = supabaseAdmin.auth.admin;
  const fresh = await admin.getUserById(userId).catch(() => null);
  if (!fresh || fresh.error || fresh.data.user?.id !== userId) return json({ code: "reauth_required" }, 503);
  const pending = getTemporaryPasswordMetadata(fresh.data.user.app_metadata);
  if (pending) {
    if (pending.welcome_id !== welcomeId) return json({ code: "account_mismatch" }, 409);
    const cleared = await admin.updateUserById(userId, {
      app_metadata: { [TEMPORARY_PASSWORD_METADATA_KEY]: null },
    }).catch(() => null);
    if (!cleared || cleared.error || cleared.data.user?.id !== userId || getTemporaryPasswordMetadata(cleared.data.user.app_metadata)) {
      return json({ code: "reauth_required" }, 503);
    }
  }

  // Refresh the existing session and its cookies, preserving the MFA level.
  const restored = await auth.refreshSession().catch(() => null);
  const requiresLogin = !restored || !!restored.error || restored.data.session?.user.id !== userId;
  return json({ ok: true, requires_login: requiresLogin });
}
