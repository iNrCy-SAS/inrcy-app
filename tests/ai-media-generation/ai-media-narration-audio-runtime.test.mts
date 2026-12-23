import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import ts from "typescript";
import { GoogleGenAI as InstalledGoogleGenAI } from "@google/genai";

import * as narrationVoices from "../../lib/aiMediaNarrationVoices.ts";
import type { AiMediaPronunciationAlias } from "../../lib/aiMediaPronunciation.ts";

type AudioRequest = {
  accountId: string;
  narration: { script: string; language: string };
  durationSeconds: 8 | 16 | 24;
  narrationVoice: "female" | "male";
  pronunciationAliases?: readonly AiMediaPronunciationAlias[];
  signal?: AbortSignal;
};

type ProviderRequest = {
  automatic_continuation?: false;
  model: string;
  stream?: false;
  input: string | Array<{
    type: "user_input";
    content: Array<{ type: "text"; text: string; annotations: Array<{ type: "speech_metadata"; style: string }> }>;
  }>;
  response_format: { type: "audio"; mime_type?: string };
  generation_config: { speech_config: Array<{ voice: string; language: string }> };
};
type ProviderOptions = {
  body?: Partial<ProviderRequest>;
  timeout?: number;
  fetchOptions?: { signal: AbortSignal };
};

function transcript(request: ProviderRequest) {
  assert.ok(Array.isArray(request.input));
  return request.input[0].content[0].text;
}

function deliveryStyle(request: ProviderRequest) {
  assert.ok(Array.isArray(request.input));
  return request.input[0].content[0].annotations[0].style;
}

type NarrationAudioModule = {
  generateAiMediaNarrationAudio: (args: AudioRequest) => Promise<{
    model: string;
    buffer: Buffer;
    mimeType: string;
    extension: string;
  }>;
};

const source = readFileSync(
  new URL("../../lib/aiMediaNarrationAudio.ts", import.meta.url),
  "utf8",
);
const output = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;

function runtime(options: {
  missingCredentials?: boolean;
  constructorError?: Error;
  providerErrors?: Error[];
  commitError?: Error;
  committedBeforeError?: boolean;
  model?: string;
  installedSdk?: boolean;
  timeoutMs?: string;
} = {}) {
  const events: string[] = [];
  const requests: ProviderRequest[] = [];
  const requestOptions: ProviderOptions[] = [];
  const reservation = { id: "test-reservation", state: "reserved" };
  const providerErrors = [...(options.providerErrors || [])];
  class GoogleGenAI {
    constructor() {
      events.push("construct");
      if (options.constructorError) throw options.constructorError;
    }

    interactions = {
      create: async (request: ProviderRequest, options?: ProviderOptions) => {
        assert.equal(request.automatic_continuation, false, "SDK continuation cannot add hidden supplier calls");
        events.push("generate");
        requests.push({ ...request, ...options?.body });
        requestOptions.push(options || {});
        const error = providerErrors.shift();
        if (error) throw error;
        return {
          output_audio: {
            data: Buffer.from([0, 0, 1, 0]).toString("base64"),
            mime_type: "audio/l16",
            sample_rate: 24_000,
            channels: 1,
          },
        };
      },
    };
  }
  const guard = {
    reserveAiGatewayAccountAttempt: async () => {
      events.push("reserve");
      return reservation;
    },
    commitAiGatewayAccountAttempt: async () => {
      events.push("commit");
      if (options.committedBeforeError) reservation.state = "committed";
      if (options.commitError) throw options.commitError;
      reservation.state = "committed";
    },
    rollbackAiGatewayAccountAttempt: async () => {
      events.push("rollback");
      if (reservation.state === "reserved") reservation.state = "rolled_back";
    },
    recordAiGatewayAccountFailure: async () => {
      events.push("failure");
    },
  };
  const moduleRecord = { exports: {} };
  const localRequire = (specifier: string) => {
    if (specifier === "server-only") return {};
    if (specifier === "@google/genai") return { GoogleGenAI: options.installedSdk ? InstalledGoogleGenAI : GoogleGenAI };
    if (specifier === "@/lib/aiGatewayAccountGuard") return guard;
    if (specifier === "./aiMediaNarrationVoices.ts") return narrationVoices;
    throw new Error(`Unexpected import: ${specifier}`);
  };
  const execute = new Function(
    "module", "exports", "require", "process", "setTimeout", output,
  );
  execute(
    moduleRecord,
    moduleRecord.exports,
    localRequire,
    { env: options.missingCredentials ? {} : {
      GEMINI_API_KEY: "test-key", AI_MEDIA_TTS_MODEL: options.model,
      AI_MEDIA_TTS_TIMEOUT_MS: options.timeoutMs,
    } },
    (callback: () => void) => setTimeout(callback, 0),
  );
  return {
    api: moduleRecord.exports as NarrationAudioModule,
    events,
    requests,
    requestOptions,
    reservation,
  };
}

