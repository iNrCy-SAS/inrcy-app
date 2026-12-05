import { readAgentPublicationPreparationSource } from "../inragent/prepare-publication-sources.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";

const ROOT = resolve(import.meta.dirname, "../..");

function read(rel: string) {
  return readFileSync(join(ROOT, rel), "utf8");
}

function walk(relDir: string): string[] {
  const abs = join(ROOT, relDir);
  return readdirSync(abs, { withFileTypes: true }).flatMap((entry) => {
    const rel = join(relDir, entry.name);
    if (entry.name === "node_modules" || entry.name === ".next") return [];
    if (entry.isDirectory()) return walk(rel);
    return entry.isFile() ? [rel.replaceAll("\\", "/")] : [];
  });
}

function allowedGoogleFilesOriginLiteral(file: string, text: string) {
  if (file !== "lib/aiVideoProviderGoogleOmni.ts") return null;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const references: ts.Identifier[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && node.text === "GOOGLE_FILES_ORIGIN") references.push(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  // This is a Files download boundary, never a provider-wide exception. A new
  // use of the same constant (including text generation) must fail this scan.
  if (references.length !== 3) return null;
  const declaration = references.find(node => ts.isVariableDeclaration(node.parent));
  const initializer = declaration && (declaration.parent as ts.VariableDeclaration).initializer;
  if (!initializer || !ts.isStringLiteral(initializer) || initializer.text !== "https://generativelanguage.googleapis.com") return null;
  const enclosingFunction = (node: ts.Node) => {
    for (let ancestor = node.parent; ancestor; ancestor = ancestor.parent) {
      if (ts.isFunctionDeclaration(ancestor)) return ancestor.name?.text;
    }
    return undefined;
  };
  const originGuard = references.find(node =>
    ts.isBinaryExpression(node.parent) && node.parent.right === node &&
    node.parent.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
    node.parent.left.getText(source) === "url.origin" &&
    enclosingFunction(node) === "googleFileNameFromUri");
  const downloadRoute = references.find(node =>
    ts.isTemplateSpan(node.parent) && node.parent.expression === node &&
    enclosingFunction(node) === "googleDownloadUrlFromUri" &&
    node.parent.parent.getText(source) === "`${GOOGLE_FILES_ORIGIN}/v1beta/${name}:download?alt=media`");
  return originGuard && downloadRoute ? { start: initializer.getStart(source), end: initializer.end } : null;
}

function directProviderEndpointHits(file: string, text: string) {
  const providerPattern = /api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|api\.mistral\.ai|api\.x\.ai|api\.perplexity\.ai|api\.deepseek\.com/g;
  const allowedDownloadOrigin = allowedGoogleFilesOriginLiteral(file, text);
  return [...text.matchAll(providerPattern)]
    .filter(match => !allowedDownloadOrigin || match.index < allowedDownloadOrigin.start || match.index >= allowedDownloadOrigin.end)
    .map(match => ({ file, match: match[0] }));
}

test("content and vision generation are Gateway-first with one centralized OpenAI emergency fallback", () => {
  const client = read("lib/aiGatewayClient.ts");
  const config = read("lib/aiGatewayConfig.ts");
  assert.match(config, /ai-gateway\.vercel\.sh\/v1/);
  assert.match(client, /https:\/\/api\.openai\.com\/v1/);
  assert.match(client, /transport:\s*"openai_direct"/);
  assert.match(client, /store:\s*false/);
  assert.match(client, /OPENAI_API_KEY/);
  assert.doesNotMatch(client, /OPENAI_MODEL|OPENAI_VISION_MODEL/);
});

test("only centralized OpenAI fallback and the bounded Omni Files download are allowed; transcription stays on Gateway", () => {
  const hits: Array<{ file: string; match: string }> = [];

  for (const file of [...walk("app"), ...walk("lib")]) {
    const text = read(file);
    hits.push(...directProviderEndpointHits(file, text));
  }

  assert.deepEqual(hits, [
    { file: "lib/aiGatewayClient.ts", match: "api.openai.com" },
  ]);
  const transcription = read("lib/aiGatewayTranscription.ts");
  const config = read("lib/aiGatewayConfig.ts");
  assert.match(config, /v4\/ai\/transcription-model/);
  assert.match(transcription, /ai-model-id/);
  assert.doesNotMatch(transcription, /OPENAI_API_KEY|api\.openai\.com/);
});

test("the Omni Files exception cannot hide direct text generation or spread to another module", () => {
  const providerFile = "lib/aiVideoProviderGoogleOmni.ts";
  const provider = read(providerFile);
  assert.deepEqual(directProviderEndpointHits(providerFile, provider), []);
  const directText = '\nfetch("https://generativelanguage.googleapis.com/v1beta/models/gemini:generateContent");';
  const aliasedDirectText = '\nfetch(`${GOOGLE_FILES_ORIGIN}/v1beta/models/gemini:generateContent`);';
  for (const source of [
    provider + directText,
    provider + aliasedDirectText,
    provider.replace(":download?alt=media", ":generateContent"),
  ]) {
    assert.deepEqual(directProviderEndpointHits(providerFile, source), [
      { file: providerFile, match: "generativelanguage.googleapis.com" },
    ]);
  }
  assert.deepEqual(directProviderEndpointHits("lib/anotherGenerator.ts", provider), [
    { file: "lib/anotherGenerator.ts", match: "generativelanguage.googleapis.com" },
  ]);
  assert.deepEqual(directProviderEndpointHits("lib/anotherGenerator.ts", 'fetch("https://api.anthropic.com/v1/messages");'), [
    { file: "lib/anotherGenerator.ts", match: "api.anthropic.com" },
  ]);
});

test("every aiGenerateJSON call is tagged and explicitly routed", () => {
  const callIssues: string[] = [];
  for (const file of [...walk("app"), ...walk("lib")]) {
    if (file === "lib/aiGatewayClient.ts") continue;
    const text = read(file);
    const callRegex = /aiGenerateJSON(?:<[^;\n]+?>)?\s*\(\s*\{/g;
    let match: RegExpExecArray | null;
    while ((match = callRegex.exec(text))) {
      const line = text.slice(0, match.index).split(/\r?\n/).length;
      const block = text.slice(match.index, match.index + 900);
      if (!/\bfeature\s*:/.test(block)) callIssues.push(`${file}:${line}:feature`);
      if (!/\bengine\s*:|\bmodel\s*:/.test(block)) callIssues.push(`${file}:${line}:routing`);
    }
  }
  assert.deepEqual(callIssues, []);
});

test("major iNrCy modules have distinct Gateway feature tags", () => {
  const expected = [
    "booster.publish",
    "agent.publish",
    "templates.generate",
    "agent.campaign",
    "mails.generate",
    "mails.attachment-image",
    "mails.attachment-video",
    "reviews.google",
    "agent.stats-report",
    "booster.transcript-cleanup",
  ];

  const sources = [
    "lib/aiGatewayClient.ts",
    "lib/boosterPublishGeneration.ts",
    "lib/templateAiGeneration.ts",
    "lib/aiAttachmentContext.ts",
    "app/api/agent/actions/prepare-publish/route.ts",
    "app/api/agent/actions/prepare-campaign/route.ts",
    "app/api/agent/actions/send-stats-report/route.ts",
    "app/api/booster/transcribe/route.ts",
    "app/api/e-reputation/google/generate-reply/route.ts",
    "app/api/mails/generate-ai/route.ts",
  ].map(read).join("\n");

  for (const feature of expected) {
    assert.match(sources, new RegExp(feature.replaceAll(".", "\\.")), `missing feature ${feature}`);
  }
});

test("iNrAgent shared generators identify Agent traffic explicitly", () => {
  assert.match(readAgentPublicationPreparationSource(), /aiFeature:\s*"agent\.publish"/);
  assert.match(read("app/api/agent/actions/prepare-campaign/route.ts"), /aiFeature:\s*"agent\.campaign"/);
});
