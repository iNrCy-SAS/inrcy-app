/**
 * Different iNrCy workflows have intentionally different reasoning budgets.
 * Short editorial JSON must not spend its whole output allowance reasoning,
 * whereas a campaign plan benefits from a careful strategic pass before the
 * professional commits any advertising budget.
 */
export function resolveAiMediaEditorialReasoning(feature: string, model: string) {
  const id = model.trim().replace(/^openai\//, "");

  if (feature === "ads.generate" && /^gpt-6-(?:astra|sol|luna)$/.test(id)) {
    return { effort: "high" as const };
  }

  // Large 4 shares the output limit between reasoning and the final JSON.
  // Image-based publication drafts can otherwise finish with reasoning alone.
  if (["templates.generate", "sites.domains.suggest", "agent.publish", "booster.publish"].includes(feature)
    && model.trim() === "mistral/mistral-large-4") {
    return { effort: "low" as const };
  }

  const shortEditorialFeatures = ["media.image", "media.video", "agent.stats-report", "sites.domains.suggest"];
  // Gemini shares the output allowance between reasoning and JSON. Even a
  // single attachment can exhaust its 500 tokens before returning visible text.
  if (model.trim() === "google/gemini-3-flash"
    && [...shortEditorialFeatures, "booster.publish", "agent.publish", "mails.attachment-image", "business-dna.analyze"].includes(feature)) {
    return { effort: "low" as const };
  }
  if (!shortEditorialFeatures.includes(feature)) return undefined;
  if (!/^gpt-5\.6(?:-(?:luna|terra|sol))?$/.test(id)) return undefined;
  return { effort: "none" as const };
}
