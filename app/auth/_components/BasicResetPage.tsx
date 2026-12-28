import { Suspense } from "react";
import type { Metadata } from "next";
import { BASIC_RESET_PRESENTATION_ROUTES } from "@/lib/basicNavigation";
import FinishEmailLinkClient from "./FinishEmailLinkClient";

const resetTitles = {
  fr: "Votre mot de passe iNrCy",
  en: "Your iNrCy password",
  es: "Tu contraseña de iNrCy",
  it: "La tua password iNrCy",
  de: "Dein iNrCy-Passwort",
  nl: "Je iNrCy-wachtwoord",
  pt: "A sua palavra-passe iNrCy",
  th: "รหัสผ่าน iNrCy ของคุณ",
  tr: "iNrCy parolanız",
  zh: "你的 iNrCy 密码",
} as const;

export function basicResetMetadata(path: keyof typeof BASIC_RESET_PRESENTATION_ROUTES): Metadata {
  return {
    title: resetTitles[BASIC_RESET_PRESENTATION_ROUTES[path]],
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

/** Only the presentation entry differs; the password recovery engine is shared. */
export default function BasicResetPage({ path }: { path: keyof typeof BASIC_RESET_PRESENTATION_ROUTES }) {
  return <Suspense fallback={null}>
    <FinishEmailLinkClient mode="reset" initialLanguage={BASIC_RESET_PRESENTATION_ROUTES[path]} navigationEntry="basique" />
  </Suspense>;
}
