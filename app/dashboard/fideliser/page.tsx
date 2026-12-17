"use client";
import { getClientUserFacingErrorMessage as getSafeClientErrorMessage } from "@/lib/userFacingErrors";

import { useLocale, useTranslations } from "next-intl";


import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import styles from "../../dashboard/dashboard.module.css";
import campaign from "../_components/CampaignHeader.module.css";
import b from "./fideliser.module.css";
import BaseModal from "../_components/WorkflowBaseModal";
import DetailSequenceNavigation from "../_components/DetailSequenceNavigation";
import ResponsiveActionButton from "../_components/ResponsiveActionButton";
import HelpButton from "../_components/HelpButton";
import DashboardToolHeading from "../_components/DashboardToolHeading";
import HelpModal from "../_components/HelpModal";
import { WEEKLY_GOALS, getGoalCopy } from "@/lib/weeklyGoals";
import { PROFILE_VERSION_EVENT, type ProfileVersionChangeDetail } from "@/lib/profileVersioning";
import { confirmInrcy } from "@/lib/inrcyDialog";
import { useUnsavedExitGuard } from "../_hooks/useUnsavedExitGuard";
import PersonalizationOverlay from "@/app/dashboard/personnalisation/PersonalizationOverlay";
import { MODULE_SNAPSHOT_KEYS, readModuleSnapshot, writeModuleSnapshot } from "@/lib/browserModuleSnapshotCache";
import BusinessDnaIcon from "../_components/BusinessDnaIcon";
import PublishDraftHeaderMenu from "../booster/publier/components/PublishDraftHeaderMenu";
import { loadWorkflowCampaignDraft, saveWorkflowCampaignState } from "../_lib/workflowCampaignState";


const InformerModal = dynamic(() => import("./components/informer/InformerModal"), {
  ssr: false,
  loading: () => <GrowthEditorLoading />,
});
const SuivreModal = dynamic(() => import("./components/suivre/SuivreModal"), {
  ssr: false,
  loading: () => <GrowthEditorLoading />,
});
const EnqueterModal = dynamic(() => import("./components/enqueter/EnqueterModal"), {
  ssr: false,
  loading: () => <GrowthEditorLoading />,
});

function GrowthEditorLoading() {
  const i18nT = useTranslations("growth");
  return <div style={{ padding: 24, textAlign: "center" }}>{i18nT("chargement_de_l_editeur_5a6e7fa2")}</div>;
}

type ActiveModal = null | "inform" | "thanks" | "satisfaction";
const FIDELISER_THEMES = ["inform", "thanks", "satisfaction"] as const;
type FideliserTheme = (typeof FIDELISER_THEMES)[number];

type WeeklySummary = {
  turbo?: { multiplier: number; connectedCount: number; totalChannels: number };
  missions?: {
    weeklyFideliserUse?: { done: boolean; gained: number; projected: number };
  };
};
type FideliserMetricsSnapshot = { metrics: any; weeklySummary: WeeklySummary | null };

