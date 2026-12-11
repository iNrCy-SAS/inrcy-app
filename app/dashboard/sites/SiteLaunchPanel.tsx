"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { SiteGeneratedProject } from "@/lib/sites/generationContracts";
import type { StaticSiteResponse } from "@/lib/sites/siteStaticContracts";
import { confirmInrcy } from "@/lib/inrcyDialog";
import { directIntentFromPublication, directProjectHash, launchDirectSite, readDirectSiteState, type DirectLaunchIntent } from "./siteDirectClient";
import { directPublicationIdentity, waitForDirectPublicAvailability } from "./siteDirectAvailabilityClient";
import css from "./SiteLaunchPanel.module.css";

type Props = { accountId: string; project: SiteGeneratedProject; domain: string | null; enabled: boolean;
  onClose: () => void; onBusyChange: (busy: boolean) => void; onPublished: (published: boolean) => void };
export default function SiteLaunchPanel({ accountId, project, domain, enabled, onClose, onBusyChange, onPublished }: Props) {
  const t = useTranslations("dashboard.siteWorkspace"), [state, setState] = useState<StaticSiteResponse | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(false), [projectHash, setProjectHash] = useState("");
  const [publicIdentity, setPublicIdentity] = useState<string | null>(null);
  const alive = useRef(true), operation = useRef(false), controller = useRef<AbortController | null>(null), sequence = useRef(0);
  const intent = useRef<DirectLaunchIntent | null>(null), current = state?.publication;
  const publicAvailable = Boolean(current?.status === "applied" && state?.accountId === accountId && publicIdentity === directPublicationIdentity(current));
  const applied = publicAvailable && current?.projectHash === projectHash;
  const awaitingPublic = Boolean(current?.status === "applied" && !publicAvailable);
  const pending = Boolean(current && current.status !== "applied"), pendingOther = Boolean(pending && current?.projectHash !== projectHash);
  useEffect(() => { alive.current = true; return () => { alive.current = false; controller.current?.abort(); }; }, []);
  useEffect(() => { onBusyChange(busy); return () => onBusyChange(false); }, [busy, onBusyChange]);
  useEffect(() => { onPublished(Boolean(applied)); }, [applied, onPublished]);
  useEffect(() => { let active = true; setProjectHash(""); void directProjectHash(project).then(hash => { if (active) setProjectHash(hash); }).catch(() => { if (active) setError(true); }); return () => { active = false; }; }, [project]);
  const run = useCallback(async (action: (signal: AbortSignal) => Promise<void>) => {
    if (operation.current) return; operation.current = true; controller.current?.abort(); const abort = new AbortController(); controller.current = abort;
    const revision = ++sequence.current; setBusy(true); setError(false);
    try { await action(abort.signal); } catch { if (alive.current && !abort.signal.aborted && revision === sequence.current) setError(true); }
    finally { if (alive.current && revision === sequence.current) { operation.current = false; setBusy(false); } }
  }, []);
  const refresh = useCallback(async (signal: AbortSignal) => {
    setPublicIdentity(null);
    const result = await readDirectSiteState(accountId, signal); if (!alive.current || signal.aborted) return;
    setState(result); if (result.publication) intent.current = directIntentFromPublication(accountId, result.publication);
    if (result.publication?.status === "applied") {
      await waitForDirectPublicAvailability({ accountId, publication: result.publication, signal });
      if (alive.current && !signal.aborted) setPublicIdentity(directPublicationIdentity(result.publication));
    }
  }, [accountId]);
  const publishAccepted = useCallback(async (signal: AbortSignal) => {
    setPublicIdentity(null);
    const result = await launchDirectSite({ accountId, project, signal, intent: intent.current, persistIntent: value => { intent.current = value; }, onState: value => { if (alive.current && !signal.aborted) setState(value); } });
    if (alive.current && !signal.aborted) { setState({ ok: true, accountId, site: result.site, publication: result.publication }); setPublicIdentity(directPublicationIdentity(result.publication)); }
  }, [accountId, project]);
  useEffect(() => {
    sequence.current++; controller.current?.abort(); operation.current = false; intent.current = null; setBusy(false); setState(null); setError(false); setPublicIdentity(null);
    void run(refresh); return () => { controller.current?.abort(); operation.current = false; };
  }, [accountId, refresh, run]);
  useEffect(() => { if (!enabled || busy || !pending) return; const timer = setTimeout(() => void run(publishAccepted), 20000); return () => clearTimeout(timer); }, [enabled, busy, pending, publishAccepted, run]);
  const publish = () => void run(async signal => {
    if (!await confirmInrcy({ title: t(pendingOther ? "launchResume" : "launchPublish"), message: t(pendingOther ? "launchResumeConfirm" : "launchConfirm"), confirmLabel: t(pendingOther ? "launchResume" : "launchPublish"), cancelLabel: t("creationCancel") })) return;
    signal.throwIfAborted(); await publishAccepted(signal);
  });
  return <section className={css.launch} data-site-launch aria-busy={busy}>
    <header><span>{t("generationIdentity")}</span><h2>{t(applied ? "launchLive" : "launchTitle")}</h2><p>{t("directLaunchLead")}</p></header>
    <ol className={css.steps} aria-label={t("launchTitle")}>
      <li data-done="true"><span>✓</span>{t("generationStepSite")}</li>
      <li data-done={Boolean(state?.site && state.site.version > 0)}><span>{state?.site && state.site.version > 0 ? "✓" : "02"}</span>{t("launchSpace")}</li>
      <li data-done={Boolean(applied)}><span>{applied ? "✓" : "03"}</span>{t("launchOnline")}</li>
    </ol>
    <div className={css.card}><div className={css.orbit} aria-hidden="true"><span>✦</span><i /><b /></div>
      <span className={css.status}>{t(applied ? "launchPrepared" : "launchWorking")}</span><h3>{project.title}</h3><p className={css.tagline}>{project.tagline}</p>
      <div className={css.pills}><span>{t("launchPages", { count: project.pages.length })}</span>{domain ? <span>{domain}</span> : null}</div>
      <p className={css.hint}>{t(pending || awaitingPublic ? "launchQueued" : "directTechnicalNote")}</p>
      {publicAvailable && state?.site ? <span className={css.address}>{state.site.technicalUrl}</span> : null}
      {error || pendingOther ? <p role="alert" className={css.error}>{t(pendingOther ? "launchPendingOther" : "directPublishError")}</p> : null}
    </div>
    <footer><button type="button" className={css.secondary} disabled={busy} onClick={onClose}>{t("workspaceBack")}</button><div>
      {state ? <button type="button" className={css.secondary} disabled={busy} onClick={() => void run(refresh)}>{t("launchCheck")}</button> : null}
      {applied && state?.site ? <a className={css.primary} href={state.site.domainState === "live" && state.site.publicUrl ? state.site.publicUrl : state.site.technicalUrl} target="_blank" rel="noopener noreferrer">{t("launchOpen")} ↗</a>
        : awaitingPublic ? <button type="button" className={css.primary} disabled={busy} onClick={() => void run(refresh)}>{t("launchCheck")}</button>
        : <button type="button" className={css.primary} disabled={busy || !enabled || !projectHash} onClick={publish}>{t(busy ? "launchWorking" : pending ? "launchResume" : "launchPublish")} ✦</button>}
    </div></footer>
  </section>;
}
