import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import * as dashboardEdition from "../../lib/dashboardEdition.ts";

type Row = Record<string, unknown>;
type GatewayRequest = { url: string; model: string; body: { model: string; reasoning?: { effort: string }; max_output_tokens: number; input: Array<{ content: Row[] }>; text?: { format?: { schema?: { properties?: { versions?: { properties?: Row } } } } } }; attempt: number; timeoutMs: number; deadlineAt: number };
type HttpPlan = { durationMs: number; value?: unknown; envelope?: Row; error?: Error; status?: number; acceptedBeforeTimeout?: boolean };
type HttpOptions = { body: string; retries: number; timeoutMs: number; deadlineAt: number; bufferResponseBody?: boolean; onAttempt?: (attempt: number) => Promise<void>; onAttemptSettled?: (result: { attempt: number; dispatched?: boolean; error?: Error; response?: Response; willRetry: boolean }) => Promise<void> };
const root = path.resolve(import.meta.dirname, "../..");
const nativeRequire = createRequire(import.meta.url);

// Run the real prompt, generation client, fallback chain, output validation and
// operation budget. Only HTTP and the Redis/accounting boundary are replaced.
function runtime(options: {
  publication?: boolean;
  gateway?: boolean;
  direct?: boolean;
  env?: Record<string, string>;
  fixtures?: Record<string, Row>;
  http?: (request: GatewayRequest, index: number) => HttpPlan;
} = {}) {
  const publication = options.publication === true;
  let now = Date.parse("2026-10-30T12:00:00Z");
  const startedAt = now;
  const requests: GatewayRequest[] = [];
  const attempts: Array<{ status: string; outputTokens: number }> = [];
  const accounting = { reserved: 0, committed: 0, rolledBack: 0 };
  const cache = new Map<string, Row>();
  const diagnostics: unknown[][] = [];
  const errors: unknown[][] = [];
  const quiet = { info() {}, warn(...args: unknown[]) { diagnostics.push(args); }, error(...args: unknown[]) { errors.push(args); diagnostics.push(args); } };
  const payload = { versions: { facebook: {
    title: "Préparez votre projet avec nous",
    content: "Un projet commence par un échange concret. Prenez le temps de préciser vos besoins et vos attentes pour préparer chaque étape avec notre équipe.",
    cta: "", hashtags: [],
  } } };
  const config = {
    cleanAiGatewayEnv: (value: unknown) => String(value || "").trim(),
    getAiGatewayCredential: () => options.gateway === false ? "" : "synthetic-test-credential",
    normalizeAiGatewayBaseUrl: () => "https://gateway.invalid/v1",
    normalizeGatewayModelId: (value: unknown) => String(value || "").trim(),
  };
  const overrides: Row = {
    ...options.fixtures,
    "lib/aiGatewayConfig.ts": config,
    "lib/aiGatewayAccountGuard.ts": {
      reserveAiGatewayAccountAttempt: async () => { accounting.reserved++; return {}; },
      commitAiGatewayAccountAttempt: async () => { accounting.committed++; },
      rollbackAiGatewayAccountAttempt: async () => { accounting.rolledBack++; },
      recordAiGatewayAccountFailure: async () => undefined,
    },
    "lib/aiGatewayOperationTelemetry.ts": {
      recordAiGatewayOperationCall(call: typeof attempts[number]) { attempts.push(call); },
    },
    "lib/observability/fetch.ts": {
      fetchWithRetry: async (url: string, httpOptions: HttpOptions) => {
        const body = JSON.parse(httpOptions.body);
        for (let attempt = 0; attempt <= httpOptions.retries; attempt++) {
          await httpOptions.onAttempt?.(attempt);
          const request = { url, model: body.model, body, attempt, timeoutMs: httpOptions.timeoutMs, deadlineAt: httpOptions.deadlineAt };
          requests.push(request);
          const plan = options.http?.(request, requests.length - 1);
          if (plan) {
            const available = Math.min(httpOptions.timeoutMs, httpOptions.deadlineAt - now);
            now += Math.min(plan.durationMs, available);
            const error = plan.durationMs > available ? Object.assign(new Error(`Request timed out after ${available} ms.`), { code: "fetch_timeout" }) : plan.error;
            if (error) {
              if (plan.acceptedBeforeTimeout) assert.equal(httpOptions.bufferResponseBody, true);
              await httpOptions.onAttemptSettled?.({ attempt, dispatched: true, error,
                response: plan.acceptedBeforeTimeout ? new Response(null, { status: 200 }) : undefined,
                willRetry: attempt < httpOptions.retries });
              if (attempt < httpOptions.retries) continue;
              throw error;
            }
            const response = plan.status && plan.status >= 400
              ? Response.json(plan.envelope ?? { error: "Provider unavailable" }, { status: plan.status })
              : Response.json(plan.envelope ?? { output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(plan.value || payload) }] }], usage: { input_tokens: 100, output_tokens: 100, total_tokens: 200 } });
            await httpOptions.onAttemptSettled?.({ attempt, response, willRetry: false });
            return response;
          }
          if (body.model.startsWith("anthropic/")) {
            now = Math.min(now + httpOptions.timeoutMs, httpOptions.deadlineAt);
            const error = new Error("Request timed out after 50000 ms.");
            await httpOptions.onAttemptSettled?.({ attempt, error, willRetry: attempt < httpOptions.retries });
            if (attempt < httpOptions.retries) continue;
            throw error;
          }
          now += 1_000;
          const stats = { globalSummary: "Le rapport complet présente les résultats disponibles sans inventer de chiffres.", strengths: ["Les canaux connectés restent disponibles pour communiquer."], weaknesses: [], recommendations: [], channelNotes: {} };
          const complete = !body.model.startsWith("google/") || body.reasoning?.effort === "low";
          const response = Response.json({
            status: complete ? "completed" : "incomplete",
            ...(complete ? {} : { incomplete_details: { reason: "max_output_tokens" } }),
            output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: complete ? JSON.stringify(body.model.startsWith("google/") && !publication ? stats : payload) : '{"globalSummary":"unfinished' }] }],
            usage: { input_tokens: 100, output_tokens: complete ? 100 : 1285, total_tokens: complete ? 200 : 1385 },
          });
          await httpOptions.onAttemptSettled?.({ attempt, response, willRetry: false });
          return response;
        }
        throw new Error("unreachable");
      },
    },
  };
  const routeDependencies: Row = {
    "@/lib/dashboardEdition": dashboardEdition,
    "@/lib/aiWritingProfile": {
      buildAiLanguageInstruction: () => "Réponds en français.",
      buildAiWritingProfilePromptSection: () => "Style simple.",
      buildAiWritingProfileRules: () => "N'invente aucun résultat.",
      getAiEngineTemperature: () => .2,
    },
    "@/lib/aiProfessionalGenerationContext": { buildAiProfessionalBusinessPromptPayload: () => ({}) },
  };
  class Clock extends Date {
    constructor(value?: string | number | Date) { super(value === undefined ? now : value instanceof Date ? value.getTime() : value); }
    static now() { return now; }
  }
  function load(relative: string): Row {
    const file = path.resolve(root, relative);
    const key = path.relative(root, file).replaceAll("\\", "/");
    if (key in overrides) return overrides[key] as Row;
    if (cache.has(file)) return cache.get(file)!;
    const extra = key === "lib/boosterPublishGeneration.ts"
      ? "\nexport { generateVersions as testGenerateVersions, applyPublicationInstructionOverrides as testApplyOverrides };"
      : key === "app/api/agent/actions/send-stats-report/route.ts"
      ? "\nexport { generateAiInsights as testGenerateAiInsights };" : "";
    const code = ts.transpileModule(readFileSync(file, "utf8") + extra, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    const moduleRecord = { exports: {} as Row }; cache.set(file, moduleRecord.exports);
    const require = (id: string): unknown => {
      if (id === "server-only") return {};
      // The report's PDF, auth and email exports are outside this editorial unit.
      if (key.startsWith("app/api/agent/actions/send-stats-report/")) {
        if (id in routeDependencies) return routeDependencies[id];
        if (!["@/lib/aiGatewayClient", "@/lib/aiGatewayPolicy"].includes(id)) return {};
      }
      if (!id.startsWith("@/") && !id.startsWith(".")) return nativeRequire(id);
      const base = id.startsWith("@/") ? path.resolve(root, id.slice(2)) : path.resolve(path.dirname(file), id);
      const target = [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")].find(candidate => existsSync(candidate) && statSync(candidate).isFile());
      assert.ok(target, id);
      return load(target);
    };
    new Function("module", "exports", "require", "process", "console", "Date", code)(moduleRecord, moduleRecord.exports, require, { env: { ...options.env, ...(options.direct ? { OPENAI_API_KEY: "synthetic-direct-credential" } : {}) } }, quiet, Clock);
    cache.set(file, moduleRecord.exports);
    return moduleRecord.exports;
  }
  return { load, requests, attempts, accounting, diagnostics, errors, elapsed: () => now - startedAt, payload };
}

const completeMail = {
  subject: "Des nouvelles de notre atelier",
  body_text: "Bonjour,\n\nDécouvrez les bouquets de saison de notre atelier. Pour choisir les fleurs de votre prochain événement, écrivez-nous.",
};

function templateRuntime(http: (request: GatewayRequest, index: number) => HttpPlan, contextFailure = false) {
  const credits = { reserved: 0, committed: 0, rolledBack: 0 };
  const h = runtime({ http, fixtures: {
    "lib/rateLimit.ts": { enforceRateLimit: async () => null },
    "lib/aiUsageQuota.ts": {
      isAdminUserForAi: async () => false,
      computeTemplateAiCredits: () => 1,
      reserveAiCredits: async () => { credits.reserved++; return { reservation: {} }; },
      commitAiCredits: async () => { credits.committed++; },
      rollbackAiCredits: async () => { credits.rolledBack++; },
    },
    "lib/aiProfessionalGenerationContext.ts": {
      getAiProfessionalGenerationContext: async () => {
        if (contextFailure) throw new Error("context unavailable");
        return { profile: { company_legal_name: "Atelier" }, business: { ai_preferred_engine: "mistral" } };
      },
    },
    "lib/aiAttachmentContext.ts": {
      buildMailAttachmentAiPromptSection: async (_db: unknown, refs: unknown[]) => refs.length ? "Catalogue des fleurs de saison" : "",
    },
  } });
  const service = h.load("lib/templateAiGeneration.ts") as typeof import("../../lib/templateAiGeneration.ts");
  const supabase = { from: () => ({ select: () => ({ eq: () => ({
    maybeSingle: async () => ({ data: {} }), in: async () => ({ data: [] }),
  }) }) }) };
  const generate = (input: Row = {}, aiFeature?: "templates.generate" | "agent.campaign") =>
    service.generateTemplateAiContent({
      supabase, userId: "test-person", aiFeature,
      input: { module: "fideliser", mission: "Informer", template_title: "Actualité entreprise",
        subject: "Les dernières nouvelles de {{nom_entreprise}}", body: "Petit point d’actualité sur notre activité.", ...input },
    });
  return { ...h, generate, credits };
}

test("attachment images keep the 500-token cap and recover from a truncated Gemini response", async () => {
  const value = { summary: "Une affiche", visible_text: "Portes ouvertes" };
  const h = runtime({ http: (_, index) => index === 1
    ? { durationMs: 1200, envelope: { status: "incomplete", incomplete_details: { reason: "max_output_tokens" },
        output_text: '{"summary":"Une', usage: { output_tokens: 500 } } }
    : { durationMs: 950, value } });
  const gateway = h.load("lib/aiGatewayClient.ts") as typeof import("../../lib/aiGatewayClient.ts");
  const generate = () => gateway.aiGenerateJSON({
    feature: "mails.attachment-image", engine: "google", accountId: "test-owner", maxOutputTokens: 500,
    system: "Réponds en JSON.", input: "Résume l’image.", images: [{ dataUrl: "data:image/png;base64,AAAA", detail: "low" }],
  });
  assert.deepEqual(await generate(), value);
  assert.equal(h.requests.length, 1);
  assert.deepEqual(await generate(), value);
  assert.deepEqual(h.requests.map(r => [r.body.model, r.body.reasoning?.effort, r.body.max_output_tokens]), [
    ["google/gemini-3-flash", "low", 500],
    ["google/gemini-3-flash", "low", 500],
    ["openai/gpt-5.6-luna", undefined, 500],
  ]);
  assert.deepEqual(h.accounting, { reserved: 3, committed: 3, rolledBack: 0 });
});

test("domain names leave room for JSON after reasoning on the selected engine, with no second attempt", async () => {
  const feature = "sites.domains.suggest";
  const domains = ["inrcy-web.fr", "sites-inrcy.com", "inrcy-pro.net"];
  const value = { suggestions: domains.map(domain => ({ domain, rationale: "Un nom court." })) };
  const h = runtime({
    fixtures: { "lib/sites/creationAccess.ts": {}, "lib/sites/access.ts": {}, "lib/sites/domainSuggestionQuota.ts": {}, "lib/sites/siteCreationProject.ts": {} },
    http: ({ body }) => body.model !== "mistral/mistral-large-4" ? { durationMs: 3100, value }
      : { durationMs: 3100, value: { domains } },
  });
  const gateway = h.load("lib/aiGatewayClient.ts") as typeof import("../../lib/aiGatewayClient.ts");
  const policy = h.load("lib/aiGatewayPolicy.ts") as typeof import("../../lib/aiGatewayPolicy.ts");
  const { SITE_DOMAIN_SUGGESTION_SCHEMA, SITE_DOMAIN_NAMES_SCHEMA } = h.load("lib/sites/domainSuggestions.ts") as typeof import("../../lib/sites/domainSuggestions.ts");
  const { maxOutputTokens, maxRetries } = policy.getAiFeaturePolicy(feature);
  assert.equal(maxRetries, 0);
  for (const [engine, effort] of [["mistral", "low"], ["google", "low"], ["openai", "none"], ["anthropic", undefined]] as const) {
    const budget = policy.createAiOperationBudget(feature);
    const result = await gateway.aiGenerateJSON({
      feature, engine, accountId: "test-owner", system: "Trois noms en JSON.", input: "iNrCy", maxOutputTokens, budget,
      allowProviderFallback: false, responseSchema: engine === "mistral"
        ? { name: "inrcy_domain_names_v1", strict: true, schema: SITE_DOMAIN_NAMES_SCHEMA }
        : { name: "inrcy_domain_suggestions_v1", strict: true, schema: SITE_DOMAIN_SUGGESTION_SCHEMA },
    });
    assert.deepEqual(result, engine === "mistral" ? { domains } : value);
    assert.equal(budget.calls, 1);
    assert.equal(budget.reservedOutputTokens, budget.maxReservedOutputTokens);
    assert.equal(h.requests.at(-1)?.body.reasoning?.effort, effort);
    assert.equal(h.requests.at(-1)?.body.max_output_tokens, 2400);
  }
  assert.equal(h.requests[0].model, "mistral/mistral-large-4");
  assert.deepEqual(Object.keys(h.requests[0].body.text?.format?.schema?.properties ?? {}), ["domains"]);
  assert.equal(h.requests.length, 4);
});

test("a reasoning fragment or incomplete domain response never counts as a final answer", async () => {
  const text = JSON.stringify({ domains: ["inrcy-web.fr", "sites-inrcy.com", "inrcy-pro.net"] });
  const h = runtime({ http: (_, index) => ({
    durationMs: 29000, envelope: index === 0
      ? { status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output_text: text, usage: { output_tokens: 2400 } }
      : { status: "completed", output: [{ type: "reasoning", content: [{ type: "text", text }] }] },
  }) });
  const gateway = h.load("lib/aiGatewayClient.ts") as typeof import("../../lib/aiGatewayClient.ts");
  for (const reason of [/incomplète|invalide/u, /manquant/u]) {
    await assert.rejects(gateway.aiGenerateJSON({
      feature: "sites.domains.suggest", engine: "mistral", accountId: "test-owner", system: "JSON", input: "iNrCy",
      maxOutputTokens: 2400, allowProviderFallback: false,
    }), reason);
  }
  assert.equal(h.requests.length, 2);
});

test("Fidéliser Informer reserves room for a complete Mistral email with the default account engine", async () => {
  const h = templateRuntime(({ body }) => ({
    durationMs: 12_800,
    value: body.reasoning?.effort === "low" && body.max_output_tokens > 1300 ? completeMail : {},
  }));
  assert.deepEqual(await h.generate(), completeMail);
  assert.equal(h.requests.length, 1);
  const { body, timeoutMs } = h.requests[0];
  assert.equal(body.model, "mistral/mistral-large-4");
  assert.deepEqual(Object.keys(body.text?.format?.schema?.properties ?? {}).sort(), ["body_text", "subject"]);
  assert.doesNotMatch(JSON.stringify(body.input), /campagne automatique/);
  assert.ok(timeoutMs > 12_800);
  assert.deepEqual(h.credits, { reserved: 1, committed: 1, rolledBack: 0 });
});

test("Propulser retries an unfinished draft within the same budget and charges only once", async () => {
  const h = templateRuntime((_, index) => ({ durationMs: 12_800, value: index ? completeMail : { ...completeMail, body_text: "Brouillon" } }));
  assert.deepEqual(await h.generate({ module: "propulser", mission: "Offrir", engine: "mistral", automatic_campaign: true }), completeMail);
  assert.deepEqual(h.requests.map(r => r.body.max_output_tokens), [2500, 3000]);
  assert.equal(h.requests[0].deadlineAt, h.requests[1].deadlineAt);
  assert.deepEqual(h.credits, { reserved: 1, committed: 1, rolledBack: 0 });
});

test("a truncated Mistral response cannot pass as a complete template even with parseable JSON", async () => {
  const h = templateRuntime(({ body }, index) => index ? { durationMs: 3000, value: completeMail } : {
    durationMs: 12_800,
    envelope: {
      status: "incomplete", incomplete_details: { reason: "max_output_tokens" },
      output_text: JSON.stringify({ ...completeMail, subject: "Incomplet" }),
      usage: { output_tokens: body.max_output_tokens },
    },
  });
  assert.deepEqual(await h.generate(), completeMail);
  assert.deepEqual(h.requests.map(r => r.model), ["mistral/mistral-large-4", "openai/gpt-5.6-luna"]);
  assert.deepEqual(h.credits, { reserved: 1, committed: 1, rolledBack: 0 });
});

for (const [status, message] of [
  [422, "reasoning.effort is not supported"],
  [400, "Invalid value for reasoning.effort. Expected one of: none, high"],
  [400, "Unsupported value: text.format"],
] as const) test(`manual Mistral email recovers from ${status} ${message}`, async () => {
  const h = templateRuntime((_, index) => index
    ? { durationMs: 2000, value: completeMail }
    : { durationMs: 100, status, envelope: { error: { message } } });
  assert.deepEqual(await h.generate(), completeMail);
  assert.deepEqual(h.requests.map(r => r.model), ["mistral/mistral-large-4", "openai/gpt-5.6-luna"]);
  assert.equal(h.requests[1].body.reasoning, undefined);
  assert.deepEqual(h.requests[1].body.text?.format, h.requests[0].body.text?.format);
  assert.deepEqual(h.credits, { reserved: 1, committed: 1, rolledBack: 0 });
  assert.deepEqual(h.accounting, { reserved: 2, committed: 1, rolledBack: 1 });
});

test("manual Mistral recovery excludes input errors, other engines and automatic campaigns", async () => {
  for (const [message, engine, feature] of [
    ["Invalid value for input. Expected one of: text, image", "mistral", "templates.generate"],
    ["Unsupported value: input.text", "mistral", "templates.generate"],
    ["reasoning.effort is not supported", "anthropic", "templates.generate"],
    ["reasoning.effort is not supported", "mistral", "agent.campaign"],
  ] as const) {
    const h = templateRuntime(() => ({ durationMs: 100, status: 422, envelope: { error: { message } } }));
    await assert.rejects(h.generate({ engine }, feature), { code: "ai_gateway_invalid_request" });
    assert.equal(h.requests.length, 1);
    assert.deepEqual(h.credits, { reserved: 1, committed: 0, rolledBack: 1 });
  }
});

test("manual campaigns do not salvage malformed JSON, expose the draft in diagnostics or spend a credit on failure", async () => {
  const h = templateRuntime(() => ({ durationMs: 3000, envelope: { output_text: "confidential-test " + JSON.stringify(completeMail) } }));
  await assert.rejects(h.generate(), /JSON/);
  assert.doesNotMatch(JSON.stringify(h.diagnostics), /confidential-test|bouquets/);
  assert.deepEqual(h.credits, { reserved: 1, committed: 0, rolledBack: 1 });
});

test("an account context failure releases the reserved credit before any provider call", async () => {
  const h = templateRuntime(() => assert.fail("provider must not be called"), true);
  await assert.rejects(h.generate(), /context unavailable/);
  assert.equal(h.requests.length, 0);
  assert.deepEqual(h.credits, { reserved: 1, committed: 0, rolledBack: 1 });
});

test("the server selects manual or Agent errors and cannot be tricked into returning an unfinished email", async () => {
  for (const agent of [true, false]) {
    const h = templateRuntime(() => ({ durationMs: 3000, value: { ...completeMail, subject: "{{nom_entreprise}}" } }));
    await assert.rejects(h.generate({ automatic_campaign: !agent }, agent ? "agent.campaign" : "templates.generate"), {
      code: agent ? "unfinished_automatic_campaign" : "unfinished_template", status: 502,
    });
    assert.equal(h.requests.length, 2);
    if (agent) {
      assert.equal(h.requests[0].body.reasoning, undefined);
      assert.equal(h.requests[0].body.max_output_tokens, 1300);
    }
    assert.deepEqual(h.credits, { reserved: 1, committed: 0, rolledBack: 1 });
  }
});

test("Fidéliser free subject writes both fields from an instruction with no existing draft", async () => {
  const h = templateRuntime(() => ({ durationMs: 2000, value: completeMail }));
  const instruction = "Annonce notre sélection de fleurs de saison et invite à nous écrire.";
  const result = await h.generate({
    template_key: "free_subject", instruction, subject: "", body: "",
    attachments: [{ bucket: "test", path: "atelier/catalogue.pdf" }],
  });
  assert.deepEqual(result, completeMail);
  const prompt = JSON.stringify(h.requests[0].body.input);
  assert.ok(prompt.includes(instruction));
  assert.match(prompt, /Module : fideliser/);
  assert.match(prompt, /Mission : Informer/);
  assert.match(prompt, /Catalogue des fleurs de saison/);
  assert.doesNotMatch(prompt, /Objet actuel du modèle|Actualité entreprise|Réécris un nouvel objet/);
  assert.deepEqual(h.credits, { reserved: 1, committed: 1, rolledBack: 0 });
});

test("Propulser free subject follows Offrir and ignores old editor fields, even on a retry", async () => {
  const instruction = "Présente notre offre de bouquets personnalisés pour les mariages.";
  const offer = { subject: "Un bouquet pour votre mariage", body_text: "Nous composons votre bouquet de mariage selon les couleurs de votre choix. Écrivez-nous pour en parler ensemble." };
  const h = templateRuntime((_, i) => ({ durationMs: 2000, value: i ? offer : { ...offer, subject: instruction } }));
  const result = await h.generate({
    module: "propulser", mission: "Offrir", template_key: "free_subject", instruction,
    subject: "Ancien objet privé", body: "Ancien message privé",
  });
  assert.deepEqual(result, offer);
  assert.equal(h.requests.length, 2);
  for (const request of h.requests) {
    const prompt = JSON.stringify(request.body.input);
    assert.ok(prompt.includes(instruction));
    assert.match(prompt, /Module : propulser/);
    assert.match(prompt, /Mission : Offrir/);
    assert.match(prompt, /sans inventer de remise/);
    assert.doesNotMatch(prompt, /Ancien objet privé|Ancien message privé/);
  }
  assert.deepEqual(h.credits, { reserved: 1, committed: 1, rolledBack: 0 });
});

test("free subject rejects absent, blank, malformed and oversized instructions before reserving credits", async () => {
  const h = templateRuntime(() => assert.fail("provider must not be called"));
  for (const instruction of [undefined, "  \n ", 42, "a".repeat(2001)]) {
    await assert.rejects(h.generate({ template_key: "free_subject", instruction }), { status: 400, code: "invalid_template_instruction" });
  }
  assert.equal(h.credits.reserved, 0);
  assert.equal(h.requests.length, 0);
});

test("free subject is manual only and an instruction never overrides a regular campaign template", async () => {
  const h = templateRuntime(() => ({ durationMs: 1000, value: completeMail }));
  const instruction = "Private instruction";
  await h.generate({ template_key: "free_subject", instruction }, "agent.campaign");
  await h.generate({ template_key: "actualite", instruction });
  for (const request of h.requests) {
    const prompt = JSON.stringify(request.body.input);
    assert.doesNotMatch(prompt, /Private instruction|Consigne du professionnel/);
    assert.match(prompt, /Les dernières nouvelles de Atelier/);
  }
});

test("Turkish generation settings, local instructions and CTAs agree across Booster and Agent", () => {
  const h = runtime();
  const profiles = h.load("lib/aiGenerationProfile.ts") as typeof import("../../lib/aiGenerationProfile.ts");
  const writing = h.load("lib/aiWritingProfile.ts") as typeof import("../../lib/aiWritingProfile.ts");
  const ctas = h.load("lib/boosterCtaPreferences.ts") as typeof import("../../lib/boosterCtaPreferences.ts");
  const profile = profiles.buildNormalizedAiGenerationProfile({ business: { ai_language: "tr-TR" }, idea: "İşletmemiz" });
  assert.equal(profile.preferences.language, "tr");
  assert.match(writing.buildAiLanguageInstruction(profile), /exclusivement en turc/);
  for (const value of ["tr", "tr-TR", "TR_TR", "turc", "Turkish", "Türkçe"]) {
    assert.equal(profiles.normalizeAiLanguageCode(value), "tr");
    assert.equal(ctas.getPreferredCtaLabel("devis", value), "Teklif iste");
    assert.equal(ctas.getPreferredCtaLabel("message", value), "Mesaj gönder");
  }
  const generation = h.load("lib/boosterPublishGeneration.ts") as { testApplyOverrides: (input: typeof profile, instruction: string) => typeof profile };
  const initial = profiles.buildNormalizedAiGenerationProfile({ business: {}, idea: "Projet" });
  for (const prompt of ["Rédige en turc", "Write in Turkish", "Türkçe yaz."]) {
    assert.equal(generation.testApplyOverrides(initial, prompt).preferences.language, "tr", prompt);
  }
  const result = generation.testApplyOverrides(initial, "Türkçe kısa bir gönderi yaz. Emoji kullanma.");
  assert.equal(result.preferences.length, "short");
  assert.equal(result.preferences.emojiLevel, "none");
  for (const prompt of ["Ne rédige pas en turc.", "Not in Turkish", "Türkçe yazma.", "Present Turkish coffee."]) {
    assert.equal(generation.testApplyOverrides(initial, prompt).preferences.language, "fr", prompt);
  }
  assert.equal(initial.preferences.language, "fr");
});

test("a slow text-only Booster provider leaves time for the different-provider fallback within the original budget", async () => {
  const h = runtime();
  const policy = h.load("lib/aiGatewayPolicy.ts") as typeof import("../../lib/aiGatewayPolicy.ts");
  const budget = policy.createAiOperationBudget("booster.publish");
  const profile = (h.load("lib/aiGenerationProfile.ts") as typeof import("../../lib/aiGenerationProfile.ts")).buildNormalizedAiGenerationProfile({ business: {}, idea: "Préparer mon projet" });
  profile.preferences.engine = "anthropic";
  const generation = h.load("lib/boosterPublishGeneration.ts") as { testGenerateVersions: (args: unknown) => Promise<{ versions: { facebook: { title: string } } }> };
  const result = await generation.testGenerateVersions({
    idea: "Préparer mon projet", theme: "conseil", style: "equilibre", channels: ["facebook"], profile: {}, business: {},
    generationProfile: profile, aiFeature: "booster.publish", accountId: "account-test", budget,
  });
  assert.equal(result.versions.facebook.title, h.payload.versions.facebook.title);
  assert.equal(h.requests.length, 2);
  assert.match(h.requests[0].model, /^anthropic\//);
  assert.match(h.requests[1].model, /^openai\//);
  assert.deepEqual(h.requests.map(request => request.attempt), [0, 0]);
  assert.ok(h.elapsed() < budget.maxDurationMs);
  assert.equal(budget.calls, 1, "provider recovery remains one logical product action");
  assert.deepEqual(h.accounting, { reserved: 2, committed: 1, rolledBack: 1 });
});

for (const feature of ["booster.publish", "agent.publish"] as const) {
  test(`${feature} preserves its JSON output allowance on Gemini without a provider fallback`, async () => {
    const h = runtime({ publication: true });
    const policy = h.load("lib/aiGatewayPolicy.ts") as typeof import("../../lib/aiGatewayPolicy.ts");
    const budget = policy.createAiOperationBudget(feature);
    const profile = (h.load("lib/aiGenerationProfile.ts") as typeof import("../../lib/aiGenerationProfile.ts")).buildNormalizedAiGenerationProfile({ business: {}, idea: "Préparer mon projet" });
    profile.preferences.engine = "google";
    const generation = h.load("lib/boosterPublishGeneration.ts") as { testGenerateVersions: (args: unknown) => Promise<{ versions: { facebook: { title: string } } }> };
    const result = await generation.testGenerateVersions({
      idea: "Préparer mon projet", theme: "conseil", style: "equilibre", channels: ["facebook"], profile: {}, business: {},
      generationProfile: profile, aiFeature: feature, accountId: "account-test", budget,
    });
    assert.equal(result.versions.facebook.title, h.payload.versions.facebook.title);
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].model, "google/gemini-3-flash");
    assert.deepEqual(h.requests[0].body.reasoning, { effort: "low" });
    assert.ok(h.requests[0].body.max_output_tokens <= policy.getAiFeaturePolicy(feature).maxOutputTokens);
    assert.equal(budget.calls, 1);
    assert.deepEqual(h.accounting, { reserved: 1, committed: 1, rolledBack: 0 });
  });
}

test("stats reports retain their bounded policy allowance and produce complete JSON before needing a fallback", async () => {
  const h = runtime();
  const report = { edition: "standard", periodDays: 30, channels: [], mail: null, badge: null, totals: { connectedChannels: 0, statsConnectedChannels: 0, opportunities: 0, capturedLeadsMonth: 0, estimatedValue: 0 } };
  const route = h.load("app/api/agent/actions/send-stats-report/route.ts") as { testGenerateAiInsights: (report: unknown, profile: unknown, accountId: string) => Promise<{ globalSummary: string }> };
  const result = await route.testGenerateAiInsights(report, { preferences: { engine: "google" } }, "account-test");
  assert.match(result.globalSummary, /rapport complet/);
  assert.equal(h.requests.length, 1, "short output must complete on the selected Google engine");
  assert.deepEqual(h.requests[0].body.reasoning, { effort: "low" });
  assert.equal(h.requests[0].body.max_output_tokens, (h.load("lib/aiGatewayPolicy.ts") as typeof import("../../lib/aiGatewayPolicy.ts")).getAiFeaturePolicy("agent.stats-report").maxOutputTokens);
  assert.equal(h.requests[0].body.max_output_tokens, 1800, "the approved policy ceiling is unchanged");
  assert.deepEqual(h.accounting, { reserved: 1, committed: 1, rolledBack: 0 });
});

const NINE_CHANNELS = ["site_web", "gmb", "inr_search", "facebook", "instagram", "linkedin", "tiktok", "youtube_shorts", "x"] as const;
const FIVE_IMAGES = Array.from({ length: 5 }, () => ({ dataUrl: "data:image/png;base64,AAAA", detail: "low" as const }));
const CTA_DEFAULTS = { preferredWebsiteUrl: "", preferredWebsiteLabel: "", siteWebUrl: "", phone: "", preferredCta: "none" as const };

function requestedChannels(request: GatewayRequest) {
  return Object.keys(request.body.text?.format?.schema?.properties?.versions?.properties || {});
}

function publicationPayload(channels: string[], shortFacebook = false) {
  const lengths: Record<string, number> = { site_web: 1800, inr_search: 230, gmb: 800, facebook: 900, instagram: 700, threads: 300, linkedin: 1100, pinterest: 360, tiktok: 450, youtube_shorts: 1100, x: 175 };
  const sentence = "Prenez le temps de préparer votre projet avec notre équipe et découvrez des conseils adaptés à vos besoins. ";
  return { versions: Object.fromEntries(channels.map(channel => [channel, {
    title: "Votre projet",
    content: shortFacebook && channel === "facebook" ? sentence.trim() : `${sentence.repeat(20).slice(0, lengths[channel] || 550).trimEnd()}.`,
    cta: "", hashtags: [],
  }])) };
}

for (const calibration of [1, 1.35]) test(`five-image nine-channel Booster keeps time for direct recovery and an 8.2s repair (calibration ${calibration})`, async () => {
  const h = runtime({
    direct: true,
    env: { AI_ENGINE_CALIBRATION_JSON: JSON.stringify({ anthropic: { timeoutMultiplier: calibration } }) },
    http: (request, index) => {
      if (index === 0) {
        assert.match(request.model, /^anthropic\//);
        assert.equal(request.body.input[1].content.filter(part => part.type === "input_image").length, 5);
        assert.equal(requestedChannels(request).length, 9);
        // The observed primary needs 64s: it must yield its reserved recovery
        // window rather than waiting until the operation is almost exhausted.
        return { durationMs: 64_000 };
      }
      assert.match(request.url, /^https:\/\/api\.openai\.com\//);
      if (index === 1) return { durationMs: 32_000, value: publicationPayload(requestedChannels(request), true) };
      assert.equal(index, 2, "one bounded quality repair, with no replay on Claude or the Gateway");
      assert.deepEqual(requestedChannels(request), ["facebook"]);
      return { durationMs: 8_200, value: publicationPayload(["facebook"]) };
    },
  });
  const generation = h.load("lib/boosterPublishGeneration.ts") as typeof import("../../lib/boosterPublishGeneration.ts");
  const result = await generation.generateSharedBoosterPosts({
    idea: "Préparer mon projet avec des conseils concrets et adaptés à chaque besoin.",
    theme: "conseil", style: "equilibre", channels: [...NINE_CHANNELS], preferredEngine: "anthropic",
    ctaDefaults: CTA_DEFAULTS, profile: {}, business: { emoji_level: "none", ai_length: "long" }, imagesForAI: FIVE_IMAGES,
    accountId: "account-test",
  });
  assert.equal(Object.keys(result.versions).length, 9);
  assert.deepEqual(result.recoveredChannels, ["facebook"], JSON.stringify(h.diagnostics));
  assert.equal(result.aiFallback?.stage, "openai_direct");
  assert.equal(result.aiFallback?.primaryEngine, "anthropic");
  assert.equal(h.requests.length, 3);
  assert.equal(h.requests[0].timeoutMs, 54_250);
  assert.ok(h.requests[1].timeoutMs >= 35_000);
  assert.ok(h.requests[2].timeoutMs >= 8_200);
  assert.ok(h.elapsed() < 100_000, `whole generation including repair took ${h.elapsed()}ms`);
  assert.equal(result.performance?.repairMs, 8_200);
  assert.deepEqual(h.accounting, { reserved: 3, committed: 2, rolledBack: 1 });
});

for (const [aiFeature, engine, withImages, limit] of [
  ["agent.publish", "mistral", true, 42_000],
  ["agent.publish", "anthropic", true, 54_250],
  ["booster.publish", "mistral", false, 42_000],
  ["booster.publish", "mistral", true, 42_000],
] as const) test(`${aiFeature} recovers a slow ${engine} draft (images=${withImages}) directly, then repairs only the weak channel`, async () => {
  const h = runtime({ direct: true, http: (request, index) => {
    if (index === 0) return { durationMs: 65_000 };
    assert.match(request.url, /^https:\/\/api\.openai\.com\//);
    if (index === 1) return { durationMs: 22_300, value: publicationPayload(requestedChannels(request), true) };
    assert.equal(index, 2);
    assert.deepEqual(requestedChannels(request), ["facebook"]);
    return { durationMs: 12_200, value: publicationPayload(["facebook"]) };
  } });
  const generation = h.load("lib/boosterPublishGeneration.ts") as typeof import("../../lib/boosterPublishGeneration.ts");
  const result = await generation.generateSharedBoosterPosts({
    idea: "Préparer mon projet avec des conseils concrets et adaptés à chaque besoin.",
    theme: "conseil", style: "equilibre", channels: [...NINE_CHANNELS], preferredEngine: engine, aiFeature,
    ctaDefaults: CTA_DEFAULTS, profile: {}, business: { emoji_level: "none", ai_length: "long" },
    imagesForAI: withImages ? FIVE_IMAGES : undefined,
  });
  assert.equal(h.requests.length, 3);
  assert.ok(h.requests[0].model.startsWith(engine + "/"));
  assert.equal(h.requests[0].timeoutMs, limit);
  assert.ok(h.requests[1].timeoutMs >= 35_000);
  assert.equal(h.elapsed(), limit + 34_500);
  assert.deepEqual(result.recoveredChannels, ["facebook"]);
  assert.equal(Object.keys(result.versions).length, NINE_CHANNELS.length);
  assert.equal(result.aiFallback?.stage, "openai_direct");
  assert.equal(result.aiFallback?.primaryEngine, engine);
  assert.equal(h.diagnostics.filter(([message]) => String(message).includes("OpenAI direct emergency fallback")).length, 1);
  assert.deepEqual(h.accounting, { reserved: 3, committed: 2, rolledBack: 1 });
});

test("a response stalling after HTTP 200 remains bounded and settles its accepted reservation once", async () => {
  const h = runtime({ direct: true, http: (_, index) => index === 0
    ? { durationMs: 64_000, acceptedBeforeTimeout: true } : { durationMs: 14_000 } });
  const gateway = h.load("lib/aiGatewayClient.ts") as typeof import("../../lib/aiGatewayClient.ts");
  const policy = h.load("lib/aiGatewayPolicy.ts") as typeof import("../../lib/aiGatewayPolicy.ts");
  const budget = policy.createAiOperationBudget("agent.publish");
  await gateway.aiGenerateJSON({ feature: "agent.publish", publicationPass: "primary", engine: "mistral",
    system: "JSON", input: "Projet", timeoutMs: 64_000, maxOutputTokens: 700, budget });
  assert.equal(h.elapsed(), 56_000);
  assert.equal(budget.calls, 1);
  assert.deepEqual(h.attempts.map(call => [call.status, call.outputTokens]), [["failure", 700], ["success", 100]]);
  assert.deepEqual(h.accounting, { reserved: 2, committed: 2, rolledBack: 0 });
});

test("the shorter draft limit requires an allowed independent transport and leaves repairs alone", async () => {
  for (const [direct, allowProviderFallback, publicationPass] of [
    [true, false, "primary"], [false, true, "primary"], [true, true, "repair"],
  ] as const) {
    const h = runtime({ direct, http: () => ({ durationMs: 52_000 }) });
    const gateway = h.load("lib/aiGatewayClient.ts") as typeof import("../../lib/aiGatewayClient.ts");
    await gateway.aiGenerateJSON({ feature: "agent.publish", publicationPass, engine: "mistral",
      system: "JSON", input: "Projet", timeoutMs: 64_000, allowProviderFallback });
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].timeoutMs, 64_000);
  }
});

test("a 53s Claude text batch finishes without a duplicate request or a longer operation", async () => {
  const h = runtime({ direct: true, http: request => ({
    durationMs: 53_000, value: publicationPayload(requestedChannels(request)),
  }) });
  const generation = h.load("lib/boosterPublishGeneration.ts") as typeof import("../../lib/boosterPublishGeneration.ts");
  const result = await generation.generateSharedBoosterPosts({
    idea: "Préparer mon projet avec des conseils concrets et adaptés à chaque besoin.",
    theme: "conseil", style: "equilibre", channels: [...NINE_CHANNELS], preferredEngine: "anthropic",
    ctaDefaults: CTA_DEFAULTS, profile: {}, business: { emoji_level: "none" },
  });
  assert.equal(Object.keys(result.versions).length, 9);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].timeoutMs, 54_000);
  assert.equal(h.elapsed(), 53_000);
});

