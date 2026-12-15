"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { confirmInrcy } from "@/lib/inrcyDialog";
import DashboardWorkspaceHeader, {
  dashboardWorkspaceContentStyle,
  dashboardWorkspacePageStyle,
} from "../_components/DashboardWorkspaceHeader";
import { useDashboardEdition } from "../_components/DashboardEditionProvider";
import { useDashboardUnsavedNavigation } from "../_components/DashboardUnsavedNavigationProvider";
import { useDashboardCompletionChecks } from "../_hooks/useDashboardCompletionChecks";
import { useDashboardPreparationScores } from "../_hooks/useDashboardPreparationScores";
import { useBusinessDnaExitChoice } from "../_hooks/useBusinessDnaExitChoice";
import { useUnsavedExitGuard } from "../_hooks/useUnsavedExitGuard";
import type { AiMemoryContentHandle, AiMemoryWorkspaceTab } from "../settings/_components/AiMemoryContent";
import type { AiConfigurationContentHandle, AiConfigurationTab } from "../settings/_components/AiConfigurationContent";
import styles from "./personalization.module.css";
import formStyles from "./PersonalizationForms.module.css";
import PersonalizationSectionIcon from "./PersonalizationSectionIcon";
import { useInrAssistantBusinessFormCommands } from "../_hooks/useInrAssistantBusinessFormCommands";

const AiMemoryContent = dynamic(() => import("../settings/_components/AiMemoryContent"));
const AiConfigurationContent = dynamic(() => import("../settings/_components/AiConfigurationContent"));
type Section = "analysis" | "company" | "communication";

type PersonalizationWorkspaceProps = {
  onClose?: () => void;
  startSection?: Section;
  returnLabel?: string;
};

