"use client";

import { useLocale, useTranslations } from "next-intl";
import MediaLibraryVideo from "../mediatheque/MediaLibraryVideo";


import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { getMediaLibraryOptimizationRequirements } from "@/lib/mediaLibraryOptimizationPolicy";
import { getLocalizedErrorMessage } from "@/lib/userFacingErrors";
import type { ImageInteractions } from "@/lib/imageInteractions";

export type MediaLibraryPickerItem = {
  id: string;
  bucket_name: string | null;
  storage_path: string;
  original_file_name?: string | null;
  media_type: "image" | "video";
  mime_type: string | null;
  size_bytes: number | null;
  title: string | null;
  tags: string[] | null;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  created_at: string | null;
  signed_url: string | null;
  /** Validated result provenance, independent of the current editor settings. */
  heygen_video_mode?: "cinematic";
  /** The existing video is available, with its spoken words to be reviewed. */
  speech_review_recommended?: true;
  /** Original render retained when an optional finishing step was unavailable. */
  finishing_unavailable?: true;
  /** Links on text already rasterized into the file, never a visual overlay. */
  image_interactions?: ImageInteractions;
  media_metadata?: Record<string, unknown> | null;
};

export type MediaLibraryPickerAudioItem = Omit<MediaLibraryPickerItem, "media_type"> & { media_type: "audio" };
type MediaLibraryPickerSelectionItem = MediaLibraryPickerItem | MediaLibraryPickerAudioItem;
type MediaLibraryPickerTypeFilter = "all" | "image" | "video" | "audio";

type MediaLibraryPickerCommonProps = {
  open: boolean;
  title?: string;
  subtitle?: string;
  multiple?: boolean;
  maxSelection?: number;
  confirmLabel?: string;
  /** Some callers close themselves while starting their own pending operation. */
  closeOnConfirm?: boolean;
  selectedHint?: string;
  audioFilterLabel?: string;
  maxImageBytes?: number;
  maxVideoBytes?: number;
  onOpenOptimizer?: (item: MediaLibraryPickerItem) => void;
  onOversizedMedia?: (item: MediaLibraryPickerItem) => void;
  getItemDisabledReason?: (item: MediaLibraryPickerSelectionItem) => string | undefined;
  onClose: () => void;
};
export type MediaLibraryAudioPickerProps = MediaLibraryPickerCommonProps & {
  accept: "audio";
  onConfirm: (items: MediaLibraryPickerAudioItem[]) => void | Promise<void>;
};
type MediaLibraryVisualPickerProps = MediaLibraryPickerCommonProps & {
  accept?: "all" | "image" | "video";
  onConfirm: (items: MediaLibraryPickerItem[]) => void | Promise<void>;
};
type MediaLibraryPickerModalProps = MediaLibraryAudioPickerProps | MediaLibraryVisualPickerProps;

const MOBILE_DOCK_HEIGHT =
  "var(--inrcy-mobile-bottom-nav-total-height, calc(50px + var(--inrcy-safe-area-bottom)))";

function formatBytes(
  value: number | null | undefined,
  locale: string,
  kilobytes: string,
  megabytes: string,
) {
  const bytes = Number(value || 0);
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  const formatter = new Intl.NumberFormat(locale, {
    maximumFractionDigits: bytes >= 10 * 1024 * 1024 ? 0 : 1,
  });
  if (bytes < 1024 * 1024) {
    return `${formatter.format(Math.max(1, Math.round(bytes / 1024)))} ${kilobytes}`;
  }
  return `${formatter.format(bytes / (1024 * 1024))} ${megabytes}`;
}

function formatLimitBytes(
  value: number | null | undefined,
  locale: string,
  megabytes: string,
  fallback: string,
) {
  const bytes = Number(value || 0);
  if (!Number.isFinite(bytes) || bytes <= 0) return fallback;
  return `${new Intl.NumberFormat(locale).format(Math.max(1, Math.round(bytes / 1_000_000)))} ${megabytes}`;
}

function formatDuration(seconds: number | null | undefined) {
  const safe = Number(seconds || 0);
  if (!Number.isFinite(safe) || safe <= 0) return "—";
  const rounded = Math.round(safe);
  const minutes = Math.floor(rounded / 60);
  const remaining = rounded % 60;
  return `${minutes}:${String(remaining).padStart(2, "0")}`;
}

function displayName(item: MediaLibraryPickerSelectionItem) {
  return (
    item.title ||
    item.storage_path.split("/").pop() ||
    "iNrCy"
  );
}

function dateLabel(value: string | null, locale: string) {
  if (!value) return "—";
  try {
    return new Intl.DateTimeFormat(locale, {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }).format(new Date(value));
  } catch {
    return "—";
  }
}

function getItemOptimizationRequirements(
  item: MediaLibraryPickerSelectionItem,
  targetBytes: number | undefined,
) {
  if (item.media_type === "audio") return null;
  const hasTarget = Number.isFinite(Number(targetBytes)) && Number(targetBytes) > 0;
  if (!hasTarget) return null;
  return getMediaLibraryOptimizationRequirements({
    mediaType: item.media_type,
    sizeBytes: item.size_bytes,
    targetBytes,
    name: item.original_file_name || item.storage_path || item.title,
    mimeType: item.mime_type,
  });
}

