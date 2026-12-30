"use client";
import { getClientUserFacingErrorMessage as getSafeClientErrorMessage } from "@/lib/userFacingErrors";

import { useInrAssistantVideoCommands } from "../_hooks/useInrAssistantVideoCommands";
import { loadInrAssistantLibraryVideo } from "@/lib/inrAssistantMediaUiClient";

import { useTranslations } from "next-intl";
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent } from "react";

import MediaLibraryPickerModal, {
  type MediaLibraryPickerItem,
} from "./MediaLibraryPickerModal";
import BoosterVideoFormatManager from "../booster/publier/components/BoosterVideoFormatManager";
import type { BoosterVideoTransformedVariant } from "@/lib/boosterVideoTransforms";
import {
  normalizeVideoAdaptationMode,
  normalizeVideoFormat,
  type BoosterVideoSourceMetadata,
  type ChannelKey,
  type VideoAdaptationMode,
  type VideoFormat,
} from "../booster/publier/publishModal.shared";
import {
  UNIVERSAL_MEDIA_VIDEO_EXTENSIONS,
  UNIVERSAL_MEDIA_VIDEO_HARD_MAX_BYTES,
  UNIVERSAL_MEDIA_VIDEO_MIME_TYPES,
  detectUniversalUploadMediaType,
  getUniversalMediaContentType,
} from "@/lib/mediaUploadPolicy";

import styles from "./MediaVideoRetoucher.module.css";

export type MediaVideoRetoucherInitialContext = {
  channel: ChannelKey;
  format: VideoFormat;
  adaptationMode: VideoAdaptationMode;
  storagePath?: string | null;
  publicUrl?: string | null;
  durationSeconds?: number | null;
  size?: number | null;
  sourceMetadata?: BoosterVideoSourceMetadata | null;
  transformedVariants?: BoosterVideoTransformedVariant[];
  deferTechnicalPreparationUntilPublish?: boolean;
  mediaRecord?: Record<string, unknown> | null;
};

export type MediaVideoRetoucherSource = {
  file: File | null;
  url: string;
  name: string;
  mimeType: string;
  size: number;
  durationSeconds: number | null;
  storagePath: string | null;
  sourceMetadata: BoosterVideoSourceMetadata | null;
  libraryItem?: MediaLibraryPickerItem | null;
};

export type MediaVideoRetoucherSavedValue = {
  source: MediaVideoRetoucherSource;
  channel: ChannelKey;
  format: VideoFormat;
  adaptationMode: VideoAdaptationMode;
  transformedVariants: BoosterVideoTransformedVariant[];
  deferTechnicalPreparationUntilPublish: boolean;
  mediaRecord: Record<string, unknown> | null;
};

export type MediaVideoRetoucherSaveOptions = { isCurrent: () => boolean; keepOpen?: boolean };
export type MediaVideoRetoucherSaveReceipt = { mediaId: string };

type MediaVideoRetoucherProps = {
  initialSource?: File | null;
  initialPreview?: {
    url: string;
    name: string;
    mimeType?: string;
    size?: number;
  } | null;
  initialSourceLoading?: boolean;
  initialContext?: MediaVideoRetoucherInitialContext | null;
  onEditingChange?: (editing: boolean) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onSaved?: (value: MediaVideoRetoucherSavedValue, options?: MediaVideoRetoucherSaveOptions) => void | MediaVideoRetoucherSaveReceipt | Promise<void | MediaVideoRetoucherSaveReceipt>;
  acceptMode?: "library" | "insert";
};

const SOURCE_ACCEPT = [
  ...UNIVERSAL_MEDIA_VIDEO_MIME_TYPES,
  ...UNIVERSAL_MEDIA_VIDEO_EXTENSIONS.map((extension) => `.${extension}`),
].join(",");

function orientationFor(width: number, height: number) {
  if (!width || !height) return "unknown" as const;
  if (Math.abs(width - height) <= Math.max(width, height) * 0.04) {
    return "square" as const;
  }
  return width > height ? ("horizontal" as const) : ("vertical" as const);
}

function ratioLabel(width: number, height: number) {
  if (!width || !height) return "";
  const ratio = width / height;
  if (Math.abs(ratio - 16 / 9) < 0.04) return "16:9";
  if (Math.abs(ratio - 9 / 16) < 0.04) return "9:16";
  if (Math.abs(ratio - 1) < 0.04) return "1:1";
  if (Math.abs(ratio - 4 / 5) < 0.04) return "4:5";
  return `${width}:${height}`;
}

