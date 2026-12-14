import { AI_MEDIA_PUBLIC_ERROR_CATALOG } from "./aiMediaGenerationPublicErrors.ts";

const SAFETY_CODES = [
  "AI_MEDIA_CONTENT_POLICY_REJECTED", "AI_MEDIA_REFERENCE_POLICY_REJECTED",
  "AI_MEDIA_AUDIO_SAFETY_FILTERED", "AI_MEDIA_VIDEO_SAFETY_FILTERED",
] as const;

const PUBLIC_PREPARATION_MESSAGES = new Map([
  ["INR_AGENT_PUBLICATION_WRITER_TIMEOUT", "publication_preparation_writer_timeout"],
  ["La rédaction de la publication a dépassé le délai. Les médias déjà créés sont conservés.", "publication_preparation_writer_timeout"],
  ["Aucun import disponible. Ajoutez une photo ou une vidéo dans la médiathèque.", "publication_library_unavailable"],
  ["Aucun média importé ne convient aux canaux choisis. Ajoutez un fichier compatible ou modifiez les canaux.", "publication_library_no_compatible_channel"],
  ["Le média importé n’a pas pu être analysé.", "agent_publication_media_unreadable"],
  ["inr_agent_image_bank_unavailable", "publication_preparation_bank_unavailable"],
  ["La banque iNrCy ne contient actuellement aucune image Magnific disponible pour ce métier.", "publication_preparation_bank_unavailable"],
  ["inr_agent_ai_media_credit_reconciliation_required", "publication_preparation_credit_reconciliation_required"],
  ["INR_AGENT_AI_MEDIA_CREDIT_RECONCILIATION_REQUIRED", "publication_preparation_credit_reconciliation_required"],
  ["Le média déjà créé est conservé. Sa reprise nécessite une vérification par l’assistance.", "publication_preparation_credit_reconciliation_required"],
  ["Le média de cette publication n’a pas pu être préparé. Réessayez dans quelques instants.", "publication_preparation_media_unavailable"],
  ["Le média avec vos références obligatoires n’a pas pu être préparé. Vérifiez Réglages — Publier, puis reprenez la génération.", "publication_preparation_reference_unavailable"],
  ["Le carrousel doit contenir ses trois images avant validation. La préparation sera reprise sans regénérer les images déjà obtenues.", "publication_preparation_carousel_incomplete"],
  ["Le carrousel doit contenir ses cinq images avant validation. La préparation sera reprise sans regénérer les images déjà obtenues.", "publication_preparation_carousel_incomplete"],
]);

/** Match only canonical public copy or a known code; diagnostics are never UI text. */
export function inrAgentPublicationFailurePublicCode(value: unknown) {
  if (typeof value !== "string") return null;
  const message = value.trim();
  for (const [code, entry] of Object.entries(AI_MEDIA_PUBLIC_ERROR_CATALOG)) {
    if (message === code || message === `${entry.reason} ${entry.action}`) return code;
  }
  return null;
}

export function inrAgentPublicationFailureMessageKey(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  for (const code of SAFETY_CODES) {
    const entry = AI_MEDIA_PUBLIC_ERROR_CATALOG[code];
    if (text === code || text === `${entry.reason} ${entry.action}`) return "publication_preparation_content_rejected";
  }
  return PUBLIC_PREPARATION_MESSAGES.get(text) ?? null;
}