export function mediaLibraryItemToAttachment(item: MediaLibraryPickerItem) {
  return {
    bucket: item.bucket_name || "inrcy-pro-media",
    path: item.storage_path,
    name: displayName(item),
    type:
      item.mime_type ||
      (item.media_type === "video" ? "video/mp4" : "image/jpeg"),
    size: item.size_bytes || 0,
    width: item.width,
    height: item.height,
    duration_seconds: item.duration_seconds,
  };
}

export default function MediaLibraryPickerModal(props: MediaLibraryAudioPickerProps): React.JSX.Element | null;
// Keep the last public overload visual so ComponentProps-based wrappers retain
// their original callback contract instead of widening it to audio callbacks.
export default function MediaLibraryPickerModal(props: MediaLibraryVisualPickerProps): React.JSX.Element | null;
export default function MediaLibraryPickerModal(props: MediaLibraryPickerModalProps) {
  const {
  open,
  title,
  subtitle,
  accept = "all",
  multiple = true,
  maxSelection = 10,
  confirmLabel,
  closeOnConfirm = true,
  selectedHint,
  audioFilterLabel,
  maxImageBytes,
  maxVideoBytes,
  onOpenOptimizer,
  onOversizedMedia,
  getItemDisabledReason,
  onClose,
  } = props;
  const i18nT = useTranslations("media");
  const locale = useLocale();
  const resolvedTitle = title || i18nT("picker_title");
  const resolvedSubtitle = subtitle || i18nT("picker_subtitle");
  const resolvedConfirmLabel = confirmLabel || i18nT("picker_add");
  const resolvedAudioLabel = audioFilterLabel || i18nT("library_audio");
  const unitKilobytes = i18nT("unit_kilobytes");
  const unitMegabytes = i18nT("unit_megabytes");
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const loadController = useRef<AbortController | null>(null);
  const [items, setItems] = useState<MediaLibraryPickerSelectionItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [previewErrors, setPreviewErrors] = useState<Record<string, boolean>>({});
  const [typeFilter, setTypeFilter] = useState<MediaLibraryPickerTypeFilter>(
    accept === "all" ? "all" : accept,
  );
  const [query, setQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [oversizeBlocked, setOversizeBlocked] = useState(false);
  const [oversizeBlockedItem, setOversizeBlockedItem] = useState<MediaLibraryPickerItem | null>(null);
  const [compact, setCompact] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTypeFilter(accept === "all" ? "all" : accept);
    setQuery("");
    setSelectedIds([]);
    setOversizeBlocked(false);
    setOversizeBlockedItem(null);
    setError("");
    setPreviewErrors({});
  }, [open, accept]);

  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const updateCompact = () => setCompact(window.innerWidth <= 1100);
    updateCompact();
    window.addEventListener("resize", updateCompact);
    return () => window.removeEventListener("resize", updateCompact);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus({ preventScroll: true });
    return () => {
      loadController.current?.abort();
      previousFocus?.focus({ preventScroll: true });
    };
  }, [open]);

  const loadItems = useCallback(async () => {
    if (!open) return;
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({
        type: typeFilter === "all" ? "visual" : typeFilter,
        active: "active",
        limit: "120",
      });
      if (accept === "audio") params.set("includeAudio", "true");
      if (query.trim()) params.set("q", query.trim());
      const response = await fetch(
        `/api/media-library/items?${params.toString()}`,
        {
          cache: "no-store",
          credentials: "include",
          signal: controller.signal,
        },
      );
      const json = await response.json().catch(() => null);
      if (controller.signal.aborted) return;
      if (!response.ok || json?.ok === false) {
        throw new Error(
          getLocalizedErrorMessage(
            json?.error,
            locale,
            i18nT("picker_unavailable"),
          ),
        );
      }
      const nextItems = Array.isArray(json?.items) ? json.items : [];
      setItems(
        nextItems.filter((item: MediaLibraryPickerSelectionItem) => {
          if (!item || (accept === "audio" ? item.media_type !== "audio" : item.media_type !== "image" && item.media_type !== "video")) return false;
          if (accept !== "all" && item.media_type !== accept) return false;
          return Boolean(item?.id && item?.storage_path);
        }),
      );
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(
        getLocalizedErrorMessage(err, locale, i18nT("picker_unavailable")),
      );
    } finally {
      if (loadController.current === controller && !controller.signal.aborted) setLoading(false);
    }
  }, [accept, i18nT, locale, open, query, typeFilter]);

  useEffect(() => {
    if (!open) return;
    void loadItems();
  }, [loadItems, open]);

  const selectedItems = useMemo(() => {
    const map = new Map(items.map((item) => [item.id, item]));
    return selectedIds
      .map((id) => map.get(id))
      .filter(Boolean) as MediaLibraryPickerSelectionItem[];
  }, [items, selectedIds]);

  const toggleItem = (item: MediaLibraryPickerSelectionItem) => {
    if (busy) return;
    setError("");
    setOversizeBlocked(false);
    setOversizeBlockedItem(null);
    const disabledReason = getItemDisabledReason?.(item);
    if (disabledReason) { setError(disabledReason); return; }
    const maxBytes =
      item.media_type === "video" ? maxVideoBytes : maxImageBytes;
    const optimizationRequirements = getItemOptimizationRequirements(
      item,
      maxBytes,
    );
    if (item.media_type !== "audio" && optimizationRequirements?.needsOptimization) {
      if (onOversizedMedia) {
        onClose();
        onOversizedMedia(item);
        return;
      }
      const limitLabel = formatLimitBytes(
        Number(maxBytes),
        locale,
        unitMegabytes,
        i18nT("la_limite_autorisee_fb77830b"),
      );
      setOversizeBlocked(true);
      setOversizeBlockedItem(item);
      setError(
        optimizationRequirements.needsConversion &&
          !optimizationRequirements.needsCompression
          ? i18nT("picker_conversion_required")
          : i18nT("picker_size_exceeded", { limit: limitLabel }),
      );
      return;
    }
    setSelectedIds((current) => {
      if (current.includes(item.id))
        return current.filter((id) => id !== item.id);
      if (!multiple) return [item.id];
      if (current.length >= maxSelection) {
        setError(
          i18nT("selection_limitee_a_value_fichier_value_e7ae0e47", { value0: maxSelection, value1: maxSelection > 1 ? "s" : "" }),
        );
        return current;
      }
      return [...current, item.id];
    });
  };

  const validate = async () => {
    if (busy) return;
    if (!selectedItems.length) {
      setError(i18nT("selectionnez_au_moins_un_media_9bb6a173"));
      return;
    }
    const disabledReason = selectedItems.map((item) => getItemDisabledReason?.(item)).find(Boolean);
    if (disabledReason) { setError(disabledReason); return; }
    setBusy(true);
    setError("");
    try {
      if (props.accept === "audio") await props.onConfirm(selectedItems.filter((item): item is MediaLibraryPickerAudioItem => item.media_type === "audio"));
      else await props.onConfirm(selectedItems.filter((item): item is MediaLibraryPickerItem => item.media_type !== "audio"));
      if (closeOnConfirm) onClose();
    } catch (err) {
      setError(
        getLocalizedErrorMessage(err, locale, i18nT("picker_add_failed")),
      );
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  const displayTitle = compact ? i18nT("mediatheque_e4fa8e31") : resolvedTitle;
  const displaySubtitle = compact ? i18nT("picker_mobile_subtitle") : resolvedSubtitle;
  const hasError = Boolean(error);
  const modalGridTemplateRows = hasError
    ? "auto auto auto minmax(0, 1fr) auto"
    : "auto auto minmax(0, 1fr) auto";
  const modalComputedStyle: React.CSSProperties = compact
    ? {
        ...modalStyle,
        width: "min(100%, calc(100vw - 12px))",
        height: `calc(100dvh - ${MOBILE_DOCK_HEIGHT} - 12px)`,
        maxHeight: `calc(100dvh - ${MOBILE_DOCK_HEIGHT} - 12px)`,
        padding: 10,
        borderRadius: 22,
        gap: 7,
        display: "flex",
        flexDirection: "column",
        overflowY: "auto",
        overflowX: "hidden",
      }
    : {
        ...modalStyle,
        gridTemplateRows: modalGridTemplateRows,
      };
  const headerComputedStyle: React.CSSProperties = compact
    ? {
        ...headerStyle,
        gridTemplateColumns: "44px minmax(0, 1fr) 40px",
        gap: 10,
        alignItems: "center",
        flexShrink: 0,
      }
    : headerStyle;
  const headerIconComputedStyle: React.CSSProperties = compact
    ? {
        ...headerIconStyle,
        width: 44,
        height: 44,
        borderRadius: 16,
        fontSize: 20,
      }
    : headerIconStyle;
  const titleComputedStyle: React.CSSProperties = compact
    ? {
        ...titleStyle,
        margin: 0,
        fontSize: 21,
        whiteSpace: "normal",
        overflowWrap: "anywhere",
      }
    : titleStyle;
  const subtitleComputedStyle: React.CSSProperties = compact
    ? { ...subtitleStyle, margin: "2px 0 0", fontSize: 12, lineHeight: 1.15 }
    : subtitleStyle;
  const filtersComputedStyle: React.CSSProperties = compact
    ? {
        ...filtersStyle,
        gridTemplateColumns: "1fr",
        gap: 7,
        padding: 10,
        borderRadius: 16,
        flexShrink: 0,
      }
    : filtersStyle;
  const listComputedStyle: React.CSSProperties = compact
    ? {
        ...listStyle,
        minHeight: 0,
        gap: 6,
        paddingRight: 1,
        paddingBottom: 2,
        overflow: "visible",
        flexShrink: 0,
      }
    : listStyle;
  const rowComputedStyle: React.CSSProperties = compact
    ? {
        ...rowStyle,
        gridTemplateColumns: "54px minmax(0, 1fr) auto 28px",
        gap: 7,
        padding: 7,
        borderRadius: 14,
        minHeight: 54,
      }
    : rowStyle;
  const thumbComputedStyle: React.CSSProperties = compact
    ? { ...thumbStyle, width: 54, height: 39, borderRadius: 10 }
    : thumbStyle;
  const footerComputedStyle: React.CSSProperties = compact
    ? {
        ...footerStyle,
        minHeight: 60,
        paddingTop: 7,
        alignItems: "stretch",
        flexDirection: "column",
        gap: 6,
        borderTop: "1px solid rgba(255,255,255,.08)",
        flexShrink: 0,
      }
    : {
        ...footerStyle,
        minHeight: 54,
      };
  const footerActionsStyle: React.CSSProperties = compact
    ? {
        display: "grid",
        gridTemplateColumns: "1fr 1fr",
        alignItems: "center",
        gap: 8,
        width: "100%",
      }
    : {
        display: "flex",
        gap: 8,
        flexWrap: "wrap",
        justifyContent: "flex-end",
      };
  const cancelButtonComputedStyle: React.CSSProperties = compact
    ? {
        ...cancelButtonStyle,
        width: "100%",
        minHeight: 42,
        padding: "9px 10px",
        borderRadius: 18,
        fontSize: 13,
        lineHeight: 1.35,
        whiteSpace: "normal",
      }
    : cancelButtonStyle;
  const primaryButtonComputedStyle: React.CSSProperties = compact
    ? {
        ...primaryButtonStyle,
        width: "100%",
        minHeight: 42,
        padding: "9px 10px",
        borderRadius: 18,
        fontSize: 13,
        lineHeight: 1.35,
        whiteSpace: "normal",
      }
    : primaryButtonStyle;
  const confirmButtonLabel = compact
    ? busy
      ? i18nT("picker_adding")
      : confirmLabel ? resolvedConfirmLabel : selectedItems.length
        ? i18nT("picker_add_count", { count: selectedItems.length })
        : i18nT("picker_add")
    : busy
      ? i18nT("picker_adding")
      : resolvedConfirmLabel;

  const filtersNode = compact ? (
    <div style={compactFiltersStyle}>
      <label style={compactTypeRowStyle}>
        <span style={compactInlineLabelStyle}>{i18nT("type_3deb7456")}</span>
        <select
          value={typeFilter}
          onChange={(event) =>
            setTypeFilter(event.target.value as MediaLibraryPickerTypeFilter)
          }
          disabled={accept !== "all"}
          style={compactInputStyle}
        >
          {accept === "audio" ? <option value="audio">{resolvedAudioLabel}</option> : <>
            <option value="all">{i18nT("tous_b97ae3b4")}</option>
            <option value="image">{i18nT("images_09e871c9")}</option>
            <option value="video">{i18nT("videos_ea129238")}</option>
          </>}
        </select>
      </label>
      <div style={compactSearchRowStyle}>
        <span style={compactSearchIconStyle} aria-hidden="true">
          🔎
        </span>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={i18nT("titre_tag_fichier_5073bb6a")}
          style={compactSearchInputStyle}
          aria-label={i18nT("recherche_787b5492")}
        />
        <button
          type="button"
          style={compactApplyButtonStyle}
          onClick={loadItems}
          disabled={loading}
          aria-label={i18nT("appliquer_les_filtres_9cdeaec0")}
        >
          {loading ? "…" : "OK"}
        </button>
      </div>
    </div>
  ) : (
    <div style={filtersComputedStyle}>
      <label style={fieldStyle}>
        <span>{i18nT("type_3deb7456")}</span>
        <select
          value={typeFilter}
          onChange={(event) =>
            setTypeFilter(event.target.value as MediaLibraryPickerTypeFilter)
          }
          disabled={accept !== "all"}
          style={inputStyle}
        >
          {accept === "audio" ? <option value="audio">{resolvedAudioLabel}</option> : <>
            <option value="all">{i18nT("tous_b97ae3b4")}</option>
            <option value="image">{i18nT("images_09e871c9")}</option>
            <option value="video">{i18nT("videos_ea129238")}</option>
          </>}
        </select>
      </label>
      <label style={fieldStyle}>
        <span>{i18nT("recherche_787b5492")}</span>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={i18nT("titre_tag_fichier_5073bb6a")}
          style={inputStyle}
        />
      </label>
      <button
        type="button"
        style={ghostButtonStyle}
        onClick={loadItems}
        disabled={loading}
      >
        {loading ? i18nT("chargement_01cba1df") : i18nT("appliquer_a4d66139")}
      </button>
    </div>
  );

  return (
    <div data-inrcy-tool-overlay
      style={{
        ...overlayStyle,
        bottom: compact ? MOBILE_DOCK_HEIGHT : undefined,
        height: compact
          ? `calc(100dvh - ${MOBILE_DOCK_HEIGHT})`
          : undefined,
        maxHeight: compact
          ? `calc(100dvh - ${MOBILE_DOCK_HEIGHT})`
          : undefined,
        padding: compact ? 6 : overlayStyle.padding,
        alignItems: compact ? "start" : "center",
        justifyItems: "center",
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-media-library-picker
      data-media-library-filter={accept === "audio" ? "audio" : "visual"}
      onMouseDown={() => { if (!busy) onClose(); }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault(); event.stopPropagation(); if (!busy) onClose(); return;
        }
        if (event.key !== "Tab") return;
        event.stopPropagation();
        const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), audio[controls], [tabindex="0"]') || [])
          .filter((element) => element.getClientRects().length > 0);
        const first = focusable[0]; const last = focusable.at(-1);
        if (first && last && (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
          event.preventDefault(); (event.shiftKey ? last : first).focus();
        }
      }}
    >
      <div data-inrcy-tool-dialog
        ref={dialogRef}
        style={modalComputedStyle}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div style={headerComputedStyle}>
          <div style={headerIconComputedStyle} aria-hidden="true">
            {accept === "audio" ? "🎙" : "🖼️"}
          </div>
          <div style={{ minWidth: 0 }}>
            {!compact ? <div style={kickerStyle}>{i18nT("mediatheque_inrcy_a885e19e")}</div> : null}
            <h2 id={titleId} style={titleComputedStyle}>{displayTitle}</h2>
            <p style={subtitleComputedStyle}>{displaySubtitle}</p>
          </div>
          <button
            type="button"
            style={closeStyle}
            onClick={onClose}
            disabled={busy}
            aria-label={i18nT("fermer_5ab4ec64")}
          >
            ×
          </button>
        </div>

        {filtersNode}

        {error ? (
          <div style={errorStyle} role="alert">
            <div>{error}</div>
            {oversizeBlocked && oversizeBlockedItem && onOpenOptimizer ? (
              <button
                type="button"
                onClick={() => {
                  const item = oversizeBlockedItem;
                  onClose();
                  onOpenOptimizer(item);
                }}
                style={{
                  ...ghostButtonStyle,
                  marginTop: 9,
                  padding: "8px 12px",
                }}
              >
                {i18nT("optimiser_le_media_1bc4fc40")}{" "}</button>
            ) : null}
          </div>
        ) : null}

        <div style={listComputedStyle} data-media-library-list>
          {loading ? (
            <div style={emptyStyle}>{i18nT("chargement_de_votre_mediatheque_6ad3bb8b")}</div>
          ) : items.length === 0 ? (
            <div style={emptyStyle}>
              {i18nT("aucun_media_disponible_avec_ces_filtres_41ed9f61")}{" "}</div>
          ) : (
            items.map((item) => {
              const selected = selectedIds.includes(item.id);
              const disabledReason = getItemDisabledReason?.(item);
              const itemLimit =
                item.media_type === "video" ? maxVideoBytes : maxImageBytes;
              const itemOptimizationRequirements =
                getItemOptimizationRequirements(item, itemLimit);
              const itemOversized = Boolean(
                itemOptimizationRequirements?.needsOptimization,
              );
              const tags =
                Array.isArray(item.tags) && item.tags.length
                  ? item.tags.join(", ")
                  : i18nT("aucun_tag_b6d9425d");
              const openOptimizerForItem = (
                event: React.MouseEvent<HTMLButtonElement>,
              ) => {
                event.preventDefault();
                event.stopPropagation();
                if (item.media_type === "audio") return;
                if (!onOpenOptimizer) {
                  toggleItem(item);
                  return;
                }
                onClose();
                onOpenOptimizer(item);
              };
              return (
                <div
                  key={item.id}
                  role="button"
                  tabIndex={0}
                  aria-pressed={selected}
                  aria-disabled={Boolean(disabledReason) || busy || undefined}
                  aria-describedby={disabledReason ? `${titleId}-${item.id}-reason` : undefined}
                  data-media-library-item={item.id}
                  onClick={() => toggleItem(item)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    toggleItem(item);
                  }}
                  style={{
                    ...rowComputedStyle,
                    borderColor: selected
                      ? "rgba(105,239,255,.65)"
                      : itemOversized || disabledReason
                        ? "rgba(251,191,36,.22)"
                      : "rgba(255,255,255,.08)",
                    background: selected
                      ? "linear-gradient(90deg, rgba(76,195,255,.16), rgba(155,81,255,.12))"
                      : rowComputedStyle.background,
                  }}
                >
                  <span style={thumbComputedStyle}>
                    {item.media_type === "image" && item.signed_url ? (
                      <img src={item.signed_url} alt="" style={thumbImgStyle} />
                    ) : item.media_type === "video" && item.signed_url ? (
                      <MediaLibraryVideo
                        src={item.signed_url}
                        unavailableLabel={i18nT("apercu_indisponible_d0ce704a")}
                        style={thumbImgStyle}
                        muted
                        playsInline
                        preload="metadata"
                      />
                    ) : (
                      <span aria-hidden>
                        {item.media_type === "audio" ? "🎙" : item.media_type === "video" ? "🎬" : "🖼️"}
                      </span>
                    )}
                  </span>
                  <span style={nameBlockStyle}>
                    <strong style={compact ? { ...nameStyle, whiteSpace: "normal", overflowWrap: "anywhere" } : nameStyle}>{displayName(item)}</strong>
                    <small style={compact ? { ...tagStyle, whiteSpace: "normal", overflowWrap: "anywhere" } : tagStyle}>{tags}</small>
                    {item.media_type === "audio" ? <>
                      <small style={tagStyle}>{formatDuration(item.duration_seconds)} · {formatBytes(item.size_bytes, locale, unitKilobytes, unitMegabytes)}</small>
                    </> : null}
                    {disabledReason ? <small id={`${titleId}-${item.id}-reason`} style={{ color: "#ffd7a3", whiteSpace: "normal", lineHeight: 1.4 }}>{disabledReason}</small> : null}
                  </span>
                  {compact ? (
                    <span style={compactMediaStatusStyle}>
                      <span style={compactTypePillStyle}>
                        {item.media_type === "audio" ? resolvedAudioLabel : item.media_type === "video" ? i18nT("video_304f6ca4") : i18nT("image_50e19fda")}
                      </span>
                      {itemOversized ? (
                        <button
                          type="button"
                          onClick={openOptimizerForItem}
                          style={compactOptimizeButtonStyle}
                          title={i18nT("optimiser_automatiquement_le_format_et_ou_7ce59420")}
                        >
                          {i18nT("a_optimiser_8f9aee8b")}{" "}</button>
                      ) : null}
                    </span>
                  ) : (
                    <>
                      <span style={pillStyle}>
                        {item.media_type === "audio" ? resolvedAudioLabel : item.media_type === "video" ? i18nT("video_304f6ca4") : i18nT("image_50e19fda")}
                      </span>
                      <span style={optimizerCellStyle}>
                        {itemOversized ? (
                          <button
                            type="button"
                            onClick={openOptimizerForItem}
                            style={optimizeButtonStyle}
                            title={i18nT("optimiser_automatiquement_le_format_et_ou_7ce59420")}
                          >
                            {i18nT("a_optimiser_8f9aee8b")}{" "}</button>
                        ) : null}
                      </span>
                      <span style={metaStyle}>
                        {formatBytes(item.size_bytes, locale, unitKilobytes, unitMegabytes)}
                      </span>
                      <span style={metaStyle}>
                        {item.media_type === "video" || item.media_type === "audio"
                          ? formatDuration(item.duration_seconds)
                          : item.width && item.height
                            ? `${item.width}×${item.height}`
                            : "—"}
                      </span>
                      <span style={metaStyle}>
                        {dateLabel(item.created_at, locale)}
                      </span>
                    </>
                  )}
                  <span style={checkStyle}>{selected ? "✓" : ""}</span>
                  {item.media_type === "audio" ? <span data-media-library-audio style={{ gridColumn: "1 / -1", display: "grid", gap: 4, minWidth: 0 }}
                    onClick={event => event.stopPropagation()} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") event.stopPropagation(); }}>
                    {item.signed_url ? <audio controls preload="metadata" src={item.signed_url} style={{ width: "100%", minWidth: 0, height: 40, display: "block", colorScheme: "dark" }}
                      aria-label={i18nT("library_audio_preview", { name: displayName(item) })}
                      onError={() => setPreviewErrors(previous => ({ ...previous, [item.id]: true }))} /> : null}
                    {previewErrors[item.id] || !item.signed_url ? <small role="alert">{i18nT("apercu_indisponible_d0ce704a")}</small> : null}
                  </span> : null}
                </div>
              );
            })
          )}
        </div>

        <div style={footerComputedStyle}>
          <span style={footerHintStyle}>
            {selectedItems.length
              ? i18nT("value_media_value_selectionne_value_2ad6e24c", { value0: selectedItems.length, value1: selectedItems.length > 1 ? "s" : "", value2: selectedItems.length > 1 ? "s" : "" })
              : selectedHint || i18nT("choisissez_vos_medias_dans_la_liste_301515e1")}
          </span>
          <div style={footerActionsStyle}>
            <button
              type="button"
              style={{
                ...cancelButtonComputedStyle,
                opacity: busy ? 0.62 : 1,
                cursor: busy ? "not-allowed" : "pointer",
              }}
              onClick={onClose}
              disabled={busy}
            >
              {i18nT("annuler_49ba3292")}{" "}</button>
            <button
              type="button"
              style={{
                ...primaryButtonComputedStyle,
                opacity: busy || !selectedItems.length ? 0.54 : 1,
                cursor: busy || !selectedItems.length ? "not-allowed" : "pointer",
              }}
              onClick={validate}
              disabled={busy || !selectedItems.length}
            >
              {confirmButtonLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

const overlayStyle: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 10050,
  display: "grid",
  placeItems: "center",
  padding: 16,
  boxSizing: "border-box",
  overflow: "hidden",
  background: "rgba(2,7,22,.78)",
  backdropFilter: "blur(18px)",
};

const modalStyle: React.CSSProperties = {
  width: "min(1000px, calc(100vw - 32px))",
  height: "min(820px, calc(100svh - 32px))",
  maxHeight: "calc(100svh - 32px)",
  display: "grid",
  gridTemplateRows: "auto auto auto minmax(0, 1fr) auto",
  gap: 10,
  borderRadius: 28,
  padding: 18,
  color: "#f7fbff",
  boxSizing: "border-box",
  overflow: "hidden",
  background:
    "radial-gradient(circle at top left, rgba(84,220,255,.16), transparent 28%), radial-gradient(circle at top right, rgba(189,78,255,.18), transparent 34%), linear-gradient(180deg, rgba(13,27,62,.98), rgba(5,12,30,.98))",
  border: "1px solid rgba(142,161,255,.28)",
  boxShadow:
    "0 34px 110px rgba(0,0,0,.52), inset 0 1px 0 rgba(255,255,255,.06)",
  minWidth: 0,
};

const headerStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "54px minmax(0,1fr) 42px",
  alignItems: "start",
  gap: 12,
};

const headerIconStyle: React.CSSProperties = {
  width: 54,
  height: 54,
  display: "grid",
  placeItems: "center",
  borderRadius: 18,
  background:
    "linear-gradient(135deg, rgba(47,209,255,.28), rgba(188,74,255,.34))",
  border: "1px solid rgba(255,255,255,.14)",
};

const kickerStyle: React.CSSProperties = {
  color: "#69efff",
  textTransform: "uppercase",
  letterSpacing: ".14em",
  fontSize: 11,
  fontWeight: 950,
};

const titleStyle: React.CSSProperties = {
  margin: "3px 0 0",
  fontSize: 28,
  lineHeight: 1,
  letterSpacing: "-.04em",
};

const subtitleStyle: React.CSSProperties = {
  margin: "6px 0 0",
  color: "#b8c6e8",
  fontWeight: 760,
  lineHeight: 1.35,
};

const closeStyle: React.CSSProperties = {
  width: 42,
  height: 42,
  borderRadius: 999,
  border: "1px solid rgba(255,255,255,.14)",
  background: "rgba(255,255,255,.10)",
  color: "#fff",
  fontSize: 25,
  fontWeight: 900,
  cursor: "pointer",
};

const filtersStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "150px minmax(0,1fr) 120px",
  gap: 10,
  padding: 12,
  borderRadius: 18,
  background: "rgba(2,9,28,.58)",
  border: "1px solid rgba(255,255,255,.07)",
  boxSizing: "border-box",
  minWidth: 0,
};

