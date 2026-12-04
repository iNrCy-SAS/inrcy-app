import assert from "node:assert/strict";
import test from "node:test";
import { createAiMediaRequestFingerprint } from "../../lib/aiMediaGenerationQuotaPolicy.ts";
import { resolveInrAgentMediaMix } from "../../lib/inrAgentMediaMix.ts";
import { buildInrAgentMediaGenerationRequest } from "../../lib/inrAgentMediaRequest.ts";
import { getInrAgentLegacyMediaFingerprint } from "../../lib/inrAgentMediaLegacyFingerprint.ts";
import type { AiMediaGenerationRequest } from "../../lib/aiMediaGenerationContracts.ts";

function request(): AiMediaGenerationRequest {
  return buildInrAgentMediaGenerationRequest({
    requestId: "inr-agent:frozen-publication:portrait:part:0",
    idea: "Montrer les étapes de la rénovation d'une cuisine sans chantier inventé.",
    theme: "realisations", kind: "image", outputFormat: "portrait",
    mediaMix: resolveInrAgentMediaMix({ kind: "image", theme: "realisations",
      studioMediaPreferencePercent: 80, maxVideoDurationSeconds: 8, seed: "frozen-publication:0" }),
  });
}

test("the pre-November-11 image fingerprint changes only the historical subject source and leaves the frozen request intact", () => {
  const current = request(), before = structuredClone(current);
  const historical = { ...current, subjectSource: "custom" };
  assert.equal(getInrAgentLegacyMediaFingerprint(current),
    createAiMediaRequestFingerprint({ contract: "inrcy-agent-ai-media-v1", request: historical }));
  assert.notEqual(getInrAgentLegacyMediaFingerprint(current),
    createAiMediaRequestFingerprint({ contract: "inrcy-agent-ai-media-v1", request: current }));
  assert.deepEqual(current, before);
});

test("historical compatibility keeps the complete brief, reference roles, consent, format and requested text in the fingerprint", () => {
  const current = request(), expected = getInrAgentLegacyMediaFingerprint(current);
  const reference = { mimeType: "image/jpeg" as const, data: "unchanged-reference-bytes", name: "Référence",
    role: "product" as const, usage: "required" as const };
  const changes: Partial<AiMediaGenerationRequest>[] = [
    { idea: "Un autre chantier" }, { format: "story" }, { requestId: `${current.requestId}:part:1` },
    { identityConsent: true }, { teamVideoProviderConsent: "heygen-avatar" },
    { inspirationImages: [reference] }, { identityReferenceSetId: "agent:another-reference-set" },
    { withText: true, textMode: "exact", exactText: "Prix exact : 149 €" }, { logoMode: "none" },
  ];
  for (const change of changes) assert.notEqual(getInrAgentLegacyMediaFingerprint({ ...current, ...change }), expected);
  const withReference = { ...current, inspirationImages: [reference] };
  assert.notEqual(getInrAgentLegacyMediaFingerprint(withReference),
    getInrAgentLegacyMediaFingerprint({ ...withReference, inspirationImages: [{ ...reference, role: "environment" }] }));
  assert.notEqual(getInrAgentLegacyMediaFingerprint(withReference),
    getInrAgentLegacyMediaFingerprint({ ...withReference, inspirationImages: [{ ...reference, usage: "inspiration" }] }));
  assert.notEqual(getInrAgentLegacyMediaFingerprint(withReference),
    getInrAgentLegacyMediaFingerprint({ ...withReference, inspirationImages: [{ ...reference, data: "changed-reference-bytes" }] }));
});

test("historical image compatibility cannot broaden into Studio, free creation, video or arbitrary subject sources", () => {
  const current = request();
  const unsupported: Partial<AiMediaGenerationRequest>[] = [
    { source: "studio" }, { inputMode: "legacy" }, { creationMode: "free" },
    { kind: "video" }, { operation: "modify" }, { subjectSource: "profile" }, { subjectSource: "custom" },
  ];
  for (const change of unsupported) assert.equal(getInrAgentLegacyMediaFingerprint({ ...current, ...change }), null);
});
