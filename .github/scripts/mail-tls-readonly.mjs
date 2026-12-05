/** Diagnostic branch only. Never authenticate to mail servers or deliver messages.
 * SMTPConnection.connect() performs greeting/EHLO/STARTTLS; login() is a separate API
 * in the installed, pinned Nodemailer 10.1.7 source. Both login() and send() are blocked below.
 */
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import tls from "node:tls";
import * as dns from "node:dns/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const output = path.join(root, "mail-tls-summary.json");
const safeCodes = new Set([
  "MAIL_INVALID_HOST", "MAIL_BLOCKED_HOST", "MAIL_INVALID_PORT", "MAIL_DNS_FAILED", "MAIL_DNS_TIMEOUT",
  "CERT_HAS_EXPIRED", "CERT_NOT_YET_VALID", "DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "ERR_TLS_CERT_ALTNAME_INVALID",
  "TLS_NOT_AVAILABLE", "ETLS", "ETIMEDOUT", "ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH",
  "ESOCKET", "ECONNECTION", "EDNS", "CONNECT_TIMEOUT", "GREETING_TIMEOUT",
]);
class AuditError extends Error {
  constructor(code) { super(code); this.code = code; }
}
const safeFailureCode = error => {
  if (error instanceof AuditError) return error.code;
  const code = error?.originalCode || error?.code;
  return safeCodes.has(code) ? code : "TLS_OR_NETWORK_FAILURE";
};
const baseSummary = () => ({
  schemaVersion: 1, checkedAt: new Date().toISOString(), environment: "github-actions-linux",
  outcome: "failed", uniqueEndpoints: 0,
  authenticationCommands: 0, messageDeliveryCommands: 0, mailboxAccessCommands: 0,
  certificateVerification: "strict", minimumTlsVersion: "TLSv1.2",
  destinationPolicy: "production public-IP validation and pinned connection address",
  hostnamesOrCredentialsIncluded: false,
});

/** Public shared-provider endpoints only. No account data, keys or network API are read. */
function loadTargets() {
  if (process.platform !== "linux" || process.env.GITHUB_ACTIONS !== "true" || process.env.CI !== "true") {
    throw new AuditError("REQUIRES_GITHUB_ACTIONS_LINUX");
  }
  let rows;
  try {
    const data = fs.readFileSync(path.join(root, ".github/scripts/mail-tls-targets.json"));
    if (data.byteLength > 8_192) throw new Error("Size limit");
    const configuration = JSON.parse(data.toString("utf8"));
    if (!configuration || typeof configuration !== "object" || Array.isArray(configuration)
      || Object.keys(configuration).length !== 2 || typeof configuration.purpose !== "string"
      || !Object.hasOwn(configuration, "endpoints")) throw new Error("Invalid configuration schema");
    rows = configuration.endpoints;
  } catch { throw new AuditError("TARGETS_FILE_INVALID"); }
  if (!Array.isArray(rows) || !rows.length || rows.length > 10) throw new AuditError("ENDPOINT_LIMIT_INVALID");
  const fields = ["protocol", "host", "port", "secure"];
  for (const row of rows) {
    if (!row || typeof row !== "object" || Object.keys(row).length !== fields.length
      || fields.some(field => !Object.hasOwn(row, field))
      || !["imap", "smtp"].includes(row.protocol) || typeof row.host !== "string" || typeof row.secure !== "boolean"
      || !Number.isInteger(row.port) || row.port < 1 || row.port > 65_535) throw new AuditError("ENDPOINT_METADATA_INVALID");
  }
  return rows;
}