const fieldStyle: React.CSSProperties = {
  display: "grid",
  gap: 5,
  color: "#dbe7ff",
  fontSize: 12,
  fontWeight: 900,
  minWidth: 0,
};

const inputStyle: React.CSSProperties = {
  width: "100%",
  minWidth: 0,
  boxSizing: "border-box",
  border: "1px solid rgba(139,161,255,.18)",
  borderRadius: 14,
  background: "rgba(2,8,24,.86)",
  color: "#fff",
  padding: "11px 12px",
  outline: "none",
  fontWeight: 850,
};

const ghostButtonStyle: React.CSSProperties = {
  alignSelf: "end",
  minWidth: 0,
  border: "1px solid rgba(255,255,255,.14)",
  borderRadius: 999,
  background:
    "linear-gradient(135deg, rgba(47,209,255,.30), rgba(134,94,255,.34))",
  color: "#fff",
  fontWeight: 950,
  padding: "11px 14px",
  cursor: "pointer",
};

const compactFiltersStyle: React.CSSProperties = {
  display: "grid",
  gap: 7,
  padding: 9,
  borderRadius: 16,
  background: "rgba(2,9,28,.58)",
  border: "1px solid rgba(255,255,255,.07)",
  boxSizing: "border-box",
  minWidth: 0,
};

const compactTypeRowStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "52px minmax(0, 1fr)",
  alignItems: "center",
  gap: 8,
  minWidth: 0,
};

const compactInlineLabelStyle: React.CSSProperties = {
  color: "#dbe7ff",
  fontSize: 12,
  fontWeight: 950,
};

const compactInputStyle: React.CSSProperties = {
  ...inputStyle,
  height: 38,
  padding: "8px 11px",
  borderRadius: 13,
};

const compactSearchRowStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "34px minmax(0, 1fr) 52px",
  alignItems: "center",
  gap: 7,
  minWidth: 0,
};

const compactSearchIconStyle: React.CSSProperties = {
  height: 38,
  display: "grid",
  placeItems: "center",
  borderRadius: 13,
  background: "rgba(255,255,255,.06)",
  border: "1px solid rgba(255,255,255,.08)",
  fontSize: 15,
};

const compactSearchInputStyle: React.CSSProperties = {
  ...inputStyle,
  height: 38,
  padding: "8px 11px",
  borderRadius: 13,
};

const compactApplyButtonStyle: React.CSSProperties = {
  ...ghostButtonStyle,
  height: 38,
  padding: "8px 10px",
  borderRadius: 13,
  fontSize: 13,
};

const errorStyle: React.CSSProperties = {
  borderRadius: 14,
  padding: "10px 12px",
  background: "rgba(255,61,99,.12)",
  border: "1px solid rgba(255,61,99,.28)",
  color: "#ffd7e1",
  fontWeight: 850,
  whiteSpace: "pre-wrap",
};

