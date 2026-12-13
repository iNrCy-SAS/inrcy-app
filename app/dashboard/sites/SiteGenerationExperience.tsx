"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { SITE_CREATION_PAGE_IDS, type SiteCreationProjectState } from "@/lib/sites/step4Contracts";
import type { SiteGeneratedProject, SiteGeneratedPageId, SiteGenerationResult } from "@/lib/sites/generationContracts";
import { requestSiteJson, siteRequestErrorCode, SiteConnectionRequestError } from "./siteConnectionClient";
import { CREATION_FIELDS, type CreationAnswers, type CreationField } from "./siteCreationDraft";
import { generatedSiteStorageKey, parseSiteGenerationResult, parseGeneratedSite } from "./siteGeneratedProject";
import SiteGeneratedPreview from "./SiteGeneratedPreview";
import DomainSelection from "./DomainSelection";
import SiteLaunchPanel from "./SiteLaunchPanel";
import SiteImagesPanel from "./SiteImagesPanel";
import { domainSelectionStorageKey, parseStoredDomainSelection, type RetainedDomainSelection } from "./domainSelectionClient";
import css from "./SiteGenerationExperience.module.css";

type Phase = "dna" | "direction" | "generating" | "preview" | "images" | "domain" | "launch" | "error";
type Style = "Dna" | "Light" | "Elegant" | "Bold";
export type SiteGenerationExperienceProps = {
  aiEdits?: import("./siteUsage").SiteUsageProps["aiEdits"];
  accountId: string; preparation: SiteCreationProjectState; answers: CreationAnswers; enabled: boolean; active: boolean; storageKey: string | null;
  onAnswersChange: (next: CreationAnswers) => void; onConfirmFields: (fields: CreationField[]) => void;
  onOpenDetails: (field?: CreationField) => void; onBusyChange: (busy: boolean) => void;
  onProjectChange?: (project: SiteGeneratedProject | null) => void;
};
const clean = (value: unknown) => typeof value === "string" ? value.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim() : "";
function ForgeMark({ pending = false }: { pending?: boolean }) {
  const gradient = useId().replace(/:/g, "");
  return <div className={css.forgeMark} data-pending={pending || undefined} aria-hidden="true"><span className={css.forgeHalo} /><svg viewBox="0 0 300 230" fill="none"><defs><linearGradient id={gradient} x1="60" y1="20" x2="230" y2="210" gradientUnits="userSpaceOnUse"><stop stopColor="#42c7ff" stopOpacity=".94" /><stop offset=".55" stopColor="#6856eb" stopOpacity=".88" /><stop offset="1" stopColor="#d45fd0" stopOpacity=".78" /></linearGradient></defs><g className={css.forgeBack}><rect x="72" y="34" width="168" height="132" rx="17" fill="#7454de" fillOpacity=".3" stroke="#9bd7ff" strokeOpacity=".64" /></g><g className={css.forgeFront}><rect x="49" y="57" width="181" height="139" rx="18" fill={"url(#" + gradient + ")"} stroke="#c2d7ff" strokeOpacity=".7" /><path d="M50 86h179" stroke="#d5e0ff" strokeOpacity=".5" /><circle cx="65" cy="72" r="3" fill="#d5e4ff" /><circle cx="76" cy="72" r="3" fill="#d5e4ff" fillOpacity=".7" /><circle cx="87" cy="72" r="3" fill="#d5e4ff" fillOpacity=".4" /><rect x="67" y="105" width="63" height="55" rx="8" fill="#d9e3ff" fillOpacity=".27" /><path d="m75 147 16-20 12 13 12-10 9 17" stroke="#e1e9ff" strokeWidth="2" strokeLinejoin="round" /><path d="M145 109h61m-61 13h48m-48 18h61m-61 11h34" stroke="#e4e9ff" strokeOpacity=".65" strokeWidth="4" strokeLinecap="round" /><rect x="145" y="166" width="47" height="12" rx="6" fill="#d5ddff" fillOpacity=".55" /></g><g className={css.forgeTile}><rect x="195" y="138" width="54" height="49" rx="12" fill="#6740b9" stroke="#b8d5ff" /><path d="m209 162 9 9 17-22" stroke="#d8e6ff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></g><path className={css.forgeStar} d="m52 29 4 11 12 4-12 4-4 12-4-12-11-4 11-4 4-11Z" fill="#ffe3ad" /><path d="m256 91 2 6 6 2-6 2-2 6-2-6-6-2 6-2 2-6Z" fill="#a8d7ff" /></svg></div>;
}
export default function SiteGenerationExperience({ aiEdits, accountId, preparation, answers, enabled, active, storageKey, onAnswersChange, onConfirmFields, onOpenDetails, onBusyChange, onProjectChange }: SiteGenerationExperienceProps) {
  const t = useTranslations("dashboard.siteWorkspace"), locale = useLocale();
  const [phase, setPhase] = useState<Phase>("dna"), [reviewed, setReviewed] = useState(false), [style, setStyle] = useState<Style>("Dna");
  const [project, setProject] = useState<SiteGeneratedProject | null>(null), [projectSignature, setProjectSignature] = useState("");
  const [domainSelection, setDomainSelection] = useState<RetainedDomainSelection | null>(null), [domainBusy, setDomainBusy] = useState(false);
  const [launchBusy, setLaunchBusy] = useState(false), [published, setPublished] = useState(false);
  const [imagesBusy, setImagesBusy] = useState(false);
  const generationResult = useRef<SiteGenerationResult | null>(null);
  const [pageId, setPageId] = useState<SiteGeneratedPageId>("home"), [sectionIndex, setSectionIndex] = useState(0);
  const [view, setView] = useState<"preview" | "text" | "seo">("preview"), [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [error, setError] = useState<string | null>(null), [localStatus, setLocalStatus] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null), alive = useRef(true), sequence = useRef(0), operation = useRef(false), heading = useRef<HTMLHeadingElement>(null);
  const pending = phase === "generating", working = pending || domainBusy || launchBusy || imagesBusy, localKey = generatedSiteStorageKey(storageKey);
  const value = (field: CreationField): unknown => Object.hasOwn(answers, field) ? answers[field] : preparation.questionnaire.fields[field].value;
  const company = clean(value("companyName")), description = clean(value("description"));
  const services = Array.isArray(value("services")) ? (value("services") as unknown[]).map(clean).filter(Boolean) : [];
  const areas = Array.isArray(value("serviceAreas")) ? (value("serviceAreas") as unknown[]).map(clean).filter(Boolean) : [];
  const canStart = Boolean(company && (description || services.length));
  const signature = JSON.stringify([preparation.dnaRevision, ...CREATION_FIELDS.map(field => value(field))]);
  const identitySignature = JSON.stringify([preparation.dnaRevision, company, description, services, areas, value("publicEmail"), value("publicPhone")]);
  const previousIdentity = useRef(identitySignature);
  const restoreContext = useRef({ dnaRevision: preparation.dnaRevision, signature });
  const selectedGoal = typeof value("goal") === "string" ? String(value("goal")) : "generate_contacts";
  const currentPage = project?.pages.find(item => item.id === pageId) || project?.pages[0];
  useEffect(() => {
    if (previousIdentity.current === identitySignature) return; previousIdentity.current = identitySignature;
    controller.current?.abort(); sequence.current += 1; operation.current = false; setReviewed(false); setPhase("dna"); onBusyChange(false);
  }, [identitySignature, onBusyChange]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; controller.current?.abort(); sequence.current += 1; operation.current = false; }; }, []);
  useEffect(() => { onBusyChange(working); return () => onBusyChange(false); }, [onBusyChange, working]);
  useEffect(() => { onProjectChange?.(project); }, [onProjectChange, project]);
  useEffect(() => { if (!active) return; const frame = requestAnimationFrame(() => heading.current?.focus({ preventScroll: true })); return () => cancelAnimationFrame(frame); }, [active, phase]);
  useEffect(() => {
    if (!localKey) return;
    try {
      const raw = localStorage.getItem(localKey); if (!raw || raw.length > 200000) return;
      const stored = JSON.parse(raw), result = parseSiteGenerationResult(stored.result, accountId);
      if (!result || typeof stored.signature !== "string" || stored.signature.length > 50000) return;
      generationResult.current = result;
      const embeddedDomain = parseStoredDomainSelection(stored.domainSelection, accountId), domainKey = domainSelectionStorageKey(storageKey);
      let retainedDomain: RetainedDomainSelection | null = null;
      try {
        const domainRaw = domainKey ? localStorage.getItem(domainKey) : null;
        retainedDomain = domainRaw && domainRaw.length <= 12000 ? parseStoredDomainSelection(JSON.parse(domainRaw), accountId) : null;
      } catch { /* Optional domain cache cannot prevent restoration of the valid site. */ }
      setDomainSelection(retainedDomain && (!embeddedDomain || Date.parse(retainedDomain.selectedAt) > Date.parse(embeddedDomain.selectedAt)) ? retainedDomain : embeddedDomain);
      setProject(result.project); setProjectSignature(stored.signature); setReviewed(result.dnaRevision === restoreContext.current.dnaRevision && stored.signature === restoreContext.current.signature); setPhase("preview"); setLocalStatus("generationRestored");
    } catch { /* An unreadable local project never affects the brief or the account. */ }
  }, [accountId, localKey, storageKey]);
  const retainDomain = (selection: RetainedDomainSelection) => {
    if (selection.accountId !== accountId) return;
    setDomainSelection(selection);
    const nextAnswers: CreationAnswers = { ...answers, domainName: selection.asciiDomain, domainStrategy: selection.mode === "existing" ? "existing_domain" : "requested_domain" };
    const nextSignature = signature === projectSignature ? JSON.stringify([preparation.dnaRevision, ...CREATION_FIELDS.map(field => Object.hasOwn(nextAnswers, field) ? nextAnswers[field] : preparation.questionnaire.fields[field].value)]) : projectSignature;
    onAnswersChange(nextAnswers); setProjectSignature(nextSignature);
    if (localKey && generationResult.current) { try { localStorage.setItem(localKey, JSON.stringify({ result: generationResult.current, signature: nextSignature, domainSelection: selection })); setLocalStatus("generationLocalSaved"); } catch { setLocalStatus("generationLocalError"); } }
  };
  const updateProjectVisuals = (incoming: SiteGeneratedProject) => {
    const next = parseGeneratedSite(incoming);
    if (!project || !next || next.id !== project.id || !generationResult.current) return;
    const previousContent = { ...project, visuals: undefined }, nextContent = { ...next, visuals: undefined };
    if (JSON.stringify(previousContent) !== JSON.stringify(nextContent)) return;
    const result = { ...generationResult.current, project: next };
    generationResult.current = result; setProject(next); setPublished(false);
    if (localKey) { try { localStorage.setItem(localKey, JSON.stringify({ result, signature: projectSignature, domainSelection })); setLocalStatus("generationLocalSaved"); } catch { setLocalStatus("generationLocalError"); } }
  };
  const pageChange = (id: SiteGeneratedPageId) => { setPageId(id); setSectionIndex(0); };
  const update = (field: CreationField, next: string | string[]) => onAnswersChange({ ...answers, [field]: next });
  const confirmDna = () => { if (!reviewed || !canStart || pending) return; onConfirmFields(["companyName", "description", "services", "audiences", "serviceAreas", "publicEmail", "publicPhone"].filter(field => value(field as CreationField) != null) as CreationField[]); setPhase("direction"); };
  const generate = async () => {
    if (operation.current || domainBusy || !enabled || !canStart || !reviewed) return;
    operation.current = true; const revision = ++sequence.current; const request = new AbortController(); controller.current?.abort(); controller.current = request;
    const language = typeof value("language") === "string" ? String(value("language")) : locale.split("-")[0];
    const finalAnswers: CreationAnswers = { ...answers, goal: selectedGoal, pages: [...SITE_CREATION_PAGE_IDS],
      language, callToAction: typeof value("callToAction") === "string" ? String(value("callToAction")) : selectedGoal === "request_quotes" ? "request_quote" : selectedGoal === "book_appointments" ? "book" : "contact",
      tone: typeof value("tone") === "string" ? String(value("tone")) : "serious",
      visualDirection: style === "Dna" && clean(value("visualDirection")) ? clean(value("visualDirection")) : t(`generationStylePrompt${style}`), domainStrategy: value("domainStrategy") as CreationAnswers["domainStrategy"] ?? "decide_later" };
    const finalSignature = JSON.stringify([preparation.dnaRevision, ...CREATION_FIELDS.map(field => Object.hasOwn(finalAnswers, field) ? finalAnswers[field] : preparation.questionnaire.fields[field].value)]);
    onAnswersChange(finalAnswers); setPhase("generating"); setError(null); onBusyChange(true);
    try {
      const received = await requestSiteJson<SiteGenerationResult>("/api/sites/generate", accountId, request.signal, "POST", { dnaRevision: preparation.dnaRevision, answers: finalAnswers });
      const result = parseSiteGenerationResult(received, accountId);
      if (!result || result.dnaRevision !== preparation.dnaRevision) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
      if (!alive.current || request.signal.aborted || revision !== sequence.current) return;
      setPublished(false); generationResult.current = result; setProject(result.project); setProjectSignature(finalSignature); setPageId("home"); setSectionIndex(0); setView("preview"); setPhase("preview");
      if (localKey) { try { localStorage.setItem(localKey, JSON.stringify({ result, signature: finalSignature, domainSelection })); setLocalStatus("generationLocalSaved"); } catch { setLocalStatus("generationLocalError"); } }
    } catch (issue) {
      if (!alive.current || request.signal.aborted || revision !== sequence.current) return;
      const code = siteRequestErrorCode(issue);
      setError(code === "SITE_AI_QUOTA_EXCEEDED" ? "generationErrorQuota" : ["SITE_CONFLICT", "SITE_ACCOUNT_CHANGED", "SITE_CONNECTION_CHANGED"].includes(code) ? "generationErrorChanged" : "generationError"); setPhase("error");
    } finally { if (revision === sequence.current) { operation.current = false; if (alive.current) onBusyChange(false); } }
  };
  const phaseIndex = phase === "dna" ? 0 : phase === "direction" ? 1 : 2;
  return <section className={css.experience} data-site-generation data-phase={phase} hidden={!active}>
    <nav className={css.journey} aria-label={t("generationIdentity")}>{["Dna", "Direction", "Site"].map((step, index) => <button key={step} type="button" aria-current={phaseIndex === index ? "step" : undefined} disabled={working || index === 1 && !reviewed || index === 2 && !project} onClick={() => setPhase(index === 0 ? "dna" : index === 1 ? "direction" : "preview")}><span aria-hidden="true">{index < phaseIndex ? "✓" : "0" + (index + 1)}</span>{t(`generationStep${step}`)}</button>)}</nav>
    {phase === "dna" ? <div className={css.intro}><div className={css.introCopy}><span className={css.eyebrow}>{t("generationIdentity")}</span><h2 ref={heading} tabIndex={-1}>{t("generationIntroTitle")}</h2><p>{t("generationIntroLead")}</p><ForgeMark /></div><div className={css.dnaCard}><span className={css.dnaCaption}>{t("generationDnaCaption")}</span><h3>{company || t("creationMissingValue")}</h3><p className={css.dnaDescription}>{description || t("generationNoBusiness")}</p><div className={css.serviceChips}>{services.slice(0, 3).map((service, index) => <span key={index}>{service}</span>)}{services.length > 3 ? <small>+{services.length - 3} {t("generationMoreServices")}</small> : null}</div>{areas.length ? <small className={css.areas}>{areas.join(" · ")}</small> : null}<label className={css.review}><input type="checkbox" checked={reviewed} onChange={event => setReviewed(event.target.checked)} />{t("generationReviewDna")}</label><button className={css.primary} disabled={!enabled || !canStart || !reviewed} onClick={confirmDna}>{t("generationUseDna")}<span aria-hidden="true">→</span></button><button type="button" className={css.textButton} data-open-creation-details onClick={() => onOpenDetails("companyName")}>{t("generationRefine")}</button></div></div> : null}
    {phase === "direction" ? <div className={css.direction}><header><span className={css.eyebrow}>{company}</span><h2 ref={heading} tabIndex={-1}>{t("generationDirectionTitle")}</h2><p>{t("generationDirectionLead")}</p></header><div className={css.directionFields}><div className={css.directionMain}><label className={css.goalLabel} htmlFor="site-generation-goal">{t("creationField_goal")}</label><select id="site-generation-goal" value={selectedGoal} onChange={event => update("goal", event.target.value)}>{["generate_contacts", "present_business", "request_quotes", "book_appointments", "sell_online"].map(goal => <option value={goal} key={goal}>{t(`creationOption_${goal}`)}</option>)}</select><h3>{t("generationPagesLabel")}</h3><p>{t("generationPagesHint")}</p><div className={css.pageChips}>{SITE_CREATION_PAGE_IDS.map(page => <span key={page}>✓ {t(`creationOption_${page}`)}</span>)}</div></div><fieldset className={css.styles}><legend>{t("generationStyleLabel")}</legend>{(["Dna", "Light", "Elegant", "Bold"] as const).map(item => <label key={item} data-style={item.toLowerCase()} data-selected={style === item || undefined}><input type="radio" name="site-generation-style" checked={style === item} onChange={() => setStyle(item)} /><span className={css.styleMini} aria-hidden="true"><i /><b /><em /></span><span>{t(`generationStyle${item}`)}</span></label>)}</fieldset></div><footer className={css.directionFooter}><button type="button" className={css.secondary} onClick={() => setPhase("dna")}>{t("generationBack")}</button><button className={css.primary} type="button" disabled={!enabled || !canStart} onClick={() => void generate()}>{t("generationLaunch")}<span aria-hidden="true">✦</span></button></footer></div> : null}
    {phase === "generating" || phase === "error" ? <div className={css.generationCanvas} data-pending={pending || undefined}><ForgeMark pending={pending} /><span className={css.eyebrow}>{t("generationIdentity")}</span><h2 ref={heading} tabIndex={-1}>{t(pending ? "generationPendingTitle" : "generationIdentity")}</h2>{pending ? <p>{t("generationPendingLead")}</p> : null}{pending ? <><div className={css.indeterminate} role="progressbar" aria-label={t("generationPendingLabel")} aria-valuetext={t("generationPendingLabel")} /><ol className={css.generationStages}><li data-state="done"><span aria-hidden="true">✓</span>{t("generationStageDna")}</li><li data-state="active"><span aria-hidden="true">✦</span>{t("generationStageBuild")}</li><li><span aria-hidden="true">◇</span>{t("generationStageReview")}</li></ol></> : <div className={css.error} role="alert"><p>{t(error || "generationError")}</p><div><button className={css.primary} type="button" disabled={!enabled} onClick={() => void generate()}>{t("generationRetry")}</button><button className={css.secondary} type="button" onClick={() => setPhase("direction")}>{t("generationBrief")}</button>{project ? <button className={css.textButton} type="button" onClick={() => setPhase("preview")}>{t("generationReturnPreview")}</button> : null}</div></div>}</div> : null}
    {phase === "preview" && project && currentPage ? <div className={css.result}><header className={css.resultHeading}><div><span className={css.eyebrow}>{t("generationIdentity")}</span><h2 ref={heading} tabIndex={-1}>{t("generationReadyTitle")}</h2></div><span className={css.unpublished}>{t(published ? "launchLive" : "generationUnpublished")}</span></header><div className={css.previewToolbar}><select aria-label={t("generationPage")} value={currentPage.id} onChange={event => pageChange(event.target.value as SiteGeneratedPageId)}>{project.pages.map(page => <option key={page.id} value={page.id}>{t(`creationOption_${page.id}`)}</option>)}</select><select aria-label={t("generationSection")} value={sectionIndex} onChange={event => setSectionIndex(Number(event.target.value))}>{currentPage.sections.map((section, index) => <option value={index} key={index}>{index + 1}. {section.title}</option>)}</select><div className={css.viewToggle}>{(["preview", "text", "seo"] as const).map(item => <button type="button" key={item} aria-pressed={view === item} onClick={() => setView(item)}>{t(item === "preview" ? "generationPreview" : item === "seo" ? "seoOpen" : "generationTexts")}</button>)}<button type="button" disabled={!enabled} data-open-site-images onClick={() => setPhase("images")}>{t("imagesOpen")}</button><button type="button" disabled={!enabled || !reviewed} aria-label={t("generationAgain")} title={t("generationAgain")} onClick={() => void generate()}>↻</button></div><div className={css.deviceToggle}>{(["desktop", "mobile"] as const).map(item => <button type="button" key={item} aria-pressed={device === item} aria-label={t(item === "desktop" ? "generationDesktop" : "generationMobile")} onClick={() => setDevice(item)}><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">{item === "desktop" ? <><rect x="3" y="4" width="18" height="13" rx="2" /><path d="M8 21h8m-4-4v4" /></> : <><rect x="7" y="2" width="10" height="20" rx="2" /><path d="M11 18h2" /></>}</svg></button>)}</div></div><div className={css.previewStage}><SiteGeneratedPreview project={project} pageId={currentPage.id} sectionIndex={sectionIndex} onPageChange={pageChange} mode={view} device={device} domain={domainSelection?.asciiDomain} /></div><footer className={css.resultFooter}><div><small>{t(signature !== projectSignature ? "generationOutdated" : localStatus || "generationUnpublished")}{domainSelection ? <span> · {t("domainRetained")} : {domainSelection.domain}</span> : null}</small></div><div><button type="button" className={css.secondary} onClick={() => { setReviewed(false); setPhase("dna"); }}>{t("generationBrief")}</button><button type="button" className={css.secondary} disabled={!enabled} data-open-domain-selection onClick={() => setPhase("domain")}>{t("domainOpen")}<span aria-hidden="true">↗</span></button><button type="button" className={css.primary} disabled={!enabled || signature !== projectSignature} data-open-site-launch onClick={() => setPhase("launch")}>{t("launchStart")}<span aria-hidden="true">✦</span></button></div></footer></div> : null}
    {phase === "images" && project ? <SiteImagesPanel unlimited={aiEdits?.unlimited === true} key={accountId + ":" + project.id} accountId={accountId} project={project} enabled={enabled && signature === projectSignature} onClose={() => setPhase("preview")} onProjectChange={updateProjectVisuals} onBusyChange={setImagesBusy} /> : null}
    {phase === "launch" && project ? <SiteLaunchPanel key={accountId} accountId={accountId} project={project} domain={domainSelection?.domain || null} enabled={enabled && signature === projectSignature} onClose={() => setPhase("preview")} onBusyChange={setLaunchBusy} onPublished={setPublished} /> : null}
    {phase === "domain" ? <DomainSelection accountId={accountId} storageKey={storageKey} dnaRevision={preparation.dnaRevision} answers={answers} active={active} enabled={enabled} initialDomain={domainSelection?.domain || String(value("domainName") || "")} initialMode={domainSelection?.mode || (value("domainStrategy") === "existing_domain" ? "existing" : "choose")} onClose={() => setPhase("preview")} onSelect={retainDomain} onBusyChange={setDomainBusy} /> : null}
  </section>;
}