const request: AudioRequest = {
  accountId: "test-account",
  narration: {
    script: "Votre projet avance avec une méthode claire et concrète.",
    language: "fr",
  },
  durationSeconds: 8,
  narrationVoice: "female",
};

test("une clé TTS absente ne réserve aucun budget", async () => {
  const harness = runtime({ missingCredentials: true });
  await assert.rejects(
    harness.api.generateAiMediaNarrationAudio(request),
    /ai_video_veo_credentials_missing/,
  );
  assert.deepEqual(harness.events, []);
});

test("un client TTS impossible à construire ne réserve aucun budget", async () => {
  const harness = runtime({ constructorError: new Error("invalid_client") });
  await assert.rejects(
    harness.api.generateAiMediaNarrationAudio(request),
    /invalid_client/,
  );
  assert.deepEqual(harness.events, ["construct"]);
});

for (const committedBeforeError of [false, true]) {
  test(`un échec comptable 503 après synthèse ne refacture pas la piste (commit préalable : ${committedBeforeError})`, async () => {
    const harness = runtime({
      commitError: Object.assign(new Error("accounting_unavailable"), { status: 503 }),
      committedBeforeError,
    });
    await assert.rejects(
      harness.api.generateAiMediaNarrationAudio(request),
      /ai_media_narration_failed:.*accounting_unavailable/,
    );
    assert.deepEqual(harness.events, [
      "construct", "reserve", "generate", "commit", "rollback", "failure",
    ]);
    assert.equal(harness.requests.length, 1);
    assert.equal(
      harness.reservation.state,
      committedBeforeError ? "committed" : "rolled_back",
    );
  });
}

test("une erreur fournisseur temporaire conserve sa relance puis son commit", async () => {
  const harness = runtime({
    providerErrors: [Object.assign(new Error("provider_unavailable"), { status: 503 })],
  });
  const audio = await harness.api.generateAiMediaNarrationAudio(request);
  assert.equal(audio.mimeType, "audio/wav");
  assert.deepEqual(harness.events, [
    "construct", "reserve", "generate", "generate", "commit",
  ]);
  assert.equal(harness.reservation.state, "committed");
});

const incompleteAudioMessage = "400 The audio stream could not be completed. Please retry your request, or try your request in unary mode if streaming continues to fail.";

test("the explicit transient Gemini audio 400 retries unary without changing the voice or transcript", async () => {
  const harness = runtime({ providerErrors: [new Error(incompleteAudioMessage)] });
  const audio = await harness.api.generateAiMediaNarrationAudio(request);
  assert.equal(audio.mimeType, "audio/wav");
  assert.equal(harness.requests.length, 2);
  assert.equal(harness.requests[0].stream, false);
  assert.deepEqual(harness.requests[1], harness.requests[0]);
  assert.equal(transcript(harness.requests[1]), request.narration.script);
  assert.deepEqual(harness.events, ["construct", "reserve", "generate", "generate", "commit"]);
});

test("audio-completion retries stop at the existing three-attempt bound and release the reservation", async () => {
  const harness = runtime({ providerErrors: Array.from({ length: 3 }, () => new Error(incompleteAudioMessage)) });
  await assert.rejects(harness.api.generateAiMediaNarrationAudio(request), /ai_media_narration_failed/);
  assert.equal(harness.requests.length, 3);
  assert.equal(harness.reservation.state, "rolled_back");
  assert.equal(harness.events.filter((event) => event === "commit").length, 0);
});

for (const message of ["400 Invalid voice", `400 content_blocked SAFETY ${incompleteAudioMessage}`]) {
  test(`a permanent or policy TTS failure is not retried: ${message.slice(0, 30)}`, async () => {
    const harness = runtime({ providerErrors: [Object.assign(new Error(message), { status: 400 })] });
    await assert.rejects(harness.api.generateAiMediaNarrationAudio(request), /ai_media_narration_failed/);
    assert.equal(harness.requests.length, 1);
    assert.equal(harness.reservation.state, "rolled_back");
  });
}

