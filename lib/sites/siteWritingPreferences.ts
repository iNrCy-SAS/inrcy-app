import type { AiGenerationPreferences } from "../aiGenerationProfile";

type WritingPreferences = Pick<AiGenerationPreferences, "likedExample" | "likedExample2" | "customInstructions" | "forbiddenInstructions">;

// Only these public writing techniques leave the server. An example may
// contain a customer's name, internal numbers or a confidential announcement.
const techniques = [
  ["phrases courtes", /phrases? courtes?|short sentences?/u],
  ["phrases développées", /phrases? (?:longues?|développées?)|long sentences?/u],
  ["voix active", /voix active|active voice/u],
  ["voix passive", /voix passive|passive voice/u],
  ["jargon", /jargon/u],
  ["superlatifs", /superlatifs?|superlatives?/u],
  ["humour", /humour|humor/u],
  ["émojis", /[eé]mojis?/u],
  ["points d’exclamation", /points? d['’]exclamation|exclamation (?:points?|marks?)/u],
  ["questions directes", /questions? (?:directes?|ouvertes?)|direct questions?/u],
  ["exemples concrets", /exemples? (?:concrets?|pratiques?)|concrete examples?/u],
  ["anglicismes", /anglicismes?|anglicisms?/u],
  ["listes à puces", /(?:listes? (?:à|de) puces|bullet (?:points?|lists?))/u],
  ["jeux de mots", /jeux? de mots|wordplay/u],
] as const;

export function siteWritingPreferences(preferences: WritingPreferences) {
  const examples = [preferences.likedExample, preferences.likedExample2]
    .map(example => example?.trim()).filter((example): example is string => Boolean(example));
  const sentences = examples.flatMap(example => example.split(/(?<=[.!?…])\s+|\n+/u))
    .filter(sentence => (sentence.match(/\p{L}+/gu) ?? []).length >= 3);
  const words = sentences.reduce((count, sentence) => count + (sentence.match(/\p{L}+/gu) ?? []).length, 0);
  const use = new Set<string>();
  const avoid = new Set<string>();
  function collect(input: string, forbidden: boolean) {
    // Keep negation scoped to a clause ("sans jargon, avec des exemples concrets").
    const clauses = input.toLowerCase().split(/[.,;:!?\n]+|\b(?:mais|but)\b/u);
    for (const clause of clauses) {
      for (const [label, pattern] of techniques) {
        const match = pattern.exec(clause);
        if (!match) continue;
        const prefix = clause.slice(0, match.index);
        const negative = /(?:\bsans\b|\bpas\b|\baucun\w*\b|\bjamais\b|(?:^|\s)[eé]vite[rz]?\b|\bno\b|\bavoid\b|\bwithout\b)/u.test(prefix);
        (forbidden || negative ? avoid : use).add(label);
      }
    }
  }
  collect(preferences.customInstructions ?? "", false);
  collect(preferences.forbiddenInstructions ?? "", true);
  for (const label of avoid) use.delete(label);
  if (!sentences.length && !use.size && !avoid.size) return undefined;
  return {
    ...(sentences.length ? { examples: {
      averageWordsPerSentence: Math.round(words / sentences.length),
      usesQuestions: sentences.some(sentence => sentence.includes("?")),
      usesExclamations: sentences.some(sentence => sentence.includes("!")),
      usesLists: examples.some(example => /^\s*[-•*]\s/mu.test(example)),
    } } : {}),
    ...(use.size ? { use: [...use] } : {}),
    ...(avoid.size ? { avoid: [...avoid] } : {}),
  };
}
