import type { AiMediaGenerationRequest } from "./aiMediaGenerationContracts.ts";
import type { AiMediaCreativePlan } from "./aiMediaCreativePlan.ts";

function compact(value: unknown, length = 300) {
  if (typeof value !== "string") return "";
  const text = value.replace(/\s+/g, " ").trim();
  return text.length <= length ? text : text.slice(0, length).replace(/\s+\S*$/, "").trim();
}

// Old frozen slots only have the social writer's brief, sometimes normalized
// to one line or truncated. Extract a subject, never pass that brief verbatim.
export function inrAgentVisualSubject(idea: string, focus?: unknown): string {
  const item = (focus && typeof focus === "object" ? focus : {}) as Record<string, unknown>;
  const source = idea.replace(/\s+/g, " ").trim();
  const professional = item.source === "professional_idea" ? compact(item.subject) : "";
  const priority = source.match(/^IDÉE PRIORITAIRE FOURNIE PAR LE PROFESSIONNEL\s*:\s*(.+?)(?= Préparer une publication\b|$)/iu)?.[1];
  const service = compact(item.service) || source.match(/prestation ciblée\s*«\s*([^»]+)»/iu)?.[1];
  const subject = compact(item.subject) || source.match(/traite le sujet\s*«\s*([^»]+)»/iu)?.[1];
  // The business focus often includes a generic sales promise after the
  // service. The scene illustrates the work itself. The caption carries it.
  const legacy = source.split(/(?:FOCUS ÉDITORIAL|PLAN ÉDITORIAL|RÉGÉNÉRATION (?:GLOBALE|DU MÉDIA)|CARROUSEL COHÉRENT|SÉRIE COHÉRENTE\s*:\s*image \d+\/\d+|IMAGE \d+ SUR \d+|Choisir un angle nettement différent)/iu)[0];
  const job = legacy.match(/professionnel\s+(.+?)(?= dans la zone| à | : |, sans |, avec |$)/iu)?.[1];
  const fallback = /^Préparer une publication/iu.test(legacy) ? job : legacy;
  const topic = compact(professional || priority || service || subject || fallback);
  return topic || "L’activité professionnelle en situation réelle";
}

export type InrAgentVisualContext = {
  focus?: unknown;
  index?: number;
  count?: number;
  regenerate?: boolean;
};

export function projectInrAgentVisualRequest(request: AiMediaGenerationRequest, context: InrAgentVisualContext) {
  const { count = 1, index = 0 } = context;
  const variation = count <= 1 ? "" : index === 0 ? "Vue d’ensemble."
    : index === count - 1 ? "Montrer le résultat concret du geste."
    : "Gros plan sur un détail différent du même geste.";
  const subject = inrAgentVisualSubject(request.idea, context.focus);
  const scene = request.kind === "video"
    ? "Filmer le sujet en action, plein cadre en mouvement continu. Aucun écrit ni bandeau dans les plans. Surfaces unies, écrans de dos ou flous."
    : "Scène unique en plein cadre, geste ou objet en situation. Surfaces unies, écrans de dos ou flous.";
  return {
    ...request,
    idea: subject,
    aiInstruction: [
      scene,
      variation,
      context.regenerate ? "Changer le point de vue et la mise en scène." : "",
      request.inspirationImages.length ? "Conserver les références obligatoires dans une nouvelle mise en scène." : "",
    ].filter(Boolean).join(" "),
    withText: false,
    textMode: "none" as const,
    withSubtitles: false,
    textKeywords: [],
    exactText: "",
  };
}

// The narration keeps the full plan. Only visual beats reach the shot builder,
// including providers that derive the action from the title or the previous act.
export function inrAgentVisualPlan(plan: AiMediaCreativePlan): AiMediaCreativePlan {
  return {
    ...plan, headline: "", subline: "", cta: "",
    scenes: plan.scenes.map((scene, index, scenes) => ({
      ...scene, eyebrow: "", title: "", body: "", spokenLine: "", spokenReply: "", spokenTurns: [],
      visualBrief: index === 0 ? "Start on the subject in action, full bleed. Use plain surfaces and keep displays out of focus."
        : index === scenes.length - 1 ? "Reveal the concrete result of that action in the same setting."
        : "Follow the next step of the action from a closer angle.",
    })),
  };
}