async function readBrowserVideoMetadata(file: File) {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<BoosterVideoSourceMetadata | null>((resolve) => {
      const video = document.createElement("video");
      let settled = false;
      const finish = (value: BoosterVideoSourceMetadata | null) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        video.onloadedmetadata = null;
        video.onerror = null;
        resolve(value);
      };
      const timeout = window.setTimeout(() => finish(null), 8_000);
      video.preload = "metadata";
      video.muted = true;
      video.playsInline = true;
      video.onloadedmetadata = () => {
        const width = Number(video.videoWidth || 0);
        const height = Number(video.videoHeight || 0);
        const duration = Number.isFinite(video.duration)
          ? video.duration
          : null;
        const orientation = orientationFor(width, height);
        finish({
          width: width || null,
          height: height || null,
          duration,
          size: file.size,
          type: getUniversalMediaContentType({
            mediaType: "video",
            name: file.name,
            mimeType: file.type,
          }),
          ratio: width && height ? width / height : null,
          ratioLabel: ratioLabel(width, height),
          orientation,
          orientationLabel: orientation,
        });
      };
      video.onerror = () => finish(null);
      video.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

function sourceFromLibraryItem(
  item: MediaLibraryPickerItem
): MediaVideoRetoucherSource | null {
  const url = String(item.signed_url || "").trim();
  if (!url || item.media_type !== "video") return null;
  const width = Number(item.width || 0);
  const height = Number(item.height || 0);
  const duration = Number(item.duration_seconds || 0) || null;
  const orientation = orientationFor(width, height);
  return {
    file: null,
    url,
    name: item.original_file_name || item.title || "video-inrstudio.mp4",
    mimeType: getUniversalMediaContentType({
      mediaType: "video",
      name: item.original_file_name || item.title,
      mimeType: item.mime_type,
    }),
    size: Number(item.size_bytes || 0),
    durationSeconds: duration,
    storagePath: item.storage_path || null,
    sourceMetadata: {
      width: width || null,
      height: height || null,
      duration,
      size: Number(item.size_bytes || 0),
      type: item.mime_type || "video/mp4",
      ratio: width && height ? width / height : null,
      ratioLabel: ratioLabel(width, height),
      orientation,
      orientationLabel: orientation,
    },
    libraryItem: item,
  };
}

export default function MediaVideoRetoucher({
  initialSource = null,
  initialPreview = null,
  initialSourceLoading = false,
  initialContext = null,
  onEditingChange,
  onDirtyChange,
  onSaved,
  acceptMode = "library",
}: MediaVideoRetoucherProps) {
  const i18nT = useTranslations("shell");
  const mediaT = useTranslations("media");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const ownedUrlRef = useRef<string | null>(null);
  const initializedPreviewRef = useRef(false);
  const initializedFileRef = useRef<File | null>(null);
  const [source, setSource] = useState<MediaVideoRetoucherSource | null>(null);
  const [format, setFormat] = useState<VideoFormat>(() =>
    normalizeVideoFormat(
      initialContext?.channel || "site_web",
      initialContext?.format || "original"
    )
  );
  const [adaptationMode, setAdaptationMode] = useState<VideoAdaptationMode>(
    () =>
      normalizeVideoAdaptationMode(
        initialContext?.adaptationMode || "safe_frame"
      )
  );
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [isMobile, setIsMobile] = useState(false);
  const channel: ChannelKey = initialContext?.channel || "site_web";
  const sourceMatchesInitial = Boolean(source && (source.storagePath && source.storagePath === initialContext?.storagePath
    || source.file && source.file === initialSource || source.url === initialPreview?.url));
  const sourceVariants = sourceMatchesInitial ? initialContext?.transformedVariants || [] : [];
  const saveLock = useRef(false);
  const savedCopy = useRef<{ source: MediaVideoRetoucherSource; format: VideoFormat; adaptationMode: VideoAdaptationMode; channel: ChannelKey; mediaId: string } | null>(null);
  const saveState = useRef({ source, format, adaptationMode, channel, mounted: true });
  useLayoutEffect(() => { saveState.current = { source, format, adaptationMode, channel, mounted: true }; });
  useEffect(() => () => { saveState.current.mounted = false; }, []);

  useInrAssistantVideoCommands({
    snapshot: { source, format, adaptationMode, channel, initialSourceLoading },
    enabled: !saving && !initialSourceLoading,
    hasSource: Boolean(source), canSave: Boolean(source) && !saved && acceptMode === "library",
    channel, pendingChanges: Boolean(source) && !saved,
    async apply(command, stillCurrent, scopeCurrent) {
      if (!stillCurrent() || saving || initialSourceLoading) return false;
      if (command.command === "select_video_source") {
        const item = await loadInrAssistantLibraryVideo(command.mediaId, stillCurrent);
        if (!item || !stillCurrent()) return false;
        if (source?.libraryItem?.id === item.id) return true;
        const next = sourceFromLibraryItem(item);
        if (!next) return false;
        clearOwnedUrl(); setSource(next); setSaved(false); setError("");
        return true;
      }
      if (command.command === "save_video_retouch") return save({ keepOpen: true, isCurrent: scopeCurrent });
      if (!source || command.patch.format && normalizeVideoFormat(channel, command.patch.format) !== command.patch.format) return false;
      setSaved(false);
      if (command.patch.format) setFormat(command.patch.format);
      if (command.patch.adaptationMode) setAdaptationMode(command.patch.adaptationMode);
      return true;
    },
    isApplied(command) {
      if (command.command === "select_video_source") return source?.libraryItem?.id === command.mediaId;
      if (command.command === "save_video_retouch") return saved;
      return (command.patch.format === undefined || format === command.patch.format)
        && (command.patch.adaptationMode === undefined || adaptationMode === command.patch.adaptationMode);
    },
  });

  useEffect(() => {
    onEditingChange?.(saving || Boolean(initialSourceLoading && !source));
    return () => onEditingChange?.(false);
  }, [initialSourceLoading, onEditingChange, saving, source]);

  useEffect(() => {
    onDirtyChange?.(Boolean(source) && !saved);
    return () => onDirtyChange?.(false);
  }, [onDirtyChange, saved, source]);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 760px)");
    const update = () => setIsMobile(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!initialPreview || initializedPreviewRef.current) return;
    initializedPreviewRef.current = true;
    setSource({
      file: null,
      url: initialPreview.url,
      name: initialPreview.name || "video-inrstudio.mp4",
      mimeType: getUniversalMediaContentType({
        mediaType: "video",
        name: initialPreview.name,
        mimeType:
          initialPreview.mimeType || initialContext?.sourceMetadata?.type,
      }),
      size: Number(initialContext?.size || initialPreview.size || 0),
      durationSeconds: initialContext?.durationSeconds || null,
      storagePath: initialContext?.storagePath || null,
      sourceMetadata: initialContext?.sourceMetadata || null,
    });
  }, [initialContext, initialPreview]);

  useEffect(() => {
    if (!initialSource || initializedFileRef.current === initialSource) return;
    if (
      detectUniversalUploadMediaType({
        name: initialSource.name,
        mimeType: initialSource.type,
      }) !== "video"
    ) {
      return;
    }
    initializedFileRef.current = initialSource;
    const previewUrl =
      initialPreview?.url || URL.createObjectURL(initialSource);
    if (!initialPreview?.url) ownedUrlRef.current = previewUrl;
    setSource((current) => ({
      file: initialSource,
      url: current?.url || previewUrl,
      name: initialSource.name || current?.name || "video-inrstudio.mp4",
      mimeType: getUniversalMediaContentType({
        mediaType: "video",
        name: initialSource.name,
        mimeType: initialSource.type,
      }),
      size: initialSource.size,
      durationSeconds:
        current?.durationSeconds || initialContext?.durationSeconds || null,
      storagePath: current?.storagePath || initialContext?.storagePath || null,
      sourceMetadata:
        current?.sourceMetadata || initialContext?.sourceMetadata || null,
      libraryItem: current?.libraryItem || null,
    }));
    void readBrowserVideoMetadata(initialSource).then((metadata) => {
      if (!metadata) return;
      setSource((current) =>
        current?.file === initialSource
          ? {
              ...current,
              durationSeconds: metadata.duration,
              sourceMetadata: metadata,
            }
          : current
      );
    });
  }, [initialContext, initialPreview, initialSource]);

  useEffect(
    () => () => {
      if (ownedUrlRef.current) URL.revokeObjectURL(ownedUrlRef.current);
    },
    []
  );

  const clearOwnedUrl = () => {
    if (ownedUrlRef.current) URL.revokeObjectURL(ownedUrlRef.current);
    ownedUrlRef.current = null;
  };

  const selectFile = async (file: File | null | undefined) => {
    if (!file) return;
    setError("");
    setSaved(false);
    if (
      detectUniversalUploadMediaType({
        name: file.name,
        mimeType: file.type,
      }) !== "video"
    ) {
      setError(i18nT("choisissez_un_fichier_video_pris_en_7f07cb40"));
      return;
    }
    if (file.size > UNIVERSAL_MEDIA_VIDEO_HARD_MAX_BYTES) {
      setError(i18nT("cette_video_depasse_la_limite_technique_dbb1ddaa"));
      return;
    }
    clearOwnedUrl();
    const url = URL.createObjectURL(file);
    ownedUrlRef.current = url;
    const next: MediaVideoRetoucherSource = {
      file,
      url,
      name: file.name || "video-inrstudio.mp4",
      mimeType: getUniversalMediaContentType({
        mediaType: "video",
        name: file.name,
        mimeType: file.type,
      }),
      size: file.size,
      durationSeconds: null,
      storagePath: null,
      sourceMetadata: null,
    };
    setSource(next);
    const metadata = await readBrowserVideoMetadata(file);
    if (metadata) {
      setSource((current) =>
        current?.file === file
          ? {
              ...current,
              durationSeconds: metadata.duration,
              sourceMetadata: metadata,
            }
          : current
      );
    }
  };

  const clearSource = () => {
    clearOwnedUrl();
    setSource(null);
    setSaved(false);
    setError("");
  };

  const save = async (options?: { keepOpen?: boolean; isCurrent?: () => boolean }) => {
    if (!source || saving || saveLock.current || !onSaved) return false;
    const isCurrent = () => saveState.current.mounted && saveState.current.source === source
      && saveState.current.format === format && saveState.current.adaptationMode === adaptationMode
      && saveState.current.channel === channel && options?.isCurrent?.() !== false;
    if (!isCurrent()) return false;
    if (savedCopy.current?.source === source && savedCopy.current.format === format
      && savedCopy.current.adaptationMode === adaptationMode && savedCopy.current.channel === channel) {
      setError("");
      setSaved(true);
      return true;
    }
    saveLock.current = true;
    setSaving(true);
    setError("");
    try {
      const receipt = await onSaved({
        source,
        channel,
        format,
        adaptationMode,
        transformedVariants: sourceVariants,
        deferTechnicalPreparationUntilPublish:
          initialContext?.deferTechnicalPreparationUntilPublish === true,
        mediaRecord: source?.libraryItem ? source.libraryItem as unknown as Record<string, unknown> : sourceMatchesInitial ? initialContext?.mediaRecord || null : null,
      }, { isCurrent, keepOpen: acceptMode === "library" || options?.keepOpen });
      if (!isCurrent() || acceptMode === "library" && !receipt?.mediaId) return false;
      if (receipt?.mediaId) savedCopy.current = { source, format, adaptationMode, channel, mediaId: receipt.mediaId };
      setSaved(true);
      return true;
    } catch (caught) {
      if (!isCurrent()) return false;
      setError(
        getSafeClientErrorMessage(caught, i18nT("media_ui_e2056e9248"))
      );
      return false;
    } finally {
      saveLock.current = false;
      if (saveState.current.mounted) setSaving(false);
    }
  };

  const onDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragging(false);
    void selectFile(event.dataTransfer.files?.[0]);
  };

  return (
    <section className={styles.root} aria-label={i18nT("retoucher_une_video_825a9ac9")}>
      <input
        ref={fileInputRef}
        className={styles.hiddenInput}
        type="file"
        accept={SOURCE_ACCEPT}
        onChange={(event) => {
          void selectFile(event.currentTarget.files?.[0]);
          event.currentTarget.value = "";
        }}
      />

      {!source ? (
        <div className={styles.emptyWorkspace}>
          <article className={styles.sourcePanel}>
            <header className={styles.panelHeader}>
              <span>1</span>
              <div>
                <h2>{i18nT("video_a_retoucher_b53296ac")}</h2>
                <p>{i18nT("cette_video_reste_la_base_de_65337e6d")}</p>
              </div>
            </header>
            <button
              type="button"
              className={styles.dropzone}
              data-dragging={dragging ? "true" : "false"}
              aria-label={i18nT("choisir_une_video_a_retoucher_bd2734b6")}
              disabled={initialSourceLoading}
              onClick={() => fileInputRef.current?.click()}
              onDragEnter={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragOver={(event) => event.preventDefault()}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
            >
              <span className={styles.dropIcon}>＋</span>
              <strong>
                {initialSourceLoading
                  ? i18nT("preparation_de_la_video_1cabc807")
                  : i18nT("deposez_votre_video_ici_bc82d5bc")}
              </strong>
              <small>
                {i18nT("mp4_mov_webm_mpeg_avi_mkv_0bb3a20c")}{" "}</small>
            </button>
            <div className={styles.sourceActions}>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
              >
                {i18nT("choisir_sur_mon_appareil_b5f2c497")}{" "}</button>
              <button type="button" onClick={() => setLibraryOpen(true)}>
                {i18nT("choisir_dans_ma_mediatheque_dc58b0e0")}{" "}</button>
            </div>
          </article>

          <article className={styles.toolsPanel}>
            <header className={styles.panelHeader}>
              <span>2</span>
              <div>
                <h2>{i18nT("outils_video_1374a8dc")}</h2>
                <p>{i18nT("choisissez_le_format_et_le_cadrage_001dc6b9")}</p>
              </div>
            </header>
            <div className={styles.disabledTools}>
              <div>
                <b>▣</b>
                <strong>{i18nT("changer_le_format_30fa902d")}</strong>
              </div>
              <div>
                <b>◫</b>
                <strong>{i18nT("adapter_le_cadrage_d7ea3906")}</strong>
              </div>
            </div>
            <p className={styles.hint}>
              {i18nT("ajoutez_d_abord_une_video_pour_5663d5f0")}{" "}</p>
          </article>
        </div>
      ) : (
        <div className={styles.editorWorkspace}>
          <div className={styles.editorHeading}>
            <div>
              <span>{i18nT("retouche_manuelle_video_69991bf0")}</span>
              <h2>{i18nT("retoucher_une_video_825a9ac9")}</h2>
            </div>
            <button type="button" onClick={() => fileInputRef.current?.click()}>
              {i18nT("remplacer_la_video_f6f7fbb3")}{" "}</button>
          </div>
          <div className={styles.videoManager}>
            <BoosterVideoFormatManager
              isMobile={isMobile}
              channel={channel}
              videoName={source.name}
              videoDisplayUrl={source.url}
              videoSize={source.size}
              videoDurationSeconds={source.durationSeconds}
              videoSourceMetadata={source.sourceMetadata}
              currentFormat={format}
              adaptationMode={adaptationMode}
              videoTransformedVariants={sourceVariants}
              deferTechnicalPreparationUntilPublish
              onFormatChange={(nextFormat) => {
                setSaved(false);
                setFormat(nextFormat);
              }}
              onAdaptationModeChange={(nextMode) => {
                setSaved(false);
                setAdaptationMode(nextMode);
              }}
              onDeleteVideo={clearSource}
              showApplyAll={false}
              fillAvailableSpace={!isMobile}
            />
          </div>
        </div>
      )}

      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}

      <footer className={styles.footer}>
        <div role="status">
          <strong>
            {saved && acceptMode === "library"
              ? mediaT("ai_generator_saved_to_library")
              : source
              ? i18nT("pret_a_retoucher_cette_video_d47aaa2f")
              : i18nT("ajoutez_une_video_pour_commencer_88960f0e")}
          </strong>
          <span>
            {saved && acceptMode === "library"
              ? i18nT("vous_pouvez_poursuivre_les_ajustements_dans_66d4397f")
              : source
              ? i18nT("le_format_choisi_sera_rattache_au_2641f8e5")
              : i18nT("choisissez_une_video_pour_activer_les_b6b583ae")}
          </span>
        </div>
        <button
          type="button"
          onClick={() => void save()}
          disabled={!source || saving || saved}
        >
          {saving
            ? acceptMode === "insert"
              ? i18nT("utilisation_du_media_4e6bf473")
              : i18nT("enregistrement_e7d5f232")
            : acceptMode === "insert"
              ? i18nT("utiliser_ce_media_5cc61021")
              : i18nT("enregistrer_dans_la_mediatheque_113a0c12")}
        </button>
      </footer>

      <MediaLibraryPickerModal
        open={libraryOpen}
        title={i18nT("choisir_une_video_a_retoucher_bd2734b6")}
        subtitle={mediaT("vos_images_et_videos_inrcy_58912437")}
        accept="video"
        multiple={false}
        maxSelection={1}
        confirmLabel={i18nT("utiliser_cette_video_c25f20cc")}
        onClose={() => setLibraryOpen(false)}
        onConfirm={(items) => {
          const next = items[0] ? sourceFromLibraryItem(items[0]) : null;
          if (!next) {
            setError(i18nT("cette_video_n_est_plus_disponible_fbe55a2a"));
            return;
          }
          clearOwnedUrl();
          setSource(next);
          setSaved(false);
          setLibraryOpen(false);
          setError("");
        }}
      />
    </section>
  );
}