const listStyle: React.CSSProperties = {
  minHeight: 0,
  overflowY: "auto",
  overflowX: "hidden",
  display: "grid",
  alignContent: "start",
  gridAutoRows: "max-content",
  gap: 8,
  paddingRight: 3,
  boxSizing: "border-box",
};

const emptyStyle: React.CSSProperties = {
  minHeight: 180,
  display: "grid",
  placeItems: "center",
  textAlign: "center",
  borderRadius: 18,
  background: "rgba(255,255,255,.035)",
  border: "1px dashed rgba(255,255,255,.12)",
  color: "#aebce0",
  fontWeight: 900,
};

const rowStyle: React.CSSProperties = {
  width: "100%",
  minWidth: 0,
  boxSizing: "border-box",
  display: "grid",
  gridTemplateColumns:
    "68px minmax(90px,.75fr) 72px 92px 68px 80px minmax(78px,.25fr) 34px",
  gap: 10,
  alignItems: "center",
  padding: 10,
  borderRadius: 18,
  border: "1px solid rgba(255,255,255,.08)",
  background: "rgba(255,255,255,.035)",
  color: "inherit",
  textAlign: "left",
  cursor: "pointer",
};

const thumbStyle: React.CSSProperties = {
  width: 68,
  height: 48,
  borderRadius: 12,
  overflow: "hidden",
  display: "grid",
  placeItems: "center",
  background: "rgba(255,255,255,.08)",
};

