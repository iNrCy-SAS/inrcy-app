"use client";

import { isChannelReleased } from "../../../lib/socialChannelRelease.ts";
import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useDashboardViewerAccess } from "../_components/DashboardViewerAccessProvider";
import { useDashboardUnsavedNavigation } from "../_components/DashboardUnsavedNavigationProvider";
import { useInrAssistantScreen } from "../_components/DashboardAssistantScreenContext";

export type DashboardPanelName =
  "contact" | "profil" | "preferences" | "inrbadge" | "compte" | "activite" | "ia" | "ai_memory" | "abonnement" | "factures" | "mails" | "agenda" | "site_web" | "instagram" | "threads" | "snapchat" | "bluesky" | "dailymotion" | "linkedin" | "x" | "gmb" | "inr_search" | "facebook" | "tiktok" | "youtube_shorts" | "pinterest" | "legal" | "rgpd" | "inertie" | "boutique" | "notifications" | "parrainage" | "documents";

const PANEL_RETURN_QUERY_KEYS = ["linked", "ok", "error", "message", "warning", "toast", "activated", "skipped", "panelSource", "profileSection", "premium", "ig_login"];

export function useDashboardPanelRouting() {
  const { metaPilotEnabled, premiumSocialAccess, snapchatAccess, paidActionsLocked } = useDashboardViewerAccess();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { requestNavigation } = useDashboardUnsavedNavigation();
  const rawPanel = searchParams.get("panel");
  const urlPanel = !isChannelReleased(rawPanel, snapchatAccess) || (!premiumSocialAccess && (rawPanel === "snapchat" || rawPanel === "bluesky" || rawPanel === "dailymotion")) ? null : rawPanel === "threads" && !metaPilotEnabled ? null : rawPanel === "site_inrcy"
    ? "site_web"
    : rawPanel === "trustpilot"
    ? "inr_search"
    : rawPanel === "profil" || rawPanel === "activite" || rawPanel === "ai_memory" || rawPanel === "ia"
      ? null
      : rawPanel;
  // Le panneau visible doit changer dans le même rendu que l'action de
  // navigation. `window.history.replaceState` met bien l'URL à jour, mais
  // `useSearchParams` peut rester sur son ancien instantané jusqu'à une vraie
  // navigation Next (ou un rechargement). Cet état local est donc le miroir
  // immédiat de l'URL ; les navigations externes le resynchronisent ensuite.
  const [panel, setPanel] = useState<string | null>(urlPanel);

  useEffect(() => {
    setPanel(urlPanel);
  }, [urlPanel]);

  useEffect(() => {
    if (rawPanel === "profil" || rawPanel === "activite" || rawPanel === "ai_memory" || rawPanel === "ia") {
      router.replace(
        rawPanel === "profil"
          ? "/dashboard/adn-entreprise?tab=profile"
          : rawPanel === "activite"
            ? "/dashboard/adn-entreprise?tab=activity"
            : rawPanel === "ia"
              ? "/dashboard/configuration-ia"
              : "/dashboard/adn-entreprise",
        { scroll: false },
      );
      return;
    }
    if (rawPanel !== "trustpilot" && rawPanel !== "site_inrcy") return;
    const params = new URLSearchParams(searchParams.toString());
    params.set("panel", rawPanel === "site_inrcy" ? "site_web" : "inr_search");
    router.replace(`/dashboard?${params.toString()}`, { scroll: false });
  }, [rawPanel, router, searchParams]);

  const markPanelAsExplicitlyOpened = useCallback((name: DashboardPanelName) => {
    // Marqueur : panneau ouvert volontairement par l'utilisateur.
    try {
      sessionStorage.setItem("inrcy_panel_explicit_open", "1");
      sessionStorage.setItem("inrcy_last_panel", name);
    } catch {}
  }, []);

  const openPanel = useCallback(
    (name: DashboardPanelName) => {
      if (!isChannelReleased(name, snapchatAccess) || (!premiumSocialAccess && (name === "bluesky" || name === "snapchat" || name === "dailymotion"))) return;
      if (name === "threads" && !metaPilotEnabled) return;
      return requestNavigation(() => {
        if (name === "profil" || name === "activite" || name === "ai_memory" || name === "ia") {
          markPanelAsExplicitlyOpened(name);
          setPanel(null);
          router.push(
            name === "profil"
              ? "/dashboard/adn-entreprise?tab=profile"
              : name === "activite"
                ? "/dashboard/adn-entreprise?tab=activity"
                : name === "ia"
                  ? "/dashboard/configuration-ia"
                  : "/dashboard/adn-entreprise",
          );
          return;
        }
        const normalizedName = name;
        const params = new URLSearchParams(searchParams.toString());
        params.set("panel", normalizedName);
        markPanelAsExplicitlyOpened(normalizedName);
        setPanel(normalizedName);
        router.push(`/dashboard?${params.toString()}`, { scroll: false });
      });
    },
    [markPanelAsExplicitlyOpened, metaPilotEnabled, premiumSocialAccess, snapchatAccess, requestNavigation, router, searchParams]
  );

  const closePanel = useCallback(() => {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("panel");
    PANEL_RETURN_QUERY_KEYS.forEach((key) => {
      params.delete(key);
    });
    const qs = params.toString();
    // ✅ Quand on ferme, on remet le marqueur à zéro.
    // (Sinon un refresh pourrait relancer un panneau si une logique externe remet ?panel=...)
    try {
      sessionStorage.removeItem("inrcy_panel_explicit_open");
      sessionStorage.removeItem("inrcy_last_panel");
    } catch {}
    setPanel(null);
    router.replace(qs ? `/dashboard?${qs}` : "/dashboard", { scroll: false });
  }, [router, searchParams]);

  // ✅ Sécurité UX: si l'URL arrive avec ?panel=compte sans action explicite
  // (cas observé: refresh/connexion + ancienne URL), on ferme automatiquement.
  // ⚠️ On ne touche PAS aux panels utilisés comme retours OAuth/Stripe (abonnement, mails, etc.).
  useEffect(() => {
    if (panel !== "compte") return;
    if (paidActionsLocked) return;
    const panelSource = searchParams.get("panelSource");
    if (panelSource === "gps" || panelSource === "settings") return;
    try {
      const explicit = sessionStorage.getItem("inrcy_panel_explicit_open");
      if (explicit) return;
    } catch {
      // si sessionStorage indisponible, on ne force rien
      return;
    }
    closePanel();
  }, [panel, closePanel, searchParams, paidActionsLocked]);

  const goToModule = useCallback(
    (path: string) => {
      void requestNavigation(() => {
        // IMPORTANT: en allant dans un module, on VEUT arriver en haut de page.
        // On ne désactive donc PAS le scroll automatique de Next ici.
        router.push(path);
      });
    },
    [requestNavigation, router]
  );

  const visiblePanel = !isChannelReleased(panel, snapchatAccess) || (!premiumSocialAccess && (panel === "snapchat" || panel === "bluesky" || panel === "dailymotion")) ? null : panel === "threads" && !metaPilotEnabled ? null : panel;
  useInrAssistantScreen(visiblePanel ? { panel: visiblePanel } : null);
  return { panel: visiblePanel, openPanel, closePanel, goToModule };
}
