import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as net from "node:net";
import test from "node:test";
import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";
import PostalMime from "postal-mime";
import ts from "typescript";
import * as retryPolicy from "../../lib/health/smtpRetryPolicy.ts";
import { mailConnectionSecurityMessage } from "../../lib/mailConnectionErrors.ts";
import { certificateAuthority, localMailServer } from "./local-mail-server.mts";
import { evaluate, evaluateSource, networkRuntime, type Dict } from "./runtime.mts";

type SmtpApi = { createUserMailSmtpTransport(config: Dict): Promise<{ verify(): Promise<boolean>; sendMail(message: Dict): Promise<{ accepted: string[] }>; close(): void }> };
type ImapApi = { withImap<T>(config: Dict, work: (client: ImapFlow) => Promise<T>): Promise<T> };
const hostname = "mail.fixture.example";
const credentials = { user: "synthetic-user", pass: "synthetic-password-never-a-real-account" };

function localSmtpTransport(options: Dict, server: { port: number; pipe?: string }) {
  return nodemailer.createTransport({ ...options, host: "127.0.0.1", port: server.port,
    ...(server.pipe ? { getSocket: (_options: unknown, callback: (error: Error | null, connection?: unknown) => void) => {
      const socket = net.connect(server.pipe!);
      socket.once("error", error => callback(error));
      socket.once("connect", () => callback(null, { connection: socket, secured: false }));
    } } : {}),
    tls: { ...options.tls as Dict, ca: certificateAuthority },
  } as never);
}

/** Test-only adapter redirects the already validated public IP to a local fixture.
 * Production helpers have no option to bypass destination validation or certificate verification. */
function fixtureRuntime(server: { port: number; pipe?: string }, requestedName = hostname) {
  let queries = 0;
  const network = networkRuntime(async () => { queries++; return [{ address: "8.8.8.8", family: 4 }]; });
  const captured: Dict[] = [];
  const smtp = evaluate<SmtpApi>("lib/userMailSmtp.ts", {
    "server-only": {}, "node:net": net, "@/lib/mailNetworkTarget": network,
    nodemailer: { createTransport: (options: Dict) => {
      captured.push(options);
      assert.equal(options.host, "8.8.8.8");
      assert.equal((options.tls as Dict).servername, requestedName);
      assert.equal((options.tls as Dict).rejectUnauthorized, true);
      return localSmtpTransport(options, server);
    } },
  });
  const imap = evaluate<ImapApi>("lib/imapClient.ts", {
    "server-only": {}, "node:net": net, "@/lib/mailNetworkTarget": network,
    imapflow: { ImapFlow: class {
      constructor(options: ConstructorParameters<typeof ImapFlow>[0]) {
        captured.push(options as unknown as Dict);
        assert.equal(options.host, "8.8.8.8");
        assert.equal(options.servername, requestedName);
        assert.equal(options.tls?.rejectUnauthorized, true);
        return new ImapFlow({ ...options, host: "127.0.0.1", port: server.port, tls: {
          ...options.tls, ca: certificateAuthority,
          ...(server.pipe ? { socket: net.connect(server.pipe) } : {}),
        } });
      }
    } },
  });
  return { smtp, imap, captured, get queries() { return queries; } };
}

test("Nodemailer legacy MailComposer preserves a UTF-8 subject and binary attachment through the local SMTP sink", { timeout: 15_000 }, async () => {
  const server = await localMailServer("smtp", "starttls");
  const runtime = fixtureRuntime(server);
  const transport = await runtime.smtp.createUserMailSmtpTransport({ host: hostname, port: server.port, secure: false, auth: credentials });
  try {
    const content = Buffer.from([0, 1, 2, 128, 255]);
    const subject = "Vérification iNrCy — pièce jointe été";
    const raw = await new Promise<Buffer>((resolve, reject) => new MailComposer({
      from: "sender@example.test", to: "recipient@example.test", subject, text: "Contenu synthétique.",
      attachments: [{ filename: "pièce-jointe.bin", content, contentType: "application/octet-stream" }],
    }).compile().build((error, buffer) => error ? reject(error) : resolve(buffer)));
    await transport.sendMail({ envelope: { from: "sender@example.test", to: ["recipient@example.test"] }, raw });
    assert.equal(server.messages.length, 1);
    const parsed = await PostalMime.parse(server.messages[0]);
    assert.equal(parsed.subject, subject);
    assert.equal(parsed.attachments[0].filename, "pièce-jointe.bin");
    assert.deepEqual(Buffer.from(parsed.attachments[0].content as ArrayBuffer), content);
    assert.equal(server.credentials[0].encrypted, true);
  } finally { transport.close(); await server.close(); }
});