const thumbImgStyle: React.CSSProperties = {
  width: "100%",
  height: "100%",
  objectFit: "cover",
  display: "block",
};

const nameBlockStyle: React.CSSProperties = {
  minWidth: 0,
  display: "grid",
  gap: 4,
};

const nameStyle: React.CSSProperties = {
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontSize: 14,
};

const tagStyle: React.CSSProperties = {
  color: "#aebce0",
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontWeight: 760,
};

const pillStyle: React.CSSProperties = {
  justifySelf: "start",
  maxWidth: "100%",
  borderRadius: 999,
  padding: "6px 10px",
  background: "rgba(76,195,255,.12)",
  border: "1px solid rgba(76,195,255,.22)",
  color: "#dff6ff",
  fontSize: 12,
  fontWeight: 950,
};

const optimizerCellStyle: React.CSSProperties = {
  minWidth: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "flex-start",
};

const optimizeButtonStyle: React.CSSProperties = {
  maxWidth: "100%",
  borderRadius: 999,
  padding: "5px 9px",
  border: "1px solid rgba(251,191,36,.30)",
  background: "rgba(120,53,15,.20)",
  color: "#fde68a",
  fontSize: 11,
  lineHeight: 1.05,
  fontWeight: 950,
  whiteSpace: "nowrap",
  cursor: "pointer",
};

