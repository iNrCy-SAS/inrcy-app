import { NextResponse } from "next/server";
import { buildUserFacingErrorBody, jsonUserFacingError } from "@/lib/apiUserFacingErrors";
import { createUserMailSmtpTransport } from "@/lib/userMailSmtp";
import { validateMailHost, validateMailPort } from "@/lib/mailNetworkTarget";
import { translateMailConnectionError } from "@/lib/mailConnectionErrors";
import { withImap } from "@/lib/imapClient";
import { requireUser } from "@/lib/requireUser";
import { withApi } from "@/lib/observability/withApi";


export const POST = withApi(async (req: Request) => {
  const { errorResponse } = await requireUser();
  if (errorResponse) return errorResponse;

  try {
    const body = await req.json().catch(() => ({}));
    const login = String(body.login || "").trim();
    const password = String(body.password || "");
    const imap_host = validateMailHost(body.imap_host);
    const imap_port = validateMailPort(body.imap_port ?? 993);
    const imap_secure = !!body.imap_secure;
    const smtp_host = validateMailHost(body.smtp_host);
    const smtp_port = validateMailPort(body.smtp_port ?? 587);
    const smtp_secure = !!body.smtp_secure;

    if (login.length > 320 || password.length > 2048) {
      return jsonUserFacingError("Paramètres invalides", { status: 400, code: "invalid_input" });
    }

    if (!login || !password) {
      return jsonUserFacingError("Identifiant et mot de passe requis", { status: 400, code: "invalid_input" });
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

    return NextResponse.json({ ok: true });
  } catch (e: unknown) {
    const friendly = translateMailConnectionError(e, "Test IMAP/SMTP impossible");
    return NextResponse.json(buildUserFacingErrorBody(friendly, { status: 400, code: "imap_test_failed" }), { status: 400 });
  }
}, { route: "/api/integrations/imap/test" });
