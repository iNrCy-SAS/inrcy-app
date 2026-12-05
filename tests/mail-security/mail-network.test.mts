import assert from "node:assert/strict";
import * as net from "node:net";
import test from "node:test";
import { MailConnectionError, mailConnectionSecurityMessage, translateMailConnectionError } from "../../lib/mailConnectionErrors.ts";
import { normalizeMailDeliveryError } from "../../lib/mailDeliveryErrors.ts";
import { evaluate, networkRuntime, type Dict } from "./runtime.mts";

const policy = networkRuntime();

test("mail destinations exclude local, shared, reserved and IPv4-embedded IPv6 networks", () => {
  for (const address of ["0.0.0.0", "10.20.30.40", "100.64.0.1", "127.0.0.1", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.0.0.1", "192.0.2.1", "192.168.0.1", "198.18.0.1", "198.51.100.1", "203.0.113.1", "224.0.0.1", "255.255.255.255", "::", "::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:8.8.8.8", "fc00::1", "fd00::1", "fe80::1", "fe80::1%12", "ff02::1", "64:ff9b::a00:1", "2001::a00:1", "2001:db8::1", "2002:7f00:1::", "3fff::1", "not-an-address"]) {
    assert.equal(policy.isPublicMailAddress(address), false, address);
  }
  for (const address of ["8.8.8.8", "1.1.1.1", "172.15.255.255", "172.32.0.1", "2606:4700:4700::1111", "2001:4860:4860::8888"]) {
    assert.equal(policy.isPublicMailAddress(address), true, address);
  }
});

test("host and port validation rejects ambiguous input and preserves legitimate custom configurations", () => {
  for (const host of ["localhost", "localhost.", "smtp.local", "smtp.internal", "smtp.invalid", "mail/host", "smtp://example.com", "mail.example.com:587", "mail\\host.example", "127.1", "2130706433", "0177.0.0.1", "0x7f.0.0.1", "127.0.0.1", "::1", "[::1]", "a..example", "-bad.example", "mail\n.example", "", undefined]) {
    assert.throws(() => policy.validateMailHost(host), MailConnectionError, String(host));
  }
  assert.equal(policy.validateMailHost(" MAIL.Example.COM. "), "mail.example.com");
  assert.equal(policy.validateMailHost("2606:4700:4700::1111"), "2606:4700:4700::1111");
  for (const port of [1, 25, 143, 465, 587, 993, 2525, 65_535, "587"]) assert.equal(policy.validateMailPort(port), Number(port));
  for (const port of [0, -1, 65_536, 587.5, "587junk", "", NaN, Infinity, true, null]) assert.throws(() => policy.validateMailPort(port), MailConnectionError);
});

test("all DNS answers are checked before a single public address is pinned", async () => {
  let queries = 0;
  const runtime = networkRuntime(async (host, options) => {
    queries++;
    assert.equal(host, "mail.example.com");
    assert.deepEqual(options, { all: true, verbatim: true });
    return queries === 1 ? [{ address: "2606:4700:4700::1111", family: 6 }, { address: "8.8.8.8", family: 4 }] : [{ address: "127.0.0.1", family: 4 }];
  });
  const target = await runtime.resolveMailNetworkTarget("mail.example.com", 2525);
  assert.deepEqual(target, { hostname: "mail.example.com", address: "8.8.8.8", family: 4, port: 2525 });
  assert.equal(queries, 1);
  await assert.rejects(runtime.resolveMailNetworkTarget("mail.example.com", 2525), { code: "MAIL_BLOCKED_HOST" });
  const mixed = networkRuntime(async () => [{ address: "8.8.8.8", family: 4 }, { address: "::ffff:169.254.169.254", family: 6 }]);
  await assert.rejects(mixed.resolveMailNetworkTarget("mail.example.com", 993), { code: "MAIL_BLOCKED_HOST" });
  const v6 = networkRuntime(async () => [{ address: "2606:4700:4700::1111", family: 6 }]);
  assert.equal((await v6.resolveMailNetworkTarget("mail.example.com", 993)).family, 6);
  assert.equal((await policy.resolveMailNetworkTarget("8.8.8.8", 993)).address, "8.8.8.8");
});

test("DNS failures and bounded DNS timeouts expose no resolver details", async () => {
  const broken = networkRuntime(async () => { throw new Error("PRIVATE_RESOLVER_DETAIL"); });
  await assert.rejects(broken.resolveMailNetworkTarget("mail.example.com", 993), (error: unknown) => {
    assert.ok(error instanceof MailConnectionError);
    assert.equal(error.code, "MAIL_DNS_FAILED");
    assert.doesNotMatch(error.message, /PRIVATE/);
    return true;
  });
  const empty = networkRuntime(async () => []);
  await assert.rejects(empty.resolveMailNetworkTarget("mail.example.com", 993), { code: "MAIL_DNS_FAILED" });
  const hanging = networkRuntime(() => new Promise(() => {}), {
    setTimeout: (callback: () => void, delay: number) => { assert.equal(delay, 10_000); queueMicrotask(callback); return 1; },
    clearTimeout: () => {},
  });
  await assert.rejects(hanging.resolveMailNetworkTarget("mail.example.com", 993), { code: "MAIL_DNS_TIMEOUT" });
});

test("SMTP connects to the pinned IP while validating the original TLS name in every mode", async () => {
  let queries = 0;
  const network = networkRuntime(async () => { queries++; return [{ address: "8.8.8.8", family: 4 }]; });
  const captured: Dict[] = [];
  const smtp = evaluate<{ createUserMailSmtpTransport(config: Dict): Promise<unknown> }>("lib/userMailSmtp.ts", {
    "server-only": {}, "node:net": net, "@/lib/mailNetworkTarget": network,
    nodemailer: { createTransport: (options: Dict) => { captured.push(options); return {}; } },
  });
  for (const secure of [true, false]) {
    await smtp.createUserMailSmtpTransport({ host: "mail.example.com", port: secure ? 465 : 587, secure, auth: { user: "synthetic", pass: "synthetic" } });
    const options = captured.at(-1)!;
    assert.equal(options.host, "8.8.8.8");
    assert.equal(options.requireTLS, !secure);
    assert.equal(options.opportunisticTLS, false);
    assert.deepEqual(options.tls, { rejectUnauthorized: true, minVersion: "TLSv1.2", servername: "mail.example.com" });
  }
  assert.equal(queries, 2);
  await assert.rejects(smtp.createUserMailSmtpTransport({ host: "127.0.0.1", port: 25, secure: false, auth: {} }), MailConnectionError);
  assert.equal(captured.length, 2, "No transport is created for a forbidden target");
});

test("security failures produce actionable fixed messages and stop automatic campaign retries", () => {
  for (const error of [new MailConnectionError("MAIL_BLOCKED_HOST"), Object.assign(new Error("PRIVATE_CERTIFICATE_DETAIL"), { code: "ERR_TLS_CERT_ALTNAME_INVALID" }), Object.assign(new Error("PRIVATE_STARTTLS_DETAIL"), { code: "ETLS" })]) {
    const normalized = normalizeMailDeliveryError(error, "imap");
    assert.equal(normalized.kind, "configuration");
    assert.equal(normalized.accountLevel, true);
    assert.equal(normalized.retryable, false);
    assert.doesNotMatch(normalized.message, /PRIVATE/);
    assert.ok(mailConnectionSecurityMessage(error));
  }
  assert.equal(translateMailConnectionError(new Error("unclassified PRIVATE_DETAIL"), "Échec sûr"), "Échec sûr");
});

test("temporary DNS failures remain retryable without claiming a TLS configuration error", () => {
  for (const code of ["MAIL_DNS_FAILED", "MAIL_DNS_TIMEOUT"] as const) {
    const normalized = normalizeMailDeliveryError(new MailConnectionError(code), "imap");
    assert.equal(normalized.kind, "provider_unavailable");
    assert.equal(normalized.retryable, true);
    assert.equal(normalized.accountLevel, false);
    assert.doesNotMatch(normalized.message, /certificat|TLS|PRIVATE/i);
  }
});