const compactMediaStatusStyle: React.CSSProperties = {
  minWidth: 0,
  display: "grid",
  justifyItems: "start",
  alignContent: "center",
  gap: 2,
};

const compactTypePillStyle: React.CSSProperties = {
  ...pillStyle,
  padding: "3px 7px",
  fontSize: 10,
  lineHeight: 1.05,
};

const compactOptimizeButtonStyle: React.CSSProperties = {
  ...optimizeButtonStyle,
  padding: "3px 7px",
  fontSize: 9.5,
  lineHeight: 1.05,
};

const metaStyle: React.CSSProperties = {
  color: "#c7d4f0",
  fontSize: 12,
  fontWeight: 850,
  whiteSpace: "nowrap",
};

const checkStyle: React.CSSProperties = {
  width: 28,
  height: 28,
  display: "grid",
  placeItems: "center",
  borderRadius: 999,
  background: "rgba(255,255,255,.08)",
  color: "#69efff",
  fontWeight: 950,
};

const footerStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
  flexWrap: "wrap",
  flexShrink: 0,
  paddingTop: 8,
  background:
    "linear-gradient(180deg, rgba(5,12,30,.30), rgba(5,12,30,.96))",
  position: "relative",
  zIndex: 2,
};

const footerHintStyle: React.CSSProperties = {
  color: "#aebce0",
  fontSize: 11,
  fontWeight: 850,
  minWidth: 0,
  lineHeight: 1.18,
};

const cancelButtonStyle: React.CSSProperties = {
  boxSizing: "border-box",
  border: "1px solid rgba(255,255,255,.13)",
  borderRadius: 999,
  background: "rgba(255,255,255,.08)",
  color: "#fff",
  fontWeight: 950,
  padding: "11px 16px",
  cursor: "pointer",
};

const primaryButtonStyle: React.CSSProperties = {
  boxSizing: "border-box",
  border: "1px solid rgba(255,255,255,.16)",
  borderRadius: 999,
  background: "linear-gradient(135deg, #3b82f6, #b92be8)",
  color: "#fff",
  fontWeight: 950,
  padding: "11px 18px",
  cursor: "pointer",
};