test("the unchanged TX_SMTP sender delivers UTF-8 and attachments with Nodemailer 10 only to the local sink", { timeout: 15_000 }, async () => {
  const server = await localMailServer("smtp", "starttls");
  const env: Record<string, string> = {
    TX_SMTP_HOST: hostname, TX_SMTP_PORT: String(server.port), TX_SMTP_SECURE: "false",
    TX_SMTP_USER: credentials.user, TX_SMTP_PASS: credentials.pass, TX_MAIL_FROM: "sender@example.test",
    TX_SMTP_TLS_REJECT_UNAUTHORIZED: "true",
  };
  let transportCalls = 0;
  const tx = evaluate<{ sendTxMail(mail: Dict): Promise<unknown> }>("lib/txMailer.ts", {
    "server-only": {},
    nodemailer: { createTransport: (options: Dict) => {
      transportCalls++;
      assert.equal(options.host, hostname);
      assert.equal((options.tls as Dict).rejectUnauthorized, true);
      return localSmtpTransport({ ...options, tls: { ...options.tls as Dict, servername: hostname } }, server);
    } },
    "@/lib/env": {
      optionalEnv: (name: string, fallback = "") => env[name] ?? fallback,
      requireEnv: (name: string) => { assert.ok(env[name], `Unexpected env variable ${name}`); return env[name]; },
    },
    "@/lib/health/smtpRetryPolicy": retryPolicy,
    "@/lib/txSmtpCircuit": {
      assertTxSmtpCircuitClosed: async () => {}, clearTxSmtpCircuit: async () => {},
      openTxSmtpCircuit: async () => assert.fail("A valid local send must not open the circuit"),
      isTxSmtpAuthenticationFailure: () => false, isTxSmtpCircuitOpenError: () => false,
    },
    "@/lib/txResend": { canUseTxResendFallback: () => false, sendTxResendMail: async () => assert.fail("No external fallback in fixture") },
  }, { process: { env: { NODE_ENV: "production" } } });
  try {
    const content = Buffer.from("Pièce jointe transactionnelle synthétique.");
    await tx.sendTxMail({ to: "recipient@example.test", subject: "Notification été — iNrCy", text: "Texte synthétique.", attachments: [{ filename: "épreuve.txt", mimeType: "text/plain", content }] });
    assert.equal(server.messages.length, 1);
    const parsed = await PostalMime.parse(server.messages[0]);
    assert.equal(parsed.subject, "Notification été — iNrCy");
    assert.equal(parsed.attachments[0].filename, "épreuve.txt");
    assert.deepEqual(Buffer.from(parsed.attachments[0].content as ArrayBuffer), content);
    assert.equal(transportCalls, 1);
    assert.ok(server.credentials.every(credential => credential.encrypted));
  } finally { await server.close(); }
});

