"use client";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { SiteGeneratedImage, SiteGeneratedProject } from "@/lib/sites/generationContracts";
import type { SiteImageLibraryResult, SiteImagePreparationResult, SiteImageSlot } from "@/lib/sites/imageContracts";
import { SITE_CREATE_MEDIA_IMAGES_LIMIT, SITE_IMAGE_GALLERY_LIMIT, suggestedSiteImageAlt } from "@/lib/sites/siteImagePolicy";
import { SITE_EDIT_CREDITS } from "@/lib/sites/siteCreditPricing";
import type { SiteUsageProps } from "./siteUsage";
import { fetchSiteImageLibrary, generateSiteImageClient, parseSiteImagePreparation, prepareSiteImageClient,
  promoteSiteGalleryImage, removeSiteImage, replaceSiteImage, selectSiteImageClient, siteImagePendingKey, SiteImagesRequestError, uploadSiteImageClient } from "./siteImagesClient";
import css from "./SiteImagesPanel.module.css";
import WordPressDictation from "./WordPressDictation";

export type SiteImagesPanelProps = { accountId: string; project: SiteGeneratedProject; enabled: boolean; unlimited?: boolean; aiEdits?: SiteUsageProps["aiEdits"]; onClose: () => void;
  onProjectChange: (project: SiteGeneratedProject) => void; onBusyChange: (busy: boolean) => void };