test("a short first sentence on X does not discard the rest of the generated text", async () => {
  const content = "Notre équipe vous propose de préparer votre projet dès aujourd’hui. " +
    "Voici comment organiser les étapes de votre projet avec nos conseils pratiques pour prendre le temps de réfléchir au calendrier et aux besoins de votre équipe avant toute décision définitive.";
  const h = runtime({ http: () => ({ durationMs: 2000, value: { versions: { x: {
    title: "Votre projet", content, cta: "Découvrez les étapes", hashtags: ["Projet", "Conseils"],
  } } } }) });
  const generation = h.load("lib/boosterPublishGeneration.ts") as typeof import("../../lib/boosterPublishGeneration.ts");
  const result = await generation.generateSharedBoosterPosts({
    idea: "Préparer votre projet avec notre équipe et nos conseils pratiques.",
    theme: "conseil", channels: ["x"], preferredEngine: "mistral",
    ctaDefaults: CTA_DEFAULTS, profile: {}, business: { emoji_level: "none" },
  });
  assert.ok((result.versions.x?.content?.length || 0) >= 80);
  assert.equal(h.requests.length, 1);
});

test("a fast primary rejection still uses the different-provider Gateway fallback", async () => {
  const h = runtime({ direct: true, http: (_request, index) => index === 0
    ? { durationMs: 200, status: 503 }
    : { durationMs: 1_000 } });
  const gateway = h.load("lib/aiGatewayClient.ts") as typeof import("../../lib/aiGatewayClient.ts");
  const policy = h.load("lib/aiGatewayPolicy.ts") as typeof import("../../lib/aiGatewayPolicy.ts");
  const budget = policy.createAiOperationBudget("booster.publish");
  await gateway.aiGenerateJSON({ feature: "booster.publish", engine: "anthropic", system: "Réponds en JSON.", input: "Projet", timeoutMs: 64_000, budget });
  assert.equal(h.requests.length, 2);
  assert.ok(h.requests.every(request => request.url.startsWith("https://gateway.invalid/")));
  assert.match(h.requests[1].model, /^openai\//);
  assert.equal(budget.calls, 1);
  assert.deepEqual(h.accounting, { reserved: 2, committed: 1, rolledBack: 1 });
});

test("quality repair preserves the exact configured Gateway model that recovered the writer", async () => {
  const recoveredModel = "openai/gpt-5.4";
  const h = runtime({ direct: true,
    env: { AI_GATEWAY_FALLBACK_MODEL: recoveredModel, AI_GATEWAY_ALLOWED_MODELS: recoveredModel },
    http: (request, index) => {
      if (index === 0) return { durationMs: 200, status: 503 };
      assert.equal(request.model, recoveredModel);
      assert.match(request.url, /^https:\/\/gateway\.invalid\//);
      return { durationMs: index === 1 ? 1_000 : 8_200, value: publicationPayload(requestedChannels(request), index === 1) };
    },
  });
  const generation = h.load("lib/boosterPublishGeneration.ts") as typeof import("../../lib/boosterPublishGeneration.ts");
  const result = await generation.generateSharedBoosterPosts({
    idea: "Préparer mon projet avec notre équipe.", theme: "conseil", channels: ["facebook"], preferredEngine: "anthropic",
    ctaDefaults: CTA_DEFAULTS, profile: {}, business: { emoji_level: "none", ai_length: "long" }, imagesForAI: FIVE_IMAGES,
  });
  assert.deepEqual(result.recoveredChannels, ["facebook"], JSON.stringify(h.diagnostics));
  assert.equal(h.requests.length, 3);
  assert.equal(result.aiFallback?.finalModel, recoveredModel);
  assert.deepEqual(h.accounting, { reserved: 3, committed: 2, rolledBack: 1 });
});

test("repair recovery reports its actual direct transport while retaining the original selected provider", async () => {
  const recoveredModel = "openai/gpt-5.4";
  const h = runtime({ direct: true,
    env: { AI_GATEWAY_FALLBACK_MODEL: recoveredModel, AI_GATEWAY_ALLOWED_MODELS: recoveredModel },
    http: (request, index) => {
      if (index === 0) return { durationMs: 200, status: 503 };
      if (index === 1) return { durationMs: 1_000, value: publicationPayload(["facebook"], true) };
      if (index === 2) {
        assert.equal(request.model, recoveredModel);
        return { durationMs: 200, status: 401 };
      }
      assert.equal(index, 3);
      assert.match(request.url, /^https:\/\/api\.openai\.com\//);
      return { durationMs: 8_200, value: publicationPayload(["facebook"]) };
    },
  });
  const generation = h.load("lib/boosterPublishGeneration.ts") as typeof import("../../lib/boosterPublishGeneration.ts");
  const result = await generation.generateSharedBoosterPosts({
    idea: "Préparer mon projet avec notre équipe.", theme: "conseil", channels: ["facebook"], preferredEngine: "anthropic",
    ctaDefaults: CTA_DEFAULTS, profile: {}, business: { emoji_level: "none", ai_length: "long" }, imagesForAI: FIVE_IMAGES,
  });
  assert.deepEqual(result.recoveredChannels, ["facebook"], JSON.stringify(h.diagnostics));
  assert.equal(h.requests.length, 4);
  assert.equal(result.aiFallback?.stage, "openai_direct");
  assert.equal(result.aiFallback?.transport, "openai_direct");
  assert.equal(result.aiFallback?.finalModel, `openai/${h.requests[3].model}`);
  assert.equal(result.aiFallback?.primaryEngine, "anthropic");
  assert.equal(result.aiFallback?.primaryModel, h.requests[0].model);
  assert.deepEqual(h.accounting, { reserved: 4, committed: 2, rolledBack: 2 });
});

test("a slow Gateway fallback after a fast rejection also preserves the direct recovery window", async () => {
  const h = runtime({ direct: true, http: (_request, index) => index === 0
    ? { durationMs: 200, status: 503 }
    : index === 1 ? { durationMs: 35_000 }
    : { durationMs: 32_000 } });
  const gateway = h.load("lib/aiGatewayClient.ts") as typeof import("../../lib/aiGatewayClient.ts");
  await gateway.aiGenerateJSON({ feature: "booster.publish", engine: "anthropic", system: "Réponds en JSON.", input: "Projet", timeoutMs: 64_000 });
  assert.equal(h.requests.length, 3);
  assert.equal(h.requests[1].timeoutMs, 30_000);
  assert.match(h.requests[2].url, /^https:\/\/api\.openai\.com\//);
  assert.ok(h.requests[2].timeoutMs >= 32_000);
  assert.ok(h.elapsed() < 100_000);
});

test("provider fallback opt-out keeps the selected provider and never sends its images elsewhere", async () => {
  const h = runtime({ direct: true });
  const gateway = h.load("lib/aiGatewayClient.ts") as typeof import("../../lib/aiGatewayClient.ts");
  await assert.rejects(gateway.aiGenerateJSON({ feature: "booster.publish", engine: "anthropic", system: "JSON", input: "Projet", images: FIVE_IMAGES, timeoutMs: 64_000, allowProviderFallback: false }), /timed out/);
  assert.equal(h.requests.length, 1);
  assert.match(h.requests[0].model, /^anthropic\//);
  assert.equal(h.requests[0].timeoutMs, 64_000);
});

test("missing direct credentials preserve the existing Gateway-only recovery", async () => {
  const h = runtime();
  const gateway = h.load("lib/aiGatewayClient.ts") as typeof import("../../lib/aiGatewayClient.ts");
  await gateway.aiGenerateJSON({ feature: "booster.publish", engine: "anthropic", system: "JSON", input: "Projet", images: FIVE_IMAGES, timeoutMs: 64_000 });
  assert.equal(h.requests[0].timeoutMs, 64_000);
  assert.equal(h.requests.length, 2);
  assert.ok(h.requests.every(request => request.url.startsWith("https://gateway.invalid/")));
});

test("missing Gateway credentials retain the existing direct-only transport", async () => {
  const h = runtime({ gateway: false, direct: true });
  const gateway = h.load("lib/aiGatewayClient.ts") as typeof import("../../lib/aiGatewayClient.ts");
  await gateway.aiGenerateJSON({ feature: "booster.publish", engine: "anthropic", system: "JSON", input: "Projet", timeoutMs: 64_000 });
  assert.equal(h.requests.length, 1);
  assert.match(h.requests[0].url, /^https:\/\/api\.openai\.com\//);
  assert.equal(h.requests[0].timeoutMs, 28_000);
});

test("a short existing operation deadline is never extended by Booster recovery", async () => {
  const h = runtime({ direct: true, http: (_request, index) => index === 0 ? { durationMs: 64_000 } : { durationMs: 8_000 } });
  const gateway = h.load("lib/aiGatewayClient.ts") as typeof import("../../lib/aiGatewayClient.ts");
  const policy = h.load("lib/aiGatewayPolicy.ts") as typeof import("../../lib/aiGatewayPolicy.ts");
  const budget = policy.createAiOperationBudget("booster.publish", { maxDurationMs: 15_000 });
  await gateway.aiGenerateJSON({ feature: "booster.publish", engine: "anthropic", system: "JSON", input: "Projet", timeoutMs: 64_000, budget });
  assert.equal(h.requests.length, 2);
  assert.ok(h.elapsed() < 15_000);
  assert.ok(h.requests.every(request => request.deadlineAt === budget.startedAt + budget.maxDurationMs));
  assert.equal(budget.calls, 1);
});

test("Mistral agent publications leave room for JSON with images and use a single logical credit", async () => {
  const h = runtime({ direct: true, http: ({ body }) => body.reasoning?.effort === "low"
    ? { durationMs: 18000, value: { title: "Projet" } }
    : { durationMs: 50000, envelope: { status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [{ type: "reasoning" }] } } });
  const gateway = h.load("lib/aiGatewayClient.ts") as typeof import("../../lib/aiGatewayClient.ts");
  const result = await gateway.aiGenerateJSON({ feature: "agent.publish", engine: "mistral", system: "JSON", input: "Projet",
    images: FIVE_IMAGES, timeoutMs: 64000, maxOutputTokens: 2600 });
  assert.deepEqual(result, { title: "Projet" });
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].model, "mistral/mistral-large-4");
  assert.equal(h.requests[0].body.max_output_tokens, 2600);
  assert.deepEqual(h.accounting, { reserved: 1, committed: 1, rolledBack: 0 });
});

for (const [feature, engine, model] of [
  ["business-dna.analyze", "google", "google/gemini-3-flash"],
  ["booster.publish", "mistral", "mistral/mistral-large-4"],
] as const) {
  test(feature + " limits reasoning and rejects truncated drafts even when they contain JSON", async () => {
    const h = runtime({ direct: true, http: (_, index) => index
      ? { durationMs: 12000, value: { title: "Complete" } }
      : { durationMs: 12000, envelope: {
          status: "incomplete", incomplete_details: { reason: "max_output_tokens" },
          output: [{ type: "reasoning", content: [{ type: "text", text: JSON.stringify({ title: "Not final" }) }] }],
        } },
    });
    const gateway = h.load("lib/aiGatewayClient.ts") as typeof import("../../lib/aiGatewayClient.ts");
    const result = await gateway.aiGenerateJSON({
      feature, engine, system: "JSON", input: "Projet", timeoutMs: 50_000, maxOutputTokens: 7600, retries: 0,
    });
    assert.equal(h.requests[0].model, model);
    assert.deepEqual(h.requests[0].body.reasoning, { effort: "low" });
    assert.equal(h.requests.length, 2);
    assert.deepEqual(result, { title: "Complete" });
    assert.deepEqual(h.attempts.map(call => call.status), ["failure", "success"]);
  });
}

test("a reasoning-only image draft at low effort is charged, reported as failed and recovered once", async () => {
  const h = runtime({ direct: true, http: (_, index) => index
    ? { durationMs: 16_667, value: { title: "Projet" } }
    : { durationMs: 57_748, envelope: {
        status: "incomplete", incomplete_details: { reason: "max_output_tokens" },
        output: [{ type: "reasoning", content: [{ type: "reasoning_text", text: "Draft" }] }],
        usage: { input_tokens: 9523, output_tokens: 5735, total_tokens: 15258 },
      } },
  });
  const gateway = h.load("lib/aiGatewayClient.ts") as typeof import("../../lib/aiGatewayClient.ts");
  const policy = h.load("lib/aiGatewayPolicy.ts") as typeof import("../../lib/aiGatewayPolicy.ts");
  const budget = policy.createAiOperationBudget("agent.publish", { maxDurationMs: 96_000 });
  const result = await gateway.aiGenerateJSON({
    feature: "agent.publish", engine: "mistral", system: "JSON", input: "Projet", budget,
    images: FIVE_IMAGES, timeoutMs: 64_000, maxOutputTokens: 5735, retries: 0,
    responseSchema: { name: "publication", schema: {
      type: "object", properties: { title: { type: "string" } }, required: ["title"], additionalProperties: false,
    } },
  });
  assert.deepEqual(result, { title: "Projet" });
  assert.deepEqual(h.requests[0].body.reasoning, { effort: "low" });
  assert.ok(h.requests[0].body.text?.format?.schema);
  assert.equal(h.requests.length, 2);
  assert.equal(budget.calls, 1);
  assert.deepEqual(h.attempts.map(call => [call.status, call.outputTokens]), [["failure", 5735], ["success", 100]]);
  assert.deepEqual(h.accounting, { reserved: 2, committed: 2, rolledBack: 0 });
});

test("a reasoning fragment alone is never a completed Mistral publication", async () => {
  const h = runtime({ http: () => ({ durationMs: 12000, envelope: {
    status: "incomplete", incomplete_details: { reason: "max_output_tokens" },
    output: [{ type: "reasoning", content: [{ type: "text", text: JSON.stringify({ title: "Not final" }) }] }],
  } }) });
  const gateway = h.load("lib/aiGatewayClient.ts") as typeof import("../../lib/aiGatewayClient.ts");
  await assert.rejects(gateway.aiGenerateJSON({ feature: "agent.publish", engine: "mistral", system: "JSON", input: "Projet",
    images: FIVE_IMAGES, timeoutMs: 64000, allowProviderFallback: false }), /manquant|incomplète/u);
  assert.equal(h.requests.length, 1);
});

test("agent publications skip a 5712 ms intermediate vision call while preserving direct recovery", async () => {
  const h = runtime({ direct: true, http: (_, index) => index === 0
    ? { durationMs: 64000, status: 503 } : { durationMs: 18000 } });
  const gateway = h.load("lib/aiGatewayClient.ts") as typeof import("../../lib/aiGatewayClient.ts");
  const policy = h.load("lib/aiGatewayPolicy.ts") as typeof import("../../lib/aiGatewayPolicy.ts");
  const budget = policy.createAiOperationBudget("agent.publish", { maxDurationMs: 105462 });
  await gateway.aiGenerateJSON({ feature: "agent.publish", engine: "mistral", system: "JSON", input: "Projet", images: FIVE_IMAGES, timeoutMs: 64000, budget });
  assert.equal(h.requests.length, 2);
  assert.match(h.requests[1].url, /^https:\/\/api\.openai\.com\//);
  assert.equal(h.requests[1].body.input[1].content.filter(part => part.type === "input_image").length, 5);
  assert.ok(h.elapsed() < budget.maxDurationMs);
  assert.equal(budget.calls, 1);
  assert.deepEqual(h.accounting, { reserved: 2, committed: 1, rolledBack: 1 });
});

for (const direct of [true, false]) test(`Agent preserves a writing fallback after a Mistral timeout with direct transport ${direct}`, async () => {
  const h = runtime({ direct, http: (_request, index) => index === 0
    ? { durationMs: 64_000 } : { durationMs: 17_000 } });
  const gateway = h.load("lib/aiGatewayClient.ts") as typeof import("../../lib/aiGatewayClient.ts");
  const policy = h.load("lib/aiGatewayPolicy.ts") as typeof import("../../lib/aiGatewayPolicy.ts");
  const budget = policy.createAiOperationBudget("agent.publish", { maxDurationMs: 28_000 });
  await gateway.aiGenerateJSON({ feature: "agent.publish", engine: "mistral", system: "JSON", input: "Projet", images: FIVE_IMAGES, timeoutMs: 64_000, budget });
  assert.match(h.requests[0].model, /mistral/i);
  assert.equal(h.requests.length, 2);
  assert.ok(h.requests[1].timeoutMs >= 17_000);
  assert.match(JSON.stringify(h.diagnostics), /transport failed/);
  assert.deepEqual(h.errors, []);
  assert.ok(h.elapsed() < 28_000);
  assert.equal(budget.calls, 1);
  assert.deepEqual(h.accounting, { reserved: 2, committed: 1, rolledBack: 1 });
});

test("a terminal provider timeout keeps an error without logging the raw transport detail", async () => {
  const h = runtime({ http: () => ({ durationMs: 200, error: new Error("Request timed out confidential-test") }) });
  const gateway = h.load("lib/aiGatewayClient.ts") as typeof import("../../lib/aiGatewayClient.ts");
  await assert.rejects(gateway.aiGenerateJSON({ feature: "agent.publish", engine: "mistral",
    system: "JSON", input: "Projet", allowProviderFallback: false, retries: 0 }), /timed out/);
  assert.match(JSON.stringify(h.errors), /transport unavailable after attempts/);
  assert.doesNotMatch(JSON.stringify(h.diagnostics), /confidential-test/);
});

function repairFailureScenario(options: { unsafe?: "missing" | "meta" | "language"; errorCode?: string; errorMessage?: string } = {}) {
  const h = runtime({ direct: true, http: (request, index) => {
    if (index === 0) return { durationMs: 64_000 };
    if (index === 1) {
      const value = publicationPayload(requestedChannels(request), true);
      if (options.unsafe === "missing") value.versions.facebook.content = "";
      if (options.unsafe === "meta") value.versions.facebook.content = "La description doit rester claire et cette publication peut servir à présenter un message. ".repeat(4);
      if (options.unsafe === "language") value.versions.facebook.content = "我们为您的项目提供服务和质量。".repeat(15);
      return { durationMs: 32_000, value };
    }
    assert.equal(index, 2, "quality repair remains one call on the recovered direct transport");
    return options.errorCode
      ? { durationMs: 100, error: Object.assign(new Error(options.errorMessage || "Request timed out while checking the guard."), { code: options.errorCode }) }
      : { durationMs: 30_000 };
  } });
  const generation = h.load("lib/boosterPublishGeneration.ts") as typeof import("../../lib/boosterPublishGeneration.ts");
  const result = generation.generateSharedBoosterPosts({
    idea: "Préparer mon projet avec notre équipe.", theme: "conseil", channels: [...NINE_CHANNELS], preferredEngine: "anthropic",
    ctaDefaults: CTA_DEFAULTS, profile: {}, business: { emoji_level: "none", ai_length: "long" }, imagesForAI: FIVE_IMAGES,
  });
  return { h, result };
}

test("an optional length repair timing out retains all nine already safe primary versions inside 100s", async () => {
  const { h, result } = repairFailureScenario();
  const output = await result;
  assert.equal(Object.keys(output.versions).length, 9);
  assert.equal(output.versions.facebook?.content, publicationPayload(["facebook"], true).versions.facebook.content);
  assert.deepEqual(output.recoveredChannels, []);
  assert.equal(h.requests.length, 3);
  assert.ok(h.elapsed() < 100_000);
  assert.deepEqual(h.accounting, { reserved: 3, committed: 1, rolledBack: 2 });
});

for (const unsafe of ["missing", "meta", "language"] as const) test(`a repair timeout never returns primary content with a ${unsafe} safety defect`, async () => {
  const { h, result } = repairFailureScenario({ unsafe });
  await assert.rejects(result);
  assert.ok(h.elapsed() < 100_000);
});

for (const errorCode of ["ai_operation_budget_exceeded", "ai_gateway_account_limit_reached", "ai_gateway_guard_unavailable", "ai_gateway_auth", "ai_gateway_rate_limit", "ai_quota_reached"]) test(`optional repair does not suppress ${errorCode}, even with timeout text in its message`, async () => {
  const { result } = repairFailureScenario({ errorCode });
  await assert.rejects(result, (error: unknown) => Boolean(error && typeof error === "object" && "code" in error && error.code === errorCode));
});

for (const errorCode of ["ai_quota_reached", "ai_quota_unavailable"]) test(`optional repair keeps ${errorCode} blocking without relying on timeout wording`, async () => {
  const { result } = repairFailureScenario({ errorCode, errorMessage: "La protection du quota IA bloque cette action." });
  await assert.rejects(result, (error: unknown) => Boolean(error && typeof error === "object" && "code" in error && error.code === errorCode));
});