for (const durationSeconds of [8, 16, 24] as const) {
  test(`le TTS transmet intégralement le script et la durée ${durationSeconds} s`, async () => {
    const harness = runtime();
    const audio = await harness.api.generateAiMediaNarrationAudio({
      ...request,
      durationSeconds,
    });
    assert.equal(harness.requests.length, 1);
    assert.equal(harness.requests[0].model, "gemini-3.8-flash-tts");
    assert.equal(transcript(harness.requests[0]), request.narration.script);
    assert.ok(deliveryStyle(harness.requests[0]).includes(`La vidéo dure ${durationSeconds} secondes`));
    assert.deepEqual(harness.requests[0].response_format, { type: "audio", mime_type: "audio/wav" });
    assert.deepEqual(harness.requests[0].generation_config.speech_config, [
      { voice: "Kore", language: "fr-FR" },
    ]);
    assert.equal(audio.buffer.toString("ascii", 0, 4), "RIFF");
    assert.equal(audio.buffer.readUInt32LE(24), 24_000);
    assert.deepEqual(audio.buffer.subarray(44), Buffer.from([0, 0, 1, 0]));
    assert.equal(harness.reservation.state, "committed");
  });
}

test("the pronunciation guide stays in speech metadata and leaves the verbatim transcript intact", async () => {
  const harness = runtime();
  const script = "  Bonjour, je suis Océane.\n\nVoici iNrCy, à 58 € HT/mois.  ";
  const aliases = Object.freeze([Object.freeze({ spelling: "iNrCy", pronunciation: "inertie" })]);
  const narration = { script, language: "fr" };
  await harness.api.generateAiMediaNarrationAudio({ ...request, narration, pronunciationAliases: aliases });
  assert.equal(harness.requests.length, 1);
  const sent = harness.requests[0];
  assert.ok(deliveryStyle(sent).includes("GUIDE DE PRONONCIATION"));
  assert.ok(deliveryStyle(sent).includes('"iNrCy" se prononce "inertie".'));
  assert.equal(transcript(sent), script);
  assert.equal(narration.script, script);
  assert.deepEqual(aliases, [{ spelling: "iNrCy", pronunciation: "inertie" }]);
  assert.equal(harness.reservation.state, "committed");
});

test("omitted or empty pronunciation aliases keep the existing TTS request unchanged", async () => {
  const ordinary = runtime();
  const empty = runtime();
  await ordinary.api.generateAiMediaNarrationAudio(request);
  await empty.api.generateAiMediaNarrationAudio({ ...request, pronunciationAliases: [] });
  assert.deepEqual(empty.requests[0], ordinary.requests[0]);
  assert.doesNotMatch(deliveryStyle(empty.requests[0]), /GUIDE DE PRONONCIATION/);
});

test("deprecated TTS overrides use stable speech metadata while the supported Lite model stays selected", async () => {
  for (const [model, expected] of [
    ["gemini-3.1-flash-tts-preview", "gemini-3.8-flash-tts"],
    ["gemini-2.5-flash-preview-tts", "gemini-3.8-flash-tts"],
    ["  GEMINI-2.5-PRO-PREVIEW-TTS  ", "gemini-3.8-flash-tts"],
    ["gemini-3.8-flash-lite-tts", "gemini-3.8-flash-lite-tts"],
  ] as const) {
    const harness = runtime({ model });
    const audio = await harness.api.generateAiMediaNarrationAudio(request);
    assert.equal(harness.requests.length, 1);
    assert.equal(harness.requests[0].model, expected);
    assert.equal(audio.model, expected);
    assert.equal(transcript(harness.requests[0]), request.narration.script);
    assert.deepEqual(harness.requests[0].response_format, { type: "audio", mime_type: "audio/wav" });
    assert.equal(harness.reservation.state, "committed");
  }
});

test("an unrelated override keeps its compatible prompt and PCM format", async () => {
  const harness = runtime({ model: "fixture-tts-legacy" });
  await harness.api.generateAiMediaNarrationAudio(request);
  const sent = harness.requests[0];
  assert.equal(sent.model, "fixture-tts-legacy");
  assert.equal(typeof sent.input, "string");
  assert.ok((sent.input as string).endsWith(request.narration.script));
  assert.ok((sent.input as string).includes("INSTRUCTION DE JEU"));
  assert.deepEqual(sent.response_format, { type: "audio" });
});

