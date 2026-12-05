import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as net from "node:net";
import test from "node:test";
import ts from "typescript";
import { createMailProviderSendError, MailProviderSendError } from "../../lib/mailDeliveryErrors.ts";
import { evaluate, evaluateSource, networkRuntime, type Dict } from "./runtime.mts";

for (const failure of ["dns-failed", "dns-timeout", "private-dns", "certificate"] as const) {
  test(`the actual IMAP campaign sender normalizes ${failure} before any delivery or Sent append`, async () => {
    let queries = 0, transports = 0, sendCalls = 0, delivered = 0, appended = 0, closed = 0;
    const network = networkRuntime(async () => {
      queries++;
      if (failure === "dns-failed") throw new Error("PRIVATE_RESOLVER_DETAIL");
      if (failure === "dns-timeout") return new Promise(() => {});
      return [{ address: failure === "private-dns" ? "127.0.0.1" : "8.8.8.8", family: 4 }];
    }, failure === "dns-timeout" ? {
      setTimeout: (callback: () => void) => { queueMicrotask(callback); return 1; }, clearTimeout: () => {},
    } : {});
    const smtp = evaluate<{ createUserMailSmtpTransport(config: Dict): Promise<unknown> }>("lib/userMailSmtp.ts", {
      "server-only": {}, "node:net": net, "@/lib/mailNetworkTarget": network,
      nodemailer: { createTransport: () => {
        transports++;
        return {
          sendMail: async () => {
            sendCalls++;
            if (failure === "certificate") throw Object.assign(new Error("PRIVATE_CERTIFICATE_DETAIL"), { code: "CERT_HAS_EXPIRED" });
            delivered++;
            assert.fail("The fixture must never deliver a message");
          },
          close: () => { closed++; },
        };
      } },
    });
    const ast = ts.createSourceFile("sender.ts", readFileSync("lib/inrsend/sendMailFromIntegration.ts", "utf8"), ts.ScriptTarget.Latest, true);
    const declaration = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "sendViaImap");
    assert.ok(declaration);
    const sender = evaluateSource<{ sendViaImap(account: Dict, to: string, subject: string, text: string, html: string): Promise<unknown> }>(`export ${declaration.getText(ast)}`, {}, {
      asRecord: (value: unknown) => value && typeof value === "object" ? value : {},
      asString: (value: unknown) => typeof value === "string" ? value : null,
      decryptSecret: () => "synthetic-password", createUserMailSmtpTransport: smtp.createUserMailSmtpTransport,
      createMailProviderSendError, isMailAuthenticationFailure: () => false,
      markMailAccountReconnectRequired: async () => assert.fail("A network or certificate failure is not revoked credentials"),
      appendRawMessage: async () => { appended++; },
      MailComposer: class { constructor() { assert.fail("No Sent MIME may be built after a failed SMTP connection"); } },
    });
    await assert.rejects(sender.sendViaImap({
      account_email: "sender@example.test", refresh_token_enc: "fixture-encrypted", settings: {
        imap: { host: "imap.example.com", port: 993, secure: true },
        smtp: { host: "smtp.example.com", port: 587, secure: false },
      },
    }, "recipient@example.test", "Synthetic", "Synthetic", "<p>Synthetic</p>"), (error: unknown) => {
      assert.ok(error instanceof MailProviderSendError);
      const dnsUnavailable = failure === "dns-failed" || failure === "dns-timeout";
      assert.equal(error.normalized.kind, dnsUnavailable ? "provider_unavailable" : "configuration");
      assert.equal(error.retryable, dnsUnavailable);
      assert.equal(error.accountLevel, !dnsUnavailable);
      assert.doesNotMatch(error.message, /PRIVATE|synthetic-password|fixture-encrypted/);
      assert.doesNotMatch(error.normalized.rawMessage, /PRIVATE_RESOLVER/);
      return true;
    });
    assert.equal(queries, 1);
    assert.equal(transports, failure === "certificate" ? 1 : 0);
    assert.equal(sendCalls, failure === "certificate" ? 1 : 0);
    assert.equal(closed, failure === "certificate" ? 1 : 0);
    assert.equal(delivered, 0);
    assert.equal(appended, 0);
  });
}