export default function PersonalizationWorkspace({ onClose, startSection, returnLabel }: PersonalizationWorkspaceProps) {
  const t = useTranslations("dashboard.personalization");
  const memoryT = useTranslations("dashboard.aiMemory");
  const drawerT = useTranslations("dashboard.settingsDrawer");
  const router = useRouter();
  const searchParams = useSearchParams();
  const edition = useDashboardEdition();
  const { requestNavigation } = useDashboardUnsavedNavigation();
  const { accountId, checkProfile, checkActivity, markProfileCompleted, markActivityCompleted } = useDashboardCompletionChecks();
  const { companyScore, ctaScore, strategyScore, personalizationScore, scoresKnown, refreshPreparationScores } = useDashboardPreparationScores({ accountId, edition });
  const requestedSection = startSection ?? searchParams.get("section");
  const initialSection: Section = requestedSection === "communication" ? "communication" : requestedSection === "company" || requestedSection === "identity" ? "company" : "analysis";
  const [section, setSection] = useState<Section>(initialSection);
  const [communicationVisited, setCommunicationVisited] = useState(initialSection === "communication");
  const [companyDirty, setCompanyDirty] = useState(false);
  const [communicationDirty, setCommunicationDirty] = useState(false);
  const [companyVoiceBusy, setCompanyVoiceBusy] = useState(false);
  const [communicationVoiceBusy, setCommunicationVoiceBusy] = useState(false);
  const companyRef = useRef<AiMemoryContentHandle | null>(null);
  const communicationRef = useRef<AiConfigurationContentHandle | null>(null);
  const { chooseExit, exitChoiceOpen } = useBusinessDnaExitChoice();
  const [vocabularyTarget, setVocabularyTarget] = useState<HTMLDivElement | null>(null);
  const requestedTab = !startSection && initialSection === "company" ? searchParams.get("tab") : null;
  const [memoryTab, setMemoryTab] = useState<AiMemoryWorkspaceTab>(
    requestedSection === "identity" || requestedTab === "identity" ? "identity"
      : requestedTab === "activity" || requestedTab === "audience" || requestedTab === "local" ? requestedTab
      : initialSection === "company" ? "profile" : "analysis",
  );
  const [communicationTab, setCommunicationTab] = useState<AiConfigurationTab | "strategy" | "news">("parameters");
  const voiceBusy = companyVoiceBusy || communicationVoiceBusy;
  const score = personalizationScore;
  const scoreBreakdown = `${t("companyTitle")} (75 %) : ${companyScore}% · ${t("ctasTab")} (15 %) : ${ctaScore}% · ${t("strategyTab")} (10 %) : ${strategyScore}%`;

  const exitGuard = useUnsavedExitGuard({
    exclusiveBack: Boolean(onClose),
    active: true,
    shouldBlock: companyDirty || communicationDirty || voiceBusy,
    onConfirmExit: onClose ?? (() => router.push("/dashboard")),
    onBlockedExit: async () => {
      if (voiceBusy) return false;
      if (companyDirty) {
        const choice = await chooseExit();
        if (choice === "discard") {
          companyRef.current?.discardPendingChanges();
          communicationRef.current?.discardPendingChanges();
          return true;
        }
        if (choice !== "save" || !await companyRef.current?.savePendingChanges()) return false;
        return !communicationDirty || await communicationRef.current?.savePendingChanges() === true;
      }

      const communicationSaved = !communicationDirty || await communicationRef.current?.savePendingChanges() === true;
      if (communicationSaved) return true;
      const discard = await confirmInrcy({
        eyebrow: drawerT("settings"),
        title: drawerT("exitWithoutSavingTitle"),
        message: drawerT("exitWithoutSavingMessage"),
        confirmLabel: drawerT("closeWithoutSaving"),
        cancelLabel: drawerT("continueEditing"),
        variant: "warning",
      });
      if (discard) {
        companyRef.current?.discardPendingChanges();
        communicationRef.current?.discardPendingChanges();
      }
      return discard;
    },
  });

  const confirmExit = exitGuard?.confirmExit;
  useEffect(() => {
    if (!onClose || !confirmExit) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (document.getElementById("inrcy-dialog-title")) return;
      event.stopPropagation();
      if (event.defaultPrevented || document.getElementById("business-dna-schedule-title")) return;
      if (event.target instanceof Element && event.target.closest('[role="listbox"],[aria-expanded="true"]')) return;
      event.preventDefault();
      void confirmExit();
    };
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("keydown", escape);
    };
  }, [onClose, confirmExit]);

  const selectSection = (next: Section) => {
    if (voiceBusy || next === section) return;
    if (next === "communication") {
      setCommunicationVisited(true);
      if (communicationTab === "strategy" || communicationTab === "news") setMemoryTab(communicationTab);
    }
    else setMemoryTab(next === "company" ? "profile" : "analysis");
    setSection(next);
    if (!onClose) {
      const url = new URL(window.location.href);
      url.searchParams.delete("tab");
      if (next === "analysis") url.searchParams.delete("section");
      else url.searchParams.set("section", next);
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    }
    void refreshPreparationScores();
  };

  const sections = [
    { key: "analysis", title: memoryT("tabAnalysis") },
    { key: "company", title: t("companyTitle") },
    { key: "communication", title: t("communicationTitle") },
  ] as const;
  const visibleMemoryTabs: readonly AiMemoryWorkspaceTab[] = section === "analysis" ? ["analysis"]
    : section === "communication" ? ["news", "strategy"] : ["profile", "activity", "audience", "local", "identity"];
  const companyTabs = [
    { key: "profile", icon: "◈", label: t("profileLabel") },
    { key: "activity", icon: "▥", label: memoryT("tabActivity") },
    { key: "audience", icon: "◎", label: memoryT("tabAudience") },
    { key: "local", icon: "⌖", label: memoryT("tabLocal") },
    { key: "identity", icon: "✦", label: memoryT("tabIdentity") },
  ] as const;
  const communicationTabs = [
    { key: "parameters", icon: "⚙", label: t("parametersTab") },
    { key: "instructions", icon: "☷", label: t("instructionsTab") },
    { key: "ctas", icon: "↗", label: t("ctasTab") },
    { key: "strategy", icon: "◇", label: t("strategyTab") },
    { key: "news", icon: "ϟ", label: memoryT("tabNews") },
  ] as const;
  const communicationMemoryVisible = communicationTab === "strategy" || communicationTab === "news";

  // One visible owner publishes this workspace. Hidden children retain their
  // drafts and expose only their native commit protocol through these refs.
  useInrAssistantBusinessFormCommands({ id: "personalization", view: section === "communication" ? communicationTab : memoryTab === "documents" ? "analysis" : memoryTab, snapshot: { section, memoryTab, communicationTab, companyDirty, communicationDirty }, busy: voiceBusy,
    pendingChanges: companyDirty || communicationDirty,
    isApplied: patch => patch.businessFormAction === "select_tab" && (patch.businessFormTab === "analysis" ? section === "analysis"
      : patch.businessFormTab === "company" ? section === "company" : patch.businessFormTab === "communication" ? section === "communication"
      : companyTabs.some(tab => tab.key === patch.businessFormTab) ? section === "company" && memoryTab === patch.businessFormTab
      : section === "communication" && communicationTab === patch.businessFormTab),
    apply: async (patch, scopeCurrent) => {
      if (patch.businessFormAction === "select_tab") {
        const tab = patch.businessFormTab;
        if (!tab || tab === "all") return false;
        if (["analysis", "company", "communication"].includes(tab)) { selectSection(tab as Section); return true; }
        if (companyTabs.some(item => item.key === tab)) {
          selectSection("company"); companyRef.current?.selectTab?.(tab as AiMemoryWorkspaceTab); setMemoryTab(tab as AiMemoryWorkspaceTab); return true;
        }
        if (communicationTabs.some(item => item.key === tab)) {
          selectSection("communication"); setCommunicationTab(tab as typeof communicationTab);
          if (tab === "strategy" || tab === "news") { companyRef.current?.selectTab?.(tab); setMemoryTab(tab); }
          return true;
        }
        return false;
      }
      const owner = section === "communication" && !communicationMemoryVisible ? communicationRef.current : companyRef.current;
      return { committed: await owner?.runAssistantAction(patch, scopeCurrent) === true };
    } });

  return (
    <main data-personalization-page data-disable-pull-refresh={voiceBusy ? "true" : undefined} data-analysis-view={section === "analysis" ? "true" : undefined} className={`${styles.page} ${formStyles.workspace}`} style={onClose ? { ...dashboardWorkspacePageStyle, minHeight: "100%" } : dashboardWorkspacePageStyle}>
      <DashboardWorkspaceHeader
        logoSrc="/icons/business-dna.svg"
        title={t("mobileTitle")}
        mobileTitle={t("mobileTitle")}
        subtitle=""
        responsiveTwoRow
        navigation={(
          <nav className={styles.sections} aria-label={t("title")}>
            {sections.map((item) => <button key={item.key} type="button" id={`personalization-tab-${item.key}`} aria-pressed={section === item.key} disabled={voiceBusy} onClick={() => selectSection(item.key)} className={styles.sectionButton}><strong>{item.title}</strong></button>)}
          </nav>
        )}
        status={<span data-dashboard-workspace-status className={styles.score} aria-label={scoresKnown ? `${t("title")} : ${score}%. ${scoreBreakdown}` : t("title")} title={scoresKnown ? scoreBreakdown : undefined}>{scoresKnown ? `${score}%` : "—"}</span>}
        actions={[{
          label: returnLabel ?? t("close"),
          onClick: () => {
            if (onClose) void confirmExit();
            else void requestNavigation(() => router.push("/dashboard"));
          },
          tone: "neutral",
          disabled: voiceBusy,
          mobileIcon: "×",
          mobileBare: true,
        }]}
      />

      <section style={dashboardWorkspaceContentStyle} className={styles.content}>
        {section !== "analysis" ? <nav className={styles.subsections} aria-label={t(section === "company" ? "companyTitle" : "communicationTitle")}>
          {(section === "company" ? companyTabs : communicationTabs).map((tab) => <button key={tab.key} type="button" data-subsection={tab.key} aria-pressed={(section === "company" ? memoryTab : communicationTab) === tab.key} disabled={voiceBusy} onClick={() => {
            if (section === "company") {
              companyRef.current?.selectTab?.(tab.key as AiMemoryWorkspaceTab);
              setMemoryTab(tab.key as AiMemoryWorkspaceTab);
            } else {
              setCommunicationTab(tab.key as typeof communicationTab);
              if (tab.key === "strategy" || tab.key === "news") {
                companyRef.current?.selectTab?.(tab.key);
                setMemoryTab(tab.key);
              }
            }
          }}><span className={styles.subsectionIcon}><PersonalizationSectionIcon name={tab.key} /></span>{tab.label}</button>)}
        </nav> : null}

        <div
          key={`company-${accountId ?? "current"}`}
          id="personalization-panel-company"
          role="region"
          aria-label={section === "analysis" ? memoryT("tabAnalysis") : section === "communication" ? t("strategyTab") : t("companyTitle")}
          hidden={section === "communication" && !communicationMemoryVisible}
          className={styles.panel}
        >
          <AiMemoryContent
            ref={companyRef}
            edition={edition}
            initialTab={memoryTab}
            visibleTabs={visibleMemoryTabs}
            hideNavigation
            assistantActive={section !== "communication" || communicationMemoryVisible}
            vocabularyPortalTarget={section === "communication" && communicationTab === "instructions" ? vocabularyTarget : null}
            profileLabel={t("profileLabel")}
            onTabChange={setMemoryTab}
            onProfileSaved={() => { markProfileCompleted(); void checkProfile(); void refreshPreparationScores(); }}
            onActivitySaved={() => { markActivityCompleted(); void checkActivity(); void refreshPreparationScores(); }}
            onUnsavedChange={setCompanyDirty}
            onVoiceBusyChange={setCompanyVoiceBusy}
            autoSavePaused={exitChoiceOpen}
            onAnalysisCompleted={() => { void refreshPreparationScores(); }}
          />
        </div>
        {communicationVisited ? (
          <div
            key={`communication-${accountId ?? "current"}`}
            id="personalization-panel-communication"
            role="region"
            aria-labelledby="personalization-tab-communication"
            hidden={section !== "communication" || communicationMemoryVisible}
            className={styles.panel}
          >
            <AiConfigurationContent
              persistenceRef={communicationRef}
              edition={edition}
              workspaceMode
              hideNavigation
              assistantActive={section === "communication" && !communicationMemoryVisible}
              initialTab={communicationMemoryVisible ? "parameters" : communicationTab as AiConfigurationTab}
              onVocabularyTargetChange={setVocabularyTarget}
              onSaved={refreshPreparationScores}
              onAutoSaved={refreshPreparationScores}
              onUnsavedChange={setCommunicationDirty}
              onVoiceBusyChange={setCommunicationVoiceBusy}
            />
          </div>
        ) : null}
      </section>
    </main>
  );
}
