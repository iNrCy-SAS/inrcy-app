import { AI_MEDIA_PUBLIC_ERROR_CATALOG } from "./aiMediaGenerationPublicErrors.ts";

const SAFETY_CODES = [
  "AI_MEDIA_CONTENT_POLICY_REJECTED", "AI_MEDIA_REFERENCE_POLICY_REJECTED",
  "AI_MEDIA_AUDIO_SAFETY_FILTERED", "AI_MEDIA_VIDEO_SAFETY_FILTERED",
] as const;

const PUBLIC_PREPARATION_MESSAGES = new Map([
  ["INR_AGENT_TIKTOK_SETTINGS_REQUIRED", "publication_scheduling_tiktok_review"],
  ["TikTok attend la validation de ses paramètres avant programmation.", "publication_scheduling_tiktok_review"],
  ["INR_AGENT_ADMIN_AUTOMATIC_PUBLISH_FORBIDDEN", "publication_scheduling_permission_review"],
  ["Cette publication attend une validation manuelle.", "publication_scheduling_permission_review"],
  ["INR_AGENT_CHANNEL_REVIEW_REQUIRED", "publication_scheduling_channel_review"],
  ["Un canal sélectionné est vide ou attend sa validation.", "publication_scheduling_channel_review"],
  ["INR_AGENT_MEDIA_ENGINE_UNAVAILABLE", "publication_preparation_engine_unavailable"],
  ["inr_agent_media_engine_unavailable", "publication_preparation_engine_unavailable"],
  ["Aucun moteur disponible ne prend en charge cette combinaison de format, de références et de budget. Vérifiez Réglages — Publier.", "publication_preparation_engine_unavailable"],
  ["INR_AGENT_AI_MEDIA_RETRY_EXHAUSTED", "publication_preparation_attempts_exhausted"],
  ["inr_agent_ai_media_retry_exhausted", "publication_preparation_attempts_exhausted"],
  ["Les tentatives de création de ce média sont épuisées. Vérifiez les réglages avant de relancer la préparation.", "publication_preparation_attempts_exhausted"],
  ["INR_AGENT_AI_MEDIA_EXPIRED_REQUIRES_REVIEW", "publication_preparation_reservation_expired"],
  ["inr_agent_ai_media_expired_requires_review", "publication_preparation_reservation_expired"],
  ["La réservation de ce média a expiré. Vérifiez les médias déjà créés avant de relancer la préparation.", "publication_preparation_reservation_expired"],
  ["INR_AGENT_DAILYMOTION_SETTINGS_REQUIRED", "publication_scheduling_dailymotion_review"],
  ["Indiquez si la vidéo Dailymotion est destinée aux enfants avant programmation.", "publication_scheduling_dailymotion_review"],
  ["INR_AGENT_SCHEDULE_IMAGE_FORMAT", "publication_scheduling_format_review"],
  ["Vérifiez les formats des images avant de programmer la publication.", "publication_scheduling_format_review"],
  ["INR_AGENT_SCHEDULE_IMAGE_UNAVAILABLE", "publication_scheduling_image_review"],
  ["Remplacez les images indisponibles avant de programmer la publication.", "publication_scheduling_image_review"],
  ["INR_AGENT_SCHEDULE_TEXT_TOO_LONG", "publication_scheduling_text_review"],
  ["Raccourcissez les textes trop longs des canaux sélectionnés avant de programmer la publication.", "publication_scheduling_text_review"],
  ["Vérifiez la longueur des textes X et Pinterest avant de programmer la publication.", "publication_scheduling_text_review"],
  ["INR_AGENT_SCHEDULE_MEDIA_REQUIRED", "publication_scheduling_media_required"],
  ["Vérifiez les médias requis par les canaux sélectionnés avant de programmer la publication.", "publication_scheduling_media_required"],
  ["INR_AGENT_EDITORIAL_DATE_MISSING", "publication_scheduling_date_missing"],
  ["Vérifiez la date de la publication avant de la programmer.", "publication_scheduling_date_missing"],
  ["INR_AGENT_SCHEDULE_DUPLICATE", "publication_scheduling_duplicate"],
  ["Une publication similaire est déjà programmée. Vérifiez le planning avant de poursuivre.", "publication_scheduling_duplicate"],
  ["INR_AGENT_SCHEDULE_INPUT_REQUIRED", "publication_scheduling_input_required"],
  ["Vérifiez les réglages et les canaux de la publication avant de la programmer.", "publication_scheduling_input_required"],
  // Pending and exhausted schedules share the same technical codes. Only their exact public text distinguishes them.
  ["La programmation automatique a échoué à plusieurs reprises. Vérifiez la publication ou programmez-la manuellement.", "publication_scheduling_attempts_exhausted"],
  ["Programmation temporairement indisponible. Une nouvelle tentative est prévue.", "publication_scheduling_retry_pending"],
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