test("the actual IMAP campaign sender uses the guarded SMTP helper once and appends the same MIME to Sent", { timeout: 15_000 }, async () => {
  const server = await localMailServer("smtp", "starttls");
  const runtime = fixtureRuntime(server);
  const source = readFileSync("lib/inrsend/sendMailFromIntegration.ts", "utf8");
  const ast = ts.createSourceFile("sender.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "sendViaImap");
  assert.ok(declaration);
  const copies: Buffer[] = [];
  const api = evaluateSource<{ sendViaImap(account: Dict, to: string, subject: string, text: string, html: string, attachments: unknown[]): Promise<{ provider: string }> }>(`export ${declaration.getText(ast)}`, {}, {
    asRecord: (value: unknown) => value && typeof value === "object" ? value : {},
    asString: (value: unknown) => typeof value === "string" ? value : null,
    decryptSecret: () => credentials.pass,
    createUserMailSmtpTransport: runtime.smtp.createUserMailSmtpTransport,
    MailComposer,
    appendRawMessage: async (config: Dict, folder: string, raw: Buffer) => {
      assert.equal(config.host, "imap.example.com"); assert.equal(folder, "sent"); copies.push(raw);
    },
    isMailAuthenticationFailure: () => false,
    markMailAccountReconnectRequired: async () => assert.fail("No reconnect for successful synthetic send"),
    createMailProviderSendError: () => new Error("Synthetic send failed"),
  });
  try {
    const content = Buffer.from([255, 0, 128, 42]);
    const result = await api.sendViaImap({
      user_id: "fixture-owner", id: "fixture-integration", account_email: credentials.user, refresh_token_enc: "fixture-encrypted",
      settings: { imap: { host: "imap.example.com", port: 993, secure: true }, smtp: { host: hostname, port: server.port, secure: false, starttls: false } },
    }, "recipient@example.test", "Campagne été — iNrCy", "Texte synthétique.", "<p>Texte synthétique.</p>", [{ filename: "été.bin", mimeType: "application/octet-stream", content }]);
    assert.equal(result.provider, "imap");
    assert.equal(server.messages.length, 1);
    assert.equal(copies.length, 1);
    for (const raw of [server.messages[0], copies[0]]) {
      const parsed = await PostalMime.parse(raw);
      assert.equal(parsed.subject, "Campagne été — iNrCy");
      assert.equal(parsed.attachments[0].filename, "été.bin");
      assert.deepEqual(Buffer.from(parsed.attachments[0].content as ArrayBuffer), content);
    }
    assert.equal(server.credentials[0].encrypted, true);
    assert.equal(runtime.queries, 1);
  } finally { await server.close(); }
});

for (const mode of ["tls", "starttls"] as const) {
  test(`SMTP ${mode} verifies and sends one message with strict TLS and original SNI`, { timeout: 15_000 }, async () => {
    const server = await localMailServer("smtp", mode);
    const runtime = fixtureRuntime(server);
    const transport = await runtime.smtp.createUserMailSmtpTransport({ host: hostname, port: server.port, secure: mode === "tls", auth: credentials });
    try {
      assert.equal(await transport.verify(), true);
      const result = await transport.sendMail({ from: "sender@example.test", to: "recipient@example.test", subject: "Synthetic local fixture", text: "This message never leaves the local test server." });
      assert.deepEqual(result.accepted, ["recipient@example.test"]);
      assert.equal(server.messages.length, 1);
      assert.equal(server.credentials.length, 2);
      assert.ok(server.credentials.every(credential => credential.encrypted));
      assert.ok(server.servernames.includes(hostname));
      assert.equal(runtime.queries, 1, "A second SMTP session must reuse only the pinned address, without another DNS lookup");
    } finally { transport.close(); await server.close(); }
  });

  test(`IMAP ${mode} opens INBOX and logs out using strict TLS and original SNI`, { timeout: 15_000 }, async () => {
    const server = await localMailServer("imap", mode);
    const runtime = fixtureRuntime(server);
    try {
      const path = await runtime.imap.withImap({ host: hostname, port: server.port, secure: mode === "tls", user: credentials.user, password: credentials.pass }, async client => {
        const mailbox = await client.mailboxOpen("INBOX");
        return mailbox.path;
      });
      assert.equal(path, "INBOX");
      assert.equal(server.credentials.length, 1);
      assert.equal(server.credentials[0].encrypted, true);
      assert.ok(server.servernames.includes(hostname));
      assert.equal(runtime.queries, 1);
      assert.equal(runtime.captured[0].doSTARTTLS, mode === "tls" ? undefined : true);
    } finally { await server.close(); }
  });

  for (const protocol of ["smtp", "imap"] as const) {
    test(`${protocol.toUpperCase()} ${mode} rejects a self-signed certificate without retry or authentication`, { timeout: 15_000 }, async () => {
      const server = await localMailServer(protocol, mode, true);
      const runtime = fixtureRuntime(server);
      try {
        const attempt = protocol === "smtp"
          ? runtime.smtp.createUserMailSmtpTransport({ host: hostname, port: server.port, secure: mode === "tls", auth: credentials }).then(async transport => { try { await transport.verify(); } finally { transport.close(); } })
          : runtime.imap.withImap({ host: hostname, port: server.port, secure: mode === "tls", user: credentials.user, password: credentials.pass }, async () => true);
        await assert.rejects(attempt, (error: unknown) => { assert.ok(mailConnectionSecurityMessage(error)); return true; });
        assert.equal(server.connectionCount, 1);
        assert.equal(server.credentials.length, 0);
      } finally { await server.close(); }
    });
  }
}

for (const protocol of ["smtp", "imap"] as const) {
  test(`${protocol.toUpperCase()} rejects a trusted certificate for another hostname before authentication`, { timeout: 15_000 }, async () => {
    const server = await localMailServer(protocol, "tls");
    const otherName = "wrong.fixture.example";
    const runtime = fixtureRuntime(server, otherName);
    try {
      const attempt = protocol === "smtp"
        ? runtime.smtp.createUserMailSmtpTransport({ host: otherName, port: server.port, secure: true, auth: credentials }).then(async transport => { try { await transport.verify(); } finally { transport.close(); } })
        : runtime.imap.withImap({ host: otherName, port: server.port, secure: true, user: credentials.user, password: credentials.pass }, async () => true);
      await assert.rejects(attempt, (error: unknown) => { assert.ok(mailConnectionSecurityMessage(error)); return true; });
      assert.equal(server.connectionCount, 1);
      assert.equal(server.credentials.length, 0);
    } finally { await server.close(); }
  });

  test(`${protocol.toUpperCase()} refuses a server without STARTTLS and never authenticates in plaintext`, { timeout: 15_000 }, async () => {
    const server = await localMailServer(protocol, "plaintext");
    const runtime = fixtureRuntime(server);
    try {
      const attempt = protocol === "smtp"
        ? runtime.smtp.createUserMailSmtpTransport({ host: hostname, port: server.port, secure: false, auth: credentials }).then(async transport => { try { await transport.verify(); } finally { transport.close(); } })
        : runtime.imap.withImap({ host: hostname, port: server.port, secure: false, user: credentials.user, password: credentials.pass }, async () => true);
      await assert.rejects(attempt, (error: unknown) => { assert.ok(mailConnectionSecurityMessage(error)); return true; });
      assert.equal(server.credentials.length, 0);
      assert.equal(server.messages.length, 0);
    } finally { await server.close(); }
  });
}
