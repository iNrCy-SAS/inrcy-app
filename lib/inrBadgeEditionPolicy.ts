import {
  hasPremiumDashboardAccess,
  isStandardDashboardEdition,
  type DashboardEdition,
} from "./dashboardEdition.ts";
import type { InrBadgeShareSettings } from "./inrBadgeSettings.ts";

function clean(value: unknown): string {
  return String(value ?? "").trim();
}

export function effectiveInrBadgeShareSettings(
  settings: InrBadgeShareSettings,
  edition: DashboardEdition,
): InrBadgeShareSettings {
  if (hasPremiumDashboardAccess(edition)) return settings;
  return { ...settings, appointment: false };
}

export function canUseInrBadgeAppointments(
  edition: DashboardEdition,
  settings: InrBadgeShareSettings,
): boolean {
  return hasPremiumDashboardAccess(edition) && settings.appointment === true;
}

export function resolveInrBadgePublicEmail({
  edition,
  profileEmail,
  selectedMailAccountEmail,
}: {
  edition: DashboardEdition;
  profileEmail: unknown;
  selectedMailAccountEmail?: unknown;
}): string {
  const normalizedProfileEmail = clean(profileEmail);
  if (isStandardDashboardEdition(edition)) return normalizedProfileEmail;
  return clean(selectedMailAccountEmail) || normalizedProfileEmail;
}

export function getInrBadgeLeadPresentation(edition: DashboardEdition, language: "fr" | "tr" = "fr") {
  const turkish = language === "tr";
  if (isStandardDashboardEdition(edition)) {
    return {
      ctaLabel: turkish ? "İstatistiklerimi görüntüle" : "Voir mes statistiques",
      ctaPath: "/dashboard/stats",
      emailActionLabel: turkish ? "iNr’Stats’ı görüntüle" : "Voir iNr’Stats",
      emailFooter: turkish
        ? "Bu kişi iNr’Badge istatistiklerinize dâhil edildi. İletişim bilgilerini bu e-postada bulabilirsiniz."
        : "Ce contact est comptabilisé dans vos statistiques iNr’Badge. Ses coordonnées sont reprises dans cet email.",
    } as const;
  }

  return {
    ctaLabel: turkish ? "CRM’yi aç" : "Ouvrir le CRM",
    ctaPath: "/dashboard/crm",
    emailActionLabel: turkish ? "iNr’CRM’yi aç" : "Ouvrir iNr’CRM",
    emailFooter: turkish ? "Bu kişi iNrCy CRM listenize de otomatik olarak eklendi." : "Ce contact a aussi été ajouté automatiquement dans votre CRM iNrCy.",
  } as const;
}
