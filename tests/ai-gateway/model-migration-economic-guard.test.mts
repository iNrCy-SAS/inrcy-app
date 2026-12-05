import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

import { getAiEngineOption } from "../../lib/aiEnginePreference.ts";

const source = readFileSync(new URL("../../lib/aiGatewayEconomics.ts", import.meta.url), "utf8");
const output = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

type Economics = {
  resolveAiGatewayGuardPricing: (model: string) => {
    source: string;
    pricing: { inputUsdPerMillion: number; outputUsdPerMillion: number };
  };
  estimateAiGatewayCostMicroUsd: (model: string, usage: { inputTokens: number; outputTokens: number }) => number;
};

function economics(pricing: Record<string, unknown>) {
  const moduleRecord = { exports: {} };
  new Function("module", "exports", "require", "process", output)(
    moduleRecord, moduleRecord.exports,
    (specifier: string) => {
      assert.equal(specifier, "server-only");
      return {};
    },
    { env: { AI_GATEWAY_MODEL_PRICING_JSON: JSON.stringify(pricing) } },
  );
  return moduleRecord.exports as Economics;
}

test("migrated Grok and Sonar retain the monetary guard when deployment pricing only lists retired IDs", () => {
  const guard = economics({
    "spacexai/grok-4.1-fast-non-reasoning": { inputUsdPerMillion: 0.2, outputUsdPerMillion: 0.5 },
    "perplexity/sonar-pro": { inputUsdPerMillion: 3, outputUsdPerMillion: 15 },
  });
  for (const engine of ["xai", "perplexity"]) {
    const model = getAiEngineOption(engine).model;
    assert.deepEqual(guard.resolveAiGatewayGuardPricing(model), {
      source: "conservative_fallback",
      pricing: { inputUsdPerMillion: 10, outputUsdPerMillion: 30 },
    });
    assert.equal(guard.estimateAiGatewayCostMicroUsd(model, { inputTokens: 1_000, outputTokens: 2_000 }), 70_000);
  }
});

test("explicit pricing for the current model remains authoritative without changing client credits", () => {
  const model = getAiEngineOption("xai").model;
  const guard = economics({ [model]: { inputUsdPerMillion: 1.25, outputUsdPerMillion: 2.5 } });
  assert.deepEqual(guard.resolveAiGatewayGuardPricing(model), {
    source: "configured", pricing: { inputUsdPerMillion: 1.25, outputUsdPerMillion: 2.5 },
  });
  assert.equal(guard.estimateAiGatewayCostMicroUsd(model, { inputTokens: 1_000, outputTokens: 2_000 }), 6_250);
});

test("legacy deployment model IDs resolve to the current engine without changing saved preferences", () => {
  const configSource = readFileSync(new URL("../../lib/aiGatewayConfig.ts", import.meta.url), "utf8");
  const configOutput = ts.transpileModule(configSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const moduleRecord = { exports: {} };
  new Function("module", "exports", "require", configOutput)(
    moduleRecord, moduleRecord.exports,
    (specifier: string) => {
      if (specifier === "server-only") return {};
      assert.equal(specifier, "@/lib/aiEnginePreference");
      return { getAiEngineOption };
    },
  );
  const { normalizeGatewayModelId } = moduleRecord.exports as { normalizeGatewayModelId: (model: string) => string };
  assert.equal(normalizeGatewayModelId("spacexai/grok-4.1-fast-non-reasoning"), getAiEngineOption("xai").model);
  assert.equal(normalizeGatewayModelId("xai/grok-4.1-fast-non-reasoning"), getAiEngineOption("xai").model);
  assert.equal(normalizeGatewayModelId("perplexity/sonar-pro"), getAiEngineOption("perplexity").model);
  assert.equal(normalizeGatewayModelId(getAiEngineOption("xai").model), getAiEngineOption("xai").model);
  assert.equal(normalizeGatewayModelId(getAiEngineOption("perplexity").model), getAiEngineOption("perplexity").model);
});