function productionNetworkPolicy() {
  const require = createRequire(path.join(root, "package.json"));
  const ts = require("typescript");
  const evaluate = (filename, modules = {}) => {
    const code = ts.transpileModule(fs.readFileSync(path.join(root, filename), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const exports = {};
    new Function("exports", "require", code)(exports, name => {
      if (!Object.hasOwn(modules, name)) throw new AuditError("UNEXPECTED_POLICY_DEPENDENCY");
      return modules[name];
    });
    return exports;
  };
  const errors = evaluate("lib/mailConnectionErrors.ts");
  return {
    network: evaluate("lib/mailNetworkTarget.ts", { "server-only": {}, "node:net": net, "node:dns/promises": dns, "@/lib/mailConnectionErrors": errors }),
    SMTPConnection: (() => { const smtpLibrary = require("nodemailer/lib/smtp-connection"); return smtpLibrary.default || smtpLibrary; })(),
  };
}

const tlsOptions = target => ({ rejectUnauthorized: true, minVersion: "TLSv1.2", ...(net.isIP(target.hostname) ? {} : { servername: target.hostname }) });
const tlsFacts = socket => ({
  authorized: socket?.authorized === true,
  tlsVersion: socket?.getProtocol?.() || null,
  cipher: socket?.getCipher?.()?.standardName || socket?.getCipher?.()?.name || null,
});

function smtpProbe(endpoint, target, SMTPConnection, timeoutMs) {
  const commands = [];
  const connection = new SMTPConnection({
    host: target.address, port: target.port, secure: endpoint.secure,
    ...(!net.isIP(target.hostname) ? { servername: target.hostname } : {}),
    tls: tlsOptions(target), requireTLS: !endpoint.secure, opportunisticTLS: false,
    name: "inrcy-tls-probe.invalid", logger: false, debug: false,
    connectionTimeout: timeoutMs, greetingTimeout: Math.min(timeoutMs, 10_000), socketTimeout: timeoutMs,
  });
  return new Promise(resolve => {
    let completed = false, verified, quitTimer;
    const deadline = setTimeout(() => finish({ ok: false, code: "PROBE_TIMEOUT" }), timeoutMs);
    const finish = result => {
      if (completed) return;
      completed = true; clearTimeout(deadline); clearTimeout(quitTimer);
      connection.close();
      resolve({ ...result, commands });
    };
    const originalSendCommand = connection._sendCommand.bind(connection);
    connection._sendCommand = command => {
      const verb = String(command).trim().split(/\s/)[0].toUpperCase();
      if (!["EHLO", "HELO", "STARTTLS", "QUIT"].includes(verb)) return finish({ ok: false, code: "FORBIDDEN_COMMAND_BLOCKED" });
      commands.push(verb); return originalSendCommand(command);
    };
    connection.login = () => finish({ ok: false, code: "AUTHENTICATION_BLOCKED" });
    connection.send = () => finish({ ok: false, code: "DELIVERY_BLOCKED" });
    connection.on("error", error => finish({ ok: false, code: safeFailureCode(error) }));
    connection.on("end", () => { if (verified) finish(verified); });
    connection.connect(error => {
      if (error) return finish({ ok: false, code: safeFailureCode(error) });
      const facts = tlsFacts(connection._socket);
      verified = { ok: facts.authorized, ...facts };
      connection.quit(); quitTimer = setTimeout(() => finish(verified), 500);
    });
  });
}

function imapProbe(endpoint, target, timeoutMs) {
  const commands = [];
  return new Promise(resolve => {
    let socket, stage = "greeting", buffer = "", capabilities = "", inspectedBytes = 0, completed = false;
    const deadline = setTimeout(() => finish({ ok: false, code: "PROBE_TIMEOUT" }), timeoutMs);
    const finish = result => {
      if (completed) return;
      completed = true; clearTimeout(deadline); socket?.destroy(); resolve({ ...result, commands });
    };
    const onError = error => finish({ ok: false, code: safeFailureCode(error) });
    const onSecure = () => { const facts = tlsFacts(socket); finish({ ok: facts.authorized, ...facts }); };
    const send = command => {
      if (!["P001 CAPABILITY", "P002 STARTTLS"].includes(command)) return finish({ ok: false, code: "FORBIDDEN_COMMAND_BLOCKED" });
      commands.push(command.split(" ")[1]); socket.write(`${command}\r\n`);
    };
    const onData = chunk => {
      inspectedBytes += chunk.byteLength;
      if (inspectedBytes > 16_384) return finish({ ok: false, code: "GREETING_TOO_LARGE" });
      buffer += chunk.toString("utf8");
      if (buffer.length > 16_384) return finish({ ok: false, code: "GREETING_TOO_LARGE" });
      let end;
      while ((end = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 2);
        if (stage === "greeting") {
          if (!/^\* (?:OK|PREAUTH)\b/i.test(line)) return finish({ ok: false, code: "IMAP_GREETING_REJECTED" });
          stage = "capability"; send("P001 CAPABILITY");
        } else if (stage === "capability") {
          if (/^\* CAPABILITY /i.test(line)) capabilities += line;
          if (/^P001 /i.test(line)) {
            if (!/^P001 OK\b/i.test(line) || !/\bSTARTTLS\b/i.test(capabilities)) return finish({ ok: false, code: "TLS_NOT_AVAILABLE" });
            stage = "starttls"; send("P002 STARTTLS");
          }
        } else if (stage === "starttls" && /^P002 /i.test(line)) {
          if (!/^P002 OK\b/i.test(line)) return finish({ ok: false, code: "TLS_NOT_AVAILABLE" });
          if (buffer.length) return finish({ ok: false, code: "UNEXPECTED_CLEAR_TEXT" });
          stage = "tls"; socket.removeListener("data", onData);
          socket = tls.connect({ socket, ...tlsOptions(target) }, onSecure); socket.on("error", onError); return;
        }
      }
    };
    if (endpoint.secure) socket = tls.connect({ host: target.address, port: target.port, ...tlsOptions(target) }, onSecure);
    else { socket = net.connect({ host: target.address, port: target.port }); socket.on("data", onData); }
    socket.on("error", onError);
  });
}

async function run() {
  const rows = loadTargets();
  const { network, SMTPConnection } = productionNetworkPolicy();
  const endpoints = new Map();
  for (const row of rows) endpoints.set(`${row.protocol}|${row.host}|${row.port}|${row.secure}`, row);
  const results = [];
  const deadlineAt = Date.now() + 150_000;
  for (const endpoint of endpoints.values()) {
    if (Date.now() >= deadlineAt) { results.push({ protocol: endpoint.protocol, ok: false, code: "AUDIT_TIME_BUDGET_EXHAUSTED", commands: [] }); continue; }
    try {
      const target = await network.resolveMailNetworkTarget(endpoint.host, endpoint.port);
      const remaining = deadlineAt - Date.now();
      if (remaining <= 0) throw new AuditError("AUDIT_TIME_BUDGET_EXHAUSTED");
      const timeout = Math.min(15_000, remaining);
      const result = await (endpoint.protocol === "smtp" ? smtpProbe(endpoint, target, SMTPConnection, timeout) : imapProbe(endpoint, target, timeout));
      results.push({ protocol: endpoint.protocol, ...result });
    } catch (error) { results.push({ protocol: endpoint.protocol, ok: false, code: safeFailureCode(error), commands: [] }); }
  }
  const counts = Object.fromEntries(["imap", "smtp"].map(protocol => [protocol, {
    endpoints: results.filter(result => result.protocol === protocol).length,
    tlsVerified: results.filter(result => result.protocol === protocol && result.ok).length,
    failed: results.filter(result => result.protocol === protocol && !result.ok).length,
  }]));
  // Only aggregated, fixed categories leave this process. No endpoint or certificate identity is written.
  const summary = {
    ...baseSummary(), outcome: results.every(result => result.ok) ? "passed" : "failed",
    configuredEndpoints: rows.length, uniqueEndpoints: endpoints.size, counts,
    tlsVersions: [...new Set(results.filter(result => result.ok).map(result => result.tlsVersion))].filter(Boolean),
    ciphers: [...new Set(results.filter(result => result.ok).map(result => result.cipher))].filter(Boolean),
    failureCategories: Object.fromEntries([...new Set(results.filter(result => !result.ok).map(result => result.code || "TLS_NOT_VERIFIED"))].map(code => [code, results.filter(result => !result.ok && (result.code || "TLS_NOT_VERIFIED") === code).length])),
  };
  return summary;
}

let summary;
try { summary = await run(); }
catch (error) { summary = { ...baseSummary(), fatalCategory: safeFailureCode(error) }; }
fs.writeFileSync(output, `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary));
if (summary.outcome !== "passed") process.exitCode = 1;
