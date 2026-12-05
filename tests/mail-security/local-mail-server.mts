import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import net from "node:net";
import tls from "node:tls";

export const certificateAuthority = readFileSync(new URL("./fixtures/ca.pem", import.meta.url));
const key = readFileSync(new URL("./fixtures/server-key.pem", import.meta.url));
const certificate = readFileSync(new URL("./fixtures/server.pem", import.meta.url));
const selfSigned = readFileSync(new URL("./fixtures/self-signed.pem", import.meta.url));

/** These servers accept only synthetic credentials and listen exclusively on loopback. */
export async function localMailServer(protocol: "smtp" | "imap", mode: "tls" | "starttls" | "plaintext", invalidCertificate = false) {
  const credentials: Array<{ encrypted: boolean; command: string }> = [];
  const commands: string[] = [];
  const messages: string[] = [];
  const servernames: string[] = [];
  const connections = new Set<net.Socket>();
  const context = tls.createSecureContext({ key, cert: invalidCertificate ? selfSigned : certificate });
  let connectionCount = 0;

  function communicate(socket: net.Socket | tls.TLSSocket, encrypted: boolean, greeting = true) {
    let buffer = "";
    let data: string[] | null = null;
    let authTag = "";
    if (encrypted && "servername" in socket && typeof socket.servername === "string") servernames.push(socket.servername);
    const capabilities = `IMAP4rev1 AUTH=PLAIN SASL-IR${!encrypted && mode === "starttls" ? " STARTTLS" : ""}`;
    if (greeting) socket.write(protocol === "smtp" ? "220 fixture ESMTP\r\n" : `* OK [CAPABILITY ${capabilities}] fixture\r\n`);
    const upgrade = () => {
      socket.removeListener("data", onData);
      const secured = new tls.TLSSocket(socket, { isServer: true, secureContext: context });
      secured.on("error", () => {});
      secured.once("secure", () => communicate(secured, true, false));
    };
    function onLine(line: string) {
      commands.push(line);
      if (protocol === "smtp") {
        if (data) {
          if (line === ".") { messages.push(data.join("\r\n")); data = null; socket.write("250 2.0.0 accepted locally\r\n"); }
          else data.push(line);
          return;
        }
        const command = line.split(" ")[0].toUpperCase();
        if (command === "EHLO" || command === "HELO") socket.write(`250-fixture\r\n${!encrypted && mode === "starttls" ? "250-STARTTLS\r\n" : ""}250-AUTH PLAIN LOGIN\r\n250 SIZE 1048576\r\n`);
        else if (command === "STARTTLS") {
          if (mode === "plaintext") socket.write("502 5.5.1 STARTTLS unavailable\r\n");
          else { socket.write("220 2.0.0 upgrade\r\n", upgrade); }
        } else if (command === "AUTH") { credentials.push({ encrypted, command }); socket.write("235 2.7.0 authenticated locally\r\n"); }
        else if (command === "MAIL" || command === "RCPT" || command === "RSET") socket.write("250 2.1.0 ok\r\n");
        else if (command === "DATA") { data = []; socket.write("354 End with dot\r\n"); }
        else if (command === "QUIT") socket.end("221 2.0.0 bye\r\n");
        else socket.write("500 5.5.1 unsupported\r\n");
        return;
      }

      if (authTag) { credentials.push({ encrypted, command: "AUTHENTICATE" }); socket.write(`${authTag} OK authenticated locally\r\n`); authTag = ""; return; }
      const [tag, rawCommand, ...args] = line.split(" ");
      const command = (rawCommand || "").toUpperCase();
      if (command === "CAPABILITY") socket.write(`* CAPABILITY ${capabilities}\r\n${tag} OK capabilities\r\n`);
      else if (command === "STARTTLS") {
        if (mode === "plaintext") socket.write(`${tag} NO STARTTLS unavailable\r\n`);
        else socket.write(`${tag} OK upgrade\r\n`, upgrade);
      } else if (command === "AUTHENTICATE") {
        if (args.length > 1) { credentials.push({ encrypted, command }); socket.write(`${tag} OK authenticated locally\r\n`); }
        else { authTag = tag; socket.write("+ \r\n"); }
      } else if (command === "LOGIN") { credentials.push({ encrypted, command }); socket.write(`${tag} OK authenticated locally\r\n`); }
      else if (command === "LIST" || command === "LSUB") socket.write(`* LIST (\\HasNoChildren) "/" "INBOX"\r\n${tag} OK list\r\n`);
      else if (command === "SELECT" || command === "EXAMINE") socket.write(`* FLAGS (\\Seen)\r\n* 0 EXISTS\r\n* OK [UIDVALIDITY 1] valid\r\n* OK [UIDNEXT 1] next\r\n${tag} OK [READ-WRITE] selected\r\n`);
      else if (command === "STATUS") socket.write(`* STATUS "INBOX" (MESSAGES 0 UIDNEXT 1 UIDVALIDITY 1 UNSEEN 0)\r\n${tag} OK status\r\n`);
      else if (command === "LOGOUT") socket.end(`* BYE fixture\r\n${tag} OK logout\r\n`);
      else socket.write(`${tag} OK done\r\n`);
    }
    function onData(chunk: Buffer) {
      buffer += chunk.toString("utf8");
      let end: number;
      while ((end = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        onLine(line);
      }
    }
    socket.on("data", onData);
    socket.on("error", () => {});
  }

  const server = mode === "tls"
    ? tls.createServer({ key, cert: invalidCertificate ? selfSigned : certificate }, socket => communicate(socket, true))
    : net.createServer(socket => communicate(socket, false));
  server.on("tlsClientError", () => {});
  server.on("connection", socket => {
    connectionCount++;
    connections.add(socket);
    socket.once("close", () => connections.delete(socket));
  });
  // Named pipes keep synthetic direct TLS outside antivirus TCP interception.
  // STARTTLS exercises real loopback TCP; certificate verification stays strict in both.
  const pipe = mode === "tls" && process.platform === "win32" ? `\\\\.\\pipe\\inrcy-mail-fixture-${randomUUID()}` : undefined;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    const ready = () => { server.removeListener("error", reject); resolve(); };
    if (pipe) server.listen(pipe, ready);
    else server.listen(0, "127.0.0.1", ready);
  });
  const port = pipe ? (protocol === "smtp" ? 465 : 993) : (server.address() as net.AddressInfo).port;
  return {
    port, pipe, credentials, commands, messages, servernames,
    get connectionCount() { return connectionCount; },
    async close() {
      for (const socket of connections) socket.destroy();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    },
  };
}