for (const responseFormat of ["wav", "pcm"] as const) {
  test(`installed SDK sends the v1beta speech metadata contract and normalizes ${responseFormat} without a provider call`, async () => {
    const pcm = Buffer.from([0, 0, 1, 0]);
    const wav = Buffer.alloc(44 + pcm.length);
    wav.write("RIFF", 0); wav.writeUInt32LE(36 + pcm.length, 4); wav.write("WAVE", 8);
    wav.write("fmt ", 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22); wav.writeUInt32LE(24_000, 24);
    wav.writeUInt32LE(48_000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
    wav.write("data", 36); wav.writeUInt32LE(pcm.length, 40); pcm.copy(wav, 44);
    const returnedAudio = responseFormat === "wav" ? wav : pcm;
    const originalFetch = globalThis.fetch;
    const httpRequests: Array<{ url: URL; body: ProviderRequest & { store: boolean } }> = [];
    globalThis.fetch = async (input, init) => {
      const httpRequest = new Request(input, init);
      const url = new URL(httpRequest.url);
      assert.equal(url.origin, "https://generativelanguage.googleapis.com");
      assert.equal(url.pathname, "/v1beta/interactions");
      httpRequests.push({ url, body: await httpRequest.json() });
      return Response.json({
        id: "interaction-test", status: "completed", model: "gemini-3.8-flash-tts",
        created: "2026-12-05T00:00:00Z", updated: "2026-12-05T00:00:00Z",
        steps: [{ type: "model_output", content: [{
          type: "audio", data: returnedAudio.toString("base64"),
          mime_type: responseFormat === "wav" ? "audio/wav" : "audio/l16",
          sample_rate: 24_000, channels: 1,
        }] }],
      });
    };
    try {
      const harness = runtime({ installedSdk: true });
      const script = "  Bonjour, Océane !\nVoici iNrCy.  ";
      const audio = await harness.api.generateAiMediaNarrationAudio({
        ...request, narration: { script, language: "th" },
        pronunciationAliases: [{ spelling: "iNrCy", pronunciation: "inertie" }],
      });
      assert.equal(httpRequests.length, 1);
      const sent = httpRequests[0].body;
      assert.equal(sent.model, "gemini-3.8-flash-tts");
      assert.equal(sent.stream, false);
      assert.equal(sent.store, false);
      assert.equal(transcript(sent), script);
      assert.match(deliveryStyle(sent), /"iNrCy" se prononce "inertie"/);
      assert.deepEqual(sent.generation_config.speech_config, [{ voice: "Kore", language: "th-TH" }]);
      assert.deepEqual(sent.response_format, { type: "audio", mime_type: "audio/wav" });
      assert.equal(audio.mimeType, "audio/wav");
      assert.equal(audio.extension, "wav");
      assert.deepEqual(audio.buffer, wav);
      assert.equal(harness.reservation.state, "committed");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
}

for (const partialAudio of [false, true]) {
  test(`installed SDK stops a continuation response without another synthesis, partial audio ${partialAudio}`, async () => {
    const previousFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      assert.equal(new URL(request.url).pathname, "/v1beta/interactions");
      const body = await request.json();
      assert.equal(body.model, "gemini-3.8-flash-tts");
      assert.equal("automatic_continuation" in body, false, "The SDK strips this client-only flag");
      calls++;
      assert.equal(calls, 1, "No continuation hop or fresh billable synthesis may be dispatched");
      return Response.json({
        id: "fixture-continuation", status: "requires_continuation", model: body.model,
        created: "2026-12-06T00:00:00Z", updated: "2026-12-06T00:00:00Z",
        continuation_token: "synthetic-continuation-token",
        steps: partialAudio ? [{ type: "model_output", content: [{
          type: "audio", data: Buffer.from([0, 0, 1, 0]).toString("base64"),
          mime_type: "audio/l16", sample_rate: 24_000, channels: 1,
        }] }] : [],
      });
    };
    try {
      const harness = runtime({ installedSdk: true });
      await assert.rejects(harness.api.generateAiMediaNarrationAudio(request), /narration_incomplete/);
      assert.equal(calls, 1);
      assert.equal(harness.events.filter(event => event === "reserve").length, 1);
      assert.equal(harness.events.includes("commit"), false, "An incomplete track is never accepted as a completed result");
    } finally { globalThis.fetch = previousFetch; }
  });
}

test("TTS keeps its 45s default and 90s maximum while creating a fresh signal for every attempt", async () => {
  for (const [configured, expected] of [[undefined, 45_000], ["120000", 90_000], ["-1", 45_000]] as const) {
    const harness = runtime({ timeoutMs: configured });
    await harness.api.generateAiMediaNarrationAudio(request);
    assert.equal(harness.requestOptions[0].timeout, expected);
    assert.ok(harness.requestOptions[0].fetchOptions?.signal instanceof AbortSignal);
  }
  const harness = runtime({ providerErrors: [
    Object.assign(new Error("provider_unavailable"), { status: 503 }),
    Object.assign(new Error("provider_unavailable"), { status: 503 }),
  ] });
  await harness.api.generateAiMediaNarrationAudio(request);
  const signals = harness.requestOptions.map(options => options.fetchOptions?.signal);
  assert.equal(new Set(signals).size, 3);
  assert.equal(harness.events.filter(event => event === "commit").length, 1);
  assert.equal(harness.reservation.state, "committed");
});

for (const withCallerSignal of [false, true]) {
  test(`installed SDK enforces a TTS deadline on stalled fetch with caller signal ${withCallerSignal}`, async () => {
    const originalFetch = globalThis.fetch;
    const caller = new AbortController();
    let requests = 0;
    let wireSignal: AbortSignal | undefined;
    globalThis.fetch = async (input, init) => {
      const httpRequest = new Request(input, init);
      assert.equal(new URL(httpRequest.url).origin, "https://generativelanguage.googleapis.com");
      requests++;
      wireSignal = httpRequest.signal;
      return new Promise<Response>((_resolve, reject) => {
        if (httpRequest.signal.aborted) { reject(httpRequest.signal.reason); return; }
        httpRequest.signal.addEventListener("abort", () => reject(httpRequest.signal.reason), { once: true });
      });
    };
    // Native AbortSignal.timeout is unref'ed; this timer only keeps the offline
    // test alive until its short deadline fires and is always cleared.
    const keepAlive = setTimeout(() => undefined, 2_000);
    try {
      const harness = runtime({ installedSdk: true, timeoutMs: "20" });
      await assert.rejects(harness.api.generateAiMediaNarrationAudio({
        ...request, ...(withCallerSignal ? { signal: caller.signal } : {}),
      }), /ai_media_narration_failed:.*timed out/i);
      assert.equal(requests, 1, "a synthesis deadline must not create another potentially paid request");
      assert.equal(wireSignal?.aborted, true);
      assert.equal(wireSignal?.reason?.name, "TimeoutError");
      assert.equal(caller.signal.aborted, false, "the per-attempt timer must not abort the caller");
      assert.equal(harness.reservation.state, "rolled_back");
      assert.deepEqual(harness.events, ["reserve", "rollback", "failure"]);
    } finally { clearTimeout(keepAlive); globalThis.fetch = originalFetch; }
  });
}

test("installed SDK preserves immediate caller cancellation independently from the TTS deadline", async () => {
  const originalFetch = globalThis.fetch;
  const caller = new AbortController();
  const cancellation = new Error("synthetic user cancellation");
  let requests = 0;
  let wireSignal: AbortSignal | undefined;
  globalThis.fetch = async (input, init) => {
    const httpRequest = new Request(input, init);
    assert.equal(new URL(httpRequest.url).origin, "https://generativelanguage.googleapis.com");
    requests++;
    wireSignal = httpRequest.signal;
    return new Promise<Response>((_resolve, reject) => {
      httpRequest.signal.addEventListener("abort", () => reject(httpRequest.signal.reason), { once: true });
      queueMicrotask(() => caller.abort(cancellation));
    });
  };
  try {
    const harness = runtime({ installedSdk: true, timeoutMs: "2000" });
    await assert.rejects(harness.api.generateAiMediaNarrationAudio({ ...request, signal: caller.signal }), error => error === cancellation);
    assert.equal(requests, 1);
    assert.equal(wireSignal?.aborted, true);
    assert.equal(wireSignal?.reason, cancellation);
    assert.equal(harness.reservation.state, "rolled_back");
    assert.deepEqual(harness.events, ["reserve", "rollback"]);
  } finally { globalThis.fetch = originalFetch; }
});