export default function FideliserPage() {
  const i18nT = useTranslations("growth");
  const locale = useLocale();
  const router = useRouter();
  const [helpOpen, setHelpOpen] = useState(false);
  const personalizeT = useTranslations("dashboard.personalization");
  const [personalizationOpen, setPersonalizationOpen] = useState(false);
  const [isMobileHeader, setIsMobileHeader] = useState(false);
  const [active, setActive] = useState<ActiveModal>(null);
  const workflowDraftActionRef = useRef<(() => Promise<void>) | null>(null);
  const [workflowDraftSaving, setWorkflowDraftSaving] = useState(false);
  const [workflowDraftLoading, setWorkflowDraftLoading] = useState(false);
  const [workflowDraftMessage, setWorkflowDraftMessage] = useState("");
  const [initialMetricsSnapshot] = useState<FideliserMetricsSnapshot | null>(() =>
    readModuleSnapshot<FideliserMetricsSnapshot>(MODULE_SNAPSHOT_KEYS.fideliserMetrics)?.data ?? null,
  );
  const [metrics, setMetrics] = useState<any>(() => initialMetricsSnapshot?.metrics ?? null);
  const [weeklySummary, setWeeklySummary] = useState<WeeklySummary | null>(() => initialMetricsSnapshot?.weeklySummary ?? null);
  const [metricsLoadedOnce, setMetricsLoadedOnce] = useState(() => Boolean(initialMetricsSnapshot));
  const searchParams = useSearchParams();

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 768px)");
    const update = () => setIsMobileHeader(mq.matches);
    update();
    mq.addEventListener?.("change", update);
    return () => mq.removeEventListener?.("change", update);
  }, []);

  const closeActiveModal = useCallback(() => setActive(null), []);

  const requestCloseActiveModal = useCallback(async () => {
    if (active) {
      const ok = await confirmInrcy({
        eyebrow: i18nT("modele_en_cours_12d87956"),
        title: i18nT("quitter_ce_modele_a8a7d73a"),
        message: i18nT("vous_avez_un_modele_en_cours_6354a6c4"),
        cancelLabel: i18nT("continuer_l_edition_0f0075bb"),
        confirmLabel: i18nT("quitter_3e4126f5"),
        variant: "danger",
      });
      if (!ok) return;
    }
    closeActiveModal();
  }, [active, closeActiveModal, i18nT]);

  useUnsavedExitGuard({
    active: Boolean(active),
    shouldBlock: Boolean(active),
    onConfirmExit: closeActiveModal,
    eyebrow: i18nT("modele_en_cours_12d87956"),
    title: i18nT("quitter_ce_modele_a8a7d73a"),
    message: i18nT("vous_avez_un_modele_en_cours_6354a6c4"),
    cancelLabel: i18nT("continuer_l_edition_0f0075bb"),
    confirmLabel: i18nT("quitter_3e4126f5"),
    variant: "danger",
  });

  useEffect(() => {
    const a = (searchParams?.get("action") || "").toLowerCase();
    const normalized = a === "informer" ? "inform" : a === "suivre" ? "thanks" : a === "enqueter" ? "satisfaction" : a;
    if (normalized === "inform" || normalized === "thanks" || normalized === "satisfaction") {
      setActive(normalized as ActiveModal);
    }
  }, [searchParams]);

  const refreshMetrics = useCallback(async () => {
    try {
      const [metricsRes, summaryRes] = await Promise.all([
        fetch("/api/fideliser/metrics?days=30", { cache: "no-store" as any }),
        fetch("/api/loyalty/weekly-summary", { cache: "no-store" as any }),
      ]);
      const nextMetrics = metricsRes.ok ? await metricsRes.json() : null;
      const nextWeeklySummary = summaryRes.ok ? await summaryRes.json() : null;
      if (nextMetrics !== null) setMetrics(nextMetrics);
      if (nextWeeklySummary !== null) setWeeklySummary(nextWeeklySummary);
      if (nextMetrics !== null && nextWeeklySummary !== null) {
        writeModuleSnapshot<FideliserMetricsSnapshot>(MODULE_SNAPSHOT_KEYS.fideliserMetrics, {
          metrics: nextMetrics,
          weeklySummary: nextWeeklySummary,
        });
      }
    } catch {
      // Le cache déjà affiché reste disponible pendant une coupure réseau.
    } finally {
      setMetricsLoadedOnce(true);
    }
  }, []);

  useEffect(() => {
    void refreshMetrics();
  }, [refreshMetrics]);

  useEffect(() => {
    const handleProfileVersionChange = (event: Event) => {
      const detail = (event as CustomEvent<ProfileVersionChangeDetail>).detail;
      if (!(detail?.field === "loyalty_version")) return;
      void refreshMetrics();
    };

    window.addEventListener(PROFILE_VERSION_EVENT, handleProfileVersionChange as EventListener);
    return () => {
      window.removeEventListener(PROFILE_VERSION_EVENT, handleProfileVersionChange as EventListener);
    };
  }, [refreshMetrics]);

  const activeThemeIndex = active ? FIDELISER_THEMES.indexOf(active as FideliserTheme) : -1;
  const switchActiveTheme = useCallback(async (direction: -1 | 1) => {
    if (activeThemeIndex < 0) return;
    const next = FIDELISER_THEMES[activeThemeIndex + direction];
    if (!next) return;
    const ok = await confirmInrcy({
      eyebrow: i18nT("modele_en_cours_12d87956"),
      title: i18nT("changer_de_theme_681e14d6"),
      message: i18nT("les_modifications_non_enregistrees_du_theme_b2a5284d"),
      cancelLabel: i18nT("continuer_l_edition_0f0075bb"),
      confirmLabel: i18nT("changer_de_theme_5113d95e"),
      variant: "warning",
    });
    if (!ok) return;
    setWorkflowDraftMessage("");
    workflowDraftActionRef.current = null;
    setActive(next);
  }, [activeThemeIndex, i18nT]);

  const metricsLoading = !metricsLoadedOnce;

  const data = useMemo(() => {
    const newsletter = metrics?.newsletter_mail ?? {};
    const thanks = metrics?.thanks_mail ?? {};
    const satisfaction = metrics?.satisfaction_mail ?? {};
    const n = (v: any) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
    const turbo = weeklySummary?.turbo?.multiplier ?? 1;
    const featureMissionDone = Boolean(weeklySummary?.missions?.weeklyFideliserUse?.done);
    const missionProjected = Number(weeklySummary?.missions?.weeklyFideliserUse?.projected ?? Math.round(10 * turbo));
    const featureGained = Number(weeklySummary?.missions?.weeklyFideliserUse?.gained ?? 0);
    const totalEarned = featureGained;

    const buildStatus = (done: number, goal: number) => {
      const copy = getGoalCopy(done, goal);
      return { label: copy.short, color: copy.tone, helper: copy.hint };
    };

    const buildMissionReward = (doneThisCard: number, missionDone: boolean, projected: number, gained: number) => {
      if (missionDone) {
        if (doneThisCard > 0) return i18nT("mission_earned_ui", { count: gained });
        return i18nT("mission_already_secured");
      }
      return i18nT("mission_projected_multiplier", { count: projected });
    };

    const buildMissionHelper = (doneThisCard: number, missionDone: boolean, fallback: string) => {
      if (missionDone && doneThisCard <= 0) return i18nT("action_no_more_ui");
      return fallback;
    };

    const informWeek = n(newsletter.week);
    const thanksWeek = n(thanks.week);
    const satisfactionWeek = n(satisfaction.week);
    const totalWeek = informWeek + thanksWeek + satisfactionWeek;
    const missionStatus = buildStatus(totalWeek, 1);

    const formatLastSend = (value: any) => {
      if (!value) return "—";
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return "—";
      return date.toLocaleDateString(locale, { day: "2-digit", month: "2-digit", year: "numeric" });
    };

    return {
      turbo,
      missions: {
        totalAvailable: missionProjected,
        totalEarned,
        completedCount: Number(featureMissionDone),
        featureDone: featureMissionDone,
        projectedFeature: missionProjected,
        totalWeek,
      },
      actions: [
        {
          key: "inform" as const,
          title: i18nT("informer_570ee22d"),
          desc: i18nT("inform_action_description"),
          accent: "cyan" as const,
          cta: i18nT("envoyer_e9ce243b"),
          status: { ...missionStatus, helper: buildMissionHelper(informWeek, featureMissionDone, missionStatus.helper) },
          reward: buildMissionReward(informWeek, featureMissionDone, missionProjected, featureGained),
        },
        {
          key: "thanks" as const,
          title: i18nT("suivre_7cca6c92"),
          desc: i18nT("follow_action_description"),
          accent: "purple" as const,
          cta: i18nT("envoyer_e9ce243b"),
          status: { ...missionStatus, helper: buildMissionHelper(thanksWeek, featureMissionDone, missionStatus.helper) },
          reward: buildMissionReward(thanksWeek, featureMissionDone, missionProjected, featureGained),
        },
        {
          key: "satisfaction" as const,
          title: i18nT("enqueter_4fd8cc8c"),
          desc: i18nT("survey_action_description"),
          accent: "pink" as const,
          cta: i18nT("envoyer_e9ce243b"),
          status: { ...missionStatus, helper: buildMissionHelper(satisfactionWeek, featureMissionDone, missionStatus.helper) },
          reward: buildMissionReward(satisfactionWeek, featureMissionDone, missionProjected, featureGained),
        },
      ],
      metrics: [
        {
          title: i18nT("informations_54937b3a"),
          variant: "campaign",
          month: n(newsletter.month),
          week: informWeek,
          goal: WEEKLY_GOALS.fideliser.inform,
          status: buildStatus(informWeek, WEEKLY_GOALS.fideliser.inform),
          channels: [
            { name: i18nT("sent_this_week"), value: informWeek },
            { name: i18nT("sent_this_month"), value: n(newsletter.month) },
            { name: i18nT("recipients_reached"), value: n(newsletter.sent) },
            { name: i18nT("last_sent"), value: formatLastSend(newsletter.last_sent_at) },
          ],
        },
        {
          title: i18nT("suivis_ba12ded5"),
          variant: "campaign",
          month: n(thanks.month),
          week: thanksWeek,
          goal: WEEKLY_GOALS.fideliser.thanks,
          status: buildStatus(thanksWeek, WEEKLY_GOALS.fideliser.thanks),
          channels: [
            { name: i18nT("sent_this_week"), value: thanksWeek },
            { name: i18nT("sent_this_month"), value: n(thanks.month) },
            { name: i18nT("recipients_reached"), value: n(thanks.sent) },
            { name: i18nT("last_sent"), value: formatLastSend(thanks.last_sent_at) },
          ],
        },
        {
          title: i18nT("enquetes_354b5a30"),
          variant: "campaign",
          month: n(satisfaction.month),
          week: satisfactionWeek,
          goal: WEEKLY_GOALS.fideliser.satisfaction,
          status: buildStatus(satisfactionWeek, WEEKLY_GOALS.fideliser.satisfaction),
          channels: [
            { name: i18nT("sent_this_week"), value: satisfactionWeek },
            { name: i18nT("sent_this_month"), value: n(satisfaction.month) },
            { name: i18nT("recipients_reached"), value: n(satisfaction.sent) },
            { name: i18nT("last_sent"), value: formatLastSend(satisfaction.last_sent_at) },
          ],
        },
      ],
      tips: [
        {
          title: i18nT("pour_mieux_informer_dae2682a"),
          lines: [
            { left: i18nT("tip_monthly_newsletter"), right: i18nT("tip_reminder") },
            { left: i18nT("tip_clear_subject"), right: i18nT("tip_more_opens") },
            { left: i18nT("tip_one_cta"), right: i18nT("tip_more_clicks") },
          ],
        },
        {
          title: i18nT("pour_mieux_suivre_4879e325"),
          lines: [
            { left: i18nT("tip_send_next_day"), right: i18nT("tip_better_timing") },
            { left: i18nT("tip_short_message"), right: i18nT("tip_quick_read") },
            { left: i18nT("tip_clear_next_step"), right: i18nT("tip_repeat_business") },
          ],
        },
        {
          title: i18nT("pour_mieux_enqueter_d1a88772"),
          lines: [
            { left: i18nT("tip_three_questions"), right: i18nT("tip_more_responses") },
            { left: i18nT("tip_targeted_review_request"), right: i18nT("tip_more_reviews") },
            { left: i18nT("tip_one_follow_up"), right: "x1.4" },
          ],
        },
      ],
    };
  }, [i18nT, locale, metrics, weeklySummary]);

  const saveWorkflowDraftFromHeader = useCallback(async () => {
    if (!workflowDraftActionRef.current || workflowDraftSaving) return;
    setWorkflowDraftSaving(true);
    setWorkflowDraftMessage("");
    try {
      await workflowDraftActionRef.current();
    } finally {
      setWorkflowDraftSaving(false);
    }
  }, [workflowDraftSaving]);

  const openWorkflowDraftFromHeader = useCallback(async (draftId: string) => {
    if (workflowDraftLoading) return;
    if (active) {
      const confirmed = await confirmInrcy({
        eyebrow: i18nT("saved_draft"),
        title: i18nT("open_this_draft"),
        message: i18nT("replace_current_state_with_draft"),
        cancelLabel: i18nT("continuer_l_edition_0f0075bb"),
        confirmLabel: i18nT("open_draft"),
        variant: "warning",
      });
      if (!confirmed) return;
    }
    setWorkflowDraftLoading(true);
    setWorkflowDraftMessage("");
    try {
      const draft = await loadWorkflowCampaignDraft(draftId);
      if (draft.kind !== "fideliser") throw new Error(i18nT("draft_wrong_module", { module: i18nT("fideliser_8fa9e4f1") }));
      const restoreKey = saveWorkflowCampaignState(draft);
      workflowDraftActionRef.current = null;
      if (draft.stage === "compose") {
        setActive(null);
        const query = new URLSearchParams({
          folder: draft.folder || "fidelisations",
          compose: "1",
          finalizer: "fideliser",
          workflow_kind: "fideliser",
          workflow_action: draft.action,
          workflow_return_key: restoreKey,
          track_kind: "fideliser",
          track_type: draft.trackType,
        });
        if (draft.templateKey) query.set("template_key", draft.templateKey);
        router.push(`/dashboard/mails?${query.toString()}`);
        return;
      }
      setActive(draft.action as ActiveModal);
      router.replace(
        `/dashboard/fideliser?action=${encodeURIComponent(draft.action)}&restore_key=${encodeURIComponent(restoreKey)}`,
        { scroll: false },
      );
    } catch (error) {
      setWorkflowDraftMessage(getSafeClientErrorMessage(error, i18nT("draft_open_failed")));
    } finally {
      setWorkflowDraftLoading(false);
    }
  }, [active, i18nT, router, workflowDraftLoading]);

  useEffect(() => {
    if (!active) setWorkflowDraftMessage("");
  }, [active]);

  return (
    <main className={`${styles.page} ${b.page}`}>

      {personalizationOpen ? <PersonalizationOverlay onClose={() => setPersonalizationOpen(false)} /> : null}

      <div style={{ filter: active ? "blur(10px)" : "none", opacity: active ? 0.55 : 1, transition: "filter 180ms ease, opacity 180ms ease", pointerEvents: active ? "none" : "auto" }} aria-hidden={active ? true : undefined}>
        <div className={b.container}>
          <header data-campaign-header className={[b.headerRow, campaign.header].join(" ")}>
            <DashboardToolHeading subtitle={<>{i18nT("faites_revenir_vos_clients_40a33c57")}{" "}<strong>{i18nT("3_actions_997cf6ea")}</strong>{i18nT("maintenant_4590a147")}</>}>
              <div className={b.titleLine}><span aria-hidden className={b.titleIcon}>💌</span><div className={styles.title}>{i18nT("fideliser_8fa9e4f1")}</div></div>
            </DashboardToolHeading>
            <section data-campaign-mission className={[styles.blockCard, b.missionBanner, campaign.mission, data.missions.featureDone ? b.missionBannerDone : b.missionBannerTodo].join(" ")}>
              <div className={[b.missionBannerLeft, campaign.goal].join(" ")}>
                <div className={b.heroEyebrow}>{i18nT("mission_fideliser_4c1796f6")}</div>
                <div className={b.missionBannerTitle}>{i18nT("1_action_semaine_af4d116e")}</div>
              </div>
              <div className={[b.missionBannerCenter, campaign.progress].join(" ")}>
                <span className={b.missionBannerProgress}>{metricsLoading ? <TinyLoader /> : `${data.missions.completedCount}/1`}</span>
                <span className={b.missionBannerState}>{metricsLoading ? i18nT("chargement_c7ac0481") : data.missions.featureDone ? i18nT("validee_2cc6c327") : i18nT("a_lancer_244bf2ef")}</span>
              </div>
              <div className={[b.missionBannerRight, campaign.points].join(" ")}>
                <span className={b.missionBannerUi}>{i18nT("jusqu_a_22ae04ef")}{" "}{metricsLoading ? <TinyLoader /> : `+${data.missions.totalAvailable}`} UI</span>
                <span className={b.missionBannerEarned}>{metricsLoading ? <TinyLoader /> : `+${data.missions.totalEarned}`} {" "}{i18nT("ui_gagnes_cb41480e")}</span>
              </div>
            </section>
            <div className={b.closeWrap}><div style={{ display: "flex", alignItems: "center", gap: 10 }}><HelpButton onClick={() => setHelpOpen(true)} title={i18nT("aide_fideliser_a1feee79")} /><ResponsiveActionButton desktopLabel={i18nT("propulser_2de43942")} mobileIcon="P" href="/dashboard/propulser" ariaLabel={i18nT("aller_vers_propulser_f020d44a")} title={i18nT("propulser_2de43942")} className={b.headerBtnBooster} /><Link href="/dashboard/mails?folder=fidelisations" aria-label={i18nT("aller_vers_inr_send_fidelisations_834d32a3")} title={i18nT("ouvrir_inr_send_d4b453c9")} className={`${b.inrSendHeaderShortcut} ${b.headerBtnInrSend}`}>
                    <span className={b.inrSendHeaderText}>{i18nT("inr_send_5c2a3e92")}</span>
                    <img className={b.inrSendHeaderLogo} src="/inrsend-logo-seul.png" alt="" aria-hidden />
                  </Link><ResponsiveActionButton desktopLabel={i18nT("fermer_5ab4ec64")} mobileIcon="✕" href="/dashboard" /></div></div>
          </header>

          <HelpModal open={helpOpen} title={i18nT("fideliser_8fa9e4f1")} onClose={() => setHelpOpen(false)}>
            <p style={{ marginTop: 0 }}>{i18nT("fideliser_vous_aide_a_faire_revenir_2dfec881")}</p>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              <li>{i18nT("restez_visible_apres_l_intervention_dd7b3122")}</li>
              <li>{i18nT("transformez_la_relation_client_en_recurrence_9c8a79b6")}</li>
              <li>{i18nT("debloquez_vos_ui_avec_le_multiplicateur_cd6abd6a")}</li>
            </ul>
            <div style={{ marginTop: 14, borderRadius: 14, padding: "12px 14px", border: "1px solid rgba(76,195,255,0.24)", background: "rgba(76,195,255,0.08)", lineHeight: 1.55 }}>
              <strong>{i18nT("toutes_vos_communications_sont_accessibles_dans_66e42690")}</strong><br />
              {i18nT("les_actions_lancees_depuis_fideliser_y_795ea881")}{" "}</div>
          </HelpModal>

          <div className={b.desktopOnly}>
            <section className={b.triRow} aria-hidden>
              <div className={[b.triItem, b.triCyan].join(" ")}><div className={b.triLabel}>INFORMER</div></div>
              <div className={[b.triItem, b.triPurple].join(" ")}><div className={b.triLabel}>SUIVRE</div></div>
              <div className={[b.triItem, b.triPink].join(" ")}><div className={b.triLabel}>{i18nT("enqueter_9f2b15ae")}</div></div>
            </section>
            <section className={b.rocketGrid}>
              {data.actions.map((a, idx) => {
                const m = data.metrics[idx];
                const tip = data.tips[idx];
                return (
                  <article key={a.key} className={b.rocketColumn}>
                    <ActionCard styles={styles} accent={a.accent} title={a.title} desc={a.desc} cta={a.cta} onClick={() => setActive(a.key)} />
                    <MetricCard styles={styles} title={m.title} month={m.month} channels={m.channels} loading={metricsLoading} />
                    <TipPanel styles={styles} title={tip.title} lines={tip.lines} />
                  </article>
                );
              })}
            </section>
          </div>

          <section className={b.mobileOnly}>
            {data.actions.map((a, idx) => {
              const m = data.metrics[idx];
              const tip = data.tips[idx];
              return (
                <div key={a.key} className={b.mobileGroup}>
                  <ActionCard styles={styles} accent={a.accent} title={a.title} desc={a.desc} cta={a.cta} onClick={() => setActive(a.key)} />
                  <details className={[b.accordion, b.mobileAccordion].join(" ")}>
                    <summary className={b.accordionSummary}>
                      <span>📊 {m.title}</span>
                      <span className={b.chev}>▾</span>
                    </summary>
                    <div className={b.accordionBody}>
                      <MetricCard styles={styles} title={m.title} month={m.month} channels={m.channels} loading={metricsLoading} />
                    </div>
                  </details>
                  <details className={[b.accordion, b.mobileAccordion].join(" ")}>
                    <summary className={b.accordionSummary}>
                      <span>💡 {tip.title}</span>
                      <span className={b.chev}>▾</span>
                    </summary>
                    <div className={b.accordionBody}>
                      <TipPanel styles={styles} title={tip.title} lines={tip.lines} />
                    </div>
                  </details>
                </div>
              );
            })}
          </section>
        </div>
      </div>

      {active && (
        <BaseModal
          title={active === "inform" ? i18nT("informer_570ee22d") : active === "thanks" ? i18nT("suivre_7cca6c92") : i18nT("enqueter_4fd8cc8c")}
          moduleLabel={i18nT("module_fideliser_b309c73d")}
          onClose={requestCloseActiveModal}
          titleOnLeftOnMobile
          hideModuleLabelOnMobile
          wideOnDesktop
          headerStatus={workflowDraftMessage ? <span style={{ fontSize: 12, fontWeight: 800 }}>{workflowDraftMessage}</span> : null}
          headerStatusMobileHidden
          headerActions={
            <>
              <DetailSequenceNavigation
                label={`${activeThemeIndex + 1} / ${FIDELISER_THEMES.length}`}
                canPrevious={activeThemeIndex > 0}
                canNext={activeThemeIndex >= 0 && activeThemeIndex < FIDELISER_THEMES.length - 1}
                onPrevious={() => switchActiveTheme(-1)}
                onNext={() => switchActiveTheme(1)}
                ariaLabel={i18nT("navigation_entre_les_themes_fideliser_436ee375")}
              />
              <button type="button" className={`${styles.secondaryBtn} ${styles.aiHeaderBtn}`} onClick={() => setPersonalizationOpen(true)} aria-haspopup="dialog" aria-label={personalizeT("title")} title={personalizeT("title")} style={{ width: isMobileHeader ? 32 : 38, minWidth: isMobileHeader ? 32 : 38, minHeight: isMobileHeader ? 32 : 36, padding: 0, fontSize: isMobileHeader ? 12 : 13, borderRadius: 999 }}><BusinessDnaIcon size={isMobileHeader ? 26 : 30} /></button>
              <PublishDraftHeaderMenu
                buttonClassName={styles.secondaryBtn}
                disabled={workflowDraftLoading}
                emptyScopeLabel={i18nT("fideliser_8fa9e4f1")}
                endpoint="/api/mails/workflow-draft?view=drafts&kind=fideliser&limit=20"
                fallbackBadge={i18nT("fideliser_8fa9e4f1")}
                moduleLabel={i18nT("fideliser_8fa9e4f1")}
                onSelect={openWorkflowDraftFromHeader}
              />
              <button type="button" className={styles.secondaryBtn} onClick={() => void saveWorkflowDraftFromHeader()} disabled={workflowDraftSaving} title={i18nT("enregistrer_le_brouillon_6a319595")} aria-label={i18nT("enregistrer_le_brouillon_6a319595")} style={{ width: isMobileHeader ? 32 : 38, minWidth: isMobileHeader ? 32 : 38, minHeight: isMobileHeader ? 32 : 36, padding: 0, display: "inline-grid", placeItems: "center", fontSize: isMobileHeader ? 15 : 18, borderRadius: 999, opacity: workflowDraftSaving ? 0.64 : 1, cursor: workflowDraftSaving ? "wait" : "pointer" }}>
                {workflowDraftSaving ? "…" : "💾"}
              </button>
            </>
          }
        >
          {active === "inform" && <InformerModal styles={styles} onClose={requestCloseActiveModal} onDone={closeActiveModal} saveDraftActionRef={workflowDraftActionRef} onDraftStatusChange={setWorkflowDraftMessage} />}
          {active === "thanks" && <SuivreModal styles={styles} onClose={requestCloseActiveModal} onDone={closeActiveModal} saveDraftActionRef={workflowDraftActionRef} onDraftStatusChange={setWorkflowDraftMessage} />}
          {active === "satisfaction" && <EnqueterModal styles={styles} onClose={requestCloseActiveModal} onDone={closeActiveModal} saveDraftActionRef={workflowDraftActionRef} onDraftStatusChange={setWorkflowDraftMessage} />}
        </BaseModal>
      )}
    </main>
  );
}