type Pending = { preparation: SiteImagePreparationResult; slot: SiteImageSlot; generatedAt: string; imageId?: string };
export default function SiteImagesPanel({ accountId, project, enabled, aiEdits, unlimited = aiEdits?.unlimited === true, onClose, onProjectChange, onBusyChange }: SiteImagesPanelProps) {
  const studio = aiEdits?.wallet === "studio";
  const t = useTranslations("dashboard.siteWorkspace"), headingId = useId(), inputId = useId();
  const [tab, setTab] = useState<"photos" | "ai">("photos"), [slot, setSlot] = useState<SiteImageSlot>("hero");
  const [processing, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [notice, setNotice] = useState<string | null>(null);
  const [dictating, setDictating] = useState(false), busy = processing || dictating;
  const [library, setLibrary] = useState<SiteImageLibraryResult | null>(null), [offset, setOffset] = useState(0);
  const [direction, setDirection] = useState(""), [description, setDescription] = useState(suggestedSiteImageAlt(project));
  const [pending, setPending] = useState<Pending | null>(null), [edits, setEdits] = useState<Record<string, string>>({});
  const input = useRef<HTMLInputElement>(null), controller = useRef<AbortController | null>(null), operation = useRef(false), alive = useRef(true);
  const latest = useRef({ accountId, project, onProjectChange, onBusyChange });
  latest.current = { accountId, project, onProjectChange, onBusyChange };
  const identity = `${accountId}:${project.id}:${project.generatedAt}`, currentIdentity = useRef(identity);
  currentIdentity.current = identity;
  const pendingKey = siteImagePendingKey(accountId, project.id), hero = project.visuals?.hero ?? null, gallery = project.visuals?.gallery ?? [];
  const canAct = enabled && !busy, galleryFull = slot === "gallery" && gallery.length >= SITE_IMAGE_GALLERY_LIMIT;
  useEffect(() => { alive.current = true; return () => { alive.current = false; controller.current?.abort(); latest.current.onBusyChange(false); }; }, []);
  useEffect(() => { latest.current.onBusyChange(busy); }, [busy]);
  useEffect(() => {
    controller.current?.abort(); operation.current = false; setBusy(false); setLibrary(null); setOffset(0); setPending(null); setEdits({}); setError(null); setNotice(null);
    setDescription(suggestedSiteImageAlt(latest.current.project));
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(pendingKey) || "null");
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        const value = raw as Record<string, unknown>, preparation = parseSiteImagePreparation(value.preparation, accountId);
        if (value.generatedAt === project.generatedAt && (value.slot === "hero" || value.slot === "gallery") && preparation
          && (value.imageId === undefined || typeof value.imageId === "string" && /^[a-f0-9-]{36}$/u.test(value.imageId))) {
          setPending({ preparation, slot: value.slot, generatedAt: project.generatedAt, ...(value.imageId ? { imageId: value.imageId as string } : {}) }); setTab("ai");
        }
      }
    } catch { /* An unavailable local cache never triggers a billable request. */ }
  }, [accountId, project.id, project.generatedAt, pendingKey]);
  const savePending = (value: Pending | null) => { setPending(value); try { if (value) localStorage.setItem(pendingKey, JSON.stringify(value)); else localStorage.removeItem(pendingKey); } catch { /* Server idempotency still owns this mounted attempt. */ } };
  const messageFor = (cause: unknown) => {
    const code = cause instanceof SiteImagesRequestError ? cause.code : "SITE_IMAGE_UNAVAILABLE";
    if (code === "SITE_AI_EDITS_EXHAUSTED") return unlimited ? "imagesError" : studio ? "studioInsufficient" : "siteEditsExhausted";
    if (code === "SITE_IMAGE_QUOTE_CHANGED") return "mediaCollectionPriceChanged";
    if (/QUOTA_REACHED|quota_exceeded|insufficient.*credit/iu.test(code)) return studio && !unlimited ? "studioInsufficient" : "imagesErrorCredits";
    if (/TOO_LARGE/iu.test(code)) return "imagesErrorSize";
    if (/INVALID_FILE/iu.test(code)) return "imagesErrorFormat";
    if (/ACCOUNT_CHANGED/iu.test(code)) return "imagesErrorAccount";
    if (/IN_PROGRESS|incomplete|RESPONSE_INCOMPLETE/iu.test(code)) return "imagesErrorPending";
    return "imagesError";
  };
  const run = async (task: (signal: AbortSignal, valid: () => boolean) => Promise<void>) => {
    if (!enabled || operation.current) return;
    operation.current = true; setBusy(true); setError(null); setNotice(null);
    const started = currentIdentity.current, abort = new AbortController(); controller.current = abort;
    const valid = () => alive.current && !abort.signal.aborted && currentIdentity.current === started;
    try { await task(abort.signal, valid); }
    catch (cause) { if (valid()) setError(messageFor(cause)); }
    finally { if (valid()) { setBusy(false); operation.current = false; controller.current = null; } }
  };
  const attach = (image: SiteGeneratedImage, target: SiteImageSlot) => {
    const current = latest.current; if (current.accountId !== accountId || current.project.id !== project.id) return;
    current.onProjectChange(replaceSiteImage(current.project, image, target)); setNotice("imagesAdded");
  };
  const chooseLibrary = (id: string) => void run(async (signal, valid) => {
    const image = await selectSiteImageClient(accountId, id, description, signal);
    if (valid()) attach(image, slot);
  });
  const loadLibrary = (next: number) => void run(async (signal, valid) => { const result = await fetchSiteImageLibrary(accountId, next, signal); if (valid()) { setLibrary(result); setOffset(next); } });
  const upload = (file: File) => void run(async (signal, valid) => { const image = await uploadSiteImageClient(accountId, file, description, signal); if (valid()) attach(image, slot); });
  const prepare = () => void run(async (signal, valid) => {
    const preparation = await prepareSiteImageClient(accountId, project, slot, direction, signal);
    if (valid()) savePending({ preparation, slot, generatedAt: project.generatedAt });
  });
  const generate = () => { if (!pending) return; void run(async (signal, valid) => {
    // Keep the accepted quote/request ID on every uncertain response and across reloads.
    const imageId = pending.imageId || await generateSiteImageClient(accountId, pending.preparation, signal, unlimited);
    if (!valid()) return;
    const next = { ...pending, imageId }; savePending(next);
    const image = await selectSiteImageClient(accountId, imageId, description, signal, true);
    if (valid()) { attach(image, pending.slot); savePending(null); }
  }); };
  const remove = (image: SiteGeneratedImage) => { if (canAct) onProjectChange(removeSiteImage(project, image.id)); };
  const commitAlt = (image: SiteGeneratedImage) => {
    const value = (edits[image.id] ?? image.alt).trim();
    if (!value || value.length > 200 || /[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value)) { setError("imagesErrorAlt"); setEdits(previous => ({ ...previous, [image.id]: image.alt })); return; }
    onProjectChange({ ...project, visuals: { ...project.visuals, hero: hero?.id === image.id ? { ...hero, alt: value } : hero,
      gallery: gallery.map(item => item.id === image.id ? { ...item, alt: value } : item) } });
  };
  const quote = pending?.preparation.quote;
  const freeEdit = quote?.funding === "edits" && (quote.unlimited === true || unlimited);
  const recoveryOnly = unlimited && pending && !quote?.funding;
  const studioImage = studio && !unlimited && !freeEdit && (!quote || quote.funding === "edits");
  const insufficient = studioImage && !pending && aiEdits.remaining < SITE_EDIT_CREDITS;
  const priceChanged = studioImage && quote && !pending?.imageId && quote.credits !== SITE_EDIT_CREDITS;
  const photo = (image: SiteGeneratedImage, main = false) => <figure key={image.id} className={main ? css.heroPhoto : css.galleryPhoto}>
    <img src={image.url} alt={image.alt} width={image.width} height={image.height} />
    <figcaption><span>{image.source === "ai" ? t("imagesSourceAi") : t("imagesSourceUpload")}</span><button type="button" onClick={() => remove(image)} disabled={!canAct} aria-label={t("imagesRemoveNamed", { name: image.alt })}>×</button></figcaption>
    <input aria-label={t("imagesAlt")} maxLength={200} disabled={!canAct} value={edits[image.id] ?? image.alt}
      onChange={event => setEdits(previous => ({ ...previous, [image.id]: event.target.value }))} onBlur={() => commitAlt(image)} />
    {!main && <button type="button" className={css.promote} disabled={!canAct} aria-label={t("mediaSimpleMakeHero",{name:image.alt})} onClick={() => onProjectChange(promoteSiteGalleryImage(project,image.id))}>{t("mediaGridSetHero")}</button>}
  </figure>;
  return <section className={css.panel} aria-labelledby={headingId} aria-busy={busy}>
    <header className={css.header}><div><span className={css.eyebrow}>iNrCy · Images</span><h2 id={headingId}>{t("imagesTitle")}</h2><p>{t("imagesIntro")}</p></div><button type="button" className={css.close} onClick={onClose} disabled={busy}>{t("imagesDone")} <span aria-hidden="true">↗</span></button></header>
    <div className={css.body}><div className={css.editor}>
      <div className={css.tabs} role="tablist" aria-label={t("imagesMode")}><button type="button" role="tab" id={`${inputId}-photos`} aria-controls={`${inputId}-content`} aria-selected={tab === "photos"} tabIndex={tab === "photos" ? 0 : -1} disabled={busy} onClick={() => setTab("photos")} onKeyDown={event => { if (event.key === "ArrowRight" || event.key === "ArrowLeft") { setTab("ai"); document.getElementById(`${inputId}-ai`)?.focus(); } }}>{t("imagesPhotos")}</button><button type="button" role="tab" id={`${inputId}-ai`} aria-controls={`${inputId}-content`} aria-selected={tab === "ai"} tabIndex={tab === "ai" ? 0 : -1} disabled={busy} onClick={() => setTab("ai")} onKeyDown={event => { if (event.key === "ArrowRight" || event.key === "ArrowLeft") { setTab("photos"); document.getElementById(`${inputId}-photos`)?.focus(); } }}>{t("imagesCreateAi")}</button></div>
      <fieldset className={css.slots} disabled={!canAct || Boolean(pending)}><legend>{t("imagesPlacement")}</legend><label><input type="radio" name={`${inputId}-slot`} value="hero" checked={slot === "hero"} onChange={() => setSlot("hero")} />{t("imagesHero")}</label><label><input type="radio" name={`${inputId}-slot`} value="gallery" checked={slot === "gallery"} onChange={() => setSlot("gallery")} />{t("imagesGallery")} <small>{gallery.length}/{SITE_IMAGE_GALLERY_LIMIT}</small></label></fieldset>
      <label className={css.field}>{t("imagesAlt")}<input value={description} maxLength={200} disabled={!canAct} onChange={event => setDescription(event.target.value)} placeholder={t("imagesAltPlaceholder")} /></label>
      <div id={`${inputId}-content`} role="tabpanel" aria-labelledby={`${inputId}-${tab}`} className={css.content}>
        {tab === "photos" ? <><div className={css.actions}><button type="button" className={css.primary} onClick={() => input.current?.click()} disabled={!canAct || galleryFull || !description.trim()}>{t("imagesUpload")}</button><button type="button" onClick={() => loadLibrary(0)} disabled={!canAct}>{t("imagesLibrary")}</button><input ref={input} type="file" accept="image/jpeg,image/png,image/webp,image/avif" hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) upload(file); }} /></div><p className={css.hint}>{t("imagesUploadHint")}</p>
          {library && <div className={css.library}><div className={css.libraryGrid}>{library.items.map(item => <button key={item.id} type="button" onClick={() => chooseLibrary(item.id)} disabled={!canAct || galleryFull || !description.trim()} aria-label={t("imagesUseNamed", { name: item.title || description })}><img src={item.previewUrl} width={160} height={100} alt={item.title || ""} /><span>{item.title || t("imagesPhoto")}</span></button>)}</div>{!library.items.length && <p>{t("imagesLibraryEmpty")}</p>}<nav aria-label={t("imagesLibraryPages")} className={css.pages}><button type="button" disabled={!canAct || offset === 0} onClick={() => loadLibrary(Math.max(0, offset - 4))}>← {t("imagesPrevious")}</button><button type="button" disabled={!canAct || library.nextOffset === null} onClick={() => loadLibrary(library.nextOffset ?? 0)}>{t("imagesNext")} →</button></nav></div>}</>
          : <><div className={css.field}>
              <label htmlFor={inputId + "-direction"}>{t("imagesDirection")}</label>
              <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
                <textarea id={inputId + "-direction"} style={{ minWidth: 0 }} value={direction} maxLength={400} rows={2}
                  disabled={!canAct || Boolean(pending)} onChange={event => setDirection(event.target.value)} placeholder={t("imagesDirectionPlaceholder")} />
                <WordPressDictation key={identity} value={direction} maxLength={400} onChange={setDirection}
                  disabled={!canAct || Boolean(pending)} onBusyChange={setDictating} />
              </div>
            </div>
            <p className={css.hint}>{t("imagesAiHint")}</p>
            <div className={css.actions}>
              {pending ? <>
                <button type="button" className={css.primary} onClick={generate}
                  disabled={!canAct || priceChanged || pending.slot === "gallery" && gallery.length >= SITE_IMAGE_GALLERY_LIMIT || !description.trim()}>
                  {pending.imageId ? t("imagesFinish") : recoveryOnly ? t("generationRecoveryResume")
                    : freeEdit || studioImage || quote?.funding === "included" ? t("imagesCreateAi")
                    : quote?.funding === "edits" ? t("siteImageEditAction") : t("imagesGenerate", { credits: pending.preparation.quote.credits })}
                </button>
                <button type="button" onClick={() => savePending(null)} disabled={!canAct}>{t("imagesNewIdea")}</button>
              </> : <button type="button" className={css.primary} onClick={prepare}
                disabled={!canAct || insufficient || galleryFull || !description.trim()}>{t(unlimited || studio ? "siteImagePrepare" : "imagesPrepare")}</button>}
            </div>
            {studioImage && !pending?.imageId ? <p className={css.hint} role="status">
              {t("studioCost",{cost:SITE_EDIT_CREDITS})} · {t("studioBalance",{remaining:aiEdits.remaining})}
              {priceChanged ? <> · {t("mediaCollectionPriceChanged")}</> : insufficient ? <> · {t("studioInsufficient")}</> : null}
            </p> : quote && !recoveryOnly && !pending?.imageId && <p className={css.hint}>{freeEdit ? t("siteCreditsUnlimited")
              : quote.funding === "included" ? t("siteCollectionIncluded",{count:1})
              : quote.funding ? t("siteImageEditCost") : t("imagesCreditQuote", { credits: quote.credits, remaining: quote.remaining ?? 0 })}</p>}</>}
      </div>
      <div className={css.feedback} role="status" aria-live="polite">{processing ? <span className={css.busy}><span aria-hidden="true" />{t("imagesWorking")}</span> : error ? <span className={css.error}>{t(error)}</span> : galleryFull ? t("imagesCollectionGalleryFull", { max: SITE_IMAGE_GALLERY_LIMIT }) : notice ? t(notice) : t("imagesDurable")}</div>
    </div><aside className={css.selection} aria-label={t("imagesSelected")}><div className={css.selectionTitle}><h3>{t("imagesSelected")}</h3><span>{(hero ? 1 : 0) + gallery.length}/{SITE_CREATE_MEDIA_IMAGES_LIMIT}</span></div>{hero ? photo(hero, true) : <div className={css.emptyHero}><svg viewBox="0 0 64 48" aria-hidden="true"><rect x="3" y="3" width="58" height="42" rx="8" /><circle cx="45" cy="15" r="5" /><path d="m9 37 15-17 12 13 8-8 12 12" /></svg><span>{t("imagesHeroEmpty")}</span></div>}<div className={css.gallery}>{gallery.map(image => photo(image))}{!gallery.length && <p>{t("imagesCollectionGalleryEmpty", { max: SITE_IMAGE_GALLERY_LIMIT })}</p>}</div></aside></div>
  </section>;
}
