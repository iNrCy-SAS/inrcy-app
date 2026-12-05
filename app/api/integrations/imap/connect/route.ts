import { NextResponse } from "next/server";
import { jsonUserFacingError } from "@/lib/apiUserFacingErrors";
import { createSupabaseServer } from "@/lib/supabaseServer";
import { decryptSecret, encryptSecret } from "@/lib/imapCrypto";
import { createUserMailSmtpTransport } from "@/lib/userMailSmtp";
import { validateMailHost, validateMailPort } from "@/lib/mailNetworkTarget";
import { translateMailConnectionError } from "@/lib/mailConnectionErrors";
import { withApi } from "@/lib/observability/withApi";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { withImap } from "@/lib/imapClient";

import { withCurrentConnectionVersion } from "@/lib/connectionVersions";
import { resolveActiveInrcyAccountId } from "@/lib/multicompte/server";
import { asRecord, asString } from "@/lib/tsSafe";

const handler = async (req: Request) => {
  const supabase = await createSupabaseServer();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData?.user) return jsonUserFacingError("Accès non autorisé.", { status: 401, code: "auth_required" });

  try {
    const body = await req.json().catch(() => ({}));
    const accountId = String(body.accountId || "").trim();
    const submittedPassword = String(body.password || "");

    const userId = await resolveActiveInrcyAccountId(supabase, userData.user.id);
    let existingQuery = supabaseAdmin
      .from("integrations")
      .select("id,account_email,refresh_token_enc,settings")
      .eq("user_id", userId)
      .eq("category", "mail")
      .eq("provider", "imap");
    if (accountId) existingQuery = existingQuery.eq("id", accountId);
    const { data: existingRows, error: existingReadError } = await existingQuery
      .order("created_at", { ascending: true })
      .limit(1);
    if (existingReadError) {
      return jsonUserFacingError("Impossible de charger cette boîte IMAP pour le moment.", { status: 500, code: "imap_read_failed" });
    }
    const existing = asRecord(existingRows?.[0]);
    if (accountId && !existing["id"]) {
      return jsonUserFacingError("Cette boîte IMAP est introuvable.", { status: 404, code: "imap_account_not_found" });
    }

    const login = String(body.login || existing["account_email"] || "").trim();
    const existingPasswordEnc = asString(existing["refresh_token_enc"]) || "";
    const storedPassword = !submittedPassword && existingPasswordEnc ? decryptSecret(existingPasswordEnc) : "";
    const password = submittedPassword || storedPassword;

    const imap_host = validateMailHost(body.imap_host);
    const imap_port = validateMailPort(body.imap_port ?? 993);
    const imap_secure = !!body.imap_secure;

    const smtp_host = validateMailHost(body.smtp_host);
    const smtp_port = validateMailPort(body.smtp_port ?? 587);
    const smtp_secure = !!body.smtp_secure;
    const smtp_starttls = !!body.smtp_starttls;

    if (!login || !password) {
      return jsonUserFacingError("Merci de renseigner l'identifiant et le mot de passe.", { status: 400, code: "invalid_input" });
    }
    if (login.length > 320 || password.length > 2048) {
      return jsonUserFacingError("Paramètres invalides", { status: 400, code: "invalid_input" });
    }

    await withImap(
      { user: login, password, host: imap_host, port: imap_port, secure: imap_secure },
      async (client) => {
        await client.mailboxOpen("INBOX");
        return true;
      }
    );

    const transport = await createUserMailSmtpTransport({
      host: smtp_host,
      port: smtp_port,
      secure: smtp_secure,
      auth: { user: login, pass: password },
    });
    try {
      await transport.verify();
    } finally {
      transport.close();
    }

    const password_enc = submittedPassword || !existingPasswordEnc
      ? encryptSecret(password)
      : existingPasswordEnc;
    const existingSettings = asRecord(existing["settings"]);
    const cleanedSettings = { ...existingSettings };
    delete cleanedSettings["mailbox_feedback_scan_failure_count"];
    delete cleanedSettings["mailbox_feedback_scan_paused_until"];
    delete cleanedSettings["mailbox_feedback_scan_last_failed_at"];
    delete cleanedSettings["mailbox_feedback_scan_last_error_code"];
    const payload = {
        user_id: userId,
        provider: "imap",
        category: "mail",
        product: "imap",
        account_email: login,
        provider_account_id: null,
        status: "connected",
        access_token_enc: null,
        refresh_token_enc: password_enc,
        expires_at: null,
        settings: withCurrentConnectionVersion("mail:imap", {
          ...cleanedSettings,
          display_name: "IMAP",
          imap: { host: imap_host, port: imap_port, secure: imap_secure },
          smtp: { host: smtp_host, port: smtp_port, secure: smtp_secure, starttls: !smtp_secure || smtp_starttls },
        }),
        updated_at: new Date().toISOString(),
      };

    const saveQuery = existing["id"]
      ? supabaseAdmin
          .from("integrations")
          .update(payload)
          .eq("id", String(existing["id"]))
          .eq("user_id", userId)
          .select("id")
          .single()
      : supabaseAdmin
          .from("integrations")
          .insert(payload)
          .select("id")
          .single();
    const { data, error } = await saveQuery;

    if (error) return jsonUserFacingError("Impossible d'enregistrer ce compte de messagerie pour le moment.", { status: 500, code: "imap_save_failed" });
    return NextResponse.json({ ok: true, id: data?.id, updated: Boolean(existing["id"]) });
  } catch (e: unknown) {
    return jsonUserFacingError(translateMailConnectionError(e, "Connexion impossible pour le moment."), {
      status: 400,
      fallback: "Connexion impossible pour le moment.",
      code: "imap_connect_failed",
    });
  }
};

export const POST = withApi(handler, { route: "/api/integrations/imap/connect" });