function ActionCard({ styles, accent, title, desc, cta, onClick }: any) {
  return (
    <article className={[styles.moduleCard, styles[`accent_${accent}`], b.actionCard, b.actionCardSimple].join(" ")}>
      <div className={styles.moduleGlow} />
      <div className={b.actionMiniTitle}>{title}</div>
      <div className={[styles.moduleDesc, b.actionDesc].join(" ")}>{desc}</div>
      <div className={b.actionBtnWrap}>
        <button type="button" className={[styles.primaryBtn, b.actionBtn].join(" ")} onClick={onClick}>{cta}</button>
      </div>
    </article>
  );
}

function TinyLoader() {
  const i18nT = useTranslations("growth");
  return <span aria-label={i18nT("chargement_c7ac0481")} title={i18nT("chargement_c7ac0481")}>…</span>;
}

function MetricCard({ styles, title, month, channels, loading }: any) {
  const i18nT = useTranslations("growth");
  return (
    <div className={[styles.blockCard, b.metricCard, b.metricCardSimple].join(" ")}>
      <div className={b.cardTopRow}>
        <div>
          <div className={styles.blockTitle}>{title}</div>
          <div className={b.progressLabel}>{i18nT("statistiques_fdce305a")}</div>
        </div>
        <div className={b.pill}>{i18nT("ce_mois_688e5f3c")}{" "}{loading ? <TinyLoader /> : month}</div>
      </div>
      <div className={[b.channelGridCompact, b.channelGridCampaign, b.statsListSimple].join(" ")}>
        {channels.map((c: any) => (
          <div key={c.name} className={b.channelItemCompact}>
            <span>{c.name}</span>
            <span className={b.channelCount}>{loading ? <TinyLoader /> : c.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function TipPanel({ styles, title, lines }: any) {
  return (
    <div className={[styles.blockCard, b.tipPanel].join(" ")}>
      <div className={b.tipPanelTitle}>💡 {title}</div>
      <div className={b.tipListCompact}>
        {lines.map((l: any, idx: number) => (
          <div key={idx} className={b.tipLineCompact}>
            <span>{l.left}</span>
            <span className={b.tipBadge}>{l.right}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
