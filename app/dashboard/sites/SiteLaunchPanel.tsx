"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { SiteGeneratedProject } from "@/lib/sites/generationContracts";
import type { WordPressPoolAssignment } from "@/lib/sites/poolContracts";
import type { SitePublication, SitePublicationReceipt } from "@/lib/sites/publishingContracts";
import { confirmInrcy } from "@/lib/inrcyDialog";
import { requestSiteJson, requestAdminPoolPreparation, siteConnectionErrorKey, siteRequestErrorCode, SiteConnectionRequestError } from "./siteConnectionClient";
import css from "./SiteLaunchPanel.module.css";

type Props = { accountId: string; project: SiteGeneratedProject; domain: string | null; enabled: boolean;
  onClose: () => void; onBusyChange: (busy: boolean) => void; onPublished: (published: boolean) => void };
type PoolState = { assignment: WordPressPoolAssignment | null; existingConnection: boolean; request?:{id:string;status:"waiting"|"reserved";projectHash:string;idempotencyKey?:string}|null };
type PublicationState = { publication: SitePublication | null; remote: SitePublicationReceipt | null };

export default function SiteLaunchPanel({ accountId, project, domain, enabled, onClose, onBusyChange, onPublished }: Props) {
  const t = useTranslations("dashboard.siteWorkspace");
  const [pool, setPool] = useState<PoolState | null>(null), [publication, setPublication] = useState<PublicationState | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [projectHash, setProjectHash] = useState("");
  const alive = useRef(true), operation = useRef(false), controller = useRef<AbortController | null>(null), prepareKey = useRef<string | null>(null);
  const sequence = useRef(0);
  const capacityWaits = useRef(0);
  const publicationKey = useRef<{ key: string; hash: string; version: number } | null>(null);
  const assigned = pool?.assignment?.status === "assigned", waiting = pool?.request?.status === "waiting";
  const current = publication?.publication, applied = Boolean(current?.status === "applied" && projectHash && current.projectHash === projectHash);
  const publicationWaiting=current?.status==="pending";
  const pendingOtherProject = Boolean(current && current.status !== "applied" && projectHash && current.projectHash !== projectHash);
  useEffect(() => { alive.current = true; return () => { alive.current = false; sequence.current += 1; operation.current = false; controller.current?.abort(); }; }, []);
  useEffect(() => { onBusyChange(busy); return () => onBusyChange(false); }, [busy, onBusyChange]);
  useEffect(() => { onPublished(applied); }, [applied, onPublished]);
  useEffect(() => {
    let active = true;
    setProjectHash("");
    void crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(project))).then(bytes => {
      if (active) setProjectHash(Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, "0")).join(""));
    });
    return () => { active = false; };
  }, [project]);
  const refresh = useCallback(async (signal: AbortSignal) => {
    const state = await requestSiteJson<PoolState>("/api/sites/pool", accountId, signal);
    if (!alive.current || signal.aborted) return;
    setPool(state);
    if (state.assignment?.status === "assigned") {
      const saved = await requestSiteJson<PublicationState>("/api/sites/publication", accountId, signal);
      if (alive.current && !signal.aborted) setPublication(saved);
    } else setPublication(null);
  }, [accountId]);
  const run = useCallback(async (action: (signal: AbortSignal) => Promise<void>) => {
    if (operation.current) return;
    operation.current = true; const revision = ++sequence.current; controller.current?.abort(); const request = new AbortController(); controller.current = request;
    setBusy(true); setError(null);
    try { await action(request.signal); }
    catch (issue) {
      if (!alive.current || request.signal.aborted) return;
      const code = siteRequestErrorCode(issue);
      setError(code === "SITE_SQL_CAPACITY_UNAVAILABLE" ? siteConnectionErrorKey(code) : code === "SITE_POOL_UNAVAILABLE" ? "launchNoSpace" : code === "SITE_POOL_CONFLICT" ? "launchExisting"
        : code === "SITE_PUBLISH_RECONCILIATION_REQUIRED" ? "launchUncertain" : "launchError");
    } finally { if (revision === sequence.current) { operation.current = false; if (alive.current && !request.signal.aborted) setBusy(false); } }
  }, []);
  useEffect(() => {
    sequence.current+=1;controller.current?.abort();operation.current=false;prepareKey.current=null;publicationKey.current=null;capacityWaits.current=0;setPool(null);setPublication(null);
    void run(refresh);
    return()=>{sequence.current+=1;controller.current?.abort();operation.current=false;};
  }, [refresh, run]);
  const prepareSpace = useCallback(async (signal:AbortSignal) => {
    if(!projectHash)return;
    if(pool?.request&&pool.request.projectHash!==projectHash)throw new SiteConnectionRequestError("SITE_POOL_CONFLICT");
    prepareKey.current ??= pool?.request?.idempotencyKey ?? crypto.randomUUID();
    const prepared = await requestSiteJson<PoolState>("/api/sites/pool", accountId, signal, "POST", { action: "prepare", idempotencyKey: prepareKey.current,projectHash,project });
    if (prepared.request?.status === "waiting") {
      const status = await requestAdminPoolPreparation(accountId, signal);
      capacityWaits.current = status === "waiting_capacity" ? Math.min(3,capacityWaits.current+1) : 0;
    }
    await refresh(signal);
  },[accountId,project,projectHash,pool?.request,refresh]);
  const prepare = () => void run(prepareSpace);
  useEffect(() => {
    if(!enabled||busy||!waiting||!projectHash||pool?.request?.projectHash!==projectHash)return;
    const timer=setTimeout(()=>void run(prepareSpace),20000*Math.max(1,capacityWaits.current));
    return()=>clearTimeout(timer);
  },[enabled,busy,waiting,projectHash,pool?.request?.projectHash,prepareSpace,run,error]);
  useEffect(()=>{
    if(!enabled||busy||!publicationWaiting)return;
    const timer=setTimeout(()=>void run(refresh),20000);
    return()=>clearTimeout(timer);
  },[enabled,busy,publicationWaiting,refresh,run]);
  const publish = () => void run(async signal => {
    if (!assigned || !projectHash || !publication?.remote) return;
    if (!await confirmInrcy({ title: t(pendingOtherProject ? "launchResume" : "launchPublish"), message: t(pendingOtherProject ? "launchResumeConfirm" : "launchConfirm"), confirmLabel: t(pendingOtherProject ? "launchResume" : "launchPublish"), cancelLabel: t("creationCancel") })) return;
    if (!alive.current || signal.aborted) return;
    if (pendingOtherProject && current) {
      await requestSiteJson("/api/sites/publication", accountId, signal, "POST", { action: "resume", id: current.id });
      await refresh(signal); publicationKey.current = null; return;
    }
    const retained = current && current.status !== "applied" ? { key: current.idempotencyKey, hash: current.projectHash, version: current.expectedVersion } : null;
    if (retained) publicationKey.current = retained;
    if (!publicationKey.current || publicationKey.current.hash !== projectHash) publicationKey.current = { key: crypto.randomUUID(), hash: projectHash, version: publication.remote.version };
    await requestSiteJson("/api/sites/publication", accountId, signal, "POST", { idempotencyKey: publicationKey.current.key,
      expectedVersion: publicationKey.current.version, project });
    await refresh(signal);
    publicationKey.current = null;
  });
  return <section className={css.launch} data-site-launch aria-busy={busy}>
    <header><span>{t("generationIdentity")}</span><h2>{t(applied ? "launchLive" : "launchTitle")}</h2><p>{t("launchLead")}</p></header>
    <ol className={css.steps} aria-label={t("launchTitle")}>
      <li data-done="true"><span>✓</span>{t("generationStepSite")}</li>
      <li data-done={assigned}><span>{assigned ? "✓" : "02"}</span>{t("launchSpace")}</li>
      <li data-done={applied}><span>{applied ? "✓" : "03"}</span>{t("launchOnline")}</li>
    </ol>
    <div className={css.card}>
      <div className={css.orbit} aria-hidden="true"><span>✦</span><i /><b /></div>
      <span className={css.status}>{t(assigned ? "launchPrepared" : "launchSpace")}</span>
      <h3>{project.title}</h3><p className={css.tagline}>{project.tagline}</p>
      <div className={css.pills}><span>{t("launchPages", { count: project.pages.length })}</span>{domain ? <span>{domain}</span> : null}</div>
      <p className={css.hint}>{t(pool?.existingConnection ? "launchExisting" : waiting || publicationWaiting ? "launchQueued" : assigned ? "launchTechnical" : "launchAutomatic")}</p>
      {assigned && pool?.assignment ? <span className={css.address}>{new URL(pool.assignment.technicalUrl).hostname}</span> : null}
      {error || pendingOtherProject ? <p role="alert" className={css.error}>{t(pendingOtherProject ? "launchPendingOther" : error!)}</p> : null}
      {!pool && !busy ? <button type="button" className={css.secondary} onClick={() => void run(refresh)}>{t("connectionRetry")}</button> : null}
    </div>
    <footer><button type="button" className={css.secondary} disabled={busy} onClick={onClose}>{t("workspaceBack")}</button>
      <div>{assigned ? <button type="button" className={css.secondary} disabled={busy} onClick={() => void run(refresh)}>{t("launchCheck")}</button> : null}
      {applied && pool?.assignment ? <a className={css.primary} href={pool.assignment.technicalUrl} target="_blank" rel="noopener noreferrer">{t("launchOpen")} ↗</a>
        : assigned ? <button type="button" className={css.primary} disabled={busy || publicationWaiting || !enabled || !projectHash || !publication?.remote} onClick={publish}>{t(busy || publicationWaiting ? "launchWorking" : pendingOtherProject ? "launchResume" : "launchPublish")} ✦</button>
        : <button type="button" className={css.primary} disabled={busy || !enabled || !pool || pool.existingConnection || !projectHash} onClick={prepare}>{t(busy ? "launchWorking" : waiting ? "launchCheck" : "launchPrepare")} →</button>}</div>
    </footer>
  </section>;
}
