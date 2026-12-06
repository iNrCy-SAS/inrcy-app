import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import { PassThrough, Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { gzipSync } from "node:zlib";
import test from "node:test";
import ts from "typescript";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

type Row = Record<string, unknown>;
type Address = { address: string; family: number };
type Hop = { status?: number; location?: string; encoding?: string; body?: Buffer; open?: boolean };
function fixture(options: {
  dns?: (hostname: string, count: number) => Address[] | Promise<Address[]>;
  hops?: Hop[];
} = {}) {
  const dns: string[] = [];
  const requests: (Row & { transport: string })[] = [];
  const responses: PassThrough[] = [];
  const transport = (protocol: string) => (requestOptions: Row, callback: (response: PassThrough) => void) => {
    requests.push({ ...requestOptions, transport: protocol });
    assert.ok(isIP(String(requestOptions.hostname)), "The transport receives only the validated numeric IP and cannot resolve the host again");
    const request = new EventEmitter() as EventEmitter & { end(): void };
    let activeResponse: PassThrough | undefined;
    const signal = requestOptions.signal as AbortSignal;
    const abort = () => { request.emit("error", signal.reason); activeResponse?.destroy(signal.reason); };
    signal.addEventListener("abort", abort, { once: true });
    request.end = () => queueMicrotask(() => {
      const hop = options.hops?.[responses.length] || {};
      const response = Object.assign(new PassThrough(), {
        statusCode: hop.status || 200,
        headers: {
          "content-type": "video/mp4",
          ...(hop.location ? { location: hop.location } : {}),
          ...(hop.encoding ? { "content-encoding": hop.encoding } : {}),
        },
      });
      activeResponse = response;
      response.once("close", () => signal.removeEventListener("abort", abort));
      responses.push(response); callback(response);
      if (hop.open) response.write(hop.body || Buffer.from("synthetic-video"));
      else response.end(hop.body || Buffer.from("synthetic-video"));
    });
    return request;
  };
  const load = runtimeModules({
    "node:dns/promises": { lookup: async (hostname: string, lookupOptions: Row) => {
      assert.deepEqual(lookupOptions, { all: true, verbatim: true });
      dns.push(hostname);
      return options.dns?.(hostname, dns.length) || [{ address: "8.8.8.8", family: 4 }];
    } },
    "node:http": { request: transport("http:") },
    "node:https": { request: transport("https:") },
  });
  const { fetchPublicMediaResponse } = load<typeof import("../../lib/publicMediaDownload.ts")>("lib/publicMediaDownload.ts");
  return { fetchPublicMediaResponse, dns, requests, responses };
}

test("a legitimate external HTTPS video streams through the pinned IP with its original Host, SNI and query", async () => {
  const h = fixture(); const response = await h.fetchPublicMediaResponse("https://cdn.example.com:8443/video.mp4?signature=synthetic#ignored");
  assert.equal(await response.text(), "synthetic-video");
  assert.deepEqual(h.dns, ["cdn.example.com"]); assert.equal(h.requests.length, 1);
  const request = h.requests[0];
  assert.equal(request.hostname, "8.8.8.8"); assert.equal(request.port, 8443);
  assert.equal(request.servername, "cdn.example.com"); assert.equal(request.rejectUnauthorized, true);
  assert.equal(request.path, "/video.mp4?signature=synthetic"); assert.equal(request.agent, false);
  assert.deepEqual(request.headers, { Host: "cdn.example.com:8443", Accept: "*/*", "Accept-Encoding": "identity" });
  assert.equal(request.transport, "https:"); assert.ok(request.signal instanceof AbortSignal);
});

test("legitimate HTTP and IPv6-only public media remain supported", async () => {
  for (const url of ["http://cdn.example.com/video.mp4", "https://[2606:4700:4700::1111]/video.mp4"]) {
    const h = fixture({ dns: () => [{ address: "2606:4700:4700::1111", family: 6 }] });
    assert.equal(await (await h.fetchPublicMediaResponse(url)).text(), "synthetic-video");
    assert.equal(h.requests[0].hostname, "2606:4700:4700::1111");
    assert.equal(h.requests[0].transport, new URL(url).protocol);
  }
});

test("local private reserved encoded and credential-bearing URLs are refused before a transport exists", async () => {
  for (const url of ["file:///video.mp4", "ftp://cdn.example.com/video", "https://user:pass@cdn.example.com/video",
    "http://localhost/video", "http://service.local/video", "http://127.0.0.1/video", "http://127.1/video",
    "http://2130706433/video", "http://0x7f000001/video", "http://10.1.2.3/video", "http://169.254.169.254/video",
    "http://100.64.0.1/video", "http://192.168.1.1/video", "http://[::1]/video", "http://[::ffff:7f00:1]/video",
    "http://[fc00::1]/video", "http://[fe80::1]/video", "http://[64:ff9b::a00:1]/video"]) {
    const h = fixture(); await assert.rejects(h.fetchPublicMediaResponse(url), /video_source_url_untrusted/, url);
    assert.equal(h.requests.length, 0, url);
  }
});

test("every DNS answer is validated, including a private AAAA hidden behind a public A record", async () => {
  for (const addresses of [[{ address: "10.1.2.3", family: 4 }],
    [{ address: "8.8.8.8", family: 4 }, { address: "::ffff:169.254.169.254", family: 6 }]]) {
    const h = fixture({ dns: () => addresses });
    await assert.rejects(h.fetchPublicMediaResponse("https://cdn.example.com/video"), /video_source_url_untrusted/);
    assert.equal(h.requests.length, 0);
  }
});

test("valid relative and cross-host redirects are resolved and pinned again on every hop", async () => {
  const h = fixture({ hops: [{ status: 302, location: "/next.mp4" }, { status: 307, location: "https://media.example.org/final.mp4" }, {}] });
  assert.equal(await (await h.fetchPublicMediaResponse("https://cdn.example.com/video.mp4")).text(), "synthetic-video");
  assert.deepEqual(h.dns, ["cdn.example.com", "cdn.example.com", "media.example.org"]);
  assert.deepEqual(h.requests.map(request => request.path), ["/video.mp4", "/next.mp4", "/final.mp4"]);
  assert.deepEqual(h.requests.map(request => request.servername), h.dns);
  assert.ok(h.requests.every(request => request.signal === h.requests[0].signal), "One deadline covers every redirect and its response stream");
  assert.ok(h.responses[0].destroyed && h.responses[1].destroyed);
});

test("a redirect cannot reach a local URL, an unsafe scheme or a hostname resolving to a private address", async () => {
  for (const location of ["http://169.254.169.254/latest/meta-data", "http://[::1]/", "file:///video", "https://user:pass@cdn.example.com/video", "https://internal.example.com/video"]) {
    const h = fixture({ hops: [{ status: 302, location }], dns: hostname => [{ address: hostname === "internal.example.com" ? "192.168.1.1" : "8.8.8.8", family: 4 }] });
    await assert.rejects(h.fetchPublicMediaResponse("https://cdn.example.com/video"), /video_source_url_untrusted/);
    assert.equal(h.requests.length, 1, "Only the safe initial HTTP request is made");
    assert.equal(h.responses[0].destroyed, true);
  }
});

test("DNS rebinding cannot change the connected IP, and a later redirect with changed DNS is rejected", async () => {
  const direct = fixture({ dns: (_hostname, count) => [{ address: count === 1 ? "8.8.8.8" : "127.0.0.1", family: 4 }] });
  await (await direct.fetchPublicMediaResponse("https://cdn.example.com/video")).body?.cancel();
  assert.equal(direct.dns.length, 1); assert.equal(direct.requests[0].hostname, "8.8.8.8");
  const redirect = fixture({ hops: [{ status: 302, location: "/same-host" }], dns: (_hostname, count) => [{ address: count === 1 ? "8.8.8.8" : "127.0.0.1", family: 4 }] });
  await assert.rejects(redirect.fetchPublicMediaResponse("https://cdn.example.com/video"), /video_source_url_untrusted/);
  assert.equal(redirect.dns.length, 2); assert.equal(redirect.requests.length, 1);
});

test("redirect loops and DNS failures fail closed without contacting an unvalidated host", async () => {
  const loop = fixture({ hops: Array.from({ length: 6 }, () => ({ status: 302, location: "/loop" })) });
  await assert.rejects(loop.fetchPublicMediaResponse("https://cdn.example.com/video"), /video_source_redirect_untrusted/);
  assert.equal(loop.requests.length, 6); assert.ok(loop.responses.every(response => response.destroyed));
  const empty = fixture({ dns: () => [] });
  await assert.rejects(empty.fetchPublicMediaResponse("https://cdn.example.com/video"), /video_source_dns_unavailable/);
  assert.equal(empty.requests.length, 0);
});

test("compressed external media is decoded as a stream and response cancellation closes its socket", async () => {
  const h = fixture({ hops: [{ encoding: "gzip", body: gzipSync("synthetic-mp4") }] });
  const response = await h.fetchPublicMediaResponse("https://cdn.example.com/video");
  assert.equal(response.headers.get("content-encoding"), null); assert.equal(await response.text(), "synthetic-mp4");
  const cancelled = fixture(); const pending = await cancelled.fetchPublicMediaResponse("https://cdn.example.com/video");
  await pending.body?.cancel(); assert.equal(cancelled.responses[0].destroyed, true);
});

test("the actual video downloader enforces the streamed byte limit without Content-Length and closes both streams", async () => {
  const file = readFileSync("lib/boosterVideoVariantServer.ts", "utf8");
  const ast = ts.createSourceFile("video.ts", file, ts.ScriptTarget.Latest, true);
  const found = ast.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "downloadSourceVideoToFile");
  assert.ok(found);
  const code = ts.transpileModule(`${found.getText(ast)};return downloadSourceVideoToFile;`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const h = fixture({ hops: [{ encoding: "gzip", body: gzipSync("oversized-decoded-video") }] });
  const sink = new PassThrough();
  const ports = {
    resolveSourceDownloadUrl: async () => ({ downloadUrl: "https://cdn.example.com/video" }),
    fetchPublicMediaResponse: h.fetchPublicMediaResponse, INR_MEDIA_VIDEO_SOURCE_MAX_BYTES: 5,
    Transform, Readable, pipeline, createWriteStream: () => sink,
  };
  const download = new Function(...Object.keys(ports), code)(...Object.values(ports));
  await assert.rejects(download({ size: 0 }, "/never-written-test.mp4"), /Vidéo source trop lourde/);
  assert.equal(sink.destroyed, true); assert.equal(h.responses[0].destroyed, true);
});

test("the shared abort deadline interrupts DNS before any connection and remains active during body streaming", async () => {
  let releaseDns!: (addresses: Address[]) => void;
  const dnsController = new AbortController();
  const waiting = fixture({ dns: () => new Promise(resolve => { releaseDns = resolve; }) });
  const resolving = waiting.fetchPublicMediaResponse("https://cdn.example.com/video", { signal: dnsController.signal });
  await new Promise(resolve => setImmediate(resolve));
  dnsController.abort(new Error("synthetic global deadline"));
  await assert.rejects(resolving, /synthetic global deadline/);
  releaseDns([{ address: "8.8.8.8", family: 4 }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(waiting.requests.length, 0);

  const bodyController = new AbortController();
  const streaming = fixture({ hops: [{ open: true }] });
  const response = await streaming.fetchPublicMediaResponse("https://cdn.example.com/video", { signal: bodyController.signal });
  const body = response.text();
  bodyController.abort(new Error("synthetic body deadline"));
  await assert.rejects(body, /synthetic body deadline/);
  assert.equal(streaming.responses[0].destroyed, true);
});
